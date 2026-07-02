"""
On-chain balance fetching.
Supports Ethereum (ETH + ERC-20 via Etherscan) and Solana (SOL + SPL tokens).
All queries use public / free-tier RPC endpoints — no key required for base ETH/SOL.
"""
import asyncio
import json
import logging

import httpx

from config import get_settings
from database import AsyncSessionLocal
from models.portfolio import Portfolio
from services import signal_bus
from sqlalchemy import select

log = logging.getLogger(__name__)
settings = get_settings()

# Solana SPL mint address → ticker symbol (top tokens by market cap)
_SOL_MINT_MAP: dict[str, str] = {
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": "USDC",
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB": "USDT",
    "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So": "MSOL",
    "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "BONK",
    "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "WIF",
    "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "JUP",
    "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
    "9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YFeJ9E": "BTC",
    "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": "RAY",
    "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE": "ORCA",
    "7i5KKsX2weiTkry7jA4ZwSuXGhs5eJBEjY8vVxR4pfRx": "GMT",
    "AFbX8oGjGpmVFywabs9DVznLR6ouLEG1a1c7djTLtkPc": "GST",
    "MangoCzJ36AjZyKwVj3VnYU4GTonjfVEnJmvvWaxLac": "MNGO",
    "StepAscQoEioFxxWGnh2sLBDFp9d8rvKz2Yp39iDpyT": "STEP",
    "kinXdEcpDQeHPEuQnqmUgtYykqKTVZek2pjRotnAdskm": "KIN",
    "SRMuApVNdxXokk5GT7XD5cUUgXMBCoAz2LHeuAoKWRt": "SRM",
    "So11111111111111111111111111111111111111112": "WSOL",
}

_SKIP_STABLES = frozenset({"USDT", "USDC"})


async def fetch_eth_holdings(address: str) -> list[dict]:
    """ETH balance via Cloudflare public RPC + ERC-20 via Etherscan (if key set)."""
    holdings: list[dict] = []
    etherscan_key = settings.etherscan_api_key

    async with httpx.AsyncClient(timeout=12, verify=False) as client:
        # ETH native balance
        try:
            resp = await client.post(
                "https://cloudflare-eth.com",
                json={"jsonrpc": "2.0", "method": "eth_getBalance",
                      "params": [address, "latest"], "id": 1},
            )
            result = resp.json().get("result", "0x0")
            eth_balance = int(result, 16) / 1e18
            if eth_balance > 0.0001:
                holdings.append({"ticker": "ETH", "quantity": round(eth_balance, 8), "avg_entry_price": None})
        except Exception as e:
            log.warning(f"ETH balance fetch failed ({address[:10]}...): {e}")

        # ERC-20 tokens via Etherscan token transfer history
        if etherscan_key:
            try:
                resp = await client.get(
                    "https://api.etherscan.io/api",
                    params={
                        "module": "account",
                        "action": "tokentx",
                        "address": address,
                        "page": 1,
                        "offset": 1000,
                        "sort": "asc",
                        "apikey": etherscan_key,
                    },
                )
                txs = resp.json().get("result", [])
                if not isinstance(txs, list):
                    txs = []

                # Compute net token balance from transfer in/out history
                net: dict[str, float] = {}
                addr_lower = address.lower()
                for tx in txs:
                    sym = tx.get("tokenSymbol", "")
                    if not sym or sym in _SKIP_STABLES:
                        continue
                    decimals = int(tx.get("tokenDecimal", 18))
                    raw = int(tx.get("value", 0))
                    qty = raw / (10 ** decimals)
                    if tx.get("to", "").lower() == addr_lower:
                        net[sym] = net.get(sym, 0.0) + qty
                    else:
                        net[sym] = net.get(sym, 0.0) - qty

                for sym, qty in net.items():
                    if qty > 0.0001:
                        holdings.append({"ticker": sym, "quantity": round(qty, 8), "avg_entry_price": None})
            except Exception as e:
                log.warning(f"Etherscan ERC-20 fetch failed: {e}")

    return holdings


async def fetch_sol_holdings(address: str) -> list[dict]:
    """SOL balance + SPL tokens via public Solana mainnet RPC."""
    holdings: list[dict] = []
    SOL_RPC = "https://api.mainnet-beta.solana.com"

    async with httpx.AsyncClient(timeout=15, verify=False) as client:
        # Native SOL balance
        try:
            resp = await client.post(
                SOL_RPC,
                json={"jsonrpc": "2.0", "id": 1, "method": "getBalance", "params": [address]},
            )
            lamports = resp.json().get("result", {}).get("value", 0)
            sol = lamports / 1e9
            if sol > 0.001:
                holdings.append({"ticker": "SOL", "quantity": round(sol, 6), "avg_entry_price": None})
        except Exception as e:
            log.warning(f"SOL balance fetch failed ({address[:10]}...): {e}")

        # SPL token accounts
        try:
            resp = await client.post(
                SOL_RPC,
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "getTokenAccountsByOwner",
                    "params": [
                        address,
                        {"programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"},
                        {"encoding": "jsonParsed"},
                    ],
                },
            )
            accounts = resp.json().get("result", {}).get("value", [])
            for acct in accounts:
                info = (acct.get("account", {})
                            .get("data", {})
                            .get("parsed", {})
                            .get("info", {}))
                mint = info.get("mint", "")
                ui_amount = float(info.get("tokenAmount", {}).get("uiAmount") or 0)
                if ui_amount <= 0:
                    continue
                ticker = _SOL_MINT_MAP.get(mint, f"SPL:{mint[:6]}")
                if ticker in _SKIP_STABLES:
                    continue
                holdings.append({"ticker": ticker, "quantity": round(ui_amount, 6), "avg_entry_price": None})
        except Exception as e:
            log.warning(f"SPL token fetch failed ({address[:10]}...): {e}")

    return holdings


async def sync_onchain_portfolio(portfolio_id: int, creds: dict) -> list[dict]:
    """Route to the correct chain based on creds['chain']."""
    chain = creds.get("chain", "")
    address = creds.get("address", "")
    if not address:
        log.warning(f"No address for on-chain portfolio {portfolio_id}")
        return []
    if chain == "ethereum":
        return await fetch_eth_holdings(address)
    if chain == "solana":
        return await fetch_sol_holdings(address)
    log.warning(f"Unknown chain '{chain}' for portfolio {portfolio_id}")
    return []


async def run_forever():
    """Background worker: sync all on_chain_address portfolios every 5 minutes."""
    log.info("On-chain sync worker started (300s interval)")
    await asyncio.sleep(20)   # Stagger after CEX sync worker

    while True:
        try:
            async with AsyncSessionLocal() as session:
                result = await session.execute(
                    select(Portfolio).where(Portfolio.type == "on_chain_address")
                )
                portfolios = [(p.id, json.loads(p.credentials_json or "{}")) for p in result.scalars().all()]

            from services.portfolio_manager import upsert_holdings
            for pid, creds in portfolios:
                try:
                    holdings = await sync_onchain_portfolio(pid, creds)
                    if holdings:
                        nav = await upsert_holdings(pid, holdings)
                        await signal_bus.publish("portfolio_sync_complete", {
                            "portfolio_id": pid,
                            "type": "on_chain_address",
                            "holding_count": len(holdings),
                            "nav_usd": nav,
                        })
                        log.info(f"On-chain portfolio {pid}: synced {len(holdings)} tokens, NAV=${nav:.0f}")
                except Exception as e:
                    log.error(f"On-chain portfolio {pid} sync error: {e}")

        except Exception as e:
            log.error(f"On-chain sync worker error: {e}")

        await asyncio.sleep(300)

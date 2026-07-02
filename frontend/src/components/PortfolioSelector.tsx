import { useState, useRef, useEffect } from "react";
import { useTheme } from "../lib/theme";
import type { PortfolioEntity, PortfolioType } from "../lib/types";

interface SelectorProps {
  portfolios: PortfolioEntity[];
  activeId: number | null;
  onSelect: (id: number | null) => void;
  onCreated: (p: PortfolioEntity) => void;
}

const TYPE_ICON: Record<PortfolioType | "all", string> = {
  all:                "◈",
  paper:              "◉",
  cex_api:            "⬡",
  on_chain_address:   "◎",
};

const TYPE_LABEL: Record<PortfolioType, string> = {
  paper:            "Paper",
  cex_api:          "CEX",
  on_chain_address: "On-Chain",
};

export function PortfolioSelector({ portfolios, activeId, onSelect, onCreated }: SelectorProps) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const active = portfolios.find((p) => p.id === activeId) ?? null;
  const label = active ? active.name : "All Markets";

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <>
      <div className="relative" ref={ref}>
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border font-mono text-[12px] tracking-widest transition-all duration-200"
          style={{
            borderColor: "var(--t-border)",
            backgroundColor: "var(--t-panel)",
            color: active ? colors.accent : "var(--t-text)",
          }}
          title="Select Portfolio Workspace"
        >
          <span style={{ color: active ? colors.accent : "var(--t-muted)" }}>
            {TYPE_ICON[active?.type ?? "all"]}
          </span>
          <span className="max-w-[110px] truncate">{label}</span>
          {active && (
            <span style={{ color: "var(--t-muted)", fontSize: "11px" }}>
              ${active.current_value_usd.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            </span>
          )}
          <span style={{ color: "var(--t-muted)" }}>▾</span>
        </button>

        {open && (
          <div
            className="absolute top-full right-0 mt-1 z-50 rounded border shadow-xl overflow-hidden"
            style={{
              backgroundColor: "var(--t-panel)",
              borderColor: "var(--t-border)",
              minWidth: "210px",
            }}
          >
            {/* All Markets */}
            <Item
              icon="◈"
              label="All Markets"
              sub="100 coins"
              active={activeId === null}
              accent={colors.accent}
              onClick={() => { onSelect(null); setOpen(false); }}
            />

            {portfolios.length > 0 && (
              <div className="border-t my-0.5" style={{ borderColor: "var(--t-border)" }} />
            )}

            {portfolios.map((p) => (
              <Item
                key={p.id}
                icon={TYPE_ICON[p.type]}
                label={p.name}
                sub={`${TYPE_LABEL[p.type]} · $${p.current_value_usd.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                active={activeId === p.id}
                accent={colors.accent}
                onClick={() => { onSelect(p.id); setOpen(false); }}
              />
            ))}

            <div className="border-t my-0.5" style={{ borderColor: "var(--t-border)" }} />
            <button
              onClick={() => { setOpen(false); setShowAdd(true); }}
              className="w-full flex items-center gap-2 px-3 py-2 font-mono text-[13px] tracking-widest transition-opacity hover:opacity-70"
              style={{ color: "var(--t-muted)" }}
            >
              <span>+</span>
              <span>Add Portfolio</span>
            </button>
          </div>
        )}
      </div>

      {showAdd && (
        <AddPortfolioModal
          onClose={() => setShowAdd(false)}
          onCreated={(p) => { onCreated(p); setShowAdd(false); }}
        />
      )}
    </>
  );
}

// ─── Dropdown Item ────────────────────────────────────────────────────────────

function Item({
  icon, label, sub, active, accent, onClick,
}: {
  icon: string; label: string; sub: string; active: boolean;
  accent: string; onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2 px-3 py-2 font-mono text-[13px] tracking-widest transition-opacity hover:opacity-80"
      style={
        active
          ? { backgroundColor: accent + "22", color: accent }
          : { color: "var(--t-text)" }
      }
    >
      <span style={{ color: active ? accent : "var(--t-muted)", flexShrink: 0 }}>{icon}</span>
      <span className="flex-1 text-left truncate">{label}</span>
      <span style={{ color: "var(--t-muted)", fontSize: "11px", flexShrink: 0 }}>{sub}</span>
    </button>
  );
}

// ─── Add Portfolio Modal ──────────────────────────────────────────────────────

type PortfolioFormType = "paper" | "cex_api" | "on_chain_address";

function AddPortfolioModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (p: PortfolioEntity) => void;
}) {
  const { colors } = useTheme();
  const [name, setName] = useState("");
  const [type, setType] = useState<PortfolioFormType>("cex_api");
  const [exchangeId, setExchangeId] = useState("binance");
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const [chain, setChain] = useState<"ethereum" | "solana">("ethereum");
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError("Name is required"); return; }
    setLoading(true);
    setError(null);

    let credentials: Record<string, string> = {};
    if (type === "cex_api") {
      if (!apiKey.trim() || !secret.trim()) { setError("API key and secret are required"); setLoading(false); return; }
      credentials = { exchange_id: exchangeId, api_key: apiKey.trim(), secret: secret.trim() };
    } else if (type === "on_chain_address") {
      if (!address.trim()) { setError("Wallet address is required"); setLoading(false); return; }
      credentials = { chain, address: address.trim() };
    }

    try {
      const resp = await fetch("/api/portfolios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), type, credentials }),
      });
      if (!resp.ok) throw new Error(await resp.text());
      const portfolio = await resp.json() as PortfolioEntity;
      onCreated(portfolio);

      // Trigger first sync for real portfolios
      if (type !== "paper") {
        fetch(`/api/portfolios/${portfolio.id}/sync`, { method: "POST" }).catch(() => {});
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to create portfolio");
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    backgroundColor: "var(--t-bg)",
    border: `1px solid var(--t-border)`,
    color: "var(--t-text)",
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div
        className="relative z-10 rounded-lg border p-6 w-[380px] shadow-2xl"
        style={{ backgroundColor: "var(--t-panel)", borderColor: "var(--t-border)" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div className="font-mono text-[14px] tracking-widest" style={{ color: colors.accent }}>
            + ADD PORTFOLIO
          </div>
          <button
            onClick={onClose}
            className="font-mono text-[14px] opacity-50 hover:opacity-100 transition-opacity"
            style={{ color: "var(--t-text)" }}
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          {/* Name */}
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>NAME</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My Binance Portfolio"
              className="rounded px-3 py-2 font-mono text-[14px] outline-none"
              style={inputStyle}
            />
          </label>

          {/* Type */}
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>TYPE</span>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as PortfolioFormType)}
              className="rounded px-3 py-2 font-mono text-[14px] outline-none"
              style={inputStyle}
            >
              <option value="paper">◉ Paper Trading</option>
              <option value="cex_api">⬡ CEX API (Binance, Coinbase…)</option>
              <option value="on_chain_address">◎ On-Chain Wallet</option>
            </select>
          </label>

          {/* CEX fields */}
          {type === "cex_api" && (
            <>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>EXCHANGE</span>
                <select
                  value={exchangeId}
                  onChange={(e) => setExchangeId(e.target.value)}
                  className="rounded px-3 py-2 font-mono text-[14px] outline-none"
                  style={inputStyle}
                >
                  <option value="binance">Binance</option>
                  <option value="coinbase">Coinbase Advanced</option>
                  <option value="kraken">Kraken</option>
                  <option value="bybit">Bybit</option>
                  <option value="okx">OKX</option>
                  <option value="kucoin">KuCoin</option>
                  <option value="gate">Gate.io</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>API KEY</span>
                <input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Read-only API key"
                  className="rounded px-3 py-2 font-mono text-[14px] outline-none"
                  style={inputStyle}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>SECRET</span>
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="API secret"
                  className="rounded px-3 py-2 font-mono text-[14px] outline-none"
                  style={inputStyle}
                />
              </label>
              <p className="font-mono text-[14px] leading-tight" style={{ color: "var(--t-muted)" }}>
                ⚠ Use read-only keys. Stored in local SQLite — do not use on shared machines.
              </p>
            </>
          )}

          {/* On-chain fields */}
          {type === "on_chain_address" && (
            <>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>CHAIN</span>
                <select
                  value={chain}
                  onChange={(e) => setChain(e.target.value as "ethereum" | "solana")}
                  className="rounded px-3 py-2 font-mono text-[14px] outline-none"
                  style={inputStyle}
                >
                  <option value="ethereum">Ethereum (ETH + ERC-20)</option>
                  <option value="solana">Solana (SOL + SPL)</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[12px] tracking-widest" style={{ color: "var(--t-muted)" }}>WALLET ADDRESS</span>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={chain === "ethereum" ? "0x…" : "Base58 address"}
                  className="rounded px-3 py-2 font-mono text-[14px] outline-none"
                  style={inputStyle}
                />
              </label>
              <p className="font-mono text-[14px] leading-tight" style={{ color: "var(--t-muted)" }}>
                Public address only — read-only, no private key needed.
              </p>
            </>
          )}

          {error && (
            <p className="font-mono text-[13px]" style={{ color: colors.bear }}>{error}</p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-1 py-2 rounded font-mono text-[13px] tracking-widest font-bold transition-opacity disabled:opacity-50"
            style={{ backgroundColor: colors.accent, color: "var(--t-bg)" }}
          >
            {loading ? "CREATING…" : "CREATE PORTFOLIO"}
          </button>
        </form>
      </div>
    </div>
  );
}

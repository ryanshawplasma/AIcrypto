"""
extension.py — Aether Ledger
==============================
Omniverse Kit extension entry point for the three-zone crypto metaverse.

Zone layout
───────────
  Zone 1 — Liquidity Chasm    X=0,    Y=0,   Z=0   (canyon runs along Z)
  Zone 2 — DeFi Yield Orchard X=-300, Y=80,  Z=0   (floating Fibonacci biomes)
  Zone 3 — Liquid DAO Citadel X=+300, Y=0,   Z=0   (mercury spire tower)

Subsystem wiring
────────────────
  AetherWebSocketClient   ← backend WS stream (FastAPI /ws)
        │
        ├─ price_callback    → PriceNodeController.on_price_tick()
        │                      YieldOrchardGenerator.ingest_coins()
        │                      DAOCitadelGenerator.ingest_coins()
        │
        ├─ orderbook_callback → LiquidityCanyonGenerator.ingest_dataframe()
        │                        PriceNodeController.set_ref_price()
        │
        └─ regime_callback   → DAOCitadelGenerator.ingest_regime()

The Kit update-event stream drives PriceNodeController.update(dt) every
frame so the LERP sphere runs at GPU frame-rate regardless of WS tick rate.

Running without Kit (standalone / testing)
──────────────────────────────────────────
  All omni.* calls are guarded.  Use StandaloneDriver for that path.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from pxr import Usd, UsdGeom

from .canyon_generator import LiquidityCanyonGenerator, CanyonConfig
from .price_node        import PriceNodeController
from .datalink          import DataLinkLogic
from .ws_client         import AetherWebSocketClient
from .yield_orchard     import YieldOrchardGenerator, OrchardConfig
from .dao_citadel       import DAOCitadelGenerator,   CitadelConfig

log = logging.getLogger(__name__)

_BASE_SCENE = str(Path(__file__).parent.parent.parent / "data" / "base_scene.usda")

# ─── Guard: omni.* only inside Kit ──────────────────────────────────────────
try:
    import omni.ext
    import omni.kit.app
    import omni.usd
    import carb
    _KIT_AVAILABLE = True
except ImportError:
    _KIT_AVAILABLE = False


# ─── Kit Extension ────────────────────────────────────────────────────────────

if _KIT_AVAILABLE:

    class AetherLedgerExtension(omni.ext.IExt):
        """
        Omniverse Kit extension — three-zone crypto metaverse.
        Enable via Extensions Manager or add to your app's extension list.
        """

        def on_startup(self, ext_id: str) -> None:
            log.info("[AetherLedger] Starting extension %s", ext_id)

            cfg_root = f'exts."{ext_id}"'
            s        = carb.settings.get_settings()

            def _s(key: str, default):
                return s.get(f"{cfg_root}.{key}") or default

            # ── Shared settings ────────────────────────────────────────────────
            ws_url     = _s("ws_url",           "ws://localhost:8080/ws")
            whale_thr  = float(_s("mega_whale_threshold", 1_000_000.0))

            # ── Canyon (Zone 1) settings ───────────────────────────────────────
            z_scale    = float(_s("z_scale",          0.08))
            lerp_speed = float(_s("lerp_speed",       10.0))
            half_width = float(_s("canyon_half_width", 6.0))
            blk_h      = float(_s("block_height",      3.5))
            min_d      = float(_s("wall_min_depth",    0.5))
            log_sc     = float(_s("wall_log_scale",    9.0))
            tick_d     = float(_s("price_tick_depth",  0.75))
            hover_y    = float(_s("sphere_hover_height", 4.5))
            sphere_r   = float(_s("sphere_radius",    1.2))

            # ── Yield Orchard (Zone 2) settings ───────────────────────────────
            max_biomes  = int  (_s("orchard_max_biomes",    8))
            apy_scale   = float(_s("orchard_apy_scale",     1.4))
            biome_spread= float(_s("orchard_biome_spread",  45.0))

            # ── DAO Citadel (Zone 3) settings ──────────────────────────────────
            spire_max_h = float(_s("citadel_spire_height",  110.0))
            vol_scale   = float(_s("citadel_vol_scale",     0.45))

            # ── USD Stage ─────────────────────────────────────────────────────
            usd_ctx     = omni.usd.get_context()
            usd_ctx.open_stage(_BASE_SCENE)
            self._stage = usd_ctx.get_stage()

            # ── Zone 1 — Liquidity Canyon ─────────────────────────────────────
            canyon_cfg = CanyonConfig(
                canyon_half_width = half_width,
                block_height      = blk_h,
                wall_min_depth    = min_d,
                wall_log_scale    = log_sc,
                price_tick_depth  = tick_d,
                z_scale           = z_scale,
            )
            self._canyon = LiquidityCanyonGenerator(self._stage, canyon_cfg)
            self._canyon.bootstrap()

            self._price_node = PriceNodeController(
                self._stage,
                z_scale    = z_scale,
                lerp_speed = lerp_speed,
                hover_y    = hover_y,
                radius     = sphere_r,
            )
            self._price_node.bootstrap()

            self._datalink = DataLinkLogic(self._stage)
            self._datalink.start()

            # ── Zone 2 — Yield Orchard ────────────────────────────────────────
            orchard_cfg = OrchardConfig(
                max_biomes   = max_biomes,
                apy_scale    = apy_scale,
                biome_spread = biome_spread,
            )
            self._orchard = YieldOrchardGenerator(self._stage, orchard_cfg)
            self._orchard.bootstrap()

            # ── Zone 3 — DAO Citadel ──────────────────────────────────────────
            citadel_cfg = CitadelConfig(
                spire_height = spire_max_h,
                vol_scale    = vol_scale,
            )
            self._citadel = DAOCitadelGenerator(self._stage, citadel_cfg)
            self._citadel.bootstrap()

            # ── WebSocket client ──────────────────────────────────────────────
            self._ws = AetherWebSocketClient(
                url                  = ws_url,
                price_callback       = self._price_node.on_price_tick,
                orderbook_callback   = self._on_orderbook,
                coins_callback       = self._on_coins,
                regime_callback      = self._on_regime,
                mega_whale_threshold = whale_thr,
            )
            asyncio.ensure_future(self._ws.start())

            # ── Frame update subscription ─────────────────────────────────────
            self._update_sub = (
                omni.kit.app.get_app()
                .get_update_event_stream()
                .create_subscription_to_pop(
                    self._on_frame_update,
                    name="aether_ledger_frame",
                )
            )

            log.info(
                "[AetherLedger] All three zones running — WS → %s\n"
                "  Zone 1  Liquidity Chasm   (X=0)\n"
                "  Zone 2  Yield Orchard     (X=-300, Y=+80)\n"
                "  Zone 3  DAO Citadel       (X=+300)",
                ws_url,
            )

        def on_shutdown(self) -> None:
            log.info("[AetherLedger] Shutting down")
            self._update_sub = None
            asyncio.ensure_future(self._ws.stop())
            self._datalink.stop()

        # ── Callbacks ─────────────────────────────────────────────────────────

        def _on_frame_update(self, event) -> None:
            dt = event.payload.get("dt", 0.016)
            self._price_node.update(float(dt))

        def _on_orderbook(self, df, ref_price: float) -> None:
            try:
                self._canyon.ingest_dataframe(df, ref_price=ref_price)
                self._price_node.set_ref_price(ref_price)
            except Exception as exc:
                log.exception("[AetherLedger] Orderbook ingest error: %s", exc)

        def _on_coins(self, coins: list[dict]) -> None:
            """Route price_update coin list to Orchard + Citadel."""
            try:
                self._orchard.ingest_coins(coins)
            except Exception as exc:
                log.exception("[AetherLedger] Orchard coin ingest error: %s", exc)
            try:
                self._citadel.ingest_coins(coins)
            except Exception as exc:
                log.exception("[AetherLedger] Citadel coin ingest error: %s", exc)

        def _on_regime(self,
                        regime:         str,
                        volatility_pct: float,
                        whale_count:    int) -> None:
            try:
                self._citadel.ingest_regime(regime, volatility_pct, whale_count)
            except Exception as exc:
                log.exception("[AetherLedger] Citadel regime ingest error: %s", exc)


# ─── Standalone driver (no Kit required) ──────────────────────────────────────

class StandaloneDriver:
    """
    Headless driver that creates a USD stage on disk and exercises all three
    zone generators without a Kit runtime.  Used for local testing and CI.

    Usage
    ─────
        driver = StandaloneDriver("output.usda")
        driver.bootstrap()
        driver.inject_demo_data()
        driver.save("output.usda")
    """

    def __init__(self, output_path: str = "aether_ledger_test.usda") -> None:
        self._output  = output_path
        self._stage:   Usd.Stage | None                  = None
        self._canyon:  LiquidityCanyonGenerator | None   = None
        self._node:    PriceNodeController | None        = None
        self._link:    DataLinkLogic | None              = None
        self._orchard: YieldOrchardGenerator | None      = None
        self._citadel: DAOCitadelGenerator | None        = None

    def bootstrap(self, ref_price: float = 67_000.0) -> None:
        self._stage = Usd.Stage.Open(_BASE_SCENE)
        UsdGeom.SetStageUpAxis(self._stage, UsdGeom.Tokens.y)

        # Zone 1 — Liquidity Canyon
        self._canyon = LiquidityCanyonGenerator(self._stage, CanyonConfig(z_scale=0.08))
        self._canyon.bootstrap()

        self._node = PriceNodeController(self._stage, z_scale=0.08)
        self._node.bootstrap(ref_price=ref_price)

        self._link = DataLinkLogic(self._stage)

        # Zone 2 — Yield Orchard
        self._orchard = YieldOrchardGenerator(self._stage)
        self._orchard.bootstrap()

        # Zone 3 — DAO Citadel
        self._citadel = DAOCitadelGenerator(self._stage)
        self._citadel.bootstrap()

        log.info("[Standalone] All three zones bootstrapped (ref_price=%.2f)", ref_price)

    def inject_demo_data(self,
                          ref_price: float = 67_000.0,
                          n_levels:  int   = 10) -> None:
        """Push synthetic data across all three zones."""
        import polars as pl
        import math as _math

        # ── Zone 1: synthetic order-book ─────────────────────────────────────
        rows = []
        tick = ref_price * 0.0005
        for i in range(1, n_levels + 1):
            vol = 5_000_000.0 * _math.exp(-0.3 * i)
            rows += [
                {"price": ref_price - tick * i, "volume_usd": vol,
                 "side": "bid", "is_mega_whale": vol > 2_000_000},
                {"price": ref_price + tick * i, "volume_usd": vol * 0.9,
                 "side": "ask", "is_mega_whale": (vol * 0.9) > 2_000_000},
            ]
        df = pl.DataFrame(rows)
        self._canyon.ingest_dataframe(df, ref_price=ref_price)
        self._node.on_price_tick(ref_price + tick * 2, ref_price=ref_price)

        # ── Zone 2: synthetic coins for orchard biomes ────────────────────────
        demo_coins = [
            {"symbol": "BTC",  "price": 67_000, "volume_24h": 28e9,  "change_24h":  2.1},
            {"symbol": "ETH",  "price":  3_500, "volume_24h": 15e9,  "change_24h":  3.4},
            {"symbol": "SOL",  "price":    180, "volume_24h":  4e9,  "change_24h":  8.2},
            {"symbol": "BNB",  "price":    600, "volume_24h":  3e9,  "change_24h": -1.5},
            {"symbol": "AVAX", "price":     42, "volume_24h":  2e9,  "change_24h":  5.7},
            {"symbol": "MATIC","price":    0.9, "volume_24h":  1.5e9,"change_24h": -3.2},
            {"symbol": "LINK", "price":     18, "volume_24h":  1e9,  "change_24h":  4.1},
            {"symbol": "UNI",  "price":     12, "volume_24h":  0.8e9,"change_24h": -0.8},
        ]
        self._orchard.ingest_coins(demo_coins)

        # ── Zone 3: regime + coin data for citadel ────────────────────────────
        self._citadel.ingest_regime("BULL_BREAKOUT", volatility_pct=22.5, whale_count=7)
        self._citadel.ingest_coins(demo_coins)

        log.info("[Standalone] Demo data injected across all three zones")

    def simulate_price_update(self, new_price: float, dt: float = 0.016) -> None:
        if self._node:
            self._node.on_price_tick(new_price)
            self._node.update(dt)

    def test_datalink(self, prim_path: str) -> None:
        if self._link:
            self._link.trigger_for_path(prim_path)

    def save(self, path: str | None = None) -> str:
        dest = path or self._output
        if self._stage:
            self._stage.Export(dest)
            log.info("[Standalone] USD scene exported → %s", dest)
        return dest

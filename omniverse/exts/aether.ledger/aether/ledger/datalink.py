"""
datalink.py — Aether Ledger
=============================
Listens to the Omniverse viewport selection and shows a floating UI overlay
whenever a liquidity-block prim (/AetherLedger/LiquidityCanyon/**) is picked.

The overlay displays:
  • Price level (USD)
  • Total volume (USD notional)
  • Side  (BID / ASK)
  • Mega-whale flag with a visual warning banner

Custom USD attributes written by canyon_generator.py that we read here:
  aether:price_level   (double)
  aether:volume_usd    (double)
  aether:side          (string)
  aether:is_mega_whale (bool)

Kit APIs used
─────────────
  omni.usd.get_context()        — stage + selection access
  omni.usd.StageEventType       — SELECTION_CHANGED event
  omni.ui                       — floating window / widgets
  omni.kit.notification_manager — optional toast for mega-whale events
  carb.log_*                    — structured logging inside Kit
"""

from __future__ import annotations

import logging

log = logging.getLogger(__name__)

# ── Guard: these modules only exist inside Omniverse Kit ─────────────────────
try:
    import omni.ui as ui
    import omni.usd
    import carb
    _KIT_AVAILABLE = True
except ImportError:
    _KIT_AVAILABLE = False
    log.warning("[DataLink] omni.* not available — running outside Kit (stub mode)")

from pxr import Usd

# ─── Constants ────────────────────────────────────────────────────────────────
_CANYON_PREFIX  = "/AetherLedger/LiquidityCanyon"
_OVERLAY_W      = 340
_OVERLAY_H      = 210

# Colour palette (RGBA as 0xAABBGGRR for omni.ui)
_COL_BG         = 0xE6120C0A   # near-black with 90 % opacity
_COL_TITLE      = 0xFFD4AF37   # gold
_COL_BID        = 0xFF30E860   # vivid green
_COL_ASK        = 0xFF3060E8   # vivid blue
_COL_WHALE      = 0xFF00FFBF   # teal
_COL_WHALE_WARN = 0xFF00CCFF   # bright cyan
_COL_LABEL      = 0xFFBBBBBB   # light grey
_COL_VALUE      = 0xFFFFFFFF   # white


# ─── Standalone overlay widget (no Kit dependency in constructor) ─────────────

class _OverlayWindow:
    """
    A persistent omni.ui.Window that is shown/hidden as selection changes.
    Instantiated lazily on first click so Kit's UI system is always ready.
    """

    def __init__(self) -> None:
        self._win: "ui.Window | None" = None

    def show(self, data: dict) -> None:
        """Rebuild and display the overlay with the given block metadata."""
        if not _KIT_AVAILABLE:
            log.info("[DataLink] Block selected: %s", data)
            return

        self._destroy()

        price      : float = data.get("price_level", 0.0)
        volume     : float = data.get("volume_usd",  0.0)
        side       : str   = data.get("side",         "?").upper()
        is_whale   : bool  = bool(data.get("is_mega_whale", False))
        prim_path  : str   = data.get("prim_path", "")

        side_col  = _COL_BID if side == "BID" else _COL_ASK

        self._win = ui.Window(
            "Liquidity Block  ·  Aether Ledger",
            width=_OVERLAY_W,
            height=_OVERLAY_H,
            flags=(
                ui.WINDOW_FLAGS_NO_COLLAPSE |
                ui.WINDOW_FLAGS_NO_RESIZE   |
                ui.WINDOW_FLAGS_NO_SCROLLBAR
            ),
        )
        self._win.frame.set_style({"background_color": _COL_BG, "border_radius": 8})

        with self._win.frame:
            with ui.VStack(spacing=6):
                # ── Header ────────────────────────────────────────────────────
                ui.Spacer(height=6)
                with ui.HStack():
                    ui.Spacer(width=10)
                    ui.Label(
                        f"{'BID WALL' if side == 'BID' else 'ASK WALL'}",
                        style={"color": side_col, "font_size": 18,
                               "font_weight": "Bold"},
                    )

                ui.Line(style={"color": side_col, "border_width": 1})
                ui.Spacer(height=2)

                # ── Metrics ───────────────────────────────────────────────────
                def _row(label: str, value: str, val_col: int = _COL_VALUE):
                    with ui.HStack(height=22):
                        ui.Spacer(width=10)
                        ui.Label(label, width=130,
                                 style={"color": _COL_LABEL, "font_size": 13})
                        ui.Label(value,
                                 style={"color": val_col, "font_size": 13,
                                        "font_weight": "Bold"})

                _row("Price Level", f"${price:,.2f}")
                _row("Volume (USD)", f"${volume:,.0f}")
                _row("Side", side, side_col)
                _row("Prim", prim_path.split("/")[-1],
                     style_col := _COL_LABEL)   # short name only

                # ── Mega-whale banner ─────────────────────────────────────────
                if is_whale:
                    ui.Spacer(height=4)
                    ui.Line(style={"color": _COL_WHALE, "border_width": 1})
                    with ui.HStack(height=28):
                        ui.Spacer(width=10)
                        ui.Label(
                            "🐋  MEGA WHALE ON-CHAIN SIGNATURE",
                            style={"color": _COL_WHALE_WARN,
                                   "font_size": 13,
                                   "font_weight": "Bold"},
                        )
                else:
                    ui.Spacer(height=8)

        # Raise a toast for whale events so traders can't miss it
        if is_whale:
            self._toast_whale(price, volume, side)

    def hide(self) -> None:
        self._destroy()

    def _destroy(self) -> None:
        if self._win is not None:
            self._win.destroy()
            self._win = None

    @staticmethod
    def _toast_whale(price: float, volume: float, side: str) -> None:
        try:
            import omni.kit.notification_manager as nm
            nm.post_notification(
                f"🐋 Mega Whale {side} @ ${price:,.0f}  |  ${volume / 1e6:.2f}M",
                hide_after_timeout=True,
                duration=6,
                status=nm.NotificationStatus.WARNING,
            )
        except Exception:
            pass   # notification_manager optional


# ─── Core DataLink logic ──────────────────────────────────────────────────────

class DataLinkLogic:
    """
    Subscribes to the Kit stage-event stream and shows the overlay on
    every SELECTION_CHANGED event that involves a canyon block prim.

    Lifecycle
    ─────────
        link = DataLinkLogic(stage)
        link.start()        # called by the extension on_startup
        link.stop()         # called by the extension on_shutdown
    """

    def __init__(self, stage: Usd.Stage) -> None:
        self._stage   = stage
        self._overlay = _OverlayWindow()
        self._sub     = None       # event subscription handle

    # ── Start / stop ──────────────────────────────────────────────────────────

    def start(self) -> None:
        if not _KIT_AVAILABLE:
            log.warning("[DataLink] start() called outside Kit — no-op")
            return

        ctx = omni.usd.get_context()
        self._sub = ctx.get_stage_event_stream().create_subscription_to_pop(
            self._on_stage_event,
            name="aether_ledger_datalink",
        )
        log.info("[DataLink] Selection listener active")

    def stop(self) -> None:
        self._sub = None          # releases the subscription
        self._overlay.hide()
        log.info("[DataLink] Stopped")

    # ── Event handler ─────────────────────────────────────────────────────────

    def _on_stage_event(self, event) -> None:
        """Fires on every USD stage event; we only care about SELECTION_CHANGED."""
        if not _KIT_AVAILABLE:
            return

        try:
            etype = omni.usd.StageEventType(event.type)
        except ValueError:
            return

        if etype != omni.usd.StageEventType.SELECTION_CHANGED:
            return

        selected = omni.usd.get_context().get_selection().get_selected_prim_paths()
        if not selected:
            self._overlay.hide()
            return

        # Use the first selected prim
        path = selected[0]
        if not path.startswith(_CANYON_PREFIX):
            self._overlay.hide()
            return

        self._on_block_selected(path)

    def _on_block_selected(self, prim_path: str) -> None:
        """Read semantic USD attributes and drive the overlay."""
        prim = self._stage.GetPrimAtPath(prim_path)
        if not prim.IsValid():
            self._overlay.hide()
            return

        def _get(name: str, default):
            a = prim.GetAttribute(name)
            return a.Get() if a.IsValid() else default

        data = {
            "prim_path":    prim_path,
            "price_level":  _get("aether:price_level",   0.0),
            "volume_usd":   _get("aether:volume_usd",    0.0),
            "side":         _get("aether:side",          "unknown"),
            "is_mega_whale":_get("aether:is_mega_whale", False),
        }

        log.debug("[DataLink] Block selected: %s", data)
        self._overlay.show(data)

    # ── Programmatic trigger (for testing outside Kit) ────────────────────────

    def trigger_for_path(self, prim_path: str) -> None:
        """Manually trigger the overlay for a given USD prim path."""
        self._on_block_selected(prim_path)

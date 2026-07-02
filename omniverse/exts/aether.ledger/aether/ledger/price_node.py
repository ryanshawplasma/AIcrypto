"""
price_node.py — Aether Ledger
===============================
Controls the emissive spot-price sphere that floats at the centre of the
Liquidity Canyon and smoothly tracks the live price along the Z-axis.

USD prim managed here
─────────────────────
/AetherLedger/PriceNode/SpotSphere   ← UsdGeom.Sphere with emissive material

Coordinate convention (shared with canyon_generator.py)
────────────────────────────────────────────────────────
  Z   = price axis   (Z = (price − ref_price) × z_scale)
  Y   = sphere hover height (fixed)
  X   = 0           (sphere always centred in the canyon gap)

LERP algorithm
──────────────
  Frame-rate independent exponential decay:
      new_z = current_z + (target_z − current_z) × (1 − exp(−lerp_speed × dt))

  This never overshoots, runs at any frame-rate, and asymptotically
  approaches the target — producing a buttery-smooth animation under
  tick frequencies up to several hundred Hz.
"""

from __future__ import annotations

import logging
import math
import time
from threading import Lock

from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

log = logging.getLogger(__name__)

# ─── USD scene paths ──────────────────────────────────────────────────────────
_NODE_ROOT  = "/AetherLedger/PriceNode"
_SPHERE_PATH = f"{_NODE_ROOT}/SpotSphere"
_LIGHT_PATH  = f"{_NODE_ROOT}/SphereLight"
_LOOKS       = "/AetherLedger/LiquidityCanyon/Looks"
_MAT_SPHERE  = f"{_LOOKS}/SphereMat"


class PriceNodeController:
    """
    Drives the SpotSphere prim via a LERP update loop.

    The update loop is driven externally (by the Kit frame event), so this
    class is purely state-management — no threads, no timers.

    Usage
    ─────
        node = PriceNodeController(stage, z_scale=0.08)
        node.bootstrap(ref_price=67_000.0)

        # called by the WebSocket message handler (any thread):
        node.on_price_tick(67_250.0)

        # called every frame from the Kit update event (main thread):
        node.update(dt=0.016)
    """

    def __init__(self,
                 stage:       Usd.Stage,
                 z_scale:     float = 0.08,
                 lerp_speed:  float = 10.0,
                 hover_y:     float = 4.5,
                 radius:      float = 1.2):
        self._stage      = stage
        self._z_scale    = z_scale
        self._lerp_speed = lerp_speed
        self._hover_y    = hover_y
        self._radius     = radius

        self._ref_price    = 0.0
        self._current_z    = 0.0
        self._target_z     = 0.0

        # Thread-safe target update from WebSocket callbacks
        self._target_lock  = Lock()
        self._last_price   = 0.0
        self._tick_count   = 0
        self._last_tick_ts = 0.0

    # ── One-time scene setup ───────────────────────────────────────────────────

    def bootstrap(self, ref_price: float = 0.0) -> None:
        """
        Create or locate the SpotSphere prim and apply its emissive material.
        Call once after base_scene.usda is loaded.
        """
        self._ref_price = ref_price
        stage = self._stage

        # Ensure parent scope exists
        if not stage.GetPrimAtPath(_NODE_ROOT).IsValid():
            UsdGeom.Xform.Define(stage, _NODE_ROOT)

        # ── SpotSphere ─────────────────────────────────────────────────────────
        prim = stage.GetPrimAtPath(_SPHERE_PATH)
        if not prim.IsValid():
            sphere = UsdGeom.Sphere.Define(stage, _SPHERE_PATH)
            sphere.CreateRadiusAttr(self._radius)
        else:
            UsdGeom.Sphere(prim).GetRadiusAttr().Set(self._radius)

        UsdGeom.XformCommonAPI(stage.GetPrimAtPath(_SPHERE_PATH)).SetTranslate(
            Gf.Vec3d(0.0, self._hover_y, self._current_z)
        )

        # ── Emissive material (UsdPreviewSurface — renders in any viewer) ──────
        self._make_sphere_material()

        # ── Co-located sphere light so it illuminates nearby canyon walls ──────
        self._make_sphere_light()

        log.info("[PriceNode] Bootstrap complete — ref_price=%.2f", ref_price)

    def _make_sphere_material(self) -> None:
        stage  = self._stage
        mat    = UsdShade.Material.Define(stage, _MAT_SPHERE)
        shader = UsdShade.Shader.Define(stage, f"{_MAT_SPHERE}/Shader")
        shader.CreateIdAttr("UsdPreviewSurface")
        shader.CreateInput("diffuseColor",  Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.9,  0.95, 1.0))
        shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.5,  0.8,  1.0))
        shader.CreateInput("roughness",     Sdf.ValueTypeNames.Float).Set(0.0)
        shader.CreateInput("metallic",      Sdf.ValueTypeNames.Float).Set(0.0)
        out = shader.CreateOutput("surface", Sdf.ValueTypeNames.Token)
        mat.CreateSurfaceOutput().ConnectToSource(out)

        sphere_prim = stage.GetPrimAtPath(_SPHERE_PATH)
        if sphere_prim.IsValid():
            UsdShade.MaterialBindingAPI(sphere_prim).Bind(mat)

    def _make_sphere_light(self) -> None:
        stage = self._stage
        prim  = stage.GetPrimAtPath(_LIGHT_PATH)
        if prim.IsValid():
            light = UsdLux.SphereLight(prim)
        else:
            light = UsdLux.SphereLight.Define(stage, _LIGHT_PATH)

        light.CreateIntensityAttr(12_000.0)
        light.CreateColorAttr(Gf.Vec3f(0.5, 0.8, 1.0))
        light.CreateRadiusAttr(self._radius * 1.05)

        UsdGeom.XformCommonAPI(light).SetTranslate(
            Gf.Vec3d(0.0, self._hover_y, self._current_z)
        )

    # ── Thread-safe price tick ingestion ──────────────────────────────────────

    def on_price_tick(self, price: float, ref_price: float | None = None) -> None:
        """
        Called from the WebSocket thread whenever a new price tick arrives.
        Thread-safe: only writes to _target_z under a lock.

        Parameters
        ──────────
        price      Current spot price in USD.
        ref_price  Optional new reference price (updates the Z-origin).
                   Pass None to keep the existing ref_price.
        """
        with self._target_lock:
            if ref_price is not None:
                self._ref_price = ref_price
            self._target_z   = (price - self._ref_price) * self._z_scale
            self._last_price  = price
            self._tick_count += 1
            self._last_tick_ts = time.monotonic()

    # ── Per-frame update (Kit main thread) ────────────────────────────────────

    def update(self, dt: float) -> None:
        """
        Called every frame from the Kit update event stream.
        Smoothly interpolates _current_z toward _target_z using exponential LERP.

        Parameters
        ──────────
        dt   Frame delta-time in seconds (from omni.kit.app update event payload).
        """
        if dt <= 0.0:
            return

        with self._target_lock:
            target_z = self._target_z

        # Exponential decay LERP — frame-rate independent, no overshoot
        alpha          = 1.0 - math.exp(-self._lerp_speed * dt)
        new_z          = self._current_z + (target_z - self._current_z) * alpha
        self._current_z = new_z

        # Skip USD write if movement is negligible (< 0.001 world-unit)
        if abs(new_z - target_z) < 1e-3 and abs(new_z - self._current_z) < 1e-4:
            return

        self._apply_position(new_z)

    def _apply_position(self, z: float) -> None:
        """Write the new Z position to both the sphere and its companion light."""
        pos = Gf.Vec3d(0.0, self._hover_y, z)

        sphere_prim = self._stage.GetPrimAtPath(_SPHERE_PATH)
        if sphere_prim.IsValid():
            UsdGeom.XformCommonAPI(sphere_prim).SetTranslate(pos)

        light_prim = self._stage.GetPrimAtPath(_LIGHT_PATH)
        if light_prim.IsValid():
            UsdGeom.XformCommonAPI(light_prim).SetTranslate(pos)

    # ── Tuning ────────────────────────────────────────────────────────────────

    def set_lerp_speed(self, speed: float) -> None:
        """Adjust LERP responsiveness at runtime. 10 = snappy, 3 = floaty."""
        self._lerp_speed = max(0.5, speed)

    def set_ref_price(self, ref_price: float) -> None:
        """
        Shift the Z-origin to a new reference price.
        Recalculates the target Z so the sphere jumps to the correct position.
        """
        with self._target_lock:
            self._ref_price = ref_price
            self._target_z  = (self._last_price - ref_price) * self._z_scale

    # ── Diagnostics ───────────────────────────────────────────────────────────

    @property
    def current_price(self) -> float:
        return self._last_price

    @property
    def current_z(self) -> float:
        return self._current_z

    @property
    def tick_count(self) -> int:
        return self._tick_count

    @property
    def ticks_per_second(self) -> float:
        elapsed = time.monotonic() - self._last_tick_ts
        return 0.0 if elapsed > 5.0 else self._tick_count / max(1.0, elapsed)

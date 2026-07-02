"""
canyon_generator.py — Aether Ledger
====================================
Builds and live-updates the Liquidity Canyon USD geometry from a Polars
DataFrame of clustered order-book depth data.

USD scene sub-tree managed here
────────────────────────────────
/AetherLedger/LiquidityCanyon/
    LeftWall/           ← Bid blocks   (ObsidianBid.mdl)
        Bid_0000
        Bid_0001
        ...
    RightWall/          ← Ask blocks   (MetallicAsk.mdl)
        Ask_0000
        Ask_0001
        ...
    CanyonFloor         ← dark marble plane (base_scene.usda)

Expected DataFrame schema (polars)
───────────────────────────────────
┌──────────────┬────────────────┬────────┬────────────────┐
│ price        │ volume_usd     │ side   │ is_mega_whale  │
│ f64          │ f64            │ str    │ bool           │
└──────────────┴────────────────┴────────┴────────────────┘

Coordinate mapping
──────────────────
  Z-axis  = price axis   (Z = (price − ref_price) × z_scale)
  X-axis  = wall axis    (bids: −X wall,  asks: +X wall)
  Y-axis  = up           (blocks rest on canyon floor at Y = 0)

Block X-depth (wall thickness)
──────────────────────────────
  hx = wall_min_depth + wall_log_scale × log₁₀(volume_usd / 1 000 + 1)
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade

if TYPE_CHECKING:
    import polars as pl

log = logging.getLogger(__name__)

# ─── MDL asset paths (resolved relative to the extension root) ────────────────
_EXT_ROOT    = Path(__file__).parent.parent.parent   # …/aether.ledger/
_MDL_OBSIDIAN = str(_EXT_ROOT / "mdl" / "ObsidianBid.mdl")
_MDL_METALLIC = str(_EXT_ROOT / "mdl" / "MetallicAsk.mdl")

# ─── USD prim paths ───────────────────────────────────────────────────────────
_ROOT      = "/AetherLedger"
_CANYON    = f"{_ROOT}/LiquidityCanyon"
_LEFT      = f"{_CANYON}/LeftWall"
_RIGHT     = f"{_CANYON}/RightWall"
_LOOKS     = f"{_CANYON}/Looks"
_MAT_BID   = f"{_LOOKS}/ObsidianBid"
_MAT_ASK   = f"{_LOOKS}/MetallicAsk"
_MAT_FLOOR = f"{_LOOKS}/Floor"


# ─── Tunable scene parameters ─────────────────────────────────────────────────

@dataclass
class CanyonConfig:
    canyon_half_width: float = 6.0    # half-gap between bid/ask wall (world-units)
    block_height:      float = 3.5    # Y full-height of each block
    wall_min_depth:    float = 0.5    # minimum X half-extent
    wall_log_scale:    float = 9.0    # log₁₀ volume → X half-extent multiplier
    price_tick_depth:  float = 0.75   # Z half-extent per tick
    z_scale:           float = 0.08   # world-units per USD price dollar
    ref_price:         float = 0.0    # updated each ingest call


# ─── Box mesh geometry ────────────────────────────────────────────────────────

def _box_points(hx: float, hy: float, hz: float) -> list[Gf.Vec3f]:
    """
    24-vertex box (4 unique vertices per face) at the origin.
    Half-extents: hx, hy, hz.  Winding: CCW from outside.
    """
    # fmt: off
    return [
        # Bottom  (Y = -hy)
        Gf.Vec3f(-hx, -hy, -hz), Gf.Vec3f( hx, -hy, -hz),
        Gf.Vec3f( hx, -hy,  hz), Gf.Vec3f(-hx, -hy,  hz),
        # Top     (Y = +hy)
        Gf.Vec3f(-hx,  hy,  hz), Gf.Vec3f( hx,  hy,  hz),
        Gf.Vec3f( hx,  hy, -hz), Gf.Vec3f(-hx,  hy, -hz),
        # Front   (Z = +hz)
        Gf.Vec3f(-hx, -hy,  hz), Gf.Vec3f( hx, -hy,  hz),
        Gf.Vec3f( hx,  hy,  hz), Gf.Vec3f(-hx,  hy,  hz),
        # Back    (Z = -hz)
        Gf.Vec3f( hx, -hy, -hz), Gf.Vec3f(-hx, -hy, -hz),
        Gf.Vec3f(-hx,  hy, -hz), Gf.Vec3f( hx,  hy, -hz),
        # Left    (X = -hx)
        Gf.Vec3f(-hx, -hy, -hz), Gf.Vec3f(-hx, -hy,  hz),
        Gf.Vec3f(-hx,  hy,  hz), Gf.Vec3f(-hx,  hy, -hz),
        # Right   (X = +hx)
        Gf.Vec3f( hx, -hy,  hz), Gf.Vec3f( hx, -hy, -hz),
        Gf.Vec3f( hx,  hy, -hz), Gf.Vec3f( hx,  hy,  hz),
    ]
    # fmt: on


def _box_topology() -> tuple[list[int], list[int], list[Gf.Vec3f]]:
    """
    Shared topology for all box meshes.
    Returns (faceVertexCounts, faceVertexIndices, faceVarying_normals).
    """
    n_bot = Gf.Vec3f( 0, -1,  0)
    n_top = Gf.Vec3f( 0,  1,  0)
    n_fwd = Gf.Vec3f( 0,  0,  1)
    n_bck = Gf.Vec3f( 0,  0, -1)
    n_lft = Gf.Vec3f(-1,  0,  0)
    n_rgt = Gf.Vec3f( 1,  0,  0)

    counts  = [4, 4, 4, 4, 4, 4]
    indices = [0, 1, 2, 3,  4, 5, 6, 7,
               8, 9,10,11, 12,13,14,15,
              16,17,18,19, 20,21,22,23]
    normals = (
        [n_bot] * 4 + [n_top] * 4 +
        [n_fwd] * 4 + [n_bck] * 4 +
        [n_lft] * 4 + [n_rgt] * 4
    )
    return counts, indices, normals


# Compute once — the topology never changes between blocks
_BOX_COUNTS, _BOX_INDICES, _BOX_NORMALS = _box_topology()


def _define_box(stage: Usd.Stage,
                path:  str,
                hx: float, hy: float, hz: float,
                cx: float, cy: float, cz: float) -> UsdGeom.Mesh:
    """Create a hard-edged box mesh prim."""
    mesh = UsdGeom.Mesh.Define(stage, path)
    mesh.CreatePointsAttr(_box_points(hx, hy, hz))
    mesh.CreateFaceVertexCountsAttr(_BOX_COUNTS)
    mesh.CreateFaceVertexIndicesAttr(_BOX_INDICES)
    mesh.CreateNormalsAttr(_BOX_NORMALS)
    mesh.SetNormalsInterpolation(UsdGeom.Tokens.faceVarying)
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    UsdGeom.XformCommonAPI(mesh).SetTranslate(Gf.Vec3d(cx, cy, cz))
    return mesh


def _update_box(stage: Usd.Stage,
                path:  str,
                hx: float, hy: float, hz: float,
                cx: float, cy: float, cz: float) -> None:
    """Update points + translate on an already-existing box mesh prim."""
    prim = stage.GetPrimAtPath(path)
    if not prim.IsValid():
        _define_box(stage, path, hx, hy, hz, cx, cy, cz)
        return
    UsdGeom.Mesh(prim).GetPointsAttr().Set(_box_points(hx, hy, hz))
    UsdGeom.XformCommonAPI(prim).SetTranslate(Gf.Vec3d(cx, cy, cz))


# ─── MDL material factory ─────────────────────────────────────────────────────

def _make_mdl_material(stage:    Usd.Stage,
                        mat_path: str,
                        mdl_file: str,
                        sub_id:   str) -> UsdShade.Material:
    """
    Register an MDL-backed UsdShade.Material.
    Omniverse RTX resolves the MDL asset at render time.
    """
    mat    = UsdShade.Material.Define(stage, mat_path)
    shader = UsdShade.Shader.Define(stage, f"{mat_path}/Shader")

    shader.GetImplementationSourceAttr().Set(UsdShade.Tokens.sourceAsset)
    shader.GetPrim().CreateAttribute(
        "info:mdl:sourceAsset",
        Sdf.ValueTypeNames.Asset, True,
    ).Set(Sdf.AssetPath(mdl_file))
    shader.GetPrim().CreateAttribute(
        "info:mdl:sourceAsset:subIdentifier",
        Sdf.ValueTypeNames.Token, True,
    ).Set(sub_id)

    out = shader.CreateOutput("out", Sdf.ValueTypeNames.Token)
    mat.CreateSurfaceOutput("mdl").ConnectToSource(out)
    mat.CreateDisplacementOutput("mdl").ConnectToSource(out)
    mat.CreateVolumeOutput("mdl").ConnectToSource(out)
    return mat


def _bind(prim: Usd.Prim, mat: UsdShade.Material) -> None:
    UsdShade.MaterialBindingAPI(prim).Bind(mat)


# ─── Per-block semantic attributes (read by DataLinkLogic on click) ───────────

def _write_metadata(prim:         Usd.Prim,
                    price:        float,
                    volume_usd:   float,
                    side:         str,
                    is_mega_whale: bool) -> None:
    def _set(name: str, vtype, val):
        a = prim.GetAttribute(name)
        if not a.IsValid():
            a = prim.CreateAttribute(name, vtype, custom=True)
        a.Set(val)

    _set("aether:price_level",   Sdf.ValueTypeNames.Double, price)
    _set("aether:volume_usd",    Sdf.ValueTypeNames.Double, volume_usd)
    _set("aether:side",          Sdf.ValueTypeNames.String, side)
    _set("aether:is_mega_whale", Sdf.ValueTypeNames.Bool,   is_mega_whale)


# ─── Volume → wall thickness ──────────────────────────────────────────────────

def _vol_to_hx(volume_usd: float, cfg: CanyonConfig) -> float:
    return cfg.wall_min_depth + cfg.wall_log_scale * math.log10(
        max(1.0, volume_usd / 1_000.0) + 1.0
    )


def _price_to_z(price: float, cfg: CanyonConfig) -> float:
    return (price - cfg.ref_price) * cfg.z_scale


# ─── Main generator ───────────────────────────────────────────────────────────

class LiquidityCanyonGenerator:
    """
    Manages /AetherLedger/LiquidityCanyon.

    Typical lifecycle
    ─────────────────
        gen = LiquidityCanyonGenerator(stage)
        gen.bootstrap()                     # call once after loading base scene
        gen.ingest_dataframe(df, spot=67000) # call on every order-book update
    """

    def __init__(self, stage: Usd.Stage, cfg: CanyonConfig | None = None):
        self._stage = stage
        self._cfg   = cfg or CanyonConfig()
        self._bid_paths: list[str] = []
        self._ask_paths: list[str] = []
        self._mat_bid: UsdShade.Material | None = None
        self._mat_ask: UsdShade.Material | None = None

    # ── One-time initialisation ────────────────────────────────────────────────

    def bootstrap(self) -> None:
        """
        Ensure USD scopes exist and register MDL + fallback materials.
        Must be called once after the base_scene.usda layer is loaded.
        """
        stage = self._stage

        for path in (_CANYON, _LEFT, _RIGHT):
            if not stage.GetPrimAtPath(path).IsValid():
                UsdGeom.Xform.Define(stage, path)

        UsdGeom.Scope.Define(stage, _LOOKS)

        self._mat_bid = _make_mdl_material(stage, _MAT_BID, _MDL_OBSIDIAN, "ObsidianBid")
        self._mat_ask = _make_mdl_material(stage, _MAT_ASK, _MDL_METALLIC, "MetallicAsk")
        self._make_floor_mat()

        log.info("[Canyon] Bootstrap complete")

    def _make_floor_mat(self) -> None:
        """UsdPreviewSurface fallback for the canyon floor (non-MDL viewers)."""
        stage  = self._stage
        mat    = UsdShade.Material.Define(stage, _MAT_FLOOR)
        shader = UsdShade.Shader.Define(stage, f"{_MAT_FLOOR}/Shader")
        shader.CreateIdAttr("UsdPreviewSurface")
        shader.CreateInput("diffuseColor",  Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.04, 0.03, 0.08))
        shader.CreateInput("metallic",      Sdf.ValueTypeNames.Float).Set(0.95)
        shader.CreateInput("roughness",     Sdf.ValueTypeNames.Float).Set(0.12)
        shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.05, 0.01, 0.15))
        out = shader.CreateOutput("surface", Sdf.ValueTypeNames.Token)
        mat.CreateSurfaceOutput().ConnectToSource(out)
        floor = stage.GetPrimAtPath(f"{_CANYON}/CanyonFloor")
        if floor.IsValid():
            _bind(floor, mat)

    # ── Public ingestion entry point ───────────────────────────────────────────

    def ingest_dataframe(self,
                          df:        "pl.DataFrame",
                          ref_price: float | None = None) -> None:
        """
        Rebuild the canyon walls from a Polars order-book DataFrame.
        Safe to call on every WebSocket tick — updates prims in-place.

        Parameters
        ──────────
        df         Polars DataFrame with columns:
                     price (f64), volume_usd (f64),
                     side (str: "bid"|"ask"), is_mega_whale (bool)
        ref_price  Spot price used as the Z=0 origin.
                   Auto-derived from mid-spread if omitted.
        """
        import polars as pl

        if df.is_empty():
            return

        _required = {"price", "volume_usd", "side", "is_mega_whale"}
        _missing  = _required - set(df.columns)
        if _missing:
            raise ValueError(f"[Canyon] DataFrame missing: {_missing}")

        # ── Compute reference price ────────────────────────────────────────────
        if ref_price is None:
            bids_px = df.filter(pl.col("side") == "bid")["price"].max()
            asks_px = df.filter(pl.col("side") == "ask")["price"].min()
            ref_price = ((bids_px or 0.0) + (asks_px or 0.0)) / 2.0

        self._cfg.ref_price = ref_price

        # ── Split and sort ─────────────────────────────────────────────────────
        bids = df.filter(pl.col("side") == "bid").sort("price", descending=True)
        asks = df.filter(pl.col("side") == "ask").sort("price", descending=False)

        # ── Remember old paths so we can deactivate stale prims ───────────────
        prev_bid = self._bid_paths
        prev_ask = self._ask_paths

        # ── Build or update walls ──────────────────────────────────────────────
        self._bid_paths = self._build_wall(bids, "bid", _LEFT,  "Bid")
        self._ask_paths = self._build_wall(asks, "ask", _RIGHT, "Ask")

        # ── Deactivate prims from the previous frame that are no longer needed ─
        self._deactivate_stale(prev_bid, self._bid_paths)
        self._deactivate_stale(prev_ask, self._ask_paths)

        log.debug("[Canyon] %d bids / %d asks ingested (ref=%.2f)",
                  len(bids), len(asks), ref_price)

    # ── Internal wall builder ─────────────────────────────────────────────────

    def _build_wall(self,
                    df:       "pl.DataFrame",
                    side:     str,
                    root:     str,
                    prefix:   str) -> list[str]:
        cfg   = self._cfg
        stage = self._stage
        mat   = self._mat_bid if side == "bid" else self._mat_ask
        sx    = -1.0 if side == "bid" else 1.0   # −X for bids, +X for asks
        paths: list[str] = []

        for i, row in enumerate(df.iter_rows(named=True)):
            price:        float = row["price"]
            vol:          float = row["volume_usd"]
            is_whale:     bool  = bool(row["is_mega_whale"])
            path: str           = f"{root}/{prefix}_{i:04d}"
            paths.append(path)

            # ── Block half-extents ─────────────────────────────────────────────
            hx = _vol_to_hx(vol, cfg)
            hy = cfg.block_height / 2.0
            hz = cfg.price_tick_depth / 2.0

            # ── World-space centre ─────────────────────────────────────────────
            cx = sx * (cfg.canyon_half_width + hx)   # wall faces the canyon gap
            cy = hy                                   # bottom at Y = 0
            cz = _price_to_z(price, cfg)

            # ── Create or update ───────────────────────────────────────────────
            if stage.GetPrimAtPath(path).IsValid():
                _update_box(stage, path, hx, hy, hz, cx, cy, cz)
            else:
                mesh = _define_box(stage, path, hx, hy, hz, cx, cy, cz)
                mesh.GetPrim().SetActive(True)
                if mat:
                    _bind(mesh.GetPrim(), mat)

            prim = stage.GetPrimAtPath(path)

            # Ensure active (might have been deactivated in a prior frame)
            prim.SetActive(True)

            # ── Semantic metadata for DataLinkLogic ───────────────────────────
            _write_metadata(prim, price, vol, side, is_whale)

            # ── Mega-whale visual marker: teal displayColor tint ──────────────
            if is_whale:
                disp = UsdGeom.PrimvarsAPI(prim).CreatePrimvar(
                    "displayColor",
                    Sdf.ValueTypeNames.Color3fArray,
                    UsdGeom.Tokens.constant,
                )
                disp.Set([Gf.Vec3f(0.00, 1.00, 0.75)])

        return paths

    # ── Stale prim deactivation ───────────────────────────────────────────────

    def _deactivate_stale(self,
                           old_paths: list[str],
                           new_paths: list[str]) -> None:
        active_set = set(new_paths)
        for path in old_paths:
            if path not in active_set:
                prim = self._stage.GetPrimAtPath(path)
                if prim.IsValid():
                    prim.SetActive(False)   # hide, don't delete — cheap & reversible

    # ── Public accessors ──────────────────────────────────────────────────────

    @property
    def bid_paths(self) -> list[str]:
        return list(self._bid_paths)

    @property
    def ask_paths(self) -> list[str]:
        return list(self._ask_paths)

    @property
    def all_block_paths(self) -> list[str]:
        return self._bid_paths + self._ask_paths

    @property
    def config(self) -> CanyonConfig:
        return self._cfg

"""
yield_orchard.py — Aether Ledger
==================================
Builds and live-updates the DeFi Yield Orchard — floating glass biomes
arranged in a Fibonacci golden-angle spiral, each containing bioluminescent
crystalline formations that represent live DeFi yield and price data.

USD scene sub-tree managed here
────────────────────────────────
/AetherLedger/YieldOrchard/
    Looks/
        BiomeCrystalBull   ← neon violet emissive cone  (positive return)
        BiomeCrystalBear   ← neon cyan emissive cone    (negative return)
        BiomeGlass         ← translucent glass sphere enclosure
        WalkwayMat         ← emissive teal walkway arch torus
    Biome_0000/
        BiomeSphere        ← glass enclosure  (UsdGeom.Sphere)
        FibSpiral/
            Crystal_000    ← inner cone  (UsdGeom.Cone)
            Crystal_001
            ...            (crystal_count per biome, Fibonacci-spaced)
        WalkwayArch        ← connecting torus to next biome (UsdGeom.Mesh)
    Biome_0001/
        ...

Coordinate convention
──────────────────────
  Zone origin:  X = −300, Y = 80, Z = 0  (floating above and left of canyon)
  Fibonacci golden-angle spiral in the local X/Z plane
  Each biome is placed at  pos = spiral(i) + zone_origin
  Crystal height = crystal_base_h + |change_24h| × apy_scale

Data mapping  (from price_update WS topic)
───────────────────────────────────────────
  Biome      → coin (up to max_biomes, ordered by 24 h volume descending)
  Sphere radius  → log₁₀(volume_24h / 1 M + 1) × sphere_log_scale
  Crystal height → change_24h magnitude  (bull = violet, bear = cyan)
  Crystal count  → cfg.crystal_count (evenly placed on inner Fibonacci spiral)
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from pathlib import Path

from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

log = logging.getLogger(__name__)

# ─── MDL asset paths ──────────────────────────────────────────────────────────
_EXT_ROOT    = Path(__file__).parent.parent.parent
_MDL_CRYSTAL = str(_EXT_ROOT / "mdl" / "BiomeCrystal.mdl")
_MDL_GLASS   = str(_EXT_ROOT / "mdl" / "BiomeGlass.mdl")

# ─── USD prim paths ───────────────────────────────────────────────────────────
_ROOT              = "/AetherLedger"
_ORCHARD           = f"{_ROOT}/YieldOrchard"
_LOOKS             = f"{_ORCHARD}/Looks"
_MAT_CRYSTAL_BULL  = f"{_LOOKS}/BiomeCrystalBull"
_MAT_CRYSTAL_BEAR  = f"{_LOOKS}/BiomeCrystalBear"
_MAT_GLASS         = f"{_LOOKS}/BiomeGlass"
_MAT_WALKWAY       = f"{_LOOKS}/WalkwayMat"

# ─── Zone world position ──────────────────────────────────────────────────────
_ZONE_ORIGIN = Gf.Vec3d(-300.0, 80.0, 0.0)

# ─── Golden ratio ─────────────────────────────────────────────────────────────
_PHI = (1.0 + math.sqrt(5.0)) / 2.0


# ─── Tunable parameters ───────────────────────────────────────────────────────

@dataclass
class OrchardConfig:
    max_biomes:      int   = 8      # maximum number of floating biomes
    biome_spread:    float = 45.0   # Fibonacci spiral radius multiplier (world-units)
    sphere_base_r:   float = 12.0   # glass sphere minimum radius
    sphere_log_scale: float = 7.0   # log₁₀(vol/1M+1) → extra radius
    crystal_base_h:  float = 2.5    # minimum crystal (cone) height
    apy_scale:       float = 1.4    # |change_24h| → extra crystal height
    crystal_count:   int   = 8      # crystals per biome
    crystal_base_r:  float = 0.7    # crystal cone base radius
    arch_minor_r:    float = 0.45   # walkway torus tube radius
    arch_major_r:    float = 4.0    # walkway torus major radius


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _fib_spiral(i: int, spread: float) -> Gf.Vec3d:
    """
    Position on the Fibonacci golden-angle phyllotaxis spiral.
    i=0 sits at origin; subsequent biomes fan out in a sunflower pattern.
    """
    angle  = i * 2.0 * math.pi * (1.0 - 1.0 / _PHI)
    radius = spread * math.sqrt(float(i + 1))
    return Gf.Vec3d(radius * math.cos(angle), 0.0, radius * math.sin(angle))


def _make_mdl_material(stage: Usd.Stage,
                        mat_path: str,
                        mdl_file: str,
                        sub_id:   str) -> UsdShade.Material:
    mat    = UsdShade.Material.Define(stage, mat_path)
    shader = UsdShade.Shader.Define(stage, f"{mat_path}/Shader")
    shader.GetImplementationSourceAttr().Set(UsdShade.Tokens.sourceAsset)
    shader.GetPrim().CreateAttribute(
        "info:mdl:sourceAsset", Sdf.ValueTypeNames.Asset, True,
    ).Set(Sdf.AssetPath(mdl_file))
    shader.GetPrim().CreateAttribute(
        "info:mdl:sourceAsset:subIdentifier", Sdf.ValueTypeNames.Token, True,
    ).Set(sub_id)
    out = shader.CreateOutput("out", Sdf.ValueTypeNames.Token)
    mat.CreateSurfaceOutput("mdl").ConnectToSource(out)
    mat.CreateDisplacementOutput("mdl").ConnectToSource(out)
    mat.CreateVolumeOutput("mdl").ConnectToSource(out)
    return mat


def _preview_surface(stage:    Usd.Stage,
                      mat_path: str,
                      rgb:      tuple,
                      emissive: float = 0.6,
                      rough:    float = 0.04,
                      metal:    float = 0.05,
                      opacity:  float = 1.0) -> UsdShade.Material:
    mat    = UsdShade.Material.Define(stage, mat_path)
    shader = UsdShade.Shader.Define(stage, f"{mat_path}/Shader")
    shader.CreateIdAttr("UsdPreviewSurface")
    shader.CreateInput("diffuseColor",  Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*rgb))
    shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(
        Gf.Vec3f(rgb[0] * emissive, rgb[1] * emissive, rgb[2] * emissive))
    shader.CreateInput("roughness",     Sdf.ValueTypeNames.Float).Set(rough)
    shader.CreateInput("metallic",      Sdf.ValueTypeNames.Float).Set(metal)
    shader.CreateInput("opacity",       Sdf.ValueTypeNames.Float).Set(opacity)
    out = shader.CreateOutput("surface", Sdf.ValueTypeNames.Token)
    mat.CreateSurfaceOutput().ConnectToSource(out)
    return mat


def _bind(prim: Usd.Prim, mat: UsdShade.Material) -> None:
    UsdShade.MaterialBindingAPI(prim).Bind(mat)


def _build_torus_mesh(stage:   Usd.Stage,
                       path:    str,
                       major_r: float,
                       minor_r: float,
                       segs:    int = 32,
                       tube:    int = 10) -> UsdGeom.Mesh:
    """Approximate a torus as a faceted UsdGeom.Mesh for walkway arches."""
    points: list[Gf.Vec3f] = []
    norms:  list[Gf.Vec3f] = []
    counts: list[int] = []
    idxs:   list[int] = []

    for i in range(segs):
        phi = 2.0 * math.pi * i / segs
        cp, sp = math.cos(phi), math.sin(phi)
        for j in range(tube):
            theta = 2.0 * math.pi * j / tube
            ct, st = math.cos(theta), math.sin(theta)
            px = (major_r + minor_r * ct) * cp
            py = minor_r * st
            pz = (major_r + minor_r * ct) * sp
            nx = ct * cp
            ny = st
            nz = ct * sp
            points.append(Gf.Vec3f(px, py, pz))
            norms.append(Gf.Vec3f(nx, ny, nz))

    for i in range(segs):
        ni = (i + 1) % segs
        for j in range(tube):
            nj = (j + 1) % tube
            a = i  * tube + j
            b = ni * tube + j
            c = ni * tube + nj
            d = i  * tube + nj
            counts.append(4)
            idxs.extend([a, b, c, d])

    mesh = UsdGeom.Mesh.Define(stage, path)
    mesh.CreatePointsAttr(points)
    mesh.CreateFaceVertexCountsAttr(counts)
    mesh.CreateFaceVertexIndicesAttr(idxs)
    mesh.CreateNormalsAttr(norms)
    mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    return mesh


def _write_biome_metadata(prim:    Usd.Prim,
                           symbol:  str,
                           price:   float,
                           vol:     float,
                           chg:     float) -> None:
    def _set(name, vtype, val):
        a = prim.GetAttribute(name)
        if not a.IsValid():
            a = prim.CreateAttribute(name, vtype, custom=True)
        a.Set(val)

    _set("aether:symbol",     Sdf.ValueTypeNames.String, symbol)
    _set("aether:price",      Sdf.ValueTypeNames.Double, price)
    _set("aether:volume_24h", Sdf.ValueTypeNames.Double, vol)
    _set("aether:change_24h", Sdf.ValueTypeNames.Double, chg)


# ─── Main generator ───────────────────────────────────────────────────────────

class YieldOrchardGenerator:
    """
    Manages /AetherLedger/YieldOrchard.

    Typical lifecycle
    ─────────────────
        gen = YieldOrchardGenerator(stage)
        gen.bootstrap()
        gen.ingest_coins(coins)   # called on every price_update WS tick
    """

    def __init__(self, stage: Usd.Stage, cfg: OrchardConfig | None = None) -> None:
        self._stage = stage
        self._cfg   = cfg or OrchardConfig()
        self._biome_paths:  list[str] = []
        self._mat_bull: UsdShade.Material | None = None
        self._mat_bear: UsdShade.Material | None = None
        self._mat_glass: UsdShade.Material | None = None
        self._mat_walk: UsdShade.Material | None = None

    # ── One-time initialisation ────────────────────────────────────────────────

    def bootstrap(self) -> None:
        stage = self._stage

        # Root xform at zone origin
        if not stage.GetPrimAtPath(_ORCHARD).IsValid():
            UsdGeom.Xform.Define(stage, _ORCHARD)
        UsdGeom.XformCommonAPI(stage.GetPrimAtPath(_ORCHARD)).SetTranslate(_ZONE_ORIGIN)

        UsdGeom.Scope.Define(stage, _LOOKS)

        # Try MDL materials (Omniverse RTX); always define UsdPreviewSurface fallbacks
        try:
            _make_mdl_material(stage, _MAT_CRYSTAL_BULL, _MDL_CRYSTAL, "BiomeCrystal")
            _make_mdl_material(stage, _MAT_GLASS,        _MDL_GLASS,   "BiomeGlass")
        except Exception:
            pass

        self._mat_bull = _preview_surface(
            stage, _MAT_CRYSTAL_BULL, (0.55, 0.00, 0.95), emissive=0.85)
        self._mat_bear = _preview_surface(
            stage, _MAT_CRYSTAL_BEAR, (0.00, 0.85, 0.95), emissive=0.85)
        self._mat_glass = _preview_surface(
            stage, _MAT_GLASS, (0.65, 0.90, 1.00), emissive=0.04, rough=0.0, opacity=0.22)
        self._mat_walk = _preview_surface(
            stage, _MAT_WALKWAY, (0.10, 0.75, 0.85), emissive=0.50)

        # Ambient orchard light — soft neon violet glow
        lpath = f"{_ORCHARD}/OrchardGlow"
        if not stage.GetPrimAtPath(lpath).IsValid():
            try:
                from pxr import UsdLux as _lux
                light = _lux.SphereLight.Define(stage, lpath)
                light.CreateIntensityAttr(9_000.0)
                light.CreateColorAttr(Gf.Vec3f(0.45, 0.15, 0.90))
                light.CreateRadiusAttr(6.0)
                UsdGeom.XformCommonAPI(light).SetTranslate(Gf.Vec3d(0.0, 35.0, 0.0))
            except Exception:
                pass

        log.info("[YieldOrchard] Bootstrap complete")

    # ── Public ingestion entry point ───────────────────────────────────────────

    def ingest_coins(self, coins: list[dict]) -> None:
        """
        Build or update biomes from a list of coin dicts (price_update topic).

        Expected fields per coin dict:
          symbol (str), price (float), volume_24h (float), change_24h (float)

        Top max_biomes coins by volume are used; the rest are ignored.
        Safe to call every WebSocket tick — updates prims in-place.
        """
        cfg   = self._cfg
        stage = self._stage

        active = sorted(coins, key=lambda c: c.get("volume_24h", 0), reverse=True)
        active = active[:cfg.max_biomes]

        new_paths: list[str] = []

        for idx, coin in enumerate(active):
            sym   = (coin.get("symbol") or f"C{idx}").upper()
            vol   = max(1e6, float(coin.get("volume_24h")  or 1e6))
            chg   = float(coin.get("change_24h") or 0.0)
            price = float(coin.get("price")       or 0.0)

            biome_path = f"{_ORCHARD}/Biome_{idx:04d}"
            new_paths.append(biome_path)

            # Local-space Fibonacci position (relative to zone origin)
            local_pos = _fib_spiral(idx, cfg.biome_spread)

            # Ensure biome xform
            if not stage.GetPrimAtPath(biome_path).IsValid():
                UsdGeom.Xform.Define(stage, biome_path)
            biome_prim = stage.GetPrimAtPath(biome_path)
            biome_prim.SetActive(True)
            UsdGeom.XformCommonAPI(biome_prim).SetTranslate(local_pos)

            # ── Glass enclosure sphere ─────────────────────────────────────────
            sphere_r    = cfg.sphere_base_r + cfg.sphere_log_scale * math.log10(vol / 1e6 + 1.0)
            sphere_path = f"{biome_path}/BiomeSphere"
            if not stage.GetPrimAtPath(sphere_path).IsValid():
                sp = UsdGeom.Sphere.Define(stage, sphere_path)
            else:
                sp = UsdGeom.Sphere(stage.GetPrimAtPath(sphere_path))
            sp.GetRadiusAttr().Set(sphere_r)
            if self._mat_glass:
                _bind(stage.GetPrimAtPath(sphere_path), self._mat_glass)

            # ── Inner Fibonacci crystal formation ─────────────────────────────
            fib_root = f"{biome_path}/FibSpiral"
            if not stage.GetPrimAtPath(fib_root).IsValid():
                UsdGeom.Xform.Define(stage, fib_root)

            n      = cfg.crystal_count
            height = max(1.5, cfg.crystal_base_h + abs(chg) * cfg.apy_scale)

            for ci in range(n):
                angle = ci * 2.0 * math.pi * (1.0 - 1.0 / _PHI)
                cr    = (sphere_r * 0.38) * math.sqrt((ci + 1) / n)
                cx    = cr * math.cos(angle)
                cz    = cr * math.sin(angle)

                cpath = f"{fib_root}/Crystal_{ci:03d}"
                if not stage.GetPrimAtPath(cpath).IsValid():
                    cone = UsdGeom.Cone.Define(stage, cpath)
                else:
                    cone = UsdGeom.Cone(stage.GetPrimAtPath(cpath))

                cone.GetRadiusAttr().Set(cfg.crystal_base_r)
                cone.GetHeightAttr().Set(height)
                UsdGeom.XformCommonAPI(stage.GetPrimAtPath(cpath)).SetTranslate(
                    Gf.Vec3d(cx, height / 2.0, cz)
                )
                mat = self._mat_bull if chg >= 0.0 else self._mat_bear
                if mat:
                    _bind(stage.GetPrimAtPath(cpath), mat)

            # ── Walkway arch torus connecting to next biome ───────────────────
            arch_path = f"{biome_path}/WalkwayArch"
            if not stage.GetPrimAtPath(arch_path).IsValid():
                arch = _build_torus_mesh(
                    stage, arch_path, cfg.arch_major_r, cfg.arch_minor_r
                )
                arch_pos = Gf.Vec3d(sphere_r + cfg.arch_major_r, 0.0, 0.0)
                UsdGeom.XformCommonAPI(stage.GetPrimAtPath(arch_path)).SetTranslate(arch_pos)
                if self._mat_walk:
                    _bind(stage.GetPrimAtPath(arch_path), self._mat_walk)

            # ── Semantic metadata (DataLink reads these on prim selection) ────
            _write_biome_metadata(biome_prim, sym, price, vol, chg)

        # Deactivate biomes from the previous frame that are no longer needed
        prev_set = set(self._biome_paths)
        new_set  = set(new_paths)
        for old_path in prev_set - new_set:
            prim = stage.GetPrimAtPath(old_path)
            if prim.IsValid():
                prim.SetActive(False)

        self._biome_paths = new_paths
        log.debug("[YieldOrchard] %d biomes active", len(new_paths))

    # ── Public accessors ──────────────────────────────────────────────────────

    @property
    def biome_paths(self) -> list[str]:
        return list(self._biome_paths)

    @property
    def config(self) -> OrchardConfig:
        return self._cfg

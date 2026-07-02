"""
dao_citadel.py — Aether Ledger
=================================
Builds and live-updates the Liquid DAO Citadel — a cyberpunk skyscraper
of reflective liquid-mercury spires and levitating magnetic plates driven
by market-regime and whale-concentration data.

USD scene sub-tree managed here
────────────────────────────────
/AetherLedger/DAOCitadel/
    Looks/
        MercuryBull        ← gold-tinted reflective metal   (BULL regime)
        MercuryBear        ← dark charcoal metal            (BEAR regime)
        MercuryNeutral     ← cool silver                    (SIDEWAYS)
        GoldAccent         ← bright gold trim
        HologramMat        ← neon cyan hologram ring
    TowerBase              ← wide cylinder platform
    SpireA                 ← left rising spire  (UsdGeom.Cylinder)
    SpireB                 ← right rising spire
    MagPlates/             ← horizontal levitating discs per coin
        Plate_00
        Plate_01
        ...                (max_plates total)
    HologramRing           ← torus mesh at base (corporate hologram)
    CitadelLight           ← point / sphere light driven by regime

Coordinate convention
──────────────────────
  Zone origin:  X = +300, Y = 0, Z = 0

Data mapping
──────────────
  SpireA / SpireB X-separation  ← volatility_pct × vol_scale
  MagPlate Y position            ← log(volume_24h) drives levitation height
  MagPlate radius                ← |change_24h| magnitude
  Mercury material color         ← regime (BULL→gold, BEAR→dark, else→silver)
  CitadelLight intensity / color ← regime
  HologramRing xform scale       ← whale_count
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from pathlib import Path

from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

log = logging.getLogger(__name__)

# ─── MDL asset paths ──────────────────────────────────────────────────────────
_EXT_ROOT    = Path(__file__).parent.parent.parent
_MDL_MERCURY = str(_EXT_ROOT / "mdl" / "MercurySpire.mdl")
_MDL_GOLD    = str(_EXT_ROOT / "mdl" / "GoldAccent.mdl")

# ─── USD prim paths ───────────────────────────────────────────────────────────
_ROOT    = "/AetherLedger"
_CITADEL = f"{_ROOT}/DAOCitadel"
_LOOKS   = f"{_CITADEL}/Looks"

_MAT_BULL    = f"{_LOOKS}/MercuryBull"
_MAT_BEAR    = f"{_LOOKS}/MercuryBear"
_MAT_NEUTRAL = f"{_LOOKS}/MercuryNeutral"
_MAT_GOLD    = f"{_LOOKS}/GoldAccent"
_MAT_HOLO    = f"{_LOOKS}/HologramMat"

# ─── Zone world position ──────────────────────────────────────────────────────
_ZONE_ORIGIN = Gf.Vec3d(300.0, 0.0, 0.0)

MAX_PLATES = 12


# ─── Tunable parameters ───────────────────────────────────────────────────────

@dataclass
class CitadelConfig:
    base_radius:   float = 20.0    # tower base cylinder radius
    base_height:   float = 8.0     # tower base cylinder height
    spire_radius:  float = 5.5     # each spire cylinder radius
    spire_height:  float = 110.0   # spire height
    spire_min_sep: float = 5.0     # minimum half-gap between spires (each side)
    spire_max_sep: float = 38.0    # maximum half-gap at extreme volatility
    vol_scale:     float = 0.45    # volatility % → spire separation multiplier
    plate_max_r:   float = 24.0    # maximum levitating plate radius
    plate_height:  float = 0.9     # plate cylinder height
    plate_base_y:  float = 14.0    # Y of the lowest plate
    plate_spacing: float = 8.5     # vertical spacing between plates
    max_plates:    int   = MAX_PLATES
    ring_major_r:  float = 30.0    # hologram torus major radius
    ring_minor_r:  float = 1.4     # hologram torus tube radius


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _preview_surface(stage:    Usd.Stage,
                      mat_path: str,
                      rgb:      tuple,
                      emissive: float = 0.30,
                      rough:    float = 0.04,
                      metal:    float = 0.92) -> UsdShade.Material:
    mat    = UsdShade.Material.Define(stage, mat_path)
    shader = UsdShade.Shader.Define(stage, f"{mat_path}/Shader")
    shader.CreateIdAttr("UsdPreviewSurface")
    shader.CreateInput("diffuseColor",  Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*rgb))
    shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(
        Gf.Vec3f(rgb[0] * emissive, rgb[1] * emissive, rgb[2] * emissive))
    shader.CreateInput("roughness",     Sdf.ValueTypeNames.Float).Set(rough)
    shader.CreateInput("metallic",      Sdf.ValueTypeNames.Float).Set(metal)
    out = shader.CreateOutput("surface", Sdf.ValueTypeNames.Token)
    mat.CreateSurfaceOutput().ConnectToSource(out)
    return mat


def _bind(prim: Usd.Prim, mat: UsdShade.Material) -> None:
    UsdShade.MaterialBindingAPI(prim).Bind(mat)


def _build_torus_mesh(stage:   Usd.Stage,
                       path:    str,
                       major_r: float,
                       minor_r: float,
                       segs:    int = 48,
                       tube:    int = 14) -> UsdGeom.Mesh:
    """Generate a smooth-ish torus approximation as a quad-mesh."""
    points: list[Gf.Vec3f] = []
    norms:  list[Gf.Vec3f] = []
    counts: list[int]       = []
    idxs:   list[int]       = []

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


def _regime_key(regime: str) -> str:
    r = regime.upper()
    if "BULL" in r:
        return "bull"
    if "BEAR" in r:
        return "bear"
    return "neutral"


# ─── Main generator ───────────────────────────────────────────────────────────

class DAOCitadelGenerator:
    """
    Manages /AetherLedger/DAOCitadel.

    Typical lifecycle
    ─────────────────
        gen = DAOCitadelGenerator(stage)
        gen.bootstrap()
        gen.ingest_regime(regime, volatility_pct, whale_count)
        gen.ingest_coins(coins)   # called on every price_update tick
    """

    def __init__(self, stage: Usd.Stage, cfg: CitadelConfig | None = None) -> None:
        self._stage = stage
        self._cfg   = cfg or CitadelConfig()
        self._mats:  dict[str, UsdShade.Material] = {}
        self._current_sep: float = self._cfg.spire_min_sep

    # ── One-time initialisation ────────────────────────────────────────────────

    def bootstrap(self) -> None:
        stage = self._stage
        cfg   = self._cfg

        if not stage.GetPrimAtPath(_CITADEL).IsValid():
            UsdGeom.Xform.Define(stage, _CITADEL)
        UsdGeom.XformCommonAPI(stage.GetPrimAtPath(_CITADEL)).SetTranslate(_ZONE_ORIGIN)

        UsdGeom.Scope.Define(stage, _LOOKS)

        # ── Materials ─────────────────────────────────────────────────────────
        # BULL: molten gold / liquid chrome
        self._mats["bull"]    = _preview_surface(
            stage, _MAT_BULL,    (0.82, 0.70, 0.10), emissive=0.55, rough=0.03, metal=0.98)
        # BEAR: deep space charcoal with dark violet tint
        self._mats["bear"]    = _preview_surface(
            stage, _MAT_BEAR,    (0.10, 0.08, 0.16), emissive=0.12, rough=0.06, metal=0.94)
        # NEUTRAL: cool liquid mercury silver
        self._mats["neutral"] = _preview_surface(
            stage, _MAT_NEUTRAL, (0.76, 0.82, 0.88), emissive=0.22, rough=0.04, metal=0.97)
        # GOLD: bright accent plates
        self._mats["gold"]    = _preview_surface(
            stage, _MAT_GOLD,    (0.96, 0.76, 0.12), emissive=0.48, rough=0.06, metal=0.99)
        # HOLOGRAM: neon cyan glow ring
        self._mats["holo"]    = _preview_surface(
            stage, _MAT_HOLO,    (0.00, 0.82, 1.00), emissive=0.95, rough=0.02, metal=0.0)

        neutral = self._mats["neutral"]

        # ── Wide tower base ────────────────────────────────────────────────────
        base_path = f"{_CITADEL}/TowerBase"
        if not stage.GetPrimAtPath(base_path).IsValid():
            base = UsdGeom.Cylinder.Define(stage, base_path)
            base.CreateRadiusAttr(cfg.base_radius)
            base.CreateHeightAttr(cfg.base_height)
            base.CreateAxisAttr(UsdGeom.Tokens.y)
            UsdGeom.XformCommonAPI(base).SetTranslate(
                Gf.Vec3d(0.0, cfg.base_height / 2.0, 0.0))
            _bind(stage.GetPrimAtPath(base_path), neutral)

        # ── Twin spires ────────────────────────────────────────────────────────
        for name, sx in (("SpireA", -1.0), ("SpireB", 1.0)):
            spath = f"{_CITADEL}/{name}"
            if not stage.GetPrimAtPath(spath).IsValid():
                spire = UsdGeom.Cylinder.Define(stage, spath)
                spire.CreateRadiusAttr(cfg.spire_radius)
                spire.CreateHeightAttr(cfg.spire_height)
                spire.CreateAxisAttr(UsdGeom.Tokens.y)
                cx = sx * (cfg.spire_min_sep + cfg.spire_radius)
                cy = cfg.spire_height / 2.0 + cfg.base_height
                UsdGeom.XformCommonAPI(spire).SetTranslate(Gf.Vec3d(cx, cy, 0.0))
                _bind(stage.GetPrimAtPath(spath), neutral)

        # ── Levitating magnetic plates ─────────────────────────────────────────
        plates_root = f"{_CITADEL}/MagPlates"
        if not stage.GetPrimAtPath(plates_root).IsValid():
            UsdGeom.Xform.Define(stage, plates_root)

        for i in range(cfg.max_plates):
            ppath = f"{plates_root}/Plate_{i:02d}"
            if not stage.GetPrimAtPath(ppath).IsValid():
                plate = UsdGeom.Cylinder.Define(stage, ppath)
                r_frac = 0.35 + 0.65 * (i / max(1, cfg.max_plates - 1))
                plate.CreateRadiusAttr(cfg.plate_max_r * r_frac)
                plate.CreateHeightAttr(cfg.plate_height)
                plate.CreateAxisAttr(UsdGeom.Tokens.y)
                y = cfg.plate_base_y + i * cfg.plate_spacing
                UsdGeom.XformCommonAPI(plate).SetTranslate(Gf.Vec3d(0.0, y, 0.0))
                _bind(stage.GetPrimAtPath(ppath), self._mats["gold"])
            # Show first 3 immediately; rest appear when data arrives
            stage.GetPrimAtPath(ppath).SetActive(i < 3)

        # ── Hologram ring (torus mesh at base level) ──────────────────────────
        ring_path = f"{_CITADEL}/HologramRing"
        if not stage.GetPrimAtPath(ring_path).IsValid():
            ring = _build_torus_mesh(stage, ring_path, cfg.ring_major_r, cfg.ring_minor_r)
            UsdGeom.XformCommonAPI(ring).SetTranslate(
                Gf.Vec3d(0.0, cfg.base_height + 0.5, 0.0))
            _bind(stage.GetPrimAtPath(ring_path), self._mats["holo"])

        # ── Citadel point light ────────────────────────────────────────────────
        lpath = f"{_CITADEL}/CitadelLight"
        if not stage.GetPrimAtPath(lpath).IsValid():
            light = UsdLux.SphereLight.Define(stage, lpath)
            light.CreateIntensityAttr(18_000.0)
            light.CreateColorAttr(Gf.Vec3f(0.76, 0.82, 0.88))
            light.CreateRadiusAttr(5.0)
            UsdGeom.XformCommonAPI(light).SetTranslate(
                Gf.Vec3d(0.0, cfg.spire_height + cfg.base_height + 15.0, 0.0))

        log.info("[DAOCitadel] Bootstrap complete")

    # ── Live update methods ────────────────────────────────────────────────────

    def ingest_regime(self,
                       regime:          str,
                       volatility_pct:  float = 10.0,
                       whale_count:     int   = 0) -> None:
        """
        Update the citadel from market-regime / volatility data.

        regime          Market regime string, e.g. "BULL_BREAKOUT" or "BEAR_CAPITULATION"
        volatility_pct  Realized volatility percentage (0–100); drives spire separation
        whale_count     Number of active mega-whale wallets; drives hologram ring scale
        """
        stage = self._stage
        cfg   = self._cfg
        key   = _regime_key(regime)
        mat   = self._mats.get(key, self._mats["neutral"])

        # ── Spire material + lateral separation ───────────────────────────────
        sep = min(cfg.spire_max_sep,
                  cfg.spire_min_sep + volatility_pct * cfg.vol_scale)
        self._current_sep = sep

        for name, sx in (("SpireA", -1.0), ("SpireB", 1.0)):
            spath = f"{_CITADEL}/{name}"
            prim  = stage.GetPrimAtPath(spath)
            if prim.IsValid():
                _bind(prim, mat)
                cx = sx * (sep + cfg.spire_radius)
                cy = cfg.spire_height / 2.0 + cfg.base_height
                UsdGeom.XformCommonAPI(prim).SetTranslate(Gf.Vec3d(cx, cy, 0.0))

        # ── Tower base material ────────────────────────────────────────────────
        base_prim = stage.GetPrimAtPath(f"{_CITADEL}/TowerBase")
        if base_prim.IsValid():
            _bind(base_prim, mat)

        # ── Citadel light: intensity and color by regime ──────────────────────
        lpath = f"{_CITADEL}/CitadelLight"
        lprim = stage.GetPrimAtPath(lpath)
        if lprim.IsValid():
            _intensities = {"bull": 28_000.0, "bear": 5_500.0, "neutral": 16_000.0}
            _colors      = {
                "bull":    Gf.Vec3f(0.92, 0.82, 0.18),
                "bear":    Gf.Vec3f(0.28, 0.08, 0.45),
                "neutral": Gf.Vec3f(0.70, 0.82, 0.92),
            }
            UsdLux.SphereLight(lprim).GetIntensityAttr().Set(_intensities[key])
            UsdLux.SphereLight(lprim).GetColorAttr().Set(_colors[key])

        # ── Hologram ring scale tracks active whale count ─────────────────────
        ring_prim = stage.GetPrimAtPath(f"{_CITADEL}/HologramRing")
        if ring_prim.IsValid() and whale_count > 0:
            s = 1.0 + min(2.5, whale_count / 5.0) * 0.25
            UsdGeom.XformCommonAPI(ring_prim).SetScale(Gf.Vec3f(s, 1.0, s))

        log.debug("[DAOCitadel] regime=%s sep=%.1f whales=%d", regime, sep, whale_count)

    def ingest_coins(self, coins: list[dict]) -> None:
        """
        Update levitating magnetic plates from the top coins by 24 h volume.

        Plate Y levitation height scales with log(volume_24h).
        Plate radius scales with |change_24h| magnitude.
        """
        stage = self._stage
        cfg   = self._cfg
        top   = sorted(coins, key=lambda c: c.get("volume_24h", 0), reverse=True)
        top   = top[:cfg.max_plates]

        for i, coin in enumerate(top):
            vol  = max(1e6, float(coin.get("volume_24h") or 1e6))
            chg  = float(coin.get("change_24h") or 0.0)

            ppath = f"{_CITADEL}/MagPlates/Plate_{i:02d}"
            prim  = stage.GetPrimAtPath(ppath)
            if not prim.IsValid():
                continue

            # Y levitation: base + index offset + volume boost
            y = cfg.plate_base_y + i * cfg.plate_spacing + math.log10(vol / 1e6) * 2.8
            UsdGeom.XformCommonAPI(prim).SetTranslate(Gf.Vec3d(0.0, y, 0.0))

            # Plate radius proportional to absolute price change (0–10 % scale)
            r_frac = 0.35 + 0.65 * min(1.0, abs(chg) / 10.0)
            UsdGeom.Cylinder(prim).GetRadiusAttr().Set(cfg.plate_max_r * r_frac)

            # Colour: gold on positive change, silver on negative
            _bind(prim, self._mats["gold"] if chg >= 0.0 else self._mats["neutral"])
            prim.SetActive(True)

        # Hide unused plate slots
        for i in range(len(top), cfg.max_plates):
            ppath = f"{_CITADEL}/MagPlates/Plate_{i:02d}"
            prim  = stage.GetPrimAtPath(ppath)
            if prim.IsValid():
                prim.SetActive(False)

        log.debug("[DAOCitadel] %d plates active", len(top))

    # ── Public accessors ──────────────────────────────────────────────────────

    @property
    def spire_separation(self) -> float:
        return self._current_sep

    @property
    def config(self) -> CitadelConfig:
        return self._cfg

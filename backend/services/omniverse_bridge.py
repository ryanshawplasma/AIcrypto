"""
NVIDIA Omniverse Ecosystem Bridge
───────────────────────────────────────────────────────────────────────────────
Four themed 3D USD scenes driven by live market data:

  ⚔  MEV Bot Arena           — arbitrage opportunities + market regime
  🖧  DePIN Hardware Grid    — on-chain volume + whale distribution heat
  🌀  Liquidation Maelstrom  — bear market depth + liquidation vortex scale
  🚄  Interoperability Skyway — arb profit speed + BTC dominance armored train

Each scene writes to an independent USD file. A hub USD references all four
in a 2×2 grid so they can be explored together in Omniverse Create / View.

Without usd-core: ECOSYSTEM_STATE is still computed and served by the API.
With usd-core:    Full procedural geometry is generated and hot-updated.
"""
import asyncio
import logging
import math
import os
import time
from typing import Optional

import httpx

from config import get_settings
from services import signal_bus

log = logging.getLogger(__name__)

# ── Optional usd-core ─────────────────────────────────────────────────────────

_USD_OK = False
try:
    from pxr import Usd, UsdGeom, UsdShade, UsdLux, Gf, Sdf
    _USD_OK = True
except ImportError:
    log.info("usd-core not installed — USD generation disabled. "
             "Run: pip install usd-core  to enable 3D scene export.")

# ── Colour palette (linear RGB) ───────────────────────────────────────────────

_C_BULL      = (0.05, 0.90, 0.30)
_C_BEAR      = (0.95, 0.10, 0.05)
_C_NEUTRAL   = (0.90, 0.70, 0.00)
_C_WHALE     = (0.00, 0.75, 1.00)
_C_FLOOR     = (0.06, 0.06, 0.12)
_C_OBSIDIAN  = (0.03, 0.03, 0.06)
_C_NEON_CYAN = (0.00, 0.90, 1.00)
_C_GOLD      = (1.00, 0.75, 0.00)
_C_PLASMA    = (0.15, 0.00, 0.25)
_C_PILLAR    = (0.95, 0.95, 1.00)
_C_FIBER     = (0.00, 0.50, 1.00)

# ── Exported ecosystem state ── read by routes_omniverse.py ──────────────────

ECOSYSTEM_STATE: dict = {
    "last_update_ts": 0.0,
    "nucleus_ok":     False,
    "usd_ok":         _USD_OK,
    "hub_file":       "",
    "scenes": {
        "mev_arena": {
            "title":       "MEV Bot Arena",
            "emoji":       "⚔",
            "theme_color": "#ffd700",
            "description": "Brutalist obsidian colosseum — MEV bots clash in real-time arbitrage wars",
            "prompt":      "Brutalist open-air colosseum of dark obsidian under a starry cosmic sky. "
                           "Floating holographic charts surround the upper stadium. In the center pit, "
                           "mechanical drones made of light and kinetic energy clash, leaving trails of "
                           "electric gold and crimson arcs. UE5, ray tracing, 8k.",
            "file":  "",
            "built": False,
            "metrics": {
                "active_drones":     0,
                "arb_opportunities": 0,
                "regime":            "SIDEWAYS",
                "glow_level":        "LOW",
                "arena_color":       "indigo",
            },
        },
        "depin_grid": {
            "title":       "DePIN Hardware Grid",
            "emoji":       "🖧",
            "theme_color": "#0080ff",
            "description": "Underground monolithic server grid — fiber-optic canals track on-chain volume",
            "prompt":      "Underground DePIN hardware grid. Towering monolithic server blocks of dark "
                           "matte metal stretching to infinity. Neon-blue fiber-optic canals flow between "
                           "structures like cooling rivers. Localized red sparks indicate data strain. "
                           "Octane render, volumetric fog, 8k.",
            "file":  "",
            "built": False,
            "metrics": {
                "active_servers":    0,
                "overloaded_servers":0,
                "fiber_flow_level":  "LOW",
                "total_volume_usd":  0.0,
            },
        },
        "liquidation_vortex": {
            "title":       "Liquidation Maelstrom",
            "emoji":       "🌀",
            "theme_color": "#cc0022",
            "description": "Digital plasma ocean — bear markets spawn a crimson vortex and white light pillar",
            "prompt":      "Digital metaverse ocean. A massive swirling vortex of dark digital plasma and "
                           "matrix code glowing crimson. A colossal pillar of white light erupts from the "
                           "center, piercing into a stormy cyber city sky. Photorealistic, volumetric "
                           "lighting, 8k.",
            "file":  "",
            "built": False,
            "metrics": {
                "vortex_scale":   1.0,
                "storm_level":    "CALM",
                "bear_coin_count":0,
                "pillar_intensity":1.0,
            },
        },
        "interop_skyway": {
            "title":       "Interoperability Skyway",
            "emoji":       "🚄",
            "theme_color": "#00ccff",
            "description": "Cosmic maglev terminal — bullet train speed = arb profit; armored train = BTC dominance",
            "prompt":      "Futuristic cosmic transit terminal. Hyper-futuristic maglev tracks extending "
                           "into a dark starry space void. A sleek neon-cyan bullet train launching at "
                           "hyper-speed on one track. A massive gold armored train idling on another. "
                           "Ray-traced reflections, architectural concept art, 8k.",
            "file":  "",
            "built": False,
            "metrics": {
                "bullet_speed_pct":  0.0,
                "armored_status":    "IDLING",
                "tracks_active":     0,
                "btc_dominance_pct": 0.0,
            },
        },
    },
}

# ── Internal USD stage registry ───────────────────────────────────────────────

_STAGES: dict[str, object] = {}


# ── USD helpers ───────────────────────────────────────────────────────────────

def _prim_name(symbol: str) -> str:
    return symbol.upper().replace("-", "_").replace("/", "_").replace(".", "_")


def _make_surface(
    stage, mat_path: str, rgb: tuple,
    emissive: float = 0.4, metal: float = 0.15, rough: float = 0.30,
):
    mat    = UsdShade.Material.Define(stage, mat_path)
    shader = UsdShade.Shader.Define(stage, f"{mat_path}/Shader")
    shader.CreateIdAttr("UsdPreviewSurface")
    shader.CreateInput("diffuseColor",  Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*rgb))
    shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(
        Gf.Vec3f(rgb[0] * emissive, rgb[1] * emissive, rgb[2] * emissive))
    shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(rough)
    shader.CreateInput("metallic",  Sdf.ValueTypeNames.Float).Set(metal)
    mat.CreateSurfaceOutput().ConnectToSource(
        shader.CreateOutput("surface", Sdf.ValueTypeNames.Token))
    return mat


def _bind(prim, mat):
    UsdShade.MaterialBindingAPI(prim).Bind(mat)


def _mat(stage, name: str):
    return UsdShade.Material.Get(stage, f"/World/Looks/{name}")


def _drain(q: asyncio.Queue) -> list:
    items = []
    while True:
        try:
            items.append(q.get_nowait())
        except asyncio.QueueEmpty:
            break
    return items


# ═══════════════════════════════════════════════════════════════════════════════
#  SCENE BUILDERS  (called once via asyncio.to_thread)
# ═══════════════════════════════════════════════════════════════════════════════

def _build_mev_arena(path: str):
    """
    MEV Bot Arena — brutalist obsidian colosseum under a cosmic sky.
    8 wall segments in an octagon, 12 combat drones, 4 floating data rings.
    """
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    stage.SetMetadata("metersPerUnit", 0.01)
    root = UsdGeom.Xform.Define(stage, "/World")
    stage.SetDefaultPrim(root.GetPrim())

    UsdGeom.Scope.Define(stage, "/World/Looks")
    _make_surface(stage, "/World/Looks/Obsidian",   _C_OBSIDIAN,     emissive=0.04, metal=0.95, rough=0.08)
    _make_surface(stage, "/World/Looks/DroneGold",  _C_GOLD,         emissive=0.90, metal=0.85, rough=0.10)
    _make_surface(stage, "/World/Looks/DroneCrim",  _C_BEAR,         emissive=0.90, metal=0.50, rough=0.15)
    _make_surface(stage, "/World/Looks/RingNeon",   _C_GOLD,         emissive=1.00, metal=0.20, rough=0.30)
    _make_surface(stage, "/World/Looks/ArenaFloor", (0.04,0.04,0.08),emissive=0.02, metal=0.85, rough=0.04)

    # Lighting
    dome = UsdLux.DomeLight.Define(stage, "/World/Lights/Dome")
    dome.CreateIntensityAttr(300.0)
    dome.CreateColorAttr(Gf.Vec3f(0.04, 0.02, 0.12))

    for name, pos, color, intensity in [
        ("GoldPt",  (0,   80, 0),   _C_GOLD, 6000.0),
        ("CrimPt",  (0,   40, 150), _C_BEAR, 3500.0),
        ("BluePt",  (150, 40, 0),   _C_WHALE,2000.0),
    ]:
        light = UsdLux.SphereLight.Define(stage, f"/World/Lights/{name}")
        light.CreateIntensityAttr(intensity)
        light.CreateColorAttr(Gf.Vec3f(*color))
        UsdGeom.XformCommonAPI(light).SetTranslate(Gf.Vec3d(*pos))

    # Colosseum: 8 obsidian wall segments
    UsdGeom.Xform.Define(stage, "/World/Colosseum")
    for i in range(8):
        angle = (i / 8) * 2 * math.pi
        x = 200 * math.cos(angle)
        z = 200 * math.sin(angle)
        wall = UsdGeom.Cube.Define(stage, f"/World/Colosseum/Wall_{i}")
        wall.CreateSizeAttr(1.0)
        api = UsdGeom.XformCommonAPI(wall)
        api.SetTranslate(Gf.Vec3d(x, 60, z))
        api.SetRotate(Gf.Vec3f(0, math.degrees(angle), 0))
        api.SetScale(Gf.Vec3f(80, 120, 20))
        _bind(wall.GetPrim(), _mat(stage, "Obsidian"))

    # Arena floor
    floor = UsdGeom.Cube.Define(stage, "/World/ArenaFloor")
    floor.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(floor)
    api.SetTranslate(Gf.Vec3d(0, -1, 0))
    api.SetScale(Gf.Vec3f(320, 2, 320))
    _bind(floor.GetPrim(), _mat(stage, "ArenaFloor"))

    # 12 combat drones (inner ring r=60, y=15); hidden until arb data arrives
    UsdGeom.Xform.Define(stage, "/World/Drones")
    for i in range(12):
        angle = (i / 12) * 2 * math.pi
        drone = UsdGeom.Sphere.Define(stage, f"/World/Drones/Drone_{i}")
        drone.CreateRadiusAttr(4.0)
        UsdGeom.XformCommonAPI(drone).SetTranslate(
            Gf.Vec3d(60 * math.cos(angle), 15, 60 * math.sin(angle)))
        _bind(drone.GetPrim(), _mat(stage, "DroneGold" if i % 2 == 0 else "DroneCrim"))
        drone.GetPrim().SetActive(False)

    # 4 floating data rings at ascending heights
    UsdGeom.Xform.Define(stage, "/World/DataRings")
    for i, y in enumerate([80, 120, 160, 200]):
        ring = UsdGeom.Cylinder.Define(stage, f"/World/DataRings/Ring_{i}")
        ring.CreateRadiusAttr(float(180 - i * 10))
        ring.CreateHeightAttr(3.0)
        ring.CreateAxisAttr(UsdGeom.Tokens.y)
        UsdGeom.XformCommonAPI(ring).SetTranslate(Gf.Vec3d(0, y, 0))
        _bind(ring.GetPrim(), _mat(stage, "RingNeon"))

    stage.GetRootLayer().Save()
    log.info("MEV Bot Arena USD built → %s", path)
    return stage


def _build_depin_grid(path: str):
    """
    DePIN Hardware Grid — 5×5 server monoliths with neon-blue fiber conduits.
    Server status dots turn red when whale distribution pressure is high.
    """
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    root = UsdGeom.Xform.Define(stage, "/World")
    stage.SetDefaultPrim(root.GetPrim())

    UsdGeom.Scope.Define(stage, "/World/Looks")
    _make_surface(stage, "/World/Looks/DarkMetal",  (0.04,0.05,0.07),  emissive=0.01, metal=0.95, rough=0.20)
    _make_surface(stage, "/World/Looks/FiberBlue",  _C_FIBER,           emissive=0.90, metal=0.10, rough=0.40)
    _make_surface(stage, "/World/Looks/StatusOK",   _C_BULL,            emissive=0.85)
    _make_surface(stage, "/World/Looks/StatusHot",  _C_BEAR,            emissive=0.95)
    _make_surface(stage, "/World/Looks/GridFloor",  (0.03,0.04,0.06),  emissive=0.00, metal=0.70, rough=0.30)

    rect = UsdLux.RectLight.Define(stage, "/World/Lights/Overhead")
    rect.CreateIntensityAttr(4000.0)
    rect.CreateColorAttr(Gf.Vec3f(0.2, 0.5, 1.0))
    rect.CreateWidthAttr(200.0)
    rect.CreateHeightAttr(200.0)
    UsdGeom.XformCommonAPI(rect).SetTranslate(Gf.Vec3d(0, 130, 0))

    # Ground
    gnd = UsdGeom.Cube.Define(stage, "/World/GridFloor")
    gnd.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(gnd)
    api.SetTranslate(Gf.Vec3d(0, -1, 0))
    api.SetScale(Gf.Vec3f(220, 2, 220))
    _bind(gnd.GetPrim(), _mat(stage, "GridFloor"))

    # 25 server monoliths + 25 status dots
    UsdGeom.Xform.Define(stage, "/World/Servers")
    UsdGeom.Xform.Define(stage, "/World/StatusDots")
    for row in range(5):
        for col in range(5):
            idx = row * 5 + col
            x = (col - 2) * 35.0
            z = (row - 2) * 35.0

            srv = UsdGeom.Cube.Define(stage, f"/World/Servers/Server_{idx}")
            srv.CreateSizeAttr(1.0)
            api = UsdGeom.XformCommonAPI(srv)
            api.SetTranslate(Gf.Vec3d(x, 35, z))
            api.SetScale(Gf.Vec3f(8, 70, 8))
            _bind(srv.GetPrim(), _mat(stage, "DarkMetal"))

            dot = UsdGeom.Sphere.Define(stage, f"/World/StatusDots/Dot_{idx}")
            dot.CreateRadiusAttr(2.5)
            UsdGeom.XformCommonAPI(dot).SetTranslate(Gf.Vec3d(x, 74, z))
            _bind(dot.GetPrim(), _mat(stage, "StatusOK"))

    # Fiber conduits (horizontal + depth links between adjacent servers)
    UsdGeom.Xform.Define(stage, "/World/Fibers")
    fidx = 0
    for row in range(5):
        for col in range(4):   # horizontal
            x_mid = ((col - 2) * 35.0 + (col - 1) * 35.0) / 2
            z = (row - 2) * 35.0
            c = UsdGeom.Cylinder.Define(stage, f"/World/Fibers/H_{fidx}")
            c.CreateRadiusAttr(0.8); c.CreateHeightAttr(27.0)
            c.CreateAxisAttr(UsdGeom.Tokens.x)
            UsdGeom.XformCommonAPI(c).SetTranslate(Gf.Vec3d(x_mid, 30, z))
            _bind(c.GetPrim(), _mat(stage, "FiberBlue"))
            fidx += 1
    for row in range(4):
        for col in range(5):   # depth links
            x = (col - 2) * 35.0
            z_mid = ((row - 2) * 35.0 + (row - 1) * 35.0) / 2
            c = UsdGeom.Cylinder.Define(stage, f"/World/Fibers/V_{fidx}")
            c.CreateRadiusAttr(0.8); c.CreateHeightAttr(27.0)
            c.CreateAxisAttr(UsdGeom.Tokens.z)
            UsdGeom.XformCommonAPI(c).SetTranslate(Gf.Vec3d(x, 30, z_mid))
            _bind(c.GetPrim(), _mat(stage, "FiberBlue"))
            fidx += 1

    stage.GetRootLayer().Save()
    log.info("DePIN Hardware Grid USD built → %s", path)
    return stage


def _build_liq_vortex(path: str):
    """
    Liquidation Maelstrom — plasma ocean with a crimson vortex and white light pillar.
    Vortex ring radii expand with bear market severity; pillar dims as storm rises.
    """
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    root = UsdGeom.Xform.Define(stage, "/World")
    stage.SetDefaultPrim(root.GetPrim())

    UsdGeom.Scope.Define(stage, "/World/Looks")
    _make_surface(stage, "/World/Looks/OceanPlasma", _C_PLASMA,          emissive=0.35, metal=0.00, rough=0.05)
    _make_surface(stage, "/World/Looks/VortexCrim",  _C_BEAR,            emissive=0.90, metal=0.00, rough=0.40)
    _make_surface(stage, "/World/Looks/WhitePillar", _C_PILLAR,          emissive=1.00, metal=0.00, rough=0.00)
    _make_surface(stage, "/World/Looks/StormCloud",  (0.15,0.05,0.05),   emissive=0.20, metal=0.00, rough=0.90)

    dome = UsdLux.DomeLight.Define(stage, "/World/Lights/Void")
    dome.CreateIntensityAttr(80.0)
    dome.CreateColorAttr(Gf.Vec3f(0.10, 0.00, 0.02))

    vglow = UsdLux.SphereLight.Define(stage, "/World/Lights/VortexCore")
    vglow.CreateIntensityAttr(9000.0)
    vglow.CreateColorAttr(Gf.Vec3f(*_C_BEAR))
    UsdGeom.XformCommonAPI(vglow).SetTranslate(Gf.Vec3d(0, 20, 0))

    pglow = UsdLux.SphereLight.Define(stage, "/World/Lights/PillarTop")
    pglow.CreateIntensityAttr(5000.0)
    pglow.CreateColorAttr(Gf.Vec3f(*_C_PILLAR))
    UsdGeom.XformCommonAPI(pglow).SetTranslate(Gf.Vec3d(0, 200, 0))

    # Ocean plane
    ocean = UsdGeom.Cube.Define(stage, "/World/Ocean")
    ocean.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(ocean)
    api.SetTranslate(Gf.Vec3d(0, -3, 0))
    api.SetScale(Gf.Vec3f(500, 6, 500))
    _bind(ocean.GetPrim(), _mat(stage, "OceanPlasma"))

    # 5 vortex rings (concentric, rising)
    UsdGeom.Xform.Define(stage, "/World/Vortex")
    for i in range(5):
        ring = UsdGeom.Cylinder.Define(stage, f"/World/Vortex/Ring_{i}")
        ring.CreateRadiusAttr(float(20 + i * 12))
        ring.CreateHeightAttr(float(6 + i * 2))
        ring.CreateAxisAttr(UsdGeom.Tokens.y)
        UsdGeom.XformCommonAPI(ring).SetTranslate(Gf.Vec3d(0, 4 + i * 15, 0))
        _bind(ring.GetPrim(), _mat(stage, "VortexCrim"))

    # Central white light pillar
    pillar = UsdGeom.Cylinder.Define(stage, "/World/LightPillar")
    pillar.CreateRadiusAttr(3.0)
    pillar.CreateHeightAttr(200.0)
    pillar.CreateAxisAttr(UsdGeom.Tokens.y)
    UsdGeom.XformCommonAPI(pillar).SetTranslate(Gf.Vec3d(0, 100, 0))
    _bind(pillar.GetPrim(), _mat(stage, "WhitePillar"))

    # Storm cloud ring at y=130
    UsdGeom.Xform.Define(stage, "/World/StormClouds")
    for i in range(8):
        angle = (i / 8) * 2 * math.pi
        cloud = UsdGeom.Sphere.Define(stage, f"/World/StormClouds/Cloud_{i}")
        cloud.CreateRadiusAttr(float(8 + (i % 3) * 3))
        UsdGeom.XformCommonAPI(cloud).SetTranslate(
            Gf.Vec3d(100 * math.cos(angle), 130, 100 * math.sin(angle)))
        _bind(cloud.GetPrim(), _mat(stage, "StormCloud"))

    stage.GetRootLayer().Save()
    log.info("Liquidation Maelstrom USD built → %s", path)
    return stage


def _build_interop_skyway(path: str):
    """
    Interoperability Skyway — white marble terminal, two maglev tracks in a space void.
    Bullet train (cyan) position tracks arb profit; armored train (gold) tracks BTC dominance.
    """
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    root = UsdGeom.Xform.Define(stage, "/World")
    stage.SetDefaultPrim(root.GetPrim())

    UsdGeom.Scope.Define(stage, "/World/Looks")
    _make_surface(stage, "/World/Looks/Marble",       (0.85,0.88,0.92),  emissive=0.10, metal=0.30, rough=0.08)
    _make_surface(stage, "/World/Looks/TrackMetal",   (0.30,0.30,0.35),  emissive=0.05, metal=0.90, rough=0.20)
    _make_surface(stage, "/World/Looks/BulletCyan",   _C_NEON_CYAN,      emissive=0.90, metal=0.60, rough=0.05)
    _make_surface(stage, "/World/Looks/ArmoredGold",  _C_GOLD,           emissive=0.30, metal=0.95, rough=0.12)
    _make_surface(stage, "/World/Looks/VoidFloor",    (0.01,0.01,0.03),  emissive=0.00, metal=0.00, rough=1.00)

    dome = UsdLux.DomeLight.Define(stage, "/World/Lights/Space")
    dome.CreateIntensityAttr(40.0)
    dome.CreateColorAttr(Gf.Vec3f(0.0, 0.01, 0.03))

    for name, pos, color, intensity in [
        ("CyanGlow", (-150, 20, -25), _C_NEON_CYAN, 7000.0),
        ("GoldGlow", (-50,  20,  25), _C_GOLD,      4000.0),
        ("TermGlow", (0,    30,   0), (0.9,0.9,1.0),2000.0),
    ]:
        light = UsdLux.SphereLight.Define(stage, f"/World/Lights/{name}")
        light.CreateIntensityAttr(intensity)
        light.CreateColorAttr(Gf.Vec3f(*color))
        UsdGeom.XformCommonAPI(light).SetTranslate(Gf.Vec3d(*pos))

    # Void platform
    vf = UsdGeom.Cube.Define(stage, "/World/VoidFloor")
    vf.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(vf)
    api.SetTranslate(Gf.Vec3d(150, -2, 0))
    api.SetScale(Gf.Vec3f(700, 4, 120))
    _bind(vf.GetPrim(), _mat(stage, "VoidFloor"))

    # Terminal building (main body + two wings)
    UsdGeom.Xform.Define(stage, "/World/Terminal")
    for prim_name_seg, tx, sx, sy, sz in [
        ("Main",  0,   60, 30, 40),
        ("WingL", -50, 40, 20, 30),
        ("WingR",  50, 40, 20, 30),
    ]:
        p = UsdGeom.Cube.Define(stage, f"/World/Terminal/{prim_name_seg}")
        p.CreateSizeAttr(1.0)
        api = UsdGeom.XformCommonAPI(p)
        api.SetTranslate(Gf.Vec3d(tx, sy // 2, 0))
        api.SetScale(Gf.Vec3f(sx, sy, sz))
        _bind(p.GetPrim(), _mat(stage, "Marble"))

    # Track 1 — cyan bullet train
    UsdGeom.Xform.Define(stage, "/World/Tracks")
    t1 = UsdGeom.Cube.Define(stage, "/World/Tracks/Track1")
    t1.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(t1)
    api.SetTranslate(Gf.Vec3d(250, 3, -25))
    api.SetScale(Gf.Vec3f(500, 2, 6))
    _bind(t1.GetPrim(), _mat(stage, "TrackMetal"))

    # Track 2 — gold armored train
    t2 = UsdGeom.Cube.Define(stage, "/World/Tracks/Track2")
    t2.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(t2)
    api.SetTranslate(Gf.Vec3d(250, 3, 25))
    api.SetScale(Gf.Vec3f(500, 2, 10))
    _bind(t2.GetPrim(), _mat(stage, "TrackMetal"))

    # Bullet train — starts at x=0 (left of terminal), will move right with arb profit
    bullet = UsdGeom.Cube.Define(stage, "/World/BulletTrain")
    bullet.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(bullet)
    api.SetTranslate(Gf.Vec3d(0, 9, -25))
    api.SetScale(Gf.Vec3f(80, 8, 8))
    _bind(bullet.GetPrim(), _mat(stage, "BulletCyan"))

    # Armored train — starts idling near terminal
    armor = UsdGeom.Cube.Define(stage, "/World/ArmoredTrain")
    armor.CreateSizeAttr(1.0)
    api = UsdGeom.XformCommonAPI(armor)
    api.SetTranslate(Gf.Vec3d(80, 11, 25))
    api.SetScale(Gf.Vec3f(60, 14, 14))
    _bind(armor.GetPrim(), _mat(stage, "ArmoredGold"))

    stage.GetRootLayer().Save()
    log.info("Interoperability Skyway USD built → %s", path)
    return stage


def _build_hub(path: str, scene_files: dict):
    """Hub USD that references all 4 scenes in a 2×2 grid for Omniverse Create."""
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    root = UsdGeom.Xform.Define(stage, "/World")
    stage.SetDefaultPrim(root.GetPrim())

    layout = {
        "mev_arena":          (-450, 0, -450),
        "depin_grid":         ( 450, 0, -450),
        "liquidation_vortex": (-450, 0,  450),
        "interop_skyway":     ( 450, 0,  450),
    }
    for scene_id, fpath in scene_files.items():
        if not fpath or not os.path.exists(fpath):
            continue
        xform = UsdGeom.Xform.Define(stage, f"/World/{scene_id}")
        xform.GetPrim().GetReferences().AddReference(fpath)
        pos = layout.get(scene_id, (0, 0, 0))
        UsdGeom.XformCommonAPI(xform).SetTranslate(Gf.Vec3d(*pos))

    stage.GetRootLayer().Save()
    log.info("Ecosystem Hub USD built → %s", path)
    return stage


# ═══════════════════════════════════════════════════════════════════════════════
#  LIVE UPDATE FUNCTIONS  (called each 2-second loop tick)
# ═══════════════════════════════════════════════════════════════════════════════

def _update_mev_arena(stage, metrics: dict):
    active = metrics.get("active_drones", 0)
    color  = metrics.get("arena_color", "indigo")
    for i in range(12):
        prim = stage.GetPrimAtPath(f"/World/Drones/Drone_{i}")
        if not prim.IsValid():
            continue
        prim.SetActive(i < active)
        mat_name = "DroneCrim" if color == "crimson" else ("DroneGold" if i % 2 == 0 else "DroneCrim")
        m = _mat(stage, mat_name)
        if m:
            _bind(prim, m)


def _update_depin_grid(stage, metrics: dict):
    active   = metrics.get("active_servers", 0)
    overload = metrics.get("overloaded_servers", 0)
    for i in range(25):
        srv = stage.GetPrimAtPath(f"/World/Servers/Server_{i}")
        dot = stage.GetPrimAtPath(f"/World/StatusDots/Dot_{i}")
        if srv.IsValid():
            srv.SetActive(i < active)
        if dot.IsValid():
            if i >= active:
                dot.SetActive(False)
            else:
                dot.SetActive(True)
                m = _mat(stage, "StatusHot" if i < overload else "StatusOK")
                if m:
                    _bind(dot, m)


def _update_liq_vortex(stage, metrics: dict):
    scale = metrics.get("vortex_scale", 1.0)
    for i in range(5):
        prim = stage.GetPrimAtPath(f"/World/Vortex/Ring_{i}")
        if prim.IsValid():
            cyl = UsdGeom.Cylinder(prim)
            cyl.GetRadiusAttr().Set((20.0 + i * 12.0) * scale)
            cyl.GetHeightAttr().Set((6.0  + i *  2.0) * scale)
    pillar = stage.GetPrimAtPath("/World/LightPillar")
    if pillar.IsValid():
        pillar.SetActive(metrics.get("pillar_intensity", 1.0) > 0.05)


def _update_interop_skyway(stage, metrics: dict):
    speed_pct = metrics.get("bullet_speed_pct", 0.0) / 100.0
    bullet_x  = 0 + speed_pct * 450   # 0 → 450
    prim = stage.GetPrimAtPath("/World/BulletTrain")
    if prim.IsValid():
        UsdGeom.XformCommonAPI(prim).SetTranslate(Gf.Vec3d(bullet_x, 9, -25))

    armored = metrics.get("armored_status", "IDLING")
    arm_prim = stage.GetPrimAtPath("/World/ArmoredTrain")
    if arm_prim.IsValid():
        arm_x = 250 if armored == "LAUNCHING" else (160 if armored == "ACTIVE" else 80)
        UsdGeom.XformCommonAPI(arm_prim).SetTranslate(Gf.Vec3d(arm_x, 11, 25))


# ═══════════════════════════════════════════════════════════════════════════════
#  METRICS COMPUTATION  (pure data logic, no USD, runs even when _USD_OK=False)
# ═══════════════════════════════════════════════════════════════════════════════

def _compute_mev(arb_evts: list, regime_evts: list) -> dict:
    arb_opps, best_profit, regime = 0, 0.0, "SIDEWAYS"
    for evt in arb_evts:
        data = evt.get("data", {})
        opps = data.get("opportunities", []) if isinstance(data, dict) else []
        arb_opps = max(arb_opps, len(opps))
        if opps:
            best_profit = max(best_profit, max((o.get("net_profit_pct", 0) for o in opps), default=0.0))
    for evt in regime_evts:
        regime = (evt.get("data") or {}).get("regime", regime)

    glow = ("PEAK" if best_profit > 1.0 else "HIGH" if best_profit > 0.5
            else "MED" if best_profit > 0.1 else "LOW")
    color = "gold" if "BULL" in regime else ("crimson" if "BEAR" in regime else "indigo")
    return {
        "active_drones":     min(12, arb_opps * 3),
        "arb_opportunities": arb_opps,
        "regime":            regime,
        "glow_level":        glow,
        "arena_color":       color,
    }


def _compute_depin(price_evts: list, whale_evts: list) -> dict:
    coins, total_vol = [], 0.0
    for evt in price_evts:
        d = evt.get("data", [])
        if isinstance(d, list):
            coins = d
    for c in coins:
        total_vol += float(c.get("volume_24h") or 0)

    active = min(25, len([c for c in coins if (c.get("volume_24h") or 0) > 0]))
    distrib = 0
    for evt in whale_evts:
        d = evt.get("data", [])
        if isinstance(d, list):
            distrib = sum(1 for w in d if w.get("status") == "distributing")

    baseline = 50_000_000_000.0
    flow = ("VERY HIGH" if total_vol > baseline * 1.5 else
            "HIGH"      if total_vol > baseline        else
            "MEDIUM"    if total_vol > baseline * 0.5  else "LOW")
    return {
        "active_servers":     active,
        "overloaded_servers": min(active, distrib),
        "fiber_flow_level":   flow,
        "total_volume_usd":   round(total_vol, 2),
    }


def _compute_vortex(price_evts: list, regime_evts: list) -> dict:
    coins = []
    for evt in price_evts:
        d = evt.get("data", [])
        if isinstance(d, list):
            coins = d
    bear = sum(1 for c in coins if float(c.get("change_24h") or 0) < -5.0)
    scale = min(5.0, 1.0 + bear * 0.35)
    storm = ("PEAK"     if scale >= 4.5 else
             "STORM"    if scale >= 3.5 else
             "BUILDING" if scale >= 2.5 else "CALM")
    return {
        "vortex_scale":    round(scale, 2),
        "storm_level":     storm,
        "bear_coin_count": bear,
        "pillar_intensity":round(max(0.0, 1.0 - scale / 5.0), 3),
    }


def _compute_skyway(arb_evts: list, price_evts: list) -> dict:
    best_profit, arb_opps = 0.0, 0
    for evt in arb_evts:
        data = evt.get("data", {})
        opps = data.get("opportunities", []) if isinstance(data, dict) else []
        arb_opps = max(arb_opps, len(opps))
        if opps:
            best_profit = max(best_profit, max((o.get("net_profit_pct", 0) for o in opps), default=0.0))

    coins = []
    for evt in price_evts:
        d = evt.get("data", [])
        if isinstance(d, list):
            coins = d

    btc_price, top5_sum = 0.0, 0.0
    for c in coins[:5]:
        p = float(c.get("price") or 0)
        top5_sum += p
        if (c.get("symbol") or "").upper() == "BTC":
            btc_price = p
    btc_dom = (btc_price / top5_sum * 100) if top5_sum > 0 else 0.0

    armored = ("LAUNCHING" if btc_dom > 60 else "ACTIVE" if btc_dom > 45 else "IDLING")
    tracks  = 2 if (arb_opps > 0 and btc_dom > 40) else (1 if arb_opps > 0 else 0)
    return {
        "bullet_speed_pct":  round(min(100.0, best_profit * 50.0), 1),
        "armored_status":    armored,
        "tracks_active":     tracks,
        "btc_dominance_pct": round(btc_dom, 1),
    }


# ═══════════════════════════════════════════════════════════════════════════════
#  NUCLEUS HELPERS
# ═══════════════════════════════════════════════════════════════════════════════

async def _check_nucleus(rest_base: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=3.0) as c:
            r = await c.get(f"{rest_base}/omni/info")
            return r.status_code < 500
    except Exception:
        return False


async def _push_nucleus(local: str, rest: str, remote: str):
    if not ECOSYSTEM_STATE["nucleus_ok"] or not os.path.exists(local):
        return
    try:
        data = open(local, "rb").read()
        async with httpx.AsyncClient(timeout=10.0) as c:
            await c.put(f"{rest}/omni/repo/localhost{remote}",
                        content=data, headers={"Content-Type": "application/octet-stream"})
    except Exception as exc:
        log.debug("Nucleus push failed: %s", exc)


# ═══════════════════════════════════════════════════════════════════════════════
#  MAIN WORKER
# ═══════════════════════════════════════════════════════════════════════════════

async def run_forever():
    global _STAGES

    s           = get_settings()
    local_export = getattr(s, "omniverse_local_export", "market_viz.usd")
    nucleus_url  = getattr(s, "omniverse_nucleus_url",  "omniverse://localhost")
    hub_scene    = getattr(s, "omniverse_scene_path",   "/AI_Crypto/ecosystem_hub.usd")

    local_dir = os.path.dirname(os.path.abspath(local_export)) or os.path.abspath(".")
    rest_base = nucleus_url.replace("omniverse://", "http://")
    if ":" not in rest_base.split("//")[-1]:
        rest_base = f"{rest_base}:3009"

    ECOSYSTEM_STATE["nucleus_ok"] = await _check_nucleus(rest_base)
    ECOSYSTEM_STATE["usd_ok"]     = _USD_OK

    scene_files = {
        "mev_arena":          os.path.join(local_dir, "mev_arena.usd"),
        "depin_grid":         os.path.join(local_dir, "depin_grid.usd"),
        "liquidation_vortex": os.path.join(local_dir, "liq_vortex.usd"),
        "interop_skyway":     os.path.join(local_dir, "interop_skyway.usd"),
    }
    hub_file = os.path.join(local_dir, "ecosystem_hub.usd")
    ECOSYSTEM_STATE["hub_file"] = hub_file
    for sid, fp in scene_files.items():
        ECOSYSTEM_STATE["scenes"][sid]["file"] = fp

    if _USD_OK:
        builders = {
            "mev_arena":          _build_mev_arena,
            "depin_grid":         _build_depin_grid,
            "liquidation_vortex": _build_liq_vortex,
            "interop_skyway":     _build_interop_skyway,
        }
        for sid, fn in builders.items():
            try:
                stage = await asyncio.to_thread(fn, scene_files[sid])
                _STAGES[sid] = stage
                ECOSYSTEM_STATE["scenes"][sid]["built"] = True
            except Exception as exc:
                log.error("Omniverse: %s build failed: %s", sid, exc)
        try:
            await asyncio.to_thread(_build_hub, hub_file, scene_files)
        except Exception as exc:
            log.error("Omniverse: hub build failed: %s", exc)
        log.info("Omniverse Ecosystem: all 4 scenes built ✓  hub → %s", hub_file)
    else:
        log.info("Omniverse Ecosystem running (metrics-only mode — install usd-core for 3D export)")

    price_q  = signal_bus.subscribe("price_update")
    regime_q = signal_bus.subscribe("regime_update")
    whale_q  = signal_bus.subscribe("whale_update")
    arb_q    = signal_bus.subscribe("arbitrage_update")

    last_save = 0.0

    try:
        while True:
            await asyncio.sleep(2)

            pe = _drain(price_q)
            re = _drain(regime_q)
            we = _drain(whale_q)
            ae = _drain(arb_q)

            if not (pe or re or we or ae):
                continue

            mev_m    = _compute_mev(ae, re)
            depin_m  = _compute_depin(pe, we)
            vortex_m = _compute_vortex(pe, re)
            skyway_m = _compute_skyway(ae, pe)

            ECOSYSTEM_STATE["scenes"]["mev_arena"]["metrics"].update(mev_m)
            ECOSYSTEM_STATE["scenes"]["depin_grid"]["metrics"].update(depin_m)
            ECOSYSTEM_STATE["scenes"]["liquidation_vortex"]["metrics"].update(vortex_m)
            ECOSYSTEM_STATE["scenes"]["interop_skyway"]["metrics"].update(skyway_m)
            ECOSYSTEM_STATE["last_update_ts"] = time.time()

            if _USD_OK:
                updaters = {
                    "mev_arena":          (_update_mev_arena,    mev_m),
                    "depin_grid":         (_update_depin_grid,   depin_m),
                    "liquidation_vortex": (_update_liq_vortex,   vortex_m),
                    "interop_skyway":     (_update_interop_skyway, skyway_m),
                }
                for sid, (fn, metrics) in updaters.items():
                    if sid in _STAGES:
                        try:
                            await asyncio.to_thread(fn, _STAGES[sid], metrics)
                        except Exception:
                            pass

                now = time.monotonic()
                if now - last_save > 30:
                    for stage in _STAGES.values():
                        try:
                            await asyncio.to_thread(stage.GetRootLayer().Save)
                        except Exception:
                            pass
                    await _push_nucleus(hub_file, rest_base, hub_scene)
                    last_save = now

    except asyncio.CancelledError:
        signal_bus.unsubscribe("price_update",     price_q)
        signal_bus.unsubscribe("regime_update",    regime_q)
        signal_bus.unsubscribe("whale_update",     whale_q)
        signal_bus.unsubscribe("arbitrage_update", arb_q)
        if _USD_OK:
            for stage in _STAGES.values():
                try:
                    await asyncio.to_thread(stage.GetRootLayer().Save)
                except Exception:
                    pass
        log.info("Omniverse Ecosystem bridge stopped")

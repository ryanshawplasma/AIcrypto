"""
routes_aether.py — Aether Ledger Metaverse API
================================================
GET  /api/aether/status      — zone info, prim counts, file locations
GET  /api/aether/export      — run smoke-test driver, return .usda download
GET  /api/aether/scene       — parse a USDA file → JSON prim tree
POST /api/aether/read        — upload any .usda file → JSON prim tree
"""
from __future__ import annotations

import logging
import math
import re
import sys
import tempfile
from io import StringIO
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Query, UploadFile, File
from fastapi.responses import FileResponse, JSONResponse

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/aether", tags=["aether"])

# Path to the extension root (two levels above this file)
_BACKEND_DIR = Path(__file__).parent.parent
_EXT_ROOT    = _BACKEND_DIR.parent / "omniverse" / "exts" / "aether.ledger"
_BASE_SCENE  = _EXT_ROOT / "data" / "base_scene.usda"
_LOCAL_USD   = _BACKEND_DIR / "market_viz.usd"


# ─── Status ──────────────────────────────────────────────────────────────────

@router.get("/status")
async def aether_status():
    """Return Aether Ledger world status — file paths, zone descriptions."""
    tmp_path = Path(tempfile.gettempdir()) / "aether_three_zones.usda"

    files = {
        "base_scene":    {"path": str(_BASE_SCENE),  "exists": _BASE_SCENE.exists(),  "size_kb": round(_BASE_SCENE.stat().st_size / 1024, 1) if _BASE_SCENE.exists() else 0},
        "market_viz":    {"path": str(_LOCAL_USD),   "exists": _LOCAL_USD.exists(),   "size_kb": round(_LOCAL_USD.stat().st_size / 1024, 1) if _LOCAL_USD.exists() else 0},
        "smoke_test":    {"path": str(tmp_path),     "exists": tmp_path.exists(),     "size_kb": round(tmp_path.stat().st_size / 1024, 1) if tmp_path.exists() else 0},
    }

    return {
        "world_name": "Aether Ledger",
        "version": "2.0.0",
        "zones": [
            {
                "id": 1,
                "name": "Liquidity Chasm",
                "subtitle": "Trading Canyon",
                "description": "Real-time order-book canyon. Obsidian bid walls vs copper ask walls with live LERP spot-price sphere.",
                "origin": {"x": 0, "y": 0, "z": 0},
                "color": "#3b9eff",
                "icon": "⛰️",
                "prims": 36,
                "materials": ["ObsidianBid.mdl", "MetallicAsk.mdl"],
                "data_feeds": ["order_book", "spot_price"],
            },
            {
                "id": 2,
                "name": "DeFi Yield Orchard",
                "subtitle": "Fibonacci Biomes",
                "description": "8 bioluminescent biome domes in Fibonacci spiral, each representing a top coin by 24h volume. Crystal cones pulse with yield/change data.",
                "origin": {"x": -300, "y": 80, "z": 0},
                "color": "#a371f7",
                "icon": "🌿",
                "prims": 107,
                "materials": ["VioletBull (inline)", "CyanBear (inline)"],
                "data_feeds": ["price_update", "volume_24h"],
            },
            {
                "id": 3,
                "name": "Liquid DAO Citadel",
                "subtitle": "Regime Tower",
                "description": "Shapeshifting mercury-chrome twin spires that split apart on volatility spikes. Gold plates levitate by volume. Hologram ring scales with mega-whale count.",
                "origin": {"x": 300, "y": 0, "z": 0},
                "color": "#f0b429",
                "icon": "🏛️",
                "prims": 26,
                "materials": ["Mercury (inline)", "Gold (inline)"],
                "data_feeds": ["regime_update", "whale_update", "price_update"],
            },
        ],
        "total_prims": 177,
        "files": files,
        "how_to_view": [
            "Open market_viz.usd or smoke_test file in NVIDIA Omniverse View / Create",
            "Or run: python -m pxr.usdview <path_to_file>  (requires usd-core pip package)",
            "Or hit /api/aether/export to download the latest generated scene",
        ],
    }


# ─── Export ──────────────────────────────────────────────────────────────────

@router.get("/export")
async def aether_export():
    """
    Run the Aether Ledger StandaloneDriver smoke test and return the generated
    .usda scene as a downloadable file.
    """
    ext_aether = str(_EXT_ROOT / "aether" / "ledger")
    if ext_aether not in sys.path:
        sys.path.insert(0, ext_aether)
        sys.path.insert(0, str(_EXT_ROOT))

    out_path = Path(tempfile.gettempdir()) / "aether_export.usda"

    try:
        # Import lazily so backend starts even without usd-core
        from aether.ledger import StandaloneDriver  # type: ignore

        driver = StandaloneDriver(str(out_path))
        driver.bootstrap(ref_price=67_000.0)
        driver.inject_demo_data(ref_price=67_000.0, n_levels=12)
        driver.save(str(out_path))

        log.info("[AetherAPI] Exported scene → %s", out_path)

        return FileResponse(
            path=str(out_path),
            filename="aether_ledger.usda",
            media_type="application/octet-stream",
        )

    except ImportError as exc:
        log.warning("[AetherAPI] usd-core not available: %s", exc)
        return JSONResponse(
            status_code=503,
            content={
                "error": "usd-core not installed",
                "install": "pip install usd-core",
                "detail": str(exc),
            },
        )
    except Exception as exc:
        log.exception("[AetherAPI] Export failed: %s", exc)
        return JSONResponse(
            status_code=500,
            content={"error": "Export failed", "detail": str(exc)},
        )


# ═══════════════════════════════════════════════════════════════════════════════
# USDA Reader — parse a .usda file into a JSON prim tree
# ═══════════════════════════════════════════════════════════════════════════════

# ── Text-parser (no usd-core required) ───────────────────────────────────────

_NUM   = r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?"
_VEC3  = rf"\(?\s*({_NUM})\s*,\s*({_NUM})\s*,\s*({_NUM})\s*\)?"
_VEC4  = rf"\(?\s*({_NUM})\s*,\s*({_NUM})\s*,\s*({_NUM})\s*,\s*({_NUM})\s*\)?"

def _parse_vec3(s: str) -> list[float] | None:
    m = re.search(_VEC3, s)
    return [float(m.group(i)) for i in (1, 2, 3)] if m else None

def _parse_float(s: str) -> float | None:
    m = re.search(_NUM, s)
    return float(m.group(0)) if m else None

def _parse_bool(s: str) -> bool:
    return "true" in s.lower()

def _extract_color(s: str) -> list[float] | None:
    return _parse_vec3(s)

# Map USDA prim type tokens → readable geometry keys
_GEOM_TYPES = {"Sphere", "Cylinder", "Cone", "Cube", "Mesh",
               "Capsule", "DomeLight", "DistantLight", "SphereLight",
               "RectLight", "Xform", "Scope", "Material", "Shader"}

def _text_parse_usda(text: str) -> dict[str, Any]:
    """
    Lightweight USDA text parser.
    Extracts prim hierarchy, types, transforms, geometry attrs, and
    custom aether:* attributes without requiring usd-core.
    """
    lines = text.splitlines()
    root_prims: list[dict] = []
    stack: list[tuple[dict, int]] = []   # (prim_dict, brace_depth)
    depth = 0

    i = 0
    while i < len(lines):
        raw = lines[i]
        stripped = raw.strip()

        # Count braces to track nesting
        opens  = stripped.count("{")
        closes = stripped.count("}")

        # Detect prim definition
        m_def = re.match(
            r'(?:def|over)\s+(\w+)\s+"([^"]+)"\s*(?:\([^)]*\))?\s*\{?', stripped
        )
        if m_def:
            ptype = m_def.group(1)
            pname = m_def.group(2)
            parent = stack[-1][0] if stack else None
            parent_path = parent["path"] if parent else ""
            prim: dict[str, Any] = {
                "path":        f"{parent_path}/{pname}",
                "name":        pname,
                "type":        ptype,
                "active":      True,
                "translate":   [0.0, 0.0, 0.0],
                "rotate":      [0.0, 0.0, 0.0],
                "scale":       [1.0, 1.0, 1.0],
                "geometry":    {},
                "material":    {},
                "custom_attrs":{},
                "children":    [],
            }
            if parent:
                parent["children"].append(prim)
            else:
                root_prims.append(prim)

            if opens > closes:
                depth += opens - closes
                stack.append((prim, depth))
            i += 1
            continue

        # Close braces — pop stack
        if closes > opens and stack:
            depth -= closes - opens
            while stack and stack[-1][1] > depth:
                stack.pop()
            i += 1
            continue

        # Attribute lines (only matter when inside a prim)
        if stack:
            cur = stack[-1][0]

            # Transform
            if "xformOp:translate" in stripped:
                v = _parse_vec3(stripped)
                if v: cur["translate"] = v
            elif "xformOp:rotateXYZ" in stripped or "xformOp:rotate" in stripped:
                v = _parse_vec3(stripped)
                if v: cur["rotate"] = v
            elif "xformOp:scale" in stripped:
                v = _parse_vec3(stripped)
                if v: cur["scale"] = v

            # Geometry
            elif re.search(r"\bradius\b", stripped):
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["geometry"]["radius"] = v
            elif re.search(r"\bheight\b", stripped):
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["geometry"]["height"] = v
            elif re.search(r"\bsize\b", stripped) and "Cube" in cur["type"]:
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["geometry"]["size"] = v
            elif re.search(r"\baxis\b", stripped):
                m = re.search(r'"([XYZ])"', stripped)
                if m: cur["geometry"]["axis"] = m.group(1)

            # Active flag
            elif stripped.startswith("active") and "=" in stripped:
                cur["active"] = _parse_bool(stripped.split("=")[-1])

            # Lights
            elif "inputs:intensity" in stripped:
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["geometry"]["intensity"] = v
            elif "inputs:color" in stripped:
                v = _extract_color(stripped.split("=")[-1])
                if v: cur["geometry"]["light_color"] = v

            # Material / display colour
            elif "diffuseColor" in stripped:
                v = _extract_color(stripped.split("=")[-1])
                if v: cur["material"]["color"] = v
            elif "emissiveColor" in stripped:
                v = _extract_color(stripped.split("=")[-1])
                if v: cur["material"]["emissive"] = v
            elif "emissiveIntensity" in stripped or "emissive_intensity" in stripped:
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["material"]["emissive_intensity"] = v
            elif "roughness" in stripped and "=" in stripped:
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["material"]["roughness"] = v
            elif "metallic" in stripped and "=" in stripped:
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["material"]["metalness"] = v
            elif "opacity" in stripped and "=" in stripped:
                v = _parse_float(stripped.split("=")[-1])
                if v is not None: cur["material"]["opacity"] = v
            elif "displayColor" in stripped:
                v = _extract_color(stripped)
                if v: cur["material"]["display_color"] = v

            # Custom aether:* attributes
            elif "aether:" in stripped and "=" in stripped:
                m = re.match(r'.*\baether:(\w+)\b.*=\s*(.+)', stripped)
                if m:
                    key = m.group(1)
                    val_s = m.group(2).strip().strip('"')
                    try:
                        val: Any = float(val_s)
                    except ValueError:
                        val = val_s.lower() == "true" if val_s.lower() in ("true","false") else val_s
                    cur["custom_attrs"][f"aether:{key}"] = val

        depth += opens - closes
        if closes > opens and stack:
            while stack and stack[-1][1] >= depth:
                stack.pop()
        i += 1

    # Pull top-level metadata
    meta_up   = re.search(r'upAxis\s*=\s*"([^"]+)"', text)
    meta_mpu  = re.search(r'metersPerUnit\s*=\s*(' + _NUM + ')', text)

    return {
        "up_axis":         meta_up.group(1)  if meta_up  else "Y",
        "meters_per_unit": float(meta_mpu.group(1)) if meta_mpu else 0.01,
        "prims":           root_prims,
        "prim_count":      _count_prims(root_prims),
        "parser":          "text",
    }


def _count_prims(prims: list[dict]) -> int:
    total = 0
    for p in prims:
        total += 1 + _count_prims(p.get("children", []))
    return total


# ── pxr (usd-core) parser ────────────────────────────────────────────────────

def _pxr_parse_usda(path: str) -> dict[str, Any]:
    """Full USD parse using pxr — returns same JSON shape as text parser."""
    from pxr import Usd, UsdGeom, UsdShade, UsdLux, Gf, Sdf  # type: ignore

    stage = Usd.Stage.Open(path)
    up    = UsdGeom.GetStageUpAxis(stage)
    mpu   = stage.GetMetadata("metersPerUnit") or 0.01

    xform_cache = UsdGeom.XformCache()

    def _mat4_to_list(m: "Gf.Matrix4d") -> list[list[float]]:
        return [[m[r][c] for c in range(4)] for r in range(4)]

    def _color3(v) -> list[float]:
        if v is None:
            return [1.0, 1.0, 1.0]
        try:
            return [float(v[0]), float(v[1]), float(v[2])]
        except Exception:
            return [1.0, 1.0, 1.0]

    def _prim_to_dict(prim: "Usd.Prim") -> dict[str, Any]:
        ptype = prim.GetTypeName()
        world = xform_cache.GetLocalToWorldTransform(prim)
        t     = world.ExtractTranslation()
        r_quat = world.ExtractRotationQuat()
        ang, ax = r_quat.GetAngle(), r_quat.GetImaginary()
        s_vec  = Gf.Vec3d(
            Gf.Vec3d(world[0][0], world[1][0], world[2][0]).GetLength(),
            Gf.Vec3d(world[0][1], world[1][1], world[2][1]).GetLength(),
            Gf.Vec3d(world[0][2], world[1][2], world[2][2]).GetLength(),
        )

        node: dict[str, Any] = {
            "path":        prim.GetPath().pathString,
            "name":        prim.GetName(),
            "type":        ptype,
            "active":      prim.IsActive(),
            "translate":   [t[0], t[1], t[2]],
            "rotate":      [float(ax[0]*ang), float(ax[1]*ang), float(ax[2]*ang)],
            "scale":       [s_vec[0], s_vec[1], s_vec[2]],
            "world_matrix": _mat4_to_list(world),
            "geometry":    {},
            "material":    {},
            "custom_attrs":{},
            "children":    [],
        }

        # Geometry
        if ptype == "Sphere":
            g = UsdGeom.Sphere(prim)
            node["geometry"]["radius"] = g.GetRadiusAttr().Get() or 1.0
        elif ptype == "Cylinder":
            g = UsdGeom.Cylinder(prim)
            node["geometry"]["radius"] = g.GetRadiusAttr().Get() or 1.0
            node["geometry"]["height"] = g.GetHeightAttr().Get() or 1.0
            ax_tok = g.GetAxisAttr().Get()
            node["geometry"]["axis"] = str(ax_tok) if ax_tok else "Y"
        elif ptype == "Cone":
            g = UsdGeom.Cone(prim)
            node["geometry"]["radius"] = g.GetRadiusAttr().Get() or 1.0
            node["geometry"]["height"] = g.GetHeightAttr().Get() or 1.0
        elif ptype == "Cube":
            g = UsdGeom.Cube(prim)
            node["geometry"]["size"] = g.GetSizeAttr().Get() or 1.0
        elif ptype == "Mesh":
            g   = UsdGeom.Mesh(prim)
            pts = g.GetPointsAttr().Get()
            if pts and len(pts) <= 200:   # skip huge meshes in the JSON
                node["geometry"]["points"] = [[p[0], p[1], p[2]] for p in pts]
            node["geometry"]["face_count"] = len(g.GetFaceVertexCountsAttr().Get() or [])

        # Lights
        try:
            if ptype in ("DomeLight", "DistantLight", "SphereLight", "RectLight"):
                light_api = UsdLux.LightAPI(prim)
                node["geometry"]["intensity"]   = light_api.GetIntensityAttr().Get() or 0.0
                node["geometry"]["light_color"] = _color3(light_api.GetColorAttr().Get())
        except Exception:
            pass

        # Material binding
        binding = UsdShade.MaterialBindingAPI(prim).GetDirectBinding()
        if binding.GetMaterialPath():
            mat = UsdShade.Material.Get(stage, binding.GetMaterialPath())
            if mat:
                shader_outputs = mat.GetSurface()
                # Try to get the shader connected to surface
                for inp_name in ("diffuseColor", "emissiveColor", "roughness", "metallic", "opacity"):
                    try:
                        shader = UsdShade.Shader(
                            mat.GetPrim().GetChild("Shader")
                        )
                        attr = shader.GetInput(inp_name)
                        val  = attr.Get() if attr else None
                        if val is not None:
                            if inp_name == "diffuseColor":
                                node["material"]["color"] = _color3(val)
                            elif inp_name == "emissiveColor":
                                node["material"]["emissive"] = _color3(val)
                            else:
                                node["material"][inp_name.replace("metallic","metalness")] = float(val)
                    except Exception:
                        pass

        # DisplayColor primvar (fast fallback)
        try:
            api  = UsdGeom.PrimvarsAPI(prim)
            pvar = api.GetPrimvar("displayColor")
            if pvar.IsDefined():
                arr = pvar.Get()
                if arr and len(arr) > 0:
                    node["material"]["display_color"] = _color3(arr[0])
        except Exception:
            pass

        # Custom aether:* attributes
        for attr in prim.GetAuthoredAttributes():
            ns = attr.GetNamespace()
            if ns == "aether":
                val = attr.Get()
                if val is not None:
                    node["custom_attrs"][f"aether:{attr.GetBaseName()}"] = (
                        float(val) if isinstance(val, (int, float)) else str(val)
                    )

        # Recurse
        for child in prim.GetChildren():
            node["children"].append(_prim_to_dict(child))

        return node

    root_prims = [_prim_to_dict(p) for p in stage.GetPseudoRoot().GetChildren()]
    total      = sum(_count_prims([p]) for p in root_prims)

    return {
        "up_axis":         str(up),
        "meters_per_unit": float(mpu),
        "prims":           root_prims,
        "prim_count":      total,
        "parser":          "pxr",
    }


def _parse_file(path: str) -> dict[str, Any]:
    """Try pxr first, fall back to text parser."""
    try:
        return _pxr_parse_usda(path)
    except ImportError:
        pass
    except Exception as exc:
        log.warning("[USDReader] pxr parse failed (%s), falling back to text parser", exc)

    with open(path, "r", encoding="utf-8", errors="replace") as f:
        return _text_parse_usda(f.read())


def _parse_text(text: str) -> dict[str, Any]:
    """Parse USDA from a text string (upload path)."""
    try:
        from pxr import Usd  # noqa: F401 — just to test availability
        import tempfile, os
        with tempfile.NamedTemporaryFile(mode="w", suffix=".usda",
                                         delete=False, encoding="utf-8") as tmp:
            tmp.write(text)
            tmp_path = tmp.name
        try:
            return _pxr_parse_usda(tmp_path)
        finally:
            os.unlink(tmp_path)
    except ImportError:
        pass
    except Exception as exc:
        log.warning("[USDReader] pxr upload parse failed (%s), using text parser", exc)

    return _text_parse_usda(text)


# ── GET /api/aether/scene ─────────────────────────────────────────────────────

_SCENE_FILES = {
    "base_scene": _BASE_SCENE,
    "market_viz": _BACKEND_DIR / "market_viz.usd",
    "smoke_test": Path(tempfile.gettempdir()) / "aether_export.usda",
}

@router.get("/scene")
async def aether_scene(file: str = Query("base_scene", description="Which scene to parse: base_scene | market_viz | smoke_test")):
    """
    Parse a USDA/USD scene file and return a JSON prim tree.
    Uses pxr (usd-core) when available, otherwise falls back to a built-in text parser.
    """
    path = _SCENE_FILES.get(file)
    if path is None:
        return JSONResponse(status_code=400, content={"error": f"Unknown file key '{file}'. Valid: {list(_SCENE_FILES)}"})
    if not path.exists():
        return JSONResponse(status_code=404, content={
            "error": f"Scene file not found: {path}",
            "hint": "Run /api/aether/export first to generate the smoke_test scene."
            if file == "smoke_test" else "Start the backend to generate market_viz.",
        })

    try:
        scene = _parse_file(str(path))
        scene["source_file"] = path.name
        scene["source_path"] = str(path)
        log.info("[USDReader] Parsed %s → %d prims (%s)", path.name, scene["prim_count"], scene["parser"])
        return scene
    except Exception as exc:
        log.exception("[USDReader] Failed to parse %s: %s", path, exc)
        return JSONResponse(status_code=500, content={"error": str(exc)})


# ── POST /api/aether/read ─────────────────────────────────────────────────────

@router.post("/read")
async def aether_read_upload(file: UploadFile = File(...)):
    """
    Upload any .usda / .usd file and receive a JSON prim tree.
    Max 10 MB. Returns same schema as GET /api/aether/scene.
    """
    MAX_SIZE = 10 * 1024 * 1024
    data = await file.read(MAX_SIZE + 1)
    if len(data) > MAX_SIZE:
        return JSONResponse(status_code=413, content={"error": "File too large (max 10 MB)"})

    try:
        text  = data.decode("utf-8", errors="replace")
        scene = _parse_text(text)
        scene["source_file"] = file.filename or "uploaded.usda"
        scene["source_path"] = "(uploaded)"
        log.info("[USDReader] Parsed upload '%s' → %d prims (%s)",
                 file.filename, scene["prim_count"], scene["parser"])
        return scene
    except Exception as exc:
        log.exception("[USDReader] Upload parse failed: %s", exc)
        return JSONResponse(status_code=500, content={"error": str(exc)})

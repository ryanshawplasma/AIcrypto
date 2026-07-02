"""
Omniverse Ecosystem API — live scene state for the frontend dashboard.
"""
import time
from fastapi import APIRouter
from services.omniverse_bridge import ECOSYSTEM_STATE

router = APIRouter(prefix="/api/omniverse", tags=["omniverse"])


@router.get("/status")
async def ecosystem_status():
    """Full ecosystem state — scene metrics, build status, Nucleus health."""
    return {
        **ECOSYSTEM_STATE,
        "age_s": round(time.time() - ECOSYSTEM_STATE["last_update_ts"], 1)
        if ECOSYSTEM_STATE["last_update_ts"] else None,
    }


@router.get("/scenes/{scene_id}")
async def scene_detail(scene_id: str):
    """Metrics for a single scene."""
    scene = ECOSYSTEM_STATE["scenes"].get(scene_id)
    if not scene:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail=f"Unknown scene: {scene_id}")
    return scene


@router.get("/scenes")
async def list_scenes():
    """Lightweight list of all scenes with their current metrics."""
    return [
        {"id": sid, **{k: v for k, v in s.items() if k != "prompt"}}
        for sid, s in ECOSYSTEM_STATE["scenes"].items()
    ]

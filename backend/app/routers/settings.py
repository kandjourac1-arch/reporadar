import os
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timezone
import httpx
from fastapi import APIRouter, BackgroundTasks, Depends
from fastapi.responses import FileResponse
from app.config import settings
from app.db import get_db, get_db_path, init_db
from app.schemas import SettingsStatus, SnapshotPurgeRequest, SnapshotPurgeResponse, UserProfile
from app.services.auth import get_current_user, require_admin
from app.services.billing import get_effective_plan_key
from app.services.repo_store import get_last_sync_time, list_sync_logs, purge_old_snapshots
from app.services.security import validate_service_url

router = APIRouter(prefix="/api/settings", tags=["Settings"])


def _safe_unlink(path: str) -> None:
    if os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            pass


@router.get("/status", response_model=SettingsStatus)
def get_status(user: UserProfile = Depends(get_current_user)) -> SettingsStatus:
    db_path = get_db_path()
    db_size = db_path.stat().st_size if db_path.exists() else 0
    is_admin = (not settings.auth_required) or user.role in ("owner", "admin")
    with get_db() as conn:
        tracked = int(conn.execute("SELECT COUNT(*) FROM repositories").fetchone()[0])
        analyses = int(conn.execute("SELECT COUNT(*) FROM repo_analyses").fetchone()[0])
        snapshots = int(conn.execute("SELECT COUNT(*) FROM repo_snapshots").fetchone()[0])

    return SettingsStatus(
        app_name=settings.app_name,
        version=settings.app_version,
        github_token_configured=bool(settings.github_token),
        ollama_url=settings.ollama_url if is_admin else "configured",
        ollama_model=settings.ollama_model,
        cache_ttl_seconds=settings.cache_ttl_seconds,
        last_synced_at=get_last_sync_time(),
        tracked_repos_count=tracked,
        saved_analyses_count=analyses,
        snapshots_count=snapshots,
        db_size_bytes=db_size,
        recent_sync_logs=list_sync_logs(limit=10) if is_admin else [],
        current_plan=get_effective_plan_key(workspace_id=user.workspace_id),
        enforce_plans=settings.enforce_plans,
    )


@router.get("/ollama-check")
async def check_ollama(_: UserProfile = Depends(require_admin)) -> dict:
    base_url = validate_service_url(settings.ollama_url)
    if not base_url:
        return {"reachable": False, "url": settings.ollama_url, "error": "Invalid OLLAMA_URL configuration."}
    try:
        async with httpx.AsyncClient(timeout=4.0, follow_redirects=False) as client:
            resp = await client.get(f"{base_url}/api/tags")
            if resp.status_code == 200:
                if len(resp.content) > 512_000:
                    return {"reachable": False, "url": base_url, "error": "Unexpected response size from Ollama."}
                models = [
                    str(m.get("name", ""))
                    for m in (resp.json().get("models") or [])
                    if isinstance(m, dict)
                ]
                return {"reachable": True, "url": base_url, "models": models}
            return {"reachable": False, "url": base_url, "error": f"HTTP {resp.status_code}"}
    except httpx.RequestError:
        return {"reachable": False, "url": base_url, "error": "Could not reach Ollama endpoint."}
    except ValueError:
        return {"reachable": False, "url": base_url, "error": "Invalid response from Ollama endpoint."}


@router.post("/maintenance/purge-snapshots", response_model=SnapshotPurgeResponse)
def purge_snapshots(
    req: SnapshotPurgeRequest,
    _: UserProfile = Depends(require_admin),
) -> SnapshotPurgeResponse:
    deleted, remaining = purge_old_snapshots(
        keep_days=req.keep_days,
        keep_latest_per_repo=req.keep_latest_per_repo,
    )
    db_path = get_db_path()
    db_size = db_path.stat().st_size if db_path.exists() else 0
    return SnapshotPurgeResponse(
        deleted_snapshots=deleted,
        remaining_snapshots=remaining,
        db_size_bytes=db_size,
    )


@router.get("/backup")
def download_backup(
    background_tasks: BackgroundTasks,
    _: UserProfile = Depends(require_admin),
) -> FileResponse:
    db_path = get_db_path()
    if not db_path.exists():
        init_db()

    fd, temp_path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        with closing(sqlite3.connect(db_path, timeout=10.0)) as src:
            with closing(sqlite3.connect(temp_path, timeout=10.0)) as dst:
                src.backup(dst)
    except Exception:
        _safe_unlink(temp_path)
        raise

    background_tasks.add_task(_safe_unlink, temp_path)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return FileResponse(
        path=temp_path,
        media_type="application/x-sqlite3",
        filename=f"reporadar-backup-{stamp}.db",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )

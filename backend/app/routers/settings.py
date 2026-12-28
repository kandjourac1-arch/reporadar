import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from app.config import settings
from app.db import get_db, get_db_path, init_db
from app.schemas import SettingsStatus, SnapshotPurgeRequest, SnapshotPurgeResponse, UserProfile
from app.services.auth import get_current_user, require_admin
from app.services.billing import get_effective_plan_key
from app.services.repo_store import (
    compact_database,
    get_last_sync_time,
    list_sync_logs,
    purge_old_snapshots,
)
from app.services.security import safe_filename, validate_service_url

router = APIRouter(prefix="/api/settings", tags=["Settings"])

# Tables intentionally excluded from the portable JSON export: credentials, sessions,
# password hashes, the generated auth pepper, and external billing identifiers/ledger.
_EXPORT_TABLES = (
    "repositories",
    "repo_snapshots",
    "repo_analyses",
    "collections",
    "collection_items",
    "sync_logs",
    "digests",
    "discovery_cache",
)


def _is_admin(user: UserProfile) -> bool:
    return (not settings.auth_required) or user.role in ("owner", "admin")


def _db_size_bytes() -> int:
    db_path = get_db_path()
    if not db_path.exists():
        return 0
    return int(db_path.stat().st_size)


@router.get("/status", response_model=SettingsStatus)
def get_status(user: UserProfile = Depends(get_current_user)) -> SettingsStatus:
    is_admin = _is_admin(user)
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
        db_size_bytes=_db_size_bytes(),
        recent_sync_logs=list_sync_logs(limit=10) if is_admin else [],
        current_plan=get_effective_plan_key(),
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
    if not req.confirm:
        raise HTTPException(
            status_code=400,
            detail="Confirmation required: set confirm=true to delete old snapshots.",
        )
    deleted, remaining = purge_old_snapshots(
        keep_days=req.keep_days,
        keep_latest_per_repo=req.keep_latest_per_repo,
    )
    return SnapshotPurgeResponse(
        deleted_snapshots=deleted,
        remaining_snapshots=remaining,
        db_size_bytes=_db_size_bytes(),
    )


@router.post("/maintenance/compact")
def compact_database_endpoint(_: UserProfile = Depends(require_admin)) -> dict:
    if not get_db_path().exists():
        init_db()
    try:
        size_before = _db_size_bytes()
        result = compact_database()
    except sqlite3.Error as exc:
        raise HTTPException(status_code=503, detail="Database maintenance failed.") from exc
    return {
        "status": "ok",
        "size_before_bytes": size_before,
        "db_size_bytes": result.get("db_size_bytes", _db_size_bytes()),
    }


@router.get("/export")
def export_data(_: UserProfile = Depends(require_admin)) -> JSONResponse:
    """Download application data as JSON without credentials, sessions or secrets."""
    if not get_db_path().exists():
        init_db()
    conn = sqlite3.connect(get_db_path(), timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        existing = {
            str(r["name"])
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        data: dict[str, object] = {
            "format": "reporadar-export",
            "version": 2,
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "app_version": settings.app_version,
            "tables": {},
        }
        tables: dict[str, list[dict]] = {}
        for table in _EXPORT_TABLES:
            if table not in existing:
                tables[table] = []
                continue
            rows = conn.execute(f'SELECT * FROM "{table}" ORDER BY rowid ASC').fetchall()
            tables[table] = [dict(r) for r in rows]
        data["tables"] = tables
    finally:
        conn.close()

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    filename = f"reporadar-export-{safe_filename(stamp, fallback='data')}.json"
    return JSONResponse(
        content=data,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )

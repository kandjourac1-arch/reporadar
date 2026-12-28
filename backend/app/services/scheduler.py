import asyncio
import logging
import os
import socket
import uuid

from app.config import settings
from app.db import acquire_lease, release_lease
from app.services.github_client import GitHubClient
from app.services.repo_store import log_sync, upsert_many_repositories, utc_now_iso

logger = logging.getLogger(__name__)

AUTO_SYNC_LEASE = "auto_sync"
_LEASE_TTL_SECONDS = 900
_WORKER_ID = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"


def _lease_owner() -> str:
    return _WORKER_ID


async def run_auto_sync_once() -> int:
    """Fetch trending repositories and record fresh Viral Score snapshots.

    A cross-process lease in SQLite ensures only one worker performs a scheduled sync.
    """
    owner = _lease_owner()
    if not acquire_lease(AUTO_SYNC_LEASE, owner, _LEASE_TTL_SECONDS):
        logger.info("Auto-sync skipped: another worker holds the lease.")
        return 0
    now = utc_now_iso()
    try:
        try:
            async with GitHubClient() as client:
                items, _meta = await client.search_trending(
                    period=settings.auto_sync_period,
                    language=None,
                    category=None,
                    min_stars=settings.auto_sync_min_stars,
                    per_page=settings.auto_sync_per_page,
                )
            upsert_many_repositories([raw for raw in items if isinstance(raw, dict)], synced_at=now)
            log_sync(
                query=f"auto:{settings.auto_sync_period}:min={settings.auto_sync_min_stars}",
                repos_count=len(items),
                status="ok",
            )
            logger.info("Auto-sync completed: %d repositories updated.", len(items))
            return len(items)
        except Exception as exc:
            safe_err = " ".join(str(exc).splitlines())[:300]
            log_sync(
                query=f"auto:{settings.auto_sync_period}:min={settings.auto_sync_min_stars}",
                repos_count=0,
                status="error",
                error_message=safe_err,
            )
            logger.warning("Auto-sync failed: %s", safe_err)
            return 0
    finally:
        release_lease(AUTO_SYNC_LEASE, owner)


async def auto_sync_loop(stop_event: asyncio.Event) -> None:
    interval_seconds = max(300, int(settings.auto_sync_interval_minutes) * 60)
    while not stop_event.is_set():
        try:
            await run_auto_sync_once()
        except Exception:
            # e.g. "database is locked": skip this round, never stop the schedule.
            logger.exception("Auto-sync round failed; retrying at the next interval.")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval_seconds)
        except asyncio.TimeoutError:
            continue

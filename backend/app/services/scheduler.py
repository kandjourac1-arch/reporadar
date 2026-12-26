import asyncio
import logging

from app.config import settings
from app.services.github_client import GitHubClient
from app.services.repo_store import log_sync, upsert_repository, utc_now_iso

logger = logging.getLogger(__name__)


async def run_auto_sync_once() -> int:
    """Fetch trending repositories and record fresh Viral Score snapshots."""
    now = utc_now_iso()
    try:
        async with GitHubClient() as client:
            items, _meta = await client.search_trending(
                period=settings.auto_sync_period,
                language=None,
                category=None,
                min_stars=settings.auto_sync_min_stars,
                per_page=settings.auto_sync_per_page,
            )
        for raw in items:
            upsert_repository(raw, synced_at=now)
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


async def auto_sync_loop(stop_event: asyncio.Event) -> None:
    interval_seconds = max(300, int(settings.auto_sync_interval_minutes) * 60)
    while not stop_event.is_set():
        await run_auto_sync_once()
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval_seconds)
        except asyncio.TimeoutError:
            continue

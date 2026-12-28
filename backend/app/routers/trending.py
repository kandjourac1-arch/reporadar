import math
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from app.config import settings
from app.schemas import SnapshotPoint, SyncRequest, SyncResponse, TrendingResponse, UserProfile
from app.services.auth import get_current_user
from app.services.billing import require_limit
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.repo_store import (
    get_available_languages,
    get_last_sync_time,
    get_recent_cached_sync,
    get_repository_by_id,
    get_snapshots_for_repo,
    log_sync,
    query_repositories,
    upsert_many_repositories,
    utc_now_iso,
)
from app.services.security import external_api_limiter, get_client_ip, sync_force_limiter
from app.services.trend_detector import get_trend_categories

router = APIRouter(prefix="/api/trending", tags=["Trending"])


@router.get("", response_model=TrendingResponse)
def list_trending(
    search: str | None = Query(default=None, max_length=120),
    language: str | None = Query(default=None, max_length=60),
    category: str | None = Query(default=None, max_length=80),
    period: str | None = Query(default=None, pattern="^(day|week|month)$"),
    min_stars: int = Query(default=0, ge=0, le=10_000_000),
    min_forks: int = Query(default=0, ge=0, le=10_000_000),
    sort_by: str = Query(default="stars", pattern="^(stars|forks|viral|updated|relevance)$"),
    page: int = Query(default=1, ge=1, le=10_000),
    page_size: int = Query(default=20, ge=1, le=50),
    _: UserProfile = Depends(get_current_user),
) -> TrendingResponse:
    items, total = query_repositories(
        search=search,
        language=language,
        category=category,
        period=period,
        min_stars=min_stars,
        min_forks=min_forks,
        sort_by=sort_by,
        page=page,
        page_size=page_size,
    )
    total_pages = max(1, math.ceil(total / page_size)) if total else 1
    return TrendingResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
        last_synced_at=get_last_sync_time(),
        offline_mode=False,
        available_languages=get_available_languages(),
        available_categories=get_trend_categories(),
    )


@router.get("/languages", response_model=list[str])
def list_languages(_: UserProfile = Depends(get_current_user)) -> list[str]:
    return get_available_languages()


@router.post("/sync", response_model=SyncResponse)
async def sync_trending(
    req: SyncRequest,
    request: Request,
    user: UserProfile = Depends(get_current_user),
) -> SyncResponse:
    require_limit("max_sync_per_page", 0, attempted_add=req.per_page)
    ip = get_client_ip(request)
    external_api_limiter.check(
        f"sync:{ip}",
        "Too many sync requests. Please wait before retrying.",
    )
    if req.force:
        sync_force_limiter.check(
            f"sync-force:{ip}",
            "Too many forced GitHub sync requests. Please wait before retrying.",
        )
    lang_clean = req.language.strip() if req.language and req.language.strip() else None
    cat_clean = req.category.strip() if req.category and req.category.strip() else None
    query_desc = (
        f"period={req.period} lang={lang_clean or 'all'} "
        f"cat={cat_clean or 'all'} min_stars={req.min_stars} per_page={req.per_page}"
    )

    if not req.force:
        cached = get_recent_cached_sync(query_desc, settings.cache_ttl_seconds)
        if cached:
            return SyncResponse(
                synced_count=int(cached["repos_count"]),
                last_synced_at=cached["synced_at"],
                from_cache=True,
                message=(
                    f"Already up to date: these {cached['repos_count']} repositories were synced "
                    f"less than {max(1, settings.cache_ttl_seconds // 60)} min ago."
                ),
            )

    try:
        async with GitHubClient() as gh:
            items, meta = await gh.search_trending(
                period=req.period,
                language=lang_clean,
                category=cat_clean,
                min_stars=req.min_stars,
                per_page=req.per_page,
            )
    except GitHubAPIError as exc:
        log_sync(query_desc, 0, "error", str(exc))
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    now = utc_now_iso()
    upsert_many_repositories([raw for raw in items if isinstance(raw, dict)], synced_at=now)

    log_sync(query_desc, len(items), "ok")
    remaining = meta.get("rate_limit_remaining")
    suffix = f" (GitHub rate limit remaining: {remaining})" if remaining is not None else ""
    return SyncResponse(
        synced_count=len(items),
        last_synced_at=now,
        rate_limit_remaining=remaining,
        rate_limit_reset=meta.get("rate_limit_reset"),
        from_cache=False,
        message=f"Synced {len(items)} repositories from GitHub.{suffix}",
    )


@router.get("/{repo_id}/snapshots", response_model=list[SnapshotPoint])
def get_repo_snapshots(
    repo_id: int,
    _: UserProfile = Depends(get_current_user),
) -> list[SnapshotPoint]:
    repo = get_repository_by_id(repo_id)
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found")
    snaps = get_snapshots_for_repo(repo_id)
    return [SnapshotPoint(**s) for s in reversed(snaps)]

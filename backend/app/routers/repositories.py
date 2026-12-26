import math

from fastapi import APIRouter, Depends, HTTPException, Query

from app.schemas import RepositorySearchResponse, UserProfile
from app.services.auth import get_current_user
from app.services.discovery import DiscoveryError, DiscoveryProvider, DiscoveryResponse, discover
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.repo_store import (
    get_repositories_by_ids,
    query_repositories,
    upsert_repository,
)

router = APIRouter(prefix="/api/repositories", tags=["Repositories"])


@router.get("/discover", response_model=DiscoveryResponse)
async def discover_repositories(
    provider: DiscoveryProvider,
    q: str = Query(..., min_length=2, max_length=120),
    page: int = Query(default=1, ge=1, le=100),
    page_size: int = Query(default=12, ge=1, le=50),
    workspace: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_-]{1,100}$"),
    _: UserProfile = Depends(get_current_user),
) -> DiscoveryResponse:
    query = " ".join(q.split())
    if len(query) < 2:
        raise HTTPException(status_code=422, detail="Enter at least two characters.")
    if provider == "bitbucket" and not workspace:
        raise HTTPException(status_code=422, detail="Enter a Bitbucket workspace.")
    try:
        return await discover(provider, query, page, page_size, workspace if provider == "bitbucket" else None)
    except DiscoveryError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/search", response_model=RepositorySearchResponse)
async def search_repositories(
    q: str = Query(..., min_length=2, max_length=120),
    source: str = Query(default="all", pattern="^(all|tracked)$"),
    language: str | None = Query(default=None, max_length=60),
    min_stars: int = Query(default=0, ge=0, le=10_000_000),
    min_forks: int = Query(default=0, ge=0, le=10_000_000),
    page: int = Query(default=1, ge=1, le=100),
    page_size: int = Query(default=10, ge=1, le=25),
    _: UserProfile = Depends(get_current_user),
) -> RepositorySearchResponse:
    """Find tracked repositories or search GitHub and cache the result locally."""
    clean_query = " ".join(q.strip().split())
    if not clean_query:
        raise HTTPException(status_code=422, detail="Search query cannot be empty.")

    if source == "tracked":
        items, total = query_repositories(
            search=clean_query,
            language=language,
            min_stars=min_stars,
            min_forks=min_forks,
            sort_by="stars",
            page=page,
            page_size=page_size,
        )
        return RepositorySearchResponse(
            items=items,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=max(1, math.ceil(total / page_size)) if total else 1,
            source=source,
        )

    try:
        async with GitHubClient() as github:
            raw_items, total, meta = await github.search_repositories(
                clean_query,
                page=page,
                per_page=page_size,
                language=language,
                min_stars=min_stars,
                min_forks=min_forks,
            )
        for raw in raw_items:
            if isinstance(raw, dict) and raw.get("id") and raw.get("full_name"):
                upsert_repository(raw)
        ids = [int(raw["id"]) for raw in raw_items if isinstance(raw, dict) and raw.get("id")]
        by_id = get_repositories_by_ids(ids)
        items = [by_id[repo_id] for repo_id in ids if repo_id in by_id]
        return RepositorySearchResponse(
            items=items,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=max(1, math.ceil(total / page_size)) if total else 1,
            source=source,
            rate_limit_remaining=meta.get("rate_limit_remaining"),
        )
    except GitHubAPIError as exc:
        # The local index remains useful when GitHub is unavailable or rate-limited.
        local_items, local_total = query_repositories(
            search=clean_query,
            language=language,
            min_stars=min_stars,
            min_forks=min_forks,
            sort_by="stars",
            page=page,
            page_size=page_size,
        )
        if local_items:
            return RepositorySearchResponse(
                items=local_items,
                total=local_total,
                page=page,
                page_size=page_size,
                total_pages=max(1, math.ceil(local_total / page_size)) if local_total else 1,
                source=source,
                offline_mode=True,
                rate_limit_remaining=exc.rate_limit_remaining,
                message="GitHub search is unavailable; showing tracked repositories instead.",
            )
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

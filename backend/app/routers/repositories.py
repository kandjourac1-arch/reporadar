import math

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.schemas import RepositorySearchResponse, UserProfile
from app.services.auth import get_current_user
from app.services.discovery import (
    PROVIDER_LABELS,
    DetectionResponse,
    DiscoveryError,
    DiscoveryNotFound,
    DiscoveryProvider,
    DiscoveryResponse,
    ResolvedRepository,
    UnifiedSearchResponse,
    detect_repository_reference,
    discover,
    github_search_cache_key,
    read_github_search_cache,
    resolve_repository,
    search_all,
    write_github_search_cache,
)
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.repo_store import (
    get_repositories_by_ids,
    query_repositories,
    upsert_many_repositories,
)
from app.services.security import get_client_ip, search_limiter

router = APIRouter(prefix="/api/repositories", tags=["Repositories"])


@router.get("/discover", response_model=DiscoveryResponse)
async def discover_repositories(
    request: Request,
    provider: DiscoveryProvider,
    q: str = Query(..., min_length=2, max_length=120),
    page: int = Query(default=1, ge=1, le=100),
    page_size: int = Query(default=12, ge=1, le=50),
    workspace: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_-]{1,100}$"),
    language: str | None = Query(default=None, max_length=60),
    min_stars: int = Query(default=0, ge=0, le=10_000_000),
    _: UserProfile = Depends(get_current_user),
) -> DiscoveryResponse:
    search_limiter.check(
        f"discover:{get_client_ip(request)}",
        "Too many discovery searches. Please wait before retrying.",
    )
    query = " ".join(q.split())
    if len(query) < 2:
        raise HTTPException(status_code=422, detail="Enter at least two characters.")
    if provider == "bitbucket" and not workspace:
        raise HTTPException(status_code=422, detail="Enter a Bitbucket workspace.")
    try:
        return await discover(
            provider,
            query,
            page,
            page_size,
            workspace if provider == "bitbucket" else None,
            language=language,
            min_stars=min_stars,
        )
    except DiscoveryError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/detect", response_model=DetectionResponse)
def detect_repository(
    q: str = Query(..., min_length=2, max_length=500),
    _: UserProfile = Depends(get_current_user),
) -> DetectionResponse:
    """Detect a repository URL/identifier from GitHub or another platform."""
    reference = detect_repository_reference(q)
    return DetectionResponse(detected=reference is not None, reference=reference)


@router.get("/resolve", response_model=ResolvedRepository)
async def resolve_detected_repository(
    request: Request,
    q: str = Query(..., min_length=2, max_length=500),
    _: UserProfile = Depends(get_current_user),
) -> ResolvedRepository:
    """Resolve a repository URL/identifier into live metadata from its platform."""
    search_limiter.check(
        f"resolve:{get_client_ip(request)}",
        "Too many repository lookups. Please wait before retrying.",
    )
    reference = detect_repository_reference(q)
    if reference is None:
        raise HTTPException(
            status_code=422,
            detail=(
                "No repository link detected. Paste a GitHub, GitLab, Bitbucket, "
                "Codeberg or Gitea URL, or use provider:owner/repo."
            ),
        )
    try:
        return await resolve_repository(reference)
    except DiscoveryNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except DiscoveryError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/search-all", response_model=UnifiedSearchResponse)
async def search_all_repositories(
    request: Request,
    q: str = Query(..., min_length=2, max_length=300),
    page: int = Query(default=1, ge=1, le=100),
    page_size: int = Query(default=12, ge=1, le=50),
    workspace: str | None = Query(default=None, pattern=r"^[A-Za-z0-9_-]{1,100}$"),
    language: str | None = Query(default=None, max_length=60),
    min_stars: int = Query(default=0, ge=0, le=10_000_000),
    _: UserProfile = Depends(get_current_user),
) -> UnifiedSearchResponse:
    """Search every supported platform at once, or resolve a pasted repository link."""
    search_limiter.check(
        f"search-all:{get_client_ip(request)}",
        "Too many cross-platform searches. Please wait before retrying.",
    )
    query = " ".join(q.split())
    if len(query) < 2:
        raise HTTPException(status_code=422, detail="Enter at least two characters to search.")
    try:
        return await search_all(
            query,
            page=page,
            page_size=page_size,
            workspace=workspace,
            language=language,
            min_stars=min_stars,
        )
    except DiscoveryNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except DiscoveryError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/search", response_model=RepositorySearchResponse)
async def search_repositories(
    request: Request,
    q: str = Query(..., min_length=2, max_length=500),
    source: str = Query(default="all", pattern="^(all|tracked)$"),
    language: str | None = Query(default=None, max_length=60),
    min_stars: int = Query(default=0, ge=0, le=10_000_000),
    min_forks: int = Query(default=0, ge=0, le=10_000_000),
    sort: str = Query(default="auto", pattern="^(auto|best|stars|forks|updated)$"),
    page: int = Query(default=1, ge=1, le=100),
    page_size: int = Query(default=10, ge=1, le=25),
    _: UserProfile = Depends(get_current_user),
) -> RepositorySearchResponse:
    """Find tracked repositories or search GitHub and cache the result locally."""
    search_limiter.check(
        f"search:{get_client_ip(request)}",
        "Too many repository searches. Please wait before retrying.",
    )
    clean_query = " ".join(q.strip().split())
    if not clean_query:
        raise HTTPException(status_code=422, detail="Search query cannot be empty.")

    # Detect pasted links: GitHub URLs become exact owner/name lookups, while
    # links from other platforms are redirected to the cross-platform search.
    reference = detect_repository_reference(clean_query)
    if reference is not None:
        if reference.provider != "github":
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Detected a {PROVIDER_LABELS[reference.provider]} repository "
                    f"({reference.full_name}). Use the All platforms search to open "
                    "repositories outside GitHub."
                ),
            )
        clean_query = reference.full_name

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

    cache_sort = "auto" if sort in ("auto", "best") else sort
    cache_key = github_search_cache_key(
        clean_query, page, page_size, language, min_stars, min_forks, cache_sort
    )
    cached_payload, cache_fresh = read_github_search_cache(cache_key)

    def _remote_response(
        raw_items: list,
        total: int,
        rate_limit_remaining: int | None,
        *,
        offline_mode: bool = False,
        message: str | None = None,
        observed_at: str | None = None,
    ) -> RepositorySearchResponse:
        valid_raw = [raw for raw in raw_items if isinstance(raw, dict)]
        # Cached pages keep the date they were fetched: they are not a new observation.
        upsert_many_repositories(valid_raw, synced_at=observed_at)
        ids = [int(raw["id"]) for raw in valid_raw if raw.get("id")]
        by_id = get_repositories_by_ids(ids)
        items = [by_id[repo_id] for repo_id in ids if repo_id in by_id]
        return RepositorySearchResponse(
            items=items,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=max(1, math.ceil(total / page_size)) if total else 1,
            source=source,
            offline_mode=offline_mode,
            rate_limit_remaining=rate_limit_remaining,
            message=message,
        )

    # Serve fresh cached search pages without consuming GitHub's search quota
    # (unauthenticated search is limited to 10 requests/minute).
    if cached_payload is not None and cache_fresh:
        return _remote_response(
            list(cached_payload.get("items", [])),
            int(cached_payload.get("total") or 0),
            cached_payload.get("rate_limit_remaining"),
            observed_at=cached_payload.get("cached_at"),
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
                sort=cache_sort,
            )
        write_github_search_cache(
            cache_key, raw_items, total, meta.get("rate_limit_remaining")
        )
        return _remote_response(raw_items, total, meta.get("rate_limit_remaining"))
    except GitHubAPIError as exc:
        # Fall back to the last cached page for this exact query first.
        if cached_payload is not None and cached_payload.get("items"):
            return _remote_response(
                list(cached_payload.get("items", [])),
                int(cached_payload.get("total") or 0),
                cached_payload.get("rate_limit_remaining"),
                offline_mode=True,
                observed_at=cached_payload.get("cached_at"),
                message=(
                    "GitHub is unavailable or rate-limited right now; "
                    "showing cached results for this search."
                ),
            )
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

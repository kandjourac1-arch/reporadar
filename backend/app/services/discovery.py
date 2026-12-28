"""Search and detect public repositories across GitHub and other hosting platforms."""

import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import quote, unquote, urlsplit

import httpx
from pydantic import BaseModel, Field

from app.config import settings
from app.db import get_db
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.search_query import parse_search_query, relevance_score
from app.services.security import same_origin_redirect, sanitize_http_url, validate_service_url

PlatformProvider = Literal["github", "gitlab", "bitbucket", "codeberg", "gitea"]
DiscoveryProvider = Literal["gitlab", "bitbucket", "codeberg", "gitea"]

PROVIDER_LABELS: dict[str, str] = {
    "github": "GitHub",
    "gitlab": "GitLab",
    "bitbucket": "Bitbucket",
    "codeberg": "Codeberg",
    "gitea": "Gitea",
}

PROVIDER_WEB_BASES: dict[str, str] = {
    "github": "https://github.com",
    "gitlab": "https://gitlab.com",
    "bitbucket": "https://bitbucket.org",
    "codeberg": "https://codeberg.org",
    "gitea": "https://gitea.com",
}

_KNOWN_HOSTS: dict[str, PlatformProvider] = {
    "github.com": "github",
    "gitlab.com": "gitlab",
    "bitbucket.org": "bitbucket",
    "codeberg.org": "codeberg",
    "gitea.com": "gitea",
}

_SHORTHAND_ALIASES: dict[str, PlatformProvider] = {
    "github": "github",
    "gh": "github",
    "gitlab": "gitlab",
    "gl": "gitlab",
    "bitbucket": "bitbucket",
    "bb": "bitbucket",
    "codeberg": "codeberg",
    "cb": "codeberg",
    "gitea": "gitea",
}

_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_.~+-]+$")
_GITLAB_ROUTE_SEGMENTS = frozenset(
    {
        "-",
        "issues",
        "merge_requests",
        "tree",
        "blob",
        "commits",
        "commit",
        "releases",
        "wikis",
        "wiki",
        "pipelines",
        "jobs",
        "charts",
        "graphs",
        "network",
        "forks",
        "stars",
        "branches",
        "tags",
        "edit",
        "raw",
        "compare",
        "milestones",
        "labels",
        "boards",
        "snippets",
        "settings",
        "activity",
        "members",
        "hooks",
        "packages",
        "environments",
        "clusters",
        "security",
        "archive",
    }
)

_CACHE_TTL_SECONDS = 300
# Older pages are no longer a useful offline fallback; without a limit every distinct search
# would stay in the database forever.
_CACHE_RETENTION_DAYS = 30


def _store_cache(cache_key: str, payload: str, cached_at: str) -> None:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=_CACHE_RETENTION_DAYS)).isoformat()
    with get_db() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO discovery_cache (cache_key, payload, cached_at) VALUES (?, ?, ?)",
            (cache_key, payload, cached_at),
        )
        conn.execute("DELETE FROM discovery_cache WHERE cached_at < ?", (cutoff,))


class DiscoveredRepository(BaseModel):
    provider: PlatformProvider
    external_id: str
    full_name: str
    description: str | None = None
    url: str
    language: str | None = None
    stars: int | None = None
    forks: int | None = None
    updated_at: str | None = None


class RepositoryReference(BaseModel):
    """A repository detected from a URL, SSH remote, shorthand or owner/name."""

    provider: PlatformProvider
    full_name: str
    url: str
    explicit: bool = False


class DetectionResponse(BaseModel):
    detected: bool
    reference: RepositoryReference | None = None


class ResolvedRepository(BaseModel):
    reference: RepositoryReference
    repository: DiscoveredRepository
    cached_at: str
    stale: bool = False


class DiscoveryResponse(BaseModel):
    items: list[DiscoveredRepository]
    has_next: bool
    cached_at: str
    stale: bool = False


class UnifiedSearchResponse(BaseModel):
    items: list[DiscoveredRepository]
    total: int
    page: int
    page_size: int
    has_next: bool
    cached_at: str
    stale: bool = False
    detected: RepositoryReference | None = None
    sources: dict[str, int] = Field(default_factory=dict)
    errors: dict[str, str] = Field(default_factory=dict)
    message: str | None = None


class DiscoveryError(Exception):
    pass


class DiscoveryNotFound(DiscoveryError):
    pass


def _build_reference(
    provider: PlatformProvider, segments: list[str], *, explicit: bool
) -> RepositoryReference | None:
    if not segments:
        return None

    if provider == "gitlab":
        if "-" in segments:
            dash_index = segments.index("-")
            if dash_index >= 2:
                segments = segments[:dash_index]
        else:
            for idx in range(2, len(segments)):
                if segments[idx].casefold() in _GITLAB_ROUTE_SEGMENTS:
                    segments = segments[:idx]
                    break
        if len(segments) > 10:
            return None
    else:
        if len(segments) < 2:
            return None
        segments = segments[:2]

    if len(segments) < 2:
        return None

    cleaned = list(segments)
    last = cleaned[-1]
    if last.lower().endswith(".git") and len(last) > 4:
        cleaned[-1] = last[:-4]

    for segment in cleaned:
        if (
            not segment
            or segment in (".", "..", "-")
            or len(segment) > 100
            or not _SEGMENT_RE.match(segment)
        ):
            return None

    full_name = "/".join(cleaned)
    if len(full_name) > 250:
        return None
    return RepositoryReference(
        provider=provider,
        full_name=full_name,
        url=f"{PROVIDER_WEB_BASES[provider]}/{full_name}",
        explicit=explicit,
    )


def detect_repository_reference(value: str | None) -> RepositoryReference | None:
    """Detect a repository reference from URLs, SSH remotes, shorthand or owner/name.

    Supported forms include:
    - https://gitlab.com/group/sub/project/-/issues
    - github.com/owner/repo, codeberg.org/owner/repo, bitbucket.org/workspace/repo
    - git@github.com:owner/repo.git
    - gitlab:group/project, gl:owner/repo, codeberg:owner/repo, gh:owner/repo
    - bare owner/repo (treated as a GitHub lookup)
    """
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > 600:
        return None
    text = text.strip("<>\"'` \t\r\n")
    markdown_link = re.fullmatch(r"\[[^\]]*\]\(([^)\s]+)\)", text)
    if markdown_link:
        text = markdown_link.group(1)
    text = text.rstrip(").,;!?]>")
    if not text:
        return None

    # SSH remote: git@host:owner/repo.git or ssh://git@host/owner/repo
    ssh_match = re.match(r"^(?:ssh://)?git@([A-Za-z0-9.-]+)(?::|/)(.+)$", text)
    if ssh_match:
        host = ssh_match.group(1).lower().removeprefix("www.")
        provider = _KNOWN_HOSTS.get(host)
        if not provider:
            return None
        raw_path = unquote(ssh_match.group(2)).split("?", 1)[0].split("#", 1)[0]
        segments = [seg for seg in raw_path.split("/") if seg and seg != "~"]
        return _build_reference(provider, segments, explicit=True)

    # Shorthand: gitlab:group/project, gh:owner/repo, etc.
    shorthand_match = re.match(r"^([A-Za-z]+):(?://)?(.+)$", text)
    if shorthand_match and shorthand_match.group(1).lower() in _SHORTHAND_ALIASES:
        provider = _SHORTHAND_ALIASES[shorthand_match.group(1).lower()]
        rest = shorthand_match.group(2).strip().split("?", 1)[0].split("#", 1)[0].strip("/")
        host_prefix = rest.lower().split("/", 1)[0].removeprefix("www.")
        if host_prefix in _KNOWN_HOSTS and "/" in rest:
            rest = rest.split("/", 1)[1]
        segments = [seg for seg in unquote(rest).split("/") if seg]
        return _build_reference(provider, segments, explicit=True)

    lowered = text.lower()
    candidate: str | None = None
    if "://" in text:
        if not (lowered.startswith("http://") or lowered.startswith("https://")):
            return None
        candidate = text
    elif text.startswith("//"):
        candidate = "https:" + text
    else:
        first_part = lowered.split("/", 1)[0]
        host_candidate = first_part.split(":", 1)[0].removeprefix("www.")
        if host_candidate in _KNOWN_HOSTS and "/" in text:
            candidate = "https://" + text

    if candidate is not None:
        try:
            parsed = urlsplit(candidate)
            port = parsed.port
        except ValueError:
            return None
        if parsed.scheme not in ("http", "https"):
            return None
        if parsed.username is not None or parsed.password is not None:
            return None
        host = (parsed.hostname or "").lower().removeprefix("www.")
        provider = _KNOWN_HOSTS.get(host)
        if not provider:
            return None
        if port not in (None, 80, 443):
            return None
        segments = [seg for seg in unquote(parsed.path).split("/") if seg]
        return _build_reference(provider, segments, explicit=True)

    # Bare owner/name is treated as a GitHub repository lookup.
    if any(ch.isspace() for ch in text) or "/" not in text:
        return None
    plain = unquote(text.split("?", 1)[0].split("#", 1)[0])
    segments = [seg for seg in plain.split("/") if seg]
    if len(segments) != 2:
        return None
    return _build_reference("github", segments, explicit=False)


def normalize_repository(provider: PlatformProvider, raw: dict) -> DiscoveredRepository | None:
    if provider == "github":
        external_id, name, url = raw.get("id"), raw.get("full_name"), raw.get("html_url")
        language = raw.get("language")
        stars = raw.get("stargazers_count")
        forks = raw.get("forks_count")
        updated = raw.get("pushed_at") or raw.get("updated_at")
    elif provider == "gitlab":
        external_id, name, url = raw.get("id"), raw.get("path_with_namespace"), raw.get("web_url")
        language = None
        stars, forks, updated = raw.get("star_count"), raw.get("forks_count"), raw.get("last_activity_at")
    elif provider in ("codeberg", "gitea"):
        external_id, name, url = raw.get("id"), raw.get("full_name"), raw.get("html_url")
        language = raw.get("language")
        stars, forks, updated = raw.get("stars_count"), raw.get("forks_count"), raw.get("updated_at")
    else:
        external_id, name = raw.get("uuid"), raw.get("full_name")
        url = ((raw.get("links") or {}).get("html") or {}).get("href")
        language = raw.get("language")
        stars, forks, updated = None, None, raw.get("updated_on")
    safe_url = sanitize_http_url(url)
    if external_id is None or not name or not safe_url:
        return None
    return DiscoveredRepository(
        provider=provider, external_id=str(external_id), full_name=name,
        description=raw.get("description"), url=safe_url, language=language or None,
        stars=stars, forks=forks, updated_at=updated,
    )


async def fetch_discovery(
    client: httpx.AsyncClient, provider: DiscoveryProvider, query: str, page: int, size: int,
    workspace: str | None = None, language: str | None = None,
) -> tuple[list[DiscoveredRepository], bool]:
    headers = {
        "Accept": "application/json",
        "User-Agent": f"REPORADAR/{settings.app_version}",
    }
    if provider == "gitlab":
        url = "https://gitlab.com/api/v4/projects"
        params = {"search": query, "visibility": "public", "order_by": "star_count",
                  "sort": "desc", "page": page, "per_page": size}
        if language:
            # GitLab results carry no language: only the server can filter on it.
            params["with_programming_language"] = language
    elif provider in ("codeberg", "gitea"):
        host = "codeberg.org" if provider == "codeberg" else "gitea.com"
        url = f"https://{host}/api/v1/repos/search"
        params = {"q": query, "sort": "stars", "order": "desc",
                  "page": page, "limit": size}
        if provider == "codeberg":
            params.update({"includeDesc": "true", "is_private": "false"})
    else:
        if not workspace or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", workspace):
            raise DiscoveryError("A valid Bitbucket workspace is required.")
        url = f"https://api.bitbucket.org/2.0/repositories/{workspace}"
        term = json.dumps(query, ensure_ascii=False)
        params = {"q": f"name ~ {term} OR description ~ {term}", "pagelen": size, "page": page}
    try:
        response = await client.get(url, params=params, headers=headers)
        if response.status_code == 429:
            raise DiscoveryError(f"{provider} rate limit reached. Please try again later.")
        if response.status_code in (401, 403):
            raise DiscoveryError(
                f"{provider} refused the search request (authentication required or rate limited)."
            )
        response.raise_for_status()
        body = response.json()
    except DiscoveryError:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise DiscoveryError(f"{provider} search is currently unavailable.") from exc

    if provider == "gitlab":
        rows = body
        next_page = response.headers.get("x-next-page")
        has_next = bool(next_page) if next_page is not None else len(rows) == size if isinstance(rows, list) else False
    elif provider in ("codeberg", "gitea"):
        rows = body.get("data", []) if isinstance(body, dict) else []
        total = response.headers.get("x-total-count", "")
        has_next = page * size < int(total) if total.isdigit() else len(rows) == size
    else:
        rows = body.get("values", []) if isinstance(body, dict) else []
        has_next = bool(body.get("next")) if isinstance(body, dict) else False
    if not isinstance(rows, list):
        raise DiscoveryError(f"Unexpected response from {provider}.")
    items = [item for raw in rows if isinstance(raw, dict)
             if (item := normalize_repository(provider, raw)) is not None]
    if provider == "gitlab" and language:
        for item in items:
            item.language = language
    return items, has_next


async def discover(
    provider: DiscoveryProvider,
    query: str,
    page: int,
    size: int,
    workspace: str | None = None,
    language: str | None = None,
    min_stars: int = 0,
) -> DiscoveryResponse:
    clean_language = (language or "").strip() or None
    effective_min_stars = max(0, int(min_stars or 0))
    key = json.dumps(
        [
            provider,
            query.casefold(),
            page,
            size,
            workspace,
            clean_language.casefold() if clean_language else None,
            effective_min_stars,
        ],
        ensure_ascii=False,
    )
    with get_db() as conn:
        row = conn.execute("SELECT payload, cached_at FROM discovery_cache WHERE cache_key = ?", (key,)).fetchone()
    cached = DiscoveryResponse.model_validate_json(row["payload"]) if row else None
    if cached:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(cached.cached_at)).total_seconds()
        if 0 <= age < _CACHE_TTL_SECONDS:
            return cached
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
            server_filters = (
                {"language": clean_language} if provider == "gitlab" and clean_language else {}
            )
            items, has_next = await fetch_discovery(
                client, provider, query, page, size, workspace, **server_filters
            )
            if clean_language:
                items = [
                    item for item in items
                    if (item.language or "").casefold() == clean_language.casefold()
                ]
            if effective_min_stars > 0:
                items = [item for item in items if (item.stars or 0) >= effective_min_stars]
    except DiscoveryError:
        if cached:
            cached.stale = True
            return cached
        raise
    now = datetime.now(timezone.utc).isoformat()
    result = DiscoveryResponse(items=items, has_next=has_next, cached_at=now)
    _store_cache(key, result.model_dump_json(), now)
    return result


async def fetch_repository(
    client: httpx.AsyncClient, reference: RepositoryReference
) -> DiscoveredRepository:
    """Fetch metadata for one detected repository from its hosting platform."""
    provider = reference.provider
    full_name = reference.full_name
    label = PROVIDER_LABELS[provider]
    headers = {
        "Accept": "application/json",
        "User-Agent": f"REPORADAR/{settings.app_version}",
    }
    encoded_path = "/".join(quote(seg, safe="") for seg in full_name.split("/"))
    if provider == "github":
        base = validate_service_url(settings.github_api_base, require_https_unless_local=True)
        if not base:
            raise DiscoveryError("Invalid GITHUB_API_BASE URL configuration.")
        url = f"{base}/repos/{encoded_path}"
        headers["Accept"] = "application/vnd.github+json"
        headers["X-GitHub-Api-Version"] = "2022-11-28"
        if settings.github_token:
            headers["Authorization"] = f"Bearer {settings.github_token}"
    elif provider == "gitlab":
        url = f"https://gitlab.com/api/v4/projects/{quote(full_name, safe='')}"
    elif provider == "codeberg":
        url = f"https://codeberg.org/api/v1/repos/{encoded_path}"
    elif provider == "gitea":
        url = f"https://gitea.com/api/v1/repos/{encoded_path}"
    else:
        url = f"https://api.bitbucket.org/2.0/repositories/{encoded_path}"

    try:
        response = await client.get(url, headers=headers)
        for _ in range(3):  # renamed or transferred repositories answer with a redirect
            target = same_origin_redirect(
                str(response.url), response.status_code, response.headers.get("location")
            )
            if not target:
                break
            response = await client.get(target, headers=headers)
        if response.status_code == 404:
            raise DiscoveryNotFound(f"Repository {full_name} was not found on {label}.")
        if response.status_code == 429:
            raise DiscoveryError(f"{label} rate limit reached. Please try again later.")
        if response.status_code in (401, 403):
            raise DiscoveryError(f"{label} refused the request (authentication required or rate limited).")
        response.raise_for_status()
        raw = response.json()
    except DiscoveryError:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise DiscoveryError(f"{label} lookup is currently unavailable.") from exc

    if not isinstance(raw, dict):
        raise DiscoveryError(f"Unexpected response from {label}.")
    item = normalize_repository(provider, raw)
    if item is None:
        raise DiscoveryError(f"Unexpected repository payload from {label}.")
    return item


async def resolve_repository(
    reference: RepositoryReference, *, client: httpx.AsyncClient | None = None
) -> ResolvedRepository:
    key = json.dumps(["resolve", reference.provider, reference.full_name.casefold()])
    with get_db() as conn:
        row = conn.execute(
            "SELECT payload, cached_at FROM discovery_cache WHERE cache_key = ?", (key,)
        ).fetchone()
    cached = ResolvedRepository.model_validate_json(row["payload"]) if row else None
    if cached:
        cached = cached.model_copy(update={"reference": reference})
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(cached.cached_at)).total_seconds()
        if 0 <= age < _CACHE_TTL_SECONDS:
            return cached
    try:
        if client is not None:
            item = await fetch_repository(client, reference)
        else:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as tmp:
                item = await fetch_repository(tmp, reference)
    except DiscoveryError:
        if cached:
            return cached.model_copy(update={"stale": True})
        raise
    now = datetime.now(timezone.utc).isoformat()
    result = ResolvedRepository(reference=reference, repository=item, cached_at=now)
    _store_cache(key, result.model_dump_json(), now)
    return result


_GITHUB_SEARCH_CACHE_TTL_SECONDS = 600


def github_search_cache_key(
    query: str,
    page: int,
    page_size: int,
    language: str | None = None,
    min_stars: int = 0,
    min_forks: int = 0,
    sort: str = "auto",
) -> str:
    return json.dumps(
        [
            "github-search",
            query.casefold(),
            int(page),
            int(page_size),
            (language or "").strip().casefold() or None,
            max(0, int(min_stars or 0)),
            max(0, int(min_forks or 0)),
            (sort or "auto").lower(),
        ],
        ensure_ascii=False,
    )


def read_github_search_cache(cache_key: str) -> tuple[dict | None, bool]:
    """Return `(payload, is_fresh)` for cached GitHub search results."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT payload, cached_at FROM discovery_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
    if not row:
        return None, False
    try:
        payload = json.loads(row["payload"])
    except (TypeError, ValueError):
        return None, False
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        return None, False
    cached_at = row["cached_at"]
    try:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(cached_at)).total_seconds()
    except (TypeError, ValueError):
        age = -1
    payload["cached_at"] = cached_at
    return payload, 0 <= age < _GITHUB_SEARCH_CACHE_TTL_SECONDS


def write_github_search_cache(
    cache_key: str,
    raw_items: list[dict],
    total: int,
    rate_limit_remaining: int | None = None,
) -> str:
    now = datetime.now(timezone.utc).isoformat()
    payload = {
        "items": [item for item in raw_items if isinstance(item, dict)],
        "total": max(0, int(total or 0)),
        "rate_limit_remaining": rate_limit_remaining,
    }
    _store_cache(cache_key, json.dumps(payload, ensure_ascii=False), now)
    return now


async def _search_github_unified(
    query: str,
    page: int,
    size: int,
    language: str | None = None,
    min_stars: int = 0,
) -> tuple[list[DiscoveredRepository], int, bool, bool]:
    """Search GitHub through the shared cache, tolerating rate limits with stale data."""
    cache_key = github_search_cache_key(query, page, size, language, min_stars, 0, "auto")
    cached, fresh = read_github_search_cache(cache_key)
    stale = False
    raw_items: list[dict] = []
    total = 0

    if cached is not None and fresh:
        raw_items = [item for item in cached.get("items", []) if isinstance(item, dict)]
        total = int(cached.get("total") or len(raw_items))
    else:
        try:
            async with GitHubClient() as github:
                raw_items, total, meta = await github.search_repositories(
                    query,
                    page=page,
                    per_page=size,
                    language=language,
                    min_stars=min_stars,
                )
            write_github_search_cache(cache_key, raw_items, total, meta.get("rate_limit_remaining"))
        except GitHubAPIError:
            if cached is not None and cached.get("items"):
                raw_items = [item for item in cached.get("items", []) if isinstance(item, dict)]
                total = int(cached.get("total") or len(raw_items))
                stale = True
            else:
                raise

    items: list[DiscoveredRepository] = []
    for raw in raw_items:
        if isinstance(raw, dict):
            item = normalize_repository("github", raw)
            if item is not None:
                items.append(item)
    has_next = page * size < total if total else len(raw_items) == size
    return items, int(total or 0), has_next, stale


async def search_all(
    query: str,
    page: int = 1,
    page_size: int = 12,
    workspace: str | None = None,
    language: str | None = None,
    min_stars: int = 0,
) -> UnifiedSearchResponse:
    """Search across GitHub and other platforms, or resolve a detected repo link."""
    clean_query = " ".join((query or "").split())[:300]
    if len(clean_query) < 2:
        raise DiscoveryError("Enter at least two characters to search.")
    page = max(1, int(page))
    page_size = max(1, min(int(page_size), 50))
    effective_min_stars = max(0, int(min_stars or 0))
    clean_language = (language or "").strip() or None

    reference = detect_repository_reference(clean_query)
    if reference is not None:
        try:
            resolved = await resolve_repository(reference)
            return UnifiedSearchResponse(
                items=[resolved.repository],
                total=1,
                page=1,
                page_size=page_size,
                has_next=False,
                cached_at=resolved.cached_at,
                stale=resolved.stale,
                detected=reference,
                sources={reference.provider: 1},
                message=(
                    f"Detected a {PROVIDER_LABELS[reference.provider]} repository "
                    f"from “{reference.full_name}”."
                ),
            )
        except DiscoveryError:
            # A bare owner/name that does not exist on GitHub may still be a keyword query.
            if reference.explicit:
                raise

    # Only GitHub understands `language:`/`stars:` qualifiers. Other platforms get the plain
    # words plus the equivalent filters, instead of searching for the qualifier text itself.
    parsed = parse_search_query(clean_query)
    plain_query = parsed.text if len(parsed.text) >= 2 else clean_query
    external_language = clean_language or parsed.language
    external_min_stars = max(effective_min_stars, parsed.min_stars or 0)

    external_providers: list[DiscoveryProvider] = ["gitlab", "codeberg", "gitea"]
    has_workspace = bool(workspace and re.fullmatch(r"[A-Za-z0-9_-]{1,100}", workspace))
    if has_workspace:
        external_providers.append("bitbucket")

    provider_count = len(external_providers) + 1
    per_provider = max(3, min(25, (page_size + provider_count - 1) // provider_count + 2))

    scheduled: list[tuple[str, asyncio.Future | object]] = []
    for ext_provider in external_providers:
        scheduled.append(
            (
                ext_provider,
                discover(
                    ext_provider,
                    plain_query,
                    page,
                    per_provider,
                    workspace if ext_provider == "bitbucket" else None,
                    language=external_language,
                    min_stars=external_min_stars,
                ),
            )
        )
    scheduled.append(
        (
            "github",
            _search_github_unified(
                clean_query,
                page,
                per_provider,
                language=clean_language,
                min_stars=effective_min_stars,
            ),
        )
    )

    outcomes = await asyncio.gather(*(coro for _, coro in scheduled), return_exceptions=True)

    items: list[DiscoveredRepository] = []
    errors: dict[str, str] = {}
    sources: dict[str, int] = {}
    has_next = False
    stale = False
    github_total = 0
    external_count = 0
    successful = 0

    for (provider, _), outcome in zip(scheduled, outcomes):
        if isinstance(outcome, BaseException):
            if isinstance(outcome, (DiscoveryError, GitHubAPIError)):
                errors[provider] = str(outcome)
            else:
                errors[provider] = f"{PROVIDER_LABELS[provider]} search is currently unavailable."
            continue
        successful += 1
        if provider == "github":
            gh_items, total, gh_has_next, gh_stale = outcome  # type: ignore[misc]
            items.extend(gh_items)
            sources[provider] = len(gh_items)
            github_total = max(0, int(total or 0))
            has_next = has_next or bool(gh_has_next)
            stale = stale or bool(gh_stale)
        else:
            response: DiscoveryResponse = outcome  # type: ignore[assignment]
            items.extend(response.items)
            sources[provider] = len(response.items)
            external_count += len(response.items)
            has_next = has_next or response.has_next
            stale = stale or response.stale

    if successful == 0:
        # Every network provider failed (offline or rate-limited). Fall back to the
        # local index so previously discovered repositories stay searchable.
        from app.services.repo_store import query_repositories

        local_repos, local_total = query_repositories(
            search=clean_query,
            language=clean_language,
            min_stars=effective_min_stars,
            page=page,
            page_size=page_size,
        )
        if local_repos:
            local_items = [
                DiscoveredRepository(
                    provider="github",
                    external_id=str(repo.id),
                    full_name=repo.full_name,
                    description=repo.description,
                    url=repo.html_url,
                    language=repo.language,
                    stars=repo.stars,
                    forks=repo.forks,
                    updated_at=repo.pushed_at or repo.updated_at,
                )
                for repo in local_repos
            ]
            detail = "; ".join(f"{PROVIDER_LABELS[p]}: {msg}" for p, msg in errors.items())
            return UnifiedSearchResponse(
                items=local_items,
                total=local_total,
                page=page,
                page_size=page_size,
                has_next=page * page_size < local_total,
                cached_at=datetime.now(timezone.utc).isoformat(),
                stale=True,
                detected=None,
                sources={"local": len(local_items)},
                errors=errors,
                message=(
                    "Search platforms are unavailable right now; showing matching "
                    f"repositories from your local index. {detail}"
                ).strip(),
            )
        detail = "; ".join(f"{PROVIDER_LABELS[p]}: {msg}" for p, msg in errors.items())
        raise DiscoveryError(f"No search platform is available right now. {detail}".strip())

    seen: set[tuple[str, str]] = set()
    unique: list[DiscoveredRepository] = []
    for item in items:
        key = (item.provider, item.full_name.casefold())
        if key in seen:
            continue
        if clean_language and (item.language or "").casefold() != clean_language.casefold():
            continue
        if effective_min_stars > 0 and (item.stars or 0) < effective_min_stars:
            continue
        seen.add(key)
        unique.append(item)

    unique.sort(
        key=lambda item: (
            -relevance_score(
                plain_query, item.full_name, item.description, None, item.language, item.stars
            ),
            -(item.stars or 0),
            item.full_name.casefold(),
        )
    )

    messages: list[str] = []
    if errors:
        unavailable = ", ".join(PROVIDER_LABELS.get(p, p) for p in errors)
        messages.append(f"Unavailable right now: {unavailable}.")
    elif not unique:
        messages.append("No repositories matched across the searched platforms.")

    now = datetime.now(timezone.utc).isoformat()
    return UnifiedSearchResponse(
        items=unique,
        # Count only what this merged page actually contains; provider totals are page-local
        # and summing them with GitHub's total would inflate the result count.
        total=len(unique),
        page=page,
        page_size=page_size,
        has_next=has_next,
        cached_at=now,
        stale=stale,
        detected=reference,
        sources=sources,
        errors=errors,
        message=" ".join(messages) or None,
    )

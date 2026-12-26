"""Search public repositories on additional hosting platforms."""

import json
import re
from datetime import datetime, timezone
from typing import Literal

import httpx
from pydantic import BaseModel

from app.db import get_db
from app.services.security import sanitize_http_url

DiscoveryProvider = Literal["gitlab", "bitbucket", "codeberg"]


class DiscoveredRepository(BaseModel):
    provider: DiscoveryProvider
    external_id: str
    full_name: str
    description: str | None = None
    url: str
    language: str | None = None
    stars: int | None = None
    forks: int | None = None
    updated_at: str | None = None


class DiscoveryResponse(BaseModel):
    items: list[DiscoveredRepository]
    has_next: bool
    cached_at: str
    stale: bool = False


class DiscoveryError(Exception):
    pass


def normalize_repository(provider: DiscoveryProvider, raw: dict) -> DiscoveredRepository | None:
    if provider == "gitlab":
        external_id, name, url = raw.get("id"), raw.get("path_with_namespace"), raw.get("web_url")
        language = None
        stars, forks, updated = raw.get("star_count"), raw.get("forks_count"), raw.get("last_activity_at")
    elif provider == "codeberg":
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
    workspace: str | None = None,
) -> tuple[list[DiscoveredRepository], bool]:
    if provider == "gitlab":
        url = "https://gitlab.com/api/v4/projects"
        params = {"search": query, "visibility": "public", "order_by": "star_count",
                  "sort": "desc", "page": page, "per_page": size}
    elif provider == "codeberg":
        url = "https://codeberg.org/api/v1/repos/search"
        params = {"q": query, "includeDesc": "true", "sort": "stars", "order": "desc",
                  "page": page, "limit": size, "is_private": "false"}
    else:
        if not workspace or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", workspace):
            raise DiscoveryError("A valid Bitbucket workspace is required.")
        url = f"https://api.bitbucket.org/2.0/repositories/{workspace}"
        term = json.dumps(query, ensure_ascii=False)
        params = {"q": f"name ~ {term} OR description ~ {term}", "pagelen": size, "page": page}
    try:
        response = await client.get(url, params=params)
        if response.status_code == 429:
            raise DiscoveryError(f"{provider} rate limit reached. Please try again later.")
        response.raise_for_status()
        body = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise DiscoveryError(f"{provider} search is currently unavailable.") from exc

    if provider == "gitlab":
        rows = body
        next_page = response.headers.get("x-next-page")
        has_next = bool(next_page) if next_page is not None else len(rows) == size if isinstance(rows, list) else False
    elif provider == "codeberg":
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
    return items, has_next


async def discover(provider: DiscoveryProvider, query: str, page: int, size: int,
                   workspace: str | None = None) -> DiscoveryResponse:
    key = json.dumps([provider, query.casefold(), page, size, workspace], ensure_ascii=False)
    with get_db() as conn:
        row = conn.execute("SELECT payload, cached_at FROM discovery_cache WHERE cache_key = ?", (key,)).fetchone()
    cached = DiscoveryResponse.model_validate_json(row["payload"]) if row else None
    if cached:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(cached.cached_at)).total_seconds()
        if 0 <= age < 300:
            return cached
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
            items, has_next = await fetch_discovery(client, provider, query, page, size, workspace)
    except DiscoveryError:
        if cached:
            cached.stale = True
            return cached
        raise
    now = datetime.now(timezone.utc).isoformat()
    result = DiscoveryResponse(items=items, has_next=has_next, cached_at=now)
    with get_db() as conn:
        conn.execute("INSERT OR REPLACE INTO discovery_cache (cache_key, payload, cached_at) VALUES (?, ?, ?)",
                     (key, result.model_dump_json(), now))
    return result

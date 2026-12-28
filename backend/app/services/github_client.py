import re
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
import httpx
from app.config import settings
from app.services.search_query import parse_search_query
from app.services.security import same_origin_redirect, validate_service_url
from app.services.trend_detector import github_keywords_for_category

_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
_MAX_REDIRECTS = 3
_SEARCH_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f\"':]")


class GitHubAPIError(Exception):
    def __init__(
        self,
        message: str,
        status_code: int = 502,
        rate_limit_remaining: int | None = None,
        rate_limit_reset: int | None = None,
    ):
        super().__init__(message)
        self.status_code = status_code
        self.rate_limit_remaining = rate_limit_remaining
        self.rate_limit_reset = rate_limit_reset


def validate_repo_segment(segment: str, label: str = "segment") -> str:
    cleaned = segment.strip()
    if not cleaned or cleaned in (".", "..") or not _SAFE_SEGMENT_RE.match(cleaned):
        raise GitHubAPIError(f"Invalid GitHub {label}: {segment!r}", status_code=400)
    return cleaned


class GitHubClient:
    def __init__(self, client: httpx.AsyncClient | None = None) -> None:
        validated_base = validate_service_url(
            settings.github_api_base, require_https_unless_local=True
        )
        if not validated_base:
            raise GitHubAPIError(
                "Invalid GITHUB_API_BASE URL (HTTPS required for remote endpoints).",
                status_code=500,
            )
        self.base_url = validated_base
        self.headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": f"REPORADAR/{settings.app_version}",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if settings.github_token:
            self.headers["Authorization"] = f"Bearer {settings.github_token}"
        self._external_client = client
        self._owned_client: httpx.AsyncClient | None = None

    async def __aenter__(self) -> "GitHubClient":
        if self._external_client is None:
            self._owned_client = httpx.AsyncClient(timeout=15.0, follow_redirects=False)
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        if self._owned_client is not None:
            await self._owned_client.aclose()
            self._owned_client = None

    def _extract_meta(self, resp: httpx.Response) -> dict:
        remaining = resp.headers.get("X-RateLimit-Remaining")
        reset = resp.headers.get("X-RateLimit-Reset")
        return {
            "rate_limit_remaining": int(remaining) if remaining and remaining.isdigit() else None,
            "rate_limit_reset": int(reset) if reset and reset.isdigit() else None,
        }

    def _raise_for_error(self, resp: httpx.Response, meta: dict) -> None:
        detail = ""
        content_type = resp.headers.get("content-type", "")
        if "application/json" in content_type:
            try:
                body = resp.json()
                detail = body.get("message", "") if isinstance(body, dict) else ""
            except ValueError:
                detail = ""
        if not detail:
            detail = (resp.text or "")[:300]

        is_rate_limit = resp.status_code == 429 or (
            resp.status_code == 403
            and (
                meta.get("rate_limit_remaining") == 0
                or "rate limit" in detail.lower()
                or "retry-after" in {k.lower() for k in resp.headers.keys()}
            )
        )
        if is_rate_limit:
            raise GitHubAPIError(
                "GitHub API rate limit exceeded. Configure GITHUB_TOKEN in backend/.env or wait for reset.",
                status_code=429,
                rate_limit_remaining=meta.get("rate_limit_remaining"),
                rate_limit_reset=meta.get("rate_limit_reset"),
            )
        if resp.status_code == 401:
            # Not a 401 of *our* API: relaying it would look like an expired REPORADAR session.
            raise GitHubAPIError(
                "GitHub rejected the configured GITHUB_TOKEN. Check or remove it in backend/.env.",
                status_code=502,
            )
        raise GitHubAPIError(
            f"GitHub API error ({resp.status_code}): {detail or 'Unknown error'}",
            status_code=resp.status_code,
            rate_limit_remaining=meta.get("rate_limit_remaining"),
            rate_limit_reset=meta.get("rate_limit_reset"),
        )

    async def _request(
        self,
        path: str,
        params: dict | None = None,
        accept: str | None = None,
        timeout: float = 15.0,
    ) -> tuple[httpx.Response, dict]:
        url = f"{self.base_url}{path}"
        headers = {**self.headers, "Accept": accept} if accept else self.headers
        active = self._external_client or self._owned_client

        async def _do(client: httpx.AsyncClient) -> httpx.Response:
            resp = await client.get(url, headers=headers, params=params, timeout=timeout)
            for _ in range(_MAX_REDIRECTS):
                target = same_origin_redirect(
                    str(resp.url), resp.status_code, resp.headers.get("location")
                )
                if not target:
                    break
                resp = await client.get(target, headers=headers, timeout=timeout)
            return resp

        try:
            if active is not None:
                resp = await _do(active)
            else:
                async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as tmp:
                    resp = await _do(tmp)
        except httpx.RequestError as exc:
            raise GitHubAPIError(
                f"Network error contacting GitHub: {type(exc).__name__}", status_code=503
            ) from exc

        meta = self._extract_meta(resp)
        if resp.status_code >= 400:
            self._raise_for_error(resp, meta)
        if resp.status_code >= 300:
            raise GitHubAPIError("GitHub answered with an unexpected redirect.", status_code=502)
        return resp, meta

    async def _get_json(self, path: str, params: dict | None = None) -> tuple[dict | list, dict]:
        resp, meta = await self._request(path, params=params)
        try:
            return resp.json(), meta
        except ValueError as exc:
            raise GitHubAPIError("Invalid JSON received from GitHub API.", status_code=502) from exc

    async def search_trending(
        self,
        period: str = "week",
        language: str | None = None,
        category: str | None = None,
        min_stars: int = 100,
        per_page: int = 20,
    ) -> tuple[list[dict], dict]:
        now = datetime.now(timezone.utc)
        days = {"day": 1, "week": 7, "month": 30}.get(period, 7)
        since_date = (now - timedelta(days=days)).strftime("%Y-%m-%d")

        query_parts = [f"created:>={since_date}", f"stars:>={max(0, min_stars)}"]
        if language and language.strip():
            lang = " ".join(_SEARCH_CONTROL_RE.sub(" ", language).split())[:60]
            if lang:
                query_parts.append(f'language:"{lang}"' if " " in lang else f"language:{lang}")
        if category and category.strip():
            keywords = github_keywords_for_category(category)
            cat = " ".join(_SEARCH_CONTROL_RE.sub(" ", category).split())[:80]
            if keywords:
                query_parts.append(" OR ".join(keywords))
            elif cat:
                query_parts.append(cat)

        q = " ".join(query_parts)
        data, meta = await self._get_json(
            "/search/repositories",
            params={"q": q, "sort": "stars", "order": "desc", "per_page": per_page},
        )
        items = data.get("items", []) if isinstance(data, dict) else []
        return items, meta

    async def search_repositories(
        self,
        query: str,
        page: int = 1,
        per_page: int = 10,
        language: str | None = None,
        min_stars: int = 0,
        min_forks: int = 0,
        sort: str = "auto",
    ) -> tuple[list[dict], int, dict]:
        """Search GitHub repositories by name, description, topic, or exact owner/name.

        Free-text queries may include `language:`, `topic:`, `owner:`/`user:`,
        `stars:` and `forks:` qualifiers. `sort="auto"` uses GitHub's best-match
        ranking for keyword searches and stars for direct repository lookups.
        """
        parsed = parse_search_query(query)
        if not parsed.has_constraints and not (language and language.strip()):
            return [], 0, {}

        parts: list[str] = []
        # Treat a bare owner/name as an exact repository lookup. Other terms search the
        # fields users generally mean when they ask for a project.
        if parsed.exact_repo:
            parts.append(f"repo:{parsed.exact_repo}")
        elif parsed.terms:
            clean_terms = " ".join(parsed.github_terms or parsed.terms)[:160]
            parts.append(f"{clean_terms} in:name,description,topics")

        parts.extend(parsed.github_qualifiers)

        has_stars_qualifier = any(q.startswith("stars:") for q in parsed.github_qualifiers)
        has_forks_qualifier = any(q.startswith("forks:") for q in parsed.github_qualifiers)
        if min_stars > 0 and not has_stars_qualifier:
            parts.append(f"stars:>={max(0, min_stars)}")
        if min_forks > 0 and not has_forks_qualifier:
            parts.append(f"forks:>={max(0, min_forks)}")

        clean_language = ""
        if language and language.strip():
            clean_language = " ".join(_SEARCH_CONTROL_RE.sub(" ", language).split())[:60]
        elif parsed.language:
            clean_language = parsed.language
        if clean_language:
            parts.append(f'language:"{clean_language}"')

        github_query = " ".join(part for part in parts if part).strip()
        if not github_query:
            return [], 0, {}

        params: dict = {
            "q": github_query,
            "page": max(1, page),
            "per_page": max(1, min(per_page, 50)),
        }
        normalized_sort = (sort or "auto").lower()
        if normalized_sort in ("stars", "forks", "updated"):
            params["sort"] = normalized_sort
            params["order"] = "desc"
        elif normalized_sort == "auto" and (parsed.exact_repo or not parsed.terms):
            params["sort"] = "stars"
            params["order"] = "desc"

        data, meta = await self._get_json("/search/repositories", params=params)
        if not isinstance(data, dict):
            return [], 0, meta
        items = data.get("items", [])
        total = data.get("total_count", 0)
        return items if isinstance(items, list) else [], int(total or 0), meta

    async def get_repo(self, owner: str, name: str) -> dict:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        data, _ = await self._get_json(f"/repos/{o}/{n}")
        if not isinstance(data, dict) or not data.get("id") or not data.get("full_name"):
            raise GitHubAPIError("Unexpected repository payload from GitHub.", status_code=502)
        return data

    async def get_readme(self, owner: str, name: str) -> str:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        try:
            resp, _ = await self._request(
                f"/repos/{o}/{n}/readme",
                accept="application/vnd.github.raw+json",
            )
            return resp.text[:16000]
        except GitHubAPIError as exc:
            if exc.status_code == 404:
                return ""
            raise

    async def get_languages(self, owner: str, name: str) -> dict[str, int]:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        data, _ = await self._get_json(f"/repos/{o}/{n}/languages")
        return data if isinstance(data, dict) else {}

    async def get_contents(self, owner: str, name: str) -> list[dict]:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        try:
            data, _ = await self._get_json(f"/repos/{o}/{n}/contents")
            return data if isinstance(data, list) else []
        except GitHubAPIError as exc:
            if exc.status_code == 404:
                return []
            raise

    async def get_raw_file(self, owner: str, name: str, path: str) -> str:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        clean_path = "/".join(
            quote(seg, safe="._-") for seg in path.strip("/").split("/") if seg and seg not in (".", "..")
        )
        if not clean_path:
            return ""
        try:
            resp, _ = await self._request(
                f"/repos/{o}/{n}/contents/{clean_path}",
                accept="application/vnd.github.raw+json",
                timeout=10.0,
            )
            return resp.text[:65536]
        except GitHubAPIError as exc:
            if exc.status_code == 404:
                return ""
            raise

    async def get_recent_commits_count(self, owner: str, name: str) -> int:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        try:
            data, _ = await self._get_json(f"/repos/{o}/{n}/commits", params={"per_page": 30})
            return len(data) if isinstance(data, list) else 0
        except GitHubAPIError as exc:
            if exc.status_code in (404, 409):  # 409 = empty repository
                return 0
            raise

    async def get_open_prs_count(self, owner: str, name: str) -> int:
        o = validate_repo_segment(owner, "owner")
        n = validate_repo_segment(name, "repository name")
        data, _ = await self._get_json(
            f"/repos/{o}/{n}/pulls", params={"state": "open", "per_page": 30}
        )
        return len(data) if isinstance(data, list) else 0

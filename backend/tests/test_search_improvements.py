from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import get_db, init_db
from app.main import app
from app.services.discovery import (
    DiscoveredRepository,
    DiscoveryError,
    DiscoveryNotFound,
    DiscoveryResponse,
    RepositoryReference,
    UnifiedSearchResponse,
    _search_github_unified,
    detect_repository_reference,
    fetch_repository,
    github_search_cache_key,
    search_all,
)
from app.services.github_client import GitHubAPIError
from app.services.github_client import GitHubClient
from app.services.repo_store import query_repositories, upsert_repository


def _raw_repo(repo_id: int, full_name: str, stars: int, forks: int, **extra) -> dict:
    owner, name = full_name.split("/", 1)
    now = datetime.now(timezone.utc).isoformat()
    data = {
        "id": repo_id,
        "full_name": full_name,
        "name": name,
        "owner": {"login": owner},
        "description": "Local AI agent workflow engine",
        "html_url": f"https://github.com/{full_name}",
        "language": "Python",
        "topics": ["agent", "ollama"],
        "stargazers_count": stars,
        "forks_count": forks,
        "open_issues_count": 12,
        "watchers_count": stars,
        "license": {"spdx_id": "MIT"},
        "default_branch": "main",
        "created_at": (datetime.now(timezone.utc) - timedelta(days=14)).isoformat(),
        "updated_at": now,
        "pushed_at": now,
    }
    data.update(extra)
    return data


@pytest.fixture
def temp_db(tmp_path, monkeypatch):
    from app.services.security import reset_all_limiters

    monkeypatch.setattr(settings, "database_path", str(tmp_path / "test.db"))
    monkeypatch.setattr(settings, "auth_required", False)
    monkeypatch.setattr(settings, "enforce_plans", False)
    reset_all_limiters()
    init_db()
    return tmp_path


@pytest.mark.parametrize(
    ("text", "provider", "full_name"),
    [
        ("https://github.com/psf/requests", "github", "psf/requests"),
        ("https://github.com/psf/requests/tree/main/src", "github", "psf/requests"),
        ("github.com/psf/requests.git", "github", "psf/requests"),
        ("https://gitlab.com/gitlab-org/gitlab", "gitlab", "gitlab-org/gitlab"),
        ("https://gitlab.com/group/sub/project/-/issues/42", "gitlab", "group/sub/project"),
        ("gitlab.com/group/sub/project", "gitlab", "group/sub/project"),
        ("https://bitbucket.org/atlassian/python-bitbucket/src/HEAD/", "bitbucket", "atlassian/python-bitbucket"),
        ("https://codeberg.org/forgejo/forgejo", "codeberg", "forgejo/forgejo"),
        ("https://gitea.com/gitea/act_runner", "gitea", "gitea/act_runner"),
        ("git@github.com:psf/requests.git", "github", "psf/requests"),
        ("gitlab:group/sub/project", "gitlab", "group/sub/project"),
        ("gl:group/project", "gitlab", "group/project"),
        ("gh:psf/requests", "github", "psf/requests"),
        ("codeberg:forgejo/forgejo", "codeberg", "forgejo/forgejo"),
        ("<https://codeberg.org/a/b>", "codeberg", "a/b"),
        ("[repo](https://gitlab.com/group/project)", "gitlab", "group/project"),
        ("psf/requests", "github", "psf/requests"),
    ],
)
def test_detect_repository_reference_variants(text, provider, full_name):
    reference = detect_repository_reference(text)
    assert reference is not None
    assert reference.provider == provider
    assert reference.full_name == full_name
    assert reference.url.startswith("https://")


@pytest.mark.parametrize(
    "text",
    [
        "",
        "hello world",
        "https://evil.com/a/b",
        "javascript:alert(1)",
        "ftp://github.com/a/b",
        "https://github.com/only-owner",
        "https://github.com/a/..",
        "https://user:pass@github.com/a/b",
        "https://github.com:8080/a/b",
        "gitlab.com/group",
        "git@evil.com:a/b.git",
    ],
)
def test_detect_repository_reference_rejects_invalid_or_unknown(text):
    assert detect_repository_reference(text) is None


@pytest.mark.asyncio
async def test_fetch_repository_all_platforms():
    seen_hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_hosts.append(request.url.host)
        host = request.url.host
        if host == "api.github.com":
            return httpx.Response(200, json={
                "id": 1, "full_name": "acme/demo", "html_url": "https://github.com/acme/demo",
                "description": "GitHub repo", "language": "Python",
                "stargazers_count": 12, "forks_count": 3,
            })
        if host == "gitlab.com":
            return httpx.Response(200, json={
                "id": 2, "path_with_namespace": "group/sub/project",
                "web_url": "https://gitlab.com/group/sub/project",
                "description": "GitLab repo", "star_count": 5, "forks_count": 1,
            })
        if host == "codeberg.org":
            return httpx.Response(200, json={
                "id": 3, "full_name": "forgejo/forgejo", "html_url": "https://codeberg.org/forgejo/forgejo",
                "stars_count": 9, "forks_count": 2,
            })
        if host == "gitea.com":
            return httpx.Response(200, json={
                "id": 4, "full_name": "gitea/act_runner", "html_url": "https://gitea.com/gitea/act_runner",
                "stars_count": 7,
            })
        return httpx.Response(200, json={
            "uuid": "{abc}", "full_name": "atlassian/python-bitbucket",
            "links": {"html": {"href": "https://bitbucket.org/atlassian/python-bitbucket"}},
            "description": "Bitbucket repo",
        })

    references = [
        RepositoryReference(provider="github", full_name="acme/demo", url="https://github.com/acme/demo"),
        RepositoryReference(provider="gitlab", full_name="group/sub/project", url="https://gitlab.com/group/sub/project"),
        RepositoryReference(provider="codeberg", full_name="forgejo/forgejo", url="https://codeberg.org/forgejo/forgejo"),
        RepositoryReference(provider="gitea", full_name="gitea/act_runner", url="https://gitea.com/gitea/act_runner"),
        RepositoryReference(provider="bitbucket", full_name="atlassian/python-bitbucket", url="https://bitbucket.org/atlassian/python-bitbucket"),
    ]
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        for reference in references:
            item = await fetch_repository(client, reference)
            assert item.provider == reference.provider
            assert item.full_name == reference.full_name

    assert set(seen_hosts) == {
        "api.github.com", "gitlab.com", "codeberg.org", "gitea.com", "api.bitbucket.org"
    }


@pytest.mark.asyncio
async def test_fetch_repository_404_raises_not_found():
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(404, json={"message": "Not Found"}))
    ) as client:
        reference = RepositoryReference(provider="gitlab", full_name="group/missing", url="https://gitlab.com/group/missing")
        with pytest.raises(DiscoveryNotFound):
            await fetch_repository(client, reference)


@pytest.mark.asyncio
async def test_search_all_resolves_detected_link(temp_db, monkeypatch):
    async def fake_fetch(client, reference):
        return DiscoveredRepository(
            provider=reference.provider,
            external_id="77",
            full_name=reference.full_name,
            url=reference.url,
            description="Detected from URL",
            stars=42,
        )

    monkeypatch.setattr("app.services.discovery.fetch_repository", fake_fetch)
    result = await search_all("https://gitlab.com/group/sub/project/-/issues/3")
    assert result.detected is not None
    assert result.detected.provider == "gitlab"
    assert result.detected.full_name == "group/sub/project"
    assert len(result.items) == 1
    assert result.items[0].provider == "gitlab"
    assert result.sources == {"gitlab": 1}
    assert "Detected" in (result.message or "")


@pytest.mark.asyncio
async def test_search_all_merges_ranks_and_tolerates_provider_failure(temp_db, monkeypatch):
    async def fake_github(query, page, size, language=None, min_stars=0):
        return [
            DiscoveredRepository(
                provider="github", external_id="1", full_name="acme/python-tool",
                url="https://github.com/acme/python-tool", description="helper toolkit",
                language="Python", stars=900,
            )
        ], 40, True, False

    async def fake_discover(provider, query, page, size, workspace=None, language=None, min_stars=0):
        if provider == "codeberg":
            raise DiscoveryError("codeberg search is currently unavailable.")
        if provider == "gitlab":
            return DiscoveryResponse(
                items=[
                    DiscoveredRepository(
                        provider="gitlab", external_id="2", full_name="python",
                        url="https://gitlab.com/python", description="Exact name match",
                        stars=2,
                    )
                ],
                has_next=False,
                cached_at="2026-12-26T00:00:00+00:00",
            )
        if provider == "bitbucket":
            return DiscoveryResponse(
                items=[
                    DiscoveredRepository(
                        provider="bitbucket", external_id="3", full_name="ws/python-kit",
                        url="https://bitbucket.org/ws/python-kit",
                    )
                ],
                has_next=False,
                cached_at="2026-12-26T00:00:00+00:00",
            )
        return DiscoveryResponse(items=[], has_next=False, cached_at="2026-12-26T00:00:00+00:00")

    monkeypatch.setattr("app.services.discovery._search_github_unified", fake_github)
    monkeypatch.setattr("app.services.discovery.discover", fake_discover)

    result = await search_all("python", page=1, page_size=12)
    names = [item.full_name for item in result.items]
    assert names[0] == "python"  # exact-name relevance beats higher-star partial matches
    assert "acme/python-tool" in names
    assert result.errors and "codeberg" in result.errors
    assert result.sources["github"] == 1
    assert result.has_next is True  # GitHub reports more pages
    assert "Codeberg" in (result.message or "")

    with_workspace = await search_all("python", page=1, page_size=12, workspace="ws")
    assert "ws/python-kit" in [item.full_name for item in with_workspace.items]


def test_local_search_relevance_tokens_and_qualifiers(temp_db):
    upsert_repository(_raw_repo(701, "acme/agent-flow", 1500, 150, topics=["agent", "ollama"]))
    upsert_repository(_raw_repo(702, "acme/agent-toolkit", 5000, 400, description="Toolkit for agents", topics=["agent"]))
    upsert_repository(_raw_repo(703, "other/agent-flow-pro", 900, 80, description="Pro agent workflow"))
    upsert_repository(_raw_repo(704, "rust/agent-kit", 2500, 200, language="Rust", description="Rust agent framework", topics=["agent", "rust"]))
    upsert_repository(_raw_repo(705, "rust/tiny-agent", 50, 5, language="Rust", description="Small agent", topics=["agent"]))

    ranked, total = query_repositories(search="agent-flow")
    assert total == 2
    assert ranked[0].full_name == "acme/agent-flow"  # exact name wins over higher-star prefix

    tokens, token_total = query_repositories(search="agent flow")
    assert token_total == 2
    assert {repo.full_name for repo in tokens} == {"acme/agent-flow", "other/agent-flow-pro"}

    filtered, filtered_total = query_repositories(search="language:rust topic:agent stars:>100")
    assert filtered_total == 1
    assert filtered[0].full_name == "rust/agent-kit"

    owned, owned_total = query_repositories(search="owner:acme")
    assert owned_total == 2
    assert all(repo.owner == "acme" for repo in owned)

    _, no_match = query_repositories(search="agent-flow", min_stars=5000)
    assert no_match == 0


@pytest.mark.asyncio
async def test_github_search_parses_qualifiers_and_uses_best_match():
    captured: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append({key: value for key, value in request.url.params.items()})
        return httpx.Response(
            200,
            headers={"content-type": "application/json"},
            json={"total_count": 0, "items": []},
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http:
        client = GitHubClient(client=http)
        await client.search_repositories(
            'fastapi language:python topic:ai owner:acme stars:>100 "web framework"',
            page=1,
            per_page=5,
        )
        await client.search_repositories("fastapi", sort="stars")
        await client.search_repositories('fastapi" OR "evil')

    first = captured[0]
    assert "fastapi" in first["q"]
    assert "web framework" in first["q"]
    assert "topic:ai" in first["q"]
    assert "user:acme" in first["q"]
    assert "stars:>100" in first["q"]
    assert 'language:"python"' in first["q"]
    assert "sort" not in first  # auto -> best match for keyword queries

    assert captured[1]["sort"] == "stars"
    assert 'in:name,description,topics' in captured[2]["q"]
    assert '"' not in captured[2]["q"]


def test_search_endpoints_detect_and_unified(temp_db, monkeypatch):
    upsert_repository(_raw_repo(801, "acme/demo", 100, 10))

    client = TestClient(app)
    detected = client.get("/api/repositories/detect", params={"q": "https://codeberg.org/forgejo/forgejo"})
    assert detected.status_code == 200
    body = detected.json()
    assert body["detected"] is True
    assert body["reference"]["provider"] == "codeberg"
    assert body["reference"]["full_name"] == "forgejo/forgejo"

    none = client.get("/api/repositories/detect", params={"q": "some search words"})
    assert none.status_code == 200
    assert none.json() == {"detected": False, "reference": None}

    # A GitHub URL pasted into the classic search becomes a tracked owner/name lookup.
    tracked = client.get(
        "/api/repositories/search",
        params={"q": "https://github.com/acme/demo", "source": "tracked"},
    )
    assert tracked.status_code == 200
    assert tracked.json()["items"][0]["full_name"] == "acme/demo"

    # Links from other platforms are redirected to the unified search with a clear message.
    redirect = client.get("/api/repositories/search", params={"q": "https://gitlab.com/group/proj"})
    assert redirect.status_code == 422
    assert "GitLab" in redirect.json()["detail"]

    unified_payload = {
        "items": [{
            "provider": "gitlab", "external_id": "1", "full_name": "group/proj",
            "url": "https://gitlab.com/group/proj", "description": None,
            "language": None, "stars": 1, "forks": 0, "updated_at": None,
        }],
        "total": 1, "page": 1, "page_size": 12, "has_next": False,
        "cached_at": "2026-12-26T00:00:00+00:00", "stale": False,
        "detected": None, "sources": {"gitlab": 1}, "errors": {}, "message": None,
    }
    mocked = AsyncMock(return_value=UnifiedSearchResponse.model_validate(unified_payload))
    with patch("app.routers.repositories.search_all", new=mocked):
        unified = client.get("/api/repositories/search-all", params={"q": "proj"})
        assert unified.status_code == 200
        assert unified.json()["items"][0]["provider"] == "gitlab"

    not_found = AsyncMock(side_effect=DiscoveryNotFound("Repository group/missing was not found on GitLab."))
    with patch("app.routers.repositories.search_all", new=not_found):
        missing = client.get("/api/repositories/search-all", params={"q": "https://gitlab.com/group/missing"})
        assert missing.status_code == 404


def _age_github_cache(query: str, page: int, page_size: int) -> None:
    key = github_search_cache_key(query, page, page_size, None, 0, 0, "auto")
    old = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    with get_db() as conn:
        updated = conn.execute(
            "UPDATE discovery_cache SET cached_at = ? WHERE cache_key = ?", (old, key)
        ).rowcount
    assert updated == 1


def test_github_search_route_serves_cache_and_recovers_from_rate_limit(temp_db):
    fake_items = [_raw_repo(901, "onyx-dot-app/onyx", 33000, 2000)]
    mock_search = AsyncMock(return_value=(fake_items, 1, {"rate_limit_remaining": 9}))
    client = TestClient(app)

    with patch("app.routers.repositories.GitHubClient.search_repositories", new=mock_search):
        first = client.get("/api/repositories/search", params={"q": "Onyx", "page_size": 8})
        assert first.status_code == 200
        assert first.json()["items"][0]["full_name"] == "onyx-dot-app/onyx"
        assert first.json()["offline_mode"] is False
        assert mock_search.call_count == 1

        # A repeated search inside the TTL is served from cache without using GitHub quota.
        second = client.get("/api/repositories/search", params={"q": "Onyx", "page_size": 8})
        assert second.status_code == 200
        assert second.json()["items"][0]["full_name"] == "onyx-dot-app/onyx"
        assert mock_search.call_count == 1

        # Once the cache is stale, a rate-limited GitHub still yields the cached page.
        _age_github_cache("Onyx", 1, 8)
        mock_search.side_effect = GitHubAPIError("GitHub API rate limit exceeded.", status_code=429)
        third = client.get("/api/repositories/search", params={"q": "Onyx", "page_size": 8})
        assert third.status_code == 200
        payload = third.json()
        assert payload["items"][0]["full_name"] == "onyx-dot-app/onyx"
        assert payload["offline_mode"] is True
        assert "cached" in payload["message"].lower()
        assert mock_search.call_count == 2

        # A brand-new query with no cache and no local match still returns the rate-limit error.
        failed = client.get("/api/repositories/search", params={"q": "zzzz-no-cache-query"})
        assert failed.status_code == 429

        # Previously indexed repositories remain searchable locally when GitHub is down.
        upsert_repository(_raw_repo(902, "obscure-org/obscure-onyx-fork", 3, 0))
        local = client.get("/api/repositories/search", params={"q": "obscure-onyx"})
        assert local.status_code == 200
        assert local.json()["offline_mode"] is True
        assert local.json()["items"][0]["full_name"] == "obscure-org/obscure-onyx-fork"


@pytest.mark.asyncio
async def test_unified_github_search_cache_and_stale_fallback(temp_db, monkeypatch):
    class FakeGitHub:
        def __init__(self):
            self.calls = 0
            self.fail = False

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def search_repositories(self, query, page=1, per_page=10, language=None, min_stars=0, **kwargs):
            self.calls += 1
            if self.fail:
                raise GitHubAPIError("GitHub API rate limit exceeded.", status_code=429)
            return (
                [{
                    "id": 11,
                    "full_name": "onyx-dot-app/onyx",
                    "html_url": "https://github.com/onyx-dot-app/onyx",
                    "description": "Open-source AI platform",
                    "language": "Python",
                    "stargazers_count": 33000,
                    "forks_count": 2000,
                }],
                250,
                {"rate_limit_remaining": 9},
            )

    fake = FakeGitHub()
    monkeypatch.setattr("app.services.discovery.GitHubClient", lambda: fake)

    items, total, has_next, stale = await _search_github_unified("Onyx", 1, 8)
    assert items[0].full_name == "onyx-dot-app/onyx"
    assert total == 250
    assert has_next is True
    assert stale is False
    assert fake.calls == 1

    # Fresh cache hit: GitHub is not called again.
    items, total, has_next, stale = await _search_github_unified("Onyx", 1, 8)
    assert items[0].full_name == "onyx-dot-app/onyx"
    assert stale is False
    assert fake.calls == 1

    # Stale cache + rate limit: serve cached data flagged as stale.
    _age_github_cache("Onyx", 1, 8)
    fake.fail = True
    items, total, has_next, stale = await _search_github_unified("Onyx", 1, 8)
    assert items[0].full_name == "onyx-dot-app/onyx"
    assert stale is True
    assert fake.calls == 2


@pytest.mark.asyncio
async def test_search_all_falls_back_to_local_index_when_all_platforms_fail(temp_db, monkeypatch):
    upsert_repository(_raw_repo(951, "obscure-org/local-onyx", 2, 0))

    async def failing_github(query, page, size, language=None, min_stars=0):
        raise GitHubAPIError("GitHub API rate limit exceeded.", status_code=429)

    async def failing_discover(provider, query, page, size, workspace=None, language=None, min_stars=0):
        raise DiscoveryError(f"{provider} is currently unavailable.")

    monkeypatch.setattr("app.services.discovery._search_github_unified", failing_github)
    monkeypatch.setattr("app.services.discovery.discover", failing_discover)

    result = await search_all("local-onyx")
    assert [item.full_name for item in result.items] == ["obscure-org/local-onyx"]
    assert result.items[0].provider == "github"
    assert result.sources == {"local": 1}
    assert result.stale is True
    assert set(result.errors) == {"gitlab", "codeberg", "gitea", "github"}
    assert "local index" in (result.message or "")

    with pytest.raises(DiscoveryError):
        await search_all("no-local-match-anywhere")

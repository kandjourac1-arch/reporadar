import json
import pytest
import httpx

from app.schemas import RepositorySummary
from app.services.github_client import GitHubAPIError, GitHubClient, validate_repo_segment
from app.services.intelligence import _extract_dependencies, _extract_readme_excerpt
from app.services.trend_detector import detect_trends, repo_matches_category


def _make_repo(**overrides) -> RepositorySummary:
    base = dict(
        id=1,
        full_name="org/sample",
        name="sample",
        owner="org",
        description="A sample project",
        html_url="https://github.com/org/sample",
        language="Python",
        topics=[],
        stars=100,
        forks=10,
        open_issues=2,
        watchers=100,
        license_name="MIT",
        default_branch="main",
        created_at="2026-12-01T00:00:00Z",
        updated_at="2026-12-20T00:00:00Z",
        pushed_at="2026-12-20T00:00:00Z",
        last_synced_at="2026-12-20T00:00:00Z",
        viral_score=None,
    )
    base.update(overrides)
    return RepositorySummary(**base)


def test_trend_detector_avoids_substring_false_positives():
    # Words containing "ci", "ui", "cli", "rag", "gui", "script" as substrings
    noisy = _make_repo(
        name="social-client",
        description="An efficient guide for TypeScript storage fragments and quick builds",
        language="TypeScript",
        topics=["productivity"],
    )
    assert detect_trends([noisy]) == []
    assert repo_matches_category(noisy, "Developer Automation") is False
    assert repo_matches_category(noisy, "Creative & UI Tools") is False
    assert repo_matches_category(noisy, "Local AI & LLMs") is False


def test_trend_detector_matches_real_keywords():
    ai_repo = _make_repo(
        id=2,
        full_name="org/ollama-agent",
        name="ollama-agent",
        description="Autonomous multi-agent tool-use with local Ollama inference",
        topics=["mcp", "rag"],
    )
    trends = {t.name for t in detect_trends([ai_repo])}
    assert "AI Agents" in trends
    assert "Local AI & LLMs" in trends


def test_extract_dependencies_all_manifests():
    deps = _extract_dependencies(
        {
            "package.json": json.dumps(
                {
                    "dependencies": {"react": "^18.0.0"},
                    "devDependencies": {"vite": "^5.0.0"},
                }
            ),
            "requirements.txt": "# comment\nfastapi>=0.115.0\nhttpx==0.27.0 # inline\n-e .\n",
            "pyproject.toml": (
                '[project]\nname = "demo"\nclassifiers = ["License :: MIT"]\n'
                'dependencies = ["pydantic>=2.0", "uvicorn[standard]>=0.30"]\n'
            ),
            "Cargo.toml": '[package]\nname = "demo"\n[dependencies]\ntokio = "1.0"\nserde = { version = "1" }\n',
            "go.mod": "module example.com/app\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)\n",
        }
    )
    for expected in ("react", "vite", "fastapi", "httpx", "pydantic", "uvicorn", "tokio", "serde", "github.com/gin-gonic/gin"):
        assert expected in deps
    assert "License :: MIT" not in deps
    assert "demo" not in deps


def test_extract_readme_excerpt_skips_badges_and_headings():
    readme = "# Title\n![badge](https://img.shields.io/a)\n[![CI](url)](url)\n\nA fast local tool for developers.\n"
    assert _extract_readme_excerpt(readme) == "A fast local tool for developers."


def test_validate_repo_segment_rejects_traversal():
    assert validate_repo_segment("fastapi", "name") == "fastapi"
    for bad in ("", ".", "..", "a/b", "repo?x=1", "foo bar", "../etc"):
        with pytest.raises(GitHubAPIError):
            validate_repo_segment(bad, "name")


@pytest.mark.asyncio
async def test_github_client_rate_limit_and_404_readme():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/search/repositories":
            return httpx.Response(
                403,
                headers={"X-RateLimit-Remaining": "0", "content-type": "application/json"},
                json={"message": "API rate limit exceeded"},
            )
        if request.url.path == "/repos/acme/demo/readme":
            return httpx.Response(404, json={"message": "Not Found"})
        if request.url.path == "/repos/acme/demo/commits":
            return httpx.Response(409, json={"message": "Git Repository is empty."})
        return httpx.Response(200, json={"ok": True})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http:
        client = GitHubClient(client=http)
        with pytest.raises(GitHubAPIError) as exc_info:
            await client.search_trending(period="week")
        assert exc_info.value.status_code == 429

        assert await client.get_readme("acme", "demo") == ""
        assert await client.get_recent_commits_count("acme", "demo") == 0


@pytest.mark.asyncio
async def test_github_client_handles_malformed_json():
    transport = httpx.MockTransport(
        lambda _req: httpx.Response(
            200, headers={"content-type": "application/json"}, text="not-valid-json{"
        )
    )
    async with httpx.AsyncClient(transport=transport) as http:
        client = GitHubClient(client=http)
        with pytest.raises(GitHubAPIError) as exc_info:
            await client.get_repo("acme", "demo")
        assert exc_info.value.status_code == 502


@pytest.mark.asyncio
async def test_github_client_repository_search_builds_safe_query_and_paginates():
    seen: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.update({key: value for key, value in request.url.params.items()})
        return httpx.Response(
            200,
            headers={"content-type": "application/json", "X-RateLimit-Remaining": "42"},
            json={"total_count": 1, "items": [{"id": 7, "full_name": "acme/demo"}]},
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http:
        client = GitHubClient(client=http)
        items, total, meta = await client.search_repositories(
            "acme/demo", page=2, per_page=8, language="Python\"",
        )

    assert len(items) == 1
    assert total == 1
    assert meta["rate_limit_remaining"] == 42
    assert seen["q"] == "repo:acme/demo language:\"Python\""
    assert seen["page"] == "2"
    assert seen["per_page"] == "8"

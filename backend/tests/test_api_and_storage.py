import os
import tempfile
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient

from app.config import settings
from app.db import init_db
from app.main import app
from app.services.github_client import GitHubAPIError
from app.services.repo_store import get_snapshots_for_repo, upsert_repository


def _setup_temp_db():
    prev = (
        settings.database_path,
        settings.auth_required,
        settings.enforce_plans,
    )
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    settings.database_path = path
    settings.auth_required = False
    settings.enforce_plans = False
    init_db()
    return prev, path


def _cleanup_temp_db(prev, path: str) -> None:
    settings.database_path, settings.auth_required, settings.enforce_plans = prev
    for suffix in ("", "-wal", "-shm"):
        candidate = path + suffix
        if os.path.exists(candidate):
            try:
                os.remove(candidate)
            except OSError:
                pass


def _raw_repo(repo_id: int, full_name: str, stars: int, forks: int, pushed_days_ago: float = 0.5, **extra) -> dict:
    owner, name = full_name.split("/", 1)
    pushed = (datetime.now(timezone.utc) - timedelta(days=pushed_days_ago)).isoformat()
    created = (datetime.now(timezone.utc) - timedelta(days=14)).isoformat()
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
        "created_at": created,
        "updated_at": pushed,
        "pushed_at": pushed,
    }
    data.update(extra)
    return data


def test_full_api_and_storage_flow():
    prev, db_path = _setup_temp_db()
    try:
        upsert_repository(_raw_repo(101, "acme/agent-flow", 1500, 180))
        upsert_repository(_raw_repo(102, "acme/rust-cli", 400, 40, language="Rust", description="Fast Rust CLI", topics=["rust", "cli"]))

        # Snapshot dedupe within 60s when unchanged vs recording when changed
        upsert_repository(_raw_repo(101, "acme/agent-flow", 1500, 180))
        assert len(get_snapshots_for_repo(101)) == 1
        upsert_repository(_raw_repo(101, "acme/agent-flow", 1650, 195))
        assert len(get_snapshots_for_repo(101)) == 2

        client = TestClient(app)
        assert client.get("/api/health").status_code == 200

        dash = client.get("/api/dashboard")
        assert dash.status_code == 200
        assert dash.json()["tracked_repos"] == 2
        assert dash.json()["new_repos_24h"] == 2
        assert len(dash.json()["star_timeline"]) >= 1

        # Category & min_stars filtering
        rust_only = client.get("/api/trending", params={"category": "Rust Ecosystem"})
        assert rust_only.status_code == 200
        assert rust_only.json()["total"] == 1
        assert rust_only.json()["items"][0]["full_name"] == "acme/rust-cli"

        # Snapshots endpoint
        snaps = client.get("/api/trending/101/snapshots")
        assert snaps.status_code == 200
        assert len(snaps.json()) == 2
        assert snaps.json()[0]["stars"] == 1500
        assert snaps.json()[1]["stars"] == 1650

        # Trends
        trends = client.get("/api/trends")
        assert trends.status_code == 200
        assert len(trends.json()) >= 2

        # Idea generator (deterministic combination of 2 repos produces 3 ideas)
        ideas = client.post(
            "/api/ideas/generate",
            json={"repo_full_names": ["acme/agent-flow", "acme/rust-cli"]},
        )
        assert ideas.status_code == 200
        assert len(ideas.json()) == 3
        assert ideas.json()[0]["used_ollama"] is False
        assert client.post("/api/ideas/generate", json={"repo_full_names": ["nope/missing"]}).status_code == 404

        # Collections full CRUD + validation + MD/JSON export headers
        assert client.post("/api/collections", json={"name": "   "}).status_code == 422
        col = client.post("/api/collections", json={"name": "AI Picks", "description": "Top picks"})
        assert col.status_code == 201
        cid = col.json()["id"]
        assert client.post("/api/collections", json={"name": "AI Picks"}).status_code == 409

        assert client.post(f"/api/collections/{cid}/items", json={"repo_id": 101, "notes": "Great"}).status_code == 201
        assert client.post(f"/api/collections/{cid}/items", json={"repo_id": 101, "notes": "Updated note"}).status_code == 201

        md = client.get(f"/api/collections/{cid}/export/markdown")
        assert md.status_code == 200
        assert "attachment;" in md.headers.get("content-disposition", "")
        assert "Updated note" in md.text

        js = client.get(f"/api/collections/{cid}/export/json")
        assert js.status_code == 200
        assert "attachment;" in js.headers.get("content-disposition", "")
        assert js.json()["items"][0]["notes"] == "Updated note"

        # CSV export neutralizes formula injection
        assert client.post(f"/api/collections/{cid}/items", json={"repo_id": 101, "notes": "=SUM(A1:A2)"}).status_code == 201
        csv_resp = client.get(f"/api/collections/{cid}/export/csv")
        assert csv_resp.status_code == 200
        assert "text/csv" in csv_resp.headers.get("content-type", "")
        assert "'=SUM(A1:A2)" in csv_resp.text

        assert client.delete(f"/api/collections/{cid}/items/101").status_code == 200
        assert client.delete(f"/api/collections/{cid}").status_code == 200
        assert client.delete(f"/api/collections/{cid}").status_code == 404

        # Settings status never leaks secret token
        status = client.get("/api/settings/status")
        assert status.status_code == 200
        body = status.json()
        assert "github_token" not in body
        assert "github_token_configured" in body
        assert body["tracked_repos_count"] == 2
        assert body["snapshots_count"] == 3

        # Portable JSON export replaces the old raw-.db download and excludes secrets.
        assert client.get("/api/settings/backup").status_code == 404
        export = client.get("/api/settings/export")
        assert export.status_code == 200
        assert "attachment;" in export.headers.get("content-disposition", "")
        assert "no-store" in export.headers.get("cache-control", "")
        exported = export.json()
        assert exported["format"] == "reporadar-export"
        assert set(exported["tables"].keys()) == {
            "repositories",
            "repo_snapshots",
            "repo_analyses",
            "collections",
            "collection_items",
            "sync_logs",
            "digests",
            "discovery_cache",
        }
        assert len(exported["tables"]["repositories"]) == 2
        for forbidden in ("users", "sessions", "app_meta", "license_state", "billing_events"):
            assert forbidden not in exported["tables"]

        # Explicit VACUUM endpoint keeps the database healthy.
        compact = client.post("/api/settings/maintenance/compact")
        assert compact.status_code == 200
        assert compact.json()["status"] == "ok"
        assert compact.json()["db_size_bytes"] > 0
    finally:
        _cleanup_temp_db(prev, db_path)


def test_snapshot_retention_purge_preserves_latest():
    prev, db_path = _setup_temp_db()
    try:
        # Insert 4 old snapshots (120-123 days ago) and 1 recent snapshot
        for idx, days_ago in enumerate((123, 122, 121, 120, 1)):
            ts = (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()
            upsert_repository(_raw_repo(401, "org/history-repo", 100 + idx * 10, 10 + idx), synced_at=ts)

        client = TestClient(app)
        # Destructive purge requires explicit confirmation.
        unconfirmed = client.post(
            "/api/settings/maintenance/purge-snapshots",
            json={"keep_days": 90, "keep_latest_per_repo": 2},
        )
        assert unconfirmed.status_code == 400
        res = client.post(
            "/api/settings/maintenance/purge-snapshots",
            json={"keep_days": 90, "keep_latest_per_repo": 2, "confirm": True},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["deleted_snapshots"] == 3
        assert data["remaining_snapshots"] == 2
    finally:
        _cleanup_temp_db(prev, db_path)


def test_repository_search_caches_github_results_and_supports_tracked_scope():
    prev, db_path = _setup_temp_db()
    try:
        fake_items = [_raw_repo(501, "acme/project-search", 2400, 210)]
        with patch(
            "app.routers.repositories.GitHubClient.search_repositories",
            new=AsyncMock(return_value=(fake_items, 1, {"rate_limit_remaining": 48})),
        ) as mock_search:
            client = TestClient(app)
            remote = client.get(
                "/api/repositories/search",
                params={"q": "project search", "page_size": 8},
            )
            assert remote.status_code == 200
            assert remote.json()["items"][0]["full_name"] == "acme/project-search"
            assert remote.json()["rate_limit_remaining"] == 48
            assert mock_search.call_count == 1

            tracked = client.get(
                "/api/repositories/search",
                params={"q": "project-search", "source": "tracked"},
            )
            assert tracked.status_code == 200
            assert tracked.json()["total"] == 1
            assert tracked.json()["items"][0]["id"] == 501
    finally:
        _cleanup_temp_db(prev, db_path)


def test_viral_score_global_pagination():
    prev, db_path = _setup_temp_db()
    try:
        # Older push timestamp but much higher stars/viral growth
        older_time = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
        upsert_repository(_raw_repo(201, "org/viral-king", 500, 50, pushed_days_ago=6), synced_at=older_time)
        upsert_repository(_raw_repo(201, "org/viral-king", 5000, 900, pushed_days_ago=6))
        # Newer push timestamp with fewer stars and only 1 snapshot
        upsert_repository(_raw_repo(202, "org/tiny-fresh", 5, 1, pushed_days_ago=0.1))

        client = TestClient(app)
        page1 = client.get("/api/trending", params={"sort_by": "viral", "page": 1, "page_size": 1})
        assert page1.status_code == 200
        assert page1.json()["total"] == 2
        assert page1.json()["total_pages"] == 2
        assert page1.json()["items"][0]["full_name"] == "org/viral-king"
    finally:
        _cleanup_temp_db(prev, db_path)


def test_sync_cache_ttl_and_intelligence_offline_list():
    prev, db_path = _setup_temp_db()
    try:
        client = TestClient(app)
        fake_items = [_raw_repo(301, "acme/cached-repo", 900, 80)]
        with patch(
            "app.routers.trending.GitHubClient.search_trending",
            new=AsyncMock(return_value=(fake_items, {"rate_limit_remaining": 55, "rate_limit_reset": 123})),
        ) as mock_search:
            r1 = client.post("/api/trending/sync", json={"period": "week", "min_stars": 100, "per_page": 20})
            assert r1.status_code == 200
            assert r1.json()["from_cache"] is False
            assert r1.json()["rate_limit_remaining"] == 55
            assert mock_search.call_count == 1

            # Second call within TTL hits cache without calling GitHub
            r2 = client.post("/api/trending/sync", json={"period": "week", "min_stars": 100, "per_page": 20})
            assert r2.status_code == 200
            assert r2.json()["from_cache"] is True
            assert mock_search.call_count == 1

            # force=True bypasses cache
            r3 = client.post(
                "/api/trending/sync",
                json={"period": "week", "min_stars": 100, "per_page": 20, "force": True},
            )
            assert r3.status_code == 200
            assert r3.json()["from_cache"] is False
            assert mock_search.call_count == 2

        # Rate limit error returns 429 and logs failure
        with patch(
            "app.routers.trending.GitHubClient.search_trending",
            new=AsyncMock(side_effect=GitHubAPIError("Rate limit exceeded", status_code=429)),
        ):
            r_err = client.post(
                "/api/trending/sync",
                json={"period": "day", "min_stars": 50, "per_page": 10, "force": True},
            )
            assert r_err.status_code == 429
            logs = client.get("/api/settings/status").json()["recent_sync_logs"]
            assert any(log["status"] == "error" for log in logs)

        # Intelligence validation & mocked analysis + offline list + export markdown
        assert client.get("/api/intelligence/../secret").status_code in (400, 404)
        with (
            patch("app.services.intelligence.GitHubClient.get_readme", new=AsyncMock(return_value="# Cached\nA great local repo.")),
            patch("app.services.intelligence.GitHubClient.get_languages", new=AsyncMock(return_value={"Python": 12000})),
            patch("app.services.intelligence.GitHubClient.get_contents", new=AsyncMock(return_value=[{"name": "README.md"}, {"name": "requirements.txt"}, {"name": "tests"}])),
            patch("app.services.intelligence.GitHubClient.get_raw_file", new=AsyncMock(return_value="fastapi>=0.115.0\n")),
            patch("app.services.intelligence.GitHubClient.get_recent_commits_count", new=AsyncMock(return_value=14)),
            patch("app.services.intelligence.GitHubClient.get_open_prs_count", new=AsyncMock(return_value=3)),
        ):
            intel = client.get("/api/intelligence/ACME/cached-repo")
            assert intel.status_code == 200
            data = intel.json()
            assert data["dependencies"] == ["fastapi"]
            assert data["signals"]["has_tests"] is True
            assert data["recent_commits_count"] == 14

        saved = client.get("/api/intelligence")
        assert saved.status_code == 200
        assert saved.json()[0]["full_name"] == "acme/cached-repo"

        md = client.get("/api/intelligence/acme/cached-repo/export/markdown")
        assert md.status_code == 200
        assert "attachment;" in md.headers.get("content-disposition", "")
        assert "fastapi" in md.text
    finally:
        _cleanup_temp_db(prev, db_path)

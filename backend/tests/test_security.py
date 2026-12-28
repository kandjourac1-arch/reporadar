import json
import os
import sqlite3
import tempfile
import time
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.config import INSECURE_DEFAULT_AUTH_SECRET, settings
from app.db import get_db, init_db
from app.main import app
from app.services.auth import hash_password, validate_auth_configuration
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.repo_store import query_repositories, upsert_repository
from app.services.security import (
    SlidingWindowRateLimiter,
    auth_login_limiter,
    auth_setup_limiter,
    csv_safe,
    escape_md_text,
    get_client_ip,
    reset_all_limiters,
    safe_filename,
    sanitize_http_url,
    validate_service_url,
)
from scripts.backup_db import backup_database, verify_sqlite_file
from scripts.restore_db import restore_database


@contextmanager
def _temp_sec_env(*, auth_required: bool = True, enforce_plans: bool = False):
    saved = {
        "database_path": settings.database_path,
        "auth_required": settings.auth_required,
        "auth_secret": settings.auth_secret,
        "enforce_plans": settings.enforce_plans,
        "billing_provider": settings.billing_provider,
        "stripe_webhook_secret": settings.stripe_webhook_secret,
        "stripe_price_pro": settings.stripe_price_pro,
        "lemon_squeezy_webhook_secret": settings.lemon_squeezy_webhook_secret,
        "lemon_squeezy_variant_pro": settings.lemon_squeezy_variant_pro,
        "github_api_base": settings.github_api_base,
        "trusted_proxies": list(settings.trusted_proxies),
        "max_failed_logins": settings.max_failed_logins,
        "login_lockout_minutes": settings.login_lockout_minutes,
    }
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    settings.database_path = path
    settings.auth_required = auth_required
    settings.auth_secret = "super-strong-test-secret-key-at-least-32-chars"
    settings.enforce_plans = enforce_plans
    settings.billing_provider = "none"
    settings.stripe_webhook_secret = None
    settings.stripe_price_pro = None
    settings.lemon_squeezy_webhook_secret = None
    settings.lemon_squeezy_variant_pro = None
    settings.github_api_base = "https://api.github.com"
    reset_all_limiters()
    init_db()
    try:
        yield path
    finally:
        for k, v in saved.items():
            setattr(settings, k, v)
        reset_all_limiters()
        for suffix in ("", "-wal", "-shm"):
            p = path + suffix
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


def _seed_repo(repo_id: int = 9001, full_name: str = "acme/sec-demo", html_url: str | None = None):
    now = datetime.now(timezone.utc)
    ts = (now - timedelta(hours=2)).isoformat()
    owner, name = full_name.split("/", 1)
    upsert_repository(
        {
            "id": repo_id,
            "full_name": full_name,
            "name": name,
            "owner": {"login": owner},
            "description": "Security demo repo 100%_test",
            "html_url": html_url if html_url is not None else f"https://github.com/{full_name}",
            "language": "Python",
            "topics": ["security"],
            "stargazers_count": 500,
            "forks_count": 50,
            "open_issues_count": 5,
            "watchers_count": 500,
            "license": {"spdx_id": "MIT"},
            "default_branch": "main",
            "created_at": (now - timedelta(days=5)).isoformat(),
            "updated_at": ts,
            "pushed_at": ts,
        }
    )


def _setup_owner(client: TestClient) -> str:
    resp = client.post(
        "/api/auth/setup",
        json={"email": "owner@example.com", "password": "correct-horse-battery"},
    )
    assert resp.status_code == 201
    return client.cookies.get("reporadar_csrf")


def test_auth_required_blocks_all_protected_endpoints():
    with _temp_sec_env(auth_required=True):
        client = TestClient(app)

        assert client.get("/api/health").status_code == 200
        assert client.get("/api/auth/status").status_code == 200

        for method, path, kwargs in [
            ("GET", "/api/dashboard", {}),
            ("GET", "/api/trending", {}),
            ("GET", "/api/trending/languages", {}),
            ("POST", "/api/trending/sync", {"json": {"period": "week"}}),
            ("GET", "/api/trending/1/snapshots", {}),
            ("GET", "/api/intelligence", {}),
            ("GET", "/api/repositories/search?q=fastapi", {}),
            ("GET", "/api/repositories/search-all?q=fastapi", {}),
            ("GET", "/api/repositories/discover?provider=gitlab&q=fastapi", {}),
            ("GET", "/api/intelligence/acme/demo", {}),
            ("GET", "/api/intelligence/acme/demo/export/markdown", {}),
            ("GET", "/api/trends", {}),
            ("POST", "/api/ideas/generate", {"json": {"repo_full_names": ["a/b"]}}),
            ("GET", "/api/collections", {}),
            ("POST", "/api/collections", {"json": {"name": "x"}}),
            ("GET", "/api/digests", {}),
            ("POST", "/api/digests/generate", {"json": {"title": "x"}}),
            ("GET", "/api/billing/plans", {}),
            ("GET", "/api/billing/events", {}),
            ("POST", "/api/billing/checkout", {"json": {"plan": "pro"}}),
            ("POST", "/api/billing/portal", {}),
            ("GET", "/api/settings/status", {}),
            ("GET", "/api/settings/ollama-check", {}),
            ("GET", "/api/settings/export", {}),
            ("POST", "/api/settings/maintenance/purge-snapshots", {"json": {"keep_days": 30}}),
            ("POST", "/api/settings/maintenance/compact", {}),
            ("GET", "/api/auth/me", {}),
            ("POST", "/api/auth/change-password", {"json": {"current_password": "x", "new_password": "y" * 12}}),
        ]:
            resp = client.request(method, path, **kwargs)
            assert resp.status_code == 401, f"Expected 401 for {method} {path}, got {resp.status_code}"


def test_rbac_blocks_regular_user_from_admin_endpoints():
    with _temp_sec_env(auth_required=True):
        owner_client = TestClient(app)
        owner_csrf = _setup_owner(owner_client)
        with get_db() as conn:
            conn.execute(
                "INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, 'user', ?)",
                (
                    "member@example.com",
                    hash_password("member-password-123"),
                    datetime.now(timezone.utc).isoformat(),
                ),
            )

        member = TestClient(app)
        login = member.post(
            "/api/auth/login",
            json={"email": "member@example.com", "password": "member-password-123"},
        )
        assert login.status_code == 200
        assert login.json()["user"]["role"] == "user"
        csrf = member.cookies.get("reporadar_csrf")
        headers = {"X-CSRF-Token": csrf}

        for method, path, kwargs in [
            ("GET", "/api/settings/export", {}),
            ("GET", "/api/settings/ollama-check", {}),
            ("GET", "/api/billing/events", {}),
            ("POST", "/api/settings/maintenance/purge-snapshots", {"json": {"keep_days": 30, "confirm": True}}),
            ("POST", "/api/settings/maintenance/compact", {}),
        ]:
            resp = member.request(method, path, headers=headers, **kwargs)
            assert resp.status_code == 403, f"Expected 403 for {method} {path}, got {resp.status_code}"

        # Non-admin status hides internal Ollama URL & sync error logs.
        status = member.get("/api/settings/status")
        assert status.status_code == 200
        assert status.json()["ollama_url"] == "configured"
        assert status.json()["recent_sync_logs"] == []

        # Non-admin billing overview hides global webhook events.
        plans = member.get("/api/billing/plans")
        assert plans.status_code == 200
        assert plans.json()["recent_events"] == []

        # Owner retains admin access.
        assert owner_client.get("/api/settings/export").status_code == 200
        assert owner_client.get("/api/billing/events").status_code == 200
        assert (
            owner_client.post(
                "/api/settings/maintenance/compact", headers={"X-CSRF-Token": owner_csrf}
            ).status_code
            == 200
        )


def test_single_user_data_model_has_global_uniqueness_without_workspace_columns():
    with _temp_sec_env(auth_required=False):
        _seed_repo()
        client = TestClient(app)
        assert client.post("/api/collections", json={"name": "Shared Name"}).status_code == 201
        assert client.post("/api/collections", json={"name": "Shared Name"}).status_code == 409
        for table in ("collections", "digests", "users", "license_state"):
            with get_db() as conn:
                cols = {str(r["name"]) for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
            assert "workspace_id" not in cols, f"{table} still exposes workspace_id"
            assert "team" not in cols or table == "license_state"


def test_auth_secret_validation_and_cookie_security_flags():
    with _temp_sec_env(auth_required=True):
        settings.auth_secret = INSECURE_DEFAULT_AUTH_SECRET
        with pytest.raises(RuntimeError):
            validate_auth_configuration()
        settings.auth_secret = "too-short"
        with pytest.raises(RuntimeError):
            validate_auth_configuration()
        # Empty secret is allowed: a strong random secret is generated and persisted in app_meta.
        settings.auth_secret = ""
        validate_auth_configuration()
        settings.auth_secret = "super-strong-test-secret-key-at-least-32-chars"
        validate_auth_configuration()
        # Leave AUTH_SECRET empty so the server generates and persists its own pepper.
        settings.auth_secret = ""

        client = TestClient(app)
        resp = client.post(
            "/api/auth/setup",
            json={"email": "owner@example.com", "password": "correct-horse-battery"},
        )
        assert resp.status_code == 201
        set_cookies = resp.headers.get_list("set-cookie")
        session_cookie = next(c for c in set_cookies if c.startswith("reporadar_session="))
        csrf_cookie = next(c for c in set_cookies if c.startswith("reporadar_csrf="))
        assert "HttpOnly" in session_cookie
        assert "SameSite=strict" in session_cookie.lower() or "samesite=strict" in session_cookie.lower()
        assert "HttpOnly" not in csrf_cookie

        # Session token itself is only stored hashed in the database.
        with get_db() as conn:
            row = conn.execute("SELECT token_hash FROM sessions LIMIT 1").fetchone()
            meta = conn.execute("SELECT value FROM app_meta WHERE key = 'auth_secret'").fetchone()
        assert row and row["token_hash"] and not row["token_hash"].startswith("srs_")
        assert meta is not None  # pepper persisted for restart stability


def test_legacy_saas_db_migrates_to_single_user_license_state():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    prev = settings.database_path
    try:
        with closing(sqlite3.connect(path)) as conn:
            conn.executescript(
                """
                CREATE TABLE repositories (
                    id INTEGER PRIMARY KEY, full_name TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                    owner TEXT NOT NULL, description TEXT, html_url TEXT NOT NULL, language TEXT,
                    topics TEXT DEFAULT '[]', stars INTEGER DEFAULT 0, forks INTEGER DEFAULT 0,
                    open_issues INTEGER DEFAULT 0, watchers INTEGER DEFAULT 0, license_name TEXT,
                    default_branch TEXT DEFAULT 'main', created_at TEXT, updated_at TEXT,
                    pushed_at TEXT, last_synced_at TEXT NOT NULL
                );
                CREATE TABLE repo_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL,
                    stars INTEGER NOT NULL, forks INTEGER NOT NULL, open_issues INTEGER NOT NULL,
                    watchers INTEGER NOT NULL, recorded_at TEXT NOT NULL
                );
                CREATE TABLE repo_analyses (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL UNIQUE,
                    report_json TEXT NOT NULL, analyzed_at TEXT NOT NULL
                );
                CREATE TABLE collections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL DEFAULT 'default',
                    name TEXT NOT NULL, description TEXT DEFAULT '', created_at TEXT NOT NULL,
                    UNIQUE(workspace_id, name)
                );
                INSERT INTO collections (id, workspace_id, name, description, created_at) VALUES
                    (1, 'ws_a', 'Roadmap', 'Alice roadmap', '2026-01-01T00:00:00Z'),
                    (2, 'ws_b', 'Roadmap', 'Bob roadmap', '2026-01-02T00:00:00Z'),
                    (3, 'ws_b', 'Other', 'Other col', '2026-01-03T00:00:00Z');
                CREATE TABLE collection_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, collection_id INTEGER NOT NULL,
                    repo_id INTEGER NOT NULL, notes TEXT DEFAULT '', added_at TEXT NOT NULL,
                    UNIQUE(collection_id, repo_id)
                );
                CREATE TABLE sync_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, query TEXT NOT NULL, repos_count INTEGER NOT NULL,
                    status TEXT NOT NULL, error_message TEXT, synced_at TEXT NOT NULL
                );
                CREATE TABLE digests (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL DEFAULT 'default',
                    title TEXT NOT NULL, edition_label TEXT DEFAULT '', output_language TEXT NOT NULL DEFAULT 'fr',
                    payload_json TEXT NOT NULL, created_at TEXT NOT NULL
                );
                INSERT INTO digests (workspace_id, title, payload_json, created_at) VALUES
                    ('ws_a', 'Alice Digest', '{}', '2026-01-01T00:00:00Z'),
                    ('ws_b', 'Bob Digest', '{}', '2026-01-02T00:00:00Z');
                CREATE TABLE users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL DEFAULT 'default',
                    email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'owner', created_at TEXT NOT NULL
                );
                INSERT INTO users (workspace_id, email, password_hash, role, created_at) VALUES
                    ('ws_a', 'alice@example.com', 'old-hash', 'owner', '2026-01-01T00:00:00Z'),
                    ('ws_b', 'bob@example.com', 'old-hash', 'admin', '2026-01-02T00:00:00Z');
                CREATE TABLE workspace_billing (
                    workspace_id TEXT PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free',
                    status TEXT NOT NULL DEFAULT 'free', billing_provider TEXT NOT NULL DEFAULT 'none',
                    customer_email TEXT, external_customer_id TEXT, external_subscription_id TEXT,
                    current_period_end TEXT, cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );
                INSERT INTO workspace_billing (workspace_id, plan, status, billing_provider, customer_email, updated_at) VALUES
                    ('ws_a', 'pro', 'active', 'stripe', 'alice@example.com', '2026-01-01T00:00:00Z'),
                    ('ws_b', 'team', 'trialing', 'lemon_squeezy', 'bob@example.com', '2026-02-01T00:00:00Z');
                """
            )
            conn.commit()
        settings.database_path = path
        init_db()
        with closing(sqlite3.connect(path)) as conn:
            conn.row_factory = sqlite3.Row
            for table in ("collections", "digests", "users"):
                cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
                assert "workspace_id" not in cols
            cols = [
                r["name"]
                for r in conn.execute("PRAGMA table_info(collections)").fetchall()
            ]
            assert "workspace_id" not in cols
            cols = [r["name"] for r in conn.execute("PRAGMA table_info(digests)").fetchall()]
            assert "workspace_id" not in cols
            cols = [r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()]
            assert "workspace_id" not in cols
            assert not conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_billing'"
            ).fetchone()
            collections = conn.execute(
                "SELECT id, name, description FROM collections ORDER BY id"
            ).fetchall()
            assert [(c["id"], c["name"]) for c in collections] == [
                (1, "Roadmap"),
                (2, "Roadmap (2)"),
                (3, "Other"),
            ]
            assert conn.execute("SELECT COUNT(*) FROM digests").fetchone()[0] == 2
            users = conn.execute("SELECT email, role FROM users ORDER BY id").fetchall()
            assert [(u["email"], u["role"]) for u in users] == [
                ("alice@example.com", "owner"),
                ("bob@example.com", "owner"),
            ]
            # The best entitled workspace license (team trial) becomes the local license as Pro trial.
            lic = conn.execute("SELECT plan, status, billing_provider FROM license_state WHERE id = 1").fetchone()
            assert (lic["plan"], lic["status"], lic["billing_provider"]) == (
                "pro",
                "trial",
                "lemon_squeezy",
            )
            versions = {
                int(r["version"])
                for r in conn.execute("SELECT version FROM schema_migrations").fetchall()
            }
            assert {2, 3, 4}.issubset(versions)
            assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        backups = list(Path(path).parent.glob(Path(path).name + ".pre-v2-*.bak"))
        assert backups
        assert verify_sqlite_file(backups[0]) == "ok"
    finally:
        settings.database_path = prev
        for candidate in Path(path).parent.glob(Path(path).name + "*"):
            if candidate.is_file():
                try:
                    candidate.unlink()
                except OSError:
                    pass


def test_settings_export_never_includes_credentials_sessions_or_secrets():
    with _temp_sec_env(auth_required=False):
        _seed_repo()
        secret_pepper = "EXPORT_TEST_PEPPER_DO_NOT_LEAK_1234567890"
        with get_db() as conn:
            conn.execute(
                "INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, 'owner', ?)",
                ("hidden@example.com", "scrypt$salt$SUPER_SECRET_HASH", datetime.now(timezone.utc).isoformat()),
            )
            conn.execute(
                "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 1, ?, ?)",
                ("SESSION_HASH_DO_NOT_LEAK", datetime.now(timezone.utc).isoformat(), datetime.now(timezone.utc).isoformat()),
            )
            conn.execute(
                "INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES ('auth_secret', ?, ?)",
                (secret_pepper, datetime.now(timezone.utc).isoformat()),
            )
        client = TestClient(app)
        resp = client.get("/api/settings/export")
        assert resp.status_code == 200
        assert "no-store" in resp.headers.get("cache-control", "")
        raw = resp.text
        assert secret_pepper not in raw
        assert "SUPER_SECRET_HASH" not in raw
        assert "SESSION_HASH_DO_NOT_LEAK" not in raw
        assert "hidden@example.com" not in raw
        data = resp.json()
        assert data["format"] == "reporadar-export"
        assert set(data["tables"]) == {
            "repositories",
            "repo_snapshots",
            "repo_analyses",
            "collections",
            "collection_items",
            "sync_logs",
            "digests",
            "discovery_cache",
        }
        assert len(data["tables"]["repositories"]) == 1


def test_backup_and_restore_scripts_verify_and_confirm():
    with _temp_sec_env(auth_required=False) as db_path:
        _seed_repo()
        out_dir = Path(db_path).parent / (Path(db_path).name + "-backups")
        backup_file = backup_database(db_path, out_dir)
        assert backup_file.exists()
        assert verify_sqlite_file(backup_file) == "ok"
        with closing(sqlite3.connect(backup_file)) as conn:
            assert conn.execute("SELECT COUNT(*) FROM repositories").fetchone()[0] == 1

        with get_db() as conn:
            conn.execute("DELETE FROM repositories WHERE id = 9001")
        assert query_repositories(search="acme/sec-demo")[0] == []

        # Restore without confirmation is refused.
        with pytest.raises(PermissionError):
            restore_database(backup_file, db_path)

        result = restore_database(backup_file, db_path, confirm=True)
        assert Path(result["restored"]) == Path(db_path).resolve()
        assert result["safety_backup"] and Path(result["safety_backup"]).exists()
        assert verify_sqlite_file(Path(db_path)) == "ok"
        restored, total = query_repositories(search="acme/sec-demo")
        assert total == 1 and restored[0].full_name == "acme/sec-demo"

        for p in out_dir.glob("*"):
            p.unlink()
        try:
            out_dir.rmdir()
        except OSError:
            pass
        for p in Path(db_path).parent.glob(Path(db_path).name + "*.bak"):
            p.unlink()


def test_security_helpers_headers_sanitization_and_proxy_ip():
    with _temp_sec_env(auth_required=False):
        # URL sanitization
        assert sanitize_http_url("https://example.com/ok") == "https://example.com/ok"
        assert sanitize_http_url("javascript:alert(1)") is None
        assert sanitize_http_url("https://user:pass@example.com") is None
        assert sanitize_http_url("https://example.com/a)(b") is None
        assert sanitize_http_url("https://example.com/\r\ninjected") is None

        # Remote service URL requires HTTPS
        assert (
            validate_service_url("http://127.0.0.1:11434", require_https_unless_local=True)
            == "http://127.0.0.1:11434"
        )
        assert validate_service_url("http://api.example.com", require_https_unless_local=True) is None
        settings.github_api_base = "http://remote.example.com"
        with pytest.raises(GitHubAPIError):
            GitHubClient()
        settings.github_api_base = "https://api.github.com"

        # CSV, Markdown, filename sanitization
        assert csv_safe("  =SUM(A1:A2)").startswith("'")
        assert csv_safe("\n=CMD()").startswith("'")
        assert csv_safe("+123").startswith("'")
        assert safe_filename("../../../etc/passwd") == "etc_passwd"
        assert safe_filename("...") == "export"
        assert "\\[evil\\]" in escape_md_text("[evil](https://phish.test)\nline2")

        # Forwarded headers are honored only from configured trusted proxies.
        untrusted = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/",
                "headers": [(b"x-forwarded-for", b"198.51.100.7")],
                "client": ("203.0.113.5", 1234),
            }
        )
        assert get_client_ip(untrusted) == "203.0.113.5"
        trusted = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/",
                "headers": [(b"x-forwarded-for", b"garbage, 198.51.100.7")],
                "client": ("127.0.0.1", 1234),
            }
        )
        assert get_client_ip(trusted) == "198.51.100.7"

        # Unsafe html_url never persisted in repo_store, and LIKE wildcards are escaped
        _seed_repo(9001, "acme/sec-demo")
        _seed_repo(9002, "acme/bad-url", html_url="javascript:alert(1)")
        matches, _ = query_repositories(search="100%_test")
        by_name = {m.full_name: m for m in matches}
        assert "acme/sec-demo" in by_name
        assert by_name["acme/bad-url"].html_url == ""
        no_wildcard, _ = query_repositories(search="100%%")
        assert no_wildcard == []

        # Security headers & HTML export sandbox CSP
        client = TestClient(app)
        health = client.get("/api/health")
        assert health.headers.get("x-content-type-options") == "nosniff"
        assert health.headers.get("x-frame-options") == "DENY"
        assert health.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert health.headers.get("cross-origin-resource-policy") == "same-origin"

        dig = client.post("/api/digests/generate", json={"title": "Sec Digest", "save": True})
        assert dig.status_code == 200
        html_export = client.get(f"/api/digests/{dig.json()['id']}/export/html")
        assert html_export.status_code == 200
        assert "sandbox" in html_export.headers.get("content-security-policy", "")
        assert html_export.headers.get("x-content-type-options") == "nosniff"

        # Rate limiter blocks excess requests
        limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
        limiter.check("k")
        limiter.check("k")
        with pytest.raises(Exception) as exc:
            limiter.check("k")
        assert getattr(exc.value, "status_code", None) == 429

        # Auth endpoints are rate-limited too.
        auth_login_limiter.reset()
        auth_setup_limiter.reset()
        for _ in range(3):
            auth_login_limiter.check("k")
        assert auth_login_limiter.max_requests == 20

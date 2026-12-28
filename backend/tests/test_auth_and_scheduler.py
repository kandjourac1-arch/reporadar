import asyncio
import os
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.config import settings
from app.db import acquire_lease, get_db, init_db, release_lease
from app.main import app
from app.services.repo_store import get_snapshots_for_repo
from app.services.scheduler import AUTO_SYNC_LEASE, run_auto_sync_once
from app.services.security import reset_all_limiters

OWNER_EMAIL = "owner@example.com"
OWNER_PASSWORD = "correct-horse-battery"


@contextmanager
def _temp_auth_env(*, auth_required: bool = True):
    saved = {
        "database_path": settings.database_path,
        "auth_required": settings.auth_required,
        "auth_secret": settings.auth_secret,
        "max_failed_logins": settings.max_failed_logins,
        "login_lockout_minutes": settings.login_lockout_minutes,
        "enforce_plans": settings.enforce_plans,
        "cache_ttl_seconds": settings.cache_ttl_seconds,
    }
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    settings.database_path = path
    settings.auth_required = auth_required
    settings.auth_secret = "test-secret-key-that-is-at-least-32-characters-long"
    settings.enforce_plans = False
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


def _csrf(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("reporadar_csrf")
    assert token
    return {"X-CSRF-Token": token}


def _raw_repo(repo_id: int = 701, full_name: str = "acme/lease-repo") -> dict:
    owner, name = full_name.split("/", 1)
    return {
        "id": repo_id,
        "full_name": full_name,
        "name": name,
        "owner": {"login": owner},
        "description": "Lease test repo",
        "html_url": f"https://github.com/{full_name}",
        "language": "Python",
        "topics": ["lease"],
        "stargazers_count": 120,
        "forks_count": 12,
        "open_issues_count": 1,
        "watchers_count": 120,
        "license": {"spdx_id": "MIT"},
        "default_branch": "main",
        "created_at": "2026-01-01T00:00:00+00:00",
        "updated_at": "2026-01-02T00:00:00+00:00",
        "pushed_at": "2026-01-02T00:00:00+00:00",
    }


def test_local_open_mode_profile_has_no_workspace_concept():
    with _temp_auth_env(auth_required=False):
        client = TestClient(app)
        me = client.get("/api/auth/me")
        assert me.status_code == 200
        body = me.json()
        assert body["email"] == "local@reporadar.local"
        assert body["role"] == "owner"
        assert "workspace_id" not in body
        status = client.get("/api/auth/status").json()
        assert status["auth_required"] is False
        assert status["setup_required"] is False


def test_owner_setup_cookie_session_csrf_and_logout():
    with _temp_auth_env(auth_required=True):
        client = TestClient(app)

        status = client.get("/api/auth/status").json()
        assert status["auth_required"] is True
        assert status["setup_required"] is True
        assert status["authenticated"] is False
        assert client.get("/api/auth/me").status_code == 401

        # Invalid inputs never create an account.
        assert (
            client.post(
                "/api/auth/setup",
                json={"email": "a@.invalid", "password": OWNER_PASSWORD},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/auth/setup",
                json={"email": OWNER_EMAIL, "password": "short"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/auth/setup",
                json={"email": OWNER_EMAIL, "password": "password123"},
            ).status_code
            == 422
        )

        setup = client.post(
            "/api/auth/setup",
            json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD},
        )
        assert setup.status_code == 201
        body = setup.json()
        assert body["user"]["email"] == OWNER_EMAIL
        assert body["user"]["role"] == "owner"
        assert "workspace_id" not in body["user"]
        assert client.cookies.get("reporadar_session")
        assert client.cookies.get("reporadar_csrf")

        # Session cookie authenticates /me without any Authorization header.
        me = client.get("/api/auth/me")
        assert me.status_code == 200
        assert me.json()["email"] == OWNER_EMAIL

        # A second setup attempt is rejected.
        assert (
            client.post(
                "/api/auth/setup",
                json={"email": "other@example.com", "password": OWNER_PASSWORD},
            ).status_code
            == 409
        )

        # Cookie-authenticated mutations require the double-submit CSRF token.
        no_csrf = client.post("/api/collections", json={"name": "No CSRF"})
        assert no_csrf.status_code == 403
        bad_csrf = client.post(
            "/api/collections",
            json={"name": "Bad CSRF"},
            headers={"X-CSRF-Token": "wrong-token"},
        )
        assert bad_csrf.status_code == 403
        cross_origin = client.post(
            "/api/collections",
            json={"name": "Cross origin"},
            headers={"X-CSRF-Token": client.cookies.get("reporadar_csrf"), "Origin": "https://evil.example"},
        )
        assert cross_origin.status_code == 403
        created = client.post(
            "/api/collections",
            json={"name": "With CSRF"},
            headers={**_csrf(client), "Origin": "http://localhost:5173"},
        )
        assert created.status_code == 201

        # Logout requires CSRF and revokes the session.
        assert client.post("/api/auth/logout").status_code == 403
        assert client.post("/api/auth/logout", headers=_csrf(client)).status_code == 200
        assert client.get("/api/auth/me").status_code == 401
        status = client.get("/api/auth/status").json()
        assert status["authenticated"] is False
        assert status["setup_required"] is False


def test_login_lockout_password_change_and_session_revocation():
    with _temp_auth_env(auth_required=True):
        settings.max_failed_logins = 3
        owner = TestClient(app)
        assert (
            owner.post(
                "/api/auth/setup",
                json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD},
            ).status_code
            == 201
        )

        attacker = TestClient(app)
        for _ in range(3):
            bad = attacker.post(
                "/api/auth/login",
                json={"email": OWNER_EMAIL, "password": "wrong-password"},
            )
            assert bad.status_code == 401
        locked = attacker.post(
            "/api/auth/login",
            json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD},
        )
        assert locked.status_code == 429
        assert int(locked.headers.get("retry-after", "0")) >= 1

        # Clear the lockout to continue testing password change.
        with get_db() as conn:
            conn.execute("UPDATE users SET locked_until = NULL, failed_login_attempts = 0")

        second = TestClient(app)
        ok = second.post(
            "/api/auth/login",
            json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD},
        )
        assert ok.status_code == 200
        assert second.get("/api/auth/me").status_code == 200

        # Wrong current password is rejected.
        wrong_change = owner.post(
            "/api/auth/change-password",
            json={"current_password": "not-it", "new_password": "new-strong-password-456"},
            headers=_csrf(owner),
        )
        assert wrong_change.status_code == 401

        change = owner.post(
            "/api/auth/change-password",
            json={"current_password": OWNER_PASSWORD, "new_password": "new-strong-password-456"},
            headers=_csrf(owner),
        )
        assert change.status_code == 200
        # The changing session stays valid; other sessions are revoked.
        assert owner.get("/api/auth/me").status_code == 200
        assert second.get("/api/auth/me").status_code == 401

        # Old password no longer works, new password does.
        fresh = TestClient(app)
        assert (
            fresh.post(
                "/api/auth/login",
                json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD},
            ).status_code
            == 401
        )
        assert (
            fresh.post(
                "/api/auth/login",
                json={"email": OWNER_EMAIL, "password": "new-strong-password-456"},
            ).status_code
            == 200
        )


def test_bearer_token_validation_and_tampering():
    with _temp_auth_env(auth_required=True):
        client = TestClient(app)
        setup = client.post(
            "/api/auth/setup",
            json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD},
        )
        assert setup.status_code == 201
        token = setup.json()["access_token"]
        assert token.startswith("srs_")

        # Bearer still works for non-browser clients (e.g. local scripts).
        bearer_client = TestClient(app)
        assert bearer_client.get("/api/auth/me").status_code == 401
        ok = bearer_client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert ok.status_code == 200
        assert ok.json()["email"] == OWNER_EMAIL

        # Tampered, forged JWT-like and oversized tokens are rejected.
        tampered = token[:-4] + "AAAA"
        assert (
            bearer_client.get(
                "/api/auth/me", headers={"Authorization": f"Bearer {tampered}"}
            ).status_code
            == 401
        )
        forged = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature"
        assert (
            bearer_client.get(
                "/api/auth/me", headers={"Authorization": f"Bearer {forged}"}
            ).status_code
            == 401
        )
        assert (
            bearer_client.get(
                "/api/auth/me", headers={"Authorization": "Bearer " + "a" * 5000}
            ).status_code
            == 401
        )


def test_scheduler_lease_prevents_concurrent_auto_sync_and_batches_upserts():
    with _temp_auth_env(auth_required=False):
        item = _raw_repo()
        mock_search = AsyncMock(return_value=([item], {"rate_limit_remaining": 50}))

        # Another worker holds the lease: this worker skips without calling GitHub.
        assert acquire_lease(AUTO_SYNC_LEASE, "other-worker", 120) is True
        with patch("app.services.scheduler.GitHubClient.search_trending", new=mock_search):
            assert asyncio.run(run_auto_sync_once()) == 0
        assert mock_search.call_count == 0
        release_lease(AUTO_SYNC_LEASE, "other-worker")

        # Lease released: this worker runs once, upserts, and releases the lease.
        with patch("app.services.scheduler.GitHubClient.search_trending", new=mock_search):
            assert asyncio.run(run_auto_sync_once()) == 1
        assert mock_search.call_count == 1
        assert len(get_snapshots_for_repo(701)) == 1
        with closing(sqlite3.connect(settings.database_path)) as conn:
            row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (f"lease:{AUTO_SYNC_LEASE}",)).fetchone()
        assert row is None

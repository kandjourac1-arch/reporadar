import base64
import hashlib
import hmac
import json
import os
import sqlite3
import tempfile
import time
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.config import INSECURE_DEFAULT_AUTH_SECRET, settings
from app.db import init_db
from app.main import app
from app.services.auth import validate_auth_configuration
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.repo_store import query_repositories, upsert_repository
from app.services.security import (
    SlidingWindowRateLimiter,
    auth_login_limiter,
    auth_register_limiter,
    csv_safe,
    escape_md_text,
    safe_filename,
    sanitize_http_url,
    sync_force_limiter,
    validate_service_url,
)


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
        "stripe_price_team": settings.stripe_price_team,
        "lemon_squeezy_webhook_secret": settings.lemon_squeezy_webhook_secret,
        "lemon_squeezy_variant_pro": settings.lemon_squeezy_variant_pro,
        "lemon_squeezy_variant_team": settings.lemon_squeezy_variant_team,
        "github_api_base": settings.github_api_base,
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
    settings.stripe_price_team = None
    settings.lemon_squeezy_webhook_secret = None
    settings.lemon_squeezy_variant_pro = None
    settings.lemon_squeezy_variant_team = None
    auth_login_limiter.reset()
    auth_register_limiter.reset()
    sync_force_limiter.reset()
    init_db()
    try:
        yield path
    finally:
        for k, v in saved.items():
            setattr(settings, k, v)
        auth_login_limiter.reset()
        auth_register_limiter.reset()
        sync_force_limiter.reset()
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


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _forge_token(header: dict, payload: dict, secret: str) -> str:
    h = _b64u(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p = _b64u(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(secret.encode("utf-8"), f"{h}.{p}".encode("ascii"), hashlib.sha256).digest()
    return f"{h}.{p}.{_b64u(sig)}"


def _stripe_sig(payload: bytes, secret: str) -> str:
    ts = str(int(time.time()))
    digest = hmac.new(secret.encode("utf-8"), f"{ts}.".encode("utf-8") + payload, hashlib.sha256).hexdigest()
    return f"t={ts},v1={digest}"


def _lemon_sig(payload: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()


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
            ("POST", "/api/billing/plan/simulate", {"json": {"plan": "pro"}}),
            ("GET", "/api/settings/status", {}),
            ("GET", "/api/settings/ollama-check", {}),
            ("POST", "/api/settings/maintenance/purge-snapshots", {"json": {"keep_days": 30}}),
            ("GET", "/api/settings/backup", {}),
            ("GET", "/api/auth/me", {}),
        ]:
            resp = client.request(method, path, **kwargs)
            assert resp.status_code == 401, f"Expected 401 for {method} {path}, got {resp.status_code}"


def test_rbac_blocks_regular_user_from_admin_endpoints():
    with _temp_sec_env(auth_required=True):
        client = TestClient(app)
        reg = client.post(
            "/api/auth/register",
            json={"email": "user@example.com", "password": "strongpassword123"},
        )
        assert reg.status_code == 201
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        for method, path, kwargs in [
            ("GET", "/api/settings/backup", {}),
            ("GET", "/api/settings/ollama-check", {}),
            ("POST", "/api/settings/maintenance/purge-snapshots", {"json": {"keep_days": 30}}),
            ("GET", "/api/billing/events", {}),
            ("POST", "/api/billing/plan/simulate", {"json": {"plan": "team"}}),
        ]:
            resp = client.request(method, path, headers=headers, **kwargs)
            assert resp.status_code == 403, f"Expected 403 for {method} {path}, got {resp.status_code}"

        # Non-admin status hides internal Ollama URL & sync error logs
        status = client.get("/api/settings/status", headers=headers)
        assert status.status_code == 200
        assert status.json()["ollama_url"] == "configured"
        assert status.json()["recent_sync_logs"] == []

        # Non-admin billing overview hides global webhook events
        plans = client.get("/api/billing/plans", headers=headers)
        assert plans.status_code == 200
        assert plans.json()["recent_events"] == []


def test_cross_workspace_tenant_isolation():
    with _temp_sec_env(auth_required=True, enforce_plans=True):
        _seed_repo()
        client = TestClient(app)

        tok_a = client.post(
            "/api/auth/register",
            json={"email": "alice@example.com", "password": "strongpassword123"},
        ).json()["access_token"]
        tok_b = client.post(
            "/api/auth/register",
            json={"email": "bob@example.com", "password": "strongpassword123"},
        ).json()["access_token"]
        ha = {"Authorization": f"Bearer {tok_a}"}
        hb = {"Authorization": f"Bearer {tok_b}"}

        # Both workspaces can create a collection with the same name
        ca = client.post("/api/collections", json={"name": "Shared Name"}, headers=ha)
        cb = client.post("/api/collections", json={"name": "Shared Name"}, headers=hb)
        assert ca.status_code == 201 and cb.status_code == 201
        cid_a = ca.json()["id"]

        assert client.post(f"/api/collections/{cid_a}/items", json={"repo_id": 9001, "notes": "secret"}, headers=ha).status_code == 201

        # Bob cannot read, modify, delete, export, or build a digest from Alice's collection
        assert client.get("/api/collections", headers=hb).json()[0]["id"] != cid_a
        assert client.post(f"/api/collections/{cid_a}/items", json={"repo_id": 9001, "notes": "pwn"}, headers=hb).status_code == 404
        assert client.delete(f"/api/collections/{cid_a}/items/9001", headers=hb).status_code == 404
        assert client.delete(f"/api/collections/{cid_a}", headers=hb).status_code == 404
        assert client.get(f"/api/collections/{cid_a}/export/markdown", headers=hb).status_code == 404
        assert client.get(f"/api/collections/{cid_a}/export/json", headers=hb).status_code == 404
        assert client.post("/api/digests/generate", json={"title": "Steal", "collection_id": cid_a}, headers=hb).status_code == 404

        # Alice creates a digest; Bob cannot view, export, or delete it
        da = client.post("/api/digests/generate", json={"title": "Alice Issue", "collection_id": cid_a, "save": True}, headers=ha)
        assert da.status_code == 200
        did_a = da.json()["id"]
        assert client.get("/api/digests", headers=hb).json() == []
        assert client.get(f"/api/digests/{did_a}", headers=hb).status_code == 404
        assert client.get(f"/api/digests/{did_a}/export/markdown", headers=hb).status_code == 404
        assert client.delete(f"/api/digests/{did_a}", headers=hb).status_code == 404


def test_weak_auth_secret_and_jwt_tampering_rejected():
    with _temp_sec_env(auth_required=True):
        settings.auth_secret = INSECURE_DEFAULT_AUTH_SECRET
        with pytest.raises(RuntimeError):
            validate_auth_configuration()

        settings.auth_secret = "too-short"
        with pytest.raises(RuntimeError):
            validate_auth_configuration()

        settings.auth_secret = "super-strong-test-secret-key-at-least-32-chars"
        validate_auth_configuration()

        client = TestClient(app)
        reg = client.post(
            "/api/auth/register",
            json={"email": "jwt@example.com", "password": "strongpassword123"},
        )
        assert reg.status_code == 201
        uid = str(reg.json()["user"]["id"])
        now = int(time.time())

        # Wrong alg
        bad_alg = _forge_token(
            {"alg": "none", "typ": "JWT"},
            {"sub": uid, "iat": now, "exp": now + 3600},
            settings.auth_secret,
        )
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {bad_alg}"}).status_code == 401

        # Non-numeric sub
        bad_sub = _forge_token(
            {"alg": "HS256", "typ": "JWT"},
            {"sub": "admin", "iat": now, "exp": now + 3600},
            settings.auth_secret,
        )
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {bad_sub}"}).status_code == 401

        # Future iat
        future_iat = _forge_token(
            {"alg": "HS256", "typ": "JWT"},
            {"sub": uid, "iat": now + 3600, "exp": now + 7200},
            settings.auth_secret,
        )
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {future_iat}"}).status_code == 401

        # Oversized token
        huge = "a" * 5000
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {huge}"}).status_code == 401

        # Default secret fails closed with 500 even after startup
        settings.auth_secret = INSECURE_DEFAULT_AUTH_SECRET
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {reg.json()['access_token']}"}).status_code == 500


def test_webhook_size_limit_workspace_routing_and_fail_closed_pricing():
    with _temp_sec_env(auth_required=True, enforce_plans=True):
        settings.billing_provider = "stripe"
        settings.stripe_webhook_secret = "whsec_test_123456"
        settings.stripe_price_pro = "price_pro_real"
        settings.stripe_price_team = "price_team_real"
        client = TestClient(app)

        reg = client.post(
            "/api/auth/register",
            json={"email": "buyer@example.com", "password": "strongpassword123"},
        ).json()
        ws_id = reg["user"]["workspace_id"]
        headers = {"Authorization": f"Bearer {reg['access_token']}"}

        # Oversized webhook payload rejected with 413
        big = b"x" * (settings.webhook_max_body_bytes + 10)
        assert client.post("/api/billing/webhooks/stripe", content=big).status_code == 413

        # Unknown price_id fails closed to free even if metadata claims team
        unknown_price = json.dumps(
            {
                "id": "evt_unknown_price",
                "type": "customer.subscription.created",
                "data": {
                    "object": {
                        "id": "sub_x",
                        "customer": "cus_x",
                        "status": "active",
                        "metadata": {"plan": "team", "workspace_id": ws_id},
                        "items": {"data": [{"price": {"id": "price_fake"}}]},
                    }
                },
            }
        ).encode("utf-8")
        r1 = client.post(
            "/api/billing/webhooks/stripe",
            content=unknown_price,
            headers={"Stripe-Signature": _stripe_sig(unknown_price, "whsec_test_123456")},
        )
        assert r1.status_code == 200
        assert client.get("/api/billing/plans", headers=headers).json()["subscription"]["plan"] == "free"

        # Known price_id upgrades only the targeted workspace
        real_team = json.dumps(
            {
                "id": "evt_real_team",
                "type": "customer.subscription.updated",
                "data": {
                    "object": {
                        "id": "sub_x",
                        "customer": "cus_x",
                        "status": "active",
                        "metadata": {"plan": "free", "workspace_id": ws_id},
                        "items": {"data": [{"price": {"id": "price_team_real"}}]},
                    }
                },
            }
        ).encode("utf-8")
        r2 = client.post(
            "/api/billing/webhooks/stripe",
            content=real_team,
            headers={"Stripe-Signature": _stripe_sig(real_team, "whsec_test_123456")},
        )
        assert r2.status_code == 200
        assert client.get("/api/billing/plans", headers=headers).json()["subscription"]["plan"] == "team"

        # Lemon Squeezy unknown variant also fails closed to free
        settings.lemon_squeezy_webhook_secret = "ls_secret_test"
        settings.lemon_squeezy_variant_pro = "111"
        settings.lemon_squeezy_variant_team = "222"
        ls_unknown = json.dumps(
            {
                "meta": {
                    "event_name": "subscription_created",
                    "webhook_id": "wh_bad_var",
                    "custom_data": {"plan": "team", "workspace_id": ws_id},
                },
                "data": {"id": "ls_1", "attributes": {"variant_id": 9999, "status": "active"}},
            }
        ).encode("utf-8")
        r3 = client.post(
            "/api/billing/webhooks/lemon-squeezy",
            content=ls_unknown,
            headers={"X-Signature": _lemon_sig(ls_unknown, "ls_secret_test")},
        )
        assert r3.status_code == 200
        assert client.get("/api/billing/plans", headers=headers).json()["subscription"]["plan"] == "free"


def test_legacy_db_migration_adds_workspace_id():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    prev = settings.database_path
    try:
        with closing(sqlite3.connect(path)) as conn:
            conn.executescript(
                """
                CREATE TABLE collections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    description TEXT DEFAULT '',
                    created_at TEXT NOT NULL
                );
                INSERT INTO collections (name, description, created_at)
                VALUES ('Legacy', 'Old col', '2026-01-01T00:00:00Z');
                CREATE TABLE digests (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    edition_label TEXT DEFAULT '',
                    output_language TEXT NOT NULL DEFAULT 'fr',
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                INSERT INTO digests (title, payload_json, created_at)
                VALUES ('Legacy Digest', '{}', '2026-01-01T00:00:00Z');
                """
            )
            conn.commit()
        settings.database_path = path
        init_db()
        with closing(sqlite3.connect(path)) as conn:
            col = conn.execute("SELECT name, workspace_id FROM collections").fetchone()
            dig = conn.execute("SELECT title, workspace_id FROM digests").fetchone()
            assert col == ("Legacy", "default")
            assert dig == ("Legacy Digest", "default")
    finally:
        settings.database_path = prev
        for suffix in ("", "-wal", "-shm"):
            p = path + suffix
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


def test_security_helpers_headers_and_sanitization():
    with _temp_sec_env(auth_required=False):
        # URL sanitization
        assert sanitize_http_url("https://example.com/ok") == "https://example.com/ok"
        assert sanitize_http_url("javascript:alert(1)") is None
        assert sanitize_http_url("https://user:pass@example.com") is None
        assert sanitize_http_url("https://example.com/a)(b") is None
        assert sanitize_http_url("https://example.com/\r\ninjected") is None

        # Remote service URL requires HTTPS
        assert validate_service_url("http://127.0.0.1:11434", require_https_unless_local=True) == "http://127.0.0.1:11434"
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

        bad_email = client.post(
            "/api/auth/register",
            json={"email": "a@.invalid", "password": "strongpassword123"},
        )
        assert bad_email.status_code == 422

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

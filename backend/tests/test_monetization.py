import hashlib
import hmac
import json
import os
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import settings
from app.db import init_db
from app.main import app
from app.services.repo_store import upsert_repository


@contextmanager
def _temp_env():
    saved = {
        "database_path": settings.database_path,
        "enforce_plans": settings.enforce_plans,
        "billing_provider": settings.billing_provider,
        "stripe_webhook_secret": settings.stripe_webhook_secret,
        "stripe_price_pro": settings.stripe_price_pro,
        "stripe_price_team": settings.stripe_price_team,
        "lemon_squeezy_webhook_secret": settings.lemon_squeezy_webhook_secret,
        "lemon_squeezy_variant_pro": settings.lemon_squeezy_variant_pro,
        "lemon_squeezy_variant_team": settings.lemon_squeezy_variant_team,
    }
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    settings.database_path = path
    settings.enforce_plans = False
    settings.billing_provider = "none"
    settings.stripe_webhook_secret = None
    settings.stripe_price_pro = None
    settings.stripe_price_team = None
    settings.lemon_squeezy_webhook_secret = None
    settings.lemon_squeezy_variant_pro = None
    settings.lemon_squeezy_variant_team = None
    init_db()
    try:
        yield
    finally:
        for k, v in saved.items():
            setattr(settings, k, v)
        for suffix in ("", "-wal", "-shm"):
            p = path + suffix
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


def _seed_repos():
    now = datetime.now(timezone.utc)
    pushed = (now - timedelta(hours=6)).isoformat()
    created = (now - timedelta(days=10)).isoformat()
    upsert_repository(
        {
            "id": 501,
            "full_name": "acme/agent-studio",
            "name": "agent-studio",
            "owner": {"login": "acme"},
            "description": "Build <script>alert(1)</script> autonomous AI agents quickly",
            "html_url": "https://github.com/acme/agent-studio",
            "language": "Python",
            "topics": ["agent", "llm"],
            "stargazers_count": 2400,
            "forks_count": 310,
            "open_issues_count": 14,
            "watchers_count": 2400,
            "license": {"spdx_id": "MIT"},
            "default_branch": "main",
            "created_at": created,
            "updated_at": pushed,
            "pushed_at": pushed,
        }
    )
    upsert_repository(
        {
            "id": 502,
            "full_name": "acme/fast-sql",
            "name": "fast-sql",
            "owner": {"login": "acme"},
            "description": "Embedded SQLite toolkit in Rust",
            "html_url": "https://github.com/acme/fast-sql",
            "language": "Rust",
            "topics": ["rust", "sqlite"],
            "stargazers_count": 900,
            "forks_count": 85,
            "open_issues_count": 5,
            "watchers_count": 900,
            "license": {"spdx_id": "Apache-2.0"},
            "default_branch": "main",
            "created_at": created,
            "updated_at": pushed,
            "pushed_at": pushed,
        }
    )


def _stripe_sig(payload: bytes, secret: str, ts: int | None = None) -> str:
    timestamp = str(int(time.time()) if ts is None else ts)
    digest = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.".encode("utf-8") + payload,
        hashlib.sha256,
    ).hexdigest()
    return f"t={timestamp},v1={digest}"


def _lemon_sig(payload: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()


def test_digest_generation_escaping_and_exports():
    with _temp_env():
        _seed_repos()
        client = TestClient(app)

        resp = client.post(
            "/api/digests/generate",
            json={
                "title": "Tech Pulse #1",
                "edition_label": "Semaine 52",
                "output_language": "fr",
                "top_n": 5,
                "sponsor_label": "Acme Cloud",
                "sponsor_url": "javascript:alert(1)",
                "cta_text": "Passer Pro",
                "cta_url": "https://example.com/pro",
                "save": True,
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] is not None
        assert data["locked_formats"] == []
        assert "Tech Pulse #1" in data["markdown"]
        assert "https://example.com/pro" in data["markdown"]
        assert "javascript:alert(1)" not in data["markdown"]
        assert "javascript:alert(1)" not in data["html"]
        assert "<script>alert(1)</script>" not in data["html"]
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in data["html"]
        assert len(data["x_thread"]) == 4  # hook + 2 repos + outro
        assert all(len(tweet) <= 280 for tweet in data["x_thread"])
        assert "acme/agent-studio" in data["linkedin_post"]

        digest_id = data["id"]
        assert len(client.get("/api/digests").json()) == 1
        assert client.get(f"/api/digests/{digest_id}").status_code == 200
        assert client.get(f"/api/digests/{digest_id}/export/markdown").status_code == 200
        assert client.get(f"/api/digests/{digest_id}/export/html").status_code == 200
        assert client.get(f"/api/digests/{digest_id}/export/txt").status_code == 200
        assert client.get(f"/api/digests/{digest_id}/export/json").status_code == 200
        assert client.get(f"/api/digests/{digest_id}/export/pdf").status_code == 400

        assert client.delete(f"/api/digests/{digest_id}").status_code == 200
        assert client.get(f"/api/digests/{digest_id}").status_code == 404


def test_saas_plan_enforcement_and_limits():
    with _temp_env():
        _seed_repos()
        settings.enforce_plans = True
        settings.billing_provider = "none"
        client = TestClient(app)

        # Free plan locks HTML & LinkedIn formats
        digest = client.post(
            "/api/digests/generate",
            json={"title": "Free Issue", "top_n": 5, "save": True},
        )
        assert digest.status_code == 200
        body = digest.json()
        assert "html" in body["locked_formats"]
        assert "linkedin" in body["locked_formats"]
        assert body["html"] == ""
        assert body["linkedin_post"] == ""

        # Sponsor branding blocked on Free plan (HTTP 402)
        branded = client.post(
            "/api/digests/generate",
            json={"title": "Branded", "sponsor_label": "Sponsor X"},
        )
        assert branded.status_code == 402

        # HTML export blocked on Free plan
        assert client.get(f"/api/digests/{body['id']}/export/html").status_code == 402

        # Collection limit (3 on Free) and CSV export gate
        c1 = client.post("/api/collections", json={"name": "C1"})
        c2 = client.post("/api/collections", json={"name": "C2"})
        c3 = client.post("/api/collections", json={"name": "C3"})
        assert c1.status_code == 201 and c2.status_code == 201 and c3.status_code == 201
        assert client.post("/api/collections", json={"name": "C4"}).status_code == 402
        assert client.get(f"/api/collections/{c1.json()['id']}/export/csv").status_code == 402

        # Preview upgrade to Pro unlocks features & raises limits
        sim = client.post("/api/billing/plan/simulate", json={"plan": "pro"})
        assert sim.status_code == 200
        assert sim.json()["plan"] == "pro"
        assert client.post("/api/collections", json={"name": "C4"}).status_code == 201
        assert client.get(f"/api/collections/{c1.json()['id']}/export/csv").status_code == 200


def test_stripe_webhook_verification_and_idempotency():
    with _temp_env():
        settings.enforce_plans = True
        settings.billing_provider = "stripe"
        settings.stripe_webhook_secret = "whsec_test_secret_123"
        settings.stripe_price_pro = "price_pro_123"
        client = TestClient(app)

        # Simulation disabled when live provider + enforcement active
        assert client.post("/api/billing/plan/simulate", json={"plan": "team"}).status_code == 403

        event_payload = json.dumps(
            {
                "id": "evt_stripe_001",
                "type": "customer.subscription.created",
                "data": {
                    "object": {
                        "id": "sub_123",
                        "customer": "cus_123",
                        "status": "active",
                        "current_period_end": int(time.time()) + 86400 * 30,
                        "items": {"data": [{"price": {"id": "price_pro_123"}}]},
                    }
                },
            }
        ).encode("utf-8")

        # Invalid signature -> 400
        bad = client.post(
            "/api/billing/webhooks/stripe",
            content=event_payload,
            headers={"Stripe-Signature": "t=123,v1=deadbeef"},
        )
        assert bad.status_code == 400

        # Expired timestamp -> 400
        expired = client.post(
            "/api/billing/webhooks/stripe",
            content=event_payload,
            headers={"Stripe-Signature": _stripe_sig(event_payload, "whsec_test_secret_123", ts=int(time.time()) - 999)},
        )
        assert expired.status_code == 400

        # Valid signature -> upgrades to Pro
        valid_sig = _stripe_sig(event_payload, "whsec_test_secret_123")
        ok = client.post(
            "/api/billing/webhooks/stripe",
            content=event_payload,
            headers={"Stripe-Signature": valid_sig},
        )
        assert ok.status_code == 200
        assert ok.json()["status"] == "ok"
        assert client.get("/api/billing/plans").json()["subscription"]["plan"] == "pro"

        # Duplicate event -> idempotent duplicate response
        dup = client.post(
            "/api/billing/webhooks/stripe",
            content=event_payload,
            headers={"Stripe-Signature": valid_sig},
        )
        assert dup.status_code == 200
        assert dup.json()["status"] == "duplicate"

        # Subscription deleted -> downgrades to Free
        del_payload = json.dumps(
            {
                "id": "evt_stripe_002",
                "type": "customer.subscription.deleted",
                "data": {"object": {"id": "sub_123", "customer": "cus_123"}},
            }
        ).encode("utf-8")
        deleted = client.post(
            "/api/billing/webhooks/stripe",
            content=del_payload,
            headers={"Stripe-Signature": _stripe_sig(del_payload, "whsec_test_secret_123")},
        )
        assert deleted.status_code == 200
        assert client.get("/api/billing/plans").json()["subscription"]["plan"] == "free"


def test_lemon_squeezy_webhook_verification():
    with _temp_env():
        client = TestClient(app)
        # Missing secret fails closed (503)
        missing = client.post("/api/billing/webhooks/lemon-squeezy", content=b"{}")
        assert missing.status_code == 503

        settings.enforce_plans = True
        settings.billing_provider = "lemon_squeezy"
        settings.lemon_squeezy_webhook_secret = "ls_secret_abc"
        settings.lemon_squeezy_variant_team = "9988"

        payload = json.dumps(
            {
                "meta": {"event_name": "subscription_created", "webhook_id": "wh_ls_001"},
                "data": {
                    "id": "ls_sub_1",
                    "attributes": {
                        "variant_id": 9988,
                        "status": "active",
                        "user_email": "buyer@example.com",
                        "customer_id": 42,
                    },
                },
            }
        ).encode("utf-8")

        assert client.post(
            "/api/billing/webhooks/lemon-squeezy",
            content=payload,
            headers={"X-Signature": "invalid"},
        ).status_code == 400

        ok = client.post(
            "/api/billing/webhooks/lemon-squeezy",
            content=payload,
            headers={"X-Signature": _lemon_sig(payload, "ls_secret_abc")},
        )
        assert ok.status_code == 200
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["plan"] == "team"
        assert overview["subscription"]["customer_email"] == "buyer@example.com"
        assert overview["effective_features"]["api_access"] is True
        assert overview["stripe_webhook_configured"] is False
        assert overview["lemon_squeezy_webhook_configured"] is True

        # Cancelled event -> downgrades to free
        cancel_payload = json.dumps(
            {
                "meta": {"event_name": "subscription_cancelled", "webhook_id": "wh_ls_002"},
                "data": {"id": "ls_sub_1", "attributes": {"customer_id": 42}},
            }
        ).encode("utf-8")
        assert client.post(
            "/api/billing/webhooks/lemon-squeezy",
            content=cancel_payload,
            headers={"X-Signature": _lemon_sig(cancel_payload, "ls_secret_abc")},
        ).status_code == 200
        assert client.get("/api/billing/plans").json()["subscription"]["plan"] == "free"

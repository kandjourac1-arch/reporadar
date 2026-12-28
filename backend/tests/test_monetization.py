import hashlib
import hmac
import json
import os
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import settings
from app.db import get_db, init_db
from app.main import app
from app.services.repo_store import upsert_repository
from app.services.security import reset_all_limiters


@contextmanager
def _temp_env():
    saved = {
        "database_path": settings.database_path,
        "auth_required": settings.auth_required,
        "enforce_plans": settings.enforce_plans,
        "billing_provider": settings.billing_provider,
        "stripe_webhook_secret": settings.stripe_webhook_secret,
        "stripe_secret_key": settings.stripe_secret_key,
        "stripe_price_pro": settings.stripe_price_pro,
        "lemon_squeezy_webhook_secret": settings.lemon_squeezy_webhook_secret,
        "lemon_squeezy_variant_pro": settings.lemon_squeezy_variant_pro,
        "lemon_squeezy_store_slug": settings.lemon_squeezy_store_slug,
        "checkout_url_pro": settings.checkout_url_pro,
        "billing_portal_url": settings.billing_portal_url,
    }
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    settings.database_path = path
    settings.auth_required = False
    settings.enforce_plans = False
    settings.billing_provider = "none"
    settings.stripe_webhook_secret = None
    settings.stripe_secret_key = None
    settings.stripe_price_pro = None
    settings.lemon_squeezy_webhook_secret = None
    settings.lemon_squeezy_variant_pro = None
    settings.lemon_squeezy_store_slug = None
    settings.checkout_url_pro = None
    settings.billing_portal_url = None
    reset_all_limiters()
    init_db()
    try:
        yield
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


def _iso(offset_seconds: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=offset_seconds)).isoformat()


def _post_stripe(client: TestClient, event: dict, secret: str = "whsec_test_secret_123"):
    payload = json.dumps(event).encode("utf-8")
    return client.post(
        "/api/billing/webhooks/stripe",
        content=payload,
        headers={"Stripe-Signature": _stripe_sig(payload, secret)},
    )


def _post_lemon(client: TestClient, body: dict, secret: str = "ls_secret_abc"):
    payload = json.dumps(body).encode("utf-8")
    return client.post(
        "/api/billing/webhooks/lemon-squeezy",
        content=payload,
        headers={"X-Signature": _lemon_sig(payload, secret)},
    )


def _stripe_sub_event(
    event_id: str,
    event_type: str,
    *,
    created: int,
    price_id: str = "price_pro_123",
    status: str = "active",
    sub_id: str = "sub_123",
    metadata: dict | None = None,
) -> dict:
    obj = {
        "id": sub_id,
        "customer": "cus_123",
        "status": status,
        "current_period_end": int(time.time()) + 86400 * 30,
        "metadata": metadata or {},
        "items": {"data": [{"price": {"id": price_id}}]},
    }
    return {"id": event_id, "type": event_type, "created": created, "data": {"object": obj}}


def test_digest_generation_escaping_and_exports():
    with _temp_env():
        _seed_repos()
        client = TestClient(app)

        resp = client.post(
            "/api/digests/generate",
            json={
                "title": "Tech Pulse [x](https://phish.test)",
                "edition_label": "*Semaine 52*",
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
        # Markdown escaping neutralizes link/emphasis injection from user-controlled fields.
        assert r"Tech Pulse \[x\]\(https://phish\.test\)" in data["markdown"]
        assert "[x](https://phish.test)" not in data["markdown"]
        assert r"\*Semaine 52\*" in data["markdown"]
        assert "\\<script\\>" in data["markdown"]
        assert "<script>alert(1)</script>" not in data["markdown"]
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


def test_plan_enforcement_and_webhook_driven_upgrade():
    with _temp_env():
        _seed_repos()
        settings.enforce_plans = True
        settings.billing_provider = "none"
        client = TestClient(app)

        # Free plan locks HTML & LinkedIn formats.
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

        # Sponsor branding blocked on Free plan (HTTP 402).
        branded = client.post(
            "/api/digests/generate",
            json={"title": "Branded", "sponsor_label": "Sponsor X"},
        )
        assert branded.status_code == 402

        # HTML export blocked on Free plan.
        assert client.get(f"/api/digests/{body['id']}/export/html").status_code == 402

        # Collection limit (3 on Free) and CSV export gate.
        collections = [
            client.post("/api/collections", json={"name": f"C{i}"}) for i in range(1, 5)
        ]
        assert [c.status_code for c in collections[:3]] == [201, 201, 201]
        assert collections[3].status_code == 402
        c1_id = collections[0].json()["id"]
        assert client.get(f"/api/collections/{c1_id}/export/csv").status_code == 402

        # There is no simulation endpoint: license changes only via verified provider webhooks.
        assert client.post("/api/billing/plan/simulate", json={"plan": "pro"}).status_code == 404
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["plan"] == "free"
        assert [p["key"] for p in overview["plans"]] == ["free", "pro"]

        settings.billing_provider = "stripe"
        settings.stripe_webhook_secret = "whsec_test_secret_123"
        settings.stripe_price_pro = "price_pro_123"
        upgraded = _post_stripe(
            client,
            _stripe_sub_event(
                "evt_upgrade", "customer.subscription.created", created=int(time.time())
            ),
        )
        assert upgraded.status_code == 200
        assert upgraded.json()["status"] == "ok"
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["plan"] == "pro"
        assert overview["subscription"]["effective_plan"] == "pro"
        assert overview["effective_features"]["html_newsletter"] is True
        assert overview["effective_limits"]["max_collections"] == 50

        # Pro unlocks higher limits and gated features.
        assert client.post("/api/collections", json={"name": "C4"}).status_code == 201
        assert client.get(f"/api/collections/{c1_id}/export/csv").status_code == 200
        assert (
            client.post(
                "/api/digests/generate",
                json={"title": "Branded Pro", "sponsor_label": "Sponsor X"},
            ).status_code
            == 200
        )


def test_stripe_webhook_verification_idempotency_ordering_and_refund():
    with _temp_env():
        settings.enforce_plans = True
        settings.billing_provider = "stripe"
        client = TestClient(app)

        # Missing secret fails closed.
        assert client.post("/api/billing/webhooks/stripe", content=b"{}").status_code == 503

        settings.stripe_webhook_secret = "whsec_test_secret_123"
        settings.stripe_price_pro = "price_pro_123"

        sample = _stripe_sub_event("evt_sig", "customer.subscription.created", created=int(time.time()))
        payload = json.dumps(sample).encode("utf-8")

        # Oversized webhook payload rejected with 413.
        big = b"x" * (settings.webhook_max_body_bytes + 10)
        assert client.post("/api/billing/webhooks/stripe", content=big).status_code == 413
        # Invalid signature / expired timestamp / malformed JSON rejected.
        assert (
            client.post(
                "/api/billing/webhooks/stripe",
                content=payload,
                headers={"Stripe-Signature": "t=123,v1=deadbeef"},
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/billing/webhooks/stripe",
                content=payload,
                headers={
                    "Stripe-Signature": _stripe_sig(
                        payload, "whsec_test_secret_123", ts=int(time.time()) - 999
                    )
                },
            ).status_code
            == 400
        )
        bad_json = b"{not json"
        assert (
            client.post(
                "/api/billing/webhooks/stripe",
                content=bad_json,
                headers={
                    "Stripe-Signature": _stripe_sig(bad_json, "whsec_test_secret_123")
                },
            ).status_code
            == 400
        )

        # Unknown price fails closed even if metadata claims Pro.
        unknown = _post_stripe(
            client,
            _stripe_sub_event(
                "evt_unknown_price",
                "customer.subscription.created",
                created=int(time.time()),
                price_id="price_fake",
                metadata={"plan": "pro"},
            ),
        )
        assert unknown.status_code == 200
        assert client.get("/api/billing/plans").json()["subscription"]["plan"] == "free"

        base_ts = int(time.time())
        # Valid signed subscription event upgrades to Pro.
        ok = _post_stripe(
            client,
            _stripe_sub_event("evt_stripe_001", "customer.subscription.created", created=base_ts),
        )
        assert ok.status_code == 200
        assert ok.json()["status"] == "ok"
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["plan"] == "pro"
        assert overview["subscription"]["status"] == "active"

        # Duplicate delivery is idempotent and does not increment attempts.
        dup = _post_stripe(
            client,
            _stripe_sub_event("evt_stripe_001", "customer.subscription.created", created=base_ts),
        )
        assert dup.status_code == 200
        assert dup.json()["status"] == "duplicate"
        events = client.get("/api/billing/events").json()
        event = next(e for e in events if e["event_id"] == "evt_stripe_001")
        assert event["status"] == "processed"
        assert event["attempts"] == 1

        # Strictly older event is ignored (out-of-order protection).
        stale = _post_stripe(
            client,
            _stripe_sub_event(
                "evt_stale",
                "customer.subscription.updated",
                created=base_ts - 300,
                status="past_due",
            ),
        )
        assert stale.status_code == 200
        assert stale.json()["status"] == "ignored"
        assert "stale" in stale.json()["summary"]
        assert client.get("/api/billing/plans").json()["subscription"]["status"] == "active"

        # Payment failure moves to past_due and removes entitlement.
        failed = _post_stripe(
            client,
            _stripe_sub_event(
                "evt_failed",
                "invoice.payment_failed",
                created=base_ts + 60,
                status="past_due",
            ),
        )
        assert failed.status_code == 200
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "past_due"
        assert overview["subscription"]["effective_plan"] == "free"
        assert overview["effective_features"]["html_newsletter"] is False

        # Recovery reactivates Pro.
        recovered = _post_stripe(
            client,
            _stripe_sub_event(
                "evt_recovered",
                "customer.subscription.updated",
                created=base_ts + 120,
                status="active",
            ),
        )
        assert recovered.status_code == 200
        assert client.get("/api/billing/plans").json()["subscription"]["effective_plan"] == "pro"

        # Full refund revokes entitlement.
        refund_payload = {
            "id": "evt_refund",
            "type": "charge.refunded",
            "created": base_ts + 180,
            "data": {
                "object": {
                    "id": "ch_1",
                    "customer": "cus_123",
                    "amount": 1500,
                    "amount_refunded": 1500,
                    "refunded": True,
                }
            },
        }
        refund = _post_stripe(client, refund_payload)
        assert refund.status_code == 200
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "refunded"
        assert overview["subscription"]["effective_plan"] == "free"

        # Partial refund is ignored.
        partial = _post_stripe(
            client,
            {
                "id": "evt_partial",
                "type": "charge.refunded",
                "created": base_ts + 240,
                "data": {
                    "object": {
                        "id": "ch_2",
                        "customer": "cus_123",
                        "amount": 1500,
                        "amount_refunded": 500,
                        "refunded": False,
                    }
                },
            },
        )
        assert partial.status_code == 200
        assert partial.json()["status"] == "ignored"
        assert client.get("/api/billing/plans").json()["subscription"]["status"] == "refunded"


def test_stripe_checkout_and_portal_with_mocked_provider_api():
    with _temp_env():
        settings.enforce_plans = True
        settings.billing_provider = "stripe"
        settings.stripe_price_pro = "price_pro_123"
        client = TestClient(app)

        # Not configured yet -> 503.
        assert client.post("/api/billing/checkout", json={"plan": "pro"}).status_code == 503
        assert client.post("/api/billing/portal").status_code == 503

        settings.stripe_secret_key = "sk_test_mock"
        with patch(
            "app.services.billing._stripe_api_request",
            return_value={"url": "https://checkout.stripe.com/c/pay/cs_test_123"},
        ) as mock_stripe:
            checkout = client.post("/api/billing/checkout", json={"plan": "pro"})
        assert checkout.status_code == 200
        assert checkout.json() == {
            "checkout_url": "https://checkout.stripe.com/c/pay/cs_test_123",
            "provider": "stripe",
        }
        assert mock_stripe.call_args.args[0] == "/checkout/sessions"
        assert mock_stripe.call_args.args[1]["line_items[0][price]"] == "price_pro_123"

        # Invalid provider URL fails closed.
        with patch(
            "app.services.billing._stripe_api_request",
            return_value={"url": "javascript:alert(1)"},
        ):
            assert client.post("/api/billing/checkout", json={"plan": "pro"}).status_code == 502

        # Free is not purchasable.
        assert client.post("/api/billing/checkout", json={"plan": "free"}).status_code == 422

        with get_db() as conn:
            conn.execute(
                "UPDATE license_state SET external_customer_id = 'cus_123' WHERE id = 1"
            )
        with patch(
            "app.services.billing._stripe_api_request",
            return_value={"url": "https://billing.stripe.com/p/session/test_123"},
        ) as mock_portal:
            portal = client.post("/api/billing/portal")
        assert portal.status_code == 200
        assert portal.json()["portal_url"] == "https://billing.stripe.com/p/session/test_123"
        assert mock_portal.call_args.args[0] == "/billing_portal/sessions"

        # Static portal URL works without the Stripe API key.
        settings.stripe_secret_key = None
        settings.billing_portal_url = "https://portal.example.com/manage"
        assert client.post("/api/billing/portal").json()["portal_url"] == (
            "https://portal.example.com/manage"
        )


def test_lemon_squeezy_webhooks_ordering_expiry_and_checkout():
    with _temp_env():
        client = TestClient(app)
        # Missing secret fails closed (503).
        assert client.post("/api/billing/webhooks/lemon-squeezy", content=b"{}").status_code == 503

        settings.enforce_plans = True
        settings.billing_provider = "lemon_squeezy"
        settings.lemon_squeezy_webhook_secret = "ls_secret_abc"
        settings.lemon_squeezy_variant_pro = "9988"

        def sub_payload(
            event_name: str,
            webhook_id: str,
            *,
            variant_id: int = 9988,
            status: str = "active",
            updated_at: str | None = None,
            **extra_attrs,
        ) -> dict:
            attrs = {
                "variant_id": variant_id,
                "status": status,
                "user_email": "buyer@example.com",
                "customer_id": 42,
                "subscription_id": 77,
                "updated_at": updated_at or _iso(),
                "renews_at": _iso(86400 * 30),
                **extra_attrs,
            }
            return {
                "meta": {"event_name": event_name, "webhook_id": webhook_id},
                "data": {"id": "ls_sub_1", "attributes": attrs},
            }

        # Unknown variant fails closed to Free.
        unknown = _post_lemon(client, sub_payload("subscription_created", "wh_ls_unknown", variant_id=9999))
        assert unknown.status_code == 200
        assert client.get("/api/billing/plans").json()["subscription"]["plan"] == "free"

        payload = sub_payload("subscription_created", "wh_ls_001")
        raw = json.dumps(payload).encode("utf-8")
        # Invalid signature rejected.
        assert (
            client.post(
                "/api/billing/webhooks/lemon-squeezy",
                content=raw,
                headers={"X-Signature": "invalid"},
            ).status_code
            == 400
        )

        base = datetime.now(timezone.utc)
        ok = _post_lemon(client, payload)
        assert ok.status_code == 200
        assert ok.json()["status"] == "ok"
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["plan"] == "pro"
        assert overview["subscription"]["customer_email"] == "buyer@example.com"
        assert overview["effective_features"]["html_newsletter"] is True
        assert overview["stripe_webhook_configured"] is False
        assert overview["lemon_squeezy_webhook_configured"] is True

        # Duplicate delivery is idempotent.
        dup = _post_lemon(client, payload)
        assert dup.status_code == 200
        assert dup.json()["status"] == "duplicate"

        # Older event cannot overwrite newer active state.
        stale = _post_lemon(
            client,
            sub_payload(
                "subscription_payment_failed",
                "wh_ls_stale",
                updated_at=(base - timedelta(hours=1)).isoformat(),
            ),
        )
        assert stale.status_code == 200
        assert stale.json()["status"] == "ignored"
        assert client.get("/api/billing/plans").json()["subscription"]["status"] == "active"

        # Newer payment failure -> past_due, entitlement suspended.
        _post_lemon(
            client,
            sub_payload(
                "subscription_payment_failed",
                "wh_ls_failed",
                updated_at=(base + timedelta(seconds=60)).isoformat(),
            ),
        )
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "past_due"
        assert overview["subscription"]["effective_plan"] == "free"

        # Newer recovery -> active Pro again.
        _post_lemon(
            client,
            sub_payload(
                "subscription_payment_recovered",
                "wh_ls_recovered",
                updated_at=(base + timedelta(seconds=120)).isoformat(),
            ),
        )
        assert client.get("/api/billing/plans").json()["subscription"]["effective_plan"] == "pro"

        # Cancel at period end keeps entitlement until the period ends.
        _post_lemon(
            client,
            sub_payload(
                "subscription_cancelled",
                "wh_ls_cancel_future",
                updated_at=(base + timedelta(seconds=180)).isoformat(),
                ends_at=(base + timedelta(hours=1)).isoformat(),
            ),
        )
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "active"
        assert overview["subscription"]["cancel_at_period_end"] is True
        assert overview["subscription"]["effective_plan"] == "pro"

        # Cancellation whose period already ended -> canceled, entitlement revoked.
        _post_lemon(
            client,
            sub_payload(
                "subscription_cancelled",
                "wh_ls_cancel_ended",
                updated_at=(base + timedelta(seconds=240)).isoformat(),
                ends_at=(base - timedelta(minutes=1)).isoformat(),
            ),
        )
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "canceled"
        assert overview["subscription"]["effective_plan"] == "free"

        # Subscription expiry also revokes access.
        _post_lemon(
            client,
            sub_payload(
                "subscription_expired",
                "wh_ls_expired",
                updated_at=(base + timedelta(seconds=300)).isoformat(),
            ),
        )
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "expired"
        assert overview["subscription"]["effective_plan"] == "free"

        # Refund downgrades to Free.
        _post_lemon(
            client,
            sub_payload(
                "order_refunded",
                "wh_ls_refund",
                updated_at=(base + timedelta(seconds=360)).isoformat(),
            ),
        )
        overview = client.get("/api/billing/plans").json()
        assert overview["subscription"]["status"] == "refunded"
        assert overview["subscription"]["plan"] == "free"
        assert overview["subscription"]["effective_plan"] == "free"

        # Hosted Lemon Squeezy checkout link is built from validated store/variant config.
        settings.lemon_squeezy_store_slug = "acme-store"
        checkout = client.post("/api/billing/checkout", json={"plan": "pro"})
        assert checkout.status_code == 200
        body = checkout.json()
        assert body["provider"] == "lemon_squeezy"
        assert body["checkout_url"].startswith(
            "https://acme-store.lemonsqueezy.com/checkout/buy/9988?"
        )

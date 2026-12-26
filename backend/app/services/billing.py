import hashlib
import hmac
import json
import re
import sqlite3
import time
from datetime import datetime, timezone

from fastapi import HTTPException

from app.config import settings
from app.db import get_db
from app.schemas import (
    BillingEventEntry,
    BillingOverview,
    BillingUsage,
    PlanDefinition,
    PlanLimits,
    SubscriptionState,
)
from app.services.repo_store import utc_now_iso
from app.services.security import sanitize_http_url

DEFAULT_WORKSPACE_ID = "default"
STRIPE_TOLERANCE_SECONDS = 300
VALID_PLANS = ("free", "pro", "team")
ACTIVE_SUBSCRIPTION_STATUSES = ("active", "trialing")
_WORKSPACE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

PLAN_DEFINITIONS: dict[str, dict] = {
    "free": {
        "key": "free",
        "name": "Free",
        "price_eur_monthly": 0,
        "tagline": "Local-first open-source discovery and starter weekly digests.",
        "recommended": False,
        "features": [
            "Trending Radar & Viral Score (0–100)",
            "Up to 3 collections & 3 saved digests",
            "Digest export: Markdown & X thread (top 5 repos)",
            "Basic Repository Intelligence & Trend Detector",
        ],
        "feature_flags": {
            "html_newsletter": False,
            "linkedin_post": False,
            "csv_export": False,
            "ollama_enrichment": False,
            "custom_branding": False,
            "scheduled_reports": False,
            "api_access": False,
            "team_workspaces": False,
        },
        "limits": {
            "max_collections": 3,
            "max_saved_digests": 3,
            "max_digest_repos": 5,
            "max_sync_per_page": 20,
        },
    },
    "pro": {
        "key": "pro",
        "name": "Pro",
        "price_eur_monthly": 15,
        "tagline": "For newsletter creators, indie hackers, and technical scouts.",
        "recommended": True,
        "features": [
            "Up to 50 collections & 100 saved digests",
            "Email-ready HTML newsletters & LinkedIn posts",
            "Sponsor & CTA custom branding blocks",
            "CSV export & optional local Ollama AI intros",
            "Top 20 repos per digest & higher sync batch size",
        ],
        "feature_flags": {
            "html_newsletter": True,
            "linkedin_post": True,
            "csv_export": True,
            "ollama_enrichment": True,
            "custom_branding": True,
            "scheduled_reports": True,
            "api_access": False,
            "team_workspaces": False,
        },
        "limits": {
            "max_collections": 50,
            "max_saved_digests": 100,
            "max_digest_repos": 20,
            "max_sync_per_page": 50,
        },
    },
    "team": {
        "key": "team",
        "name": "Team",
        "price_eur_monthly": 49,
        "tagline": "For dev-tools teams, agencies, and tech VCs running continuous intel.",
        "recommended": False,
        "features": [
            "Unlimited-scale collections (500) & saved digests (1000)",
            "Everything in Pro + custom branding & scheduled reports",
            "API access readiness & team workspace flags",
            "Priority support & billing portal integration",
        ],
        "feature_flags": {
            "html_newsletter": True,
            "linkedin_post": True,
            "csv_export": True,
            "ollama_enrichment": True,
            "custom_branding": True,
            "scheduled_reports": True,
            "api_access": True,
            "team_workspaces": True,
        },
        "limits": {
            "max_collections": 500,
            "max_saved_digests": 1000,
            "max_digest_repos": 20,
            "max_sync_per_page": 50,
        },
    },
}


def _resolve_webhook_workspace(
    metadata: object,
    external_subscription_id: str | None = None,
    external_customer_id: str | None = None,
) -> str:
    if isinstance(metadata, dict):
        raw_wid = metadata.get("workspace_id")
        if isinstance(raw_wid, str) and _WORKSPACE_ID_RE.match(raw_wid.strip()):
            return raw_wid.strip()
    if external_subscription_id:
        with get_db() as conn:
            row = conn.execute(
                "SELECT workspace_id FROM workspace_billing WHERE external_subscription_id = ? LIMIT 1",
                (external_subscription_id,),
            ).fetchone()
            if row:
                return str(row["workspace_id"])
    if external_customer_id:
        with get_db() as conn:
            row = conn.execute(
                "SELECT workspace_id FROM workspace_billing WHERE external_customer_id = ? LIMIT 1",
                (external_customer_id,),
            ).fetchone()
            if row:
                return str(row["workspace_id"])
    return DEFAULT_WORKSPACE_ID


def is_simulation_allowed() -> bool:
    """Only allow local plan simulation when not wired to a live SaaS payment provider."""
    return (not settings.enforce_plans) or settings.billing_provider == "none"


def get_subscription_state(workspace_id: str = DEFAULT_WORKSPACE_ID) -> SubscriptionState:
    now = utc_now_iso()
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM workspace_billing WHERE workspace_id = ?",
            (workspace_id,),
        ).fetchone()
        if not row:
            conn.execute(
                """
                INSERT OR IGNORE INTO workspace_billing (
                    workspace_id, plan, status, billing_provider, cancel_at_period_end, updated_at
                ) VALUES (?, 'free', 'active', ?, 0, ?)
                """,
                (workspace_id, settings.billing_provider, now),
            )
            return SubscriptionState(
                workspace_id=workspace_id,
                plan="free",
                status="active",
                billing_provider=settings.billing_provider,
                updated_at=now,
            )

    plan = str(row["plan"]).lower()
    if plan not in VALID_PLANS:
        plan = "free"
    return SubscriptionState(
        workspace_id=str(row["workspace_id"]),
        plan=plan,
        status=str(row["status"]),
        billing_provider=str(row["billing_provider"]),
        customer_email=row["customer_email"],
        current_period_end=row["current_period_end"],
        cancel_at_period_end=bool(row["cancel_at_period_end"]),
        updated_at=str(row["updated_at"]),
    )


def get_effective_plan_key(
    sub: SubscriptionState | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> str:
    state = sub or get_subscription_state(workspace_id)
    if state.status not in ACTIVE_SUBSCRIPTION_STATUSES:
        return "free"
    return state.plan if state.plan in VALID_PLANS else "free"


def get_usage(workspace_id: str = DEFAULT_WORKSPACE_ID) -> BillingUsage:
    with get_db() as conn:
        collections = int(
            conn.execute(
                "SELECT COUNT(*) FROM collections WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()[0]
        )
        digests = int(
            conn.execute(
                "SELECT COUNT(*) FROM digests WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()[0]
        )
        repos = int(conn.execute("SELECT COUNT(*) FROM repositories").fetchone()[0])
        analyses = int(conn.execute("SELECT COUNT(*) FROM repo_analyses").fetchone()[0])
    return BillingUsage(
        collections_count=collections,
        saved_digests_count=digests,
        tracked_repos_count=repos,
        saved_analyses_count=analyses,
    )


def get_effective_entitlements(
    sub: SubscriptionState | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> tuple[dict[str, bool], PlanLimits]:
    if not settings.enforce_plans:
        top = PLAN_DEFINITIONS["team"]
        return dict(top["feature_flags"]), PlanLimits(**top["limits"])
    plan_key = get_effective_plan_key(sub, workspace_id=workspace_id)
    spec = PLAN_DEFINITIONS[plan_key]
    return dict(spec["feature_flags"]), PlanLimits(**spec["limits"])


def has_feature(feature_key: str, workspace_id: str = DEFAULT_WORKSPACE_ID) -> bool:
    flags, _ = get_effective_entitlements(workspace_id=workspace_id)
    return bool(flags.get(feature_key, False))


def require_feature(
    feature_key: str,
    label: str | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> None:
    if not settings.enforce_plans:
        return
    flags, _ = get_effective_entitlements(workspace_id=workspace_id)
    if not flags.get(feature_key, False):
        display = label or feature_key.replace("_", " ")
        raise HTTPException(
            status_code=402,
            detail=(
                f"Feature '{display}' requires a Pro or Team plan. "
                "Upgrade in Plans & Billing to unlock it."
            ),
        )


def require_limit(
    limit_key: str,
    current_count: int,
    attempted_add: int = 1,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> None:
    if not settings.enforce_plans:
        return
    _, limits = get_effective_entitlements(workspace_id=workspace_id)
    max_allowed = int(getattr(limits, limit_key))
    if current_count + attempted_add > max_allowed:
        plan_key = get_effective_plan_key(workspace_id=workspace_id)
        raise HTTPException(
            status_code=402,
            detail=(
                f"Plan limit reached ({current_count}/{max_allowed} for '{limit_key}' on {plan_key.title()} plan). "
                "Upgrade in Plans & Billing to increase limits."
            ),
        )


def list_billing_events(limit: int = 20) -> list[BillingEventEntry]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, provider, event_id, event_type, status, summary, received_at
            FROM billing_events
            ORDER BY received_at DESC, id DESC
            LIMIT ?
            """,
            (max(1, min(limit, 100)),),
        ).fetchall()
    return [BillingEventEntry(**dict(r)) for r in rows]


def _checkout_url_for_plan(plan_key: str) -> str | None:
    if plan_key == "pro":
        return sanitize_http_url(settings.checkout_url_pro)
    if plan_key == "team":
        return sanitize_http_url(settings.checkout_url_team)
    return None


def get_billing_overview(
    workspace_id: str = DEFAULT_WORKSPACE_ID,
    *,
    include_events: bool = True,
) -> BillingOverview:
    sub = get_subscription_state(workspace_id)
    flags, limits = get_effective_entitlements(sub, workspace_id=workspace_id)
    usage = get_usage(workspace_id)
    plans = [
        PlanDefinition(
            key=spec["key"],
            name=spec["name"],
            price_eur_monthly=spec["price_eur_monthly"],
            tagline=spec["tagline"],
            recommended=spec["recommended"],
            features=list(spec["features"]),
            feature_flags=dict(spec["feature_flags"]),
            limits=PlanLimits(**spec["limits"]),
            checkout_url=_checkout_url_for_plan(spec["key"]),
        )
        for spec in PLAN_DEFINITIONS.values()
    ]
    return BillingOverview(
        enforce_plans=settings.enforce_plans,
        billing_provider=settings.billing_provider,
        stripe_webhook_configured=bool(settings.stripe_webhook_secret),
        lemon_squeezy_webhook_configured=bool(settings.lemon_squeezy_webhook_secret),
        simulation_allowed=is_simulation_allowed(),
        billing_portal_url=sanitize_http_url(settings.billing_portal_url),
        subscription=sub,
        effective_features=flags,
        effective_limits=limits,
        usage=usage,
        plans=plans,
        recent_events=list_billing_events(limit=15) if include_events else [],
    )


def update_subscription(
    *,
    plan: str,
    status: str,
    provider: str,
    customer_email: str | None = None,
    external_customer_id: str | None = None,
    external_subscription_id: str | None = None,
    current_period_end: str | None = None,
    cancel_at_period_end: bool = False,
    workspace_id: str = DEFAULT_WORKSPACE_ID,
) -> SubscriptionState:
    clean_plan = plan if plan in VALID_PLANS else "free"
    now = utc_now_iso()
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO workspace_billing (
                workspace_id, plan, status, billing_provider, customer_email,
                external_customer_id, external_subscription_id, current_period_end,
                cancel_at_period_end, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(workspace_id) DO UPDATE SET
                plan = excluded.plan,
                status = excluded.status,
                billing_provider = excluded.billing_provider,
                customer_email = COALESCE(excluded.customer_email, workspace_billing.customer_email),
                external_customer_id = COALESCE(excluded.external_customer_id, workspace_billing.external_customer_id),
                external_subscription_id = COALESCE(excluded.external_subscription_id, workspace_billing.external_subscription_id),
                current_period_end = COALESCE(excluded.current_period_end, workspace_billing.current_period_end),
                cancel_at_period_end = excluded.cancel_at_period_end,
                updated_at = excluded.updated_at
            """,
            (
                workspace_id,
                clean_plan,
                status,
                provider,
                customer_email,
                external_customer_id,
                external_subscription_id,
                current_period_end,
                1 if cancel_at_period_end else 0,
                now,
            ),
        )
    return get_subscription_state(workspace_id)


def _record_event_if_new(provider: str, event_id: str, event_type: str, status: str, summary: str) -> bool:
    """Returns True if newly recorded, False if duplicate event_id."""
    try:
        with get_db() as conn:
            conn.execute(
                """
                INSERT INTO billing_events (provider, event_id, event_type, status, summary, received_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (provider, event_id, event_type, status, summary[:400], utc_now_iso()),
            )
        return True
    except sqlite3.IntegrityError:
        return False


def _unix_to_iso(value: object) -> str | None:
    try:
        ts = int(value)  # type: ignore[arg-type]
        return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OSError):
        return None


def verify_stripe_signature(payload: bytes, sig_header: str, secret: str, tolerance: int = STRIPE_TOLERANCE_SECONDS) -> bool:
    if not sig_header or not secret:
        return False
    timestamp: str | None = None
    signatures: list[str] = []
    for part in sig_header.split(","):
        if "=" not in part:
            continue
        k, v = part.strip().split("=", 1)
        if k == "t":
            timestamp = v.strip()
        elif k == "v1":
            signatures.append(v.strip())
    if not timestamp or not signatures:
        return False
    try:
        ts_int = int(timestamp)
    except ValueError:
        return False
    if tolerance > 0 and abs(int(time.time()) - ts_int) > tolerance:
        return False

    signed_payload = f"{timestamp}.".encode("utf-8") + payload
    expected = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, sig.lower()) for sig in signatures)


def _map_stripe_price_to_plan(price_id: str | None, fallback_plan: str | None = None) -> str:
    # Always prioritize verified price IDs over user-modifiable metadata; fail closed to free.
    if price_id:
        if settings.stripe_price_team and price_id == settings.stripe_price_team:
            return "team"
        if settings.stripe_price_pro and price_id == settings.stripe_price_pro:
            return "pro"
        return "free"
    if (
        not settings.stripe_price_pro
        and not settings.stripe_price_team
        and fallback_plan
        and fallback_plan.lower() in VALID_PLANS
    ):
        return fallback_plan.lower()
    return "free"


def process_stripe_webhook(payload: bytes, sig_header: str) -> dict:
    secret = settings.stripe_webhook_secret
    if not secret:
        raise HTTPException(
            status_code=503,
            detail="Stripe webhook secret is not configured (set STRIPE_WEBHOOK_SECRET in backend/.env).",
        )
    if not verify_stripe_signature(payload, sig_header, secret):
        raise HTTPException(status_code=400, detail="Invalid Stripe webhook signature.")
    try:
        event = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.") from exc
    if not isinstance(event, dict):
        raise HTTPException(status_code=400, detail="Invalid Stripe event structure.")

    event_id = str(event.get("id") or "").strip()
    event_type = str(event.get("type") or "").strip()
    data_field = event.get("data")
    obj = data_field.get("object") if isinstance(data_field, dict) else {}
    if not isinstance(obj, dict):
        obj = {}
    if not event_id or not event_type:
        raise HTTPException(status_code=400, detail="Missing Stripe event id or type.")

    summary = f"{event_type}"
    metadata = obj.get("metadata") if isinstance(obj.get("metadata"), dict) else {}
    meta_plan = metadata.get("plan")
    customer_email = obj.get("customer_email") or (
        obj.get("customer_details").get("email") if isinstance(obj.get("customer_details"), dict) else None
    )
    customer_id = str(obj.get("customer")) if obj.get("customer") else None
    sub_id = (
        str(obj.get("subscription"))
        if event_type == "checkout.session.completed" and obj.get("subscription")
        else str(obj.get("id")) if obj.get("id") else None
    )
    workspace_id = _resolve_webhook_workspace(metadata, sub_id, customer_id)

    if not _record_event_if_new("stripe", event_id, event_type, "processed", summary):
        return {"status": "duplicate", "event_id": event_id}

    if event_type == "checkout.session.completed":
        plan = _map_stripe_price_to_plan(None, meta_plan if isinstance(meta_plan, str) else None)
        update_subscription(
            workspace_id=workspace_id,
            plan=plan,
            status="active",
            provider="stripe",
            customer_email=str(customer_email) if customer_email else None,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
        )
    elif event_type in ("customer.subscription.created", "customer.subscription.updated"):
        items_obj = obj.get("items")
        items = items_obj.get("data") if isinstance(items_obj, dict) and isinstance(items_obj.get("data"), list) else []
        price_obj = items[0].get("price") if items and isinstance(items[0], dict) else None
        price_id = price_obj.get("id") if isinstance(price_obj, dict) else None
        plan = _map_stripe_price_to_plan(
            str(price_id) if price_id else None,
            meta_plan if isinstance(meta_plan, str) else None,
        )
        status = str(obj.get("status") or "active")
        update_subscription(
            workspace_id=workspace_id,
            plan=plan,
            status=status,
            provider="stripe",
            customer_email=str(customer_email) if customer_email else None,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            current_period_end=_unix_to_iso(obj.get("current_period_end")),
            cancel_at_period_end=bool(obj.get("cancel_at_period_end", False)),
        )
    elif event_type == "customer.subscription.deleted":
        update_subscription(
            workspace_id=workspace_id,
            plan="free",
            status="canceled",
            provider="stripe",
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            cancel_at_period_end=False,
        )
    elif event_type == "invoice.payment_failed":
        current = get_subscription_state(workspace_id)
        update_subscription(
            workspace_id=workspace_id,
            plan=current.plan,
            status="past_due",
            provider="stripe",
            customer_email=str(customer_email) if customer_email else None,
            external_customer_id=customer_id,
        )

    return {"status": "ok", "event_id": event_id, "event_type": event_type}


def verify_lemon_squeezy_signature(payload: bytes, sig_header: str, secret: str) -> bool:
    if not sig_header or not secret:
        return False
    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig_header.strip().lower())


def _map_lemon_variant_to_plan(variant_id: str | None, fallback_plan: str | None = None) -> str:
    # Always prioritize verified variant IDs over custom_data; fail closed to free.
    if variant_id:
        if settings.lemon_squeezy_variant_team and str(variant_id) == settings.lemon_squeezy_variant_team:
            return "team"
        if settings.lemon_squeezy_variant_pro and str(variant_id) == settings.lemon_squeezy_variant_pro:
            return "pro"
        return "free"
    if (
        not settings.lemon_squeezy_variant_pro
        and not settings.lemon_squeezy_variant_team
        and fallback_plan
        and fallback_plan.lower() in VALID_PLANS
    ):
        return fallback_plan.lower()
    return "free"


def process_lemon_squeezy_webhook(payload: bytes, sig_header: str) -> dict:
    secret = settings.lemon_squeezy_webhook_secret
    if not secret:
        raise HTTPException(
            status_code=503,
            detail="Lemon Squeezy webhook secret is not configured (set LEMON_SQUEEZY_WEBHOOK_SECRET in backend/.env).",
        )
    if not verify_lemon_squeezy_signature(payload, sig_header, secret):
        raise HTTPException(status_code=400, detail="Invalid Lemon Squeezy webhook signature.")
    try:
        body = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.") from exc
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid Lemon Squeezy event structure.")

    meta = body.get("meta") if isinstance(body.get("meta"), dict) else {}
    data = body.get("data") if isinstance(body.get("data"), dict) else {}
    attrs = data.get("attributes") if isinstance(data.get("attributes"), dict) else {}
    event_type = str(meta.get("event_name") or "").strip()
    custom_data = meta.get("custom_data") if isinstance(meta.get("custom_data"), dict) else {}
    fallback_plan = custom_data.get("plan") if isinstance(custom_data.get("plan"), str) else None
    event_id = str(
        meta.get("webhook_id")
        or hashlib.sha256(payload).hexdigest()[:24]
    ).strip()
    if not event_type:
        raise HTTPException(status_code=400, detail="Missing Lemon Squeezy event_name.")

    variant_id = str(attrs.get("variant_id")) if attrs.get("variant_id") is not None else None
    customer_email = str(attrs.get("user_email")) if attrs.get("user_email") else None
    customer_id = str(attrs.get("customer_id")) if attrs.get("customer_id") is not None else None
    sub_id = str(data.get("id")) if data.get("id") is not None else None
    renews_at = attrs.get("renews_at") or attrs.get("ends_at")
    workspace_id = _resolve_webhook_workspace(custom_data, sub_id, customer_id)

    if not _record_event_if_new("lemon_squeezy", event_id, event_type, "processed", event_type):
        return {"status": "duplicate", "event_id": event_id}

    if event_type in ("subscription_created", "subscription_updated", "order_created"):
        plan = _map_lemon_variant_to_plan(variant_id, fallback_plan)
        raw_status = str(attrs.get("status") or "active").lower()
        status = "active" if raw_status in ("active", "on_trial", "paid") else raw_status
        update_subscription(
            workspace_id=workspace_id,
            plan=plan,
            status=status,
            provider="lemon_squeezy",
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            current_period_end=str(renews_at) if renews_at else None,
            cancel_at_period_end=bool(attrs.get("cancelled", False)),
        )
    elif event_type in ("subscription_cancelled", "subscription_expired"):
        update_subscription(
            workspace_id=workspace_id,
            plan="free",
            status="canceled",
            provider="lemon_squeezy",
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            cancel_at_period_end=False,
        )
    elif event_type == "subscription_payment_failed":
        current = get_subscription_state(workspace_id)
        update_subscription(
            workspace_id=workspace_id,
            plan=current.plan,
            status="past_due",
            provider="lemon_squeezy",
            customer_email=customer_email,
            external_customer_id=customer_id,
        )

    return {"status": "ok", "event_id": event_id, "event_type": event_type}

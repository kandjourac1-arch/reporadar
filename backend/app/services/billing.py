import hashlib
import hmac
import json
import logging
import re
import sqlite3
import time
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.parse import urlencode

import httpx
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
from app.services.security import sanitize_http_url, validate_service_url

logger = logging.getLogger(__name__)

STRIPE_TOLERANCE_SECONDS = 300
VALID_PLANS = ("free", "pro")
VALID_STATUSES = ("free", "trial", "active", "past_due", "canceled", "expired", "refunded")
ENTITLED_STATUSES = ("active", "trial")
_UNSET: Any = object()
_LEMON_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
_LEMON_VARIANT_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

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
            "Digest export: Markdown, X thread & TXT",
            "Basic Repository Intelligence & Trend Detector",
        ],
        "feature_flags": {
            "html_newsletter": False,
            "linkedin_post": False,
            "csv_export": False,
            "ollama_enrichment": False,
            "custom_branding": False,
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
        },
        "limits": {
            "max_collections": 50,
            "max_saved_digests": 100,
            "max_digest_repos": 20,
            "max_sync_per_page": 50,
        },
    },
}


# ---------------------------------------------------------------------------
# Time helpers
# ---------------------------------------------------------------------------


def _parse_iso(value: object) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed
    except ValueError:
        return None


def _unix_to_iso(value: object) -> str | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        ts = int(value)  # type: ignore[arg-type]
        if ts <= 0:
            return None
        return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OSError, OverflowError):
        return None


def _iso_to_ts(value: object) -> float:
    parsed = _parse_iso(value)
    return parsed.timestamp() if parsed else 0.0


def _normalize_iso(value: object) -> str | None:
    parsed = _parse_iso(value)
    return parsed.isoformat() if parsed else None


# ---------------------------------------------------------------------------
# Local license state
# ---------------------------------------------------------------------------


def _load_license_row(conn: sqlite3.Connection, *, normalize: bool = True) -> sqlite3.Row:
    now = utc_now_iso()
    conn.execute(
        """
        INSERT OR IGNORE INTO license_state (id, plan, status, billing_provider, cancel_at_period_end, updated_at)
        VALUES (1, 'free', 'free', ?, 0, ?)
        """,
        (settings.billing_provider, now),
    )
    row = conn.execute("SELECT * FROM license_state WHERE id = 1").fetchone()
    if not normalize:
        return row
    plan = str(row["plan"]).lower()
    status = str(row["status"]).lower()
    if plan not in VALID_PLANS:
        plan = "free"
    if status not in VALID_STATUSES:
        status = "free"
    now_dt = datetime.now(timezone.utc)
    new_status = status
    if status in ENTITLED_STATUSES:
        expiry = _parse_iso(row["trial_ends_at"] if status == "trial" else None) or _parse_iso(
            row["current_period_end"]
        )
        if expiry is not None and expiry <= now_dt:
            new_status = "expired"
    if plan == "free" and status not in ("refunded",):
        new_status = "free"
    if new_status != status or plan != str(row["plan"]).lower():
        conn.execute(
            "UPDATE license_state SET plan = ?, status = ?, updated_at = ? WHERE id = 1",
            (plan, new_status, now),
        )
        row = conn.execute("SELECT * FROM license_state WHERE id = 1").fetchone()
    return row


def _effective_plan_from_row(row: sqlite3.Row) -> str:
    plan = str(row["plan"]).lower()
    status = str(row["status"]).lower()
    if plan in VALID_PLANS and plan != "free" and status in ENTITLED_STATUSES:
        return plan
    return "free"


def _row_to_subscription(row: sqlite3.Row) -> SubscriptionState:
    plan = str(row["plan"]).lower()
    status = str(row["status"]).lower()
    if plan not in VALID_PLANS:
        plan = "free"
    if status not in VALID_STATUSES:
        status = "free"
    return SubscriptionState(
        plan=plan,
        status=status,
        effective_plan=_effective_plan_from_row(row),
        billing_provider=str(row["billing_provider"] or "none"),
        customer_email=row["customer_email"],
        current_period_start=row["current_period_start"],
        current_period_end=row["current_period_end"],
        trial_ends_at=row["trial_ends_at"],
        cancel_at_period_end=bool(row["cancel_at_period_end"]),
        updated_at=str(row["updated_at"]),
    )


def get_subscription_state() -> SubscriptionState:
    with get_db() as conn:
        row = _load_license_row(conn)
        state = _row_to_subscription(row)
    return state


def get_effective_plan_key(sub: SubscriptionState | None = None) -> str:
    state = sub or get_subscription_state()
    if state.status in ENTITLED_STATUSES and state.effective_plan in VALID_PLANS:
        return state.effective_plan
    return "free"


def get_usage() -> BillingUsage:
    with get_db() as conn:
        collections = int(conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0])
        digests = int(conn.execute("SELECT COUNT(*) FROM digests").fetchone()[0])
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
) -> tuple[dict[str, bool], PlanLimits]:
    if not settings.enforce_plans:
        top = PLAN_DEFINITIONS["pro"]
        return dict(top["feature_flags"]), PlanLimits(**top["limits"])
    plan_key = get_effective_plan_key(sub)
    spec = PLAN_DEFINITIONS[plan_key]
    return dict(spec["feature_flags"]), PlanLimits(**spec["limits"])


def has_feature(feature_key: str) -> bool:
    flags, _ = get_effective_entitlements()
    return bool(flags.get(feature_key, False))


def require_feature(feature_key: str, label: str | None = None) -> None:
    if not settings.enforce_plans:
        return
    flags, _ = get_effective_entitlements()
    if not flags.get(feature_key, False):
        display = label or feature_key.replace("_", " ")
        raise HTTPException(
            status_code=402,
            detail=(
                f"Feature '{display}' requires a Pro license. "
                "Activate Pro in Plans & Billing to unlock it."
            ),
        )


def require_limit(limit_key: str, current_count: int, attempted_add: int = 1) -> None:
    if not settings.enforce_plans:
        return
    _, limits = get_effective_entitlements()
    max_allowed = int(getattr(limits, limit_key))
    if current_count + attempted_add > max_allowed:
        plan_key = get_effective_plan_key()
        raise HTTPException(
            status_code=402,
            detail=(
                f"Plan limit reached ({current_count}/{max_allowed} for '{limit_key}' on {plan_key.title()} plan). "
                "Activate Pro in Plans & Billing to increase limits."
            ),
        )


def _other_subscription_is_entitled(row: sqlite3.Row, sub_id: str | None) -> bool:
    """True when the license currently rests on a different, still valid subscription."""
    current_sub = str(row["external_subscription_id"] or "")
    return bool(
        current_sub
        and sub_id
        and current_sub != sub_id
        and _effective_plan_from_row(row) != "free"
    )


def _future_period_end(value: str | None, row: sqlite3.Row) -> str | None:
    """Period end from the event, else the stored one while it is still ahead."""
    if value:
        return value
    stored = _parse_iso(row["current_period_end"])
    if stored is not None and stored > datetime.now(timezone.utc):
        return stored.isoformat()
    return None


def _apply_license_state(
    conn: sqlite3.Connection,
    *,
    provider: str,
    event_id: str,
    event_at: str,
    plan: Any = _UNSET,
    status: Any = _UNSET,
    customer_email: Any = _UNSET,
    external_customer_id: Any = _UNSET,
    external_subscription_id: Any = _UNSET,
    current_period_start: Any = _UNSET,
    current_period_end: Any = _UNSET,
    trial_ends_at: Any = _UNSET,
    cancel_at_period_end: Any = _UNSET,
) -> tuple[bool, str]:
    """Apply a verified provider transition with out-of-order protection.

    Returns (applied, message). A strictly older provider event never overwrites newer state,
    and failed webhook handling rolls back the transition together with the event ledger update.
    """
    row = _load_license_row(conn, normalize=False)
    last_at = _parse_iso(row["last_event_at"])
    incoming_at = _parse_iso(event_at) or datetime.now(timezone.utc)
    if last_at is not None and incoming_at < last_at:
        return False, f"stale event ignored (provider time {incoming_at.isoformat()} < {last_at.isoformat()})"

    def pick(value: Any, column: str) -> Any:
        return row[column] if value is _UNSET else value

    def pick_known(value: Any, column: str) -> Any:
        # An event that omits an identifier must not erase the one already linked.
        return row[column] if value is _UNSET or value is None else value

    new_plan = pick(plan, "plan")
    new_plan = str(new_plan).lower()
    if new_plan not in VALID_PLANS:
        new_plan = "free"
    new_status = pick(status, "status")
    new_status = str(new_status).lower()
    if new_status not in VALID_STATUSES:
        new_status = "free"

    new_last_at = last_at
    if new_last_at is None or incoming_at >= new_last_at:
        new_last_at = incoming_at
    conn.execute(
        """
        UPDATE license_state SET
            plan = ?, status = ?, billing_provider = ?,
            customer_email = ?, external_customer_id = ?, external_subscription_id = ?,
            current_period_start = ?, current_period_end = ?, trial_ends_at = ?,
            cancel_at_period_end = ?, last_event_at = ?, last_event_id = ?, updated_at = ?
        WHERE id = 1
        """,
        (
            new_plan,
            new_status,
            provider,
            pick_known(customer_email, "customer_email"),
            pick_known(external_customer_id, "external_customer_id"),
            pick_known(external_subscription_id, "external_subscription_id"),
            pick(current_period_start, "current_period_start"),
            pick(current_period_end, "current_period_end"),
            pick(trial_ends_at, "trial_ends_at"),
            1 if pick(cancel_at_period_end, "cancel_at_period_end") else 0,
            new_last_at.isoformat() if new_last_at else None,
            event_id,
            utc_now_iso(),
        ),
    )
    return True, f"license updated: plan={new_plan} status={new_status}"


# ---------------------------------------------------------------------------
# Checkout / portal (Stripe API or hosted links; Lemon Squeezy hosted checkout)
# ---------------------------------------------------------------------------


def _safe_checkout_url(raw: str | None) -> str | None:
    return validate_service_url(raw, require_https_unless_local=True)


def _stripe_api_request(path: str, data: dict[str, str]) -> dict:
    """Minimal Stripe API client. Kept isolated so tests can mock it without real network calls."""
    api_key = settings.stripe_secret_key
    if not api_key:
        raise HTTPException(status_code=503, detail="Stripe is not configured on this server.")
    try:
        with httpx.Client(timeout=10.0, follow_redirects=False) as client:
            resp = client.post(
                f"https://api.stripe.com/v1{path}",
                data=data,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/x-www-form-urlencoded",
                },
            )
    except httpx.RequestError as exc:
        logger.warning("Stripe API request failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Payment provider is unreachable right now.") from exc
    if resp.status_code >= 400:
        logger.warning("Stripe API returned HTTP %s for %s", resp.status_code, path)
        raise HTTPException(status_code=502, detail="Payment provider rejected the request.")
    try:
        payload = resp.json()
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="Invalid response from payment provider.") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=502, detail="Invalid response from payment provider.")
    return payload


def _lemon_checkout_url(plan_key: str, email: str | None = None) -> str | None:
    slug = (settings.lemon_squeezy_store_slug or "").strip().lower()
    variant = (settings.lemon_squeezy_variant_pro or "").strip() if plan_key == "pro" else ""
    if not slug or not _LEMON_SLUG_RE.match(slug) or not _LEMON_VARIANT_RE.match(variant):
        return None
    params = {"embed": "0", "media": "0", "checkout[custom][plan]": plan_key}
    if email and "@" in email:
        params["checkout[email]"] = email
    return f"https://{slug}.lemonsqueezy.com/checkout/buy/{variant}?{urlencode(params)}"


def checkout_configured() -> bool:
    provider = settings.billing_provider
    if provider == "stripe":
        if settings.stripe_secret_key and settings.stripe_price_pro:
            return True
        return _safe_checkout_url(settings.checkout_url_pro) is not None
    if provider == "lemon_squeezy":
        if _lemon_checkout_url("pro") is not None:
            return True
        return _safe_checkout_url(settings.checkout_url_pro) is not None
    return False


def create_checkout(plan_key: str, email: str | None) -> dict:
    if plan_key not in VALID_PLANS or plan_key == "free":
        raise HTTPException(status_code=422, detail="Only the Pro plan supports checkout.")
    provider = settings.billing_provider
    if provider == "stripe" and settings.stripe_secret_key and settings.stripe_price_pro:
        base = settings.public_app_url.rstrip("/")
        payload = _stripe_api_request(
            "/checkout/sessions",
            {
                "mode": "subscription",
                "line_items[0][price]": settings.stripe_price_pro,
                "line_items[0][quantity]": "1",
                "success_url": f"{base}/?tab=billing&checkout=success",
                "cancel_url": f"{base}/?tab=billing&checkout=cancelled",
                "client_reference_id": "local-owner",
                "metadata[plan]": "pro",
                "subscription_data[metadata][plan]": "pro",
                **({"customer_email": email} if email else {}),
            },
        )
        url = sanitize_http_url(payload.get("url") if isinstance(payload.get("url"), str) else None)
        if not validate_service_url(url, require_https_unless_local=True):
            raise HTTPException(status_code=502, detail="Payment provider returned an invalid checkout URL.")
        return {"checkout_url": url, "provider": "stripe"}
    # A link pasted from the provider's dashboard is authoritative; the generated Lemon Squeezy
    # link is only built from the store slug and variant.
    hosted = _safe_checkout_url(settings.checkout_url_pro)
    if hosted:
        return {"checkout_url": hosted, "provider": provider}
    if provider == "lemon_squeezy":
        url = _lemon_checkout_url(plan_key, email)
        if url:
            return {"checkout_url": url, "provider": "lemon_squeezy"}
    raise HTTPException(
        status_code=503,
        detail=(
            "Checkout is not configured. Set the payment provider credentials "
            "(price/variant, API key or store slug) or CHECKOUT_URL_PRO, then restart the backend."
        ),
    )


def create_portal_session() -> str:
    with get_db() as conn:
        customer_id = _load_license_row(conn, normalize=False)["external_customer_id"]
    if settings.billing_provider == "stripe" and settings.stripe_secret_key and customer_id:
        base = settings.public_app_url.rstrip("/")
        payload = _stripe_api_request(
            "/billing_portal/sessions",
            {"customer": str(customer_id), "return_url": f"{base}/?tab=billing"},
        )
        url = sanitize_http_url(payload.get("url") if isinstance(payload.get("url"), str) else None)
        if validate_service_url(url, require_https_unless_local=True):
            return str(url)
    static_url = _safe_checkout_url(settings.billing_portal_url)
    if static_url:
        return static_url
    raise HTTPException(status_code=503, detail="Billing portal is not configured.")


# ---------------------------------------------------------------------------
# Event ledger and idempotent stateful processing
# ---------------------------------------------------------------------------


def list_billing_events(limit: int = 20) -> list[BillingEventEntry]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, provider, event_id, event_type, status, summary, received_at,
                   processed_at, attempts, last_error
            FROM billing_events
            ORDER BY received_at DESC, id DESC
            LIMIT ?
            """,
            (max(1, min(limit, 100)),),
        ).fetchall()
    return [
        BillingEventEntry(
            id=int(r["id"]),
            provider=str(r["provider"]),
            event_id=str(r["event_id"]),
            event_type=str(r["event_type"]),
            status=str(r["status"]),
            summary=str(r["summary"] or ""),
            received_at=str(r["received_at"]),
            processed_at=r["processed_at"],
            attempts=int(r["attempts"] or 1),
            last_error=r["last_error"],
        )
        for r in rows
    ]


def get_billing_overview(*, include_events: bool = True) -> BillingOverview:
    sub = get_subscription_state()
    flags, limits = get_effective_entitlements(sub)
    usage = get_usage()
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
            checkout_url=None,
        )
        for spec in PLAN_DEFINITIONS.values()
    ]
    return BillingOverview(
        enforce_plans=settings.enforce_plans,
        billing_provider=settings.billing_provider,
        stripe_webhook_configured=bool(settings.stripe_webhook_secret),
        lemon_squeezy_webhook_configured=bool(settings.lemon_squeezy_webhook_secret),
        checkout_configured=checkout_configured(),
        billing_portal_url=_safe_checkout_url(settings.billing_portal_url),
        subscription=sub,
        effective_features=flags,
        effective_limits=limits,
        usage=usage,
        plans=plans,
        recent_events=list_billing_events(limit=15) if include_events else [],
    )


def _mark_event_failed(event_id: str, error: str) -> None:
    try:
        with get_db() as conn:
            conn.execute(
                """
                UPDATE billing_events
                SET status = 'failed', last_error = ?, processed_at = NULL
                WHERE event_id = ? AND status = 'processing'
                """,
                (error[:300], event_id),
            )
    except Exception:  # pragma: no cover - best effort ledger update
        logger.exception("Could not mark billing event %s as failed", event_id)


def _process_event(
    *,
    provider: str,
    event_id: str,
    event_type: str,
    provider_event_at: str,
    payload: bytes,
    handler: Callable[[sqlite3.Connection], dict],
) -> dict:
    now = utc_now_iso()
    payload_hash = hashlib.sha256(payload).hexdigest()
    claim = "duplicate"

    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM billing_events WHERE event_id = ?", (event_id,)
        ).fetchone()
        if existing is None:
            try:
                conn.execute(
                    """
                    INSERT INTO billing_events (
                        provider, event_id, event_type, status, summary, received_at,
                        provider_event_at, attempts, payload_sha256
                    ) VALUES (?, ?, ?, 'processing', ?, ?, ?, 1, ?)
                    """,
                    (provider, event_id, event_type, event_type[:400], now, provider_event_at, payload_hash),
                )
                claim = "claimed"
            except sqlite3.IntegrityError:
                claim = "duplicate"
        else:
            status = str(existing["status"])
            if status in ("processed", "ignored"):
                claim = "duplicate"
            elif status == "failed":
                conn.execute(
                    """
                    UPDATE billing_events
                    SET status = 'processing', attempts = COALESCE(attempts, 1) + 1,
                        event_type = ?, provider_event_at = ?, last_error = NULL, processed_at = NULL
                    WHERE event_id = ?
                    """,
                    (event_type, provider_event_at, event_id),
                )
                claim = "reclaimed"
            elif status == "processing":
                received = _parse_iso(existing["received_at"])
                now_dt = _parse_iso(now)
                age = (now_dt - received).total_seconds() if (received and now_dt) else 0.0
                if age > 60:
                    conn.execute(
                        """
                        UPDATE billing_events
                        SET status = 'processing', attempts = COALESCE(attempts, 1) + 1,
                            last_error = NULL, processed_at = NULL
                        WHERE event_id = ?
                        """,
                        (event_id,),
                    )
                    claim = "reclaimed"
                else:
                    claim = "in_progress"

    if claim == "duplicate":
        return {"status": "duplicate", "event_id": event_id}
    if claim == "in_progress":
        # Not a success: a 2xx would stop the provider from retrying if the other attempt fails.
        raise HTTPException(status_code=409, detail="This webhook event is already being processed.")

    try:
        with get_db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            outcome = handler(conn)
            final_status = "ignored" if outcome.get("ignored") else "processed"
            summary = str(outcome.get("summary") or event_type)[:400]
            conn.execute(
                """
                UPDATE billing_events
                SET status = ?, summary = ?, processed_at = ?, last_error = NULL
                WHERE event_id = ?
                """,
                (final_status, summary, utc_now_iso(), event_id),
            )
        return {
            "status": "ok" if final_status == "processed" else "ignored",
            "event_id": event_id,
            "event_type": event_type,
            "summary": summary,
        }
    except HTTPException as exc:
        _mark_event_failed(event_id, str(exc.detail))
        raise
    except Exception as exc:
        _mark_event_failed(event_id, f"{type(exc).__name__}: {exc}")
        logger.exception("Webhook processing failed for %s/%s", provider, event_id)
        raise HTTPException(
            status_code=500, detail="Webhook processing failed; the provider will retry."
        ) from exc


# ---------------------------------------------------------------------------
# Stripe
# ---------------------------------------------------------------------------


def verify_stripe_signature(
    payload: bytes, sig_header: str, secret: str, tolerance: int = STRIPE_TOLERANCE_SECONDS
) -> bool:
    if not sig_header or not secret:
        return False
    timestamp: str | None = None
    signatures: list[str] = []
    for part in sig_header.split(","):
        if "=" not in part:
            continue
        key, value = part.strip().split("=", 1)
        if key == "t":
            timestamp = value.strip()
        elif key == "v1":
            signatures.append(value.strip())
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


def _stripe_id(value: object) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, dict):
        nested = value.get("id")
        if isinstance(nested, str) and nested.strip():
            return nested.strip()
    return None


def _dict(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def _stripe_rows(container: object) -> list[dict]:
    data = _dict(container).get("data")
    return [row for row in data if isinstance(row, dict)] if isinstance(data, list) else []


def _stripe_row_price_id(row: dict) -> str | None:
    """Price id of a subscription item or invoice line, before and after API 2025-03-31."""
    return (
        _stripe_id(row.get("price"))
        or _stripe_id(row.get("plan"))
        or _stripe_id(_dict(_dict(row.get("pricing")).get("price_details")).get("price"))
    )


def _stripe_invoice_subscription_id(obj: dict) -> str | None:
    """Subscription behind an invoice (moved under `parent` in API 2025-03-31)."""
    direct = _stripe_id(obj.get("subscription")) or _stripe_id(
        _dict(_dict(obj.get("parent")).get("subscription_details")).get("subscription")
    )
    if direct:
        return direct
    for line in _stripe_rows(obj.get("lines")):
        nested = _stripe_id(line.get("subscription")) or _stripe_id(
            _dict(_dict(line.get("parent")).get("subscription_item_details")).get("subscription")
        )
        if nested:
            return nested
    return None


def _map_stripe_price_to_plan(price_id: str | None, fallback_plan: str | None = None) -> str | None:
    """Resolve a Stripe price id to a plan.

    Returns "pro"/"free" for a verified mapping, or None when the event carries no verified price
    information (so callers never downgrade or upgrade on unverified metadata).
    """
    if price_id:
        if settings.stripe_price_pro and price_id == settings.stripe_price_pro:
            return "pro"
        return None
    if not settings.stripe_price_pro and fallback_plan and fallback_plan.lower() in VALID_PLANS:
        return fallback_plan.lower()
    return None


def _stripe_plan_for_object(obj: dict) -> str | None:
    rows = [*_stripe_rows(obj.get("items")), *_stripe_rows(obj.get("lines"))]
    price_ids = [price for row in rows if (price := _stripe_row_price_id(row))]
    if not price_ids and (legacy_plan := _stripe_id(obj.get("plan"))):
        price_ids = [legacy_plan]
    # A subscription or invoice may carry add-ons next to the Pro price.
    price_id = next((p for p in price_ids if p == settings.stripe_price_pro), None) or next(
        iter(price_ids), None
    )
    metadata = _dict(obj.get("metadata"))
    fallback = metadata.get("plan") if isinstance(metadata.get("plan"), str) else None
    return _map_stripe_price_to_plan(price_id, fallback)


def _map_stripe_status(raw: object) -> str:
    status = str(raw or "").lower()
    mapping = {
        "active": "active",
        "trialing": "trial",
        "past_due": "past_due",
        "unpaid": "past_due",
        "canceled": "canceled",
        "incomplete": "past_due",
        "incomplete_expired": "expired",
        "paused": "canceled",
    }
    return mapping.get(status, "canceled")


def _stripe_period(obj: dict, edge: str) -> str | None:
    """Billing period "start" or "end" of a subscription or invoice.

    Since API 2025-03-31 the period lives on each subscription item instead of the subscription.
    """
    value = _unix_to_iso(obj.get(f"current_period_{edge}"))
    if value:
        return value
    items = _stripe_rows(obj.get("items"))
    pro_items = [i for i in items if _stripe_row_price_id(i) == settings.stripe_price_pro]
    dates = [_unix_to_iso(i.get(f"current_period_{edge}")) for i in (pro_items or items)]
    dates += [
        _unix_to_iso(_dict(line.get("period")).get(edge)) for line in _stripe_rows(obj.get("lines"))
    ]
    known = [d for d in dates if d]
    return max(known) if known else None


def _handle_stripe_event(conn: sqlite3.Connection, event_id: str, event_type: str, event_at: str, obj: dict) -> dict:
    metadata = obj.get("metadata") if isinstance(obj.get("metadata"), dict) else {}
    customer_id = _stripe_id(obj.get("customer"))
    customer_email = obj.get("customer_email") or (
        obj.get("customer_details", {}).get("email")
        if isinstance(obj.get("customer_details"), dict)
        else None
    ) or metadata.get("customer_email")

    if event_type == "checkout.session.completed":
        payment_status = str(obj.get("payment_status") or "").lower()
        if payment_status not in ("paid", "no_payment_required"):
            return {"ignored": True, "summary": f"checkout not paid (payment_status={payment_status or 'missing'})"}
        sub_id = _stripe_id(obj.get("subscription"))
        plan = _stripe_plan_for_object(obj)
        if plan is None:
            if sub_id and customer_id:
                # Link customer/subscription identifiers without touching entitlement; the
                # subscription.created/updated event carries the verifiable price.
                current = _load_license_row(conn, normalize=False)
                if not current["external_subscription_id"]:
                    conn.execute(
                        "UPDATE license_state SET external_customer_id = COALESCE(external_customer_id, ?), external_subscription_id = ?, customer_email = COALESCE(customer_email, ?) WHERE id = 1",
                        (customer_id, sub_id, customer_email),
                    )
            return {
                "ignored": True,
                "summary": "paid checkout without verifiable price; awaiting subscription event",
            }
        effective = "free" if plan == "free" else plan
        if effective == "free":
            return {"ignored": True, "summary": "checkout price does not map to a paid plan"}
        applied, message = _apply_license_state(
            conn,
            provider="stripe",
            event_id=event_id,
            event_at=event_at,
            plan=effective,
            status="active",
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            cancel_at_period_end=False,
        )
        return {"ignored": not applied, "summary": message}

    if event_type in (
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.paused",
        "customer.subscription.resumed",
    ):
        sub_id = _stripe_id(obj.get("id"))
        plan = _stripe_plan_for_object(obj)
        status = _map_stripe_status(obj.get("status"))
        current = _load_license_row(conn, normalize=False)
        if plan is None:
            if not sub_id or str(current["external_subscription_id"] or "") != sub_id:
                return {"ignored": True, "summary": "subscription price does not map to Pro"}
            plan = str(current["plan"])
        if status not in ENTITLED_STATUSES and _other_subscription_is_entitled(current, sub_id):
            return {"ignored": True, "summary": "license already covered by another subscription"}
        applied, message = _apply_license_state(
            conn,
            provider="stripe",
            event_id=event_id,
            event_at=event_at,
            plan=plan,
            status=status,
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            current_period_start=_stripe_period(obj, "start"),
            current_period_end=_stripe_period(obj, "end"),
            trial_ends_at=_unix_to_iso(obj.get("trial_end")),
            cancel_at_period_end=bool(obj.get("cancel_at_period_end", False)),
        )
        return {"ignored": not applied, "summary": message}

    if event_type == "customer.subscription.deleted":
        sub_id = _stripe_id(obj.get("id"))
        current = _load_license_row(conn, normalize=False)
        plan = str(current["plan"]) if str(current["plan"]) in VALID_PLANS else "free"
        if sub_id and current["external_subscription_id"] and str(current["external_subscription_id"]) != sub_id:
            return {"ignored": True, "summary": "deleted event for a different subscription"}
        applied, message = _apply_license_state(
            conn,
            provider="stripe",
            event_id=event_id,
            event_at=event_at,
            plan=plan,
            status="canceled",
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            cancel_at_period_end=False,
        )
        return {"ignored": not applied, "summary": message}

    if event_type in ("invoice.paid", "invoice.payment_succeeded"):
        sub_id = _stripe_invoice_subscription_id(obj)
        if not sub_id:
            return {"ignored": True, "summary": "invoice event without subscription id"}
        plan = _stripe_plan_for_object(obj)
        current = _load_license_row(conn, normalize=False)
        same_sub = str(current["external_subscription_id"] or "") == sub_id
        if plan is None:
            if same_sub and str(current["plan"]) == "pro":
                plan = "pro"
            else:
                return {"ignored": True, "summary": "invoice without verifiable Pro price"}
        if plan != "pro":
            return {"ignored": True, "summary": "invoice price does not map to Pro"}
        applied, message = _apply_license_state(
            conn,
            provider="stripe",
            event_id=event_id,
            event_at=event_at,
            plan="pro",
            status="active",
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            current_period_end=_future_period_end(_stripe_period(obj, "end"), current),
            cancel_at_period_end=False,
        )
        return {"ignored": not applied, "summary": message}

    if event_type == "invoice.payment_failed":
        sub_id = _stripe_invoice_subscription_id(obj)
        current = _load_license_row(conn, normalize=False)
        same_sub = bool(sub_id and str(current["external_subscription_id"] or "") == sub_id)
        plan = _stripe_plan_for_object(obj)
        if plan is None and same_sub and str(current["plan"]) == "pro":
            plan = "pro"
        if plan != "pro":
            return {"ignored": True, "summary": "payment failure without verified Pro subscription"}
        if current["external_subscription_id"] and sub_id and str(current["external_subscription_id"]) != sub_id:
            return {"ignored": True, "summary": "payment failure for a different subscription"}
        applied, message = _apply_license_state(
            conn,
            provider="stripe",
            event_id=event_id,
            event_at=event_at,
            plan="pro",
            status="past_due",
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            cancel_at_period_end=False,
        )
        return {"ignored": not applied, "summary": message}

    if event_type == "charge.refunded":
        amount = int(obj.get("amount") or 0)
        refunded = int(obj.get("amount_refunded") or 0)
        if not (obj.get("refunded") or (amount > 0 and refunded >= amount)):
            return {"ignored": True, "summary": "partial refund ignored"}
        current = _load_license_row(conn, normalize=False)
        if not customer_id or str(current["external_customer_id"] or "") != customer_id:
            return {"ignored": True, "summary": "refund for a different customer"}
        applied, message = _apply_license_state(
            conn,
            provider="stripe",
            event_id=event_id,
            event_at=event_at,
            status="refunded",
            cancel_at_period_end=False,
            external_customer_id=customer_id,
        )
        return {"ignored": not applied, "summary": message}

    return {"ignored": False, "summary": f"no-op for {event_type}"}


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

    event_id = str(event.get("id") or "").strip()[:200]
    event_type = str(event.get("type") or "").strip()[:160]
    data_field = event.get("data")
    obj = data_field.get("object") if isinstance(data_field, dict) else {}
    if not isinstance(obj, dict):
        obj = {}
    if not event_id or not event_type:
        raise HTTPException(status_code=400, detail="Missing Stripe event id or type.")
    event_at = _unix_to_iso(event.get("created")) or utc_now_iso()

    return _process_event(
        provider="stripe",
        event_id=event_id,
        event_type=event_type,
        provider_event_at=event_at,
        payload=payload,
        handler=lambda conn: _handle_stripe_event(conn, event_id, event_type, event_at, obj),
    )


# ---------------------------------------------------------------------------
# Lemon Squeezy
# ---------------------------------------------------------------------------


def verify_lemon_squeezy_signature(payload: bytes, sig_header: str, secret: str) -> bool:
    if not sig_header or not secret:
        return False
    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig_header.strip().lower())


def _map_lemon_variant_to_plan(variant_id: str | None, fallback_plan: str | None = None) -> str | None:
    if variant_id:
        if settings.lemon_squeezy_variant_pro and str(variant_id) == settings.lemon_squeezy_variant_pro:
            return "pro"
        return None
    if (
        not settings.lemon_squeezy_variant_pro
        and fallback_plan
        and fallback_plan.lower() in VALID_PLANS
    ):
        return fallback_plan.lower()
    return None


def _lemon_plan(attrs: dict, custom_data: dict) -> str | None:
    variant_id: str | None = None
    if attrs.get("variant_id") is not None:
        variant_id = str(attrs.get("variant_id"))
    elif attrs.get("first_order_item") is not None or attrs.get("first_subscription_item") is not None:
        item = attrs.get("first_subscription_item") or attrs.get("first_order_item")
        if isinstance(item, dict) and item.get("variant_id") is not None:
            variant_id = str(item.get("variant_id"))
    fallback = custom_data.get("plan") if isinstance(custom_data.get("plan"), str) else None
    return _map_lemon_variant_to_plan(variant_id, fallback)


def _lemon_status(raw: object) -> str:
    status = str(raw or "").lower()
    mapping = {
        "active": "active",
        "on_trial": "trial",
        "past_due": "past_due",
        "unpaid": "past_due",
        "cancelled": "canceled",
        "canceled": "canceled",
        "expired": "expired",
        "paused": "canceled",
    }
    return mapping.get(status, "canceled")


def _lemon_event_at(attrs: dict) -> str:
    # Never `renews_at`: a future date would make every later event look stale.
    for key in ("updated_at", "created_at"):
        parsed = _normalize_iso(attrs.get(key))
        if parsed:
            return parsed
    return utc_now_iso()


def _lemon_subscription_id(event_type: str, data: dict, attrs: dict) -> str | None:
    """Subscription objects carry their id in `data.id`; invoices in `subscription_id`."""
    if attrs.get("subscription_id") is not None:
        return str(attrs["subscription_id"])
    data_type = str(data.get("type") or "")
    is_subscription = data_type == "subscriptions" or (
        not data_type
        and event_type.startswith("subscription_")
        and not event_type.startswith("subscription_payment_")
    )
    return str(data["id"]) if is_subscription and data.get("id") is not None else None


def _handle_lemon_event(
    conn: sqlite3.Connection, event_id: str, event_type: str, data: dict, custom_data: dict
) -> dict:
    attrs = _dict(data.get("attributes"))
    event_at = _lemon_event_at(attrs)
    variant_plan = _lemon_plan(attrs, custom_data)
    customer_email = attrs.get("user_email")
    customer_id = str(attrs["customer_id"]) if attrs.get("customer_id") is not None else None
    sub_id = _lemon_subscription_id(event_type, data, attrs)
    trial_ends = _normalize_iso(attrs.get("trial_ends_at")) or (
        _normalize_iso(attrs.get("renews_at")) if str(attrs.get("status") or "").lower() == "on_trial" else None
    )
    ends_at = _parse_iso(attrs.get("ends_at"))
    current = _load_license_row(conn, normalize=False)
    period_end = _future_period_end(
        _normalize_iso(attrs.get("renews_at") or attrs.get("ends_at")), current
    )
    plan = variant_plan
    if plan is None:
        if not sub_id or str(current["external_subscription_id"] or "") != sub_id:
            return {"ignored": True, "summary": "event does not concern the Pro variant"}
        plan = str(current["plan"]) if str(current["plan"]) in VALID_PLANS else "free"

    def apply(**overrides: Any) -> dict:
        if overrides.get("status") not in ENTITLED_STATUSES and _other_subscription_is_entitled(
            current, sub_id
        ):
            return {"ignored": True, "summary": "license already covered by another subscription"}
        kwargs = dict(
            provider="lemon_squeezy",
            event_id=event_id,
            event_at=event_at,
            plan=plan,
            customer_email=customer_email,
            external_customer_id=customer_id,
            external_subscription_id=sub_id,
            current_period_end=period_end,
            cancel_at_period_end=False,
        )
        kwargs.update(overrides)
        applied, message = _apply_license_state(conn, **kwargs)
        return {"ignored": not applied, "summary": message}

    if event_type in ("subscription_created", "subscription_updated"):
        raw_status = str(attrs.get("status") or "").lower()
        status = _lemon_status(raw_status)
        cancel_flag = bool(attrs.get("cancelled", False))
        if raw_status == "cancelled":
            if ends_at is not None and ends_at > datetime.now(timezone.utc):
                status = "active" if plan == "pro" else "free"
                cancel_flag = True
            else:
                status = "canceled"
        if plan == "free" and status in ENTITLED_STATUSES:
            status = "free"
        return apply(status=status, trial_ends_at=trial_ends, cancel_at_period_end=cancel_flag)

    if event_type == "subscription_cancelled":
        if ends_at is not None and ends_at > datetime.now(timezone.utc) and plan == "pro":
            return apply(status="active", cancel_at_period_end=True, current_period_end=ends_at.isoformat())
        return apply(status="canceled", cancel_at_period_end=False)

    if event_type == "subscription_expired":
        return apply(status="expired", cancel_at_period_end=False)

    if event_type == "subscription_paused":
        return apply(status="canceled", cancel_at_period_end=False)

    if event_type in ("subscription_unpaused", "subscription_resumed", "subscription_payment_success", "subscription_payment_recovered"):
        if plan != "pro":
            return {"ignored": True, "summary": "recovery event without verified Pro variant"}
        return apply(status="active", trial_ends_at=trial_ends, cancel_at_period_end=False)

    if event_type == "subscription_payment_failed":
        if plan != "pro":
            return {"ignored": True, "summary": "payment failure without verified Pro variant"}
        return apply(status="past_due", cancel_at_period_end=False)

    if event_type in ("order_created", "order_paid"):
        if variant_plan != "pro":
            return {"ignored": True, "summary": "order without verified Pro variant"}
        return apply(status="active", plan="pro", trial_ends_at=trial_ends, cancel_at_period_end=False)

    if event_type in ("order_refunded", "subscription_payment_refunded"):
        if str(attrs.get("status") or "").lower() == "partial_refund":
            return {"ignored": True, "summary": "partial refund ignored"}
        known_customer = str(current["external_customer_id"] or "")
        if known_customer and customer_id and known_customer != customer_id:
            return {"ignored": True, "summary": "refund for a different customer"}
        return apply(status="refunded", plan="free", cancel_at_period_end=False)

    return {"ignored": False, "summary": f"no-op for {event_type}"}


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
    event_type = str(meta.get("event_name") or "").strip()[:160]
    custom_data = meta.get("custom_data") if isinstance(meta.get("custom_data"), dict) else {}
    if not event_type:
        raise HTTPException(status_code=400, detail="Missing Lemon Squeezy event_name.")
    # The body hash is what identifies one delivery (retries resend the same body): `webhook_id`
    # alone may name the endpoint, which would turn every later event into a "duplicate".
    digest = hashlib.sha256(payload).hexdigest()[:32]
    webhook_id = str(meta.get("webhook_id") or "").strip()[:150]
    event_id = f"{webhook_id}:{digest}" if webhook_id else digest
    provider_event_at = _lemon_event_at(attrs)

    return _process_event(
        provider="lemon_squeezy",
        event_id=event_id,
        event_type=event_type,
        provider_event_at=provider_event_at,
        payload=payload,
        handler=lambda conn: _handle_lemon_event(conn, event_id, event_type, data, custom_data),
    )

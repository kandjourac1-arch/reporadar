from fastapi import APIRouter, Depends, HTTPException, Request

from app.config import settings
from app.schemas import (
    BillingEventEntry,
    BillingOverview,
    CheckoutRequest,
    UserProfile,
)
from app.services.auth import get_current_user, require_admin
from app.services.billing import (
    create_checkout,
    create_portal_session,
    get_billing_overview,
    list_billing_events,
    process_lemon_squeezy_webhook,
    process_stripe_webhook,
)

router = APIRouter(prefix="/api/billing", tags=["Billing & Plans"])


async def _read_bounded_body(request: Request) -> bytes:
    max_bytes = settings.webhook_max_body_bytes
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > max_bytes:
                raise HTTPException(status_code=413, detail="Webhook payload too large.")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header.")
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(status_code=413, detail="Webhook payload too large.")
        chunks.append(chunk)
    return b"".join(chunks)


@router.get("/plans", response_model=BillingOverview)
def get_plans(user: UserProfile = Depends(get_current_user)) -> BillingOverview:
    is_admin = (not settings.auth_required) or user.role in ("owner", "admin")
    return get_billing_overview(include_events=is_admin)


@router.get("/events", response_model=list[BillingEventEntry])
def get_events(_: UserProfile = Depends(require_admin)) -> list[BillingEventEntry]:
    return list_billing_events(limit=30)


@router.post("/checkout")
def checkout(
    req: CheckoutRequest,
    user: UserProfile = Depends(get_current_user),
) -> dict:
    email = user.email if "@" in user.email and not user.email.endswith(".local") else None
    return create_checkout(req.plan, email)


@router.post("/portal")
def billing_portal(
    _: UserProfile = Depends(get_current_user),
) -> dict:
    return {"portal_url": create_portal_session()}


@router.post("/webhooks/stripe")
async def stripe_webhook(request: Request) -> dict:
    payload = await _read_bounded_body(request)
    sig_header = request.headers.get("stripe-signature", "")
    return process_stripe_webhook(payload, sig_header)


@router.post("/webhooks/lemon-squeezy")
async def lemon_squeezy_webhook(request: Request) -> dict:
    payload = await _read_bounded_body(request)
    sig_header = request.headers.get("x-signature", "")
    return process_lemon_squeezy_webhook(payload, sig_header)

from fastapi import APIRouter, HTTPException, Request

from app.config import settings
from app.schemas import BillingEventEntry, BillingOverview, PlanSimulateRequest, SubscriptionState
from app.services.billing import (
    get_billing_overview,
    is_simulation_allowed,
    list_billing_events,
    process_lemon_squeezy_webhook,
    process_stripe_webhook,
    update_subscription,
)

router = APIRouter(prefix="/api/billing", tags=["Billing & Plans"])


@router.get("/plans", response_model=BillingOverview)
def get_plans() -> BillingOverview:
    return get_billing_overview()


@router.get("/events", response_model=list[BillingEventEntry])
def get_events() -> list[BillingEventEntry]:
    return list_billing_events(limit=30)


@router.post("/plan/simulate", response_model=SubscriptionState)
def simulate_plan(req: PlanSimulateRequest) -> SubscriptionState:
    if not is_simulation_allowed():
        raise HTTPException(
            status_code=403,
            detail=(
                "Plan simulation is disabled while ENFORCE_PLANS=true with a live billing provider "
                f"({settings.billing_provider}). Use checkout/webhooks to change plans."
            ),
        )
    return update_subscription(
        plan=req.plan,
        status="active",
        provider="local_preview",
        customer_email=req.customer_email,
        cancel_at_period_end=False,
    )


@router.post("/webhooks/stripe")
async def stripe_webhook(request: Request) -> dict:
    payload = await request.body()
    sig_header = request.headers.get("stripe-signature", "")
    return process_stripe_webhook(payload, sig_header)


@router.post("/webhooks/lemon-squeezy")
async def lemon_squeezy_webhook(request: Request) -> dict:
    payload = await request.body()
    sig_header = request.headers.get("x-signature", "")
    return process_lemon_squeezy_webhook(payload, sig_header)

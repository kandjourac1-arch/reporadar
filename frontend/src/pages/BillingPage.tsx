import { useEffect, useState } from "react";
import {
  Check,
  CreditCard,
  ExternalLink,
  Gauge,
  Lock,
  ShieldCheck,
  Sparkles,
  Webhook,
} from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { Skeleton } from "../components/ui";
import type { BillingOverview } from "../types";
import { isSafeHttpUrl } from "../utils/format";

function UsageBar({ label, current, max }: { label: string; current: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((current / max) * 100)) : 0;
  const nearLimit = pct >= 85;
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3 text-[12px]">
        <span className="font-medium text-ink-secondary">{label}</span>
        <span
          className={`text-[11.5px] font-semibold tabular-nums ${
            nearLimit ? "text-warn" : "text-ink"
          }`}
        >
          {current} <span className="font-normal text-ink-muted">/ {max}</span>
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-ink-muted/15"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={current}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-700 ease-out ${
            nearLimit
              ? "bg-gradient-to-r from-warn to-pink"
              : "bg-gradient-to-r from-accent to-teal"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function BillingSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading billing overview">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="panel space-y-4 p-6">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-[13px]" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="panel space-y-4 p-6">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-10 w-28" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-5/6" />
            <Skeleton className="h-10 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function BillingPage() {
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getBillingOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing overview.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Return from the hosted checkout (?tab=billing&checkout=…). The license itself only
    // changes when the provider's signed webhook arrives, so never announce it as active here.
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("checkout");
    if (!outcome) return;
    setNotice(
      outcome === "success"
        ? "Payment submitted. Pro activates as soon as the provider confirms it — reload this page in a moment."
        : "Checkout was closed. Your plan has not changed."
    );
    params.delete("checkout");
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  }, []);

  const handleCheckout = async (planKey: "pro") => {
    setBusy(planKey);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createCheckout(planKey);
      if (!isSafeHttpUrl(res.checkout_url)) {
        throw new Error("Checkout URL is not a safe HTTP(S) address.");
      }
      window.location.assign(res.checkout_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start checkout.");
      setBusy(null);
    }
  };

  const handlePortal = async () => {
    setBusy("portal");
    setError(null);
    setNotice(null);
    try {
      const res = await api.openBillingPortal();
      if (!isSafeHttpUrl(res.portal_url)) {
        throw new Error("Billing portal URL is not a safe HTTP(S) address.");
      }
      window.location.assign(res.portal_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open the billing portal.");
      setBusy(null);
    }
  };

  const effectivePlan = overview?.subscription.effective_plan ?? "free";
  const canPortal =
    Boolean(overview?.billing_portal_url) || overview?.billing_provider === "stripe";

  return (
    <div className="space-y-6">
      <PageHeader
        index="08"
        section="System"
        title="Plans & License"
        description="Optional Pro license for this local instance, verified through Stripe or Lemon Squeezy webhooks."
        actions={
          overview ? (
            <>
              <span
                className={`chip px-3 py-1.5 text-[11px] font-semibold ${
                  overview.enforce_plans && effectivePlan !== "pro"
                    ? "chip-warn"
                    : "chip-success"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.9} />
                {!overview.enforce_plans
                  ? "Local · all features unlocked"
                  : effectivePlan === "pro"
                  ? "Pro license active"
                  : "Free plan"}
              </span>
              {canPortal && (
                <button
                  type="button"
                  onClick={() => void handlePortal()}
                  disabled={busy !== null}
                  className="btn-secondary"
                >
                  Manage billing
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              )}
            </>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {notice && (
        <div className="notice-ok" role="status">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.8} />
          <span>{notice}</span>
        </div>
      )}

      {loading && !overview ? (
        <BillingSkeleton />
      ) : overview ? (
        <>
          {/* Subscription + usage */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="panel flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-[14px] border border-accent/25 bg-accent/[0.13] text-accent">
                    <CreditCard className="h-[19px] w-[19px]" strokeWidth={1.8} />
                  </span>
                  <div>
                    <p className="eyebrow text-[10px]">Local license</p>
                    <h2 className="mt-1 font-display text-[26px] font-semibold capitalize leading-none tracking-[-0.04em] text-ink">
                      {overview.subscription.plan}
                    </h2>
                  </div>
                </div>
                <span className="chip px-2.5 py-1 text-[10.5px] capitalize">
                  {overview.subscription.status}
                </span>
              </div>

              <dl className="space-y-0 divide-y divide-rule/55 border-t border-rule/60 text-[12.5px]">
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-ink-muted">Effective plan</dt>
                  <dd className="font-medium capitalize text-ink">{effectivePlan}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-ink-muted">Billing provider</dt>
                  <dd className="font-medium capitalize text-ink">
                    {overview.subscription.billing_provider === "none"
                      ? "None"
                      : overview.subscription.billing_provider.replace("_", " ")}
                  </dd>
                </div>
                {overview.subscription.customer_email && (
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-ink-muted">Customer email</dt>
                    <dd className="truncate font-medium text-ink">
                      {overview.subscription.customer_email}
                    </dd>
                  </div>
                )}
                {overview.subscription.current_period_end && (
                  <div className="flex items-center justify-between gap-4 py-3">
                    <dt className="text-ink-muted">
                      {overview.subscription.cancel_at_period_end ? "Ends" : "Renews"}
                    </dt>
                    <dd className="font-medium tabular-nums text-ink">
                      {new Date(overview.subscription.current_period_end).toLocaleDateString()}
                    </dd>
                  </div>
                )}
              </dl>

              <p className="mt-auto rounded-2xl border border-rule/55 bg-canvas/25 px-4 py-3 text-[11.5px] leading-relaxed text-ink-muted">
                License state is stored locally in SQLite and only changes after a verified
                webhook from the configured payment provider.
              </p>
            </section>

            <section className="panel flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-[14px] border border-teal/25 bg-teal/[0.13] text-teal">
                    <Gauge className="h-[19px] w-[19px]" strokeWidth={1.8} />
                  </span>
                  <div>
                    <p className="eyebrow text-[10px]">Current usage</p>
                    <h2 className="mt-1 font-display text-[19px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                      Usage vs plan limits
                    </h2>
                  </div>
                </div>
              </div>

              <div className="space-y-4 border-t border-rule/60 pt-5">
                <UsageBar
                  label="Collections"
                  current={overview.usage.collections_count}
                  max={overview.effective_limits.max_collections}
                />
                <UsageBar
                  label="Saved digests"
                  current={overview.usage.saved_digests_count}
                  max={overview.effective_limits.max_saved_digests}
                />
              </div>

              <div className="mt-auto grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl border border-rule/60 bg-canvas/25 px-4 py-3">
                  <p className="text-[10.5px] font-medium text-ink-muted">Tracked repos</p>
                  <p className="mt-1 font-display text-[20px] font-semibold tabular-nums leading-none tracking-[-0.03em] text-ink">
                    {overview.usage.tracked_repos_count.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-2xl border border-rule/60 bg-canvas/25 px-4 py-3">
                  <p className="text-[10.5px] font-medium text-ink-muted">Saved analyses</p>
                  <p className="mt-1 font-display text-[20px] font-semibold tabular-nums leading-none tracking-[-0.03em] text-ink">
                    {overview.usage.saved_analyses_count.toLocaleString()}
                  </p>
                </div>
              </div>
            </section>
          </div>

          {/* Plans */}
          <section
            aria-label="Available plans"
            className="stagger grid grid-cols-1 items-stretch gap-4 md:grid-cols-2"
          >
            {overview.plans.map((plan) => {
              const isCurrent = effectivePlan === plan.key;
              const isRecommended = Boolean(plan.recommended);
              const isPro = plan.key === "pro";
              return (
                <article
                  key={plan.key}
                  className={`relative flex flex-col justify-between gap-6 overflow-hidden rounded-[22px] p-5 sm:p-6 ${
                    isRecommended
                      ? "border border-accent/40 bg-gradient-to-b from-accent/[0.16] via-surface/70 to-surface/40 shadow-[0_1px_0_rgb(255_255_255/0.08)_inset,0_28px_60px_-28px_rgb(var(--rr-accent-rgb)/0.55)] backdrop-blur-2xl"
                      : "panel panel-flat"
                  }`}
                >
                  {isRecommended && (
                    <div
                      className="pointer-events-none absolute -right-12 -top-14 h-40 w-40 rounded-full bg-accent/25 blur-3xl"
                      aria-hidden="true"
                    />
                  )}
                  <div className="relative space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-[22px] font-semibold tracking-[-0.03em] text-ink">
                        {plan.name}
                      </h2>
                      {isCurrent ? (
                        <span className="chip chip-accent px-2.5 py-0.5 text-[10.5px]">Current</span>
                      ) : isRecommended ? (
                        <span className="chip chip-accent px-2.5 py-0.5 text-[10.5px]">
                          <Sparkles className="h-3 w-3" strokeWidth={1.9} />
                          Pro
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-baseline gap-1.5">
                      <span className="font-display text-[42px] font-semibold leading-none tracking-[-0.05em] tabular-nums text-ink">
                        €{plan.price_eur_monthly}
                      </span>
                      <span className="text-[12px] font-medium text-ink-muted">/ month</span>
                    </div>

                    <p className="text-[12.5px] leading-relaxed text-ink-secondary">{plan.tagline}</p>

                    <ul className="space-y-2.5 border-t border-rule/60 pt-4">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5 text-[12.5px] text-ink">
                          <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-success/15 text-success">
                            <Check className="h-2.5 w-2.5" strokeWidth={2.4} />
                          </span>
                          <span className="leading-relaxed">{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="relative space-y-2 pt-2">
                    {isPro ? (
                      isCurrent ? (
                        <span className="btn-secondary w-full cursor-default opacity-70">
                          Active license
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy !== null || !overview.checkout_configured}
                          onClick={() => void handleCheckout("pro")}
                          className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-60"
                          title={
                            overview.checkout_configured
                              ? undefined
                              : "Configure Stripe, Lemon Squeezy or CHECKOUT_URL_PRO in backend/.env"
                          }
                        >
                          {busy === "pro" ? "Redirecting…" : "Activate Pro"}
                          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
                        </button>
                      )
                    ) : (
                      <p className="rounded-xl border border-rule/60 bg-canvas/20 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-muted">
                        Free plan is always available on this device. No account or card is needed
                        unless you activate Pro.
                      </p>
                    )}
                    {isPro && !overview.checkout_configured && !isCurrent && (
                      <p className="text-[11px] leading-relaxed text-ink-muted">
                        Checkout is not configured yet. Add provider credentials in{" "}
                        <code className="font-mono">backend/.env</code>.
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* Feature flags + webhooks */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="panel flex flex-col gap-4 p-5 sm:p-6">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-[11px] border border-violet/25 bg-violet/[0.13] text-violet">
                  <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                </span>
                <div>
                  <h2 className="font-display text-[17px] font-semibold tracking-[-0.025em] text-ink">
                    Effective feature flags
                  </h2>
                  <p className="text-[11.5px] text-ink-muted">Evaluated against your local license</p>
                </div>
              </div>
              <div className="divide-y divide-rule/55 border-t border-rule/60">
                {Object.entries(overview.effective_features).map(([flag, enabled]) => (
                  <div
                    key={flag}
                    className="flex items-center justify-between gap-3 py-3 text-[12.5px]"
                  >
                    <span className="truncate font-medium capitalize text-ink-secondary">
                      {flag.replace(/_/g, " ")}
                    </span>
                    {enabled ? (
                      <span className="chip chip-success shrink-0 px-2.5 py-0.5 text-[10.5px]">
                        <Check className="h-3 w-3" strokeWidth={2} /> On
                      </span>
                    ) : (
                      <span className="chip chip-warn shrink-0 px-2.5 py-0.5 text-[10.5px]">
                        <Lock className="h-3 w-3" strokeWidth={1.9} /> Locked
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="panel flex flex-col gap-4 p-5 sm:p-6">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-[11px] border border-teal/25 bg-teal/[0.13] text-teal">
                  <Webhook className="h-4 w-4" strokeWidth={1.8} />
                </span>
                <div>
                  <h2 className="font-display text-[17px] font-semibold tracking-[-0.025em] text-ink">
                    Webhook readiness
                  </h2>
                  <p className="text-[11.5px] text-ink-muted">Signed with HMAC-SHA256</p>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rule/60 bg-canvas/25 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">Stripe</p>
                    <code className="mt-0.5 block truncate font-mono text-[10.5px] text-ink-muted">
                      POST /api/billing/webhooks/stripe
                    </code>
                  </div>
                  <span
                    className={`chip shrink-0 px-2.5 py-0.5 text-[10.5px] ${
                      overview.stripe_webhook_configured ? "chip-success" : ""
                    }`}
                  >
                    {overview.stripe_webhook_configured ? "Configured" : "Not set"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rule/60 bg-canvas/25 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">Lemon Squeezy</p>
                    <code className="mt-0.5 block truncate font-mono text-[10.5px] text-ink-muted">
                      POST /api/billing/webhooks/lemon-squeezy
                    </code>
                  </div>
                  <span
                    className={`chip shrink-0 px-2.5 py-0.5 text-[10.5px] ${
                      overview.lemon_squeezy_webhook_configured ? "chip-success" : ""
                    }`}
                  >
                    {overview.lemon_squeezy_webhook_configured ? "Configured" : "Not set"}
                  </span>
                </div>
              </div>

              <p className="mt-auto rounded-2xl border border-rule/55 bg-canvas/20 p-3.5 text-[11.5px] leading-relaxed text-ink-muted">
                Configure secrets in <code className="font-mono text-ink">backend/.env</code> and
                set <code className="font-mono text-ink">ENFORCE_PLANS=true</code> to apply Free/Pro
                limits. Webhook secrets are never exposed to the browser.
              </p>
            </section>
          </div>

          {/* Recent events */}
          {overview.recent_events.length > 0 && (
            <section className="panel space-y-4 p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-[17px] font-semibold tracking-[-0.025em] text-ink">
                    Recent webhook events
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-ink-muted">
                    Latest billing events received by this instance
                  </p>
                </div>
                <span className="chip px-2.5 py-1 text-[10.5px] tabular-nums">
                  {overview.recent_events.length}
                </span>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-rule/60 bg-canvas/20">
                <table className="data-table min-w-[560px]">
                  <thead>
                    <tr>
                      <th className="pl-4">Provider</th>
                      <th>Event</th>
                      <th>Status</th>
                      <th className="pr-4 text-right">Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="pl-4 capitalize text-ink-secondary">
                          {ev.provider.replace("_", " ")}
                        </td>
                        <td className="font-mono text-[11.5px] text-ink">{ev.event_type}</td>
                        <td>
                          <span className="chip chip-accent px-2 py-0.5 text-[10.5px]">
                            {ev.status}
                          </span>
                        </td>
                        <td className="pr-4 text-right font-mono text-[11px] tabular-nums text-ink-muted">
                          {new Date(ev.received_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}

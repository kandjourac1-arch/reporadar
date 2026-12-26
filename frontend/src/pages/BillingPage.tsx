import { useEffect, useState } from "react";
import { Check, ExternalLink, Lock } from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import type { BillingOverview } from "../types";
import { isSafeHttpUrl } from "../utils/format";

function UsageBar({ label, current, max }: { label: string; current: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((current / max) * 100)) : 0;
  const nearLimit = pct >= 85;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-ink-secondary">{label}</span>
        <span
          className={`font-mono text-[11px] tabular-nums ${
            nearLimit ? "text-warn font-medium" : "text-ink"
          }`}
        >
          {current} / {max}
        </span>
      </div>
      <div className="h-[3px] bg-subtle overflow-hidden">
        <div
          className={`h-full transition-all ${nearLimit ? "bg-warn" : "bg-ink"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function BillingPage() {
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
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
  }, []);

  const handleSimulate = async (planKey: "free" | "pro" | "team") => {
    setSwitching(planKey);
    setError(null);
    setNotice(null);
    try {
      await api.simulatePlan(planKey);
      await load();
      setNotice(`Workspace preview switched to ${planKey.toUpperCase()} plan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update preview plan.");
    } finally {
      setSwitching(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="py-16 font-mono text-xs text-ink-muted text-center border-b border-rule">
        Loading plans & billing status…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        index="08"
        section="System"
        title="Plans & Billing"
        description="Open-core feature flags, plan limits, and verified Stripe / Lemon Squeezy webhook handlers."
        actions={
          overview ? (
            <>
              <span
                className={`font-mono text-[10px] uppercase tracking-[0.1em] px-2.5 py-1 border rounded-[2px] ${
                  overview.enforce_plans
                    ? "border-warn/40 text-warn"
                    : "border-accent/40 text-accent"
                }`}
              >
                {overview.enforce_plans ? "SaaS Enforcement Active" : "Local-First · Unlocked"}
              </span>
              {overview.billing_portal_url && isSafeHttpUrl(overview.billing_portal_url) && (
                <a
                  href={overview.billing_portal_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary"
                >
                  Manage Billing
                  <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                </a>
              )}
            </>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {notice && <div className="notice-ok">{notice}</div>}

      {overview && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 border-b border-rule divide-y md:divide-y-0 md:divide-x divide-rule -mt-2">
            <div className="py-5 md:pr-8 space-y-2">
              <div className="eyebrow">Active Subscription</div>
              <div className="flex items-baseline gap-3">
                <span className="font-display text-4xl font-normal capitalize text-ink">
                  {overview.subscription.plan}
                </span>
                <span className="tag-flat uppercase text-[10px]">
                  {overview.subscription.status}
                </span>
              </div>
              <div className="font-mono text-[11px] text-ink-muted space-y-0.5 pt-1">
                <div>Provider: {overview.subscription.billing_provider}</div>
                {overview.subscription.customer_email && (
                  <div>Email: {overview.subscription.customer_email}</div>
                )}
                {overview.subscription.current_period_end && (
                  <div>
                    Renews:{" "}
                    {new Date(overview.subscription.current_period_end).toLocaleDateString()}
                  </div>
                )}
              </div>
            </div>

            <div className="py-5 md:pl-8 space-y-3.5">
              <div className="eyebrow">Current Usage vs Limits</div>
              <UsageBar
                label="Collections"
                current={overview.usage.collections_count}
                max={overview.effective_limits.max_collections}
              />
              <UsageBar
                label="Saved Digests"
                current={overview.usage.saved_digests_count}
                max={overview.effective_limits.max_saved_digests}
              />
              <div className="font-mono text-[10px] text-ink-muted tabular-nums pt-0.5">
                Tracked repos: {overview.usage.tracked_repos_count} · Saved analyses:{" "}
                {overview.usage.saved_analyses_count}
              </div>
            </div>
          </div>

          <section className="grid grid-cols-1 md:grid-cols-3 border border-rule bg-surface divide-y md:divide-y-0 md:divide-x divide-rule rounded-[2px]">
            {overview.plans.map((plan) => {
              const isCurrent = overview.subscription.plan === plan.key;
              const safeCheckout = isSafeHttpUrl(plan.checkout_url);
              return (
                <div
                  key={plan.key}
                  className={`p-6 flex flex-col justify-between gap-6 ${
                    plan.recommended ? "border-t-2 border-t-accent" : ""
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-2xl font-normal text-ink">{plan.name}</h2>
                      {isCurrent ? (
                        <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-accent">
                          Current
                        </span>
                      ) : plan.recommended ? (
                        <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">
                          Recommended
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-baseline gap-1.5 pb-4 border-b border-rule">
                      <span className="font-display text-4xl font-normal tabular-nums text-ink">
                        €{plan.price_eur_monthly}
                      </span>
                      <span className="font-mono text-[11px] text-ink-muted">/month</span>
                    </div>
                    <p className="text-xs text-ink-secondary leading-relaxed">{plan.tagline}</p>
                    <ul className="space-y-2 pt-1">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5 text-xs text-ink">
                          <Check
                            className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2 pt-2">
                    {safeCheckout && plan.checkout_url ? (
                      <a
                        href={plan.checkout_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-primary w-full"
                      >
                        Checkout {plan.name}
                        <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                      </a>
                    ) : null}
                    {overview.simulation_allowed && (
                      <button
                        type="button"
                        disabled={isCurrent || switching !== null}
                        onClick={() => void handleSimulate(plan.key as "free" | "pro" | "team")}
                        className="btn-secondary w-full"
                      >
                        {isCurrent
                          ? "Active Plan"
                          : switching === plan.key
                          ? "Switching…"
                          : `Preview ${plan.name}`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="panel p-5 space-y-4">
              <div className="eyebrow pb-2 border-b border-rule text-ink">
                Effective Feature Flags
              </div>
              <div className="divide-y divide-rule">
                {Object.entries(overview.effective_features).map(([flag, enabled]) => (
                  <div
                    key={flag}
                    className="flex items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <span className="font-mono text-[11px] text-ink-secondary truncate">
                      {flag.replace(/_/g, " ")}
                    </span>
                    {enabled ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-accent uppercase tracking-[0.08em]">
                        <Check className="w-3 h-3" strokeWidth={1.75} /> On
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-warn uppercase tracking-[0.08em]">
                        <Lock className="w-3 h-3" strokeWidth={1.5} /> Locked
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="panel p-5 space-y-4">
              <div className="eyebrow pb-2 border-b border-rule text-ink">
                Webhook Readiness · HMAC-SHA256
              </div>
              <div className="divide-y divide-rule text-xs">
                <div className="flex items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium text-ink">Stripe</div>
                    <code className="font-mono text-[11px] text-ink-muted">
                      POST /api/billing/webhooks/stripe
                    </code>
                  </div>
                  <span
                    className={`font-mono text-[10px] uppercase tracking-[0.08em] ${
                      overview.stripe_webhook_configured ? "text-accent" : "text-ink-muted"
                    }`}
                  >
                    {overview.stripe_webhook_configured ? "Configured" : "Not set"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium text-ink">Lemon Squeezy</div>
                    <code className="font-mono text-[11px] text-ink-muted">
                      POST /api/billing/webhooks/lemon-squeezy
                    </code>
                  </div>
                  <span
                    className={`font-mono text-[10px] uppercase tracking-[0.08em] ${
                      overview.lemon_squeezy_webhook_configured ? "text-accent" : "text-ink-muted"
                    }`}
                  >
                    {overview.lemon_squeezy_webhook_configured ? "Configured" : "Not set"}
                  </span>
                </div>
              </div>
              <p className="font-mono text-[10px] text-ink-muted leading-relaxed">
                Configure secrets in <code className="text-ink">backend/.env</code> and set{" "}
                <code className="text-ink">ENFORCE_PLANS=true</code> when deploying as SaaS.
                Webhook secrets are never exposed to the browser.
              </p>
            </div>
          </div>

          {overview.recent_events.length > 0 && (
            <div className="panel p-5 space-y-3">
              <div className="eyebrow pb-2 border-b border-rule text-ink">
                Recent Webhook Events
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="eyebrow text-[10px] border-b border-rule">
                      <th className="py-2 pr-3 font-normal">Provider</th>
                      <th className="py-2 pr-3 font-normal">Event</th>
                      <th className="py-2 pr-3 font-normal">Status</th>
                      <th className="py-2 font-normal text-right">Received</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {overview.recent_events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2.5 pr-3 text-ink-secondary">{ev.provider}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-ink">
                          {ev.event_type}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-accent">
                          {ev.status}
                        </td>
                        <td className="py-2.5 text-right font-mono text-[11px] text-ink-muted tabular-nums">
                          {new Date(ev.received_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

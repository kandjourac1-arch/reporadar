import { useEffect, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Lock,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import type { BillingOverview } from "../types";
import { isSafeHttpUrl } from "../utils/format";

function UsageBar({ label, current, max }: { label: string; current: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((current / max) * 100)) : 0;
  const nearLimit = pct >= 85;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className={nearLimit ? "text-amber-300 font-medium" : "text-slate-200"}>
          {current} / {max}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${
            nearLimit ? "bg-amber-500" : "bg-indigo-500"
          }`}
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
    load();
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
      <div className="glass-card p-10 text-center text-sm text-slate-400">
        Loading plans & billing status...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2.5">
            <CreditCard className="w-6 h-6 text-indigo-400" />
            Plans & Billing (SaaS Ready)
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Open-Core feature flags, plan limits, and verified Stripe / Lemon Squeezy webhook handlers.
          </p>
        </div>

        {overview && (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-3 py-1 rounded-full text-xs font-medium border ${
                overview.enforce_plans
                  ? "bg-amber-500/15 border-amber-500/30 text-amber-300"
                  : "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
              }`}
            >
              {overview.enforce_plans
                ? "SaaS Enforcement Active"
                : "Local-First Mode (Unlocked)"}
            </span>
            {overview.billing_portal_url && isSafeHttpUrl(overview.billing_portal_url) && (
              <a
                href={overview.billing_portal_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                Manage Billing
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs rounded-lg px-4 py-2.5">
          {notice}
        </div>
      )}

      {overview && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="glass-card p-5 space-y-2">
              <div className="text-xs uppercase tracking-wider text-slate-400">
                Active Subscription
              </div>
              <div className="flex items-baseline gap-2.5">
                <span className="text-2xl font-bold capitalize text-slate-100">
                  {overview.subscription.plan}
                </span>
                <span className="px-2 py-0.5 rounded text-[11px] bg-indigo-500/20 text-indigo-300">
                  {overview.subscription.status}
                </span>
              </div>
              <div className="text-xs text-slate-400 space-y-0.5">
                <div>Provider: {overview.subscription.billing_provider}</div>
                {overview.subscription.customer_email && (
                  <div>Email: {overview.subscription.customer_email}</div>
                )}
                {overview.subscription.current_period_end && (
                  <div>
                    Renews/ends:{" "}
                    {new Date(overview.subscription.current_period_end).toLocaleDateString()}
                  </div>
                )}
              </div>
            </div>

            <div className="glass-card p-5 space-y-3">
              <div className="text-xs uppercase tracking-wider text-slate-400">
                Current Usage vs Limits
              </div>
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
              <div className="text-[11px] text-slate-500 pt-1">
                Tracked repos: {overview.usage.tracked_repos_count} • Saved analyses:{" "}
                {overview.usage.saved_analyses_count}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {overview.plans.map((plan) => {
              const isCurrent = overview.subscription.plan === plan.key;
              const safeCheckout = isSafeHttpUrl(plan.checkout_url);
              return (
                <div
                  key={plan.key}
                  className={`glass-card p-5 flex flex-col justify-between gap-4 border ${
                    plan.recommended
                      ? "border-indigo-500/50 bg-indigo-950/20"
                      : "border-slate-800"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-lg font-bold">{plan.name}</h2>
                      {isCurrent ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          CURRENT
                        </span>
                      ) : plan.recommended ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-indigo-500/25 text-indigo-200">
                          POPULAR
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-bold">€{plan.price_eur_monthly}</span>
                      <span className="text-xs text-slate-400">/month</span>
                    </div>
                    <p className="text-xs text-slate-400">{plan.tagline}</p>
                    <ul className="space-y-2 pt-2">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2 text-xs text-slate-200">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    {safeCheckout && plan.checkout_url ? (
                      <a
                        href={plan.checkout_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
                      >
                        Checkout {plan.name}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : null}
                    {overview.simulation_allowed && (
                      <button
                        type="button"
                        disabled={isCurrent || switching !== null}
                        onClick={() => handleSimulate(plan.key as "free" | "pro" | "team")}
                        className="w-full py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 border border-slate-700"
                      >
                        {isCurrent
                          ? "Active"
                          : switching === plan.key
                          ? "Switching..."
                          : `Preview ${plan.name}`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="glass-card p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="w-4 h-4 text-indigo-400" />
                Effective Feature Flags
              </div>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(overview.effective_features).map(([flag, enabled]) => (
                  <div
                    key={flag}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800 text-xs"
                  >
                    <span className="text-slate-300 truncate">{flag.replace(/_/g, " ")}</span>
                    {enabled ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="glass-card p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Webhook className="w-4 h-4 text-indigo-400" />
                Webhook Readiness (HMAC-SHA256)
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between bg-slate-900/60 border border-slate-800 rounded-lg px-3 py-2">
                  <div>
                    <div className="font-medium text-slate-200">Stripe</div>
                    <code className="text-[11px] text-slate-400">
                      POST /api/billing/webhooks/stripe
                    </code>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] ${
                      overview.stripe_webhook_configured
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {overview.stripe_webhook_configured ? "Configured" : "Not set"}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-slate-900/60 border border-slate-800 rounded-lg px-3 py-2">
                  <div>
                    <div className="font-medium text-slate-200">Lemon Squeezy</div>
                    <code className="text-[11px] text-slate-400">
                      POST /api/billing/webhooks/lemon-squeezy
                    </code>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] ${
                      overview.lemon_squeezy_webhook_configured
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {overview.lemon_squeezy_webhook_configured ? "Configured" : "Not set"}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Configure secrets in <code className="text-slate-300">backend/.env</code> and set{" "}
                <code className="text-slate-300">ENFORCE_PLANS=true</code> when deploying as SaaS.
                Webhook secrets are never exposed to the browser.
              </p>
            </div>
          </div>

          {overview.recent_events.length > 0 && (
            <div className="glass-card p-5 space-y-3">
              <div className="text-sm font-semibold">Recent Webhook Events</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">Provider</th>
                      <th className="py-2 pr-3">Event</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_events.map((ev) => (
                      <tr key={ev.id} className="border-b border-slate-800/60">
                        <td className="py-2 pr-3 text-slate-300">{ev.provider}</td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-indigo-300">
                          {ev.event_type}
                        </td>
                        <td className="py-2 pr-3 text-emerald-300">{ev.status}</td>
                        <td className="py-2 text-slate-500">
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

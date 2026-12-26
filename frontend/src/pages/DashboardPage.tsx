import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { DashboardStats } from "../types";
import { StatCard } from "../components/StatCard";
import { RepoCard } from "../components/RepoCard";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  onInspectRepo: (fullName: string) => void;
  onSyncComplete?: (lastSyncedAt: string) => void;
}

export function DashboardPage({ onInspectRepo, onSyncComplete }: Props) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setError(null);
      const data = await api.getDashboard();
      setStats(data);
      if (data.last_synced_at && onSyncComplete) onSyncComplete(data.last_synced_at);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleQuickSync = async () => {
    setSyncing(true);
    setError(null);
    setSyncMessage(null);
    try {
      const res = await api.syncTrending({ period: "week", min_stars: 100, per_page: 20 });
      setSyncMessage(res.message);
      onSyncComplete?.(res.last_synced_at);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        index="01"
        section="Overview"
        title="Dashboard"
        description={
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            Last sync:{" "}
            {stats?.last_synced_at ? new Date(stats.last_synced_at).toLocaleString() : "Never"}
          </span>
        }
        actions={
          <button
            type="button"
            onClick={() => void handleQuickSync()}
            disabled={syncing}
            className="btn-primary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} strokeWidth={1.5} />
            {syncing ? "Syncing…" : "Sync GitHub Trends"}
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {syncMessage && <div className="notice-ok">{syncMessage}</div>}

      {loading && !stats ? (
        <div className="py-16 font-mono text-xs text-ink-muted text-center border-b border-rule">
          Loading dashboard metrics…
        </div>
      ) : (
        <>
          <section
            aria-label="Key metrics"
            className="border-b border-rule grid grid-cols-2 lg:grid-cols-4 gap-x-6 lg:gap-x-0 lg:divide-x divide-rule -mt-2"
          >
            <StatCard label="Tracked Repos" value={stats?.tracked_repos ?? 0} sub="Local index" />
            <StatCard
              label="New (24h)"
              value={stats?.new_repos_24h ?? 0}
              sub="First seen in 24h"
            />
            <StatCard
              label="Analyzed"
              value={stats?.analyzed_repos ?? 0}
              sub="Cached offline reports"
            />
            <StatCard
              label="Collections"
              value={stats?.collections_count ?? 0}
              sub="Curated sets"
            />
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="panel p-5 space-y-5">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-rule">
                <h2 className="eyebrow text-ink">Top Languages</h2>
                <span className="font-mono text-[10px] text-ink-muted">REPO COUNT</span>
              </div>
              {stats && stats.top_languages.length > 0 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={stats.top_languages}>
                      <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} />
                      <XAxis
                        dataKey="language"
                        tick={CHART_TICK_STYLE}
                        axisLine={{ stroke: CHART_COLORS.grid }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        width={32}
                      />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={CHART_CURSOR_STYLE} />
                      <Bar dataKey="count" fill={CHART_COLORS.primary} radius={[1, 1, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="font-mono text-xs text-ink-muted py-16 text-center">
                  No language data yet. Sync repositories to begin.
                </p>
              )}
            </div>

            <div className="panel p-5 space-y-5">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-rule">
                <h2 className="eyebrow text-ink">
                  {stats && stats.star_timeline.length > 1
                    ? "Tracked Star Progression"
                    : "Stars vs Forks"}
                </h2>
                <span className="font-mono text-[10px] text-ink-muted">
                  {stats && stats.star_timeline.length > 1 ? "SNAPSHOTS" : "TOP TRACKED"}
                </span>
              </div>
              {stats && stats.star_timeline.length > 1 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={stats.star_timeline}>
                      <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} />
                      <XAxis
                        dataKey="date"
                        tick={CHART_TICK_STYLE}
                        axisLine={{ stroke: CHART_COLORS.grid }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        width={44}
                      />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={CHART_CURSOR_STYLE} />
                      <Area
                        type="monotone"
                        dataKey="total_stars"
                        stroke={CHART_COLORS.accent}
                        strokeWidth={1.75}
                        fill={CHART_COLORS.accent}
                        fillOpacity={0.08}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : stats && stats.star_progression.length > 0 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={stats.star_progression}>
                      <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} />
                      <XAxis
                        dataKey="name"
                        tick={CHART_TICK_STYLE}
                        axisLine={{ stroke: CHART_COLORS.grid }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        width={44}
                      />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={CHART_CURSOR_STYLE} />
                      <Bar dataKey="stars" fill={CHART_COLORS.primary} radius={[1, 1, 0, 0]} />
                      <Bar dataKey="forks" fill={CHART_COLORS.accent} radius={[1, 1, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="font-mono text-xs text-ink-muted py-16 text-center">
                  No repository metrics yet.
                </p>
              )}
            </div>
          </section>

          {stats && stats.emerging_trends.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-rule">
                <h2 className="font-display text-xl font-normal text-ink">Emerging Trends</h2>
                <span className="eyebrow">Top 3 clusters</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-rule border-b border-rule">
                {stats.emerging_trends.slice(0, 3).map((t) => (
                  <div
                    key={t.name}
                    className="py-4 md:py-5 md:px-6 first:md:pl-0 last:md:pr-0 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="eyebrow text-accent">{t.category}</span>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        {t.repo_count} repo{t.repo_count > 1 ? "s" : ""}
                      </span>
                    </div>
                    <h3 className="text-[15px] font-medium text-ink">{t.name}</h3>
                    <p className="text-[13px] text-ink-secondary leading-relaxed">
                      {t.justification}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-rule">
              <h2 className="font-display text-xl font-normal text-ink">
                Top Projects by Viral Score
              </h2>
              <span className="eyebrow tabular-nums">
                {stats?.top_projects_week.length ?? 0} entries
              </span>
            </div>
            {stats && stats.top_projects_week.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {stats.top_projects_week.map((repo) => (
                  <RepoCard key={repo.id} repo={repo} onInspect={onInspectRepo} />
                ))}
              </div>
            ) : (
              <div className="panel p-10 text-center text-sm text-ink-secondary">
                No repositories tracked yet. Select <strong className="text-ink">Sync GitHub Trends</strong> above.
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

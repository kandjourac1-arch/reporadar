import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  FolderKanban,
  Radar,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
import { EmptyState, SectionHeading, Skeleton, StatusDot } from "../components/ui";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_PALETTE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  onInspectRepo: (fullName: string) => void;
  onSyncComplete?: (lastSyncedAt: string) => void;
  onViewTrending?: () => void;
}

const compact = (value: number) =>
  value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k` : String(value);

function DashboardSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Loading dashboard">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="panel space-y-4 p-5">
            <div className="flex items-start justify-between">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-10 w-10 rounded-[13px]" />
            </div>
            <Skeleton className="h-9 w-20" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="panel space-y-5 p-6">
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <Skeleton className="h-[240px] w-full rounded-2xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DashboardPage({ onInspectRepo, onSyncComplete, onViewTrending }: Props) {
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

  const lastSync = stats?.last_synced_at
    ? new Date(stats.last_synced_at).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Never";

  return (
    <div className="space-y-8">
      <PageHeader
        index="01"
        section="Overview"
        title="Dashboard"
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>A calm, living view of the projects gaining momentum right now.</span>
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-muted">
              <StatusDot tone={stats ? "success" : "muted"} />
              Last sync · {loading && !stats ? "Loading…" : lastSync}
            </span>
          </span>
        }
        actions={
          <button
            type="button"
            onClick={() => void handleQuickSync()}
            disabled={syncing}
            className="btn-primary"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
              strokeWidth={1.9}
            />
            {syncing ? "Syncing…" : "Sync GitHub Trends"}
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {syncMessage && (
        <div className="notice-ok" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.9} />
          <span>{syncMessage}</span>
        </div>
      )}

      {loading && !stats ? (
        <DashboardSkeleton />
      ) : (
        <>
          <section aria-label="Key metrics" className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Tracked Repositories"
              value={stats?.tracked_repos ?? 0}
              sub="Indexed on this device"
              icon={<Radar className="h-[18px] w-[18px]" strokeWidth={1.8} />}
              tint="blue"
            />
            <StatCard
              label="New in 24 hours"
              value={stats?.new_repos_24h ?? 0}
              sub="First seen in the last day"
              icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={1.8} />}
              tint="violet"
            />
            <StatCard
              label="Analyzed Reports"
              value={stats?.analyzed_repos ?? 0}
              sub="Cached for offline reading"
              icon={<FileText className="h-[18px] w-[18px]" strokeWidth={1.8} />}
              tint="teal"
            />
            <StatCard
              label="Collections"
              value={stats?.collections_count ?? 0}
              sub="Curated sets of projects"
              icon={<FolderKanban className="h-[18px] w-[18px]" strokeWidth={1.8} />}
              tint="orange"
            />
          </section>

          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="panel flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
                    Top Languages
                  </h2>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    What the tracked ecosystem is built with
                  </p>
                </div>
                <span className="chip px-2.5 py-1 text-[10.5px]">Repo count</span>
              </div>
              {stats && stats.top_languages.length > 0 ? (
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={stats.top_languages} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeDasharray="4 6" />
                      <XAxis
                        dataKey="language"
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        tickMargin={10}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        allowDecimals={false}
                        width={44}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        cursor={CHART_CURSOR_STYLE}
                      />
                      <Bar dataKey="count" radius={[8, 8, 8, 8]} barSize={26}>
                        {stats.top_languages.map((entry, index) => (
                          <Cell
                            key={entry.language}
                            fill={CHART_PALETTE[index % CHART_PALETTE.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="flex h-[250px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-rule/80 text-center">
                  <p className="text-[13px] text-ink-secondary">No language data yet.</p>
                  <p className="text-[11.5px] text-ink-muted">Sync repositories to see the mix.</p>
                </div>
              )}
            </div>

            <div className="panel flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
                    {stats && stats.star_timeline.length > 1
                      ? "Star Momentum"
                      : "Stars vs Forks"}
                  </h2>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    {stats && stats.star_timeline.length > 1
                      ? "Total stars across your tracked snapshots"
                      : "Most-followed projects in your local index"}
                  </p>
                </div>
                <span className="chip px-2.5 py-1 text-[10.5px]">
                  {stats && stats.star_timeline.length > 1 ? "Timeline" : "Top tracked"}
                </span>
              </div>

              {stats && stats.star_timeline.length > 1 ? (
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={stats.star_timeline} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="starArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#0a84ff" stopOpacity={0.38} />
                          <stop offset="100%" stopColor="#0a84ff" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeDasharray="4 6" />
                      <XAxis
                        dataKey="date"
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        tickMargin={10}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                        tickFormatter={compact}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        cursor={{ stroke: CHART_COLORS.grid, strokeWidth: 1 }}
                      />
                      <Area
                        type="monotone"
                        dataKey="total_stars"
                        stroke="#0a84ff"
                        strokeWidth={2.4}
                        fill="url(#starArea)"
                        activeDot={{ r: 4, strokeWidth: 2, stroke: "#0a84ff", fill: "#fff" }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : stats && stats.star_progression.length > 0 ? (
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={stats.star_progression}
                      margin={{ top: 8, right: 4, left: -12, bottom: 0 }}
                    >
                      <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeDasharray="4 6" />
                      <XAxis
                        dataKey="name"
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        tickMargin={10}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                        tickFormatter={compact}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        cursor={CHART_CURSOR_STYLE}
                      />
                      <Bar dataKey="stars" fill="#0a84ff" radius={[7, 7, 7, 7]} barSize={18} />
                      <Bar dataKey="forks" fill="#5e5ce6" radius={[7, 7, 7, 7]} barSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="flex h-[250px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-rule/80 text-center">
                  <p className="text-[13px] text-ink-secondary">No repository metrics yet.</p>
                  <p className="text-[11.5px] text-ink-muted">Tracked projects will appear here.</p>
                </div>
              )}
            </div>
          </section>

          {stats && stats.emerging_trends.length > 0 && (
            <section className="space-y-4">
              <SectionHeading
                title="Emerging Trends"
                subtitle="Early technology clusters forming across your tracked repositories."
                action={<span className="chip chip-accent px-2.5 py-1">Top {Math.min(3, stats.emerging_trends.length)} clusters</span>}
              />
              <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-3">
                {stats.emerging_trends.slice(0, 3).map((trend, index) => (
                  <article
                    key={trend.name}
                    className="panel panel-hover group relative flex flex-col gap-3 overflow-hidden p-5"
                  >
                    <span
                      className="pointer-events-none absolute -right-3 -top-6 font-display text-[92px] font-bold leading-none tracking-tighter text-ink/[0.035]"
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                    <div className="flex items-center justify-between gap-2">
                      <span className="chip chip-accent px-2.5 py-0.5 text-[10.5px]">{trend.category}</span>
                      <span className="text-[11px] font-medium tabular-nums text-ink-muted">
                        {trend.repo_count} repo{trend.repo_count > 1 ? "s" : ""}
                      </span>
                    </div>
                    <h3 className="font-display text-[20px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                      {trend.name}
                    </h3>
                    <p className="text-[13px] leading-relaxed text-ink-secondary">{trend.justification}</p>
                  </article>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <SectionHeading
              title="Top Projects by Viral Score"
              subtitle="Momentum leaders, scored across growth, activity, and community signals."
              action={
                <>
                  <span className="chip px-2.5 py-1 tabular-nums">
                    {stats?.top_projects_week.length ?? 0} projects
                  </span>
                  {onViewTrending && (
                    <button type="button" onClick={onViewTrending} className="btn-secondary min-h-0 px-3 py-1.5 text-[12px]">
                      View all <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.9} />
                    </button>
                  )}
                </>
              }
            />
            {stats && stats.top_projects_week.length > 0 ? (
              <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {stats.top_projects_week.map((repo) => (
                  <RepoCard key={repo.id} repo={repo} onInspect={onInspectRepo} />
                ))}
              </div>
            ) : (
              <EmptyState
                icon={TrendingUp}
                title="Your radar is quiet for now"
                description="Sync GitHub Trends to discover fast-moving repositories and start building your local intelligence index."
                action={
                  <button
                    type="button"
                    onClick={() => void handleQuickSync()}
                    disabled={syncing}
                    className="btn-primary"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} strokeWidth={1.9} />
                    {syncing ? "Syncing…" : "Sync GitHub Trends"}
                  </button>
                }
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}

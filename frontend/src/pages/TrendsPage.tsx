import { useEffect, useState } from "react";
import { ArrowUpRight, Flame, Layers, RefreshCw, Star, TrendingUp } from "lucide-react";
import {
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
import type { TrendItem } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { EmptyState, Skeleton } from "../components/ui";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_PALETTE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  onInspectRepo?: (fullName: string) => void;
}

const compactNumber = (value: number) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 1000
    ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`
    : String(value);

function TrendScore({ value }: { value: number }) {
  const total = Math.max(0, Math.min(100, value));
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const tone = total >= 75 ? "text-accent" : total >= 45 ? "text-success" : "text-warn";
  return (
    <div className="flex shrink-0 flex-col items-center gap-1.5">
      <span className="relative grid h-[58px] w-[58px] place-items-center">
        <svg viewBox="0 0 56 56" className={`h-[58px] w-[58px] -rotate-90 ${tone}`} aria-hidden="true">
          <circle cx="28" cy="28" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="4.5" />
          <circle
            cx="28"
            cy="28"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - total / 100)}
          />
        </svg>
        <span className="absolute inset-0 grid place-items-center font-display text-[16px] font-semibold tabular-nums text-ink">
          {Math.round(total)}
        </span>
      </span>
      <span className="text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
        Avg viral
      </span>
    </div>
  );
}

function TrendsSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Analyzing trends">
      <div className="panel grid grid-cols-1 gap-6 p-6 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-[250px] w-full rounded-2xl" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-4 w-28" />
          <div className="grid grid-cols-2 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="panel space-y-4 p-6">
            <div className="flex justify-between gap-4">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-24 rounded-full" />
                <Skeleton className="h-6 w-48" />
              </div>
              <Skeleton className="h-14 w-14 rounded-full" />
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-20 w-full rounded-2xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function TrendsPage({ onInspectRepo }: Props) {
  const [trends, setTrends] = useState<TrendItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setError(null);
      setTrends(await api.getTrends());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load trends");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const chartData = [...trends]
    .sort((a, b) => b.repo_count - a.repo_count)
    .slice(0, 8)
    .map((t) => ({
      ...t,
      shortName: t.name.length > 18 ? `${t.name.slice(0, 17)}…` : t.name,
    }));

  const totalRepos = trends.reduce((sum, t) => sum + t.repo_count, 0);
  const avgScore = trends.length
    ? Math.round(trends.reduce((sum, t) => sum + t.avg_viral_score, 0) / trends.length)
    : 0;
  const totalStars = trends.reduce((sum, t) => sum + t.total_stars, 0);
  const leadingCluster = chartData[0];

  return (
    <div className="space-y-6">
      <PageHeader
        index="03"
        section="Overview"
        title="Trend Detector"
        description="Emerging technology clusters detected across your tracked repositories — grouped by shared signals, not hype."
        actions={
          <button type="button" onClick={() => void load()} disabled={loading} className="btn-secondary">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} strokeWidth={1.9} />
            Refresh
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {loading ? (
        <TrendsSkeleton />
      ) : trends.length === 0 ? (
        <EmptyState
          icon={TrendingUp}
          tone="violet"
          title="No trends detected yet"
          description="Sync repositories from the Dashboard or Trending Radar. Reporadar will cluster them into emerging themes automatically."
        />
      ) : (
        <>
          <section className="panel grid grid-cols-1 gap-6 p-5 sm:p-6 xl:grid-cols-[minmax(0,1fr)_310px]">
            <div className="flex min-w-0 flex-col gap-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
                    Repositories per Cluster
                  </h2>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    Where the tracked ecosystem is concentrating right now
                  </p>
                </div>
                <span className="chip px-2.5 py-1 text-[10.5px]">
                  Top {chartData.length} of {trends.length}
                </span>
              </div>

              <div className="w-full" style={{ height: Math.max(220, chartData.length * 36) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 0, right: 20, left: 0, bottom: 0 }}
                    barCategoryGap={10}
                  >
                    <CartesianGrid horizontal={false} stroke={CHART_COLORS.grid} strokeDasharray="4 6" />
                    <XAxis
                      type="number"
                      tick={CHART_TICK_STYLE}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="shortName"
                      tick={CHART_TICK_STYLE}
                      axisLine={false}
                      tickLine={false}
                      width={132}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                      cursor={CHART_CURSOR_STYLE}
                    />
                    <Bar dataKey="repo_count" name="Repositories" radius={[8, 8, 8, 8]} barSize={16}>
                      {chartData.map((entry, index) => (
                        <Cell key={entry.name} fill={CHART_PALETTE[index % CHART_PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="flex flex-col gap-4 border-t border-rule/60 pt-5 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
              <div>
                <p className="eyebrow text-[10px]">Signal summary</p>
                <p className="mt-1.5 font-display text-[20px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                  {leadingCluster ? leadingCluster.name : "—"}
                </p>
                <p className="mt-1 text-[12px] text-ink-muted">Leading cluster by repository count</p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl border border-rule/60 bg-subtle/30 p-3.5">
                  <Layers className="mb-2 h-4 w-4 text-accent" strokeWidth={1.8} />
                  <p className="font-display text-[24px] font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">
                    {trends.length}
                  </p>
                  <p className="mt-1.5 text-[10.5px] font-medium text-ink-muted">Clusters</p>
                </div>
                <div className="rounded-2xl border border-rule/60 bg-subtle/30 p-3.5">
                  <Flame className="mb-2 h-4 w-4 text-violet" strokeWidth={1.8} />
                  <p className="font-display text-[24px] font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">
                    {avgScore}
                  </p>
                  <p className="mt-1.5 text-[10.5px] font-medium text-ink-muted">Avg viral score</p>
                </div>
                <div className="rounded-2xl border border-rule/60 bg-subtle/30 p-3.5">
                  <TrendingUp className="mb-2 h-4 w-4 text-success" strokeWidth={1.8} />
                  <p className="font-display text-[24px] font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">
                    {totalRepos}
                  </p>
                  <p className="mt-1.5 text-[10.5px] font-medium text-ink-muted">Repo mentions</p>
                </div>
                <div className="rounded-2xl border border-rule/60 bg-subtle/30 p-3.5">
                  <Star className="mb-2 h-4 w-4 text-warn" strokeWidth={1.8} />
                  <p className="font-display text-[24px] font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">
                    {compactNumber(totalStars)}
                  </p>
                  <p className="mt-1.5 text-[10.5px] font-medium text-ink-muted">Combined stars</p>
                </div>
              </div>

              <p className="mt-auto rounded-2xl border border-rule/60 bg-canvas/30 p-3.5 text-[11.5px] leading-relaxed text-ink-muted">
                Clusters are derived locally with word-boundary rules on repository names, descriptions,
                and topics. No external AI call is required.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-[22px] font-semibold tracking-[-0.03em] text-ink">
                  Every cluster, explained
                </h2>
                <p className="mt-1 text-[12.5px] text-ink-secondary">
                  Open a sample repository to inspect its architecture, momentum, and signals.
                </p>
              </div>
              <span className="chip px-2.5 py-1 tabular-nums">{trends.length} clusters</span>
            </div>

            <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-2">
              {trends.map((trend) => (
                <article key={trend.name} className="panel panel-hover flex flex-col gap-4 p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-2">
                      <span className="chip chip-accent px-2.5 py-0.5 text-[10.5px]">{trend.category}</span>
                      <h2 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                        {trend.name}
                      </h2>
                    </div>
                    <TrendScore value={trend.avg_viral_score} />
                  </div>

                  <p className="text-[13.5px] leading-relaxed text-ink-secondary">{trend.justification}</p>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-rule/60 bg-subtle/25 px-3.5 py-2.5">
                      <p className="text-[10.5px] font-medium text-ink-muted">Repositories</p>
                      <p className="mt-1 text-[16px] font-semibold tabular-nums text-ink">{trend.repo_count}</p>
                    </div>
                    <div className="rounded-xl border border-rule/60 bg-subtle/25 px-3.5 py-2.5">
                      <p className="text-[10.5px] font-medium text-ink-muted">Combined stars</p>
                      <p className="mt-1 text-[16px] font-semibold tabular-nums text-ink">
                        {compactNumber(trend.total_stars)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-auto space-y-3 border-t border-rule/60 pt-4">
                    {trend.top_languages.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
                          Languages
                        </span>
                        {trend.top_languages.map((lang) => (
                          <span key={lang} className="chip px-2 py-0.5 text-[10.5px]">
                            {lang}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
                        Samples
                      </span>
                      {trend.sample_repos.map((fullName) =>
                        onInspectRepo ? (
                          <button
                            key={fullName}
                            type="button"
                            onClick={() => onInspectRepo(fullName)}
                            className="inline-flex items-center gap-1 rounded-full border border-rule/70 bg-subtle/40 px-2.5 py-1 font-mono text-[10.5px] text-ink-secondary transition-all duration-200 hover:border-accent/40 hover:bg-accent/10 hover:text-accent"
                          >
                            {fullName}
                            <ArrowUpRight className="h-3 w-3" strokeWidth={1.8} />
                          </button>
                        ) : (
                          <span key={fullName} className="tag-flat">
                            {fullName}
                          </span>
                        )
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

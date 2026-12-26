import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { TrendItem } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  onInspectRepo?: (fullName: string) => void;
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

  return (
    <div className="space-y-6">
      <PageHeader
        index="03"
        section="Overview"
        title="Trend Detector"
        description="Emerging technology clusters derived from locally tracked repositories using word-boundary rules."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="btn-secondary"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              strokeWidth={1.5}
            />
            Refresh
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {loading ? (
        <div className="py-16 font-mono text-xs text-ink-muted text-center border-b border-rule">
          Analyzing tracked trends…
        </div>
      ) : trends.length === 0 ? (
        <div className="panel p-10 text-center text-sm text-ink-secondary">
          No trends detected yet. Sync repositories from Dashboard or Trending first.
        </div>
      ) : (
        <>
          <div className="panel p-5 space-y-4">
            <div className="pb-3 border-b border-rule flex items-center justify-between">
              <h2 className="eyebrow text-ink">Repositories per Trend Cluster</h2>
              <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                {trends.length} CLUSTERS
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trends}>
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
                    width={32}
                  />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={CHART_CURSOR_STYLE} />
                  <Bar dataKey="repo_count" fill={CHART_COLORS.primary} radius={[1, 1, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {trends.map((t) => (
              <article key={t.name} className="panel p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <span className="eyebrow text-accent">{t.category}</span>
                      <h2 className="font-display text-xl font-normal text-ink">{t.name}</h2>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums border border-rule bg-canvas px-2 py-0.5 rounded-[2px] text-ink whitespace-nowrap">
                      AVG {t.avg_viral_score}
                    </span>
                  </div>
                  <p className="text-[13px] text-ink-secondary leading-relaxed">
                    {t.justification}
                  </p>
                </div>

                <div className="space-y-3 pt-3 border-t border-rule">
                  {t.top_languages.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {t.top_languages.map((l) => (
                        <span key={l} className="tag-flat">
                          {l}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-ink-muted">
                    <span className="uppercase text-[10px] tracking-[0.08em]">Samples:</span>
                    {t.sample_repos.map((fullName) =>
                      onInspectRepo ? (
                        <button
                          key={fullName}
                          type="button"
                          onClick={() => onInspectRepo(fullName)}
                          className="text-ink hover:text-accent underline decoration-rule-strong underline-offset-2 transition-colors"
                        >
                          {fullName}
                        </button>
                      ) : (
                        <span key={fullName}>{fullName}</span>
                      )
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { RefreshCw, TrendingUp } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api/client";
import type { TrendItem } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Trend Detector</h1>
          <p className="text-sm text-slate-400">
            Emerging technology clusters derived from locally tracked repositories using word-boundary rules.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {loading ? (
        <div className="glass-card p-8 text-center text-sm text-slate-400">
          Analyzing tracked trends...
        </div>
      ) : trends.length === 0 ? (
        <div className="glass-card p-8 text-center text-sm text-slate-400">
          No trends detected yet. Sync repositories from Dashboard or Trending first.
        </div>
      ) : (
        <>
          <div className="glass-card p-4">
            <h2 className="text-sm font-semibold text-slate-200 mb-3">
              Repositories per Trend Cluster
            </h2>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trends}>
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#111827",
                      borderColor: "#334155",
                      color: "#f8fafc",
                    }}
                  />
                  <Bar dataKey="repo_count" fill="#6366F1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {trends.map((t) => (
              <div key={t.name} className="glass-card p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-xs uppercase tracking-wider text-cyan-400">
                      {t.category}
                    </span>
                    <h2 className="text-lg font-semibold mt-0.5 flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-indigo-400" /> {t.name}
                    </h2>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-300 text-xs font-medium whitespace-nowrap">
                    Avg Viral {t.avg_viral_score}
                  </span>
                </div>
                <p className="text-sm text-slate-300">{t.justification}</p>
                <div className="flex flex-wrap gap-1.5">
                  {t.top_languages.map((l) => (
                    <span key={l} className="px-2 py-0.5 rounded bg-slate-800 text-xs text-slate-300">
                      {l}
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                  <span>Samples:</span>
                  {t.sample_repos.map((fullName) =>
                    onInspectRepo ? (
                      <button
                        key={fullName}
                        onClick={() => onInspectRepo(fullName)}
                        className="text-indigo-300 hover:text-indigo-200 underline decoration-indigo-500/40"
                      >
                        {fullName}
                      </button>
                    ) : (
                      <span key={fullName}>{fullName}</span>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Activity, Bookmark, Cpu, Database, RefreshCw, TrendingUp } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-slate-400">
            Last sync:{" "}
            {stats?.last_synced_at ? new Date(stats.last_synced_at).toLocaleString() : "Never"}
          </p>
        </div>
        <button
          onClick={() => void handleQuickSync()}
          disabled={syncing}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing..." : "Sync GitHub Trends"}
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {syncMessage && (
        <div className="glass-card border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200">
          {syncMessage}
        </div>
      )}

      {loading && !stats ? (
        <div className="glass-card p-10 text-center text-sm text-slate-400">
          Loading dashboard metrics...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label="Tracked Repos"
              value={stats?.tracked_repos ?? 0}
              icon={<Database className="w-5 h-5" />}
            />
            <StatCard
              label="New (24h)"
              value={stats?.new_repos_24h ?? 0}
              sub="First seen in last 24h"
              icon={<Activity className="w-5 h-5" />}
            />
            <StatCard
              label="Analyzed"
              value={stats?.analyzed_repos ?? 0}
              sub="Cached offline reports"
              icon={<Cpu className="w-5 h-5" />}
            />
            <StatCard
              label="Collections"
              value={stats?.collections_count ?? 0}
              icon={<Bookmark className="w-5 h-5" />}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass-card p-4">
              <h2 className="text-sm font-semibold text-slate-200 mb-4">Top Languages</h2>
              {stats && stats.top_languages.length > 0 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={stats.top_languages}>
                      <XAxis dataKey="language" stroke="#94a3b8" fontSize={12} />
                      <YAxis stroke="#94a3b8" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#111827",
                          borderColor: "#334155",
                          color: "#f8fafc",
                        }}
                      />
                      <Bar dataKey="count" fill="#6366F1" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-400 py-12 text-center">
                  No language data yet. Sync repositories to begin.
                </p>
              )}
            </div>

            <div className="glass-card p-4">
              <h2 className="text-sm font-semibold text-slate-200 mb-4">
                {stats && stats.star_timeline.length > 1
                  ? "Tracked Star Progression (Snapshots)"
                  : "Stars vs Forks (Top Tracked)"}
              </h2>
              {stats && stats.star_timeline.length > 1 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={stats.star_timeline}>
                      <XAxis dataKey="date" stroke="#94a3b8" fontSize={11} />
                      <YAxis stroke="#94a3b8" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#111827",
                          borderColor: "#334155",
                          color: "#f8fafc",
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="total_stars"
                        stroke="#06B6D4"
                        fill="#06B6D4"
                        fillOpacity={0.2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : stats && stats.star_progression.length > 0 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={stats.star_progression}>
                      <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                      <YAxis stroke="#94a3b8" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#111827",
                          borderColor: "#334155",
                          color: "#f8fafc",
                        }}
                      />
                      <Bar dataKey="stars" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="forks" fill="#22C55E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-400 py-12 text-center">
                  No repository metrics yet.
                </p>
              )}
            </div>
          </div>

          {stats && stats.emerging_trends.length > 0 && (
            <div>
              <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-cyan-400" /> Emerging Trends
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {stats.emerging_trends.slice(0, 3).map((t) => (
                  <div key={t.name} className="glass-card p-4 space-y-1.5">
                    <span className="text-[11px] uppercase tracking-wider text-cyan-400">
                      {t.category}
                    </span>
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-slate-100">{t.name}</h3>
                      <span className="text-xs text-indigo-300 font-medium">
                        {t.repo_count} repo{t.repo_count > 1 ? "s" : ""}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{t.justification}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h2 className="text-lg font-semibold mb-3">Top Projects by Viral Score</h2>
            {stats && stats.top_projects_week.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {stats.top_projects_week.map((repo) => (
                  <RepoCard key={repo.id} repo={repo} onInspect={onInspectRepo} />
                ))}
              </div>
            ) : (
              <div className="glass-card p-8 text-center text-sm text-slate-400">
                No repositories tracked yet. Click <strong>Sync GitHub Trends</strong> above.
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

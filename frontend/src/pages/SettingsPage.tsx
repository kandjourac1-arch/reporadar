import { useEffect, useState } from "react";
import { Database, Download, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../api/client";
import type { OllamaCheckResult, SettingsStatus } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { formatBytes } from "../utils/format";

export function SettingsPage() {
  const [status, setStatus] = useState<SettingsStatus | null>(null);
  const [ollamaCheck, setOllamaCheck] = useState<OllamaCheckResult | null>(null);
  const [checkingOllama, setCheckingOllama] = useState(false);
  const [keepDays, setKeepDays] = useState("90");
  const [keepLatest, setKeepLatest] = useState("5");
  const [purging, setPurging] = useState(false);
  const [maintenanceNotice, setMaintenanceNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setError(null);
      setStatus(await api.getSettingsStatus());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settings status");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCheckOllama = async () => {
    setCheckingOllama(true);
    try {
      setOllamaCheck(await api.checkOllama());
    } catch (e) {
      setOllamaCheck({
        reachable: false,
        url: status?.ollama_url ?? "http://localhost:11434",
        error: e instanceof Error ? e.message : "Check failed",
      });
    } finally {
      setCheckingOllama(false);
    }
  };

  const handlePurgeSnapshots = async () => {
    const days = Math.max(1, Number.parseInt(keepDays, 10) || 90);
    const latest = Math.max(1, Number.parseInt(keepLatest, 10) || 5);
    setPurging(true);
    setError(null);
    setMaintenanceNotice(null);
    try {
      const res = await api.purgeSnapshots(days, latest);
      setMaintenanceNotice(
        `Deleted ${res.deleted_snapshots} old snapshot(s). ${res.remaining_snapshots} remaining (${formatBytes(res.db_size_bytes)}).`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Snapshot purge failed");
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Settings & Offline Status</h1>
          <p className="text-sm text-slate-400">
            Local-first configuration. Secrets stay strictly in backend <code>.env</code>.
          </p>
        </div>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {maintenanceNotice && (
        <div className="glass-card border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200">
          {maintenanceNotice}
        </div>
      )}

      <div className="glass-card p-5 space-y-3 text-sm">
        <div className="flex justify-between gap-4 py-2 border-b border-slate-800">
          <span className="text-slate-400">Application</span>
          <span>{status ? `${status.app_name} v${status.version}` : "REPORADAR"}</span>
        </div>
        <div className="flex justify-between gap-4 py-2 border-b border-slate-800">
          <span className="text-slate-400">Backend GitHub Token</span>
          <span className={status?.github_token_configured ? "text-emerald-400" : "text-amber-400"}>
            {status?.github_token_configured
              ? "Configured (backend/.env)"
              : "Unauthenticated (60 req/hr limit)"}
          </span>
        </div>
        <div className="flex justify-between gap-4 py-2 border-b border-slate-800">
          <span className="text-slate-400">Cache TTL</span>
          <span>{status ? `${Math.round(status.cache_ttl_seconds / 60)} minutes` : "15 minutes"}</span>
        </div>
        <div className="flex justify-between gap-4 py-2 border-b border-slate-800">
          <span className="text-slate-400">Local SQLite Storage</span>
          <span>
            {status
              ? `${formatBytes(status.db_size_bytes)} • ${status.tracked_repos_count} repos • ${status.snapshots_count} snapshots • ${status.saved_analyses_count} reports`
              : "—"}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 py-2 border-b border-slate-800">
          <div>
            <span className="text-slate-400 block">Optional Ollama Endpoint</span>
            <span className="font-mono text-xs text-slate-300">
              {status?.ollama_url ?? "http://localhost:11434"} ({status?.ollama_model ?? "llama3.2"})
            </span>
          </div>
          <button
            onClick={() => void handleCheckOllama()}
            disabled={checkingOllama}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs"
          >
            {checkingOllama ? "Checking..." : "Test Ollama"}
          </button>
        </div>
        {ollamaCheck && (
          <div
            className={`p-2.5 rounded-lg text-xs ${
              ollamaCheck.reachable
                ? "bg-emerald-500/10 text-emerald-300 border border-emerald-500/30"
                : "bg-amber-500/10 text-amber-200 border border-amber-500/30"
            }`}
          >
            {ollamaCheck.reachable
              ? `Ollama reachable! Models: ${ollamaCheck.models?.join(", ") || "none installed"}`
              : `Ollama unreachable (optional): ${ollamaCheck.error || "connection refused"}`}
          </div>
        )}
        <div className="flex justify-between gap-4 py-2">
          <span className="text-slate-400">Last Successful Sync</span>
          <span>
            {status?.last_synced_at ? new Date(status.last_synced_at).toLocaleString() : "Never"}
          </span>
        </div>
      </div>

      <div className="glass-card p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
          <Database className="w-4 h-4 text-cyan-400" /> Database Backup & Snapshot Retention
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <p className="text-xs text-slate-400">
            Download a consistent WAL-safe copy of your local SQLite database.
          </p>
          <a
            href="/api/settings/backup"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" /> Download Backup (.db)
          </a>
        </div>
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400 block">Delete snapshots older than (days)</span>
            <input
              type="number"
              min={1}
              max={3650}
              value={keepDays}
              onChange={(e) => setKeepDays(e.target.value)}
              className="bg-[#080B12] border border-slate-800 rounded-lg px-2.5 py-1.5 w-28"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 block">Always keep latest per repo</span>
            <input
              type="number"
              min={1}
              max={100}
              value={keepLatest}
              onChange={(e) => setKeepLatest(e.target.value)}
              className="bg-[#080B12] border border-slate-800 rounded-lg px-2.5 py-1.5 w-28"
            />
          </label>
          <button
            onClick={() => void handlePurgeSnapshots()}
            disabled={purging}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {purging ? "Purging..." : "Purge Old Snapshots"}
          </button>
        </div>
      </div>

      {status && status.recent_sync_logs.length > 0 && (
        <div className="glass-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-200">Recent Sync Logs</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Repos</th>
                  <th className="py-2 pr-3">Query / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {status.recent_sync_logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-400">
                      {new Date(log.synced_at).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={
                          log.status === "ok" ? "text-emerald-400" : "text-rose-400"
                        }
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{log.repos_count}</td>
                    <td className="py-2 pr-3 text-slate-300">
                      {log.error_message || log.query}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

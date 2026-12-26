import { useEffect, useState } from "react";
import { Download, RefreshCw, Trash2 } from "lucide-react";
import { api, downloadAuthenticated } from "../api/client";
import type { OllamaCheckResult, SettingsStatus } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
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
    if (!window.confirm(`Delete snapshots older than ${days} days, keeping at least ${latest} per repository?`)) return;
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

  const handleDownloadBackup = async () => {
    try {
      setError(null);
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadAuthenticated("/api/settings/backup", `reporadar-backup-${stamp}.db`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backup download failed");
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        index="10"
        section="System"
        title="Settings & Offline Status"
        description={
          <>
            Local-first configuration. Secrets stay strictly in backend{" "}
            <code className="font-mono text-xs text-ink">.env</code>.
          </>
        }
        actions={
          <button type="button" onClick={() => void load()} className="btn-secondary">
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              strokeWidth={1.5}
            />
            Refresh
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {maintenanceNotice && <div className="notice-ok">{maintenanceNotice}</div>}

      <section className="panel p-5 divide-y divide-rule text-xs">
        <div className="flex justify-between gap-4 py-3 first:pt-0">
          <span className="eyebrow text-[10px]">Application</span>
          <span className="font-mono text-ink">
            {status ? `${status.app_name} v${status.version}` : "REPORADAR"}
          </span>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <span className="eyebrow text-[10px]">Backend GitHub Token</span>
          <span
            className={`font-mono ${
              status?.github_token_configured ? "text-accent" : "text-warn"
            }`}
          >
            {status?.github_token_configured
              ? "Configured (backend/.env)"
              : "Unauthenticated (60 req/hr limit)"}
          </span>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <span className="eyebrow text-[10px]">Cache TTL</span>
          <span className="font-mono text-ink tabular-nums">
            {status ? `${Math.round(status.cache_ttl_seconds / 60)} minutes` : "15 minutes"}
          </span>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <span className="eyebrow text-[10px]">Local SQLite Storage</span>
          <span className="font-mono text-ink tabular-nums text-right">
            {status
              ? `${formatBytes(status.db_size_bytes)} · ${status.tracked_repos_count} repos · ${status.snapshots_count} snapshots · ${status.saved_analyses_count} reports`
              : "—"}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="space-y-0.5">
            <span className="eyebrow text-[10px] block">Optional Ollama Endpoint</span>
            <span className="font-mono text-[11px] text-ink-secondary">
              {status?.ollama_url ?? "http://localhost:11434"} (
              {status?.ollama_model ?? "llama3.2"})
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleCheckOllama()}
            disabled={checkingOllama}
            className="btn-secondary py-1.5"
          >
            {checkingOllama ? "Checking…" : "Test Ollama"}
          </button>
        </div>
        {ollamaCheck && (
          <div className="py-3">
            <div className={ollamaCheck.reachable ? "notice-ok" : "notice-warn"}>
              {ollamaCheck.reachable
                ? `Ollama reachable. Models: ${ollamaCheck.models?.join(", ") || "none installed"}`
                : `Ollama unreachable (optional): ${ollamaCheck.error || "connection refused"}`}
            </div>
          </div>
        )}
        <div className="flex justify-between gap-4 py-3 last:pb-0">
          <span className="eyebrow text-[10px]">Last Successful Sync</span>
          <span className="font-mono text-ink tabular-nums">
            {status?.last_synced_at ? new Date(status.last_synced_at).toLocaleString() : "Never"}
          </span>
        </div>
      </section>

      <section className="panel p-5 space-y-5">
        <div className="eyebrow pb-2 border-b border-rule text-ink">
          Database Backup & Snapshot Retention
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-rule">
          <p className="text-xs text-ink-secondary">
            Download a consistent WAL-safe copy of your local SQLite database.
          </p>
          <button type="button" onClick={() => void handleDownloadBackup()} className="btn-primary">
            <Download className="w-3.5 h-3.5" strokeWidth={1.5} /> Download Backup (.db)
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-4 text-xs">
          <label className="space-y-1.5">
            <span className="eyebrow text-[10px] block">Older than (days)</span>
            <input
              type="number"
              min={1}
              max={3650}
              value={keepDays}
              onChange={(e) => setKeepDays(e.target.value)}
              className="input-field font-mono tabular-nums py-1.5 w-28"
            />
          </label>
          <label className="space-y-1.5">
            <span className="eyebrow text-[10px] block">Keep latest / repo</span>
            <input
              type="number"
              min={1}
              max={100}
              value={keepLatest}
              onChange={(e) => setKeepLatest(e.target.value)}
              className="input-field font-mono tabular-nums py-1.5 w-28"
            />
          </label>
          <button
            type="button"
            onClick={() => void handlePurgeSnapshots()}
            disabled={purging}
            className="btn-secondary hover:border-danger hover:text-danger py-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            {purging ? "Purging…" : "Purge Old Snapshots"}
          </button>
        </div>
      </section>

      {status && status.recent_sync_logs.length > 0 && (
        <section className="panel p-5 space-y-3">
          <div className="eyebrow pb-2 border-b border-rule text-ink">Recent Sync Logs</div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="eyebrow text-[10px] border-b border-rule">
                  <th className="py-2 pr-3 font-normal">Time</th>
                  <th className="py-2 pr-3 font-normal">Status</th>
                  <th className="py-2 pr-3 font-normal text-right">Repos</th>
                  <th className="py-2 pl-3 font-normal">Query / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {status.recent_sync_logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono text-[11px] text-ink-muted tabular-nums">
                      {new Date(log.synced_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`font-mono text-[11px] uppercase ${
                          log.status === "ok" ? "text-accent" : "text-danger"
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-ink">
                      {log.repos_count}
                    </td>
                    <td className="py-2.5 pl-3 text-ink-secondary">
                      {log.error_message || log.query}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

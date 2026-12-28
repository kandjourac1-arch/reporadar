import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock3,
  Cpu,
  Database,
  Download,
  HardDrive,
  KeyRound,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import { api, downloadAuthenticated } from "../api/client";
import type { OllamaCheckResult, SettingsStatus } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { SectionHeading, Skeleton } from "../components/ui";
import { formatBytes } from "../utils/format";

function SettingsSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading settings">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="panel space-y-4 p-6">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-[13px]" />
              <Skeleton className="h-4 w-32" />
            </div>
            {Array.from({ length: 4 }).map((__, j) => (
              <Skeleton key={j} className="h-4 w-full" />
            ))}
          </div>
        ))}
      </div>
      <div className="panel space-y-4 p-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </div>
  );
}

function StatusRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5">
      <dt className="inline-flex shrink-0 items-center gap-2 text-[12px] text-ink-secondary">
        <span className="grid h-6 w-6 place-items-center rounded-[8px] bg-subtle/60 text-ink-muted">
          {icon}
        </span>
        {label}
      </dt>
      <dd className="min-w-0 text-right text-[12px] font-medium text-ink">{children}</dd>
    </div>
  );
}

export function SettingsPage() {
  const [status, setStatus] = useState<SettingsStatus | null>(null);
  const [ollamaCheck, setOllamaCheck] = useState<OllamaCheckResult | null>(null);
  const [checkingOllama, setCheckingOllama] = useState(false);
  const [keepDays, setKeepDays] = useState("90");
  const [keepLatest, setKeepLatest] = useState("5");
  const [purging, setPurging] = useState(false);
  const [compacting, setCompacting] = useState(false);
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
    if (
      !window.confirm(
        `Delete snapshots older than ${days} days, keeping at least ${latest} per repository?`
      )
    )
      return;
    setPurging(true);
    setError(null);
    setMaintenanceNotice(null);
    try {
      const res = await api.purgeSnapshots(days, latest);
      setMaintenanceNotice(
        `Deleted ${res.deleted_snapshots} old snapshot(s). ${res.remaining_snapshots} remaining (${formatBytes(
          res.db_size_bytes
        )}).`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Snapshot purge failed");
    } finally {
      setPurging(false);
    }
  };

  const handleExportData = async () => {
    try {
      setError(null);
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadAuthenticated("/api/settings/export", `reporadar-export-${stamp}.json`);
      setMaintenanceNotice("Portable JSON export downloaded (no credentials or sessions included).");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    }
  };

  const handleCompactDatabase = async () => {
    if (
      !window.confirm(
        "Run SQLite VACUUM to reclaim disk space? Writes are briefly blocked while compacting."
      )
    )
      return;
    setCompacting(true);
    setError(null);
    setMaintenanceNotice(null);
    try {
      const res = await api.compactDatabase();
      setMaintenanceNotice(
        `Database compacted: ${formatBytes(res.size_before_bytes)} → ${formatBytes(
          res.db_size_bytes
        )}.`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Database compaction failed");
    } finally {
      setCompacting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        index="10"
        section="System"
        title="Settings & Offline Status"
        description={
          <>
            Local-first configuration. Secrets stay strictly in backend{" "}
            <code className="font-mono text-[12px] text-ink">.env</code>.
          </>
        }
        actions={
          <button type="button" onClick={() => void load()} className="btn-secondary">
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              strokeWidth={1.9}
            />
            Refresh
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {maintenanceNotice && (
        <div className="notice-ok" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.9} />
          <span>{maintenanceNotice}</span>
        </div>
      )}

      {loading && !status ? (
        <SettingsSkeleton />
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            {/* Instance status */}
            <section className="panel p-5 sm:p-6">
              <div className="flex items-center gap-3 border-b border-rule/60 pb-4">
                <span className="grid h-10 w-10 place-items-center rounded-[13px] border border-accent/25 bg-accent/[0.13] text-accent">
                  <Activity className="h-[18px] w-[18px]" strokeWidth={1.8} />
                </span>
                <div>
                  <h2 className="font-display text-[17px] font-semibold tracking-[-0.025em] text-ink">
                    Local instance status
                  </h2>
                  <p className="text-[11.5px] text-ink-muted">
                    Runtime configuration at a glance
                  </p>
                </div>
              </div>

              <dl className="divide-y divide-rule/55 pt-1">
                <StatusRow
                  icon={<Server className="h-3.5 w-3.5" strokeWidth={1.8} />}
                  label="Application"
                >
                  <span className="font-mono text-[11.5px]">
                    {status ? `${status.app_name} v${status.version}` : "REPORADAR"}
                  </span>
                </StatusRow>
                <StatusRow
                  icon={<KeyRound className="h-3.5 w-3.5" strokeWidth={1.8} />}
                  label="Backend GitHub token"
                >
                  {status?.github_token_configured ? (
                    <span className="chip chip-success px-2.5 py-0.5 text-[10.5px]">
                      Configured (backend/.env)
                    </span>
                  ) : (
                    <span className="chip chip-warn px-2.5 py-0.5 text-[10.5px]">
                      Unauthenticated · 60 req/hr limit
                    </span>
                  )}
                </StatusRow>
                <StatusRow
                  icon={<Clock3 className="h-3.5 w-3.5" strokeWidth={1.8} />}
                  label="Cache TTL"
                >
                  <span className="tabular-nums">
                    {status ? `${Math.round(status.cache_ttl_seconds / 60)} minutes` : "15 minutes"}
                  </span>
                </StatusRow>
                <StatusRow
                  icon={<RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />}
                  label="Last successful sync"
                >
                  <span className="tabular-nums">
                    {status?.last_synced_at
                      ? new Date(status.last_synced_at).toLocaleString()
                      : "Never"}
                  </span>
                </StatusRow>
              </dl>
            </section>

            {/* Local storage + Ollama */}
            <section className="panel flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-center gap-3 border-b border-rule/60 pb-4">
                <span className="grid h-10 w-10 place-items-center rounded-[13px] border border-teal/25 bg-teal/[0.13] text-teal">
                  <Database className="h-[18px] w-[18px]" strokeWidth={1.8} />
                </span>
                <div>
                  <h2 className="font-display text-[17px] font-semibold tracking-[-0.025em] text-ink">
                    Local SQLite storage
                  </h2>
                  <p className="text-[11.5px] text-ink-muted">
                    Everything is indexed on this device
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {[
                  {
                    label: "Database size",
                    value: status ? formatBytes(status.db_size_bytes) : "—",
                    tone: "text-accent",
                  },
                  {
                    label: "Tracked repos",
                    value: status ? status.tracked_repos_count.toLocaleString() : "—",
                    tone: "text-ink",
                  },
                  {
                    label: "Snapshots",
                    value: status ? status.snapshots_count.toLocaleString() : "—",
                    tone: "text-ink",
                  },
                  {
                    label: "Saved reports",
                    value: status ? status.saved_analyses_count.toLocaleString() : "—",
                    tone: "text-ink",
                  },
                ].map((tile) => (
                  <div
                    key={tile.label}
                    className="rounded-2xl border border-rule/60 bg-canvas/25 px-4 py-3.5"
                  >
                    <p className="text-[10.5px] font-medium text-ink-muted">{tile.label}</p>
                    <p
                      className={`mt-1.5 font-display text-[21px] font-semibold leading-none tracking-[-0.035em] tabular-nums ${tile.tone}`}
                    >
                      {tile.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-auto rounded-2xl border border-rule/60 bg-canvas/25 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-violet/25 bg-violet/[0.13] text-violet">
                      <Cpu className="h-3.5 w-3.5" strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold text-ink">
                        Optional Ollama endpoint
                      </p>
                      <p className="truncate font-mono text-[10.5px] text-ink-muted">
                        {status?.ollama_url ?? "http://localhost:11434"} (
                        {status?.ollama_model ?? "llama3.2"})
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCheckOllama()}
                    disabled={checkingOllama}
                    className="btn-secondary min-h-0 shrink-0 px-3.5 py-1.5 text-[12px]"
                  >
                    {checkingOllama ? "Checking…" : "Test Ollama"}
                  </button>
                </div>
                {ollamaCheck && (
                  <div
                    className={`mt-3 ${ollamaCheck.reachable ? "notice-ok" : "notice-warn"}`}
                    role="status"
                  >
                    {ollamaCheck.reachable ? (
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-success"
                        strokeWidth={1.9}
                      />
                    ) : (
                      <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-warn" strokeWidth={1.8} />
                    )}
                    <span>
                      {ollamaCheck.reachable
                        ? `Ollama reachable. Models: ${
                            ollamaCheck.models?.join(", ") || "none installed"
                          }`
                        : `Ollama unreachable (optional): ${
                            ollamaCheck.error || "connection refused"
                          }`}
                    </span>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Backup & retention */}
          <section className="panel space-y-5 p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-[13px] border border-warn/25 bg-warn/[0.12] text-warn">
                <HardDrive className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </span>
              <div>
                <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
                  Backup &amp; snapshot retention
                </h2>
                <p className="mt-0.5 text-[12px] text-ink-muted">
                  Protect your local data and prune snapshots you no longer need.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-rule/60 pt-5 lg:grid-cols-2">
              <div className="flex flex-col gap-3 rounded-2xl border border-rule/60 bg-canvas/25 p-4">
                <div>
                  <p className="text-[13px] font-semibold text-ink">Portable data export</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">
                    Download repositories, snapshots, analyses, collections and digests as JSON.
                    Credentials, sessions and secrets are excluded.
                  </p>
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-muted">
                    For a full SQLite backup or restore, run{" "}
                    <code className="font-mono">python scripts/backup_db.py</code> and{" "}
                    <code className="font-mono">python scripts/restore_db.py &lt;backup-file&gt; --confirm</code>.
                  </p>
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportData()}
                    className="btn-primary"
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
                    Export data (JSON)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCompactDatabase()}
                    disabled={compacting}
                    className="btn-secondary"
                  >
                    <HardDrive className="h-3.5 w-3.5" strokeWidth={1.9} />
                    {compacting ? "Compacting…" : "Compact database"}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-4 rounded-2xl border border-rule/60 bg-canvas/25 p-4">
                <div>
                  <p className="text-[13px] font-semibold text-ink">Snapshot retention</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">
                    Delete old snapshots while keeping a minimum history per repository.
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                      Older than (days)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={keepDays}
                      onChange={(e) => setKeepDays(e.target.value)}
                      className="input-field w-28 tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                      Keep latest / repo
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={keepLatest}
                      onChange={(e) => setKeepLatest(e.target.value)}
                      className="input-field w-28 tabular-nums"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handlePurgeSnapshots()}
                    disabled={purging}
                    className="btn-danger ml-auto"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                    {purging ? "Purging…" : "Purge old snapshots"}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Sync logs */}
          {status && status.recent_sync_logs.length > 0 && (
            <section className="space-y-4">
              <SectionHeading
                title="Recent sync logs"
                subtitle="A trace of the latest GitHub synchronisation attempts."
                action={
                  <span className="chip px-2.5 py-1 tabular-nums">
                    {status.recent_sync_logs.length} entries
                  </span>
                }
              />
              <div className="panel overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="data-table min-w-[680px]">
                    <thead>
                      <tr>
                        <th className="pl-5">Time</th>
                        <th>Status</th>
                        <th className="text-right">Repos</th>
                        <th className="pr-5">Query / Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {status.recent_sync_logs.map((log) => (
                        <tr key={log.id}>
                          <td className="whitespace-nowrap pl-5 font-mono text-[11px] tabular-nums text-ink-muted">
                            {new Date(log.synced_at).toLocaleString()}
                          </td>
                          <td>
                            <span
                              className={`chip px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${
                                log.status === "ok" ? "chip-success" : "chip-danger"
                              }`}
                            >
                              {log.status}
                            </span>
                          </td>
                          <td className="text-right font-mono text-[11.5px] tabular-nums text-ink">
                            {log.repos_count}
                          </td>
                          <td className="max-w-[340px] truncate pr-5 text-ink-secondary">
                            {log.error_message || log.query}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

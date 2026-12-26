import { useEffect, useState } from "react";
import { Download, RefreshCw, Search } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, downloadAuthenticated } from "../api/client";
import type { IntelligenceReport, SavedAnalysisSummary, SnapshotPoint } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { RepositoryPicker } from "../components/RepositoryPicker";
import { ViralScorePanel } from "../components/ViralScoreBadge";
import { PageHeader } from "../components/PageHeader";
import { parseRepoFullName, triggerTextDownload } from "../utils/format";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  initialRepo: string;
}

export function IntelligencePage({ initialRepo }: Props) {
  const [repoInput, setRepoInput] = useState(initialRepo || "");
  const [report, setReport] = useState<IntelligenceReport | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotPoint[]>([]);
  const [savedAnalyses, setSavedAnalyses] = useState<SavedAnalysisSummary[]>([]);
  const [useOllama, setUseOllama] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSaved = () => {
    api
      .listSavedAnalyses()
      .then(setSavedAnalyses)
      .catch(() => undefined);
  };

  const analyze = async (fullName: string, refresh = false) => {
    const parsed = parseRepoFullName(fullName);
    if (!parsed) {
      setError("Enter a valid repository as owner/name (e.g. tiangolo/fastapi).");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.getIntelligence(parsed.owner, parsed.name, refresh, useOllama);
      setReport(res);
      setRepoInput(res.repo.full_name);
      loadSaved();
      api
        .getRepoSnapshots(res.repo.id)
        .then(setSnapshots)
        .catch(() => setSnapshots([]));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSaved();
  }, []);

  useEffect(() => {
    if (initialRepo) {
      setRepoInput(initialRepo);
      void analyze(initialRepo, false);
    }
  }, [initialRepo]);

  const languageData = report
    ? Object.entries(report.languages)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([name, bytes]) => ({ name, kb: Math.round(bytes / 1024) }))
    : [];

  const snapshotChartData = snapshots.map((s) => ({
    date: new Date(s.recorded_at).toLocaleDateString(),
    stars: s.stars,
    forks: s.forks,
  }));

  const handleExportMarkdown = async () => {
    if (!report) return;
    const safeName = report.repo.full_name.replace(/[^A-Za-z0-9._-]+/g, "_");
    try {
      setError(null);
      await downloadAuthenticated(
        `/api/intelligence/${encodeURIComponent(report.repo.owner)}/${encodeURIComponent(
          report.repo.name
        )}/export/markdown`,
        `reporadar-${safeName}.md`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    }
  };

  const handleExportJson = () => {
    if (!report) return;
    const safeName = report.repo.full_name.replace(/[^A-Za-z0-9._-]+/g, "_");
    triggerTextDownload(
      `reporadar-${safeName}.json`,
      JSON.stringify(report, null, 2),
      "application/json"
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        index="04"
        section="Research"
        title="Repository Intelligence"
        description="Static metadata and architecture dossier (read-only, never executes external code)."
      />

      <div className="panel p-4 flex flex-wrap items-center gap-3">
        <input
          value={repoInput}
          onChange={(e) => setRepoInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void analyze(repoInput, false)}
          placeholder="owner/repository (e.g. tiangolo/fastapi)"
          className="input-field flex-1 min-w-[220px] font-mono text-xs"
        />
        <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer whitespace-nowrap">
          <input
            type="checkbox"
            checked={useOllama}
            onChange={(e) => setUseOllama(e.target.checked)}
          />
          Local Ollama
        </label>
        <button
          type="button"
          onClick={() => void analyze(repoInput, false)}
          disabled={loading}
          className="btn-primary"
        >
          {loading ? "Analyzing…" : "Analyze"}
        </button>
        <button
          type="button"
          onClick={() => setShowPicker((visible) => !visible)}
          className="btn-secondary"
        >
          <Search className="w-3.5 h-3.5" strokeWidth={1.5} />
          {showPicker ? "Close search" : "Find a project"}
        </button>
        {report && (
          <button
            type="button"
            onClick={() => void analyze(repoInput, true)}
            disabled={loading}
            className="btn-secondary"
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} /> Refresh
          </button>
        )}
      </div>

      {showPicker && (
        <div className="panel p-4">
          <RepositoryPicker
            onSelect={(repo) => {
              setRepoInput(repo.full_name);
              setShowPicker(false);
              void analyze(repo.full_name, false);
            }}
          />
        </div>
      )}

      {error && <ErrorBanner message={error} />}

      {!report && savedAnalyses.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between border-b border-rule pb-2">
            <h2 className="eyebrow">Saved Offline Reports</h2>
            <span className="font-mono text-[10px] text-ink-muted tabular-nums">
              {savedAnalyses.length}
            </span>
          </div>
          <div className="divide-y divide-rule border-b border-rule">
            {savedAnalyses.map((item) => (
              <button
                key={item.repo_id}
                type="button"
                onClick={() => void analyze(item.full_name, false)}
                className="w-full py-2.5 flex items-center justify-between gap-4 text-left hover:bg-subtle/60 px-2 transition-colors"
              >
                <span className="font-mono text-xs text-ink">{item.full_name}</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {new Date(item.analyzed_at).toLocaleDateString()}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {report && (
        <div className="space-y-6">
          <div className="panel p-5 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <h2 className="font-display text-2xl font-normal text-ink break-words">
                {report.repo.full_name}
              </h2>
              <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                Analyzed {new Date(report.analyzed_at).toLocaleString()} ·{" "}
                {report.recent_commits_count !== null
                  ? `${report.recent_commits_count} commits sampled`
                  : "commits unavailable"}{" "}
                ·{" "}
                {report.open_prs_count !== null
                  ? `${report.open_prs_count} open PRs`
                  : "open PRs unavailable"}{" "}
                · {report.used_ollama ? "Ollama enriched" : "Static report"}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleExportMarkdown()}
                className="btn-secondary"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} /> Export MD
              </button>
              <button type="button" onClick={handleExportJson} className="btn-secondary">
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} /> Export JSON
              </button>
            </div>
          </div>

          {report.warnings.length > 0 && (
            <div className="notice-warn space-y-1">
              {report.warnings.map((w, idx) => (
                <p key={idx}>— {w}</p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ViralScorePanel score={report.repo.viral_score} />

            <div className="panel p-5 space-y-4">
              <div className="pb-3 border-b border-rule flex items-center justify-between">
                <h3 className="eyebrow text-ink">Languages</h3>
                <span className="font-mono text-[10px] text-ink-muted">KB</span>
              </div>
              {languageData.length > 0 ? (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={languageData}>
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
                      <Bar dataKey="kb" fill={CHART_COLORS.primary} radius={[1, 1, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="font-mono text-xs text-ink-muted py-16 text-center">
                  No language breakdown available.
                </p>
              )}
            </div>
          </div>

          {snapshotChartData.length > 1 && (
            <div className="panel p-5 space-y-4">
              <div className="pb-3 border-b border-rule flex items-center justify-between">
                <h3 className="eyebrow text-ink">Historical Snapshot Growth</h3>
                <span className="font-mono text-[10px] text-ink-muted">STARS / FORKS</span>
              </div>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={snapshotChartData}>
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
                    <Line
                      type="monotone"
                      dataKey="stars"
                      stroke={CHART_COLORS.primary}
                      strokeWidth={1.75}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="forks"
                      stroke={CHART_COLORS.accent}
                      strokeWidth={1.75}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-6 pt-2">
            {Object.entries(report.sections).map(([key, text], idx) => (
              <section key={key} className="border-t border-rule pt-4 space-y-2">
                <h3 className="eyebrow flex items-center gap-2">
                  <span className="text-accent tabular-nums">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span>{key.replace(/^\d+_/, "").replace(/_/g, " ")}</span>
                </h3>
                <p className="text-[13px] text-ink-secondary leading-[1.65] whitespace-pre-line">
                  {text}
                </p>
              </section>
            ))}
          </div>

          {(report.main_files.length > 0 || report.dependencies.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-6 pt-2">
              {report.main_files.length > 0 && (
                <section className="border-t border-rule pt-4 space-y-3">
                  <h3 className="eyebrow">Root Structure ({report.main_files.length})</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {report.main_files.map((file) => (
                      <span key={file} className="tag-flat">
                        {file}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {report.dependencies.length > 0 && (
                <section className="border-t border-rule pt-4 space-y-3">
                  <h3 className="eyebrow">Detected Dependencies ({report.dependencies.length})</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {report.dependencies.map((dep) => (
                      <span key={dep} className="tag-flat">
                        {dep}
                      </span>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

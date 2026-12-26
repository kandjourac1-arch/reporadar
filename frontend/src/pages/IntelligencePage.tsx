import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronRight,
  CircleDot,
  Clock3,
  Download,
  ExternalLink,
  Eye,
  FolderTree,
  GitCommitHorizontal,
  GitFork,
  GitPullRequest,
  Loader2,
  Package,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Star,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
import { ViralScoreBadge, ViralScorePanel } from "../components/ViralScoreBadge";
import { PageHeader } from "../components/PageHeader";
import { EmptyState, SectionHeading, Skeleton, Toggle } from "../components/ui";
import {
  detectRepositoryInput,
  isSafeHttpUrl,
  parseRepoFullName,
  triggerTextDownload,
} from "../utils/format";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_PALETTE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  initialRepo: string;
}

const SUGGESTED_REPOS = ["tiangolo/fastapi", "vercel/next.js", "astral-sh/uv"];

const compact = (value: number) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}m`
    : value >= 1000
    ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`
    : String(value);

function tileGradient(seed: string): string {
  const gradients = [
    "linear-gradient(135deg, #0a84ff, #5e5ce6)",
    "linear-gradient(135deg, #bf5af2, #ff375f)",
    "linear-gradient(135deg, #00a6c7, #0a84ff)",
    "linear-gradient(135deg, #ff9f0a, #ff375f)",
    "linear-gradient(135deg, #30d158, #00a6c7)",
  ];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return gradients[hash % gradients.length];
}

function AnalysisLoading() {
  return (
    <div className="panel space-y-5 p-6" role="status" aria-live="polite">
      <div className="flex items-center gap-4">
        <span className="grid h-12 w-12 place-items-center rounded-[16px] border border-accent/25 bg-accent/10 text-accent">
          <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.9} />
        </span>
        <div>
          <p className="font-display text-[18px] font-semibold tracking-[-0.025em] text-ink">
            Building your repository dossier…
          </p>
          <p className="mt-1 text-[12.5px] text-ink-secondary">
            Reading metadata, README, and manifests statically. Nothing is executed.
          </p>
        </div>
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-2/5" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-11/12" />
        <Skeleton className="h-3 w-4/5" />
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Skeleton className="h-44 rounded-2xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </div>
    </div>
  );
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
      const detected = detectRepositoryInput(fullName);
      if (detected && detected.provider !== "github") {
        setError(
          `Deep analysis currently supports GitHub repositories only. ${detected.fullName} was detected on ${detected.provider}; open it from the Trending Radar “All platforms” search instead.`
        );
      } else {
        setError(
          "Enter a valid GitHub repository as owner/name or URL (e.g. tiangolo/fastapi or https://github.com/tiangolo/fastapi)."
        );
      }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRepo]);

  const languageData = report
    ? Object.entries(report.languages)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([name, bytes]) => ({ name, kb: Math.max(1, Math.round(bytes / 1024)) }))
    : [];

  const snapshotChartData = snapshots.map((s) => ({
    date: new Date(s.recorded_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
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
        description="A static architecture dossier for any repository — metadata, momentum, stack, and structure. Read-only, and never executing external code."
      />

      {/* Analyzer command bar */}
      <div className="panel space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
          <div className="relative min-w-0 flex-1">
            <Radar
              className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-accent"
              strokeWidth={1.8}
            />
            <input
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void analyze(repoInput, false)}
              placeholder="owner/repository — e.g. tiangolo/fastapi"
              aria-label="Repository to analyze"
              className="input-field h-12 w-full rounded-[15px] pl-11 pr-4 font-mono text-[12.5px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void analyze(repoInput, false)}
              disabled={loading}
              className="btn-primary h-12 flex-1 rounded-[15px] px-5 sm:flex-none"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.9} />
              ) : (
                <Sparkles className="h-4 w-4" strokeWidth={1.8} />
              )}
              {loading ? "Analyzing…" : "Analyze"}
            </button>
            <button
              type="button"
              onClick={() => setShowPicker((visible) => !visible)}
              aria-expanded={showPicker}
              className={`btn-secondary h-12 rounded-[15px] px-4 ${
                showPicker ? "border-accent/40 text-ink" : ""
              }`}
            >
              <Search className="h-4 w-4" strokeWidth={1.8} />
              {showPicker ? "Close search" : "Find a project"}
            </button>
            {report && (
              <button
                type="button"
                onClick={() => void analyze(repoInput, true)}
                disabled={loading}
                className="btn-secondary btn-icon h-12 w-12 rounded-[15px]"
                aria-label="Refresh analysis"
                title="Refresh analysis"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} strokeWidth={1.8} />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t border-rule/60 pt-3.5">
          <Toggle
            checked={useOllama}
            onChange={setUseOllama}
            label="Enrich with local Ollama"
            description="Optional AI summary. Static analysis always runs."
          />
          <p className="text-[11.5px] leading-relaxed text-ink-muted">
            Read-only dossier · never executes repository code
          </p>
        </div>

        {showPicker && (
          <div className="animate-rise rounded-2xl border border-rule/60 bg-canvas/35 p-4">
            <RepositoryPicker
              onSelect={(repo) => {
                setRepoInput(repo.full_name);
                setShowPicker(false);
                void analyze(repo.full_name, false);
              }}
            />
          </div>
        )}
      </div>

      {error && <ErrorBanner message={error} />}

      {savedAnalyses.length > 0 && (
        <section className="space-y-3.5">
          <SectionHeading
            title="Saved reports"
            subtitle="Cached dossiers, ready to open even when you are offline."
            action={<span className="chip px-2.5 py-1 tabular-nums">{savedAnalyses.length}</span>}
          />
          <div className="stagger grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {savedAnalyses.map((item) => (
              <button
                key={item.repo_id}
                type="button"
                onClick={() => void analyze(item.full_name, false)}
                className="group flex items-center gap-3 rounded-2xl border border-rule/60 bg-surface/45 p-3 text-left backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/35 hover:bg-subtle/45"
              >
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] text-[14px] font-semibold text-white"
                  style={{ backgroundImage: tileGradient(item.full_name) }}
                  aria-hidden="true"
                >
                  {item.full_name.split("/")[1]?.charAt(0).toUpperCase() ?? "R"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[11.5px] font-medium text-ink transition-colors group-hover:text-accent">
                    {item.full_name}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-ink-muted">
                    {item.language && <span>{item.language}</span>}
                    {item.language && <span>·</span>}
                    <span className="inline-flex items-center gap-0.5 tabular-nums">
                      <Star className="h-2.5 w-2.5" strokeWidth={2} /> {compact(item.stars)}
                    </span>
                    <span>·</span>
                    <span>{new Date(item.analyzed_at).toLocaleDateString()}</span>
                    {item.used_ollama && <span className="text-violet">· Ollama</span>}
                  </span>
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                  strokeWidth={1.8}
                />
              </button>
            ))}
          </div>
        </section>
      )}

      {loading && !report ? (
        <AnalysisLoading />
      ) : !report ? (
        <EmptyState
          icon={Radar}
          tone={savedAnalyses.length ? "teal" : "accent"}
          title={savedAnalyses.length ? "Open a dossier or start a new one" : "Open a repository dossier"}
          description="Enter an owner/repository above, search all of GitHub, or pick a saved report. You will get momentum scores, language footprint, snapshot history, and an eight-part static architecture read."
          action={
            <>
              {SUGGESTED_REPOS.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setRepoInput(name);
                    void analyze(name, false);
                  }}
                  className="btn-secondary min-h-0 px-3 py-1.5 font-mono text-[11px]"
                >
                  Try {name}
                </button>
              ))}
            </>
          }
        />
      ) : (
        <div className="space-y-6">
          {/* Report hero */}
          <section className="panel relative overflow-hidden p-5 sm:p-6">
            <div
              className="pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-accent/15 blur-[90px]"
              aria-hidden="true"
            />
            <div className="relative flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
              <div className="flex min-w-0 items-start gap-4">
                <span
                  className="grid h-[58px] w-[58px] shrink-0 place-items-center rounded-[18px] text-[24px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_14px_28px_-12px_rgb(0_0_0/0.6)]"
                  style={{ backgroundImage: tileGradient(report.repo.full_name) }}
                  aria-hidden="true"
                >
                  {report.repo.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="chip chip-accent px-2.5 py-0.5">
                      {report.repo.language || "Unknown language"}
                    </span>
                    {report.repo.license_name && (
                      <span className="chip px-2.5 py-0.5">{report.repo.license_name}</span>
                    )}
                    <span className={`chip px-2.5 py-0.5 ${report.used_ollama ? "chip-accent" : ""}`}>
                      {report.used_ollama ? "Ollama enriched" : "Static report"}
                    </span>
                  </div>
                  <h2 className="break-words font-display text-[27px] font-semibold leading-tight tracking-[-0.04em] text-ink sm:text-[34px]">
                    {report.repo.full_name}
                  </h2>
                  {report.repo.description && (
                    <p className="max-w-2xl text-[13.5px] leading-relaxed text-ink-secondary">
                      {report.repo.description}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-[12px] text-ink-secondary">
                    <span className="inline-flex items-center gap-1.5">
                      <Star className="h-3.5 w-3.5 text-warn" strokeWidth={1.8} />
                      <strong className="font-semibold tabular-nums text-ink">
                        {report.repo.stars.toLocaleString()}
                      </strong>{" "}
                      stars
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <GitFork className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
                      <strong className="font-semibold tabular-nums text-ink">
                        {report.repo.forks.toLocaleString()}
                      </strong>{" "}
                      forks
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <CircleDot className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
                      <strong className="font-semibold tabular-nums text-ink">
                        {report.repo.open_issues.toLocaleString()}
                      </strong>{" "}
                      open issues
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
                      <strong className="font-semibold tabular-nums text-ink">
                        {report.repo.watchers.toLocaleString()}
                      </strong>{" "}
                      watchers
                    </span>
                    {report.recent_commits_count !== null && (
                      <span className="inline-flex items-center gap-1.5">
                        <GitCommitHorizontal className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
                        {report.recent_commits_count} commits sampled
                      </span>
                    )}
                    {report.open_prs_count !== null && (
                      <span className="inline-flex items-center gap-1.5">
                        <GitPullRequest className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
                        {report.open_prs_count} open PRs
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <ViralScoreBadge score={report.repo.viral_score} size="lg" />
                {isSafeHttpUrl(report.repo.html_url) && (
                  <a
                    href={report.repo.html_url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="btn-secondary btn-icon"
                    title="Open on GitHub"
                    aria-label={`Open ${report.repo.full_name} on GitHub`}
                  >
                    <ExternalLink className="h-4 w-4" strokeWidth={1.8} />
                  </a>
                )}
                <button type="button" onClick={() => void handleExportMarkdown()} className="btn-secondary">
                  <Download className="h-3.5 w-3.5" strokeWidth={1.8} /> Export MD
                </button>
                <button type="button" onClick={handleExportJson} className="btn-secondary">
                  <Download className="h-3.5 w-3.5" strokeWidth={1.8} /> Export JSON
                </button>
              </div>
            </div>
            <p className="relative mt-4 flex items-center gap-1.5 border-t border-rule/60 pt-3.5 text-[11px] text-ink-muted">
              <Clock3 className="h-3.5 w-3.5" strokeWidth={1.8} />
              Analyzed {new Date(report.analyzed_at).toLocaleString()}
            </p>
          </section>

          {report.warnings.length > 0 && (
            <div className="notice-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" strokeWidth={1.9} />
              <div className="space-y-1">
                <p className="font-semibold text-ink">A few notes on this report</p>
                {report.warnings.map((w, idx) => (
                  <p key={idx} className="text-[12.5px] leading-relaxed text-ink-secondary">
                    {w}
                  </p>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ViralScorePanel score={report.repo.viral_score} />

            <div className="panel flex h-full flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
                    Language Footprint
                  </h2>
                  <p className="mt-1 text-[12px] text-ink-muted">Code volume by language, in KB</p>
                </div>
                <span className="chip px-2.5 py-1 text-[10.5px]">
                  {languageData.length} language{languageData.length === 1 ? "" : "s"}
                </span>
              </div>
              {languageData.length > 0 ? (
                <div className="w-full" style={{ height: Math.max(230, languageData.length * 38) }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={languageData}
                      layout="vertical"
                      margin={{ top: 0, right: 12, left: 0, bottom: 0 }}
                      barCategoryGap={10}
                    >
                      <CartesianGrid horizontal={false} stroke={CHART_COLORS.grid} strokeDasharray="4 6" />
                      <XAxis
                        type="number"
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(value: number) => compact(value)}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        tick={CHART_TICK_STYLE}
                        axisLine={false}
                        tickLine={false}
                        width={104}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        cursor={CHART_CURSOR_STYLE}
                      />
                      <Bar dataKey="kb" name="KB" radius={[8, 8, 8, 8]} barSize={16}>
                        {languageData.map((entry, index) => (
                          <Cell key={entry.name} fill={CHART_PALETTE[index % CHART_PALETTE.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="flex min-h-[230px] flex-1 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-rule/80 text-center">
                  <p className="text-[13px] text-ink-secondary">No language breakdown available.</p>
                  <p className="text-[11.5px] text-ink-muted">
                    The repository may be empty or its tree could not be read.
                  </p>
                </div>
              )}
            </div>
          </div>

          {snapshotChartData.length > 1 && (
            <div className="panel flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
                    Snapshot Growth
                  </h2>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    Stars and forks observed across saved analyses
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-medium text-ink-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-accent" /> Stars
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-violet" /> Forks
                  </span>
                </div>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={snapshotChartData} margin={{ top: 8, right: 12, left: -4, bottom: 0 }}>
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
                      tickFormatter={(value: number) => compact(value)}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                      cursor={{ stroke: CHART_COLORS.grid, strokeWidth: 1 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="stars"
                      stroke="#0a84ff"
                      strokeWidth={2.4}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 2, stroke: "#0a84ff", fill: "#fff" }}
                    />
                    <Line
                      type="monotone"
                      dataKey="forks"
                      stroke="#bf5af2"
                      strokeWidth={2.4}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 2, stroke: "#bf5af2", fill: "#fff" }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {Object.keys(report.sections).length > 0 && (
            <section className="space-y-4">
              <SectionHeading
                title="Architecture dossier"
                subtitle="A static reading of the project's shape, intent, and moving parts."
              />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {Object.entries(report.sections).map(([key, text], idx) => (
                  <article
                    key={key}
                    className={`panel panel-flat space-y-3 p-5 ${idx === 0 ? "md:col-span-2" : ""}`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] border border-accent/20 bg-accent/10 text-[10.5px] font-semibold tabular-nums text-accent">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <h3 className="font-display text-[18px] font-semibold capitalize tracking-[-0.025em] text-ink">
                        {key.replace(/^\d+_/, "").replace(/_/g, " ")}
                      </h3>
                    </div>
                    <p className="whitespace-pre-line text-[13.5px] leading-[1.7] text-ink-secondary">
                      {text}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          )}

          {(report.main_files.length > 0 || report.dependencies.length > 0) && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {report.main_files.length > 0 && (
                <section className="panel panel-flat space-y-4 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <FolderTree className="h-4 w-4 text-accent" strokeWidth={1.8} />
                      <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-ink">
                        Root structure
                      </h3>
                    </div>
                    <span className="chip px-2 py-0.5 text-[10.5px] tabular-nums">
                      {report.main_files.length}
                    </span>
                  </div>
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
                <section className="panel panel-flat space-y-4 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Package className="h-4 w-4 text-violet" strokeWidth={1.8} />
                      <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-ink">
                        Detected dependencies
                      </h3>
                    </div>
                    <span className="chip px-2 py-0.5 text-[10.5px] tabular-nums">
                      {report.dependencies.length}
                    </span>
                  </div>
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

import { useEffect, useState } from "react";
import { Cpu, Download, FileText, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { IntelligenceReport, SavedAnalysisSummary, SnapshotPoint } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { ViralScorePanel } from "../components/ViralScoreBadge";
import { parseRepoFullName, triggerTextDownload } from "../utils/format";

interface Props {
  initialRepo: string;
}

export function IntelligencePage({ initialRepo }: Props) {
  const [repoInput, setRepoInput] = useState(initialRepo || "");
  const [report, setReport] = useState<IntelligenceReport | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotPoint[]>([]);
  const [savedAnalyses, setSavedAnalyses] = useState<SavedAnalysisSummary[]>([]);
  const [useOllama, setUseOllama] = useState(false);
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
      <div>
        <h1 className="text-2xl font-bold">Repository Intelligence</h1>
        <p className="text-sm text-slate-400">
          Static metadata & architecture analysis (read-only, never executes external code).
        </p>
      </div>

      <div className="glass-card p-4 flex flex-wrap items-center gap-3">
        <input
          value={repoInput}
          onChange={(e) => setRepoInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void analyze(repoInput, false)}
          placeholder="owner/repository (e.g. tiangolo/fastapi)"
          className="flex-1 min-w-[220px] bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
        />
        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={useOllama}
            onChange={(e) => setUseOllama(e.target.checked)}
            className="rounded border-slate-700"
          />
          Optional local Ollama
        </label>
        <button
          onClick={() => void analyze(repoInput, false)}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium"
        >
          <Cpu className="w-4 h-4" />
          {loading ? "Analyzing..." : "Analyze"}
        </button>
        {report && (
          <button
            onClick={() => void analyze(repoInput, true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        )}
      </div>

      {error && <ErrorBanner message={error} />}

      {!report && savedAnalyses.length > 0 && (
        <div className="glass-card p-4 space-y-3">
          <h2 className="text-xs uppercase tracking-wider text-cyan-400 font-semibold flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> Saved Offline Reports ({savedAnalyses.length})
          </h2>
          <div className="flex flex-wrap gap-2">
            {savedAnalyses.map((item) => (
              <button
                key={item.repo_id}
                onClick={() => void analyze(item.full_name, false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 transition-colors"
              >
                {item.full_name}{" "}
                <span className="text-slate-400">
                  ({new Date(item.analyzed_at).toLocaleDateString()})
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {report && (
        <div className="space-y-4">
          <div className="glass-card p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold">{report.repo.full_name}</h2>
              <p className="text-xs text-slate-400 mt-1">
                Analyzed {new Date(report.analyzed_at).toLocaleString()} •{" "}
                {report.recent_commits_count !== null
                  ? `${report.recent_commits_count} recent commits sampled`
                  : "commits unavailable"}{" "}
                •{" "}
                {report.open_prs_count !== null
                  ? `${report.open_prs_count} open PRs`
                  : "open PRs unavailable"}
                {report.used_ollama ? " • Enriched with local Ollama" : " • Deterministic static report"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={`/api/intelligence/${encodeURIComponent(report.repo.owner)}/${encodeURIComponent(
                  report.repo.name
                )}/export/markdown`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
              >
                <Download className="w-3.5 h-3.5" /> Export MD
              </a>
              <button
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
              >
                <Download className="w-3.5 h-3.5" /> Export JSON
              </button>
            </div>
          </div>

          {report.warnings.length > 0 && (
            <div className="glass-card border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
              {report.warnings.map((w, idx) => (
                <p key={idx}>• {w}</p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ViralScorePanel score={report.repo.viral_score} />

            <div className="glass-card p-4">
              <h3 className="text-xs uppercase tracking-wider text-cyan-400 font-semibold mb-3">
                Languages (KB)
              </h3>
              {languageData.length > 0 ? (
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={languageData}>
                      <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                      <YAxis stroke="#94a3b8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#111827",
                          borderColor: "#334155",
                          color: "#f8fafc",
                        }}
                      />
                      <Bar dataKey="kb" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-xs text-slate-400 py-12 text-center">No language breakdown available.</p>
              )}
            </div>
          </div>

          {snapshotChartData.length > 1 && (
            <div className="glass-card p-4">
              <h3 className="text-xs uppercase tracking-wider text-emerald-400 font-semibold mb-3">
                Historical Snapshot Growth
              </h3>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={snapshotChartData}>
                    <XAxis dataKey="date" stroke="#94a3b8" fontSize={11} />
                    <YAxis stroke="#94a3b8" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#111827",
                        borderColor: "#334155",
                        color: "#f8fafc",
                      }}
                    />
                    <Line type="monotone" dataKey="stars" stroke="#6366F1" strokeWidth={2} />
                    <Line type="monotone" dataKey="forks" stroke="#22C55E" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.entries(report.sections).map(([key, text]) => (
              <div key={key} className="glass-card p-4">
                <h3 className="text-xs uppercase tracking-wider text-indigo-400 font-semibold mb-2">
                  {key.replace(/^\d+_/, "").replace(/_/g, " ")}
                </h3>
                <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">{text}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {report.main_files.length > 0 && (
              <div className="glass-card p-4">
                <h3 className="text-xs uppercase tracking-wider text-indigo-300 font-semibold mb-2">
                  Root Structure ({report.main_files.length})
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {report.main_files.map((file) => (
                    <span
                      key={file}
                      className="px-2 py-0.5 rounded bg-slate-800 font-mono text-[11px] text-slate-300"
                    >
                      {file}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {report.dependencies.length > 0 && (
              <div className="glass-card p-4">
                <h3 className="text-xs uppercase tracking-wider text-cyan-400 font-semibold mb-2">
                  Detected Dependencies ({report.dependencies.length})
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {report.dependencies.map((dep) => (
                    <span
                      key={dep}
                      className="px-2 py-0.5 rounded bg-slate-800 text-xs text-slate-200"
                    >
                      {dep}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

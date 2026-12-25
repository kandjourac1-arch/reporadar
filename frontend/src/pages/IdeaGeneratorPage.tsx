import { useEffect, useState } from "react";
import { Download, Lightbulb } from "lucide-react";
import { api } from "../api/client";
import type { IdeaProposal, RepositorySummary } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { triggerTextDownload } from "../utils/format";

export function IdeaGeneratorPage() {
  const [trackedRepos, setTrackedRepos] = useState<RepositorySummary[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [manualInput, setManualInput] = useState("");
  const [useOllama, setUseOllama] = useState(false);
  const [ideas, setIdeas] = useState<IdeaProposal[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getTrending(new URLSearchParams({ page: "1", page_size: "24", sort_by: "viral" }))
      .then((res) => setTrackedRepos(res.items))
      .catch(() => undefined);
  }, []);

  const toggleRepo = (fullName: string) => {
    setSelected((prev) =>
      prev.includes(fullName)
        ? prev.filter((r) => r !== fullName)
        : prev.length < 10
        ? [...prev, fullName]
        : prev
    );
  };

  const handleGenerate = async () => {
    const manual = manualInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const names = Array.from(new Set([...selected, ...manual])).slice(0, 10);
    if (names.length === 0) {
      setError("Select at least one tracked repository or enter owner/name.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setIdeas(await api.generateIdeas(names, useOllama));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate ideas");
    } finally {
      setLoading(false);
    }
  };

  const exportMarkdown = () => {
    const lines = ["# REPORADAR Generated Ideas", ""];
    for (const idea of ideas) {
      lines.push(`## ${idea.name} (${idea.difficulty})`);
      lines.push(idea.description, "");
      lines.push(`- **Problem**: ${idea.problem_solved}`);
      lines.push(`- **Audience**: ${idea.target_audience}`);
      lines.push(`- **Differentiation**: ${idea.differentiation}`);
      lines.push(`- **Architecture**: ${idea.architecture}`);
      lines.push(`- **MVP**: ${idea.mvp}`);
      lines.push(`- **Technologies**: ${idea.technologies.join(", ")}`);
      lines.push(`- **Sources**: ${idea.source_repos.join(", ")}`);
      if (idea.features.length) {
        lines.push("", "### Key Features");
        idea.features.forEach((f) => lines.push(`- ${f}`));
      }
      if (idea.roadmap.length) {
        lines.push("", "### Roadmap");
        idea.roadmap.forEach((step) => lines.push(`- ${step}`));
      }
      lines.push("");
    }
    triggerTextDownload("reporadar-ideas.md", lines.join("\n"), "text/markdown");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Idea Generator</h1>
          <p className="text-sm text-slate-400">
            Synthesize original software concepts from combinations of tracked repositories.
          </p>
        </div>
        {ideas.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              onClick={exportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
            >
              <Download className="w-3.5 h-3.5" /> Export MD
            </button>
            <button
              onClick={() =>
                triggerTextDownload(
                  "reporadar-ideas.json",
                  JSON.stringify(ideas, null, 2),
                  "application/json"
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
            >
              <Download className="w-3.5 h-3.5" /> Export JSON
            </button>
          </div>
        )}
      </div>

      <div className="glass-card p-4 space-y-4">
        {trackedRepos.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-wider text-slate-400">
              Select tracked repositories ({selected.length}/10 selected)
            </p>
            <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto">
              {trackedRepos.map((r) => {
                const active = selected.includes(r.full_name);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => toggleRepo(r.full_name)}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      active
                        ? "bg-indigo-600/30 border-indigo-400 text-indigo-200"
                        : "bg-[#080B12] border-slate-800 text-slate-300 hover:border-slate-600"
                    }`}
                  >
                    {r.full_name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <input
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Optional extra tracked repos (owner/repo1, owner/repo2)"
            className="flex-1 min-w-[240px] bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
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
            onClick={() => void handleGenerate()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium"
          >
            <Lightbulb className="w-4 h-4" />
            {loading ? "Generating..." : "Generate Ideas"}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {ideas.map((idea) => (
          <div key={idea.name} className="glass-card p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-indigo-300">{idea.name}</h2>
                <p className="text-[11px] text-slate-500">
                  {idea.used_ollama ? "Generated via local Ollama" : "Deterministic synthesis"} •
                  Based on {idea.source_repos.join(", ")}
                </p>
              </div>
              <span className="px-2 py-0.5 rounded bg-slate-800 text-xs text-cyan-300 whitespace-nowrap">
                {idea.difficulty}
              </span>
            </div>

            <p className="text-sm text-slate-300">{idea.description}</p>

            <div className="text-xs text-slate-400 space-y-1.5">
              <p>
                <strong className="text-slate-200">Problem:</strong> {idea.problem_solved}
              </p>
              <p>
                <strong className="text-slate-200">Audience:</strong> {idea.target_audience}
              </p>
              <p>
                <strong className="text-slate-200">Differentiation:</strong> {idea.differentiation}
              </p>
              <p>
                <strong className="text-slate-200">Architecture:</strong> {idea.architecture}
              </p>
              <p>
                <strong className="text-slate-200">MVP:</strong> {idea.mvp}
              </p>
            </div>

            {idea.features.length > 0 && (
              <div>
                <h3 className="text-[11px] uppercase tracking-wider text-indigo-400 font-semibold mb-1">
                  Features
                </h3>
                <ul className="list-disc list-inside text-xs text-slate-300 space-y-0.5">
                  {idea.features.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
            )}

            {idea.roadmap.length > 0 && (
              <div>
                <h3 className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold mb-1">
                  Roadmap
                </h3>
                <ul className="list-disc list-inside text-xs text-slate-300 space-y-0.5">
                  {idea.roadmap.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {idea.technologies.map((t) => (
                <span key={t} className="px-2 py-0.5 rounded bg-slate-800 text-xs text-slate-300">
                  {t}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

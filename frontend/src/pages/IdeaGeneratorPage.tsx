import { useState } from "react";
import { Download } from "lucide-react";
import { api } from "../api/client";
import type { IdeaProposal } from "../types";
import { RepositoryPicker } from "../components/RepositoryPicker";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { triggerTextDownload } from "../utils/format";

export function IdeaGeneratorPage() {
  const [showPicker, setShowPicker] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [manualInput, setManualInput] = useState("");
  const [useOllama, setUseOllama] = useState(false);
  const [ideas, setIdeas] = useState<IdeaProposal[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      <PageHeader
        index="05"
        section="Research"
        title="Idea Generator"
        description="Synthesize original software concepts from combinations of tracked repositories."
        actions={
          ideas.length > 0 ? (
            <>
              <button type="button" onClick={exportMarkdown} className="btn-secondary">
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} /> Export MD
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(
                    "reporadar-ideas.json",
                    JSON.stringify(ideas, null, 2),
                    "application/json"
                  )
                }
                className="btn-secondary"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} /> Export JSON
              </button>
            </>
          ) : undefined
        }
      />

      <div className="panel p-5 space-y-4">
        {(
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="eyebrow">Select tracked repositories</p>
              <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                {selected.length} / 10
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
              {selected.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => toggleRepo(name)}
                    className="px-2.5 py-1 rounded-[2px] font-mono text-[11px] border border-accent bg-accent/[0.1] text-ink"
                  >
                    {name} ×
                  </button>
              ))}
            </div>
            <button type="button" className="btn-secondary" onClick={() => setShowPicker(!showPicker)}>
              {showPicker ? "Close picker" : "Browse repositories"}
            </button>
            {showPicker && <RepositoryPicker onSelect={(repo) => toggleRepo(repo.full_name)} />}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-rule">
          <input
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Optional extra tracked repos (owner/repo1, owner/repo2)"
            className="input-field flex-1 min-w-[240px] font-mono text-xs"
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
            onClick={() => void handleGenerate()}
            disabled={loading}
            className="btn-primary"
          >
            {loading ? "Generating…" : "Generate Ideas"}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {ideas.map((idea) => (
          <article key={idea.name} className="panel p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-rule">
              <div className="space-y-1">
                <h2 className="font-display text-2xl font-normal text-ink">{idea.name}</h2>
                <p className="font-mono text-[10px] text-ink-muted">
                  {idea.used_ollama ? "Ollama synthesis" : "Deterministic synthesis"} ·{" "}
                  {idea.source_repos.join(", ")}
                </p>
              </div>
              <span className="tag-flat shrink-0">{idea.difficulty}</span>
            </div>

            <p className="text-[13px] text-ink-secondary leading-relaxed">{idea.description}</p>

            <dl className="divide-y divide-rule border-y border-rule text-xs">
              {[
                ["Problem", idea.problem_solved],
                ["Audience", idea.target_audience],
                ["Differentiation", idea.differentiation],
                ["Architecture", idea.architecture],
                ["MVP", idea.mvp],
              ].map(([label, value]) => (
                <div key={label} className="py-2 grid grid-cols-[108px_1fr] gap-3">
                  <dt className="eyebrow text-[9px] pt-0.5">{label}</dt>
                  <dd className="text-ink leading-relaxed">{value}</dd>
                </div>
              ))}
            </dl>

            {idea.features.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="eyebrow text-accent">Features</h3>
                <ul className="space-y-1 text-xs text-ink-secondary">
                  {idea.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <span className="font-mono text-ink-muted">—</span>
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {idea.roadmap.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="eyebrow">Roadmap</h3>
                <ol className="space-y-1 text-xs text-ink-secondary">
                  {idea.roadmap.map((step, idx) => (
                    <li key={step} className="flex gap-2.5">
                      <span className="font-mono text-[10px] text-ink-muted tabular-nums pt-0.5">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {idea.technologies.map((t) => (
                <span key={t} className="tag-flat">
                  {t}
                </span>
              ))}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

import { useState } from "react";
import {
  Check,
  Download,
  FolderOpen,
  Lightbulb,
  Loader2,
  Milestone,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { IdeaProposal } from "../types";
import { RepositoryPicker } from "../components/RepositoryPicker";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { EmptyState, SectionHeading, Skeleton, Toggle } from "../components/ui";
import { triggerTextDownload } from "../utils/format";

function difficultyTone(difficulty: string): string {
  const value = difficulty.toLowerCase();
  if (value.includes("begin") || value.includes("easy") || value.includes("facile")) {
    return "chip chip-success";
  }
  if (value.includes("adv") || value.includes("hard") || value.includes("expert") || value.includes("difficile")) {
    return "chip chip-warn";
  }
  return "chip chip-accent";
}

function IdeasSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" role="status" aria-label="Generating ideas">
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="panel space-y-5 p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <Skeleton className="h-11 w-11 rounded-[14px]" />
              <div className="space-y-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-4/5" />
          <div className="grid grid-cols-2 gap-2.5">
            {Array.from({ length: 4 }).map((__, j) => (
              <Skeleton key={j} className="h-20 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-28 w-full rounded-2xl" />
        </div>
      ))}
    </div>
  );
}

export function IdeaGeneratorPage() {
  const [showPicker, setShowPicker] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [manualInput, setManualInput] = useState("");
  const [useOllama, setUseOllama] = useState(false);
  const [ideas, setIdeas] = useState<IdeaProposal[]>([]);
  const [ollamaMissed, setOllamaMissed] = useState(false);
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
      const result = await api.generateIdeas(names, useOllama);
      setIdeas(result);
      setOllamaMissed(useOllama && result.some((idea) => !idea.used_ollama));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate ideas");
    } finally {
      setLoading(false);
    }
  };

  const fromModel = ideas.some((idea) => idea.used_ollama);

  const exportMarkdown = () => {
    const lines = ["# REPORADAR Generated Ideas", ""];
    for (const idea of ideas) {
      lines.push(`## ${idea.name}${idea.difficulty ? ` (${idea.difficulty})` : ""}`);
      if (!idea.used_ollama) lines.push("_Template filled from repository data: check it before building._", "");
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
        description="Draft project briefs from the repositories you track. A local Ollama model proposes ideas; without it, you get templates filled from each repository's data."
        actions={
          ideas.length > 0 ? (
            <>
              <button type="button" onClick={exportMarkdown} className="btn-secondary">
                <Download className="h-3.5 w-3.5" strokeWidth={1.9} /> Export MD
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
                <Download className="h-3.5 w-3.5" strokeWidth={1.9} /> Export JSON
              </button>
            </>
          ) : undefined
        }
      />

      {/* Idea canvas */}
      <section className="panel space-y-5 p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3.5">
            <span className="icon-tile h-11 w-11 shrink-0">
              <Lightbulb className="h-[19px] w-[19px]" strokeWidth={1.8} />
            </span>
            <div>
              <p className="eyebrow text-[10px] text-accent">Idea canvas</p>
              <h2 className="mt-1 font-display text-[22px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                Combine projects into a new concept
              </h2>
              <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-ink-secondary">
                Pick up to ten tracked repositories. Templates use their descriptions, topics,
                languages, licenses and saved intelligence reports, and pair them in the order selected.
              </p>
            </div>
          </div>
          <span className="chip chip-accent shrink-0 self-start px-3 py-1 tabular-nums">
            {selected.length} / 10 selected
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 border-t border-rule/60 pt-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-ink-secondary">Selected repositories</span>
              <button
                type="button"
                className="btn-secondary min-h-0 px-3 py-1.5 text-xs"
                onClick={() => setShowPicker((open) => !open)}
                aria-expanded={showPicker}
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />
                {showPicker ? "Close browser" : "Browse repositories"}
              </button>
            </div>

            <div className="min-h-[64px] rounded-2xl border border-dashed border-rule-strong/50 bg-canvas/25 p-3">
              {selected.length === 0 ? (
                <div className="flex min-h-[38px] items-center gap-2.5 text-[12px] text-ink-muted">
                  <FolderOpen className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  No repositories selected yet. Browse your tracked index to begin.
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {selected.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleRepo(name)}
                      title={`Remove ${name}`}
                      aria-label={`Remove ${name}`}
                      className="group inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 py-1 pl-2.5 pr-1.5 font-mono text-[11px] font-medium text-ink transition-colors hover:border-danger/40 hover:bg-danger/10"
                    >
                      {name}
                      <span className="grid h-4 w-4 place-items-center rounded-full bg-accent/15 text-accent transition-colors group-hover:bg-danger/15 group-hover:text-danger">
                        <X className="h-2.5 w-2.5" strokeWidth={2.2} />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {showPicker && (
              <div className="animate-rise rounded-2xl border border-rule/60 bg-canvas/35 p-3.5">
                <RepositoryPicker onSelect={(repo) => toggleRepo(repo.full_name)} />
              </div>
            )}

            {selected.length === 10 && (
              <p className="text-[11px] text-warn">You have reached the 10-repository limit for one idea.</p>
            )}
          </div>

          <div className="flex flex-col gap-4 border-t border-rule/60 pt-5 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0">
            <label className="block space-y-1.5">
              <span className="text-[12px] font-semibold text-ink-secondary">
                Optional extra repositories
              </span>
              <input
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void handleGenerate()}
                placeholder="owner/repo1, owner/repo2"
                className="input-field w-full font-mono text-[11.5px]"
              />
              <span className="block text-[11px] leading-relaxed text-ink-muted">
                Separate multiple names with commas. Enter presses Generate.
              </span>
            </label>

            <div className="rounded-2xl border border-rule/60 bg-canvas/25 p-3.5">
              <Toggle
                checked={useOllama}
                onChange={setUseOllama}
                label="Local Ollama synthesis"
                description="Your local model proposes the ideas. Without it you get templates, which work offline."
              />
            </div>

            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={loading}
              className="btn-primary h-12 w-full rounded-[15px]"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.9} />
              ) : (
                <Sparkles className="h-4 w-4" strokeWidth={1.8} />
              )}
              {loading ? "Generating…" : "Generate Ideas"}
            </button>
          </div>
        </div>
      </section>

      {error && <ErrorBanner message={error} />}

      {ollamaMissed && !loading && !error && (
        <p role="status" className="panel p-4 text-[12.5px] leading-relaxed text-warn">
          Ollama did not return usable ideas, so these are templates. Check that it is running and that
          the configured model is installed.
        </p>
      )}

      {loading ? (
        <IdeasSkeleton />
      ) : ideas.length === 0 ? (
        <EmptyState
          icon={Lightbulb}
          tone="violet"
          title="No ideas on the canvas yet"
          description="Select a few repositories above and generate. Each brief lists an audience, features, an MVP and a roadmap. Without Ollama it is a template to check, not a validated idea."
        />
      ) : (
        <section className="space-y-4">
          <SectionHeading
            title={fromModel ? "Generated ideas" : "Project templates"}
            subtitle={
              fromModel
                ? "Proposed by your local model from the selected repositories."
                : "Filled from the selected repositories' data. Check them before building."
            }
            action={<span className="chip px-2.5 py-1 tabular-nums">{ideas.length} idea{ideas.length === 1 ? "" : "s"}</span>}
          />
          <div className="stagger grid grid-cols-1 gap-4 lg:grid-cols-2">
            {ideas.map((idea, ideaIndex) => (
              <article key={`${ideaIndex}-${idea.name}`} className="panel panel-hover flex flex-col gap-5 p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-gradient-to-br from-violet to-accent text-[17px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]">
                      {ideaIndex + 1}
                    </span>
                    <div className="min-w-0">
                      <h2 className="break-words font-display text-[23px] font-semibold leading-tight tracking-[-0.035em] text-ink">
                        {idea.name}
                      </h2>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
                        {idea.used_ollama ? "Ollama idea" : "Template"} ·{" "}
                        <span className="font-mono">{idea.source_repos.join(", ")}</span>
                      </p>
                    </div>
                  </div>
                  {idea.difficulty && (
                    <span className={`${difficultyTone(idea.difficulty)} shrink-0 px-2.5 py-1`}>
                      {idea.difficulty}
                    </span>
                  )}
                </div>

                <p className="text-[13.5px] leading-relaxed text-ink-secondary">{idea.description}</p>

                <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    ["Problem", idea.problem_solved],
                    ["Audience", idea.target_audience],
                    ["Differentiation", idea.differentiation],
                    ["Architecture", idea.architecture],
                    ["MVP", idea.mvp],
                  ].map(([label, value], index) => (
                    <div
                      key={label}
                      className={`rounded-2xl border border-rule/55 bg-canvas/25 p-3.5 ${
                        index === 4 ? "sm:col-span-2" : ""
                      }`}
                    >
                      <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                        {label}
                      </dt>
                      <dd className="mt-1.5 text-[12.5px] leading-relaxed text-ink-secondary">{value}</dd>
                    </div>
                  ))}
                </dl>

                {(idea.features.length > 0 || idea.roadmap.length > 0) && (
                  <div className="grid grid-cols-1 gap-5 border-t border-rule/60 pt-4 sm:grid-cols-2">
                    {idea.features.length > 0 && (
                      <div>
                        <h3 className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                          <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={1.8} /> Features
                        </h3>
                        <ul className="space-y-2">
                          {idea.features.map((feature) => (
                            <li key={feature} className="flex gap-2 text-[12.5px] leading-relaxed text-ink-secondary">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
                              <span>{feature}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {idea.roadmap.length > 0 && (
                      <div>
                        <h3 className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                          <Milestone className="h-3.5 w-3.5 text-violet" strokeWidth={1.8} /> Roadmap
                        </h3>
                        <ol className="space-y-2">
                          {idea.roadmap.map((step, idx) => (
                            <li key={step} className="flex gap-2.5 text-[12.5px] leading-relaxed text-ink-secondary">
                              <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-subtle text-[9px] font-semibold tabular-nums text-ink-secondary">
                                {idx + 1}
                              </span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>
                )}

                {idea.technologies.length > 0 && (
                  <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-rule/60 pt-4">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                      Stack
                    </span>
                    {idea.technologies.map((tech) => (
                      <span key={tech} className="chip px-2.5 py-0.5 text-[10.5px]">
                        {tech}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

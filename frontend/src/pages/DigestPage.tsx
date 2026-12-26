import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Clock3,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Loader2,
  Lock,
  Megaphone,
  Newspaper,
  PenLine,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { EmptyState, Skeleton, Toggle } from "../components/ui";
import type { CollectionView, DigestResponse, SavedDigestSummary } from "../types";
import { isSafeHttpUrl, triggerTextDownload } from "../utils/format";

type TabKey = "markdown" | "html" | "x" | "linkedin";

interface DigestPageProps {
  onOpenBilling: () => void;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">{children}</span>
  );
}

function PreviewTabsSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading preview">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-9 w-64 rounded-xl" />
        <Skeleton className="h-8 w-28 rounded-xl" />
      </div>
      <Skeleton className="h-[440px] w-full rounded-2xl" />
    </div>
  );
}

export function DigestPage({ onOpenBilling }: DigestPageProps) {
  const [collections, setCollections] = useState<CollectionView[]>([]);
  const [savedList, setSavedList] = useState<SavedDigestSummary[]>([]);
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("markdown");
  const [showRawHtml, setShowRawHtml] = useState(false);
  const [sponsorOpen, setSponsorOpen] = useState(false);

  const [title, setTitle] = useState("REPORADAR Weekly Digest");
  const [editionLabel, setEditionLabel] = useState("Édition #1");
  const [outputLang, setOutputLang] = useState<"fr" | "en">("fr");
  const [sourceMode, setSourceMode] = useState<"auto" | "collection">("auto");
  const [collectionId, setCollectionId] = useState<string>("");
  const [period, setPeriod] = useState<"day" | "week" | "month">("week");
  const [sortBy, setSortBy] = useState<"viral" | "stars" | "forks" | "updated">("viral");
  const [languageFilter, setLanguageFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [topN, setTopN] = useState(5);
  const [introNote, setIntroNote] = useState("");
  const [sponsorLabel, setSponsorLabel] = useState("");
  const [sponsorUrl, setSponsorUrl] = useState("");
  const [ctaText, setCtaText] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [includeTrends, setIncludeTrends] = useState(true);
  const [useOllama, setUseOllama] = useState(false);
  const [saveDraft, setSaveDraft] = useState(true);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const refreshLists = async () => {
    try {
      const [cols, drafts] = await Promise.all([api.getCollections(), api.listDigests()]);
      setCollections(cols);
      setSavedList(drafts);
      if (cols.length > 0 && !collectionId) {
        setCollectionId(String(cols[0].id));
      }
    } catch {
      // Keep UI usable even if initial lists fail
    }
  };

  useEffect(() => {
    void refreshLists();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sponsorUrl.trim() && !isSafeHttpUrl(sponsorUrl.trim())) {
      setError("Sponsor URL must use http:// or https://.");
      return;
    }
    if (ctaUrl.trim() && !isSafeHttpUrl(ctaUrl.trim())) {
      setError("CTA URL must use http:// or https://.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateDigest({
        title: title.trim() || "REPORADAR Weekly Digest",
        edition_label: editionLabel.trim(),
        output_language: outputLang,
        period: sourceMode === "auto" ? period : null,
        sort_by: sortBy,
        language: sourceMode === "auto" ? languageFilter.trim() || undefined : undefined,
        category: sourceMode === "auto" ? categoryFilter.trim() || undefined : undefined,
        top_n: topN,
        collection_id: sourceMode === "collection" && collectionId ? Number(collectionId) : null,
        intro_note: introNote.trim(),
        sponsor_label: sponsorLabel.trim(),
        sponsor_url: sponsorUrl.trim(),
        cta_text: ctaText.trim(),
        cta_url: ctaUrl.trim(),
        include_trends: includeTrends,
        use_ollama: useOllama,
        save: saveDraft,
      });
      setDigest(res);
      setActiveTab("markdown");
      if (saveDraft) {
        await refreshLists();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate digest.");
    } finally {
      setLoading(false);
    }
  };

  const handleOpenSaved = async (id: number) => {
    setError(null);
    try {
      const res = await api.getDigest(id);
      setDigest(res);
      setActiveTab("markdown");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load digest.");
    }
  };

  const handleDeleteSaved = async (id: number) => {
    if (!window.confirm("Delete this saved digest?")) return;
    try {
      await api.deleteDigest(id);
      setSavedList((prev) => prev.filter((d) => d.id !== id));
      if (digest?.id === id) setDigest(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete digest.");
    }
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setError("Clipboard unavailable in this browser context.");
    }
  };

  const isLocked = (tab: TabKey) => Boolean(digest && digest.locked_formats.includes(tab));

  const downloadCurrent = () => {
    if (!digest) return;
    const base =
      digest.title.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "digest";
    if (activeTab === "markdown") {
      triggerTextDownload(`${base}.md`, digest.markdown, "text/markdown;charset=utf-8");
    } else if (activeTab === "html" && !isLocked("html")) {
      triggerTextDownload(`${base}.html`, digest.html, "text/html;charset=utf-8");
    } else if (activeTab === "x") {
      triggerTextDownload(
        `${base}-x-thread.txt`,
        digest.x_thread.join("\n\n---\n\n"),
        "text/plain;charset=utf-8"
      );
    } else if (activeTab === "linkedin" && !isLocked("linkedin")) {
      triggerTextDownload(
        `${base}-linkedin.txt`,
        digest.linkedin_post,
        "text/plain;charset=utf-8"
      );
    }
  };

  const tabs: [TabKey, string][] = [
    ["markdown", "Markdown"],
    ["html", "HTML Email"],
    ["x", `X Thread (${digest?.x_thread.length ?? 0})`],
    ["linkedin", "LinkedIn"],
  ];

  const activeLocked = isLocked(activeTab);

  return (
    <div className="space-y-6">
      <PageHeader
        index="07"
        section="Research"
        title="Newsletter & Digest"
        description="Draft structured editions for Substack, Beehiiv, X threads, and LinkedIn — with optional sponsor blocks and calls to action."
      />

      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Compose panel */}
        <form
          onSubmit={handleGenerate}
          className="panel flex flex-col gap-5 p-5 sm:p-6 lg:col-span-5"
        >
          <div className="flex items-start gap-3.5">
            <span className="icon-tile h-11 w-11">
              <PenLine className="h-[19px] w-[19px]" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <p className="eyebrow text-[10px] text-accent">Compose</p>
              <h2 className="mt-1 font-display text-[21px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                Shape this week&apos;s issue
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 border-t border-rule/60 pt-5 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <FieldLabel>Title</FieldLabel>
              <input
                className="input-field w-full"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                required
              />
            </label>
            <label className="block">
              <FieldLabel>Edition</FieldLabel>
              <input
                className="input-field w-full"
                value={editionLabel}
                onChange={(e) => setEditionLabel(e.target.value)}
                placeholder="Issue #12"
                maxLength={60}
              />
            </label>
            <label className="block">
              <FieldLabel>Language</FieldLabel>
              <select
                className="input-field w-full"
                value={outputLang}
                onChange={(e) => setOutputLang(e.target.value as "fr" | "en")}
              >
                <option value="fr">Français</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <div className="space-y-4 rounded-2xl border border-rule/60 bg-canvas/25 p-4">
            <div className="segmented flex w-full" role="group" aria-label="Content source">
              {(["auto", "collection"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSourceMode(m)}
                  aria-pressed={sourceMode === m}
                  className={`segmented-item flex-1 ${sourceMode === m ? "is-active" : ""}`}
                >
                  {m === "auto" ? "Auto top repos" : "From a collection"}
                </button>
              ))}
            </div>

            {sourceMode === "auto" ? (
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <FieldLabel>Period</FieldLabel>
                  <select
                    className="input-field w-full"
                    value={period}
                    onChange={(e) => setPeriod(e.target.value as "day" | "week" | "month")}
                  >
                    <option value="day">Last 24h</option>
                    <option value="week">Last 7 days</option>
                    <option value="month">Last 30 days</option>
                  </select>
                </label>
                <label className="block">
                  <FieldLabel>Sort by</FieldLabel>
                  <select
                    className="input-field w-full"
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as "viral" | "stars" | "forks" | "updated")
                    }
                  >
                    <option value="viral">Viral Score</option>
                    <option value="stars">Stars</option>
                    <option value="forks">Forks</option>
                    <option value="updated">Updated</option>
                  </select>
                </label>
                <label className="block">
                  <FieldLabel>Language filter</FieldLabel>
                  <input
                    className="input-field w-full"
                    value={languageFilter}
                    onChange={(e) => setLanguageFilter(e.target.value)}
                    placeholder="Python, Rust…"
                  />
                </label>
                <label className="block">
                  <FieldLabel>Top N repos</FieldLabel>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    className="input-field w-full font-mono tabular-nums"
                    value={topN}
                    onChange={(e) =>
                      setTopN(Math.max(1, Math.min(20, Number(e.target.value) || 5)))
                    }
                  />
                </label>
                <label className="col-span-2 block">
                  <FieldLabel>Category filter</FieldLabel>
                  <input
                    className="input-field w-full"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    placeholder="AI Agents, Rust Ecosystem…"
                  />
                </label>
              </div>
            ) : (
              <label className="block">
                <FieldLabel>Collection</FieldLabel>
                <select
                  className="input-field w-full"
                  value={collectionId}
                  onChange={(e) => setCollectionId(e.target.value)}
                >
                  {collections.length === 0 && <option value="">No collections yet</option>}
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.items.length} repos)
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <label className="block">
            <FieldLabel>Custom intro (optional)</FieldLabel>
            <textarea
              rows={2}
              className="input-field w-full"
              value={introNote}
              onChange={(e) => setIntroNote(e.target.value)}
              placeholder="Leave blank for an automatic summary…"
            />
          </label>

          {/* Collapsible sponsor & CTA */}
          <div className="overflow-hidden rounded-2xl border border-rule/60 bg-canvas/25">
            <button
              type="button"
              onClick={() => setSponsorOpen((open) => !open)}
              aria-expanded={sponsorOpen}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-subtle/40"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-warn/25 bg-warn/[0.12] text-warn">
                  <Megaphone className="h-3.5 w-3.5" strokeWidth={1.8} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold text-ink">
                    Sponsor &amp; CTA
                  </span>
                  <span className="block text-[11px] text-ink-muted">
                    Optional monetization block
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-2">
                {(sponsorLabel.trim() || ctaText.trim()) && (
                  <span className="chip chip-accent px-2 py-0.5 text-[10px]">Set</span>
                )}
                <ChevronDown
                  className={`h-4 w-4 text-ink-muted transition-transform duration-200 ${
                    sponsorOpen ? "rotate-180" : ""
                  }`}
                  strokeWidth={1.9}
                />
              </span>
            </button>

            {sponsorOpen && (
              <div className="animate-rise grid grid-cols-1 gap-3 border-t border-rule/60 p-4 sm:grid-cols-2">
                <label className="block">
                  <FieldLabel>Sponsor name</FieldLabel>
                  <input
                    className="input-field w-full"
                    value={sponsorLabel}
                    onChange={(e) => setSponsorLabel(e.target.value)}
                    placeholder="Acme DevTools"
                  />
                </label>
                <label className="block">
                  <FieldLabel>Sponsor URL</FieldLabel>
                  <input
                    className="input-field w-full font-mono text-[12px]"
                    value={sponsorUrl}
                    onChange={(e) => setSponsorUrl(e.target.value)}
                    placeholder="https://…"
                  />
                </label>
                <label className="block">
                  <FieldLabel>CTA label</FieldLabel>
                  <input
                    className="input-field w-full"
                    value={ctaText}
                    onChange={(e) => setCtaText(e.target.value)}
                    placeholder="Subscribe to Pro"
                  />
                </label>
                <label className="block">
                  <FieldLabel>CTA URL</FieldLabel>
                  <input
                    className="input-field w-full font-mono text-[12px]"
                    value={ctaUrl}
                    onChange={(e) => setCtaUrl(e.target.value)}
                    placeholder="https://…"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-rule/60 bg-canvas/25 p-4">
            <div className="flex items-center justify-between gap-3">
              <Toggle
                checked={includeTrends}
                onChange={setIncludeTrends}
                label="Include trends"
                description="Add emerging clusters to the issue"
              />
            </div>
            <div className="border-t border-rule/50 pt-3">
              <Toggle
                checked={useOllama}
                onChange={setUseOllama}
                label="Ollama intro"
                description="Draft the introduction with a local model"
              />
            </div>
            <div className="border-t border-rule/50 pt-3">
              <Toggle
                checked={saveDraft}
                onChange={setSaveDraft}
                label="Save draft"
                description="Keep this issue in your local workspace"
              />
            </div>
          </div>

          <button type="submit" disabled={loading} className="btn-primary min-h-[46px] w-full">
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.9} />
            ) : (
              <Sparkles className="h-4 w-4" strokeWidth={1.8} />
            )}
            {loading ? "Generating…" : "Generate Digest"}
          </button>

          {savedList.length > 0 && (
            <div className="space-y-3 border-t border-rule/60 pt-5">
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow text-[10px]">Saved drafts</span>
                <span className="chip px-2 py-0.5 text-[10px] tabular-nums">
                  {savedList.length}
                </span>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {savedList.map((d) => (
                  <div
                    key={d.id}
                    className={`group flex items-center gap-2 rounded-2xl border p-2.5 transition-colors ${
                      digest?.id === d.id
                        ? "border-accent/35 bg-accent/[0.08]"
                        : "border-rule/60 bg-canvas/25 hover:border-accent/30 hover:bg-subtle/35"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleOpenSaved(d.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <FileText
                          className="h-3.5 w-3.5 shrink-0 text-accent"
                          strokeWidth={1.8}
                        />
                        <span className="truncate text-[12.5px] font-medium text-ink transition-colors group-hover:text-accent">
                          {d.title}
                        </span>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 pl-5 text-[10.5px] text-ink-muted">
                        <span>{d.edition_label || "Draft"}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{d.repo_count} repos</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium uppercase">{d.output_language}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSaved(d.id)}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted transition-colors hover:bg-danger/10 hover:text-danger"
                      title="Delete draft"
                      aria-label={`Delete draft ${d.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* Preview panel */}
        <div className="panel flex min-h-[480px] flex-col gap-5 p-5 sm:p-6 lg:col-span-7">
          {!digest ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-5 py-14 text-center">
              <span className="grid h-16 w-16 place-items-center rounded-[22px] border border-accent/25 bg-gradient-to-br from-accent/25 to-violet/10 text-accent">
                <Newspaper className="h-7 w-7" strokeWidth={1.6} />
              </span>
              <div className="space-y-2">
                <p className="eyebrow text-[10px] text-accent">Preview</p>
                <h2 className="mx-auto max-w-sm font-display text-[26px] font-semibold leading-tight tracking-[-0.035em] text-ink">
                  Ready to assemble your next issue
                </h2>
                <p className="mx-auto max-w-sm text-[13px] leading-relaxed text-ink-secondary">
                  Configure the source, sponsor slot, and CTA on the left to produce Markdown,
                  email HTML, an X thread, and a LinkedIn post.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                {["Markdown", "HTML Email", "X Thread", "LinkedIn"].map((label) => (
                  <span key={label} className="chip px-2.5 py-1 text-[10.5px]">
                    {label}
                  </span>
                ))}
              </div>
              {loading && <PreviewTabsSkeleton />}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-4 border-b border-rule/60 pb-4 xl:flex-row xl:items-end xl:justify-between">
                <div className="min-w-0">
                  <p className="eyebrow text-[10px] text-accent">Preview</p>
                  <h2 className="mt-1 break-words font-display text-[23px] font-semibold leading-tight tracking-[-0.035em] text-ink">
                    {digest.title}
                  </h2>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-ink-muted">
                    {digest.edition_label && (
                      <>
                        <span>{digest.edition_label}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock3 className="h-3 w-3" strokeWidth={1.8} />
                      {new Date(digest.generated_at).toLocaleDateString()}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{digest.repos.length} repos</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold uppercase">{digest.output_language}</span>
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {activeTab === "html" && !isLocked("html") && (
                    <button
                      type="button"
                      onClick={() => setShowRawHtml((v) => !v)}
                      className="btn-secondary min-h-0 px-3 py-1.5 text-[11.5px]"
                    >
                      {showRawHtml ? (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.8} />
                      ) : (
                        <Code2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                      )}
                      {showRawHtml ? "Preview" : "Code"}
                    </button>
                  )}
                  {!activeLocked && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            activeTab === "markdown"
                              ? digest.markdown
                              : activeTab === "html"
                              ? digest.html
                              : activeTab === "x"
                              ? digest.x_thread.join("\n\n")
                              : digest.linkedin_post,
                            activeTab
                          )
                        }
                        className="btn-secondary min-h-0 px-3 py-1.5 text-[11.5px]"
                      >
                        {copiedKey === activeTab ? (
                          <Check className="h-3.5 w-3.5 text-success" strokeWidth={1.9} />
                        ) : (
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                        {copiedKey === activeTab ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        onClick={downloadCurrent}
                        className="btn-primary min-h-0 px-3.5 py-1.5 text-[11.5px]"
                      >
                        <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
                        Export
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div
                className="segmented w-full overflow-x-auto sm:w-fit"
                role="tablist"
                aria-label="Digest formats"
              >
                {tabs.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    id={`digest-tab-${key}`}
                    aria-selected={activeTab === key}
                    aria-controls="digest-panel"
                    onClick={() => setActiveTab(key)}
                    className={`segmented-item ${activeTab === key ? "is-active" : ""}`}
                  >
                    {isLocked(key) && (
                      <Lock className="h-3 w-3 text-warn" strokeWidth={1.9} />
                    )}
                    {label}
                  </button>
                ))}
              </div>

              {digest.used_ollama && (
                <div className="notice-ok" role="status">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.8} />
                  <span>Intro enriched locally with Ollama.</span>
                </div>
              )}

              <div
                id="digest-panel"
                role="tabpanel"
                aria-labelledby={`digest-tab-${activeTab}`}
                className="flex-1"
              >
                {activeLocked ? (
                  <EmptyState
                    icon={Lock}
                    tone="accent"
                    className="border-rule/60 bg-transparent shadow-none"
                    title="Pro feature locked"
                    description={
                      <>
                        Your current plan limits this export format because{" "}
                        <code className="font-mono text-[12px] text-ink">ENFORCE_PLANS=true</code>{" "}
                        is active. Upgrade to Pro or Team to unlock HTML newsletters and LinkedIn
                        posts.
                      </>
                    }
                    action={
                      <button type="button" onClick={onOpenBilling} className="btn-primary">
                        View Plans &amp; Billing
                      </button>
                    }
                  />
                ) : activeTab === "markdown" ? (
                  <div className="overflow-hidden rounded-2xl border border-rule/60 bg-canvas/45">
                    <div className="flex items-center justify-between gap-2 border-b border-rule/60 px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                        <FileText className="h-3.5 w-3.5" strokeWidth={1.8} /> Markdown source
                      </span>
                      <span className="text-[10.5px] tabular-nums text-ink-muted">
                        {digest.markdown.length.toLocaleString()} chars
                      </span>
                    </div>
                    <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[12px] leading-relaxed text-ink">
                      {digest.markdown}
                    </pre>
                  </div>
                ) : activeTab === "html" ? (
                  showRawHtml ? (
                    <div className="overflow-hidden rounded-2xl border border-rule/60 bg-canvas/45">
                      <div className="flex items-center gap-1.5 border-b border-rule/60 px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                        <Code2 className="h-3.5 w-3.5" strokeWidth={1.8} /> HTML source
                      </div>
                      <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[12px] leading-relaxed text-ink">
                        {digest.html}
                      </pre>
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-2xl border border-rule/60 bg-canvas/45 p-2">
                      <iframe
                        title="Newsletter HTML Preview"
                        sandbox=""
                        srcDoc={digest.html}
                        className="h-[560px] w-full rounded-xl border-0 bg-[#f5f5f7]"
                      />
                    </div>
                  )
                ) : activeTab === "x" ? (
                  <div className="max-h-[600px] space-y-2.5 overflow-y-auto pr-1">
                    {digest.x_thread.map((tweet, idx) => (
                      <article
                        key={idx}
                        className="rounded-2xl border border-rule/60 bg-canvas/35 p-4"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                            Post {String(idx + 1).padStart(2, "0")}
                          </span>
                          <div className="flex items-center gap-3">
                            <span
                              className={`text-[11px] font-medium tabular-nums ${
                                tweet.length > 280 ? "text-danger" : "text-success"
                              }`}
                            >
                              {tweet.length}/280
                            </span>
                            <button
                              type="button"
                              onClick={() => void copyText(tweet, `tweet-${idx}`)}
                              className="btn-ghost min-h-0 px-2 py-1 text-[11px]"
                            >
                              {copiedKey === `tweet-${idx}` ? (
                                <Check className="h-3 w-3 text-success" strokeWidth={2} />
                              ) : (
                                <Copy className="h-3 w-3" strokeWidth={1.8} />
                              )}
                              {copiedKey === `tweet-${idx}` ? "Copied" : "Copy"}
                            </button>
                          </div>
                        </div>
                        <p className="mt-2.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink">
                          {tweet}
                        </p>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl border border-rule/60 bg-canvas/45">
                    <div className="flex items-center gap-1.5 border-b border-rule/60 px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                      <PenLine className="h-3.5 w-3.5" strokeWidth={1.8} /> LinkedIn post
                    </div>
                    <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap break-words p-5 font-sans text-[13.5px] leading-relaxed text-ink">
                      {digest.linkedin_post}
                    </pre>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

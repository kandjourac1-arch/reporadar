import { useEffect, useState } from "react";
import { Check, Code2, Copy, Download, Eye, Lock, Trash2 } from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import type { CollectionView, DigestResponse, SavedDigestSummary } from "../types";
import { isSafeHttpUrl, triggerTextDownload } from "../utils/format";

type TabKey = "markdown" | "html" | "x" | "linkedin";

interface DigestPageProps {
  onOpenBilling: () => void;
}

export function DigestPage({ onOpenBilling }: DigestPageProps) {
  const [collections, setCollections] = useState<CollectionView[]>([]);
  const [savedList, setSavedList] = useState<SavedDigestSummary[]>([]);
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("markdown");
  const [showRawHtml, setShowRawHtml] = useState(false);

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
    const base = digest.title.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "digest";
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
      triggerTextDownload(`${base}-linkedin.txt`, digest.linkedin_post, "text/plain;charset=utf-8");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        index="07"
        section="Research"
        title="Newsletter & Digest"
        description="Draft structured editions for Substack, Beehiiv, X threads, and LinkedIn with optional sponsor blocks."
      />

      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleGenerate} className="lg:col-span-5 panel p-5 space-y-4 h-fit">
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 block space-y-1">
              <span className="eyebrow text-[10px]">Title</span>
              <input
                className="input-field w-full"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                required
              />
            </label>
            <label className="block space-y-1">
              <span className="eyebrow text-[10px]">Edition</span>
              <input
                className="input-field w-full"
                value={editionLabel}
                onChange={(e) => setEditionLabel(e.target.value)}
                placeholder="Issue #12"
                maxLength={60}
              />
            </label>
            <label className="block space-y-1">
              <span className="eyebrow text-[10px]">Language</span>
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

          <div className="flex border-b border-rule">
            {(["auto", "collection"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSourceMode(m)}
                className={`flex-1 pb-2 text-xs font-mono border-b-2 transition-colors ${
                  sourceMode === m
                    ? "border-accent text-ink font-medium"
                    : "border-transparent text-ink-muted hover:text-ink"
                }`}
              >
                {m === "auto" ? "Auto Top Repos" : "From Collection"}
              </button>
            ))}
          </div>

          {sourceMode === "auto" ? (
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">Period</span>
                <select
                  className="input-field w-full text-xs"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as "day" | "week" | "month")}
                >
                  <option value="day">Last 24h</option>
                  <option value="week">Last 7 days</option>
                  <option value="month">Last 30 days</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">Sort by</span>
                <select
                  className="input-field w-full text-xs"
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
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">Language filter</span>
                <input
                  className="input-field w-full text-xs"
                  value={languageFilter}
                  onChange={(e) => setLanguageFilter(e.target.value)}
                  placeholder="Python, Rust…"
                />
              </label>
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">Top N repos</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="input-field w-full text-xs font-mono tabular-nums"
                  value={topN}
                  onChange={(e) => setTopN(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                />
              </label>
              <label className="col-span-2 block space-y-1">
                <span className="eyebrow text-[10px]">Category filter</span>
                <input
                  className="input-field w-full text-xs"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  placeholder="AI Agents, Rust Ecosystem…"
                />
              </label>
            </div>
          ) : (
            <label className="block space-y-1">
              <span className="eyebrow text-[10px]">Collection</span>
              <select
                className="input-field w-full text-xs"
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

          <label className="block space-y-1">
            <span className="eyebrow text-[10px]">Custom intro (optional)</span>
            <textarea
              rows={2}
              className="input-field w-full text-xs"
              value={introNote}
              onChange={(e) => setIntroNote(e.target.value)}
              placeholder="Leave blank for automatic summary…"
            />
          </label>

          <div className="pt-3 border-t border-rule space-y-3">
            <div className="eyebrow text-accent">Monetization · Sponsor & CTA</div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">Sponsor name</span>
                <input
                  className="input-field w-full text-xs"
                  value={sponsorLabel}
                  onChange={(e) => setSponsorLabel(e.target.value)}
                  placeholder="Acme DevTools"
                />
              </label>
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">Sponsor URL</span>
                <input
                  className="input-field w-full text-xs font-mono"
                  value={sponsorUrl}
                  onChange={(e) => setSponsorUrl(e.target.value)}
                  placeholder="https://…"
                />
              </label>
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">CTA label</span>
                <input
                  className="input-field w-full text-xs"
                  value={ctaText}
                  onChange={(e) => setCtaText(e.target.value)}
                  placeholder="Subscribe to Pro"
                />
              </label>
              <label className="block space-y-1">
                <span className="eyebrow text-[10px]">CTA URL</span>
                <input
                  className="input-field w-full text-xs font-mono"
                  value={ctaUrl}
                  onChange={(e) => setCtaUrl(e.target.value)}
                  placeholder="https://…"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-ink-secondary pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeTrends}
                onChange={(e) => setIncludeTrends(e.target.checked)}
              />
              Include trends
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useOllama}
                onChange={(e) => setUseOllama(e.target.checked)}
              />
              Ollama intro
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={saveDraft}
                onChange={(e) => setSaveDraft(e.target.checked)}
              />
              Save draft
            </label>
          </div>

          <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
            {loading ? "Generating…" : "Generate Digest"}
          </button>

          {savedList.length > 0 && (
            <div className="pt-4 border-t border-rule space-y-2">
              <div className="eyebrow">Saved Drafts ({savedList.length})</div>
              <div className="divide-y divide-rule max-h-56 overflow-y-auto pr-1">
                {savedList.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => void handleOpenSaved(d.id)}
                      className="text-left flex-1 min-w-0 hover:text-accent transition-colors"
                    >
                      <div className="font-medium text-ink truncate">{d.title}</div>
                      <div className="font-mono text-[10px] text-ink-muted tabular-nums">
                        {d.edition_label || "Draft"} · {d.repo_count} repos ·{" "}
                        {d.output_language.toUpperCase()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSaved(d.id)}
                      className="text-ink-muted hover:text-danger p-1 transition-colors"
                      title="Delete draft"
                      aria-label={`Delete draft ${d.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        <div className="lg:col-span-7 panel p-5 space-y-4 min-h-[420px]">
          {!digest ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-24 space-y-2">
              <div className="eyebrow">No active draft</div>
              <p className="font-display text-2xl font-normal text-ink">
                Ready to assemble your next issue
              </p>
              <p className="text-xs text-ink-secondary max-w-sm leading-relaxed">
                Configure source, sponsor slot, and CTA on the left to produce Markdown, email
                HTML, an X thread, and a LinkedIn post.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule">
                <div className="flex flex-wrap gap-4">
                  {(
                    [
                      ["markdown", "Markdown"],
                      ["html", "HTML Email"],
                      ["x", `X Thread (${digest.x_thread.length})`],
                      ["linkedin", "LinkedIn"],
                    ] as [TabKey, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActiveTab(key)}
                      className={`flex items-center gap-1.5 pb-2.5 text-xs font-mono border-b-2 transition-colors ${
                        activeTab === key
                          ? "border-accent text-ink font-medium"
                          : "border-transparent text-ink-muted hover:text-ink"
                      }`}
                    >
                      {isLocked(key) && (
                        <Lock className="w-3 h-3 text-warn" strokeWidth={1.5} />
                      )}
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 pb-2">
                  {activeTab === "html" && !isLocked("html") && (
                    <button
                      type="button"
                      onClick={() => setShowRawHtml((v) => !v)}
                      className="btn-secondary py-1 px-2.5 text-[11px]"
                    >
                      {showRawHtml ? (
                        <Eye className="w-3 h-3" strokeWidth={1.5} />
                      ) : (
                        <Code2 className="w-3 h-3" strokeWidth={1.5} />
                      )}
                      {showRawHtml ? "Preview" : "Code"}
                    </button>
                  )}
                  {!isLocked(activeTab) && (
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
                        className="btn-secondary py-1 px-2.5 text-[11px]"
                      >
                        {copiedKey === activeTab ? (
                          <Check className="w-3 h-3 text-accent" strokeWidth={1.5} />
                        ) : (
                          <Copy className="w-3 h-3" strokeWidth={1.5} />
                        )}
                        {copiedKey === activeTab ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        onClick={downloadCurrent}
                        className="btn-primary py-1 px-2.5 text-[11px]"
                      >
                        <Download className="w-3 h-3" strokeWidth={1.5} />
                        Export
                      </button>
                    </>
                  )}
                </div>
              </div>

              {digest.used_ollama && (
                <div className="notice-ok">Intro enriched locally with Ollama.</div>
              )}

              {isLocked(activeTab) ? (
                <div className="py-20 text-center space-y-3">
                  <Lock className="w-5 h-5 text-warn mx-auto" strokeWidth={1.5} />
                  <div className="font-display text-xl text-ink">Pro feature locked</div>
                  <p className="text-xs text-ink-secondary max-w-sm mx-auto leading-relaxed">
                    Your current plan limits this export format because{" "}
                    <code className="font-mono text-ink">ENFORCE_PLANS=true</code>. Upgrade to Pro
                    or Team to unlock HTML newsletters and LinkedIn posts.
                  </p>
                  <button type="button" onClick={onOpenBilling} className="btn-primary">
                    View Plans & Billing
                  </button>
                </div>
              ) : activeTab === "markdown" ? (
                <pre className="bg-canvas border border-rule rounded-[2px] p-4 text-xs text-ink whitespace-pre-wrap overflow-x-auto max-h-[600px] overflow-y-auto font-mono leading-relaxed">
                  {digest.markdown}
                </pre>
              ) : activeTab === "html" ? (
                showRawHtml ? (
                  <pre className="bg-canvas border border-rule rounded-[2px] p-4 text-xs text-ink whitespace-pre-wrap overflow-x-auto max-h-[600px] overflow-y-auto font-mono">
                    {digest.html}
                  </pre>
                ) : (
                  <iframe
                    title="Newsletter HTML Preview"
                    sandbox=""
                    srcDoc={digest.html}
                    className="w-full h-[560px] rounded-[2px] border border-rule bg-[#080B12]"
                  />
                )
              ) : activeTab === "x" ? (
                <div className="divide-y divide-rule border border-rule bg-canvas rounded-[2px] max-h-[600px] overflow-y-auto">
                  {digest.x_thread.map((tweet, idx) => (
                    <div key={idx} className="p-4 space-y-2">
                      <div className="flex items-center justify-between font-mono text-[10px] text-ink-muted">
                        <span className="uppercase tracking-[0.1em]">
                          Post {String(idx + 1).padStart(2, "0")}
                        </span>
                        <div className="flex items-center gap-3">
                          <span
                            className={`tabular-nums ${
                              tweet.length > 280 ? "text-danger" : "text-accent"
                            }`}
                          >
                            {tweet.length}/280
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyText(tweet, `tweet-${idx}`)}
                            className="text-ink-muted hover:text-ink flex items-center gap-1 transition-colors"
                          >
                            {copiedKey === `tweet-${idx}` ? (
                              <Check className="w-3 h-3 text-accent" strokeWidth={1.5} />
                            ) : (
                              <Copy className="w-3 h-3" strokeWidth={1.5} />
                            )}
                            Copy
                          </button>
                        </div>
                      </div>
                      <p className="text-[13px] text-ink leading-relaxed whitespace-pre-wrap">
                        {tweet}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="bg-canvas border border-rule rounded-[2px] p-5 text-[13px] text-ink whitespace-pre-wrap max-h-[600px] overflow-y-auto leading-relaxed font-sans">
                  {digest.linkedin_post}
                </pre>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

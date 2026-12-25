import { useEffect, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Lock,
  Newspaper,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import type {
  CollectionView,
  DigestResponse,
  SavedDigestSummary,
} from "../types";
import { triggerTextDownload } from "../utils/format";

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
    refreshLists();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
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

  const isLocked = (tab: TabKey) =>
    Boolean(digest && digest.locked_formats.includes(tab));

  const downloadCurrent = () => {
    if (!digest) return;
    const base = digest.title.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "digest";
    if (activeTab === "markdown") {
      triggerTextDownload(`${base}.md`, digest.markdown, "text/markdown;charset=utf-8");
    } else if (activeTab === "html" && !isLocked("html")) {
      triggerTextDownload(`${base}.html`, digest.html, "text/html;charset=utf-8");
    } else if (activeTab === "x") {
      triggerTextDownload(`${base}-x-thread.txt`, digest.x_thread.join("\n\n---\n\n"), "text/plain;charset=utf-8");
    } else if (activeTab === "linkedin" && !isLocked("linkedin")) {
      triggerTextDownload(`${base}-linkedin.txt`, digest.linkedin_post, "text/plain;charset=utf-8");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2.5">
            <Newspaper className="w-6 h-6 text-indigo-400" />
            Newsletter & Digest Generator
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Generate monetizable digests for Substack, Beehiiv, X threads, and LinkedIn with optional sponsor blocks.
          </p>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleGenerate} className="lg:col-span-5 glass-card p-5 space-y-4 h-fit">
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 block">
              <span className="text-xs text-slate-400">Title</span>
              <input
                className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                required
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Edition</span>
              <input
                className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                value={editionLabel}
                onChange={(e) => setEditionLabel(e.target.value)}
                placeholder="Issue #12"
                maxLength={60}
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Language</span>
              <select
                className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                value={outputLang}
                onChange={(e) => setOutputLang(e.target.value as "fr" | "en")}
              >
                <option value="fr">Français</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <div className="flex gap-2">
            {(["auto", "collection"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSourceMode(m)}
                className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  sourceMode === m
                    ? "bg-indigo-600/25 border-indigo-500/40 text-indigo-200"
                    : "bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                {m === "auto" ? "Auto Top Repos" : "From Collection"}
              </button>
            ))}
          </div>

          {sourceMode === "auto" ? (
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-400">Period</span>
                <select
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as "day" | "week" | "month")}
                >
                  <option value="day">Last 24h</option>
                  <option value="week">Last 7 days</option>
                  <option value="month">Last 30 days</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Sort by</span>
                <select
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as "viral" | "stars" | "forks" | "updated")}
                >
                  <option value="viral">Viral Score</option>
                  <option value="stars">Stars</option>
                  <option value="forks">Forks</option>
                  <option value="updated">Updated</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Language filter</span>
                <input
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={languageFilter}
                  onChange={(e) => setLanguageFilter(e.target.value)}
                  placeholder="Python, Rust..."
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Top N repos</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={topN}
                  onChange={(e) => setTopN(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                />
              </label>
              <label className="col-span-2 block">
                <span className="text-xs text-slate-400">Category filter</span>
                <input
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  placeholder="AI Agents, Rust Ecosystem..."
                />
              </label>
            </div>
          ) : (
            <label className="block">
              <span className="text-xs text-slate-400">Collection</span>
              <select
                className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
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

          <label className="block">
            <span className="text-xs text-slate-400">Custom intro (optional)</span>
            <textarea
              rows={2}
              className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
              value={introNote}
              onChange={(e) => setIntroNote(e.target.value)}
              placeholder="Leave blank for automatic summary..."
            />
          </label>

          <div className="pt-2 border-t border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-indigo-300 uppercase tracking-wider">
              Monetization (Sponsor & CTA)
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-400">Sponsor name</span>
                <input
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={sponsorLabel}
                  onChange={(e) => setSponsorLabel(e.target.value)}
                  placeholder="Acme DevTools"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Sponsor URL</span>
                <input
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={sponsorUrl}
                  onChange={(e) => setSponsorUrl(e.target.value)}
                  placeholder="https://..."
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">CTA label</span>
                <input
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={ctaText}
                  onChange={(e) => setCtaText(e.target.value)}
                  placeholder="Subscribe to Pro"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">CTA URL</span>
                <input
                  className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  value={ctaUrl}
                  onChange={(e) => setCtaUrl(e.target.value)}
                  placeholder="https://..."
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-300">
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

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium py-2.5 rounded-lg text-sm transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            {loading ? "Generating..." : "Generate Digest"}
          </button>

          {savedList.length > 0 && (
            <div className="pt-4 border-t border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Saved Drafts ({savedList.length})
              </div>
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {savedList.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 bg-slate-900/60 border border-slate-800 rounded-lg px-3 py-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenSaved(d.id)}
                      className="text-left flex-1 min-w-0 hover:text-indigo-300"
                    >
                      <div className="font-medium truncate">{d.title}</div>
                      <div className="text-slate-500 text-[11px]">
                        {d.edition_label || "Draft"} • {d.repo_count} repos • {d.output_language.toUpperCase()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSaved(d.id)}
                      className="text-slate-500 hover:text-rose-400 p-1"
                      title="Delete draft"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        <div className="lg:col-span-7 glass-card p-5 space-y-4 min-h-[420px]">
          {!digest ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-16 text-slate-400">
              <Newspaper className="w-10 h-10 text-slate-600 mb-3" />
              <div className="font-medium text-slate-300">Ready to build your next issue</div>
              <p className="text-xs mt-1 max-w-sm">
                Configure your source, sponsor slot, and CTA on the left to generate Markdown,
                email-ready HTML, an X thread, and a LinkedIn post in one click.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex flex-wrap gap-1.5">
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
                      onClick={() => setActiveTab(key)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        activeTab === key
                          ? "bg-indigo-600/25 text-indigo-200 border border-indigo-500/40"
                          : "text-slate-400 hover:text-slate-200 bg-slate-900/50"
                      }`}
                    >
                      {isLocked(key) && <Lock className="w-3 h-3 text-amber-400" />}
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {activeTab === "html" && !isLocked("html") && (
                    <button
                      type="button"
                      onClick={() => setShowRawHtml((v) => !v)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      {showRawHtml ? <Eye className="w-3.5 h-3.5" /> : <Code2 className="w-3.5 h-3.5" />}
                      {showRawHtml ? "Preview" : "Code"}
                    </button>
                  )}
                  {!isLocked(activeTab) && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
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
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200"
                      >
                        {copiedKey === activeTab ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === activeTab ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        onClick={downloadCurrent}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-200"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export
                      </button>
                    </>
                  )}
                </div>
              </div>

              {digest.used_ollama && (
                <div className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-1.5">
                  Intro enriched locally with Ollama.
                </div>
              )}

              {isLocked(activeTab) ? (
                <div className="py-16 text-center space-y-3">
                  <Lock className="w-8 h-8 text-amber-400 mx-auto" />
                  <div className="font-semibold text-slate-200">Pro Feature Locked</div>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto">
                    Your current plan limits this export format because <code className="text-slate-200">ENFORCE_PLANS=true</code>.
                    Upgrade to Pro or Team to unlock HTML newsletters and LinkedIn posts.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenBilling}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                  >
                    View Plans & Billing
                  </button>
                </div>
              ) : activeTab === "markdown" ? (
                <pre className="bg-slate-950/80 border border-slate-800 rounded-lg p-4 text-xs text-slate-200 whitespace-pre-wrap overflow-x-auto max-h-[600px] overflow-y-auto font-mono leading-relaxed">
                  {digest.markdown}
                </pre>
              ) : activeTab === "html" ? (
                showRawHtml ? (
                  <pre className="bg-slate-950/80 border border-slate-800 rounded-lg p-4 text-xs text-slate-200 whitespace-pre-wrap overflow-x-auto max-h-[600px] overflow-y-auto font-mono">
                    {digest.html}
                  </pre>
                ) : (
                  <iframe
                    title="Newsletter HTML Preview"
                    sandbox=""
                    srcDoc={digest.html}
                    className="w-full h-[560px] rounded-lg border border-slate-800 bg-[#080B12]"
                  />
                )
              ) : activeTab === "x" ? (
                <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                  {digest.x_thread.map((tweet, idx) => (
                    <div
                      key={idx}
                      className="bg-slate-950/80 border border-slate-800 rounded-lg p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>Post {idx + 1}</span>
                        <div className="flex items-center gap-3">
                          <span className={tweet.length > 280 ? "text-rose-400" : "text-emerald-400"}>
                            {tweet.length}/280
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(tweet, `tweet-${idx}`)}
                            className="text-slate-400 hover:text-indigo-300 flex items-center gap-1"
                          >
                            {copiedKey === `tweet-${idx}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            Copy
                          </button>
                        </div>
                      </div>
                      <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">{tweet}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="bg-slate-950/80 border border-slate-800 rounded-lg p-4 text-sm text-slate-100 whitespace-pre-wrap max-h-[600px] overflow-y-auto leading-relaxed">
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

import { useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { api } from "../api/client";
import type { CollectionView, RepositorySummary, DiscoveryProvider, DiscoveredRepository } from "../types";
import { isSafeHttpUrl } from "../utils/format";
import { RepoCard } from "../components/RepoCard";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";

interface Props {
  onInspectRepo: (fullName: string) => void;
  onSyncComplete?: (lastSyncedAt: string) => void;
}

export function TrendingPage({ onInspectRepo, onSyncComplete }: Props) {
  const [items, setItems] = useState<RepositorySummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [searchScope, setSearchScope] = useState<"tracked" | "github" | DiscoveryProvider>("tracked");
  const [discovered, setDiscovered] = useState<DiscoveredRepository[]>([]);
  const [hasNext, setHasNext] = useState(false);
  const [stale, setStale] = useState(false);
  const [workspace, setWorkspace] = useState("");
  const external = searchScope !== "tracked" && searchScope !== "github";
  const [language, setLanguage] = useState("");
  const [category, setCategory] = useState("");
  const [minStars, setMinStars] = useState("0");
  const [minForks, setMinForks] = useState("0");
  const [periodFilter, setPeriodFilter] = useState<"" | "day" | "week" | "month">("");
  const [sortBy, setSortBy] = useState<"stars" | "forks" | "viral" | "updated">("stars");
  const [syncPeriod, setSyncPeriod] = useState<"day" | "week" | "month">("week");
  const [availableLanguages, setAvailableLanguages] = useState<string[]>([]);
  const [availableCategories, setAvailableCategories] = useState<string[]>([]);
  const [collections, setCollections] = useState<CollectionView[]>([]);
  const [saveTarget, setSaveTarget] = useState<RepositorySummary | null>(null);
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | "">("");
  const [saveNotes, setSaveNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async (targetPage = page) => {
    setLoading(true);
    try {
      setError(null);
      const parsedStars = Math.max(0, Number.parseInt(minStars, 10) || 0);
      const parsedForks = Math.max(0, Number.parseInt(minForks, 10) || 0);

      if (searchScope !== "tracked" && searchScope !== "github") {
        setDiscovered([]);
        setItems([]);
        setTotal(0);
        setHasNext(false);
        setStale(false);
        if (search.trim().length < 2 || (searchScope === "bitbucket" && !workspace.trim())) return;
        const params = new URLSearchParams({ provider: searchScope, q: search.trim(), page: String(targetPage), page_size: "12" });
        if (searchScope === "bitbucket") params.set("workspace", workspace.trim());
        const result = await api.discoverRepositories(params);
        setDiscovered(result.items);
        setHasNext(result.has_next);
        setStale(result.stale);
        return;
      }

      let res;
      if (searchScope === "github" && search.trim()) {
        const params = new URLSearchParams({
          q: search.trim(),
          source: "all",
          page: String(targetPage),
          page_size: "12",
        });
        if (language.trim()) params.set("language", language.trim());
        if (parsedStars > 0) params.set("min_stars", String(parsedStars));
        if (parsedForks > 0) params.set("min_forks", String(parsedForks));
        res = await api.searchRepositories(params);
      } else {
        const params = new URLSearchParams({
          page: String(targetPage),
          page_size: "12",
          sort_by: sortBy,
        });
        if (search.trim()) params.set("search", search.trim());
        if (language.trim()) params.set("language", language.trim());
        if (category.trim()) params.set("category", category.trim());
        if (periodFilter) params.set("period", periodFilter);
        if (parsedStars > 0) params.set("min_stars", String(parsedStars));
        if (parsedForks > 0) params.set("min_forks", String(parsedForks));
        res = await api.getTrending(params);
      }
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.total_pages || 1);
      if ("available_languages" in res) setAvailableLanguages(res.available_languages || []);
      if ("available_categories" in res) setAvailableCategories(res.available_categories || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load trending repos");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [page, sortBy, searchScope]);

  useEffect(() => {
    api
      .getCollections()
      .then((cols) => {
        setCollections(cols);
        if (cols.length > 0 && selectedCollectionId === "") {
          setSelectedCollectionId(cols[0].id);
        }
      })
      .catch(() => undefined);
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const parsedStars = Math.max(0, Number.parseInt(minStars, 10) || 0);
      const res = await api.syncTrending({
        period: syncPeriod,
        language: language.trim() || undefined,
        min_stars: parsedStars,
        per_page: 20,
      });
      setNotice(res.message);
      onSyncComplete?.(res.last_synced_at);
      setPage(1);
      await load(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "GitHub sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleApply = () => {
    setPage(1);
    void load(1);
  };

  const handleConfirmSave = async () => {
    if (!saveTarget || selectedCollectionId === "") return;
    try {
      setError(null);
      await api.addToCollection(Number(selectedCollectionId), saveTarget.id, saveNotes);
      setNotice(`Saved ${saveTarget.full_name} to collection.`);
      setSaveTarget(null);
      setSaveNotes("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save repository");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        index="02"
        section="Overview"
        title="Trending Radar"
        description={
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {external ? `${discovered.length} results on this page` : `${total} repositories matching ${searchScope === "github" && search.trim() ? "GitHub search" : "local filters"}`}
          </span>
        }
        actions={
          <>
            <select
              value={syncPeriod}
              onChange={(e) => setSyncPeriod(e.target.value as "day" | "week" | "month")}
              className="input-field py-2 text-xs font-mono"
              title="GitHub sync timeframe"
            >
              <option value="day">Sync: Today</option>
              <option value="week">Sync: This Week</option>
              <option value="month">Sync: This Month</option>
            </select>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing}
              className="btn-primary"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
                strokeWidth={1.5}
              />
              {syncing ? "Syncing…" : "Sync GitHub"}
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load(page)} />}
      {notice && <div className="notice-ok">{notice}</div>}

      <div className="panel p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-2.5"
              strokeWidth={1.5}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleApply()}
              placeholder="Search name, description, or topic…"
              className="input-field w-full pl-9"
            />
          </div>
          <select aria-label="Search platform" className="input-field" value={searchScope}
            onChange={(e) => { setPage(1); setSearchScope(e.target.value as typeof searchScope); }}>
            <option value="tracked">Tracked locally</option>
            <option value="github">GitHub</option>
            <option value="gitlab">GitLab</option>
            <option value="bitbucket">Bitbucket</option>
            <option value="codeberg">Codeberg</option>
          </select>
          {!external && <>
          <input
            value={language}
            list="reporadar-languages"
            onChange={(e) => setLanguage(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleApply()}
            placeholder="Language (e.g. Python)"
            className="input-field w-44"
          />
          <datalist id="reporadar-languages">
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang} />
            ))}
          </datalist>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="input-field"
          >
            <option value="">All Categories</option>
            {availableCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          </>}
        </div>

        {!external && (
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-rule">
          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value as "" | "day" | "week" | "month")}
            className="input-field text-xs"
          >
            <option value="">Activity: Any time</option>
            <option value="day">Active: Today</option>
            <option value="week">Active: This week</option>
            <option value="month">Active: This month</option>
          </select>
          <input
            type="number"
            min={0}
            value={minStars}
            onChange={(e) => setMinStars(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleApply()}
            placeholder="Min stars"
            className="input-field text-xs w-28 font-mono tabular-nums"
            title="Minimum stars"
          />
          <input
            type="number"
            min={0}
            value={minForks}
            onChange={(e) => setMinForks(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleApply()}
            placeholder="Min forks"
            className="input-field text-xs w-28 font-mono tabular-nums"
            title="Minimum forks"
          />
          <select
            value={sortBy}
            onChange={(e) => {
              setPage(1);
              setSortBy(e.target.value as "stars" | "forks" | "viral" | "updated");
            }}
            className="input-field text-xs"
          >
            <option value="stars">Sort: Stars</option>
            <option value="viral">Sort: Viral Score</option>
            <option value="forks">Sort: Forks</option>
            <option value="updated">Sort: Recently Pushed</option>
          </select>
          <button
            type="button"
            onClick={handleApply}
            className="btn-secondary ml-auto"
          >
            Apply Filters
          </button>
        </div>
        )}
        {external && <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {searchScope === "bitbucket" && <input value={workspace} onChange={(e) => setWorkspace(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleApply()} placeholder="Bitbucket workspace ID" className="input-field" />}
            <p className="font-mono text-[10px] text-ink-muted">Enter at least two characters to search.{searchScope === "bitbucket" ? " Bitbucket searches within the specified workspace." : ""}</p>
          </div>
          <button type="button" onClick={handleApply} className="btn-secondary">Search</button>
        </div>}
        {searchScope === "github" && search.trim() && (
          <p className="font-mono text-[10px] text-ink-muted pt-1">
            GitHub search is sorted by stars. Results are cached in the local index for later analysis.
          </p>
        )}
      </div>

      {saveTarget && (
        <div className="panel border-l-2 border-l-accent p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-mono text-ink">
              Save <span className="text-accent font-medium">{saveTarget.full_name}</span> to
              collection
            </h3>
            <button
              type="button"
              onClick={() => setSaveTarget(null)}
              className="btn-ghost py-1 px-2 text-[11px]"
            >
              Cancel
            </button>
          </div>
          {collections.length === 0 ? (
            <p className="text-xs text-ink-muted">
              No collections yet. Create one in the Collections tab first.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <select
                value={selectedCollectionId}
                onChange={(e) => setSelectedCollectionId(Number(e.target.value))}
                className="input-field text-xs"
              >
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                value={saveNotes}
                onChange={(e) => setSaveNotes(e.target.value)}
                placeholder="Optional note…"
                className="input-field flex-1 min-w-[180px] text-xs"
              />
              <button
                type="button"
                onClick={() => void handleConfirmSave()}
                className="btn-primary py-1.5"
              >
                Save
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="py-16 font-mono text-xs text-ink-muted text-center border-b border-rule">
          Loading repositories…
        </div>
      ) : external ? (
        <div className="space-y-3">
          {stale && <div className="notice-ok">Showing previously cached results. The platform is currently unavailable.</div>}
          {discovered.length === 0 ? <div className="panel p-10 text-center text-sm text-ink-secondary">
            {searchScope === "bitbucket" && !workspace.trim() ? "Enter a Bitbucket workspace ID to search." : search.trim().length < 2 ? "Enter a search term to discover repositories." : "No repositories found."}
          </div> : <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {discovered.map((repo) => <article key={`${repo.provider}:${repo.external_id}`} className="panel p-5 space-y-3">
              <div className="eyebrow">{repo.provider}</div>
              <h3 className="font-semibold text-ink break-words">{repo.full_name}</h3>
              <p className="text-sm text-ink-secondary">{repo.description || "No description provided."}</p>
              <div className="font-mono text-xs text-ink-muted">
                {[repo.language, repo.stars !== null ? `★ ${repo.stars}` : null, repo.forks !== null ? `Forks ${repo.forks}` : null].filter(Boolean).join(" · ")}
              </div>
              {isSafeHttpUrl(repo.url) && <a href={repo.url} target="_blank" rel="noreferrer noopener" className="text-accent text-xs">Open repository ↗</a>}
            </article>)}
          </div>}
        </div>
      ) : items.length === 0 ? (
        <div className="panel p-10 text-center text-sm text-ink-secondary">
          No repositories match your filters. Try adjusting them or select{" "}
          <strong className="text-ink">Sync GitHub</strong>.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((repo) => (
            <RepoCard
              key={repo.id}
              repo={repo}
              onInspect={onInspectRepo}
              onSave={(r) => setSaveTarget(r)}
            />
          ))}
        </div>
      )}

      {(external ? page > 1 || hasNext : total > 12) && (
        <div className="flex items-center justify-between pt-5 border-t border-rule">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="btn-secondary"
          >
            ← Previous
          </button>
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            Page {page}{external ? "" : ` / ${totalPages}`}
          </span>
          <button
            type="button"
            disabled={external ? !hasNext || page >= 100 : page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="btn-secondary"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

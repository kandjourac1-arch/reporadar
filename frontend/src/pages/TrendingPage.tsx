import { useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { api } from "../api/client";
import type { CollectionView, RepositorySummary } from "../types";
import { RepoCard } from "../components/RepoCard";
import { ErrorBanner } from "../components/ErrorBanner";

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
      const params = new URLSearchParams({
        page: String(targetPage),
        page_size: "12",
        sort_by: sortBy,
      });
      if (search.trim()) params.set("search", search.trim());
      if (language.trim()) params.set("language", language.trim());
      if (category.trim()) params.set("category", category.trim());
      if (periodFilter) params.set("period", periodFilter);
      const parsedStars = Math.max(0, Number.parseInt(minStars, 10) || 0);
      const parsedForks = Math.max(0, Number.parseInt(minForks, 10) || 0);
      if (parsedStars > 0) params.set("min_stars", String(parsedStars));
      if (parsedForks > 0) params.set("min_forks", String(parsedForks));

      const res = await api.getTrending(params);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.total_pages || 1);
      setAvailableLanguages(res.available_languages || []);
      setAvailableCategories(res.available_categories || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load trending repos");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [page, sortBy]);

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
      const parsedStars = Math.max(0, Number.parseInt(minStars, 10) || 50);
      const res = await api.syncTrending({
        period: syncPeriod,
        language: language.trim() || undefined,
        min_stars: parsedStars,
        per_page: 25,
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Trending Radar</h1>
          <p className="text-sm text-slate-400">{total} repositories matching local filters</p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={syncPeriod}
            onChange={(e) => setSyncPeriod(e.target.value as "day" | "week" | "month")}
            className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-sm"
            title="GitHub sync timeframe"
          >
            <option value="day">Sync: Today</option>
            <option value="week">Sync: This Week</option>
            <option value="month">Sync: This Month</option>
          </select>
          <button
            onClick={() => void handleSync()}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing..." : "Sync GitHub"}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load(page)} />}
      {notice && (
        <div className="glass-card border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      <div className="glass-card p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleApply()}
              placeholder="Search name, description, or topic..."
              className="w-full bg-[#080B12] border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <input
            value={language}
            list="reporadar-languages"
            onChange={(e) => setLanguage(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleApply()}
            placeholder="Language (e.g. Python)"
            className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm w-44 focus:outline-none focus:border-indigo-500"
          />
          <datalist id="reporadar-languages">
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang} />
            ))}
          </datalist>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">All Categories</option>
            {availableCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value as "" | "day" | "week" | "month")}
            className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm"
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
            className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm w-28"
            title="Minimum stars"
          />
          <input
            type="number"
            min={0}
            value={minForks}
            onChange={(e) => setMinForks(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleApply()}
            placeholder="Min forks"
            className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm w-28"
            title="Minimum forks"
          />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "stars" | "forks" | "viral" | "updated")}
            className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm"
          >
            <option value="stars">Sort: Stars</option>
            <option value="viral">Sort: Viral Score</option>
            <option value="forks">Sort: Forks</option>
            <option value="updated">Sort: Recently Pushed</option>
          </select>
          <button
            onClick={handleApply}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium ml-auto"
          >
            Apply Filters
          </button>
        </div>
      </div>

      {saveTarget && (
        <div className="glass-card border-indigo-500/50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">
              Save <span className="text-indigo-300">{saveTarget.full_name}</span> to Collection
            </h3>
            <button
              onClick={() => setSaveTarget(null)}
              className="text-xs text-slate-400 hover:text-slate-100"
            >
              Cancel
            </button>
          </div>
          {collections.length === 0 ? (
            <p className="text-xs text-slate-400">
              No collections yet. Create one in the Collections tab first.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <select
                value={selectedCollectionId}
                onChange={(e) => setSelectedCollectionId(Number(e.target.value))}
                className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-1.5 text-sm"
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
                placeholder="Optional note..."
                className="flex-1 min-w-[180px] bg-[#080B12] border border-slate-800 rounded-lg px-3 py-1.5 text-sm"
              />
              <button
                onClick={() => void handleConfirmSave()}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium"
              >
                Save
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="glass-card p-10 text-center text-sm text-slate-400">
          Loading repositories...
        </div>
      ) : items.length === 0 ? (
        <div className="glass-card p-10 text-center text-sm text-slate-400">
          No repositories match your filters. Try adjusting them or clicking{" "}
          <strong>Sync GitHub</strong>.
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

      {total > 12 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-sm"
          >
            Previous
          </button>
          <span className="text-sm text-slate-400">
            Page {page} of {totalPages}
          </span>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-sm"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

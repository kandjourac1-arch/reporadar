import { useEffect, useState } from "react";
import {
  BookmarkPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitFork,
  RefreshCw,
  RotateCcw,
  Search,
  SearchX,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type {
  CollectionView,
  DiscoveredRepository,
  DiscoveryProvider,
  RepositorySummary,
} from "../types";
import { isSafeHttpUrl } from "../utils/format";
import { RepoCard } from "../components/RepoCard";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { CardGridSkeleton, EmptyState } from "../components/ui";

interface Props {
  onInspectRepo: (fullName: string) => void;
  onSyncComplete?: (lastSyncedAt: string) => void;
}

type Scope = "tracked" | "github" | DiscoveryProvider;

const PLATFORMS: { value: Scope; label: string }[] = [
  { value: "tracked", label: "Tracked" },
  { value: "github", label: "GitHub" },
  { value: "gitlab", label: "GitLab" },
  { value: "bitbucket", label: "Bitbucket" },
  { value: "codeberg", label: "Codeberg" },
];

const PLATFORM_NAMES: Record<Scope, string> = {
  tracked: "your local index",
  github: "GitHub",
  gitlab: "GitLab",
  bitbucket: "Bitbucket",
  codeberg: "Codeberg",
};

function ExternalRepoCard({ repo }: { repo: DiscoveredRepository }) {
  return (
    <article className="panel panel-hover group flex min-h-[230px] flex-col justify-between gap-4 p-5">
      <div className="space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] border border-rule/70 bg-subtle/60 text-[16px] font-semibold text-ink"
              aria-hidden="true"
            >
              {repo.full_name.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <span className="chip px-2 py-0.5 text-[10px] capitalize">{repo.provider}</span>
              <h3 className="mt-1.5 break-words text-[15px] font-semibold leading-snug tracking-[-0.02em] text-ink">
                {repo.full_name}
              </h3>
            </div>
          </div>
        </div>
        <p className="line-clamp-3 text-[13px] leading-relaxed text-ink-secondary">
          {repo.description || "No description provided."}
        </p>
      </div>

      <div className="space-y-3 border-t border-rule/60 pt-4">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11.5px] text-ink-secondary">
          {repo.language && <span className="chip px-2 py-0.5 text-[10.5px]">{repo.language}</span>}
          {repo.stars !== null && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Star className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
              {repo.stars.toLocaleString()}
            </span>
          )}
          {repo.forks !== null && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <GitFork className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
              {repo.forks.toLocaleString()}
            </span>
          )}
        </div>
        {isSafeHttpUrl(repo.url) && (
          <a
            href={repo.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 rounded-full border border-rule/70 bg-subtle/50 px-3 py-1.5 text-[12px] font-medium text-ink transition-all duration-200 hover:border-accent/40 hover:bg-accent hover:text-white"
          >
            Open repository
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
          </a>
        )}
      </div>
    </article>
  );
}

export function TrendingPage({ onInspectRepo, onSyncComplete }: Props) {
  const [items, setItems] = useState<RepositorySummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [searchScope, setSearchScope] = useState<Scope>("tracked");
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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestReload = (targetPage = 1) => {
    setPage(targetPage);
    setReloadTick((tick) => tick + 1);
  };

  const load = async (targetPage = page) => {
    setLoading(true);
    try {
      setError(null);
      const parsedStars = Math.max(0, Number.parseInt(minStars, 10) || 0);
      const parsedForks = Math.max(0, Number.parseInt(minForks, 10) || 0);
      const term = search.trim();

      if (searchScope !== "tracked" && searchScope !== "github") {
        setDiscovered([]);
        setItems([]);
        setTotal(0);
        setHasNext(false);
        setStale(false);
        if (term.length < 2 || (searchScope === "bitbucket" && !workspace.trim())) return;
        const params = new URLSearchParams({
          provider: searchScope,
          q: term,
          page: String(targetPage),
          page_size: "12",
        });
        if (searchScope === "bitbucket") params.set("workspace", workspace.trim());
        const result = await api.discoverRepositories(params);
        setDiscovered(result.items);
        setHasNext(result.has_next);
        setStale(result.stale);
        return;
      }

      if (searchScope === "tracked") {
        setDiscovered([]);
        setHasNext(false);
        setStale(false);
      }

      if (searchScope === "github" && term.length < 2) {
        setItems([]);
        setTotal(0);
        setTotalPages(1);
        return;
      }

      let res;
      if (searchScope === "github") {
        const params = new URLSearchParams({
          q: term,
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
        if (term) params.set("search", term);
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
    // Filters are applied explicitly through requestReload().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, sortBy, searchScope, reloadTick]);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeFilterCount = [
    language.trim().length > 0,
    category.trim().length > 0,
    periodFilter !== "",
    (Number.parseInt(minStars, 10) || 0) > 0,
    (Number.parseInt(minForks, 10) || 0) > 0,
  ].filter(Boolean).length;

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
      requestReload(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "GitHub sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleApply = () => {
    requestReload(1);
  };

  const handleResetFilters = () => {
    setLanguage("");
    setCategory("");
    setPeriodFilter("");
    setMinStars("0");
    setMinForks("0");
    requestReload(1);
  };

  const clearSearch = () => {
    setSearch("");
    requestReload(1);
  };

  const handleConfirmSave = async () => {
    if (!saveTarget || selectedCollectionId === "") return;
    try {
      setError(null);
      await api.addToCollection(Number(selectedCollectionId), saveTarget.id, saveNotes);
      setNotice(`Saved ${saveTarget.full_name} to ${collections.find((c) => c.id === selectedCollectionId)?.name ?? "collection"}.`);
      setSaveTarget(null);
      setSaveNotes("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save repository");
    }
  };

  const currentPlatform = PLATFORM_NAMES[searchScope];
  const termLength = search.trim().length;

  const headerDescription = external
    ? "Discover projects beyond GitHub — GitLab, Bitbucket, and Codeberg, cached locally for later analysis."
    : searchScope === "github"
    ? "Search the entire GitHub universe by keyword, language, stars, and forks."
    : `${total.toLocaleString()} repositories in your local index. Filter, compare, and inspect what is moving.`;

  const renderEmpty = () => {
    if (external) {
      if (searchScope === "bitbucket" && !workspace.trim()) {
        return (
          <EmptyState
            icon={Search}
            title="Add a Bitbucket workspace"
            description="Enter a workspace ID above, then search to discover repositories in that workspace."
          />
        );
      }
      if (termLength < 2) {
        return (
          <EmptyState
            icon={Search}
            title={`Search ${currentPlatform}`}
            description={`Type at least two characters to discover repositories on ${currentPlatform}.`}
          />
        );
      }
      return (
        <EmptyState
          icon={SearchX}
          title="No repositories found"
          description={`Nothing on ${currentPlatform} matched “${search.trim()}”. Try a broader keyword or another platform.`}
          action={
            <button type="button" className="btn-secondary" onClick={clearSearch}>
              Clear search
            </button>
          }
        />
      );
    }

    if (searchScope === "github" && termLength < 2) {
      return (
        <EmptyState
          icon={Search}
          title="Search all of GitHub"
          description="Type at least two characters, then press Enter or hit Search. Results can be inspected and cached locally."
          tone="violet"
        />
      );
    }

    return (
      <EmptyState
        icon={SearchX}
        title="No repositories match your filters"
        description="Try a broader search, raise the limits, or sync fresh repositories from GitHub."
        action={
          activeFilterCount > 0 || search.trim() ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                clearSearch();
                handleResetFilters();
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} /> Reset search & filters
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={() => void handleSync()} disabled={syncing}>
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} strokeWidth={1.9} />
              {syncing ? "Syncing…" : "Sync GitHub"}
            </button>
          )
        }
      />
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        index="02"
        section="Overview"
        title="Trending Radar"
        description={headerDescription}
        actions={
          <>
            <select
              value={syncPeriod}
              onChange={(e) => setSyncPeriod(e.target.value as "day" | "week" | "month")}
              className="input-field min-h-[40px] w-auto py-2 text-xs font-medium"
              title="GitHub sync timeframe"
              aria-label="GitHub sync timeframe"
            >
              <option value="day">Sync: Today</option>
              <option value="week">Sync: This Week</option>
              <option value="month">Sync: This Month</option>
            </select>
            <button type="button" onClick={() => void handleSync()} disabled={syncing} className="btn-primary">
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} strokeWidth={1.9} />
              {syncing ? "Syncing…" : "Sync GitHub"}
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load(page)} />}
      {notice && (
        <div className="notice-ok" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.9} />
          <span>{notice}</span>
        </div>
      )}

      {/* Search & filter surface */}
      <div className="panel space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-muted"
              strokeWidth={1.8}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleApply()}
              placeholder={
                external
                  ? `Search ${currentPlatform} repositories…`
                  : searchScope === "github"
                  ? "Search all repositories on GitHub…"
                  : "Search name, description, or topic…"
              }
              aria-label="Search repositories"
              className="input-field h-12 w-full rounded-[15px] pl-11 pr-10 text-[14px]"
            />
            {search && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-ink-muted transition-colors hover:bg-subtle/70 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.9} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleApply}
              disabled={loading}
              className="btn-primary h-12 flex-1 rounded-[15px] px-5 text-[13.5px] xl:flex-none"
            >
              <Search className="h-4 w-4" strokeWidth={1.9} />
              Search
            </button>
            {!external && (
              <button
                type="button"
                onClick={() => setFiltersOpen((open) => !open)}
                aria-expanded={filtersOpen}
                className={`btn-secondary h-12 rounded-[15px] px-4 ${
                  filtersOpen ? "border-accent/40 text-ink" : ""
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" strokeWidth={1.8} />
                Filters
                {activeFilterCount > 0 && (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[10px] font-semibold text-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="segmented max-w-full overflow-x-auto"
            role="group"
            aria-label="Search source"
          >
            {PLATFORMS.map((platform) => (
              <button
                key={platform.value}
                type="button"
                onClick={() => {
                  setPage(1);
                  setSearchScope(platform.value);
                }}
                className={`segmented-item ${searchScope === platform.value ? "is-active" : ""}`}
              >
                {platform.label}
              </button>
            ))}
          </div>

          {!external && (
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                id="trending-sort-label"
                className="whitespace-nowrap text-[11.5px] font-medium text-ink-muted"
              >
                Sort by
              </span>
              <div
                className={`segmented max-w-full overflow-x-auto transition-opacity ${
                  searchScope === "github" ? "pointer-events-none opacity-45" : ""
                }`}
                role="group"
                aria-labelledby="trending-sort-label"
                aria-disabled={searchScope === "github"}
              >
                {(
                  [
                    ["stars", "Stars"],
                    ["viral", "Viral"],
                    ["forks", "Forks"],
                    ["updated", "Updated"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    disabled={searchScope === "github"}
                    aria-pressed={sortBy === value}
                    onClick={() => {
                      setPage(1);
                      setSortBy(value);
                    }}
                    className={`segmented-item ${sortBy === value ? "is-active" : ""}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {external && (
          <div className="flex flex-wrap items-center gap-3 border-t border-rule/60 pt-3.5">
            {searchScope === "bitbucket" && (
              <input
                value={workspace}
                onChange={(e) => setWorkspace(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleApply()}
                placeholder="Bitbucket workspace ID"
                aria-label="Bitbucket workspace ID"
                className="input-field w-full sm:w-64"
              />
            )}
            <p className="text-[11.5px] leading-relaxed text-ink-muted">
              Enter at least two characters, then press Enter or Search.
              {searchScope === "bitbucket" ? " Bitbucket searches inside the workspace above." : ""}
            </p>
          </div>
        )}

        {!external && filtersOpen && (
          <div className="animate-rise space-y-3 rounded-2xl border border-rule/60 bg-canvas/35 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-ink-secondary">Language</span>
                <input
                  value={language}
                  list="reporadar-languages"
                  onChange={(e) => setLanguage(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleApply()}
                  placeholder="e.g. Python"
                  className="input-field w-full"
                />
                <datalist id="reporadar-languages">
                  {availableLanguages.map((lang) => (
                    <option key={lang} value={lang} />
                  ))}
                </datalist>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-ink-secondary">Category</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="input-field w-full"
                >
                  <option value="">All categories</option>
                  {availableCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-ink-secondary">Activity</span>
                <select
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value as "" | "day" | "week" | "month")}
                  className="input-field w-full"
                >
                  <option value="">Any time</option>
                  <option value="day">Active today</option>
                  <option value="week">Active this week</option>
                  <option value="month">Active this month</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-ink-secondary">Minimum stars</span>
                <input
                  type="number"
                  min={0}
                  value={minStars}
                  onChange={(e) => setMinStars(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleApply()}
                  placeholder="0"
                  className="input-field w-full tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-ink-secondary">Minimum forks</span>
                <input
                  type="number"
                  min={0}
                  value={minForks}
                  onChange={(e) => setMinForks(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleApply()}
                  placeholder="0"
                  className="input-field w-full tabular-nums"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/50 pt-3">
              <p className="text-[11.5px] text-ink-muted">
                Press Enter in any field to apply, or use the buttons on the right.
              </p>
              <div className="flex items-center gap-2">
                {activeFilterCount > 0 && (
                  <button type="button" onClick={handleResetFilters} className="btn-ghost text-xs">
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} /> Reset
                  </button>
                )}
                <button type="button" onClick={handleApply} className="btn-primary min-h-0 px-4 py-2 text-xs">
                  Apply filters
                </button>
              </div>
            </div>
          </div>
        )}

        {!external && activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-ink-muted">Active</span>
            {language.trim() && (
              <button
                type="button"
                className="chip chip-accent"
                onClick={() => {
                  setLanguage("");
                  requestReload(1);
                }}
              >
                Language: {language.trim()} <X className="h-3 w-3" />
              </button>
            )}
            {category.trim() && (
              <button
                type="button"
                className="chip chip-accent"
                onClick={() => {
                  setCategory("");
                  requestReload(1);
                }}
              >
                Category: {category.trim()} <X className="h-3 w-3" />
              </button>
            )}
            {periodFilter && (
              <button
                type="button"
                className="chip chip-accent"
                onClick={() => {
                  setPeriodFilter("");
                  requestReload(1);
                }}
              >
                Active: {periodFilter === "day" ? "today" : periodFilter === "week" ? "this week" : "this month"}{" "}
                <X className="h-3 w-3" />
              </button>
            )}
            {(Number.parseInt(minStars, 10) || 0) > 0 && (
              <button
                type="button"
                className="chip chip-accent"
                onClick={() => {
                  setMinStars("0");
                  requestReload(1);
                }}
              >
                ≥ {Number.parseInt(minStars, 10).toLocaleString()} stars <X className="h-3 w-3" />
              </button>
            )}
            {(Number.parseInt(minForks, 10) || 0) > 0 && (
              <button
                type="button"
                className="chip chip-accent"
                onClick={() => {
                  setMinForks("0");
                  requestReload(1);
                }}
              >
                ≥ {Number.parseInt(minForks, 10).toLocaleString()} forks <X className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={handleResetFilters}
              className="ml-1 text-[11px] font-medium text-ink-muted transition-colors hover:text-ink"
            >
              Clear all
            </button>
          </div>
        )}

        {searchScope === "github" && termLength >= 2 && (
          <p className="text-[11.5px] leading-relaxed text-ink-muted">
            GitHub results are ranked by stars and cached in your local index so you can inspect them later.
          </p>
        )}
      </div>

      {/* Save-to-collection tray */}
      {saveTarget && (
        <div className="panel space-y-4 border-accent/25 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="icon-tile h-10 w-10">
                <BookmarkPlus className="h-4 w-4" strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <p className="eyebrow text-[10px]">Save to collection</p>
                <p className="mt-1 truncate text-[14px] font-semibold tracking-[-0.01em] text-ink">
                  {saveTarget.full_name}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSaveTarget(null)}
              aria-label="Cancel saving"
              className="btn-ghost btn-icon"
            >
              <X className="h-4 w-4" strokeWidth={1.9} />
            </button>
          </div>

          {collections.length === 0 ? (
            <p className="rounded-xl border border-rule/60 bg-canvas/35 px-3.5 py-3 text-[12.5px] text-ink-secondary">
              No collections yet. Create one in the Collections section first, then return here to save this project.
            </p>
          ) : (
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <select
                value={selectedCollectionId}
                onChange={(e) => setSelectedCollectionId(Number(e.target.value))}
                aria-label="Target collection"
                className="input-field w-full sm:w-56"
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
                onKeyDown={(e) => e.key === "Enter" && void handleConfirmSave()}
                placeholder="Add a note (optional)…"
                className="input-field min-w-0 flex-1"
              />
              <button type="button" onClick={() => void handleConfirmSave()} className="btn-primary shrink-0">
                Save project
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <CardGridSkeleton count={6} />
      ) : external ? (
        <div className="space-y-4">
          {stale && (
            <div className="notice-warn">
              Showing previously cached results — this platform is currently unavailable.
            </div>
          )}
          {discovered.length === 0 ? (
            renderEmpty()
          ) : (
            <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {discovered.map((repo) => (
                <ExternalRepoCard key={`${repo.provider}:${repo.external_id}`} repo={repo} />
              ))}
            </div>
          )}
        </div>
      ) : items.length === 0 ? (
        renderEmpty()
      ) : (
        <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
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

      {!loading && (external ? page > 1 || hasNext : total > 12) && (
        <div className="flex items-center justify-between gap-3 border-t border-rule/60 pt-6">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="btn-secondary"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.9} /> Previous
          </button>
          <span className="chip px-3 py-1.5 tabular-nums">
            Page {page}
            {external ? "" : ` of ${totalPages}`}
          </span>
          <button
            type="button"
            disabled={external ? !hasNext || page >= 100 : page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="btn-secondary"
          >
            Next <ChevronRight className="h-4 w-4" strokeWidth={1.9} />
          </button>
        </div>
      )}
    </div>
  );
}

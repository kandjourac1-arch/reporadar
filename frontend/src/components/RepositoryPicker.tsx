import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Search, SearchX, Sparkles, Star } from "lucide-react";
import { api } from "../api/client";
import type { RepositorySummary } from "../types";
import { Skeleton } from "./ui";

interface Props {
  onSelect: (repo: RepositorySummary) => void;
}

type SearchScope = "all" | "tracked";

function RepositoryResult({ repo, onSelect }: { repo: RepositorySummary; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="group flex w-full items-start gap-3 rounded-2xl border border-rule/70 bg-canvas/35 p-3 text-left transition-all duration-200 hover:border-accent/35 hover:bg-subtle/50"
    >
      <span
        className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[11px] border border-accent/20 bg-accent/10 text-[13px] font-semibold text-accent"
        aria-hidden="true"
      >
        {repo.name.charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-[13px] font-semibold text-ink transition-colors group-hover:text-accent">
            {repo.full_name}
          </span>
          {repo.language && <span className="chip px-1.5 py-0 text-[10px]">{repo.language}</span>}
        </span>
        {repo.description && (
          <span className="mt-1 line-clamp-2 block text-[12px] leading-relaxed text-ink-secondary">
            {repo.description}
          </span>
        )}
        {repo.topics.length > 0 && (
          <span className="mt-1.5 flex flex-wrap gap-1.5 text-[10.5px] text-ink-muted">
            {repo.topics.slice(0, 3).map((topic) => (
              <span key={topic}>#{topic}</span>
            ))}
          </span>
        )}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rule/70 bg-surface/60 px-2 py-1 text-[10.5px] font-medium tabular-nums text-ink-secondary">
        <Star className="h-3 w-3 text-warn" strokeWidth={1.8} />
        {repo.stars.toLocaleString()}
      </span>
    </button>
  );
}

export function RepositoryPicker({ onSelect }: Props) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [repos, setRepos] = useState<RepositorySummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearch(input.trim());
    }, 320);
    return () => window.clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    setPage(1);
  }, [scope]);

  useEffect(() => {
    let current = true;
    const term = search.trim();
    if (term && term.length < 2) {
      setRepos([]);
      setTotal(0);
      setPages(1);
      setMessage("Enter at least 2 characters to search.");
      return () => {
        current = false;
      };
    }

    setLoading(true);
    setError(null);
    setMessage(null);
    const params = new URLSearchParams({ page: String(page), page_size: "8" });
    if (term) {
      // Best-match relevance surfaces exact and niche repositories ahead of popular ones.
      params.set("q", term);
      params.set("source", scope);
      params.set("sort", "auto");
    } else {
      params.set("sort_by", "stars");
    }

    const request = term
      ? api.searchRepositories(params)
      : api.getTrending(
          new URLSearchParams({ page: String(page), page_size: "8", sort_by: "stars" })
        );

    request
      .then((result) => {
        if (!current) return;
        setRepos(result.items);
        setTotal(result.total);
        setPages(result.total_pages || 1);
        setMessage("message" in result ? result.message ?? null : null);
      })
      .catch((err: unknown) => {
        if (current) setError(err instanceof Error ? err.message : "Failed to search repositories");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, search, scope]);

  const applySearch = () => {
    setPage(1);
    setSearch(input.trim());
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.8}
          />
          <input
            aria-label="Search repositories or projects"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applySearch();
              }
            }}
            placeholder="Search a repository or project…"
            maxLength={120}
            className="input-field w-full pl-10"
          />
        </div>
        <button type="button" className="btn-primary" onClick={applySearch} disabled={loading}>
          <Search className="h-3.5 w-3.5" strokeWidth={1.8} />
          Search
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="segmented" role="group" aria-label="Search scope">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`segmented-item ${scope === "all" ? "is-active" : ""}`}
          >
            GitHub + tracked
          </button>
          <button
            type="button"
            onClick={() => setScope("tracked")}
            className={`segmented-item ${scope === "tracked" ? "is-active" : ""}`}
          >
            Tracked only
          </button>
        </div>
        {total > 0 && (
          <span className="text-[11px] font-medium tabular-nums text-ink-muted">
            {total.toLocaleString()} result{total === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-danger/25 bg-danger/[0.08] px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      {message && (
        <p className="rounded-xl border border-warn/25 bg-warn/[0.08] px-3 py-2 text-xs text-warn">
          {message}
        </p>
      )}

      {loading ? (
        <div className="max-h-[350px] space-y-2 overflow-y-auto pr-1">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="flex items-center gap-3 rounded-2xl border border-rule/60 p-3">
              <Skeleton className="h-9 w-9 rounded-[11px]" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
          {!repos.length && !error && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-rule px-4 py-8 text-center">
              <SearchX className="mb-2 h-5 w-5 text-ink-muted" strokeWidth={1.6} />
              <p className="text-xs text-ink-muted">
                {search.trim().length === 0
                  ? "Start typing to search all public GitHub projects."
                  : "No matching repositories."}
              </p>
            </div>
          )}
          {repos.map((repo) => (
            <RepositoryResult key={repo.id} repo={repo} onSelect={() => onSelect(repo)} />
          ))}
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between gap-3 border-t border-rule/60 pt-3">
          <button
            type="button"
            className="btn-secondary min-h-0 px-2.5 py-1.5 text-[11px]"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Previous
          </button>
          <span className="text-[11px] font-medium tabular-nums text-ink-muted">
            {page} / {pages}
          </span>
          <button
            type="button"
            className="btn-secondary min-h-0 px-2.5 py-1.5 text-[11px]"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            Next <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!search && !loading && (
        <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-muted">
          <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} /> Browse popular tracked
          repositories, or type to search all of GitHub.
        </p>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Search, Sparkles } from "lucide-react";
import { api } from "../api/client";
import type { RepositorySummary } from "../types";

interface Props {
  onSelect: (repo: RepositorySummary) => void;
}

type SearchScope = "all" | "tracked";

function RepositoryResult({ repo, onSelect }: { repo: RepositorySummary; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full text-left rounded-lg border border-rule bg-canvas/60 px-3 py-2.5 hover:border-accent/50 hover:bg-subtle/60 transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="font-mono text-xs text-ink truncate">{repo.full_name}</span>
        <span className="font-mono text-[10px] text-ink-muted tabular-nums whitespace-nowrap">
          ★ {repo.stars.toLocaleString()}
        </span>
      </div>
      {repo.description && (
        <p className="text-xs text-ink-secondary line-clamp-2 mt-1">{repo.description}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 font-mono text-[10px] text-ink-muted">
        {repo.language && <span>{repo.language}</span>}
        {repo.topics.slice(0, 3).map((topic) => (
          <span key={topic} className="text-accent/80">#{topic}</span>
        ))}
      </div>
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
    }, 300);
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
      return () => { current = false; };
    }

    setLoading(true);
    setError(null);
    setMessage(null);
    const params = new URLSearchParams({ page: String(page), page_size: "8", sort_by: "stars" });
    if (term) {
      params.set("q", term);
      params.set("source", scope);
    }

    const request = term
      ? api.searchRepositories(params)
      : api.getTrending(new URLSearchParams({ page: String(page), page_size: "8", sort_by: "stars" }));

    request.then((result) => {
      if (!current) return;
      setRepos(result.items);
      setTotal(result.total);
      setPages(result.total_pages || 1);
      setMessage("message" in result ? result.message ?? null : null);
    }).catch((err: unknown) => {
      if (current) setError(err instanceof Error ? err.message : "Failed to search repositories");
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [page, search, scope]);

  const applySearch = () => {
    setPage(1);
    setSearch(input.trim());
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-2.5" strokeWidth={1.5} />
          <input
            aria-label="Search repositories or projects"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applySearch(); } }}
            placeholder="Search a repository or project…"
            maxLength={120}
            className="input-field w-full pl-9"
          />
        </div>
        <button type="button" className="btn-secondary" onClick={applySearch} disabled={loading}>
          Search
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-rule p-0.5 bg-canvas" role="group" aria-label="Search scope">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`px-2.5 py-1 rounded-md text-[11px] ${scope === "all" ? "bg-accent/[0.12] text-ink" : "text-ink-muted hover:text-ink"}`}
          >
            GitHub + tracked
          </button>
          <button
            type="button"
            onClick={() => setScope("tracked")}
            className={`px-2.5 py-1 rounded-md text-[11px] ${scope === "tracked" ? "bg-accent/[0.12] text-ink" : "text-ink-muted hover:text-ink"}`}
          >
            Tracked only
          </button>
        </div>
        {total > 0 && <span className="font-mono text-[10px] text-ink-muted">{total.toLocaleString()} result{total === 1 ? "" : "s"}</span>}
      </div>

      {error && <p role="alert" className="text-danger text-xs">{error}</p>}
      {message && <p className="text-warn text-xs">{message}</p>}
      {loading ? <p className="text-xs text-ink-muted">Searching repositories…</p> : (
        <div className="space-y-1.5">
          {!repos.length && !error && <p className="text-xs text-ink-muted">No matching repositories.</p>}
          {repos.map((repo) => (
            <RepositoryResult key={repo.id} repo={repo} onSelect={() => onSelect(repo)} />
          ))}
        </div>
      )}

      {pages > 1 && <div className="flex items-center justify-between gap-3 text-xs pt-1">
        <button type="button" className="btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="font-mono text-[10px] text-ink-muted">{page} / {pages}</span>
        <button type="button" className="btn-ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>}

      {!search && !loading && (
        <p className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <Sparkles className="w-3 h-3 text-accent" /> Start typing to search all public GitHub projects.
        </p>
      )}
    </div>
  );
}

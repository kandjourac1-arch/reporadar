import { ArrowUpRight, BookmarkPlus, Clock3, ExternalLink, GitFork, Star } from "lucide-react";
import type { RepositorySummary } from "../types";
import { formatRelativeDate, isSafeHttpUrl } from "../utils/format";
import { ViralScoreBadge } from "./ViralScoreBadge";

interface Props {
  repo: RepositorySummary;
  onInspect: (fullName: string) => void;
  onSave?: (repo: RepositorySummary) => void;
}

const TILE_GRADIENTS = [
  "linear-gradient(135deg, #0a84ff, #5e5ce6)",
  "linear-gradient(135deg, #bf5af2, #ff375f)",
  "linear-gradient(135deg, #00a6c7, #0a84ff)",
  "linear-gradient(135deg, #ff9f0a, #ff375f)",
  "linear-gradient(135deg, #30d158, #00a6c7)",
  "linear-gradient(135deg, #5e5ce6, #bf5af2)",
];

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f7df1e",
  Python: "#3776ab",
  Rust: "#dea584",
  Go: "#00add8",
  Java: "#b07219",
  Kotlin: "#a97bff",
  Swift: "#f05138",
  C: "#555555",
  "C++": "#f34b7d",
  "C#": "#178600",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Ruby: "#701516",
  PHP: "#4f5d95",
  Shell: "#89e051",
  Dart: "#00b4ab",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  Zig: "#ec915c",
};

function tileGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return TILE_GRADIENTS[hash % TILE_GRADIENTS.length];
}

export function RepoCard({ repo, onInspect, onSave }: Props) {
  const safeUrl = isSafeHttpUrl(repo.html_url);
  const languageColor = repo.language
    ? LANGUAGE_COLORS[repo.language] ?? "rgb(var(--rr-accent-rgb))"
    : null;

  return (
    <article className="panel panel-hover group flex min-h-[276px] flex-col justify-between gap-5 p-5">
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] text-[17px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_8px_18px_-8px_rgb(0_0_0/0.55)]"
              style={{ backgroundImage: tileGradient(repo.full_name) }}
              aria-hidden="true"
            >
              {repo.name.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[11.5px] font-medium text-ink-muted">{repo.owner}</p>
              <button
                type="button"
                onClick={() => onInspect(repo.full_name)}
                className="mt-0.5 block max-w-full truncate text-left text-[15.5px] font-semibold tracking-[-0.02em] text-ink transition-colors group-hover:text-accent"
                title={repo.full_name}
              >
                {repo.name}
              </button>
            </div>
          </div>
          <ViralScoreBadge score={repo.viral_score} />
        </div>

        <p className="line-clamp-2 min-h-[42px] text-[13px] leading-[1.62] text-ink-secondary">
          {repo.description || "No description provided."}
        </p>

        {repo.topics.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {repo.topics.slice(0, 3).map((topic) => (
              <span key={topic} className="chip px-2 py-0.5 text-[10.5px]">
                #{topic}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3.5 border-t border-rule/60 pt-4">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11.5px] text-ink-secondary">
          {repo.language && (
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: languageColor ?? undefined }}
              />
              {repo.language}
            </span>
          )}
          <span className="inline-flex items-center gap-1 tabular-nums" title={`${repo.stars.toLocaleString()} stars`}>
            <Star className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
            {repo.stars.toLocaleString()}
          </span>
          <span className="inline-flex items-center gap-1 tabular-nums" title={`${repo.forks.toLocaleString()} forks`}>
            <GitFork className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
            {repo.forks.toLocaleString()}
          </span>
          <span
            className="ml-auto inline-flex items-center gap-1 text-[10.5px] text-ink-muted"
            title={`Last update: ${formatRelativeDate(repo.pushed_at || repo.updated_at)}`}
          >
            <Clock3 className="h-3 w-3" strokeWidth={1.8} />
            {formatRelativeDate(repo.pushed_at || repo.updated_at)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onInspect(repo.full_name)}
            className="inline-flex items-center gap-1.5 rounded-full border border-rule/70 bg-subtle/50 px-3 py-1.5 text-[12px] font-medium text-ink transition-all duration-200 hover:border-accent/40 hover:bg-accent hover:text-white"
          >
            Inspect
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>

          <div className="flex items-center gap-1">
            {onSave && (
              <button
                type="button"
                onClick={() => onSave(repo)}
                className="grid h-8 w-8 place-items-center rounded-full text-ink-muted transition-colors hover:bg-subtle/70 hover:text-accent"
                title="Save to collection"
                aria-label={`Save ${repo.full_name} to collection`}
              >
                <BookmarkPlus className="h-[15px] w-[15px]" strokeWidth={1.8} />
              </button>
            )}
            {safeUrl && (
              <a
                href={repo.html_url}
                target="_blank"
                rel="noreferrer noopener"
                className="grid h-8 w-8 place-items-center rounded-full text-ink-muted transition-colors hover:bg-subtle/70 hover:text-ink"
                title="Open on GitHub"
                aria-label={`Open ${repo.full_name} on GitHub`}
              >
                <ExternalLink className="h-[15px] w-[15px]" strokeWidth={1.8} />
              </a>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

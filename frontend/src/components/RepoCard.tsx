import { ArrowUpRight, BookmarkPlus, ExternalLink } from "lucide-react";
import type { RepositorySummary } from "../types";
import { formatRelativeDate, isSafeHttpUrl } from "../utils/format";
import { ViralScoreBadge } from "./ViralScoreBadge";

interface Props {
  repo: RepositorySummary;
  onInspect: (fullName: string) => void;
  onSave?: (repo: RepositorySummary) => void;
}

export function RepoCard({ repo, onInspect, onSave }: Props) {
  const safeUrl = isSafeHttpUrl(repo.html_url);

  return (
    <article className="panel panel-hover p-5 flex flex-col justify-between gap-5 min-h-[250px]">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted truncate">{repo.owner} /</div>
            <button
              type="button"
              onClick={() => onInspect(repo.full_name)}
              className="text-left text-[16px] font-semibold tracking-[-0.02em] text-ink hover:text-accent transition-colors truncate block max-w-full mt-1"
              title={repo.full_name}
            >
              {repo.name}
            </button>
          </div>
          <ViralScoreBadge score={repo.viral_score} />
        </div>

        <p className="text-[13px] text-ink-secondary leading-[1.6] line-clamp-3">
          {repo.description || "No description provided."}
        </p>

        {repo.topics.length > 0 && (
          <div className="flex flex-wrap gap-1.5 font-mono text-[10px] text-ink-muted">
            {repo.topics.slice(0, 3).map((topic) => (
              <span key={topic} className="rounded-md border border-rule bg-canvas/60 px-1.5 py-1">#{topic}</span>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 pt-4 border-t border-rule">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-ink-secondary tabular-nums">
          {repo.language && (
            <span className="inline-flex items-center gap-1.5 text-ink">
              <span className="w-1.5 h-1.5 bg-accent inline-block shrink-0" />
              {repo.language}
            </span>
          )}
          <span title="Stars">★ {repo.stars.toLocaleString()}</span>
          <span className="text-ink-muted" title="Forks">
            ⑂ {repo.forks.toLocaleString()}
          </span>
          <span
            className="ml-auto text-ink-muted text-[10px]"
            title="Last update"
          >
            {formatRelativeDate(repo.pushed_at || repo.updated_at)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onInspect(repo.full_name)}
            className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:text-accent transition-colors"
          >
            Inspect
            <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>

          <div className="flex items-center gap-2">
            {onSave && (
              <button
                type="button"
                onClick={() => onSave(repo)}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-ink-muted hover:text-ink transition-colors"
                title="Save to collection"
              >
                <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                Save
              </button>
            )}
            {safeUrl && (
              <a
                href={repo.html_url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-ink-muted hover:text-ink transition-colors p-0.5"
                title="Open on GitHub"
                aria-label={`Open ${repo.full_name} on GitHub`}
              >
                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
              </a>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

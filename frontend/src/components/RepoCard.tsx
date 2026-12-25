import { BookmarkPlus, Clock, ExternalLink, GitFork, Sparkles, Star, User } from "lucide-react";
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
    <div className="glass-card p-4 flex flex-col justify-between gap-3 hover:border-indigo-500/50 transition-all">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <button
              onClick={() => onInspect(repo.full_name)}
              className="text-left font-semibold text-slate-100 hover:text-indigo-400 transition-colors truncate block max-w-full"
              title={repo.full_name}
            >
              {repo.name}
            </button>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <User className="w-3 h-3" /> {repo.owner}
            </span>
          </div>
          <ViralScoreBadge score={repo.viral_score} />
        </div>
        <p className="text-sm text-slate-400 mt-2 line-clamp-2">
          {repo.description || "No description provided."}
        </p>
        {repo.topics.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {repo.topics.slice(0, 3).map((topic) => (
              <span
                key={topic}
                className="px-1.5 py-0.5 rounded bg-slate-800/80 text-[10px] text-slate-300"
              >
                #{topic}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2 pt-2 border-t border-slate-800/70 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          {repo.language && (
            <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300">{repo.language}</span>
          )}
          <span className="inline-flex items-center gap-1" title="Stars">
            <Star className="w-3.5 h-3.5 text-amber-400" /> {repo.stars.toLocaleString()}
          </span>
          <span className="inline-flex items-center gap-1" title="Forks">
            <GitFork className="w-3.5 h-3.5 text-slate-400" /> {repo.forks.toLocaleString()}
          </span>
          <span className="inline-flex items-center gap-1 ml-auto" title="Last update">
            <Clock className="w-3 h-3" /> {formatRelativeDate(repo.pushed_at || repo.updated_at)}
          </span>
        </div>

        <div className="flex items-center justify-end gap-2">
          {onSave && (
            <button
              onClick={() => onSave(repo)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
              title="Save to collection"
            >
              <BookmarkPlus className="w-3 h-3" /> Save
            </button>
          )}
          <button
            onClick={() => onInspect(repo.full_name)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 transition-colors"
          >
            <Sparkles className="w-3 h-3" /> Analyze
          </button>
          {safeUrl && (
            <a
              href={repo.html_url}
              target="_blank"
              rel="noreferrer noopener"
              className="p-1 text-slate-400 hover:text-slate-100"
              title="Open on GitHub"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

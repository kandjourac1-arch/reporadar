import type { ViralScoreResult } from "../types";

interface Props {
  score: ViralScoreResult | null;
}

export function ViralScoreBadge({ score }: Props) {
  if (!score) return null;

  const color =
    score.total_score >= 75
      ? "text-emerald-400 border-emerald-500/40 bg-emerald-500/10"
      : score.total_score >= 45
      ? "text-cyan-400 border-cyan-500/40 bg-cyan-500/10"
      : "text-indigo-300 border-indigo-500/40 bg-indigo-500/10";

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold whitespace-nowrap ${color}`}
      title={
        score.is_provisional
          ? "Provisional score (fewer than 2 historical snapshots). Measures momentum, not code quality."
          : `Based on ${score.snapshot_count} snapshots. Measures momentum, not code quality.`
      }
    >
      <span>Viral {score.total_score}</span>
      {score.is_provisional && (
        <span className="text-[10px] uppercase tracking-wider opacity-80">(Prov.)</span>
      )}
    </div>
  );
}

const MAX_POINTS: Record<string, { label: string; max: number; barClass: string }> = {
  star_growth: { label: "Star Growth", max: 35, barClass: "bg-indigo-500" },
  fork_progression: { label: "Fork Progression", max: 20, barClass: "bg-cyan-500" },
  dev_activity: { label: "Dev Activity", max: 20, barClass: "bg-emerald-500" },
  community_signals: { label: "Community Signals", max: 15, barClass: "bg-amber-500" },
  consistency: { label: "Consistency", max: 10, barClass: "bg-violet-500" },
};

export function ViralScorePanel({ score }: Props) {
  if (!score) return null;

  return (
    <div className="glass-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">
            Viral Score Breakdown ({score.total_score}/100)
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {score.is_provisional
              ? "Provisional score — sync again later to measure true growth across snapshots."
              : `Measured across ${score.snapshot_count} snapshots.`}{" "}
            Popularity signals only, not code quality.
          </p>
        </div>
        <ViralScoreBadge score={score} />
      </div>

      <div className="space-y-2.5">
        {Object.entries(MAX_POINTS).map(([key, meta]) => {
          const val = score.breakdown[key as keyof typeof score.breakdown] ?? 0;
          const pct = Math.max(0, Math.min(100, (val / meta.max) * 100));
          return (
            <div key={key}>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-200 font-medium">{meta.label}</span>
                <span className="text-slate-400">
                  {val} / {meta.max}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div className={`h-full rounded-full ${meta.barClass}`} style={{ width: `${pct}%` }} />
              </div>
              {score.explanations[key] && (
                <p className="text-[11px] text-slate-500 mt-0.5">{score.explanations[key]}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

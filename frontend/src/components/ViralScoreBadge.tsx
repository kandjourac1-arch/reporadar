import type { ViralScoreResult } from "../types";

interface Props {
  score: ViralScoreResult | null;
}

export function ViralScoreBadge({ score }: Props) {
  if (!score) return null;

  const tone =
    score.total_score >= 75
      ? {
          text: "text-accent",
          dot: "bg-accent",
          border: "border-accent/40",
        }
      : score.total_score >= 45
      ? {
          text: "text-ink",
          dot: "bg-ink",
          border: "border-rule-strong",
        }
      : {
          text: "text-ink-muted",
          dot: "bg-ink-muted",
          border: "border-rule",
        };

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 border bg-canvas rounded-[2px] font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0 ${tone.border} ${tone.text}`}
      title={
        score.is_provisional
          ? "Provisional score (fewer than 2 historical snapshots). Measures momentum, not code quality."
          : `Based on ${score.snapshot_count} snapshots. Measures momentum, not code quality.`
      }
    >
      <span className={`w-1.5 h-1.5 inline-block shrink-0 ${tone.dot}`} />
      <span className="font-medium">{score.total_score}</span>
      {score.is_provisional && (
        <span className="text-[9px] uppercase tracking-[0.08em] opacity-70">prov</span>
      )}
    </div>
  );
}

const MAX_POINTS: Record<string, { label: string; max: number; barClass: string }> = {
  star_growth: { label: "Star Growth", max: 35, barClass: "bg-accent" },
  fork_progression: { label: "Fork Progression", max: 20, barClass: "bg-ink" },
  dev_activity: { label: "Dev Activity", max: 20, barClass: "bg-ink-secondary" },
  community_signals: { label: "Community Signals", max: 15, barClass: "bg-ink-muted" },
  consistency: { label: "Consistency", max: 10, barClass: "bg-rule-strong" },
};

export function ViralScorePanel({ score }: Props) {
  if (!score) return null;

  return (
    <div className="panel p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-rule">
        <div className="space-y-1">
          <h3 className="eyebrow">
            Viral Score Breakdown · {score.total_score}/100
          </h3>
          <p className="text-xs text-ink-secondary">
            {score.is_provisional
              ? "Provisional score — sync again later to measure true growth across snapshots."
              : `Measured across ${score.snapshot_count} snapshots.`}{" "}
            Momentum signals only, not code quality.
          </p>
        </div>
        <ViralScoreBadge score={score} />
      </div>

      <div className="space-y-3.5">
        {Object.entries(MAX_POINTS).map(([key, meta]) => {
          const val = score.breakdown[key as keyof typeof score.breakdown] ?? 0;
          const pct = Math.max(0, Math.min(100, (val / meta.max) * 100));
          return (
            <div key={key} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink font-medium">{meta.label}</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {val} / {meta.max}
                </span>
              </div>
              <div className="h-[3px] bg-subtle overflow-hidden">
                <div className={`h-full ${meta.barClass}`} style={{ width: `${pct}%` }} />
              </div>
              {score.explanations[key] && (
                <p className="font-mono text-[10px] text-ink-muted">{score.explanations[key]}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

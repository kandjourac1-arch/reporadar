import { Flame } from "lucide-react";
import type { ViralScoreResult } from "../types";

interface Props {
  score: ViralScoreResult | null;
  size?: "sm" | "lg";
}

const RADIUS = 15.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function scoreTone(total: number) {
  if (total >= 75) {
    return {
      text: "text-accent",
      soft: "border-accent/25 bg-accent/[0.08]",
      label: "High momentum",
    };
  }
  if (total >= 45) {
    return {
      text: "text-success",
      soft: "border-success/25 bg-success/[0.08]",
      label: "Building",
    };
  }
  return {
    text: "text-warn",
    soft: "border-warn/25 bg-warn/[0.08]",
    label: "Early signal",
  };
}

/** Circular momentum gauge — a compact, Apple-Watch-ring inspired score badge. */
export function ViralScoreBadge({ score, size = "sm" }: Props) {
  if (!score) return null;

  const total = Math.max(0, Math.min(100, score.total_score));
  const tone = scoreTone(total);
  const dashOffset = CIRCUMFERENCE * (1 - total / 100);
  const ringSize = size === "lg" ? "h-14 w-14" : "h-10 w-10";
  const description = score.is_provisional
    ? "Provisional score (less than 24 h of history). Measures momentum, not code quality."
    : `Based on ${score.snapshot_count} snapshots. Measures momentum, not code quality.`;

  return (
    <div
      className={`inline-flex shrink-0 items-center gap-2 rounded-full border border-rule/70 bg-canvas/45 py-1 pl-1 pr-2.5 backdrop-blur-md ${tone.soft}`}
      title={description}
    >
      <span className={`relative grid place-items-center ${ringSize}`}>
        <svg
          viewBox="0 0 40 40"
          className={`${ringSize} -rotate-90 ${tone.text}`}
          aria-hidden="true"
        >
          <circle
            cx="20"
            cy="20"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.16"
            strokeWidth="3.4"
          />
          <circle
            cx="20"
            cy="20"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            style={{ transition: "stroke-dashoffset 700ms cubic-bezier(0.22, 1, 0.36, 1)" }}
          />
        </svg>
        <span
          className={`absolute inset-0 grid place-items-center font-semibold tabular-nums text-ink ${
            size === "lg" ? "text-[15px]" : "text-[11px]"
          }`}
        >
          {Math.round(total)}
        </span>
      </span>
      <span className="flex flex-col leading-none">
        <span className={`font-semibold leading-none text-ink ${size === "lg" ? "text-[13px]" : "text-[11px]"}`}>
          Viral
        </span>
        <span className="mt-1 text-[9.5px] font-medium leading-none text-ink-muted">
          {score.is_provisional ? "Provisional" : "Momentum"}
        </span>
      </span>
    </div>
  );
}

const MAX_POINTS: Record<
  string,
  { label: string; max: number; barClass: string }
> = {
  star_growth: { label: "Star growth", max: 35, barClass: "bg-accent" },
  fork_progression: { label: "Fork progression", max: 20, barClass: "bg-teal" },
  dev_activity: { label: "Developer activity", max: 20, barClass: "bg-violet" },
  community_signals: { label: "Community signals", max: 15, barClass: "bg-success" },
  relative_growth: { label: "Growth for its size", max: 10, barClass: "bg-warn" },
};

/** Detailed score breakdown with a large headline figure and rounded meters. */
export function ViralScorePanel({ score }: Props) {
  if (!score) return null;

  const total = Math.max(0, Math.min(100, score.total_score));
  const tone = scoreTone(total);

  return (
    <div className="panel flex h-full flex-col gap-6 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-[11px] border border-accent/25 bg-accent/[0.12] text-accent">
              <Flame className="h-4 w-4" strokeWidth={1.8} />
            </span>
            <h3 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-ink">
              Viral Score
            </h3>
          </div>
          <p className="max-w-sm text-[12.5px] leading-relaxed text-ink-secondary">
            {score.is_provisional
              ? "Provisional score — estimated from the average since creation. Sync again after 24 h to measure real growth."
              : `Measured across ${score.snapshot_count} snapshots.`}{" "}
            Momentum signals only, never a proxy for code quality.
          </p>
        </div>
        <ViralScoreBadge score={score} />
      </div>

      <div className="rounded-2xl border border-rule/60 bg-subtle/30 p-4">
        <div className="flex items-end justify-between gap-4">
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[46px] font-semibold leading-none tracking-[-0.055em] text-ink tabular-nums">
              {Math.round(total)}
            </span>
            <span className="text-[13px] font-medium text-ink-muted">/ 100</span>
          </div>
          <span className={`chip ${tone.soft} ${tone.text}`}>{tone.label}</span>
        </div>
        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-ink-muted/15">
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent via-teal to-violet transition-[width] duration-700 ease-out"
            style={{ width: `${total}%` }}
          />
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[10.5px] font-medium text-ink-muted">
          <span>0</span>
          <span>Momentum index</span>
          <span>100</span>
        </div>
      </div>

      <div className="space-y-4">
        {Object.entries(MAX_POINTS).map(([key, meta]) => {
          const val = score.breakdown[key as keyof typeof score.breakdown] ?? 0;
          const pct = Math.max(0, Math.min(100, (val / meta.max) * 100));
          return (
            <div key={key} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-[12.5px]">
                <span className="font-medium text-ink">{meta.label}</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {val} / {meta.max}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-muted/15">
                <div
                  className={`h-full rounded-full ${meta.barClass} transition-[width] duration-700 ease-out`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              {score.explanations[key] && (
                <p className="text-[11px] leading-relaxed text-ink-muted">
                  {score.explanations[key]}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

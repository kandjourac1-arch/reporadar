import type { ReactNode } from "react";
import { Activity } from "lucide-react";

interface Props {
  label: string;
  value: string | number;
  sub?: string;
  icon?: ReactNode;
  tint?: "blue" | "violet" | "teal" | "green" | "orange" | "pink";
}

const TINTS: Record<
  NonNullable<Props["tint"]>,
  { tile: string; glow: string }
> = {
  blue: {
    tile: "border-accent/25 bg-accent/[0.14] text-accent",
    glow: "bg-accent/25",
  },
  violet: {
    tile: "border-violet/25 bg-violet/[0.14] text-violet",
    glow: "bg-violet/25",
  },
  teal: {
    tile: "border-teal/25 bg-teal/[0.14] text-teal",
    glow: "bg-teal/25",
  },
  green: {
    tile: "border-success/25 bg-success/[0.14] text-success",
    glow: "bg-success/25",
  },
  orange: {
    tile: "border-warn/25 bg-warn/[0.14] text-warn",
    glow: "bg-warn/25",
  },
  pink: {
    tile: "border-pink/25 bg-pink/[0.14] text-pink",
    glow: "bg-pink/25",
  },
};

/** Glassy KPI tile with a tinted icon capsule and a soft ambient glow. */
export function StatCard({ label, value, sub, icon, tint = "blue" }: Props) {
  const tone = TINTS[tint];
  return (
    <div className="panel panel-hover group relative overflow-hidden p-5">
      <div
        className={`pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full opacity-60 blur-3xl transition-opacity duration-500 group-hover:opacity-90 ${tone.glow}`}
        aria-hidden="true"
      />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12.5px] font-medium text-ink-secondary">{label}</p>
          <p className="mt-3 font-display text-[36px] font-semibold leading-none tracking-[-0.05em] text-ink tabular-nums">
            {value}
          </p>
        </div>
        <span
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-[13px] border ${tone.tile}`}
        >
          {icon ?? <Activity className="h-[18px] w-[18px]" strokeWidth={1.8} />}
        </span>
      </div>
      <p className="relative mt-3 truncate text-[11.5px] font-medium text-ink-muted">
        {sub || "—"}
      </p>
    </div>
  );
}

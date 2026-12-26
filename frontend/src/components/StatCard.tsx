import type { ReactNode } from "react";

interface Props {
  label: string;
  value: string | number;
  icon?: ReactNode;
  sub?: string;
}

export function StatCard({ label, value, sub }: Props) {
  return (
    <div className="group py-5 px-1 sm:px-5 first:sm:pl-0 last:sm:pr-0 flex flex-col justify-between gap-2 min-w-0">
      <p className="eyebrow flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-accent/70" />{label}</p>
      <p className="font-display text-[38px] md:text-[46px] leading-none font-semibold tracking-[-0.045em] text-ink tabular-nums">
        {value}
      </p>
      <p className="font-mono text-[11px] text-ink-muted min-h-[16px] truncate">
        {sub || "—"}
      </p>
    </div>
  );
}

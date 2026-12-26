import type { ReactNode } from "react";

interface Props {
  index: string;
  section: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ index, section, title, description, actions }: Props) {
  return (
    <header className="page-header pb-7 border-b border-rule flex flex-col sm:flex-row sm:items-end justify-between gap-5">
      <div className="space-y-1.5 min-w-0">
        <div className="inline-flex items-center gap-2 rounded-full border border-rule bg-surface/60 px-2.5 py-1 eyebrow">
          <span className="tabular-nums text-accent">{index}</span>
          <span className="text-rule-strong/40">/</span>
          <span>{section}</span>
        </div>
        <h1 className="font-display text-[32px] md:text-[40px] font-semibold leading-[1.05] tracking-[-0.035em] text-ink">
          {title}
        </h1>
        {description && <p className="text-[13px] leading-relaxed text-ink-secondary max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </header>
  );
}

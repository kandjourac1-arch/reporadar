import type { ReactNode } from "react";

interface Props {
  index?: string;
  section: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
}

/**
 * Apple-like page header: a small colored section label, a large tight display
 * title, one concise supporting line, and actions aligned to the baseline.
 */
export function PageHeader({ index, section, title, description, actions, badge }: Props) {
  return (
    <header className="page-header flex flex-col gap-5 pb-1 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0 max-w-3xl space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.11em] text-accent">
            <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_12px_rgb(var(--rr-accent-rgb)/0.9)]" />
            {section}
          </span>
          {index && (
            <>
              <span className="h-3 w-px bg-rule" aria-hidden="true" />
              <span className="text-[11px] font-medium tabular-nums text-ink-muted">
                {index} / 10
              </span>
            </>
          )}
          {badge}
        </div>
        <h1 className="text-balance font-display text-[34px] font-semibold leading-[1.04] tracking-[-0.045em] text-ink sm:text-[42px] md:text-[48px]">
          {title}
        </h1>
        {description && (
          <div className="max-w-2xl text-[14px] leading-relaxed text-ink-secondary">
            {description}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 lg:pb-0.5">{actions}</div>
      )}
    </header>
  );
}

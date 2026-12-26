import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  className?: string;
}

/** Small iOS-style switch with an accessible role="switch". */
export function Toggle({ checked, onChange, label, description, className = "" }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`toggle-root ${className}`}
    >
      <span className="toggle-track" data-checked={checked} aria-hidden="true">
        <span className="toggle-knob" />
      </span>
      {(label || description) && (
        <span className="min-w-0 leading-tight">
          {label && <span className="block text-[12.5px] font-medium text-ink">{label}</span>}
          {description && (
            <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">{description}</span>
          )}
        </span>
      )}
    </button>
  );
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string;
  tone?: "accent" | "violet" | "teal" | "success";
}

const EMPTY_TONES: Record<NonNullable<EmptyStateProps["tone"]>, string> = {
  accent: "from-accent/25 to-accent/5 text-accent border-accent/20",
  violet: "from-violet/25 to-violet/5 text-violet border-violet/20",
  teal: "from-teal/25 to-teal/5 text-teal border-teal/20",
  success: "from-success/25 to-success/5 text-success border-success/20",
};

/** Friendly empty state used across pages. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  className = "",
  tone = "accent",
}: EmptyStateProps) {
  return (
    <div
      className={`panel flex flex-col items-center justify-center px-6 py-14 text-center ${className}`}
    >
      <div
        className={`mb-5 grid h-16 w-16 place-items-center rounded-[22px] border bg-gradient-to-br ${EMPTY_TONES[tone]}`}
      >
        <Icon className="h-7 w-7" strokeWidth={1.6} />
      </div>
      <h3 className="font-display text-[22px] font-semibold tracking-[-0.03em] text-ink">
        {title}
      </h3>
      {description && (
        <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-ink-secondary">
          {description}
        </p>
      )}
      {(action || secondaryAction) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

interface SectionHeadingProps {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
}

/** Lightweight heading row for content sections. */
export function SectionHeading({ title, subtitle, action, className = "" }: SectionHeadingProps) {
  return (
    <div className={`flex flex-wrap items-end justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.03em] text-ink">
          {title}
        </h2>
        {subtitle && (
          <p className="mt-1 text-[12.5px] leading-relaxed text-ink-secondary">{subtitle}</p>
        )}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

/** Soft skeleton placeholder block. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

/** Skeleton grid matching the repository card layout. */
export function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      role="status"
      aria-label="Loading repositories"
    >
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="panel flex min-h-[270px] flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <Skeleton className="h-11 w-11 rounded-[14px]" />
              <div className="space-y-2">
                <Skeleton className="h-2.5 w-20" />
                <Skeleton className="h-4 w-32" />
              </div>
            </div>
            <Skeleton className="h-9 w-24 rounded-full" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
          <div className="mt-auto flex items-center gap-2">
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-6 w-16 rounded-full" />
          </div>
          <div className="flex items-center justify-between border-t border-rule/60 pt-4">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-7 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Small colored status dot. */
export function StatusDot({
  tone = "success",
  pulse = false,
  className = "",
}: {
  tone?: "success" | "accent" | "warn" | "danger" | "muted";
  pulse?: boolean;
  className?: string;
}) {
  const tones: Record<string, string> = {
    success: "bg-success text-success",
    accent: "bg-accent text-accent",
    warn: "bg-warn text-warn",
    danger: "bg-danger text-danger",
    muted: "bg-ink-muted text-ink-muted",
  };
  return (
    <span className={`relative inline-flex h-2 w-2 shrink-0 ${className}`}>
      {pulse && <span className={`pulse-ring absolute inset-0 rounded-full ${tones[tone]}`} />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${tones[tone]}`} />
    </span>
  );
}

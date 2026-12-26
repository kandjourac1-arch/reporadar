import { AlertTriangle, RotateCw } from "lucide-react";

interface Props {
  message: string;
  onRetry?: () => void;
}

export function ErrorBanner({ message, onRetry }: Props) {
  return (
    <div
      role="alert"
      className="border border-danger/30 border-l-2 border-l-danger bg-danger/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-ink"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 text-danger shrink-0" strokeWidth={1.5} />
        <span className="break-words">{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-danger/40 hover:border-danger bg-surface text-[11px] font-mono text-danger shrink-0 rounded-[2px] transition-colors"
        >
          <RotateCw className="w-3 h-3" strokeWidth={1.5} /> Retry
        </button>
      )}
    </div>
  );
}

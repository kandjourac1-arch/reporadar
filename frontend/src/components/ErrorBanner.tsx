import { AlertTriangle, RotateCw } from "lucide-react";

interface Props {
  message: string;
  onRetry?: () => void;
}

export function ErrorBanner({ message, onRetry }: Props) {
  return (
    <div
      role="alert"
      className="glass-card border-rose-500/40 bg-rose-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-sm text-rose-200"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
        <span className="break-words">{message}</span>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-xs font-medium shrink-0"
        >
          <RotateCw className="w-3 h-3" /> Retry
        </button>
      )}
    </div>
  );
}

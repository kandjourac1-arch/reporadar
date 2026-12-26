import { AlertTriangle, RotateCw } from "lucide-react";

interface Props {
  message: string;
  onRetry?: () => void;
}

export function ErrorBanner({ message, onRetry }: Props) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/25 bg-danger/[0.08] px-4 py-3 backdrop-blur-xl"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[10px] bg-danger/15 text-danger">
          <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
        <span className="break-words pt-1 text-[12.5px] leading-snug text-ink">{message}</span>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary min-h-0 px-3 py-1.5 text-xs">
          <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} /> Retry
        </button>
      )}
    </div>
  );
}

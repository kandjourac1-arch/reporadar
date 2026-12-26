import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";

interface Props {
  children: ReactNode;
  resetKey?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || "Unexpected rendering error.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("REPORADAR UI error:", error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: "" });
    }
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: "" });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="panel mx-auto max-w-xl space-y-4 border-danger/25 p-7 text-sm text-ink">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-[13px] border border-danger/25 bg-danger/10 text-danger">
              <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </span>
            <span className="font-display text-lg font-semibold tracking-[-0.02em]">
              Something went wrong while rendering this view.
            </span>
          </div>
          <p className="break-words rounded-xl border border-rule/70 bg-canvas/50 px-3.5 py-3 font-mono text-[11.5px] text-ink-secondary">
            {this.state.message}
          </p>
          <button type="button" onClick={this.handleReset} className="btn-secondary">
            <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} /> Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

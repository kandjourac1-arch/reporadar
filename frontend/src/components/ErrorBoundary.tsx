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
        <div className="panel border-danger/40 border-l-2 border-l-danger p-6 space-y-3 text-sm text-ink">
          <div className="flex items-center gap-2 font-medium text-danger">
            <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
            <span>Something went wrong while rendering this view.</span>
          </div>
          <p className="font-mono text-xs text-ink-secondary break-words">{this.state.message}</p>
          <button
            type="button"
            onClick={this.handleReset}
            className="btn-secondary"
          >
            <RotateCw className="w-3.5 h-3.5" strokeWidth={1.5} /> Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

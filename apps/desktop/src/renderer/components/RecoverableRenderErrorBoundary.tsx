import React from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type BoundaryFallbackArgs = {
  error: Error | null;
  reset: () => void;
};

type Props = {
  boundaryId: string;
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
  resetKey?: string | number | boolean | null;
  onReset?: () => void;
  title: string;
  description?: string;
  retryLabel: string;
  fallback?: (args: BoundaryFallbackArgs) => React.ReactNode;
};

type State = {
  error: Error | null;
  resetKey: Props["resetKey"];
};

/**
 * Per-surface render error boundary: contains a crash to the wrapped region,
 * resets when `resetKey` changes (e.g. switching session/page), and lets the
 * user retry in place.
 *
 * Adapted from Orca `src/renderer/src/components/error-boundaries/RecoverableRenderErrorBoundary.tsx`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export class RecoverableRenderErrorBoundary extends React.Component<Props, State> {
  override state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) {
      return { error: null, resetKey: props.resetKey };
    }
    return null;
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error(
      `[${this.props.boundaryId}] render crash contained by boundary`,
      error,
      errorInfo,
    );
  }

  handleReset = (): void => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  override render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    if (this.props.fallback) {
      return this.props.fallback({ error: this.state.error, reset: this.handleReset });
    }

    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground",
          this.props.compact ? "min-h-9 py-2" : "h-full min-h-0 py-8",
          this.props.className,
        )}
        role="alert"
      >
        <div className="flex size-8 items-center justify-center rounded-full border border-destructive/25 bg-destructive/10 text-destructive">
          <AlertTriangle className="size-4" />
        </div>
        <div className="space-y-1">
          <div className="font-medium text-foreground">{this.props.title}</div>
          {this.props.description ? (
            <div className="max-w-md text-xs">{this.props.description}</div>
          ) : null}
        </div>
        <Button
          data-testid={`error-boundary-retry-${this.props.boundaryId}`}
          type="button"
          variant="outline"
          size="sm"
          onClick={this.handleReset}
        >
          <RotateCw className="size-3.5" />
          {this.props.retryLabel}
        </Button>
      </div>
    );
  }
}

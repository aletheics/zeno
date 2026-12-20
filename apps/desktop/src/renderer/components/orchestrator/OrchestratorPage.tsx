import { RefreshCw } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { t } from "@/lib/i18n.ts";
import { cn } from "@/lib/utils.ts";
import { useShellStore } from "../../store/shell-store.ts";
import { useOrchestratorStore } from "../../store/orchestrator-store.ts";

export function StatusPill({
  label,
  className,
}: {
  label: string;
  className?: string;
}): React.JSX.Element {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * Shared frame for orchestrator-backed pages (Home / Tasks / Agents / Reviews).
 * Refreshes from main on mount, shows loading/error state, and keeps the page
 * header chrome consistent with Orca's quiet monochrome layout.
 */
export function OrchestratorPage({
  title,
  subtitle,
  testId,
  children,
}: {
  title: string;
  subtitle?: string;
  testId: string;
  children: ReactNode;
}): React.JSX.Element {
  const locale = useShellStore((s) => s.locale);
  const loading = useOrchestratorStore((s) => s.loading);
  const error = useOrchestratorStore((s) => s.error);
  const refresh = useOrchestratorStore((s) => s.refresh);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden" data-testid={testId}>
      <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-foreground">{title}</h1>
          {subtitle ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void refresh()}
          disabled={loading}
          data-testid={`${testId}-refresh`}
        >
          {loading ? <LoadingSpinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
          {t(locale, "home.refresh")}
        </Button>
      </header>
      {error ? (
        <div
          role="alert"
          className="border-b border-destructive/30 bg-destructive/10 px-6 py-2 text-xs text-destructive"
          data-testid={`${testId}-error`}
        >
          {t(locale, "common.actionFailed", { message: error })}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
    </section>
  );
}

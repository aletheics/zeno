import * as React from "react";
import { Hourglass, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Spinner with a still reduced-motion state (hourglass) instead of a frozen
 * spinner. Adapted from Orca `src/renderer/src/components/ui/LoadingSpinner.tsx`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export function LoadingSpinner({ className }: { className?: string }): React.JSX.Element {
  const sized = className?.split(/\s+/).some((name) => /(^|:)(size|h|w)-/.test(name)) ?? false;
  return (
    <>
      <span
        aria-hidden="true"
        className={cn("inline-flex shrink-0 motion-reduce:hidden", className)}
      >
        <Loader2 className={cn("animate-spin", sized ? "block size-full" : "block")} />
      </span>
      <Hourglass
        aria-hidden="true"
        className={cn("inline-flex shrink-0 motion-safe:hidden", className)}
      />
    </>
  );
}

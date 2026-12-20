export type HostCrashCap = {
  /** Number of crashes inside the window that latches the host paused. */
  crashes: number;
  windowMs: number;
  message: string;
  onPause?: () => void;
  onResume?: () => void;
};

export class HostCrashLoopPausedError extends Error {
  readonly code = "ZENO_HOST_PAUSED";
  constructor(message: string) {
    super(message);
    this.name = "HostCrashLoopPausedError";
  }
}

/**
 * Sliding-window crash breaker for an agent host. Once the cap is reached the
 * host stays paused until the user explicitly retries — never auto-respawns in
 * a loop, and never moves agent work into the main process.
 *
 * Adapted from Orca `src/main/utility-worker-host/utility-worker-host-crash-loop.ts`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export class HostCrashLoop {
  private crashes: number[] = [];
  private paused = false;

  constructor(
    private readonly cap: HostCrashCap,
    private readonly now: () => number = Date.now,
  ) {}

  get pauseMessage(): string | null {
    return this.paused ? this.cap.message : null;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  throwIfPaused(): void {
    if (this.paused) {
      throw new HostCrashLoopPausedError(this.cap.message);
    }
  }

  record(): void {
    if (this.paused) return;
    const timestamp = this.now();
    this.crashes = this.crashes.filter((at) => timestamp - at < this.cap.windowMs);
    this.crashes.push(timestamp);
    if (this.crashes.length >= this.cap.crashes) {
      this.paused = true;
      this.cap.onPause?.();
    }
  }

  retry(): void {
    if (!this.paused) return;
    this.paused = false;
    this.crashes = [];
    this.cap.onResume?.();
  }
}

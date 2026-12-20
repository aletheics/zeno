import { describe, expect, it, vi } from "vite-plus/test";
import { HostCrashLoop, HostCrashLoopPausedError } from "./crash-loop.ts";

describe("HostCrashLoop", () => {
  it("pauses after the crash cap inside the window and stays paused", () => {
    let now = 1_000;
    const onPause = vi.fn();
    const onResume = vi.fn();
    const loop = new HostCrashLoop(
      { crashes: 3, windowMs: 60_000, message: "host paused", onPause, onResume },
      () => now,
    );

    loop.record();
    now += 1_000;
    loop.record();
    expect(loop.isPaused).toBe(false);
    now += 1_000;
    loop.record();

    expect(loop.isPaused).toBe(true);
    expect(loop.pauseMessage).toBe("host paused");
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(() => loop.throwIfPaused()).toThrow(HostCrashLoopPausedError);

    // Time passing does not unpause; only an explicit retry does.
    now += 10 * 60_000;
    loop.record();
    expect(loop.isPaused).toBe(true);
  });

  it("drops crashes outside the sliding window", () => {
    let now = 0;
    const loop = new HostCrashLoop({ crashes: 2, windowMs: 1_000, message: "paused" }, () => now);
    loop.record();
    now = 2_000;
    loop.record();
    expect(loop.isPaused).toBe(false);
  });

  it("clears history on retry", () => {
    const onResume = vi.fn();
    let now = 0;
    const loop = new HostCrashLoop(
      { crashes: 1, windowMs: 1_000, message: "paused", onResume },
      () => now,
    );
    loop.record();
    expect(loop.isPaused).toBe(true);

    loop.retry();
    expect(loop.isPaused).toBe(false);
    expect(loop.pauseMessage).toBeNull();
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(() => loop.throwIfPaused()).not.toThrow();

    loop.record();
    expect(loop.isPaused).toBe(true);
  });
});

import { describe, expect, it, vi } from "vite-plus/test";
import { importWithRetry, isLazyChunkLoadError, LazyChunkLoadError } from "./lazy-with-retry.ts";

describe("importWithRetry", () => {
  it("returns on the first successful import", async () => {
    const factory = vi.fn(async () => "module");
    await expect(importWithRetry(factory, { retries: 2, baseDelayMs: 0 })).resolves.toBe("module");
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("retries transient failures with backoff and succeeds", async () => {
    let attempts = 0;
    const factory = async () => {
      attempts += 1;
      if (attempts < 3) throw new Error(`chunk failed ${attempts}`);
      return "loaded";
    };
    await expect(importWithRetry(factory, { retries: 2, baseDelayMs: 0 })).resolves.toBe("loaded");
    expect(attempts).toBe(3);
  });

  it("wraps persistent failures in LazyChunkLoadError with the last cause", async () => {
    const last = new Error("still offline");
    let attempts = 0;
    const factory = async () => {
      attempts += 1;
      throw attempts === 3 ? last : new Error("earlier");
    };
    const error = await importWithRetry(factory, { retries: 2, baseDelayMs: 0 }).catch((e) => e);
    expect(error).toBeInstanceOf(LazyChunkLoadError);
    expect(isLazyChunkLoadError(error)).toBe(true);
    expect((error as LazyChunkLoadError).cause).toBe(last);
    expect(attempts).toBe(3);
  });
});

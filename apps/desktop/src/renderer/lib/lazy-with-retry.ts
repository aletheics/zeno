import { lazy, type ComponentType, type LazyExoticComponent } from "react";

export class LazyChunkLoadError extends Error {
  constructor(cause: unknown) {
    super("Lazy chunk load failed after retries");
    this.name = "LazyChunkLoadError";
    this.cause = cause;
  }
}

export function isLazyChunkLoadError(error: unknown): error is LazyChunkLoadError {
  return error instanceof LazyChunkLoadError;
}

const DEFAULT_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 250;

const wait = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));

export interface ImportRetryOptions {
  retries?: number;
  baseDelayMs?: number;
}

/** Retry a dynamic import with exponential backoff before surfacing LazyChunkLoadError. */
export async function importWithRetry<T>(
  factory: () => Promise<T>,
  options: ImportRetryOptions = {},
): Promise<T> {
  const retries = options.retries ?? DEFAULT_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await factory();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await wait(baseDelayMs * 2 ** attempt);
      }
    }
  }
  throw new LazyChunkLoadError(lastError);
}

type AnyComponent = ComponentType<any>;

/**
 * React.lazy wrapper that retries transient chunk load failures.
 * Adapted from Orca `src/renderer/src/app-shell/startup/lazy-with-retry.ts`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export function lazyWithRetry<T extends AnyComponent>(
  factory: () => Promise<{ default: T }>,
  options: ImportRetryOptions = {},
): LazyExoticComponent<T> {
  return lazy(() => importWithRetry(factory, options));
}

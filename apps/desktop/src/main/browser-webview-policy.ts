/**
 * Security policy for embedded browser guests (`<webview>`).
 * Only web URLs and the initial blank page may attach; everything else is
 * rejected before Electron creates the guest. Adapted from Orca's
 * `main-window-webview-security.ts` / browser host policy model
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export function isAllowedBrowserWebviewUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed === "about:blank") return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function shouldAllowWebviewAttach(src: unknown): boolean {
  return typeof src === "string" && isAllowedBrowserWebviewUrl(src);
}

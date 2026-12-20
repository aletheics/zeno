export const BROWSER_BLANK_URL = "about:blank";

const LOCAL_ADDRESS_PATTERN =
  /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#].*)?$/i;
const DOMAIN_LIKE_PATTERN = /^[^\s]+\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i;

/**
 * Turn an address-bar input into a navigable http(s) URL.
 * Returns null for disallowed schemes (file:, javascript:, data:, …).
 * Bare domains navigate (https, or http for local addresses); other text searches.
 */
export function normalizeBrowserInput(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (input === BROWSER_BLANK_URL) return input;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(input) && !LOCAL_ADDRESS_PATTERN.test(input)) {
    try {
      const parsed = new URL(input);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
      return null;
    } catch {
      return null;
    }
  }
  try {
    if (LOCAL_ADDRESS_PATTERN.test(input)) {
      return new URL(`http://${input}`).toString();
    }
    if (DOMAIN_LIKE_PATTERN.test(input)) {
      return new URL(`https://${input}`).toString();
    }
  } catch {
    return null;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(input)}`;
}

/** Text shown in the address bar for the current page. */
export function displayBrowserUrl(url: string): string {
  return !url || url === BROWSER_BLANK_URL ? "" : url;
}

export function isHttpBrowserUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

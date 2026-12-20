import { describe, expect, it } from "vite-plus/test";
import {
  BROWSER_BLANK_URL,
  displayBrowserUrl,
  isHttpBrowserUrl,
  normalizeBrowserInput,
} from "./browser-url.ts";

describe("browser URL normalization", () => {
  it("keeps http(s) URLs and navigates bare domains with https", () => {
    expect(normalizeBrowserInput("https://example.com/docs")).toBe("https://example.com/docs");
    expect(normalizeBrowserInput("http://localhost:3000/app")).toBe("http://localhost:3000/app");
    expect(normalizeBrowserInput("example.com")).toBe("https://example.com/");
    expect(normalizeBrowserInput("example.com/path?q=1")).toBe("https://example.com/path?q=1");
  });

  it("uses http for local addresses and searches plain text", () => {
    expect(normalizeBrowserInput("localhost:5173")).toBe("http://localhost:5173/");
    expect(normalizeBrowserInput("127.0.0.1:8080/health")).toBe("http://127.0.0.1:8080/health");
    expect(normalizeBrowserInput("zeno multi agent")).toBe(
      "https://www.google.com/search?q=zeno%20multi%20agent",
    );
  });

  it("rejects dangerous or unsupported schemes and empty input", () => {
    for (const input of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,hi",
      "chrome://settings",
      "",
      "   ",
    ]) {
      expect(normalizeBrowserInput(input)).toBeNull();
    }
    expect(normalizeBrowserInput("about:blank")).toBe(BROWSER_BLANK_URL);
  });

  it("formats the address bar and checks http(s)", () => {
    expect(displayBrowserUrl(BROWSER_BLANK_URL)).toBe("");
    expect(displayBrowserUrl("https://example.com")).toBe("https://example.com");
    expect(isHttpBrowserUrl("https://example.com")).toBe(true);
    expect(isHttpBrowserUrl("file:///tmp/a")).toBe(false);
  });
});

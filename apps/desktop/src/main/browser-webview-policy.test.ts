import { describe, expect, it } from "vite-plus/test";
import { isAllowedBrowserWebviewUrl, shouldAllowWebviewAttach } from "./browser-webview-policy.ts";

describe("browser webview policy", () => {
  it("allows http(s) and about:blank", () => {
    expect(isAllowedBrowserWebviewUrl("https://example.com")).toBe(true);
    expect(isAllowedBrowserWebviewUrl("http://localhost:3000/path?x=1")).toBe(true);
    expect(isAllowedBrowserWebviewUrl("about:blank")).toBe(true);
    expect(shouldAllowWebviewAttach("https://example.com")).toBe(true);
  });

  it("rejects file, javascript, data, custom schemes and malformed URLs", () => {
    for (const url of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "zeno://settings",
      "chrome://settings",
      "mailto:a@b.com",
      "not a url",
      "",
    ]) {
      expect(isAllowedBrowserWebviewUrl(url)).toBe(false);
    }
    expect(shouldAllowWebviewAttach(undefined)).toBe(false);
    expect(shouldAllowWebviewAttach(42)).toBe(false);
  });
});

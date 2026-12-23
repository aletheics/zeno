import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  loadDesktopPrefs,
  normalizeAppScale,
  normalizePetPrefs,
  normalizeRecentPathKey,
  saveDesktopPrefs,
} from "./desktop-prefs.ts";

const electronPaths = vi.hoisted(() => ({ userData: "" }));
vi.mock("electron", () => ({ app: { getPath: () => electronPaths.userData } }));

afterEach(() => {
  if (electronPaths.userData) rmSync(electronPaths.userData, { recursive: true, force: true });
  electronPaths.userData = "";
});

describe("desktop preferences", () => {
  it("removes missing workspaces while preserving unrelated preferences", () => {
    electronPaths.userData = mkdtempSync(join(tmpdir(), "zeno-prefs-"));
    const missing = join(electronPaths.userData, "missing");
    saveDesktopPrefs({
      recentWorkspaces: [missing, missing],
      lastWorkspace: missing,
      appScale: 120,
    });
    const prefs = loadDesktopPrefs();
    expect(prefs).toMatchObject({ recentWorkspaces: [], appScale: 120 });
    expect(prefs.lastWorkspace).toBeUndefined();
  });

  it("normalizes stored scale, paths and pet preferences", () => {
    expect(normalizeAppScale(500)).toBe(150);
    expect(normalizeAppScale(Number.NaN)).toBe(100);
    expect(normalizeRecentPathKey("C:\\project\\")).toBe("C:/project");
    expect(normalizePetPrefs({ enabled: true, x: 2.4, y: 3.6 })).toMatchObject({
      enabled: true,
      visible: false,
      x: 2,
      y: 4,
    });
  });
});

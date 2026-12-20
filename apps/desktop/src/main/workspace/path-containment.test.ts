import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  isDescendantOrEqual,
  isStrictDescendant,
  isValidGitRelativePath,
  resolvePathWithinRoot,
  resolveRealPathWithinRoot,
} from "./path-containment.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "zeno-path-containment-"));
  tempDirs.push(dir);
  return dir;
}

describe("path containment", () => {
  it("accepts equal and descendant paths and rejects siblings and traversal", () => {
    const root = resolve("/tmp/repo");
    expect(isDescendantOrEqual(root, resolve("/tmp/repo"))).toBe(true);
    expect(isDescendantOrEqual(root, resolve("/tmp/repo/src/a.ts"))).toBe(true);
    expect(isDescendantOrEqual(root, resolve("/tmp/repo-other/a.ts"))).toBe(false);
    expect(isDescendantOrEqual(root, resolve("/tmp/repo/../secret"))).toBe(false);
    expect(isStrictDescendant(root, resolve("/tmp/repo"))).toBe(false);
    expect(isStrictDescendant(root, resolve("/tmp/repo/src/a.ts"))).toBe(true);
    expect(isDescendantOrEqual("", root)).toBe(false);
  });

  it("resolves relative candidates inside the root and rejects escapes", () => {
    const root = resolve("/tmp/repo");
    expect(resolvePathWithinRoot(root, "src/../src/a.ts")).toBe(resolve("/tmp/repo/src/a.ts"));
    expect(resolvePathWithinRoot(root, "../outside.txt")).toBeNull();
    expect(resolvePathWithinRoot(root, "")).toBeNull();
  });

  it("uses realpath so existing paths under the root resolve safely", () => {
    const root = tempRoot();
    const file = join(root, "src", "a.ts");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(file, "x");
    expect(resolveRealPathWithinRoot(root, file)).toBe(file);
    expect(resolveRealPathWithinRoot(root, join(root, "missing.ts"))).toBeNull();
  });

  it("validates repo-relative git paths", () => {
    expect(isValidGitRelativePath("src/app.ts")).toBe(true);
    expect(isValidGitRelativePath("src\\win.ts")).toBe(true);
    expect(isValidGitRelativePath("../outside.ts")).toBe(false);
    expect(isValidGitRelativePath("/etc/passwd")).toBe(false);
    expect(isValidGitRelativePath("C:/repo/a.ts")).toBe(false);
    expect(isValidGitRelativePath(".git/config")).toBe(false);
    expect(isValidGitRelativePath("src//a.ts")).toBe(false);
    expect(isValidGitRelativePath("")).toBe(false);
  });
});

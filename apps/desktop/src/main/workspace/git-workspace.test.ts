import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { readGitContext, resolveWorkspaceCwd } from "./git-workspace.ts";

vi.mock("electron", () => ({ app: {} }));

let workspace: string | undefined;
afterEach(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
  workspace = undefined;
});

describe("Git workspace context", () => {
  it("reads the branch and root of a primary worktree", () => {
    workspace = mkdtempSync(join(tmpdir(), "zeno-git-context-"));
    mkdirSync(join(workspace, ".git"));
    writeFileSync(join(workspace, ".git", "HEAD"), "ref: refs/heads/main\n");
    expect(readGitContext(workspace)).toMatchObject({
      branch: "main",
      isMainWorktree: true,
      mainWorktreePath: workspace,
      worktreePath: workspace,
    });
    expect(resolveWorkspaceCwd(undefined, workspace)).toBe(workspace);
  });
});

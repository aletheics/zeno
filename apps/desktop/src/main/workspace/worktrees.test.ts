import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createTaskWorktree, removeTaskWorktree, sanitizeBranchSlug } from "./worktrees.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempRepo(): { root: string; repo: string; worktrees: string } {
  const root = mkdtempSync(join(tmpdir(), "zeno-worktree-"));
  tempDirs.push(root);
  const repo = join(root, "repo");
  const worktrees = join(root, "worktrees");
  mkdirSync(repo, { recursive: true });
  const git = (args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  git(["init"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Zeno Test"]);
  writeFileSync(join(repo, "README.md"), "hello\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  return { root, repo, worktrees };
}

function gitLines(cwd: string, args: string[]): string[] {
  return execFileSync("git", args, { cwd, encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

describe("task worktrees", () => {
  it("sanitizes branch slugs safely", () => {
    expect(sanitizeBranchSlug("Fix Login Bug!")).toBe("fix-login-bug");
    expect(sanitizeBranchSlug("***")).toBe("task");
    expect(sanitizeBranchSlug("a".repeat(80), 10)).toBe("aaaaaaaaaa");
    expect(sanitizeBranchSlug("Café / déjà vu")).toBe("cafe-deja-vu");
  });

  it("creates a linked worktree on a new branch and removes it cleanly", async () => {
    const { repo, worktrees } = createTempRepo();
    const created = await createTaskWorktree({
      repoCwd: repo,
      rootDir: worktrees,
      taskId: "task-12345678",
      taskTitle: "Add Login Page",
    });
    expect(created.branch.startsWith("zeno/add-login-page-")).toBe(true);
    expect(existsSync(join(created.path, ".git"))).toBe(true);
    expect(existsSync(join(created.path, "README.md"))).toBe(true);
    expect(created.baseCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(
      gitLines(repo, ["branch", "--list", created.branch]).map((line) =>
        line.replace(/^[*+]\s+/, ""),
      ),
    ).toEqual([created.branch]);

    // The worktree has its own working tree: edits do not touch the main repo.
    writeFileSync(join(created.path, "new-file.txt"), "work\n");
    expect(existsSync(join(repo, "new-file.txt"))).toBe(false);

    await removeTaskWorktree({ repoCwd: repo, path: created.path, branch: created.branch });
    expect(existsSync(created.path)).toBe(false);
    expect(gitLines(repo, ["branch", "--list", created.branch])).toEqual([]);
  });

  it("never creates two worktrees on the same branch and rejects a bad repo", async () => {
    const { repo, worktrees } = createTempRepo();
    const first = await createTaskWorktree({
      repoCwd: repo,
      rootDir: worktrees,
      taskId: "task-1",
      taskTitle: "Same title",
    });
    const second = await createTaskWorktree({
      repoCwd: repo,
      rootDir: worktrees,
      taskId: "task-1",
      taskTitle: "Same title",
    });
    expect(second.branch).not.toBe(first.branch);
    expect(second.path).not.toBe(first.path);

    const notRepo = join(tempDirs[0]!, "not-a-repo");
    mkdirSync(notRepo, { recursive: true });
    await expect(
      createTaskWorktree({
        repoCwd: notRepo,
        rootDir: join(notRepo, "worktrees"),
        taskId: "t",
        taskTitle: "x",
      }),
    ).rejects.toThrow();
  });
});

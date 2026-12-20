import { existsSync, mkdirSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runGit } from "../git-ops.ts";
import { resolvePathWithinRoot } from "./path-containment.ts";

/** Git/Windows-safe branch segment: lowercase ascii letters, digits and hyphens. */
export function sanitizeBranchSlug(raw: string, maxLength = 40): string {
  const slug = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug || "task";
}

function isLinkedWorktree(dir: string): boolean {
  try {
    const gitEntry = join(dir, ".git");
    if (!lstatSync(gitEntry).isFile()) return false;
    return /^gitdir:\s*/m.test(readFileSync(gitEntry, "utf8"));
  } catch {
    return false;
  }
}

async function branchExists(repoCwd: string, branch: string): Promise<boolean> {
  try {
    await runGit(repoCwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

export interface CreateTaskWorktreeInput {
  repoCwd: string;
  /** Directory that will hold task worktrees (e.g. Documents/Zeno/worktrees/<repo>). */
  rootDir: string;
  taskId: string;
  taskTitle: string;
  branchPrefix?: string;
  baseRef?: string;
}

export interface CreatedTaskWorktree {
  path: string;
  branch: string;
  baseCommit?: string;
}

/**
 * Create an isolated linked worktree + branch for a task. The path is always
 * contained in `rootDir`; failures do not leave a registered worktree behind.
 */
export async function createTaskWorktree(
  input: CreateTaskWorktreeInput,
): Promise<CreatedTaskWorktree> {
  const prefix = input.branchPrefix ?? "zeno/";
  const titleSlug = sanitizeBranchSlug(input.taskTitle, 36);
  const idSlug = sanitizeBranchSlug(input.taskId, 12);
  let branch = `${prefix}${titleSlug}-${idSlug}`;
  let suffix = 2;
  while (await branchExists(input.repoCwd, branch)) {
    branch = `${prefix}${titleSlug}-${idSlug}-${suffix}`;
    suffix += 1;
  }

  mkdirSync(input.rootDir, { recursive: true });
  let target = resolvePathWithinRoot(input.rootDir, branch.slice(prefix.length)) ?? null;
  if (!target) throw new Error("Worktree path escapes the configured worktree root");
  let pathSuffix = 2;
  while (existsSync(target)) {
    target = resolvePathWithinRoot(input.rootDir, `${branch.slice(prefix.length)}-${pathSuffix}`);
    if (!target) throw new Error("Worktree path escapes the configured worktree root");
    pathSuffix += 1;
  }

  const args = ["worktree", "add", "-b", branch, target];
  if (input.baseRef) args.push(input.baseRef);
  try {
    await runGit(input.repoCwd, args);
  } catch (error) {
    // Best-effort cleanup of a partially created worktree registration.
    await runGit(input.repoCwd, ["worktree", "remove", "--force", target]).catch(() => undefined);
    throw error;
  }
  if (!isLinkedWorktree(target)) {
    await runGit(input.repoCwd, ["worktree", "remove", "--force", target]).catch(() => undefined);
    throw new Error(`git worktree add did not produce a linked worktree at ${target}`);
  }
  let baseCommit: string | undefined;
  try {
    baseCommit = (await runGit(target, ["rev-parse", "HEAD"])).trim();
  } catch {
    baseCommit = undefined;
  }
  return { path: target, branch, ...(baseCommit ? { baseCommit } : {}) };
}

/** Remove a task worktree and (best effort) its branch. Never removes the repo root. */
export async function removeTaskWorktree(input: {
  repoCwd: string;
  path: string;
  branch?: string;
}): Promise<void> {
  if (!isLinkedWorktree(input.path)) {
    throw new Error(`Not a linked worktree: ${input.path}`);
  }
  await runGit(input.repoCwd, ["worktree", "remove", "--force", input.path]);
  if (input.branch) {
    await runGit(input.repoCwd, ["branch", "-D", input.branch]).catch(() => undefined);
  }
}

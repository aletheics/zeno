import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Path containment helpers for workspace/file/worktree boundaries.
 * Adapted from Orca `src/main/filesystem/local-file-io/filesystem-path-containment.ts`
 * and `src/main/ipc/worktrees/paths/worktree-logic.ts`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */

function comparable(path: string): string {
  const normalized = resolve(path);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** True when `child` resolves to `parent` itself or a path inside it. */
export function isDescendantOrEqual(parent: string, child: string): boolean {
  if (!parent.trim() || !child.trim()) return false;
  const rel = relative(comparable(parent), comparable(child));
  if (rel === "") return true;
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
  return true;
}

/** True only for a strict descendant of `parent`. */
export function isStrictDescendant(parent: string, child: string): boolean {
  if (!isDescendantOrEqual(parent, child)) return false;
  return comparable(parent) !== comparable(child);
}

/**
 * Resolve a candidate path against `root` and return it only when it stays
 * within the root (lexically — symlinks are handled by `resolveRealPathWithinRoot`).
 */
export function resolvePathWithinRoot(root: string, candidate: string): string | null {
  if (!root.trim() || !candidate.trim()) return null;
  const resolvedRoot = resolve(root);
  const resolvedCandidate = resolve(resolvedRoot, candidate);
  return isDescendantOrEqual(resolvedRoot, resolvedCandidate) ? resolvedCandidate : null;
}

/**
 * Realpath-based containment: both sides are resolved before comparison so a
 * symlink placed under the root cannot escape it. Returns null when either
 * path does not exist or the candidate resolves outside the root.
 */
export function resolveRealPathWithinRoot(root: string, candidate: string): string | null {
  if (!root.trim() || !candidate.trim()) return null;
  let realRoot: string;
  let realCandidate: string;
  try {
    realRoot = realpathSync(resolve(root));
    realCandidate = realpathSync(resolve(candidate));
  } catch {
    return null;
  }
  return isDescendantOrEqual(realRoot, realCandidate) ? realCandidate : null;
}

/**
 * Repo-relative path validation for git operations: no absolute paths, no
 * drive letters, no `..` traversal, no empty segments, and never `.git`.
 */
export function isValidGitRelativePath(path: string): boolean {
  if (typeof path !== "string") return false;
  const trimmed = path.trim();
  if (!trimmed) return false;
  const unified = trimmed.replace(/\\/g, "/");
  if (unified.startsWith("/") || /^[A-Za-z]:/.test(unified)) return false;
  const parts = unified.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  if (parts.some((part) => part.toLowerCase() === ".git")) return false;
  return true;
}

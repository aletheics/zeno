import { app } from "electron";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { GitBranchInfo, GitContextInfo, GitWorktreeInfo } from "@zeno/contracts";
import {
  isNonProjectWorkspacePath,
  loadDesktopPrefs,
  localDateFolderName,
  normalizeRecentPathKey,
  rememberWorkspace,
  saveDesktopPrefs,
  type DesktopPrefs,
} from "../desktop-prefs.ts";
import { runGit } from "../git-ops.ts";

/** Best-effort branch / worktree labels for composer chrome (no git binary required). */
function readGitContext(cwd: string | undefined): GitContextInfo {
  if (!cwd || !existsSync(cwd)) return {};
  try {
    const gitEntry = join(cwd, ".git");
    if (!existsSync(gitEntry)) return {};
    let gitDir = gitEntry;
    let isMainWorktree = true;
    let worktree = "本地";
    let mainWorktreePath = cwd;
    const stat = lstatSync(gitEntry);
    if (stat.isFile()) {
      // Linked worktree: `.git` is a file `gitdir: /path/to/main/.git/worktrees/name`
      const raw = readFileSync(gitEntry, "utf8").trim();
      const match = /^gitdir:\s*(.+)$/m.exec(raw);
      if (match?.[1]) {
        gitDir = resolve(cwd, match[1].trim());
        isMainWorktree = false;
        worktree = basename(gitDir) || "工作树";
        // .../.git/worktrees/<name> → main git dir is .../.git → main root is parent of .git
        const mainGitDir = resolve(gitDir, "../..");
        mainWorktreePath = dirname(mainGitDir);
      }
    }
    const headPath = join(gitDir, "HEAD");
    if (!existsSync(headPath)) {
      return {
        worktree,
        isMainWorktree,
        mainWorktreePath,
        worktreePath: cwd,
      };
    }
    const head = readFileSync(headPath, "utf8").trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    const branch = ref?.[1]?.trim() || (head.length >= 7 ? head.slice(0, 7) : head) || undefined;
    return {
      ...(branch ? { branch } : {}),
      worktree,
      isMainWorktree,
      mainWorktreePath,
      worktreePath: cwd,
    };
  } catch {
    return {};
  }
}

const WORKSPACE_SEARCH_SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  "release",
]);

/**
 * Paths for the `@` mention menu: prefer `git ls-files`, fall back to a shallow walk.
 */
async function searchWorkspacePaths(
  cwd: string,
  query: string,
  limit = 24,
): Promise<Array<{ path: string; relative: string; kind: "file" | "folder" }>> {
  if (!cwd || !existsSync(cwd)) return [];
  const needle = query.trim().toLocaleLowerCase();
  const cap = Math.max(1, Math.min(limit, 80));

  let candidates: string[] = [];
  try {
    const tracked = await runGit(cwd, ["ls-files", "-z"]);
    const others = await runGit(cwd, ["ls-files", "-z", "--others", "--exclude-standard"]);
    const seen = new Set<string>();
    for (const block of [tracked, others]) {
      for (const rel of block.split("\0")) {
        const r = rel.trim().replace(/\\/g, "/");
        if (!r || seen.has(r)) continue;
        seen.add(r);
        candidates.push(r);
      }
    }
  } catch {
    candidates = [];
  }

  if (candidates.length === 0) {
    // Shallow fallback walk (depth-limited).
    const walk = (dir: string, prefix: string, depth: number) => {
      if (depth > 4 || candidates.length >= 2000) return;
      let entries: string[] = [];
      try {
        entries = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of entries) {
        if (name.startsWith(".") || WORKSPACE_SEARCH_SKIP.has(name)) continue;
        const rel = prefix ? `${prefix}/${name}` : name;
        const abs = join(dir, name);
        let isDir = false;
        try {
          isDir = lstatSync(abs).isDirectory();
        } catch {
          continue;
        }
        candidates.push(rel.replace(/\\/g, "/"));
        if (isDir) walk(abs, rel.replace(/\\/g, "/"), depth + 1);
      }
    };
    walk(cwd, "", 0);
  }

  const scored = candidates
    .filter((rel) => {
      if (!needle) return true;
      return rel.toLocaleLowerCase().includes(needle);
    })
    .map((rel) => {
      const base = rel.split("/").pop() ?? rel;
      const lower = rel.toLocaleLowerCase();
      const baseLower = base.toLocaleLowerCase();
      let score = 2;
      if (needle) {
        if (baseLower.startsWith(needle)) score = 0;
        else if (baseLower.includes(needle)) score = 1;
        else if (lower.includes(needle)) score = 2;
      }
      return { rel, score, base };
    })
    .sort((a, b) => a.score - b.score || a.rel.localeCompare(b.rel))
    .slice(0, cap);

  const out: Array<{ path: string; relative: string; kind: "file" | "folder" }> = [];
  for (const item of scored) {
    const abs = resolve(cwd, item.rel);
    if (!existsSync(abs)) continue;
    let kind: "file" | "folder" = "file";
    try {
      kind = lstatSync(abs).isDirectory() ? "folder" : "file";
    } catch {
      continue;
    }
    out.push({ path: abs, relative: item.rel, kind });
  }
  return out;
}

function resolveWorkspaceCwd(cwd: string | undefined, fallback?: string): string {
  const path = (typeof cwd === "string" && cwd.trim() ? cwd : fallback)?.trim();
  if (!path || !existsSync(path)) throw new Error("工作区路径无效");
  return path;
}

async function listGitBranches(cwd: string): Promise<GitBranchInfo[]> {
  // Local branches
  const localOut = await runGit(cwd, [
    "for-each-ref",
    "--format=%(refname:short)%00%(HEAD)",
    "refs/heads",
  ]);
  const remoteOut = await runGit(cwd, [
    "for-each-ref",
    "--format=%(refname:short)%00%(HEAD)",
    "refs/remotes",
  ]);
  const seen = new Set<string>();
  const branches: GitBranchInfo[] = [];
  for (const [block, remote] of [
    [localOut, false],
    [remoteOut, true],
  ] as const) {
    for (const line of block.split("\n")) {
      const raw = line.trim();
      if (!raw) continue;
      const [name, headMark] = raw.split("\0");
      if (!name || name.endsWith("/HEAD")) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      branches.push({
        name,
        current: headMark === "*",
        ...(remote ? { remote: true } : {}),
      });
    }
  }
  // Prefer current first, then local alpha, then remote alpha.
  branches.sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    if (Boolean(a.remote) !== Boolean(b.remote)) return a.remote ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
  return branches;
}

async function checkoutGitBranch(cwd: string, branch: string): Promise<GitContextInfo> {
  const name = branch.trim();
  if (!name) throw new Error("分支名不能为空");
  // Remote-tracking: origin/foo → create/switch local foo tracking it when needed.
  if (name.includes("/") && !existsSync(join(cwd, ".git"))) {
    // still fine — git handles it
  }
  try {
    await runGit(cwd, ["checkout", name]);
  } catch (error) {
    // origin/feature → checkout -b feature --track origin/feature
    if (name.includes("/")) {
      const short = name.replace(/^[^/]+\//, "");
      await runGit(cwd, ["checkout", "-B", short, "--track", name]);
    } else {
      throw error;
    }
  }
  return readGitContext(cwd);
}

async function createGitBranch(
  cwd: string,
  branch: string,
  checkout = true,
): Promise<GitContextInfo> {
  const name = applyBranchPrefix(branch);
  if (!name) throw new Error("分支名不能为空");
  if (checkout) await runGit(cwd, ["checkout", "-b", name]);
  else await runGit(cwd, ["branch", name]);
  return readGitContext(cwd);
}

async function listGitWorktrees(cwd: string): Promise<GitWorktreeInfo[]> {
  const out = await runGit(cwd, ["worktree", "list", "--porcelain"]);
  const items: GitWorktreeInfo[] = [];
  let current: Partial<GitWorktreeInfo> = {};
  const flush = () => {
    if (!current.path) return;
    const item: GitWorktreeInfo = {
      path: current.path,
      main: items.length === 0,
    };
    if (current.branch) item.branch = current.branch;
    if (current.bare) item.bare = true;
    items.push(item);
    current = {};
  };
  for (const line of out.split("\n")) {
    const trimmed = line.trimEnd();
    if (!trimmed) {
      flush();
      continue;
    }
    if (trimmed.startsWith("worktree ")) {
      if (current.path) flush();
      current.path = trimmed.slice("worktree ".length).trim();
    } else if (trimmed.startsWith("branch ")) {
      const ref = trimmed.slice("branch ".length).trim();
      current.branch = ref.replace(/^refs\/heads\//, "");
    } else if (trimmed === "bare") {
      current.bare = true;
    }
  }
  flush();
  return items;
}

/** True when dir is a linked git worktree (`.git` is a `gitdir:` file). */
function isLinkedWorktreeDirectory(dir: string): boolean {
  try {
    const gitEntry = join(dir, ".git");
    if (!existsSync(gitEntry)) return false;
    if (!lstatSync(gitEntry).isFile()) return false;
    const raw = readFileSync(gitEntry, "utf8");
    return /^gitdir:\s*/m.test(raw);
  } catch {
    return false;
  }
}

function pixWorktreesBaseDir(): string {
  return join(app.getPath("documents"), "Zeno", "worktrees");
}

/**
 * All linked worktrees Zeno manages: under the configured root and/or
 * Documents/Zeno/worktrees[/<repo>]/… — not limited to the currently open project.
 */
async function listAllManagedWorktrees(): Promise<GitWorktreeInfo[]> {
  const prefs = loadDesktopPrefs();
  const scanRoots: string[] = [];
  const configured = prefs.worktreeRoot?.trim();
  if (configured) scanRoots.push(configured);
  const defaultBase = pixWorktreesBaseDir();
  if (!configured || normalizeRecentPathKey(configured) !== normalizeRecentPathKey(defaultBase)) {
    scanRoots.push(defaultBase);
  }

  const byKey = new Map<string, GitWorktreeInfo>();
  const addDir = (dir: string) => {
    if (!isLinkedWorktreeDirectory(dir)) return;
    const key = normalizeRecentPathKey(dir);
    if (byKey.has(key)) return;
    const ctx = readGitContext(dir);
    byKey.set(key, {
      path: dir,
      main: false,
      ...(ctx.branch ? { branch: ctx.branch } : {}),
    });
  };

  const scanOneLevel = (root: string) => {
    if (!existsSync(root)) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(root);
    } catch {
      return;
    }
    for (const name of entries) {
      const child = join(root, name);
      try {
        if (!lstatSync(child).isDirectory()) continue;
      } catch {
        continue;
      }
      // Direct child is a worktree, or a per-repo folder containing worktrees.
      if (isLinkedWorktreeDirectory(child)) {
        addDir(child);
        continue;
      }
      let nested: string[] = [];
      try {
        nested = readdirSync(child);
      } catch {
        continue;
      }
      for (const n of nested) {
        const deep = join(child, n);
        try {
          if (lstatSync(deep).isDirectory()) addDir(deep);
        } catch {
          // skip
        }
      }
    }
  };

  for (const root of scanRoots) scanOneLevel(root);

  // Also harvest from every known project via `git worktree list`.
  const cwdHints = [
    ...prefs.recentWorkspaces,
    ...(typeof prefs.lastWorkspace === "string" ? [prefs.lastWorkspace] : []),
  ];
  for (const cwd of cwdHints) {
    if (!cwd?.trim() || isNonProjectWorkspacePath(cwd)) continue;
    try {
      const items = await listGitWorktrees(cwd);
      for (const w of items) {
        if (w.main || w.bare || !w.path) continue;
        const key = normalizeRecentPathKey(w.path);
        if (byKey.has(key)) continue;
        // Prefer managed roots; still include linked worktrees discovered via git.
        if (isLinkedWorktreeDirectory(w.path)) {
          byKey.set(key, {
            path: w.path,
            main: false,
            ...(w.branch ? { branch: w.branch } : {}),
          });
        }
      }
    } catch {
      // skip dead cwd
    }
  }

  return [...byKey.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function repoFolderName(repoCwd: string): string {
  return basename(repoCwd.replace(/\\/g, "/").replace(/\/+$/, "")) || "repo";
}

function defaultWorktreeRootForRepo(repoCwd: string): string {
  return join(app.getPath("documents"), "Zeno", "worktrees", repoFolderName(repoCwd));
}

function resolveWorktreeRoot(repoCwd: string, configured?: string): string {
  const custom = configured?.trim();
  if (custom) return custom;
  return defaultWorktreeRootForRepo(repoCwd);
}

function sanitizeWorktreeFolderName(raw: string): string {
  return raw.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "repo";
}

/**
 * Auto name: `<main-project>-1`, `<main-project>-2`, …
 * Uses the primary worktree folder name when cwd is already a linked worktree.
 */
function nextSequencedWorktreeName(repoCwd: string, root: string): string {
  const ctx = readGitContext(repoCwd);
  const mainRoot = ctx.mainWorktreePath?.trim() || repoCwd;
  const base = sanitizeWorktreeFolderName(repoFolderName(mainRoot));
  mkdirSync(root, { recursive: true });
  let n = 1;
  while (existsSync(join(root, `${base}-${n}`))) n += 1;
  return `${base}-${n}`;
}

function uniqueWorktreePath(root: string, baseName: string): string {
  mkdirSync(root, { recursive: true });
  const safe = sanitizeWorktreeFolderName(baseName) || localDateFolderName();
  // Already sequenced as name-N and free → use as-is.
  let path = join(root, safe);
  if (!existsSync(path)) return path;
  // Collision: bump numeric suffix (foo → foo-2, foo-1 → foo-2, …).
  const sequenced = /^(.*)-(\d+)$/.exec(safe);
  if (sequenced) {
    const stem = sequenced[1] || safe;
    let n = Math.max(1, Number(sequenced[2]) || 1) + 1;
    while (existsSync(join(root, `${stem}-${n}`))) n += 1;
    return join(root, `${stem}-${n}`);
  }
  let n = 2;
  while (existsSync(join(root, `${safe}-${n}`))) n += 1;
  return join(root, `${safe}-${n}`);
}

function getWorktreePrefsView(repoCwd?: string): WorktreePrefs {
  const prefs = loadDesktopPrefs();
  const configured = prefs.worktreeRoot?.trim() ?? "";
  const sampleCwd = repoCwd?.trim() || app.getPath("documents");
  const defaultRoot = defaultWorktreeRootForRepo(sampleCwd);
  const limit =
    typeof prefs.worktreeAutoDeleteLimit === "number" &&
    Number.isFinite(prefs.worktreeAutoDeleteLimit)
      ? Math.min(100, Math.max(1, Math.floor(prefs.worktreeAutoDeleteLimit)))
      : 10;
  return {
    root: resolveWorktreeRoot(sampleCwd, configured),
    rootConfigured: configured,
    // Default ON (recommended) when never set.
    autoDelete: prefs.worktreeAutoDelete !== false,
    autoDeleteLimit: limit,
    defaultRoot,
  };
}

function setWorktreePrefs(patch: {
  rootConfigured?: string;
  autoDelete?: boolean;
  autoDeleteLimit?: number;
}): WorktreePrefs {
  const prefs = loadDesktopPrefs();
  if (patch.rootConfigured !== undefined) {
    const v = patch.rootConfigured.trim();
    if (v) prefs.worktreeRoot = v;
    else delete prefs.worktreeRoot;
  }
  if (patch.autoDelete !== undefined) prefs.worktreeAutoDelete = patch.autoDelete;
  if (patch.autoDeleteLimit !== undefined) {
    prefs.worktreeAutoDeleteLimit = Math.min(100, Math.max(1, Math.floor(patch.autoDeleteLimit)));
  }
  saveDesktopPrefs(prefs);
  return getWorktreePrefsView();
}

function getGitPrefs(): GitPrefs {
  const prefs = loadDesktopPrefs();
  return {
    branchPrefix: prefs.gitBranchPrefix?.trim() || "zeno/",
    pullMode: prefs.gitPullMode === "squash" ? "squash" : "merge",
    forcePush: prefs.gitForcePush === true,
    draftPr: prefs.gitDraftPr === true,
    customCommitCommand: prefs.gitCustomCommitCommand?.trim() ?? "",
    customPrCommand: prefs.gitCustomPrCommand?.trim() ?? "",
    modelProvider: prefs.gitModelProvider?.trim() ?? "",
    modelId: prefs.gitModelId?.trim() ?? "",
  };
}

function setGitPrefs(patch: Partial<GitPrefs>): GitPrefs {
  const prefs = loadDesktopPrefs();
  if (patch.branchPrefix !== undefined) {
    const v = patch.branchPrefix.trim();
    if (v) prefs.gitBranchPrefix = v;
    else delete prefs.gitBranchPrefix;
  }
  if (patch.pullMode !== undefined) {
    prefs.gitPullMode = patch.pullMode === "squash" ? "squash" : "merge";
  }
  if (patch.forcePush !== undefined) prefs.gitForcePush = patch.forcePush;
  if (patch.draftPr !== undefined) prefs.gitDraftPr = patch.draftPr;
  if (patch.customCommitCommand !== undefined) {
    const v = patch.customCommitCommand.trim();
    if (v) prefs.gitCustomCommitCommand = v;
    else delete prefs.gitCustomCommitCommand;
  }
  if (patch.customPrCommand !== undefined) {
    const v = patch.customPrCommand.trim();
    if (v) prefs.gitCustomPrCommand = v;
    else delete prefs.gitCustomPrCommand;
  }
  if (patch.modelProvider !== undefined || patch.modelId !== undefined) {
    const provider = (patch.modelProvider ?? prefs.gitModelProvider ?? "").trim();
    const id = (patch.modelId ?? prefs.gitModelId ?? "").trim();
    if (provider && id) {
      prefs.gitModelProvider = provider;
      prefs.gitModelId = id;
    } else {
      delete prefs.gitModelProvider;
      delete prefs.gitModelId;
    }
  }
  saveDesktopPrefs(prefs);
  return getGitPrefs();
}

function applyBranchPrefix(name: string): string {
  const raw = name.trim();
  if (!raw) return raw;
  const prefix = getGitPrefs().branchPrefix;
  if (!prefix) return raw;
  if (raw.startsWith(prefix)) return raw;
  return `${prefix}${raw}`;
}

/** Remove oldest managed linked worktrees under root until count <= limit. Never removes main. */
async function pruneManagedWorktrees(repoCwd: string): Promise<void> {
  const prefs = loadDesktopPrefs();
  // Default ON when unset; only skip when user explicitly disabled.
  if (prefs.worktreeAutoDelete === false) return;
  const limit =
    typeof prefs.worktreeAutoDeleteLimit === "number" &&
    Number.isFinite(prefs.worktreeAutoDeleteLimit)
      ? Math.min(100, Math.max(1, Math.floor(prefs.worktreeAutoDeleteLimit)))
      : 10;
  const root = normalizeRecentPathKey(resolveWorktreeRoot(repoCwd, prefs.worktreeRoot));
  const items = await listGitWorktrees(repoCwd);
  const managed = items
    .filter((w) => !w.main && !w.bare)
    .map((w) => ({
      path: w.path,
      key: normalizeRecentPathKey(w.path),
    }))
    .filter((w) => w.key === root || w.key.startsWith(`${root}/`));
  if (managed.length <= limit) return;
  // Prefer removing oldest by directory mtime when available.
  const ranked = managed
    .map((w) => {
      let mtime = 0;
      try {
        mtime = lstatSync(w.path).mtimeMs;
      } catch {
        mtime = 0;
      }
      return { ...w, mtime };
    })
    .sort((a, b) => a.mtime - b.mtime);
  const toRemove = ranked.slice(0, Math.max(0, ranked.length - limit));
  for (const item of toRemove) {
    try {
      await runGit(repoCwd, ["worktree", "remove", "--force", item.path]);
    } catch {
      // best-effort
    }
  }
}

async function createGitWorktree(
  cwd: string,
  options: { path?: string; branch?: string; newBranch?: string; name?: string },
): Promise<{ path: string; context: GitContextInfo }> {
  const prefs = loadDesktopPrefs();
  const root = resolveWorktreeRoot(cwd, prefs.worktreeRoot);
  let target = options.path?.trim() ?? "";
  // Folder + default branch stem: explicit name → newBranch → sequenced project-N.
  const autoName = nextSequencedWorktreeName(cwd, root);
  const folderStem = options.name?.trim() || options.newBranch?.trim() || autoName;
  if (!target) {
    target = uniqueWorktreePath(root, folderStem);
  }
  if (!target) throw new Error("工作树路径不能为空");
  mkdirSync(dirname(target), { recursive: true });
  const args = ["worktree", "add"];
  const startPoint = options.branch?.trim();
  // Literal "HEAD" (or omit) = current tip of the source checkout — not the same as master/main.
  const explicitStart = startPoint && startPoint.toUpperCase() !== "HEAD" ? startPoint : undefined;
  // Always create a new branch for the worktree (folder stem / auto project-N).
  const newBranchName = (options.newBranch?.trim() || options.name?.trim() || autoName).trim();
  args.push("-b", applyBranchPrefix(newBranchName), target);
  if (explicitStart) args.push(explicitStart);
  await runGit(cwd, args);
  await pruneManagedWorktrees(cwd);
  // Surface in the sidebar project rail immediately (even before openPath).
  rememberWorkspace(target);
  return { path: target, context: readGitContext(target) };
}

/** Remove a linked worktree. Never removes the primary worktree. */
async function removeGitWorktree(
  worktreePath: string,
  cwdHint?: string,
): Promise<{ removed: string }> {
  const targetRaw = worktreePath.trim();
  if (!targetRaw) throw new Error("工作树路径不能为空");
  const targetKey = normalizeRecentPathKey(targetRaw);
  if (!isLinkedWorktreeDirectory(targetRaw) && !existsSync(targetRaw)) {
    throw new Error("未找到该工作树");
  }
  const ctx = readGitContext(targetRaw);
  if (ctx.isMainWorktree !== false) {
    // If .git is a directory, this is a primary checkout — refuse.
    const gitEntry = join(targetRaw, ".git");
    if (existsSync(gitEntry) && lstatSync(gitEntry).isDirectory()) {
      throw new Error("不能删除主工作树");
    }
  }
  // Run remove from the worktree itself or any repo path that shares the gitdir.
  const gitCwd =
    (cwdHint?.trim() && existsSync(cwdHint) ? cwdHint : undefined) ||
    ctx.mainWorktreePath ||
    targetRaw;
  await runGit(gitCwd, ["worktree", "remove", "--force", targetRaw]);
  // Drop from recent rail if present.
  try {
    const prefs = loadDesktopPrefs();
    const recent = prefs.recentWorkspaces.filter(
      (item) => normalizeRecentPathKey(item) !== targetKey,
    );
    const next: DesktopPrefs = { ...prefs, recentWorkspaces: recent };
    if (prefs.lastWorkspace && normalizeRecentPathKey(prefs.lastWorkspace) === targetKey) {
      delete next.lastWorkspace;
    }
    saveDesktopPrefs(next);
  } catch {
    // best-effort
  }
  return { removed: targetRaw };
}

export type WorktreePrefs = {
  root: string;
  /** Empty string means default. */
  rootConfigured: string;
  autoDelete: boolean;
  autoDeleteLimit: number;
  defaultRoot: string;
};

export type GitPrefs = {
  branchPrefix: string;
  pullMode: "merge" | "squash";
  forcePush: boolean;
  draftPr: boolean;
  customCommitCommand: string;
  customPrCommand: string;
  /** Empty provider/id = use current session / pi default model. */
  modelProvider: string;
  modelId: string;
};

export {
  checkoutGitBranch,
  createGitBranch,
  createGitWorktree,
  getGitPrefs,
  getWorktreePrefsView,
  listAllManagedWorktrees,
  listGitBranches,
  listGitWorktrees,
  readGitContext,
  removeGitWorktree,
  resolveWorkspaceCwd,
  searchWorkspacePaths,
  setGitPrefs,
  setWorktreePrefs,
};

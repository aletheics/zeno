import { app } from "electron";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PetPrefs } from "@zeno/contracts";
import type { BundledRuntimePrefs } from "./bundled-runtimes.ts";
import type { PiSdkPrefs } from "./pi-sdk.ts";
import type { ProxyPrefs } from "./proxy-prefs.ts";

/** Restored BrowserWindow geometry (userData/zeno-desktop.json). */
interface WindowBoundsPrefs {
  x: number;
  y: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

interface DesktopPrefs {
  recentWorkspaces: string[];
  lastWorkspace?: string;
  /** Last main window position / size. */
  window?: WindowBoundsPrefs;
  /** Whole-app renderer scale as a percentage. */
  appScale?: number;
  /** Absolute root for new git worktrees; empty/undefined = Documents/Zeno/worktrees/<repo>. */
  worktreeRoot?: string;
  /** When false, disable auto-prune. Default / unset = enabled (recommended). */
  worktreeAutoDelete?: boolean;
  /** Max managed worktrees to keep when auto-delete is on (default 10). */
  worktreeAutoDeleteLimit?: number;
  /** Prefixed onto new branch names when not already present. */
  gitBranchPrefix?: string;
  /** How `git pull` merges remote changes. */
  gitPullMode?: "merge" | "squash";
  /** Always force-push (uses --force). */
  gitForcePush?: boolean;
  /** Open create-PR links as draft when supported. */
  gitDraftPr?: boolean;
  /**
   * AI prompt for commit-message helpers (not a shell command).
   * Empty = default AI / manual message strategy.
   */
  gitCustomCommitCommand?: string;
  /**
   * AI prompt for PR title/body helpers (not a shell command).
   * Empty = default AI / browser create-PR flow.
   */
  gitCustomPrCommand?: string;
  /** Model used for AI-assisted git ops (commit message / PR helpers). Empty = session default. */
  gitModelProvider?: string;
  gitModelId?: string;
  /**
   * Independent proxies:
   * - ai: agent-host / models / OAuth (Node fetch)
   * - app: Electron session (renderer loads, shell.openExternal helpers, etc.)
   */
  proxy?: ProxyPrefs;
  /**
   * Which pi SDK powers Agent Host + terminal (desktop-only; not ~/.pi/agent).
   * builtin = packaged dependency; global = npm -g / PATH pi.
   */
  piSdk?: PiSdkPrefs;
  /**
   * Bundled Node/Python under Resources/runtimes. Default ON when unset.
   */
  bundledRuntimes?: Partial<BundledRuntimePrefs>;
  /** Always-on-top desktop pet (bloub). Full prefs incl. window position. */
  pet?: PetPrefs;
}

const WINDOW_MIN_WIDTH = 760;

const WINDOW_MIN_HEIGHT = 560;

const APP_SCALE_DEFAULT = 100;

const APP_SCALE_MIN = 80;

const APP_SCALE_MAX = 150;

const WINDOW_DEFAULT_WIDTH = 1440;

const WINDOW_DEFAULT_HEIGHT = 900;

function prefsPath(): string {
  return join(app.getPath("userData"), "zeno-desktop.json");
}

function isEphemeralWorkspacePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  return (
    normalized.includes("/tmp/") ||
    normalized.includes("/var/folders/") ||
    normalized.includes("/zeno-e2e-") ||
    normalized.includes("/zeno-fake-") ||
    normalized.includes("/zeno-test-") ||
    normalized.includes("/zeno-p0") ||
    normalized.includes("/fork-probe") ||
    normalized.includes("/recent-ws-") ||
    normalized.includes("/other-workspace") ||
    /\/t\/zeno-/.test(normalized)
  );
}

/**
 * Auto scratch from ensureDefault: …/Zeno/YYYY-MM-DD[ -N].
 * Not a user project — must not land in recent/last or the sidebar 项目 list.
 */
function isAutoDefaultWorkspacePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return /\/Zeno\/\d{4}-\d{2}-\d{2}(-\d+)?$/i.test(normalized);
}

/** Pure-conversation home: …/Zeno/conversations[/…] — never a sidebar project. */
function isConversationWorkspacePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return /\/Zeno\/conversations(?:\/|$)/i.test(normalized);
}

function isNonProjectWorkspacePath(path: string): boolean {
  return (
    isEphemeralWorkspacePath(path) ||
    isAutoDefaultWorkspacePath(path) ||
    isConversationWorkspacePath(path)
  );
}

function durableWorkspacePath(cwd: string | undefined): string | undefined {
  if (!cwd || typeof cwd !== "string") return undefined;
  if (isNonProjectWorkspacePath(cwd)) return undefined;
  try {
    if (!existsSync(cwd)) return undefined;
  } catch {
    return undefined;
  }
  return cwd;
}

/** Local calendar date as YYYY-MM-DD (no timezone suffix). */
function localDateFolderName(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Default project root: Documents/Zeno/<YYYY-MM-DD>.
 * Reuses today's folder when it already exists as a directory.
 */
function ensureDefaultWorkspacePath(): string {
  const root = join(app.getPath("documents"), "Zeno");
  mkdirSync(root, { recursive: true });
  const base = localDateFolderName();
  const path = join(root, base);
  if (!existsSync(path)) {
    mkdirSync(path, { recursive: true });
    return path;
  }
  try {
    if (lstatSync(path).isDirectory()) return path;
  } catch {
    // fall through to a unique suffix
  }
  let n = 2;
  while (existsSync(join(root, `${base}-${n}`))) n += 1;
  const unique = join(root, `${base}-${n}`);
  mkdirSync(unique, { recursive: true });
  return unique;
}

/**
 * Global「新建会话」home — pure conversations, never listed as a project.
 * Documents/Zeno/conversations
 */
function ensureConversationWorkspacePath(): string {
  const path = join(app.getPath("documents"), "Zeno", "conversations");
  mkdirSync(path, { recursive: true });
  return path;
}

function saveDesktopPrefs(prefs: DesktopPrefs): void {
  const path = prefsPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(prefs, null, 2)}\n`, "utf8");
}

/**
 * Load prefs and scrub fixture/temp paths left by older isolated launches.
 * If lastWorkspace is dead, fall back to the first durable recent project.
 * Preserves unrelated fields (git, window bounds, worktree, …).
 */
function loadDesktopPrefs(): DesktopPrefs {
  try {
    const path = prefsPath();
    if (!existsSync(path)) return { recentWorkspaces: [] };
    const parsed = JSON.parse(readFileSync(path, "utf8")) as DesktopPrefs;
    const rawRecent = Array.isArray(parsed.recentWorkspaces)
      ? parsed.recentWorkspaces.filter((item) => typeof item === "string")
      : [];
    const recentSeen = new Set<string>();
    const recentWorkspaces: string[] = [];
    for (const item of rawRecent) {
      const durable = durableWorkspacePath(item);
      if (!durable) continue;
      const key = normalizeRecentPathKey(durable);
      if (recentSeen.has(key)) continue;
      recentSeen.add(key);
      recentWorkspaces.push(durable);
      if (recentWorkspaces.length >= 12) break;
    }
    const lastWorkspace =
      durableWorkspacePath(
        typeof parsed.lastWorkspace === "string" ? parsed.lastWorkspace : undefined,
      ) ?? recentWorkspaces[0];
    const windowBounds = normalizeWindowBoundsPrefs(parsed.window);
    const pet = normalizePetPrefs(parsed.pet);
    const cleaned: DesktopPrefs = {
      ...parsed,
      recentWorkspaces,
      ...(lastWorkspace ? { lastWorkspace } : {}),
      ...(windowBounds ? { window: windowBounds } : {}),
      ...(pet ? { pet } : {}),
    };
    if (!lastWorkspace) delete cleaned.lastWorkspace;
    if (!windowBounds) delete cleaned.window;
    if (!pet) delete cleaned.pet;
    // Persist scrub so a deleted /tmp workspace cannot keep blocking send/start.
    const dirty =
      JSON.stringify(parsed.recentWorkspaces ?? []) !== JSON.stringify(recentWorkspaces) ||
      parsed.lastWorkspace !== lastWorkspace;
    if (dirty) saveDesktopPrefs(cleaned);
    return cleaned;
  } catch {
    return { recentWorkspaces: [] };
  }
}

function normalizeAppScale(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return APP_SCALE_DEFAULT;
  return Math.min(APP_SCALE_MAX, Math.max(APP_SCALE_MIN, Math.round(raw)));
}

function normalizeRecentPathKey(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.startsWith("/private/var/") ? normalized.slice("/private".length) : normalized;
}

function rememberWorkspace(cwd: string): void {
  const prefs = loadDesktopPrefs();
  const key = normalizeRecentPathKey(cwd);
  // Keep lastWorkspace for resume; only grow "recent" with durable project paths.
  // Compare with normalized keys so Windows slash/trailing variants do not fork entries
  // or drop siblings when switching projects from the composer picker.
  const cleaned = prefs.recentWorkspaces.filter((item) => {
    if (typeof item !== "string" || !item.trim()) return false;
    if (isNonProjectWorkspacePath(item)) return false;
    return normalizeRecentPathKey(item) !== key;
  });
  // Fixture / temp / auto date folders must not become the cold-start resume target
  // or pollute the sidebar 项目 list (e.g. Documents/Zeno/2026-07-21).
  if (isNonProjectWorkspacePath(cwd)) {
    const last = durableWorkspacePath(prefs.lastWorkspace) ?? cleaned[0];
    const next: DesktopPrefs = {
      ...prefs,
      recentWorkspaces: cleaned.slice(0, 12),
    };
    if (last) next.lastWorkspace = last;
    else delete next.lastWorkspace;
    saveDesktopPrefs(next);
    return;
  }
  saveDesktopPrefs({
    ...prefs,
    recentWorkspaces: [cwd, ...cleaned].slice(0, 12),
    lastWorkspace: cwd,
  });
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Validate stored window geometry; drop off-screen / nonsense values. */
function normalizeWindowBoundsPrefs(raw: unknown): WindowBoundsPrefs | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (
    !isFiniteNumber(o.x) ||
    !isFiniteNumber(o.y) ||
    !isFiniteNumber(o.width) ||
    !isFiniteNumber(o.height)
  ) {
    return undefined;
  }
  const width = Math.max(WINDOW_MIN_WIDTH, Math.round(o.width));
  const height = Math.max(WINDOW_MIN_HEIGHT, Math.round(o.height));
  const x = Math.round(o.x);
  const y = Math.round(o.y);
  return {
    x,
    y,
    width,
    height,
    ...(o.isMaximized === true ? { isMaximized: true } : {}),
  };
}

const PET_PREFS_FALLBACK: PetPrefs = {
  enabled: false,
  visible: false,
  shape: "hex",
  color: "black",
  eyeColor: "auto",
  expression: "neutre",
  bubblesEnabled: true,
  progressBarEnabled: false,
  bubbleDismissSec: 15,
  bubbleShape: "round",
  bubbleStyle: "ink",
  sizePx: 128,
};

/** Validate persisted pet prefs; merge into fallback, dropping nonsense values. */
function normalizePetPrefs(raw: unknown): PetPrefs | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const enabled = o.enabled === true;
  const visible = o.visible === true;
  const hasPos = isFiniteNumber(o.x) && isFiniteNumber(o.y);
  const str = (v: unknown): string | undefined =>
    typeof v === "string" && v.trim() ? v : undefined;
  const num = (v: unknown): number | undefined =>
    isFiniteNumber(v) ? Math.round(v as number) : undefined;
  // Build from the fallback, overriding only fields the caller actually supplied
  // with a concrete value (exactOptionalPropertyTypes forbids `prop: undefined`).
  const prefs: PetPrefs = { ...PET_PREFS_FALLBACK, enabled, visible };
  const shape = str(o.shape);
  if (shape) prefs.shape = shape;
  const color = str(o.color);
  if (color) prefs.color = color;
  const eyeColor = str(o.eyeColor);
  if (eyeColor) prefs.eyeColor = eyeColor;
  const expression = str(o.expression);
  if (expression) prefs.expression = expression;
  if (typeof o.bubblesEnabled === "boolean") prefs.bubblesEnabled = o.bubblesEnabled;
  if (typeof o.progressBarEnabled === "boolean") prefs.progressBarEnabled = o.progressBarEnabled;
  const bubbleDismissSec = num(o.bubbleDismissSec);
  if (bubbleDismissSec !== undefined) prefs.bubbleDismissSec = bubbleDismissSec;
  const bubbleShape = str(o.bubbleShape);
  if (bubbleShape) prefs.bubbleShape = bubbleShape;
  const bubbleStyle = str(o.bubbleStyle);
  if (bubbleStyle) prefs.bubbleStyle = bubbleStyle;
  const sizePx = num(o.sizePx);
  if (sizePx !== undefined) prefs.sizePx = sizePx;
  if (hasPos) {
    prefs.x = Math.round(o.x as number);
    prefs.y = Math.round(o.y as number);
  }
  const overlayW = num(o.overlayW);
  if (overlayW !== undefined) prefs.overlayW = overlayW;
  const overlayH = num(o.overlayH);
  if (overlayH !== undefined) prefs.overlayH = overlayH;
  return prefs;
}

export {
  PET_PREFS_FALLBACK,
  WINDOW_DEFAULT_HEIGHT,
  WINDOW_DEFAULT_WIDTH,
  WINDOW_MIN_HEIGHT,
  WINDOW_MIN_WIDTH,
  durableWorkspacePath,
  ensureConversationWorkspacePath,
  ensureDefaultWorkspacePath,
  isConversationWorkspacePath,
  isFiniteNumber,
  isNonProjectWorkspacePath,
  loadDesktopPrefs,
  localDateFolderName,
  normalizeAppScale,
  normalizePetPrefs,
  normalizeRecentPathKey,
  rememberWorkspace,
  saveDesktopPrefs,
};
export type { DesktopPrefs, WindowBoundsPrefs };

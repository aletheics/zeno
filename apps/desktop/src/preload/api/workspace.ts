import { ipcRenderer, webUtils } from "electron";
import type { ZenoDesktopApi } from "@zeno/contracts";

export const workspaceApi: Pick<ZenoDesktopApi, "workspace"> = {
  workspace: {
    getCwd: () => ipcRenderer.invoke("zeno:workspace:get-cwd"),
    listRecent: () => ipcRenderer.invoke("zeno:workspace:list-recent"),
    openPath: (cwd, options) => ipcRenderer.invoke("zeno:workspace:open-path", cwd, options),
    pickFolder: () => ipcRenderer.invoke("zeno:workspace:pick-folder"),
    pickAttachments: (options) => ipcRenderer.invoke("zeno:workspace:pick-attachments", options),
    pathForFile: (file) => webUtils.getPathForFile(file),
    searchPaths: (query, options) =>
      ipcRenderer.invoke("zeno:workspace:search-paths", query ?? "", options),
    saveClipboardImage: (options) =>
      ipcRenderer.invoke("zeno:workspace:save-clipboard-image", options),
    readAttachmentPreview: (path) =>
      ipcRenderer.invoke("zeno:workspace:read-attachment-preview", path),
    ensureDefault: () => ipcRenderer.invoke("zeno:workspace:ensure-default"),
    ensureConversation: () => ipcRenderer.invoke("zeno:workspace:ensure-conversation"),
    removeRecent: (cwd) => ipcRenderer.invoke("zeno:workspace:remove-recent", cwd),
    revealInFolder: (cwd) => ipcRenderer.invoke("zeno:workspace:reveal-in-folder", cwd),
    openFile: (path, location) => ipcRenderer.invoke("zeno:workspace:open-file", path, location),
    openExternal: (url) => ipcRenderer.invoke("zeno:workspace:open-external", url),
    clearActive: () => ipcRenderer.invoke("zeno:workspace:clear-active"),
    getGitContext: (cwd) => ipcRenderer.invoke("zeno:workspace:get-git-context", cwd),
    listGitBranches: (cwd) => ipcRenderer.invoke("zeno:workspace:list-git-branches", cwd),
    checkoutGitBranch: (branch, cwd) =>
      ipcRenderer.invoke("zeno:workspace:checkout-git-branch", branch, cwd),
    createGitBranch: (branch, options) =>
      ipcRenderer.invoke("zeno:workspace:create-git-branch", branch, options),
    listGitWorktrees: (cwd) => ipcRenderer.invoke("zeno:workspace:list-git-worktrees", cwd),
    listManagedWorktrees: () => ipcRenderer.invoke("zeno:workspace:list-managed-worktrees"),
    createGitWorktree: (options) =>
      ipcRenderer.invoke("zeno:workspace:create-git-worktree", options),
    removeGitWorktree: (worktreePath, cwd) =>
      ipcRenderer.invoke("zeno:workspace:remove-git-worktree", worktreePath, cwd),
    getWorktreePrefs: (cwd) => ipcRenderer.invoke("zeno:workspace:get-worktree-prefs", cwd),
    setWorktreePrefs: (patch) => ipcRenderer.invoke("zeno:workspace:set-worktree-prefs", patch),
    getGitPrefs: () => ipcRenderer.invoke("zeno:workspace:get-git-prefs"),
    setGitPrefs: (patch) => ipcRenderer.invoke("zeno:workspace:set-git-prefs", patch),
    gitStatus: (cwd) => ipcRenderer.invoke("zeno:workspace:git-status", cwd),
    gitCommit: (message, cwd) => ipcRenderer.invoke("zeno:workspace:git-commit", message, cwd),
    gitPull: (cwd) => ipcRenderer.invoke("zeno:workspace:git-pull", cwd),
    gitPush: (cwd) => ipcRenderer.invoke("zeno:workspace:git-push", cwd),
    gitCommitAndPush: (message, cwd) =>
      ipcRenderer.invoke("zeno:workspace:git-commit-and-push", message, cwd),
    gitGenerateCommitMessage: (cwd) =>
      ipcRenderer.invoke("zeno:workspace:git-generate-commit-message", cwd),
    openCreatePullRequest: (cwd) => ipcRenderer.invoke("zeno:workspace:open-create-pr", cwd),
    listOpenTargets: (cwd) => ipcRenderer.invoke("zeno:workspace:list-open-targets", cwd),
    openInApp: (appId, cwd) => ipcRenderer.invoke("zeno:workspace:open-in-app", appId, cwd),
  },
};

import { ipcRenderer } from "electron";
import type { ZenoDesktopApi, AppUpdateStatus } from "@zeno/contracts";

export const shellApi: Pick<
  ZenoDesktopApi,
  "app" | "proxy" | "window" | "appearance" | "themes" | "notifications"
> = {
  app: {
    getRuntime: () => ipcRenderer.invoke("zeno:app:get-runtime"),
    getUpdateStatus: () => ipcRenderer.invoke("zeno:app:get-update-status"),
    checkForUpdates: () => ipcRenderer.invoke("zeno:app:check-for-updates"),
    downloadUpdate: () => ipcRenderer.invoke("zeno:app:download-update"),
    quitAndInstall: () => ipcRenderer.invoke("zeno:app:quit-and-install"),
    onUpdateStatus(listener) {
      const handler = (_event: Electron.IpcRendererEvent, status: AppUpdateStatus) =>
        listener(status);
      ipcRenderer.on("zeno:app:update-status", handler);
      return () => ipcRenderer.removeListener("zeno:app:update-status", handler);
    },
  },
  proxy: {
    get: () => ipcRenderer.invoke("zeno:proxy:get"),
    set: (prefs) => ipcRenderer.invoke("zeno:proxy:set", prefs),
    discoverLocal: () => ipcRenderer.invoke("zeno:proxy:discover-local"),
  },
  window: {
    minimize: () => ipcRenderer.invoke("zeno:window:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("zeno:window:toggle-maximize"),
    close: () => ipcRenderer.invoke("zeno:window:close"),
    isMaximized: () => ipcRenderer.invoke("zeno:window:is-maximized"),
    onStateChange(listener) {
      const handler = (_event: Electron.IpcRendererEvent, state: { isMaximized: boolean }) =>
        listener(state);
      ipcRenderer.on("zeno:window:state", handler);
      return () => ipcRenderer.removeListener("zeno:window:state", handler);
    },
  },
  appearance: {
    setThemeSource: (source) => ipcRenderer.invoke("zeno:appearance:set-theme-source", source),
    getAppScale: () => ipcRenderer.invoke("zeno:appearance:get-app-scale"),
    setAppScale: (scale) => ipcRenderer.invoke("zeno:appearance:set-app-scale", scale),
  },
  themes: {
    list: () => ipcRenderer.invoke("zeno:themes:list"),
    activate: (id) => ipcRenderer.invoke("zeno:themes:activate", id),
    save: (input) => ipcRenderer.invoke("zeno:themes:save", input),
    remove: (id) => ipcRenderer.invoke("zeno:themes:remove", id),
    importPick: () => ipcRenderer.invoke("zeno:themes:import-pick"),
    exportPick: (id) => ipcRenderer.invoke("zeno:themes:export-pick", id),
  },
  notifications: {
    show: (payload) =>
      ipcRenderer.invoke("zeno:notifications:show", {
        title: payload?.title ?? "",
        ...(payload?.body !== undefined ? { body: payload.body } : {}),
        ...(payload?.silent !== undefined ? { silent: payload.silent } : {}),
        ...(payload?.force !== undefined ? { force: payload.force } : {}),
        ...(payload?.requireUnfocused !== undefined
          ? { requireUnfocused: payload.requireUnfocused }
          : {}),
      }),
    openSystemSettings: () => ipcRenderer.invoke("zeno:notifications:open-system-settings"),
  },
};

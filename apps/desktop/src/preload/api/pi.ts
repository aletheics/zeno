import { ipcRenderer } from "electron";
import type {
  ZenoDesktopApi,
  PiCliProgressEvent,
  TerminalDataEvent,
  TerminalExitEvent,
} from "@zeno/contracts";

export const piApi: Pick<ZenoDesktopApi, "pi" | "piSdk" | "runtimes" | "terminal"> = {
  pi: {
    ensure: () => ipcRenderer.invoke("zeno:pi:ensure"),
    onProgress(listener) {
      const handler = (_event: Electron.IpcRendererEvent, value: PiCliProgressEvent) =>
        listener(value);
      ipcRenderer.on("zeno:pi:progress", handler);
      return () => ipcRenderer.removeListener("zeno:pi:progress", handler);
    },
  },
  piSdk: {
    getStatus: () => ipcRenderer.invoke("zeno:pi-sdk:get-status"),
    setSource: (source, options) => ipcRenderer.invoke("zeno:pi-sdk:set-source", source, options),
    listConfigFiles: () => ipcRenderer.invoke("zeno:pi-sdk:list-config-files"),
    revealConfig: (id) => ipcRenderer.invoke("zeno:pi-sdk:reveal-config", id),
    openConfig: (id) => ipcRenderer.invoke("zeno:pi-sdk:open-config", id),
    installGlobal: () => ipcRenderer.invoke("zeno:pi-sdk:install-global"),
    checkLatest: () => ipcRenderer.invoke("zeno:pi-sdk:check-latest"),
  },
  runtimes: {
    getStatus: () => ipcRenderer.invoke("zeno:runtimes:get-status"),
    setPrefs: (prefs) => ipcRenderer.invoke("zeno:runtimes:set-prefs", prefs),
  },
  terminal: {
    open: (options) => ipcRenderer.invoke("zeno:terminal:open", options),
    write: (data) => ipcRenderer.invoke("zeno:terminal:write", data),
    resize: (cols, rows) => ipcRenderer.invoke("zeno:terminal:resize", cols, rows),
    suspend: () => ipcRenderer.invoke("zeno:terminal:suspend"),
    dispose: () => ipcRenderer.invoke("zeno:terminal:dispose"),
    status: () => ipcRenderer.invoke("zeno:terminal:status"),
    onData(listener) {
      const handler = (_event: Electron.IpcRendererEvent, value: TerminalDataEvent) =>
        listener(value);
      ipcRenderer.on("zeno:terminal:data", handler);
      return () => ipcRenderer.removeListener("zeno:terminal:data", handler);
    },
    onExit(listener) {
      const handler = (_event: Electron.IpcRendererEvent, value: TerminalExitEvent) =>
        listener(value);
      ipcRenderer.on("zeno:terminal:exit", handler);
      return () => ipcRenderer.removeListener("zeno:terminal:exit", handler);
    },
  },
};

import { ipcRenderer } from "electron";
import type { ZenoDesktopApi } from "@zeno/contracts";

export const extensionsApi: Pick<ZenoDesktopApi, "packages" | "resources" | "mcp"> = {
  packages: {
    list: () => ipcRenderer.invoke("zeno:packages:list"),
    install: (source, scope, options) =>
      ipcRenderer.invoke("zeno:packages:install", source, scope, options),
    remove: (source, scope) => ipcRenderer.invoke("zeno:packages:remove", source, scope),
    update: (source) => ipcRenderer.invoke("zeno:packages:update", source),
    checkUpdates: () => ipcRenderer.invoke("zeno:packages:check-updates"),
    setEnabled: (source, scope, enabled) =>
      ipcRenderer.invoke("zeno:packages:set-enabled", source, scope, enabled),
    searchCatalog: (query, size, from) =>
      ipcRenderer.invoke("zeno:packages:search-catalog", query, size, from),
  },
  resources: {
    list: () => ipcRenderer.invoke("zeno:resources:list"),
  },
  mcp: {
    getConfig: () => ipcRenderer.invoke("zeno:mcp:get-config"),
    installServer: (name, packageName) =>
      ipcRenderer.invoke("zeno:mcp:install-server", name, packageName),
    removeServer: (name) => ipcRenderer.invoke("zeno:mcp:remove-server", name),
    setEnabled: (name, enabled) => ipcRenderer.invoke("zeno:mcp:set-enabled", name, enabled),
    updateServer: (name) => ipcRenderer.invoke("zeno:mcp:update-server", name),
    getPath: () => ipcRenderer.invoke("zeno:mcp:get-path"),
    searchCatalog: (query, size, from) =>
      ipcRenderer.invoke("zeno:mcp:search-catalog", query, size, from),
  },
};

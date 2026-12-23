import { ipcRenderer } from "electron";
import type { ZenoDesktopApi, HostEvent } from "@zeno/contracts";

export const agentApi: Pick<
  ZenoDesktopApi,
  | "host"
  | "trust"
  | "models"
  | "thinking"
  | "serviceTier"
  | "providers"
  | "settings"
  | "agent"
  | "session"
  | "runtime"
  | "extensionUi"
  | "test"
> = {
  host: {
    start: (options) => ipcRenderer.invoke("zeno:host:start", options),
    stop: () => ipcRenderer.invoke("zeno:host:stop"),
    snapshot: () => ipcRenderer.invoke("zeno:host:snapshot"),
    onEvent(listener) {
      const handler = (_event: Electron.IpcRendererEvent, value: HostEvent) => listener(value);
      ipcRenderer.on("zeno:host:event", handler);
      return () => ipcRenderer.removeListener("zeno:host:event", handler);
    },
  },
  trust: {
    get: () => ipcRenderer.invoke("zeno:trust:get"),
    set: (trusted) => ipcRenderer.invoke("zeno:trust:set", trusted),
  },
  models: {
    list: () => ipcRenderer.invoke("zeno:models:list"),
    set: (provider, id) => ipcRenderer.invoke("zeno:models:set", provider, id),
    getConfig: () => ipcRenderer.invoke("zeno:models:get-config"),
    upsertCustomProvider: (input) => ipcRenderer.invoke("zeno:models:upsert-custom", input),
    removeCustomProvider: (provider) => ipcRenderer.invoke("zeno:models:remove-custom", provider),
    removeCustomModel: (provider, modelId) =>
      ipcRenderer.invoke("zeno:models:remove-custom-model", provider, modelId),
    openConfig: () => ipcRenderer.invoke("zeno:models:open-config"),
    revealConfig: () => ipcRenderer.invoke("zeno:models:reveal-config"),
    listScoped: () => ipcRenderer.invoke("zeno:models:list-scoped"),
    refreshCatalog: () => ipcRenderer.invoke("zeno:models:refresh-catalog"),
    fetchModelList: (input) => ipcRenderer.invoke("zeno:models:fetch-list", input),
  },
  thinking: {
    set: (level) => ipcRenderer.invoke("zeno:thinking:set", level),
  },
  serviceTier: {
    set: (tier) => ipcRenderer.invoke("zeno:service-tier:set", tier),
  },
  providers: {
    list: () => ipcRenderer.invoke("zeno:providers:list"),
    usage: () => ipcRenderer.invoke("zeno:providers:usage"),
    setApiKey: (provider, apiKey) =>
      ipcRenderer.invoke("zeno:providers:set-api-key", provider, apiKey),
    clearAuth: (provider) => ipcRenderer.invoke("zeno:providers:clear-auth", provider),
    startOAuth: (provider, operationId) =>
      ipcRenderer.invoke("zeno:providers:oauth-start", provider, operationId),
    respondOAuth: (operationId, promptId, value, cancelled) =>
      ipcRenderer.invoke("zeno:providers:oauth-respond", operationId, promptId, value, cancelled),
    cancelOAuth: (operationId) => ipcRenderer.invoke("zeno:providers:oauth-cancel", operationId),
    onOAuthEvent(listener) {
      const handler = (_event: Electron.IpcRendererEvent, value: HostEvent) => {
        if (value.type !== "providers.oauth") return;
        listener({
          operationId: value.requestId,
          provider: value.provider,
          update: value.update,
        });
      };
      ipcRenderer.on("zeno:host:event", handler);
      return () => ipcRenderer.removeListener("zeno:host:event", handler);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke("zeno:settings:get"),
    patch: (patch) => ipcRenderer.invoke("zeno:settings:patch", patch),
  },
  agent: {
    prompt: (message, streamingBehavior, imagePaths) =>
      ipcRenderer.invoke("zeno:agent:prompt", message, streamingBehavior, imagePaths),
    clearQueue: () => ipcRenderer.invoke("zeno:agent:queue-clear"),
    abort: () => ipcRenderer.invoke("zeno:agent:abort"),
  },
  session: {
    list: () => ipcRenderer.invoke("zeno:session:list"),
    listForCwd: (cwd) => ipcRenderer.invoke("zeno:session:list-for-cwd", cwd),
    create: () => ipcRenderer.invoke("zeno:session:new"),
    createBlankConversation: () => ipcRenderer.invoke("zeno:session:create-blank"),
    switch: (sessionPath) => ipcRenderer.invoke("zeno:session:switch", sessionPath),
    fork: (entryId) => ipcRenderer.invoke("zeno:session:fork", entryId),
    tree: () => ipcRenderer.invoke("zeno:session:tree"),
    navigateTree: (targetId, options) =>
      ipcRenderer.invoke("zeno:session:navigate-tree", targetId, options),
    compact: (instructions) => ipcRenderer.invoke("zeno:session:compact", instructions),
    setName: (name) => ipcRenderer.invoke("zeno:session:set-name", name),
    clone: () => ipcRenderer.invoke("zeno:session:clone"),
    info: () => ipcRenderer.invoke("zeno:session:info"),
    export: (format, outputPath) => ipcRenderer.invoke("zeno:session:export", format, outputPath),
    deleteFile: (sessionPath) => ipcRenderer.invoke("zeno:session:delete-file", sessionPath),
    exportPick: (format) => ipcRenderer.invoke("zeno:session:export-pick", format),
    import: (inputPath) => ipcRenderer.invoke("zeno:session:import", inputPath),
    importPick: () => ipcRenderer.invoke("zeno:session:import-pick"),
    bash: (command, options) => ipcRenderer.invoke("zeno:session:bash", command, options),
    copyLastAssistant: () => ipcRenderer.invoke("zeno:session:copy-last"),
    share: () => ipcRenderer.invoke("zeno:session:share"),
  },
  runtime: {
    reload: () => ipcRenderer.invoke("zeno:runtime:reload"),
  },
  extensionUi: {
    respond: (response) => ipcRenderer.invoke("zeno:extension-ui:respond", response),
  },
  test: {
    crashHost: () => ipcRenderer.invoke("zeno:test:crash-host"),
  },
};

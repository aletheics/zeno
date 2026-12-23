import { contextBridge } from "electron";
import type { ZenoDesktopApi } from "@zeno/contracts";
import { shellApi } from "./api/shell.ts";
import { petApi } from "./api/pet.ts";
import { piApi } from "./api/pi.ts";
import { workspaceApi } from "./api/workspace.ts";
import { agentApi } from "./api/agent.ts";
import { extensionsApi } from "./api/extensions.ts";

// First-paint pet prefs. The main process passes the saved appearance for the
// pet window only via `--pet-boot=<json>` in `additionalArguments`; expose it as
// `window.__GROK_PET_BOOT__` so `readPetBootPrefs()` has the real color before
// React mounts (no green → picked color flash).
const petBootArg = process.argv.find((arg) => arg.startsWith("--pet-boot="));
if (petBootArg) {
  try {
    const boot = JSON.parse(petBootArg.slice("--pet-boot=".length));
    contextBridge.exposeInMainWorld("__GROK_PET_BOOT__", boot);
  } catch {
    // Malformed boot prefs — fall back to defaults.
  }
}

const api: ZenoDesktopApi = {
  ...shellApi,
  ...petApi,
  ...piApi,
  ...workspaceApi,
  ...agentApi,
  ...extensionsApi,
};

contextBridge.exposeInMainWorld("zeno", api);

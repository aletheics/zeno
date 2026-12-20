import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it } from "vite-plus/test";
import {
  registerLazyIpcHandleGroup,
  type IpcHandleListener,
  type IpcHandleRegistrar,
} from "./lazy-handle-group.ts";

function createRegistrar() {
  const registered = new Map<string, IpcHandleListener>();
  const event = {} as IpcMainInvokeEvent;
  return {
    registrar: {
      handle(channel: string, listener: IpcHandleListener) {
        registered.set(channel, listener);
      },
    } satisfies IpcHandleRegistrar,
    invoke(channel: string, ...args: unknown[]): unknown {
      const listener = registered.get(channel);
      if (!listener) throw new Error(`missing channel ${channel}`);
      return listener(event, ...args);
    },
    channels(): string[] {
      return [...registered.keys()];
    },
  };
}

describe("registerLazyIpcHandleGroup", () => {
  it("registers channels immediately and loads the module once on first invoke", async () => {
    const harness = createRegistrar();
    let loads = 0;
    registerLazyIpcHandleGroup(
      ["demo:ping", "demo:sum"],
      async (ipc) => {
        loads += 1;
        ipc.handle("demo:ping", () => "pong");
        ipc.handle("demo:sum", (_event, a: number, b: number) => a + b);
      },
      harness.registrar,
    );

    expect(harness.channels()).toEqual(["demo:ping", "demo:sum"]);
    expect(loads).toBe(0);
    await expect(harness.invoke("demo:ping")).resolves.toBe("pong");
    expect(harness.invoke("demo:sum", 2, 3)).toBe(5);
    expect(loads).toBe(1);
  });

  it("rejects channels the lazy module did not register", async () => {
    const harness = createRegistrar();
    registerLazyIpcHandleGroup(["demo:missing"], async () => {}, harness.registrar);
    await expect(harness.invoke("demo:missing")).rejects.toThrow(
      "No lazy IPC handler registered for demo:missing",
    );
  });

  it("retries loading after a failed import", async () => {
    const harness = createRegistrar();
    let attempts = 0;
    registerLazyIpcHandleGroup(
      ["demo:flaky"],
      async (ipc) => {
        attempts += 1;
        if (attempts === 1) throw new Error("boom");
        ipc.handle("demo:flaky", () => "ok");
      },
      harness.registrar,
    );
    await expect(harness.invoke("demo:flaky")).rejects.toThrow("boom");
    await expect(harness.invoke("demo:flaky")).resolves.toBe("ok");
    expect(attempts).toBe(2);
  });
});

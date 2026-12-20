import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vite-plus/test";
import { IPC_PROTOCOL_VERSION, type HostEvent } from "@zeno/contracts";
import { OrchestratorToolBridge } from "./orchestrator-tools.ts";

const descriptor = {
  name: "zeno_plan_propose",
  label: "Propose plan",
  description: "Propose a plan",
  promptSnippet: "propose plans",
  parameters: {
    type: "object",
    required: ["goal"],
    properties: { goal: { type: "string" } },
  },
};

function createBridge(timeoutMs?: number) {
  const posted: HostEvent[] = [];
  const bridge = new OrchestratorToolBridge({
    getRuntimeId: () => "runtime-1",
    post: (event) => posted.push(event),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
  const tools: ToolDefinition[] = [];
  const pi = {
    registerTool(tool: ToolDefinition) {
      tools.push(tool);
    },
  } as unknown as ExtensionAPI;
  void bridge.createExtension([descriptor])(pi);
  return { bridge, posted, tools };
}

describe("OrchestratorToolBridge", () => {
  it("registers descriptors as pi tools and bridges calls through main", async () => {
    const { bridge, posted, tools } = createBridge();
    expect(tools).toHaveLength(1);
    const tool = tools[0]!;
    expect(tool.name).toBe("zeno_plan_propose");
    expect(tool.label).toBe("Propose plan");
    expect(tool.promptSnippet).toBe("propose plans");
    expect(tool.parameters).toEqual(descriptor.parameters);

    const resultPromise = tool.execute(
      "call-1",
      { goal: "ship" } as never,
      undefined,
      undefined,
      {} as never,
    );
    expect(posted).toHaveLength(1);
    const request = posted[0];
    expect(request).toMatchObject({
      protocolVersion: IPC_PROTOCOL_VERSION,
      type: "orchestrator.toolRequest",
      runtimeId: "runtime-1",
      toolName: "zeno_plan_propose",
      args: { goal: "ship" },
    });
    if (request?.type !== "orchestrator.toolRequest") throw new Error("wrong event");

    expect(
      bridge.resolveResult({
        protocolVersion: IPC_PROTOCOL_VERSION,
        type: "orchestrator.toolResult",
        requestId: "reply-1",
        toolRequestId: request.toolRequestId,
        ok: true,
        value: { planId: "plan-1" },
      }),
    ).toBe(true);
    const result = await resultPromise;
    expect(result.content).toEqual([{ type: "text", text: '{"planId":"plan-1"}' }]);
    expect(result.details).toEqual({ planId: "plan-1" });
    expect(bridge.pendingCount).toBe(0);
  });

  it("rejects on error results, abort signals and ignored results", async () => {
    const { bridge, posted, tools } = createBridge();
    const tool = tools[0]!;

    const failed = tool.execute(
      "call-2",
      { goal: "x" } as never,
      undefined,
      undefined,
      {} as never,
    );
    const request = posted[0];
    if (request?.type !== "orchestrator.toolRequest") throw new Error("wrong event");
    expect(
      bridge.resolveResult({
        protocolVersion: IPC_PROTOCOL_VERSION,
        type: "orchestrator.toolResult",
        requestId: "reply-2",
        toolRequestId: request.toolRequestId,
        ok: false,
        error: "validation failed",
      }),
    ).toBe(true);
    await expect(failed).rejects.toThrow("validation failed");

    expect(
      bridge.resolveResult({
        protocolVersion: IPC_PROTOCOL_VERSION,
        type: "orchestrator.toolResult",
        requestId: "late",
        toolRequestId: "unknown",
        ok: true,
      }),
    ).toBe(false);

    const controller = new AbortController();
    const aborted = bridge.call("zeno_plan_propose", {}, controller.signal);
    controller.abort();
    await expect(aborted).rejects.toThrow("aborted");

    const rejectAllPromise = bridge.call("zeno_plan_propose", {});
    bridge.rejectAll(new Error("shutting down"));
    await expect(rejectAllPromise).rejects.toThrow("shutting down");
  });

  it("times out a request when main never responds", async () => {
    const { bridge } = createBridge(20);
    await expect(bridge.call("zeno_plan_propose", {})).rejects.toThrow("timed out");
    expect(bridge.pendingCount).toBe(0);
  });

  it("does not post after an already-aborted signal", async () => {
    const { bridge, posted } = createBridge();
    const controller = new AbortController();
    controller.abort();
    await expect(bridge.call("zeno_plan_propose", {}, controller.signal)).rejects.toThrow(
      "aborted",
    );
    expect(posted).toHaveLength(0);
  });
});

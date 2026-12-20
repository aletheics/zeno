import type {
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  IPC_PROTOCOL_VERSION,
  type HostCommand,
  type HostEvent,
  type OrchestratorToolDescriptor,
} from "@zeno/contracts";
import { randomUUID } from "node:crypto";

type ToolResultCommand = Extract<HostCommand, { type: "orchestrator.toolResult" }>;

interface PendingToolCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  cleanupSignal?: () => void;
}

export interface OrchestratorToolBridgeOptions {
  /** Runtime id of the host session; read lazily because tools register before it exists. */
  getRuntimeId: () => string;
  post: (event: HostEvent) => void;
  timeoutMs?: number;
}

const DEFAULT_TOOL_TIMEOUT_MS = 5 * 60_000;

/**
 * Bridges pi custom tools registered in the Agent Host to the deterministic
 * Orchestrator that lives in Electron main. Each call emits
 * `orchestrator.toolRequest` and waits for main's `orchestrator.toolResult`.
 */
export class OrchestratorToolBridge {
  private readonly pending = new Map<string, PendingToolCall>();
  private readonly timeoutMs: number;

  constructor(private readonly options: OrchestratorToolBridgeOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  }

  /** Build an inline extension that registers every descriptor as a pi tool. */
  createExtension(descriptors: readonly OrchestratorToolDescriptor[]): ExtensionFactory {
    return (pi: ExtensionAPI) => {
      for (const descriptor of descriptors) {
        pi.registerTool(this.createToolDefinition(descriptor));
      }
    };
  }

  private createToolDefinition(descriptor: OrchestratorToolDescriptor): ToolDefinition {
    return {
      name: descriptor.name,
      label: descriptor.label,
      description: descriptor.description,
      ...(descriptor.promptSnippet ? { promptSnippet: descriptor.promptSnippet } : {}),
      ...(descriptor.promptGuidelines
        ? { promptGuidelines: [...descriptor.promptGuidelines] }
        : {}),
      parameters: descriptor.parameters as unknown as ToolDefinition["parameters"],
      execute: async (_toolCallId, params, signal) => {
        const value = await this.call(descriptor.name, params, signal);
        return {
          content: [{ type: "text", text: JSON.stringify(value ?? null) }],
          details: value as never,
        };
      },
    };
  }

  call(toolName: string, args: unknown, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted) {
      return Promise.reject(new Error(`Tool ${toolName} was aborted`));
    }
    const toolRequestId = randomUUID();
    return new Promise<unknown>((resolve, reject) => {
      const entry: PendingToolCall = {
        resolve,
        reject,
        timer: setTimeout(() => {
          if (!this.pending.delete(toolRequestId)) return;
          this.cleanup(entry);
          reject(new Error(`Orchestrator tool ${toolName} timed out`));
        }, this.timeoutMs),
      };
      this.pending.set(toolRequestId, entry);

      if (signal) {
        const onAbort = () => {
          if (!this.pending.delete(toolRequestId)) return;
          this.cleanup(entry);
          reject(new Error(`Tool ${toolName} was aborted`));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        entry.cleanupSignal = () => signal.removeEventListener("abort", onAbort);
      }

      try {
        this.options.post({
          protocolVersion: IPC_PROTOCOL_VERSION,
          type: "orchestrator.toolRequest",
          runtimeId: this.options.getRuntimeId(),
          toolRequestId,
          toolName,
          args: args ?? null,
        });
      } catch (error) {
        this.pending.delete(toolRequestId);
        this.cleanup(entry);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  resolveResult(command: ToolResultCommand): boolean {
    const entry = this.pending.get(command.toolRequestId);
    if (!entry) return false;
    this.pending.delete(command.toolRequestId);
    this.cleanup(entry);
    if (command.ok) {
      entry.resolve(command.value ?? null);
    } else {
      entry.reject(new Error(command.error ?? "Orchestrator tool failed"));
    }
    return true;
  }

  rejectAll(error: Error): void {
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      this.cleanup(entry);
      entry.reject(error);
    }
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  private cleanup(entry: PendingToolCall): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.cleanupSignal?.();
  }
}

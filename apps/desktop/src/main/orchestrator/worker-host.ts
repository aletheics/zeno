import { randomUUID } from "node:crypto";
import { utilityProcess, type UtilityProcess } from "electron";
import {
  IPC_PROTOCOL_VERSION,
  isHostEvent,
  type ExtensionUiResponse,
  type HostCommand,
  type HostEvent,
  type HostSnapshot,
} from "@zeno/contracts";

export interface WorkerHostProcessOptions {
  entryPath: string;
  env: Record<string, string>;
  onEvent?: (event: HostEvent) => void;
  onUnexpectedExit?: (exitCode: number, stderr: string) => void;
  helloTimeoutMs?: number;
  requestTimeoutMs?: number;
}

interface PendingRequest {
  resolve: (event: HostEvent) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** Narrow surface WorkerManager depends on (fakeable in tests). */
export interface WorkerHost {
  start(input: {
    cwd: string;
    appendSystemPrompt?: string[];
    tools?: string[];
  }): Promise<HostSnapshot>;
  prompt(message: string): Promise<HostSnapshot>;
  abort(): Promise<void>;
  respondExtensionUi(response: ExtensionUiResponse): void;
  shutdown(): Promise<void>;
  kill(): void;
}

/**
 * One unattended pi worker running in its own Electron utilityProcess, driven
 * over the same host protocol as the foreground Agent Host. Main owns its
 * lifecycle; it is never parked or surfaced as the foreground chat.
 */
export class WorkerHostProcess implements WorkerHost {
  private child: UtilityProcess | undefined;
  private stderr = "";
  private exited = false;
  private expectedStop = false;
  private helloResolve: (() => void) | undefined;
  private helloReject: ((error: Error) => void) | undefined;
  private helloSeen = false;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(private readonly options: WorkerHostProcessOptions) {}

  get running(): boolean {
    return Boolean(this.child) && !this.exited;
  }

  async start(input: {
    cwd: string;
    appendSystemPrompt?: string[];
    tools?: string[];
  }): Promise<HostSnapshot> {
    if (this.child) throw new Error("Worker host already started");
    const helloTimeoutMs = this.options.helloTimeoutMs ?? 5_000;
    const helloPromise = new Promise<void>((resolve, reject) => {
      this.helloResolve = resolve;
      this.helloReject = reject;
      const timer = setTimeout(() => {
        if (!this.helloSeen) {
          reject(new Error("Worker host did not send host.hello in time"));
        }
      }, helloTimeoutMs);
      timer.unref?.();
    });

    const child = utilityProcess.fork(this.options.entryPath, [], {
      env: this.options.env,
      serviceName: "Zeno Worker Host",
      stdio: "pipe",
    });
    this.child = child;
    child.stdout?.on("data", (chunk: Buffer | string) => {
      const text = String(chunk).trim();
      if (text) console.log("[worker-host]", text);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      this.stderr = `${this.stderr}${String(chunk)}`.slice(-8000);
    });
    child.on("message", (message: unknown) => this.handleMessage(message));
    child.on("exit", (code: number | null) => this.handleExit(code ?? -1));

    try {
      await helloPromise;
    } catch (error) {
      this.kill();
      throw error;
    }

    const event = await this.request(
      (requestId) => ({
        protocolVersion: IPC_PROTOCOL_VERSION,
        type: "host.start",
        requestId,
        cwd: input.cwd,
        persistSession: true,
        ...(input.appendSystemPrompt?.length
          ? { appendSystemPrompt: input.appendSystemPrompt }
          : {}),
        ...(input.tools ? { tools: input.tools } : {}),
      }),
      (candidate) => candidate.type === "host.ready",
      this.options.requestTimeoutMs ?? 30_000,
    );
    if (event.type !== "host.ready") {
      throw new Error("Worker host returned an unexpected start response");
    }
    return event.snapshot;
  }

  prompt(message: string): Promise<HostSnapshot> {
    return this.request(
      (requestId) => ({
        protocolVersion: IPC_PROTOCOL_VERSION,
        type: "agent.prompt",
        requestId,
        message,
      }),
      (candidate) => candidate.type === "runtime.snapshot",
      undefined,
    ).then((event) => {
      if (event.type !== "runtime.snapshot") throw new Error("Unexpected prompt response");
      return event.snapshot;
    });
  }

  async abort(): Promise<void> {
    if (!this.running) return;
    await this.request(
      (requestId) => ({
        protocolVersion: IPC_PROTOCOL_VERSION,
        type: "agent.abort",
        requestId,
      }),
      (candidate) => candidate.type === "runtime.snapshot",
      20_000,
    );
  }

  respondExtensionUi(response: ExtensionUiResponse): void {
    this.post({
      protocolVersion: IPC_PROTOCOL_VERSION,
      type: "extensionUi.respond",
      requestId: randomUUID(),
      runtimeId: response.runtimeId,
      response,
    });
  }

  async shutdown(): Promise<void> {
    const child = this.child;
    if (!child || this.exited) return;
    this.expectedStop = true;
    try {
      await this.request(
        (requestId) => ({
          protocolVersion: IPC_PROTOCOL_VERSION,
          type: "host.shutdown",
          requestId,
        }),
        (candidate) => candidate.type === "host.stopped",
        2_000,
      );
    } catch {
      // Host may already be gone; kill below.
    }
    if (!this.exited) {
      try {
        child.kill();
      } catch {
        // already dead
      }
    }
  }

  kill(): void {
    this.expectedStop = true;
    try {
      this.child?.kill();
    } catch {
      // already dead
    }
  }

  private post(command: HostCommand): void {
    if (!this.child || this.exited) throw new Error("Worker host is not running");
    this.child.postMessage(command);
  }

  private request(
    build: (requestId: string) => HostCommand,
    accept: (event: HostEvent) => boolean,
    timeoutMs: number | undefined,
  ): Promise<HostEvent> {
    if (!this.child || this.exited) {
      return Promise.reject(new Error("Worker host is not running"));
    }
    const command = build(randomUUID());
    return new Promise<HostEvent>((resolve, reject) => {
      const entry: PendingRequest = {
        resolve: (event) => {
          if (accept(event)) resolve(event);
          else
            reject(new Error(`Worker host returned unexpected ${event.type} for ${command.type}`));
        },
        reject,
      };
      if (timeoutMs !== undefined) {
        entry.timer = setTimeout(() => {
          if (!this.pending.delete(command.requestId)) return;
          reject(new Error(`Worker host timed out handling ${command.type}`));
        }, timeoutMs);
        entry.timer.unref?.();
      }
      this.pending.set(command.requestId, entry);
      try {
        this.child!.postMessage(command);
      } catch (error) {
        this.pending.delete(command.requestId);
        if (entry.timer) clearTimeout(entry.timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handleMessage(raw: unknown): void {
    if (!isHostEvent(raw)) return;
    const message = raw;
    this.options.onEvent?.(message);
    if (message.type === "host.hello") {
      this.helloSeen = true;
      this.helloResolve?.();
      return;
    }
    if ("requestId" in message && typeof message.requestId === "string") {
      const pending = this.pending.get(message.requestId);
      if (!pending) return;
      this.pending.delete(message.requestId);
      if (pending.timer) clearTimeout(pending.timer);
      if (message.type === "host.error") {
        const error = new Error(message.message) as NodeJS.ErrnoException;
        error.code = message.code;
        pending.reject(error);
      } else {
        pending.resolve(message);
      }
    }
  }

  private handleExit(exitCode: number): void {
    this.exited = true;
    const error = new Error(`Worker host exited with code ${exitCode}`);
    this.helloReject?.(error);
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    if (!this.expectedStop) {
      this.options.onUnexpectedExit?.(exitCode, this.stderr);
    }
  }
}

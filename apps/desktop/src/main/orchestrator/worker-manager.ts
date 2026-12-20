import type { ExtensionUiResponse, HostEvent, Task } from "@zeno/contracts";
import { randomUUID } from "node:crypto";
import { createTaskWorktree } from "../workspace/worktrees.ts";
import type { OrchestratorDispatcher } from "./orchestrator.ts";
import { buildWorkerPrompt, WORKER_SYSTEM_PROMPT } from "./prompts.ts";
import { isActiveRunStatus } from "./state-machines.ts";
import type { OrchestratorStore } from "./store.ts";
import { WorkerHostProcess, type WorkerHost } from "./worker-host.ts";

export interface WorkerManagerOptions {
  store: OrchestratorStore;
  /** Directory under which this project's task worktrees are created. */
  worktreeRoot: (projectPath: string) => string;
  branchPrefix?: string;
  newId?: () => string;
  onChanged?: () => void;
  onError?: (error: unknown) => void;
  /** Injectable host factory; defaults to WorkerHostProcess (Electron utilityProcess). */
  createWorkerHost?: (callbacks: {
    onEvent: (event: HostEvent) => void;
    onUnexpectedExit: (exitCode: number, stderr: string) => void;
  }) => WorkerHost;
  /** Required unless createWorkerHost is supplied. */
  workerHostOptions?: {
    entryPath: string;
    env: Record<string, string>;
  };
}

interface WorkerRuntime {
  taskId: string;
  runId: string;
  sessionId: string;
  workspaceId: string;
  worker: WorkerHost;
  settled: boolean;
  cancelRequested: boolean;
  runtimeId?: string;
}

type SettleOutcome = "succeeded" | "failed" | "cancelled";

/**
 * Owns task execution: one worktree + one unattended pi utilityProcess per
 * AgentRun. Writes every RuntimeEvent to the run event log and settles the
 * run/task through the state machines when the worker finishes, fails, is
 * cancelled, or its process exits unexpectedly.
 */
export class WorkerManager implements OrchestratorDispatcher {
  private readonly workers = new Map<string, WorkerRuntime>();
  private readonly newId: () => string;

  constructor(private readonly options: WorkerManagerOptions) {
    this.newId = options.newId ?? (() => randomUUID());
  }

  async startTask(task: Task): Promise<void> {
    if (this.workers.has(task.id)) {
      throw new Error(`Task ${task.id} already has an active worker`);
    }
    const store = this.options.store;
    const project = store.getProject(task.projectId);
    if (!project) throw new Error(`Unknown project: ${task.projectId}`);

    // 1. Isolated worktree + workspace record.
    const worktree = await createTaskWorktree({
      repoCwd: project.path,
      rootDir: this.options.worktreeRoot(project.path),
      taskId: task.id,
      taskTitle: task.title,
      ...(this.options.branchPrefix ? { branchPrefix: this.options.branchPrefix } : {}),
    });
    const workspace = store.createWorkspace({
      id: this.newId(),
      projectId: project.id,
      taskId: task.id,
      path: worktree.path,
      branch: worktree.branch,
      ...(worktree.baseCommit ? { baseCommit: worktree.baseCommit } : {}),
    });
    store.transitionWorkspace(workspace.id, "ready");

    // 2. Agent session (pi owns the transcript file; Zeno binds it on ready) + run.
    const agentId = this.ensureDeveloperAgent();
    const session = store.createSession({
      id: this.newId(),
      agentId,
      piSessionFile: "",
      cwd: worktree.path,
    });
    const attempt = store.listRunsByTask(task.id).length + 1;
    const run = store.createRun({
      id: this.newId(),
      taskId: task.id,
      agentId,
      sessionId: session.id,
      workspaceId: workspace.id,
      attempt,
      dispatchId: this.newId(),
    });
    store.transitionRun(run.id, "starting");

    const runtime: WorkerRuntime = {
      taskId: task.id,
      runId: run.id,
      sessionId: session.id,
      workspaceId: workspace.id,
      worker: undefined as unknown as WorkerHost,
      settled: false,
      cancelRequested: false,
    };
    runtime.worker = this.createWorker(runtime);
    this.workers.set(task.id, runtime);

    try {
      const snapshot = await runtime.worker.start({
        cwd: worktree.path,
        appendSystemPrompt: [WORKER_SYSTEM_PROMPT],
      });
      runtime.runtimeId = snapshot.runtimeId;
      if (snapshot.sessionFile) {
        store.updateSessionFile(session.id, snapshot.sessionFile);
      }
      store.transitionRun(run.id, "running");
      this.notifyChanged();
      const prompt = buildWorkerPrompt(task, {
        workspacePath: worktree.path,
        branch: worktree.branch,
      });
      void runtime.worker
        .prompt(prompt)
        .then(() => {
          this.settle(runtime, runtime.cancelRequested ? "cancelled" : "succeeded");
        })
        .catch((error: unknown) => {
          this.settle(runtime, runtime.cancelRequested ? "cancelled" : "failed", error);
        });
    } catch (error) {
      this.settle(runtime, "failed", error);
      throw error;
    }
  }

  async cancelTask(taskId: string): Promise<void> {
    const runtime = this.workers.get(taskId);
    if (!runtime) return;
    runtime.cancelRequested = true;
    try {
      await runtime.worker.abort();
    } catch (error) {
      this.options.onError?.(error);
    }
    this.settle(runtime, "cancelled");
  }

  /** Kill all worker hosts without state transitions (used on app quit). */
  disposeAll(): void {
    for (const runtime of this.workers.values()) {
      runtime.settled = true;
      runtime.worker.kill();
    }
    this.workers.clear();
  }

  private createWorker(runtime: WorkerRuntime): WorkerHost {
    if (this.options.createWorkerHost) {
      return this.options.createWorkerHost({
        onEvent: (event) => this.handleWorkerEvent(runtime, event),
        onUnexpectedExit: (exitCode, stderr) => this.handleWorkerExit(runtime, exitCode, stderr),
      });
    }
    const host = this.options.workerHostOptions;
    if (!host) throw new Error("WorkerManager requires workerHostOptions or createWorkerHost");
    return new WorkerHostProcess({
      entryPath: host.entryPath,
      env: host.env,
      onEvent: (event) => this.handleWorkerEvent(runtime, event),
      onUnexpectedExit: (exitCode, stderr) => this.handleWorkerExit(runtime, exitCode, stderr),
    });
  }

  private ensureDeveloperAgent(): string {
    const store = this.options.store;
    if (store.getAgent("developer")) return "developer";
    try {
      store.createAgent({
        id: "developer",
        role: "developer",
        name: "Developer",
        capabilities: ["read", "write", "edit", "bash"],
      });
    } catch {
      // Another concurrent start seeded it first.
    }
    return "developer";
  }

  private handleWorkerEvent(runtime: WorkerRuntime, event: HostEvent): void {
    if (event.type === "extensionUi.request") {
      const response: ExtensionUiResponse = {
        runtimeId: event.runtimeId,
        requestId: event.requestId,
        ok: false,
        error: "Worker sessions run unattended and cannot ask interactively",
      };
      try {
        runtime.worker.respondExtensionUi(response);
      } catch (error) {
        this.options.onError?.(error);
      }
      return;
    }
    if (event.type !== "runtime.event" || runtime.settled) return;
    try {
      this.options.store.appendRunEvent(
        runtime.runId,
        runtime.taskId,
        event.event.type,
        event.event,
      );
    } catch (error) {
      this.options.onError?.(error);
    }
  }

  private handleWorkerExit(runtime: WorkerRuntime, exitCode: number, stderr: string): void {
    if (runtime.settled) return;
    const detail = stderr.trim() ? `: ${stderr.replace(/\s+/g, " ").trim().slice(0, 500)}` : "";
    this.settle(
      runtime,
      runtime.cancelRequested ? "cancelled" : "failed",
      new Error(`Worker host exited with code ${exitCode}${detail}`),
    );
  }

  private settle(runtime: WorkerRuntime, outcome: SettleOutcome, error?: unknown): void {
    if (runtime.settled) return;
    runtime.settled = true;
    const store = this.options.store;
    const message =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : error === undefined
            ? undefined
            : JSON.stringify(error);
    const cancelled = runtime.cancelRequested || outcome === "cancelled";
    try {
      const run = store.getRun(runtime.runId);
      if (run && isActiveRunStatus(run.status)) {
        if (cancelled) {
          store.transitionRun(runtime.runId, "cancelled", { exitReason: "cancelled" });
        } else if (outcome === "succeeded") {
          store.transitionRun(runtime.runId, "succeeded", { exitReason: "agent_settled" });
        } else {
          store.transitionRun(runtime.runId, "failed", {
            exitReason: "worker_error",
            ...(message ? { error: message } : {}),
          });
        }
      }
      const task = store.getTask(runtime.taskId);
      if (task?.status === "running") {
        if (cancelled) store.transitionTask(task.id, "cancelled");
        else if (outcome === "succeeded") store.transitionTask(task.id, "waiting_review");
        else store.transitionTask(task.id, "failed");
      }
    } catch (settleError) {
      this.options.onError?.(settleError);
    }
    this.workers.delete(runtime.taskId);
    void runtime.worker.shutdown().catch(() => runtime.worker.kill());
    this.notifyChanged();
  }

  private notifyChanged(): void {
    try {
      this.options.onChanged?.();
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}

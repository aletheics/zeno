import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { IPC_PROTOCOL_VERSION, type HostEvent, type HostSnapshot } from "@zeno/contracts";
import { openOrchestratorDatabase, type OrchestratorDatabase } from "./db/database.ts";
import { ensureDefaultAgents } from "./default-agents.ts";
import { Orchestrator } from "./orchestrator.ts";
import { OrchestratorStore } from "./store.ts";
import { WorkerManager } from "./worker-manager.ts";
import type { WorkerHost } from "./worker-host.ts";

const tempDirs: string[] = [];
let db: OrchestratorDatabase | undefined;

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

class FakeWorkerHost implements WorkerHost {
  readonly starts: Array<{ cwd: string; appendSystemPrompt?: string[] }> = [];
  readonly prompts: string[] = [];
  readonly responses: unknown[] = [];
  aborted = false;
  shutdownCalls = 0;
  killed = false;
  private resolvePrompt: ((snapshot: HostSnapshot) => void) | undefined;
  private rejectPrompt: ((error: Error) => void) | undefined;

  constructor(
    private readonly callbacks: {
      onEvent: (event: HostEvent) => void;
      onUnexpectedExit: (exitCode: number, stderr: string) => void;
    },
  ) {}

  async start(input: {
    cwd: string;
    appendSystemPrompt?: string[];
    tools?: string[];
  }): Promise<HostSnapshot> {
    this.starts.push({
      cwd: input.cwd,
      ...(input.appendSystemPrompt ? { appendSystemPrompt: input.appendSystemPrompt } : {}),
    });
    return {
      runtimeId: `worker-rt-${this.starts.length}`,
      sequence: 0,
      cwd: input.cwd,
      agentDir: "/agent",
      sessionId: "pi-session-1",
      sessionFile: "/sessions/worker.jsonl",
      slashCommands: [],
      queuedMessages: { steering: [], followUp: [] },
      activeTools: [],
      projectTrusted: true,
      resources: { extensions: 0, skills: 0, prompts: 0, themes: 0, contextFiles: 0 },
      configuredPackages: { global: 0, project: 0 },
      diagnostics: [],
    };
  }

  prompt(message: string): Promise<HostSnapshot> {
    this.prompts.push(message);
    return new Promise<HostSnapshot>((resolve, reject) => {
      this.resolvePrompt = resolve;
      this.rejectPrompt = reject;
    });
  }

  finishPrompt(): void {
    this.resolvePrompt?.({} as HostSnapshot);
  }

  failPrompt(error: Error): void {
    this.rejectPrompt?.(error);
  }

  async abort(): Promise<void> {
    this.aborted = true;
  }

  respondExtensionUi(response: unknown): void {
    this.responses.push(response);
  }

  async shutdown(): Promise<void> {
    this.shutdownCalls += 1;
  }

  kill(): void {
    this.killed = true;
  }

  emitRuntimeEvent(event: HostEvent): void {
    this.callbacks.onEvent(event);
  }

  crash(exitCode: number, stderr: string): void {
    this.callbacks.onUnexpectedExit(exitCode, stderr);
  }
}

function createTempRepo(): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), "zeno-worker-manager-"));
  tempDirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  const git = (args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  git(["init"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Zeno Test"]);
  writeFileSync(join(repo, "README.md"), "hello\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  return { root, repo };
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function createHarness(repo: string, root: string) {
  db = openOrchestratorDatabase(":memory:");
  const store = new OrchestratorStore(db);
  ensureDefaultAgents(store);
  store.createProject({ id: "p1", path: repo, name: "repo" });
  const hosts: FakeWorkerHost[] = [];
  const onChanged = vi.fn();
  const onError = vi.fn();
  const manager = new WorkerManager({
    store,
    worktreeRoot: () => join(root, "worktrees"),
    onChanged,
    onError,
    createWorkerHost: (callbacks) => {
      const host = new FakeWorkerHost(callbacks);
      hosts.push(host);
      return host;
    },
  });
  const orchestrator = new Orchestrator(store, { maxConcurrency: 1, onError });
  orchestrator.setDispatcher(manager);
  return { store, manager, orchestrator, hosts, onChanged, onError };
}

const draftTask = (id: string) => ({
  id,
  title: `Implement ${id}`,
  description: `Do ${id}`,
  acceptanceCriteria: [`${id} works`],
  priority: "high",
  estimatedComplexity: "small",
  requiredCapabilities: ["typescript"],
  dependsOn: [],
});

describe("WorkerManager", () => {
  it("runs an approved task in a fresh worktree, records events and settles on success", async () => {
    const { repo, root } = createTempRepo();
    const { store, orchestrator, hosts, onChanged } = createHarness(repo, root);
    const proposed = await orchestrator.proposePlan("p1", {
      goal: "Ship feature",
      tasks: [draftTask("a")],
    });
    await orchestrator.approvePlan(proposed.plan.id);
    await waitFor(() => hosts.length === 1 && hosts[0]!.prompts.length === 1);

    const runningTask = store.getTask("a");
    expect(runningTask?.status).toBe("running");
    const runs = store.listRunsByTask("a");
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe("running");
    expect(runs[0]?.attempt).toBe(1);

    const host = hosts[0]!;
    expect(host.starts[0]?.cwd).not.toBe(repo);
    expect(existsSync(join(host.starts[0]!.cwd, ".git"))).toBe(true);
    expect(host.starts[0]?.appendSystemPrompt?.[0]).toContain("Developer worker");
    expect(host.prompts[0]).toContain("Task a: Implement a");
    expect(host.prompts[0]).toContain("Acceptance criteria:");

    host.emitRuntimeEvent({
      protocolVersion: IPC_PROTOCOL_VERSION,
      type: "runtime.event",
      runtimeId: "worker-rt-1",
      sequence: 1,
      event: { type: "agent.started" },
    });
    expect(store.listRunEvents(runs[0]!.id).map((event) => event.type)).toEqual(["agent.started"]);

    host.finishPrompt();
    await waitFor(() => store.getTask("a")?.status === "waiting_review");
    expect(store.getRun(runs[0]!.id)?.status).toBe("succeeded");
    expect(store.getRun(runs[0]!.id)?.exitReason).toBe("agent_settled");
    await waitFor(() => host.shutdownCalls === 1);
    expect(onChanged).toHaveBeenCalled();
    const workspace = store.getWorkspace(runs[0]!.workspaceId!);
    expect(workspace?.status).toBe("ready");
  });

  it("marks the task failed when the worker reports an error or exits unexpectedly", async () => {
    const { repo, root } = createTempRepo();
    const { store, orchestrator, hosts } = createHarness(repo, root);
    const first = await orchestrator.proposePlan("p1", {
      goal: "Fail path",
      tasks: [draftTask("a")],
    });
    await orchestrator.approvePlan(first.plan.id);
    await waitFor(() => hosts.length === 1 && hosts[0]!.prompts.length === 1);
    hosts[0]!.failPrompt(new Error("provider exploded"));
    await waitFor(() => store.getTask("a")?.status === "failed");
    expect(store.listRunsByTask("a")[0]?.status).toBe("failed");
    expect(store.listRunsByTask("a")[0]?.error).toContain("provider exploded");

    const second = await orchestrator.proposePlan("p1", {
      goal: "Crash path",
      tasks: [draftTask("b")],
    });
    await orchestrator.approvePlan(second.plan.id);
    await waitFor(() => hosts.length === 2 && hosts[1]!.prompts.length === 1);
    hosts[1]!.crash(1, "OOM");
    await waitFor(() => store.getTask("b")?.status === "failed");
    const run = store.listRunsByTask("b")[0];
    expect(run?.status).toBe("failed");
    expect(run?.error).toContain("Worker host exited with code 1");
  });

  it("cancels a running task and its run", async () => {
    const { repo, root } = createTempRepo();
    const { store, orchestrator, hosts } = createHarness(repo, root);
    const proposed = await orchestrator.proposePlan("p1", {
      goal: "Cancel path",
      tasks: [draftTask("a")],
    });
    await orchestrator.approvePlan(proposed.plan.id);
    await waitFor(() => hosts.length === 1 && hosts[0]!.prompts.length === 1);
    const cancelled = await orchestrator.cancelTask("a");
    expect(cancelled.status).toBe("cancelled");
    expect(hosts[0]!.aborted).toBe(true);
    expect(store.listRunsByTask("a")[0]?.status).toBe("cancelled");
    await waitFor(() => hosts[0]!.shutdownCalls === 1);
  });

  it("answers worker extension UI requests with a refusal instead of hanging", async () => {
    const { repo, root } = createTempRepo();
    const { orchestrator, hosts } = createHarness(repo, root);
    const proposed = await orchestrator.proposePlan("p1", {
      goal: "Extension UI",
      tasks: [draftTask("a")],
    });
    await orchestrator.approvePlan(proposed.plan.id);
    await waitFor(() => hosts.length === 1 && hosts[0]!.prompts.length === 1);
    hosts[0]!.emitRuntimeEvent({
      protocolVersion: IPC_PROTOCOL_VERSION,
      type: "extensionUi.request",
      runtimeId: "worker-rt-1",
      requestId: "ui-1",
      method: "confirm",
      args: { title: "ok?" },
    });
    expect(hosts[0]!.responses).toHaveLength(1);
    expect(hosts[0]!.responses[0]).toMatchObject({ ok: false, requestId: "ui-1" });
  });
});

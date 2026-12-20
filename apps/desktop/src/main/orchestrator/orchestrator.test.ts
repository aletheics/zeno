import { afterEach, describe, expect, it } from "vite-plus/test";
import { openOrchestratorDatabase, type OrchestratorDatabase } from "./db/database.ts";
import { Orchestrator, OrchestratorError, planApprovalId } from "./orchestrator.ts";
import { OrchestratorStore } from "./store.ts";

let db: OrchestratorDatabase | undefined;

afterEach(() => {
  db?.close();
  db = undefined;
});

function createHarness(options: { maxConcurrency?: number } = {}) {
  db = openOrchestratorDatabase(":memory:");
  const store = new OrchestratorStore(db);
  store.createProject({ id: "p1", path: "C:/repo", name: "repo" });
  let idCounter = 0;
  const orchestrator = new Orchestrator(store, {
    ...(options.maxConcurrency !== undefined ? { maxConcurrency: options.maxConcurrency } : {}),
    newId: () => `id-${++idCounter}`,
  });
  return { store, orchestrator };
}

const task = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Task ${id}`,
  description: `Implement ${id}`,
  acceptanceCriteria: [`${id} works`],
  priority: "medium",
  estimatedComplexity: "small",
  requiredCapabilities: ["typescript"],
  dependsOn: [],
  ...overrides,
});

describe("Orchestrator", () => {
  it("validates and persists a proposed plan as awaiting approval with a plan approval", async () => {
    const { store, orchestrator } = createHarness();
    const proposed = await orchestrator.proposePlan("p1", {
      goal: "Build the feature",
      tasks: [task("a"), task("b", { dependsOn: ["a"] })],
    });
    expect(proposed.plan.status).toBe("awaiting_approval");
    expect(proposed.plan.id).toBe("id-1");
    expect(proposed.tasks.map((t) => t.id)).toEqual(["a", "b"]);
    expect(proposed.tasks.every((t) => t.status === "pending")).toBe(true);
    expect(proposed.approval.kind).toBe("plan");
    expect(proposed.approval.status).toBe("pending");
    expect(proposed.approval.id).toBe(planApprovalId(proposed.plan.id));
    expect(store.getPlan(proposed.plan.id)?.status).toBe("awaiting_approval");
  });

  it("rejects invalid plans and unknown projects before persisting anything", async () => {
    const { store, orchestrator } = createHarness();
    await expect(
      orchestrator.proposePlan("p1", {
        goal: "Bad",
        tasks: [task("a", { dependsOn: ["b"] }), task("b", { dependsOn: ["a"] })],
      }),
    ).rejects.toThrow(/dependency_cycle/);
    await expect(
      orchestrator.proposePlan("p1", {
        goal: "Bad",
        tasks: [task("a", { acceptanceCriteria: [] })],
      }),
    ).rejects.toThrow(/missing_acceptance_criteria/);
    await expect(
      orchestrator.proposePlan("p1", { goal: "Bad", tasks: [null, "nope"] }),
    ).rejects.toThrow(/invalid_task/);
    await expect(
      orchestrator.proposePlan("missing", { goal: "x", tasks: [task("a")] }),
    ).rejects.toThrow(OrchestratorError);
    expect(store.listPlans()).toEqual([]);
  });

  it("approves a plan, decides the approval and promotes root tasks on the first tick", async () => {
    const { store, orchestrator } = createHarness();
    const { plan } = await orchestrator.proposePlan("p1", {
      goal: "Ship",
      tasks: [task("a"), task("b", { dependsOn: ["a"] })],
    });
    const { plan: approved, tick } = await orchestrator.approvePlan(plan.id, "aletheic");
    expect(approved.status).toBe("executing");
    expect(approved.approvedBy).toBe("aletheic");
    expect(store.getApproval(planApprovalId(plan.id))?.status).toBe("approved");
    expect(tick.promoted).toEqual(["a"]);
    expect(tick.ready).toEqual(["a"]);
    expect(store.getTask("a")?.status).toBe("ready");
    expect(store.getTask("b")?.status).toBe("pending");
  });

  it("respects the global concurrency limit and priority order when choosing ready tasks", async () => {
    const { orchestrator } = createHarness({ maxConcurrency: 1 });
    const { plan } = await orchestrator.proposePlan("p1", {
      goal: "Parallel",
      tasks: [task("low", { priority: "low" }), task("urgent", { priority: "urgent" })],
    });
    const { tick } = await orchestrator.approvePlan(plan.id);
    expect(tick.promoted.sort()).toEqual(["low", "urgent"]);
    expect(tick.ready).toEqual(["urgent"]);
  });

  it("blocks dependents after cancellation and can retry a failed task", async () => {
    const { store, orchestrator } = createHarness();
    const { plan } = await orchestrator.proposePlan("p1", {
      goal: "Cancel path",
      tasks: [task("a"), task("b", { dependsOn: ["a"] })],
    });
    await orchestrator.approvePlan(plan.id);
    await orchestrator.cancelTask("a");
    const tick = await orchestrator.tick();
    expect(tick.blocked).toEqual(["b"]);
    expect(store.getTask("b")?.status).toBe("blocked");

    // Retry a failed task moves it back to ready.
    await orchestrator.cancelTask("b"); // blocked -> cancelled is allowed, reset scenario below
    expect(store.getTask("b")?.status).toBe("cancelled");

    const { plan: plan2 } = await orchestrator.proposePlan("p1", {
      goal: "Retry path",
      tasks: [task("c")],
    });
    await orchestrator.approvePlan(plan2.id);
    store.transitionTask("c", "running");
    store.transitionTask("c", "failed");
    await expect(orchestrator.retryTask("c")).resolves.toMatchObject({ status: "ready" });
    await expect(orchestrator.retryTask("c")).rejects.toThrow(OrchestratorError);
  });

  it("rejects a proposed plan and its approval", async () => {
    const { store, orchestrator } = createHarness();
    const { plan } = await orchestrator.proposePlan("p1", {
      goal: "Nope",
      tasks: [task("a")],
    });
    const cancelled = await orchestrator.rejectPlan(plan.id);
    expect(cancelled.status).toBe("cancelled");
    expect(store.getApproval(planApprovalId(plan.id))?.status).toBe("rejected");
    await expect(orchestrator.approvePlan(plan.id)).rejects.toThrow(OrchestratorError);
  });

  it("dispatches selected ready tasks through the dispatcher and fails tasks whose dispatch throws", async () => {
    const { store, orchestrator } = createHarness();
    const started: string[] = [];
    orchestrator.setDispatcher({
      startTask: async (task) => {
        started.push(task.id);
        if (task.id === "bad") throw new Error("worktree failed");
      },
    });
    const { plan } = await orchestrator.proposePlan("p1", {
      goal: "Dispatch",
      tasks: [task("good"), task("bad")],
    });
    await orchestrator.approvePlan(plan.id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started.sort()).toEqual(["bad", "good"]);
    expect(store.getTask("good")?.status).toBe("running");
    expect(store.getTask("bad")?.status).toBe("failed");
  });

  it("delegates cancellation of running tasks to the dispatcher and recovers active runs on restart", async () => {
    const { store, orchestrator } = createHarness();
    const cancelled: string[] = [];
    orchestrator.setDispatcher({
      startTask: async () => {},
      cancelTask: async (taskId) => {
        cancelled.push(taskId);
        store.transitionTask(taskId, "cancelled");
      },
    });
    const { plan } = await orchestrator.proposePlan("p1", {
      goal: "Cancel dispatch",
      tasks: [task("a")],
    });
    await orchestrator.approvePlan(plan.id);
    expect(store.getTask("a")?.status).toBe("running");
    await expect(orchestrator.cancelTask("a")).resolves.toMatchObject({ status: "cancelled" });
    expect(cancelled).toEqual(["a"]);

    // Restart recovery marks an active run interrupted and its task failed.
    store.createAgent({ id: "dev", role: "developer", name: "Dev" });
    store.createSession({
      id: "sess",
      agentId: "dev",
      piSessionFile: "s.jsonl",
      cwd: "C:/repo",
    });
    const { plan: plan2 } = await orchestrator.proposePlan("p1", {
      goal: "Recover",
      tasks: [task("b")],
    });
    orchestrator.setDispatcher(undefined);
    await orchestrator.approvePlan(plan2.id);
    store.transitionTask("b", "running");
    store.createRun({
      id: "run-b",
      taskId: "b",
      agentId: "dev",
      sessionId: "sess",
      attempt: 1,
      dispatchId: "dispatch-b",
    });
    store.transitionRun("run-b", "starting");
    expect(orchestrator.recoverInterruptedRuns()).toBe(1);
    expect(store.getRun("run-b")?.status).toBe("interrupted");
    expect(store.getTask("b")?.status).toBe("failed");
  });
});

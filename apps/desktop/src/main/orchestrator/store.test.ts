import { afterEach, describe, expect, it } from "vite-plus/test";
import { openOrchestratorDatabase, type OrchestratorDatabase } from "./db/database.ts";
import {
  OrchestratorConflictError,
  OrchestratorStore,
  OrchestratorStoreError,
  OrchestratorTransitionError,
} from "./store.ts";

let db: OrchestratorDatabase | undefined;
let clock = 0;

afterEach(() => {
  db?.close();
  db = undefined;
});

function createStore(): OrchestratorStore {
  db = openOrchestratorDatabase(":memory:");
  clock = 0;
  return new OrchestratorStore(db, () => {
    clock += 1;
    return `2026-12-20T00:00:${String(clock).padStart(2, "0")}.000Z`;
  });
}

function seed(store: OrchestratorStore) {
  store.createProject({ id: "p1", path: "C:/repo", name: "repo" });
  store.createPlan({ id: "plan1", projectId: "p1", goal: "ship" });
  store.createAgent({ id: "dev", role: "developer", name: "Developer" });
  store.createSession({
    id: "sess1",
    agentId: "dev",
    piSessionFile: "C:/pi/sess1.jsonl",
    cwd: "C:/repo",
  });
}

const baseTask = {
  planId: "plan1",
  projectId: "p1",
  description: "Do it",
  acceptanceCriteria: ["tests pass"],
  priority: "high" as const,
  estimatedComplexity: "small",
  requiredCapabilities: ["typescript"],
};

describe("OrchestratorStore", () => {
  it("creates plans and tasks with dependencies, and reads them back", () => {
    const store = createStore();
    seed(store);
    const t1 = store.createTask({ ...baseTask, id: "t1", title: "One" });
    expect(t1.status).toBe("pending");
    const t2 = store.createTask({
      ...baseTask,
      id: "t2",
      title: "Two",
      dependsOn: ["t1"],
      fileScopes: ["src/a.ts"],
      suggestedAgentRole: "developer",
    });
    expect(t2.dependsOn).toEqual(["t1"]);
    expect(t2.fileScopes).toEqual(["src/a.ts"]);
    expect(t2.suggestedAgentRole).toBe("developer");
    expect(store.listTasks("plan1").map((task) => task.id)).toEqual(["t1", "t2"]);
  });

  it("rejects dependencies on missing or other-plan tasks", () => {
    const store = createStore();
    seed(store);
    expect(() =>
      store.createTask({ ...baseTask, id: "t1", title: "One", dependsOn: ["missing"] }),
    ).toThrow(OrchestratorStoreError);
    store.createPlan({ id: "plan2", projectId: "p1", goal: "other" });
    store.createTask({ ...baseTask, id: "other", planId: "plan2", title: "Other" });
    expect(() =>
      store.createTask({ ...baseTask, id: "t2", title: "Two", dependsOn: ["other"] }),
    ).toThrow(OrchestratorStoreError);
  });

  it("guards plan transitions and records approval metadata", () => {
    const store = createStore();
    seed(store);
    expect(() => store.transitionPlan("plan1", "approved")).toThrow(OrchestratorTransitionError);
    store.transitionPlan("plan1", "awaiting_approval");
    const approved = store.transitionPlan("plan1", "approved", { approvedBy: "aletheic" });
    expect(approved.status).toBe("approved");
    expect(approved.approvedBy).toBe("aletheic");
    expect(approved.approvedAt).toBeTruthy();
    store.transitionPlan("plan1", "executing");
    expect(store.transitionPlan("plan1", "completed").status).toBe("completed");
    expect(() => store.transitionPlan("plan1", "executing")).toThrow(OrchestratorTransitionError);
  });

  it("enforces task state transitions", () => {
    const store = createStore();
    seed(store);
    store.createTask({ ...baseTask, id: "t1", title: "One" });
    expect(() => store.transitionTask("t1", "running")).toThrow(OrchestratorTransitionError);
    store.transitionTask("t1", "ready");
    store.transitionTask("t1", "running");
    expect(() => store.transitionTask("t1", "completed")).toThrow(OrchestratorTransitionError);
    store.transitionTask("t1", "waiting_review");
    store.transitionTask("t1", "needs_fix");
    store.transitionTask("t1", "ready");
    expect(store.getTask("t1")?.status).toBe("ready");
  });

  it("runs through queued -> running -> succeeded and enforces one active run per task", () => {
    const store = createStore();
    seed(store);
    store.createTask({ ...baseTask, id: "t1", title: "One" });
    const run = store.createRun({
      id: "run1",
      taskId: "t1",
      agentId: "dev",
      sessionId: "sess1",
      attempt: 1,
      dispatchId: "dispatch-1",
    });
    expect(run.status).toBe("queued");
    expect(store.countActiveRuns()).toBe(1);
    expect(() =>
      store.createRun({
        id: "run2",
        taskId: "t1",
        agentId: "dev",
        sessionId: "sess1",
        attempt: 2,
        dispatchId: "dispatch-2",
      }),
    ).toThrow();

    store.transitionRun("run1", "starting");
    const running = store.transitionRun("run1", "running");
    expect(running.startedAt).toBeTruthy();
    expect(() => store.transitionRun("run1", "queued")).toThrow(OrchestratorTransitionError);
    const done = store.transitionRun("run1", "succeeded", { exitReason: "agent_settled" });
    expect(done.endedAt).toBeTruthy();
    expect(done.exitReason).toBe("agent_settled");
    expect(store.countActiveRuns()).toBe(0);
    expect(() => store.transitionRun("run1", "running")).toThrow(OrchestratorTransitionError);

    // Duplicate dispatch ids are rejected even after the first run settled.
    store.createRun({
      id: "run2",
      taskId: "t1",
      agentId: "dev",
      sessionId: "sess1",
      attempt: 2,
      dispatchId: "dispatch-2",
    });
    expect(() =>
      store.createRun({
        id: "run3",
        taskId: "t1",
        agentId: "dev",
        sessionId: "sess1",
        attempt: 3,
        dispatchId: "dispatch-2",
      }),
    ).toThrow();
  });

  it("appends monotonically sequenced run events and reads them back", () => {
    const store = createStore();
    seed(store);
    store.createTask({ ...baseTask, id: "t1", title: "One" });
    store.createRun({
      id: "run1",
      taskId: "t1",
      agentId: "dev",
      sessionId: "sess1",
      attempt: 1,
      dispatchId: "dispatch-1",
    });
    const first = store.appendRunEvent("run1", "t1", "agent.started", {});
    const second = store.appendRunEvent("run1", "t1", "tool.completed", { name: "read" });
    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    const events = store.listRunEvents("run1");
    expect(events.map((event) => event.type)).toEqual(
      ["tool.completed", "agent.started"].reverse(),
    );
    expect(events[1]?.payload).toEqual({ name: "read" });
  });

  it("persists handoffs, reviews, approvals and quality gate results with transition guards", () => {
    const store = createStore();
    seed(store);
    store.createWorkspace({
      id: "ws1",
      projectId: "p1",
      path: "C:/worktrees/repo-1",
      branch: "zeno/repo-1",
    });
    expect(store.transitionWorkspace("ws1", "ready").status).toBe("ready");

    store.createTask({ ...baseTask, id: "t1", title: "One" });
    store.createRun({
      id: "run1",
      taskId: "t1",
      agentId: "dev",
      sessionId: "sess1",
      attempt: 1,
      dispatchId: "dispatch-1",
    });
    const handoff = store.createHandoff({
      id: "h1",
      taskId: "t1",
      fromRunId: "run1",
      summary: "partial",
      artifacts: { files: ["a.ts"] },
    });
    expect(handoff.summary).toBe("partial");
    expect(handoff.artifacts).toEqual({ files: ["a.ts"] });

    store.createReview({ id: "r1", taskId: "t1", runId: "run1" });
    expect(() => store.transitionReview("r1", "approved")).toThrow(OrchestratorTransitionError);
    store.transitionReview("r1", "in_review");
    const approvedReview = store.transitionReview("r1", "approved", {
      summary: "looks good",
      comments: [{ file: "src/a.ts", line: 3, severity: "info", body: "nit" }],
    });
    expect(approvedReview.status).toBe("approved");
    expect(approvedReview.comments).toHaveLength(1);
    expect(() => store.transitionReview("r1", "rejected")).toThrow(OrchestratorTransitionError);

    const approval = store.createApproval({
      id: "ap1",
      projectId: "p1",
      taskId: "t1",
      kind: "merge",
      payload: { branch: "zeno/repo-1" },
    });
    expect(approval.status).toBe("pending");
    const decided = store.decideApproval("ap1", "approved");
    expect(decided.status).toBe("approved");
    expect(decided.decidedAt).toBeTruthy();
    expect(() => store.decideApproval("ap1", "rejected")).toThrow(OrchestratorTransitionError);

    store.recordQualityGateResult({
      id: "qg1",
      taskId: "t1",
      runId: "run1",
      name: "test",
      command: "pnpm test",
      exitCode: 0,
      status: "passed",
      outputExcerpt: "ok",
      durationMs: 1200,
    });
    expect(store.listQualityGateResults("t1")).toHaveLength(1);
    expect(new OrchestratorConflictError("x")).toBeInstanceOf(Error);
  });
});

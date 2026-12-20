import { afterEach, describe, expect, it } from "vite-plus/test";
import { openOrchestratorDatabase, type OrchestratorDatabase } from "./db/database.ts";
import { MANAGER_ORCHESTRATOR_TOOLS, createOrchestratorToolHandler } from "./manager-tools.ts";
import { Orchestrator } from "./orchestrator.ts";
import { OrchestratorStore } from "./store.ts";

let db: OrchestratorDatabase | undefined;

afterEach(() => {
  db?.close();
  db = undefined;
});

function createHandler() {
  db = openOrchestratorDatabase(":memory:");
  const store = new OrchestratorStore(db);
  store.createProject({ id: "p1", path: "C:/repo", name: "repo" });
  const orchestrator = new Orchestrator(store, { maxConcurrency: 2 });
  return { store, orchestrator, handle: createOrchestratorToolHandler(orchestrator) };
}

const draftTask = {
  id: "a",
  title: "Task A",
  description: "Do A",
  acceptanceCriteria: ["A passes tests"],
  priority: "high",
  estimatedComplexity: "small",
  requiredCapabilities: ["typescript"],
  dependsOn: [],
};

describe("manager orchestrator tools", () => {
  it("exposes descriptors with valid JSON schemas for every managed tool", () => {
    expect(MANAGER_ORCHESTRATOR_TOOLS.map((tool) => tool.name)).toEqual([
      "zeno_plan_propose",
      "zeno_task_list",
      "zeno_task_retry",
      "zeno_task_cancel",
    ]);
    for (const tool of MANAGER_ORCHESTRATOR_TOOLS) {
      expect(tool.parameters.type).toBe("object");
      expect(Array.isArray(tool.parameters.required)).toBe(true);
    }
  });

  it("proposes a plan from model args, lists tasks, retries and cancels", async () => {
    const { orchestrator, handle } = createHandler();
    const proposed = (await handle("zeno_plan_propose", {
      projectId: "p1",
      goal: "Ship feature",
      tasks: [draftTask, { ...draftTask, id: "b", dependsOn: ["a"] }],
    })) as {
      planId: string;
      status: string;
      approvalId: string;
      tasks: Array<{ id: string; status: string }>;
    };
    expect(proposed.status).toBe("awaiting_approval");
    expect(proposed.tasks.map((task) => task.id)).toEqual(["a", "b"]);

    const listed = (await handle("zeno_task_list", { planId: proposed.planId })) as {
      tasks: Array<{ id: string; status: string }>;
    };
    expect(listed.tasks.every((task) => task.status === "pending")).toBe(true);

    await orchestrator.approvePlan(proposed.planId);
    const cancelled = (await handle("zeno_task_cancel", { taskId: "a" })) as {
      task: { status: string };
    };
    expect(cancelled.task.status).toBe("cancelled");

    await orchestrator.tick();
    const retried = (await handle("zeno_task_retry", { taskId: "b" })) as {
      task: { status: string };
    };
    expect(retried.task.status).toBe("ready");
  });

  it("rejects malformed args and unknown tools", async () => {
    const { handle } = createHandler();
    await expect(handle("zeno_plan_propose", "nope")).rejects.toThrow(
      /arguments must be an object/,
    );
    await expect(handle("zeno_plan_propose", { projectId: "", tasks: [] })).rejects.toThrow(
      /projectId/,
    );
    await expect(
      handle("zeno_plan_propose", { projectId: "p1", goal: "x", tasks: [draftTask, null] }),
    ).rejects.toThrow(/invalid_task/);
    await expect(handle("zeno_task_list", {})).rejects.toThrow(/planId/);
    await expect(handle("zeno_task_cancel", { taskId: "missing" })).rejects.toThrow(/Unknown task/);
    await expect(handle("zeno_nope", {})).rejects.toThrow(/Unknown orchestrator tool/);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const project = {
  id: "p1",
  path: "C:/repo",
  name: "repo",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const plan = {
  id: "plan1",
  projectId: "p1",
  goal: "ship",
  status: "awaiting_approval" as const,
  createdAt: "2026-01-01T00:00:00.000Z",
};
const task = {
  id: "t1",
  planId: "plan1",
  projectId: "p1",
  title: "Task one",
  description: "Do it",
  acceptanceCriteria: ["works"],
  priority: "high" as const,
  estimatedComplexity: "small",
  requiredCapabilities: [],
  status: "pending" as const,
  dependsOn: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const api = {
  listProjects: vi.fn(async () => [project]),
  listPlans: vi.fn(async () => [plan]),
  listTasks: vi.fn(async () => [task]),
  listApprovals: vi.fn(async () => []),
  listAgents: vi.fn(async () => []),
  listReviews: vi.fn(async () => []),
  approvePlan: vi.fn(async () => ({ plan, tasks: [task] })),
  createProject: vi.fn(async () => project),
};

const { useOrchestratorStore } = await import("./orchestrator-store.ts");

beforeEach(() => {
  vi.stubGlobal("window", { zeno: { orchestrator: api } });
  useOrchestratorStore.setState({
    loading: false,
    loaded: false,
    error: undefined,
    projects: [],
    plans: [],
    tasksByPlan: {},
    approvals: [],
    agents: [],
    reviews: [],
  });
  for (const fn of Object.values(api)) fn.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("orchestrator store", () => {
  it("loads projects, plans, tasks, approvals and agents", async () => {
    await useOrchestratorStore.getState().refresh();
    const state = useOrchestratorStore.getState();
    expect(state.loaded).toBe(true);
    expect(state.error).toBeUndefined();
    expect(state.projects).toEqual([project]);
    expect(state.plans).toEqual([plan]);
    expect(state.tasksByPlan.plan1).toEqual([task]);
    expect(api.listTasks).toHaveBeenCalledWith("plan1");
  });

  it("refreshes after an action and surfaces errors without throwing", async () => {
    await useOrchestratorStore.getState().approvePlan("plan1");
    expect(api.approvePlan).toHaveBeenCalledWith("plan1");
    expect(api.listPlans).toHaveBeenCalledTimes(1);

    api.listProjects.mockRejectedValueOnce(new Error("db locked"));
    await useOrchestratorStore.getState().refresh();
    expect(useOrchestratorStore.getState().error).toContain("db locked");

    api.approvePlan.mockRejectedValueOnce(new Error("plan not found"));
    await useOrchestratorStore.getState().approvePlan("missing");
    expect(useOrchestratorStore.getState().error).toContain("plan not found");
  });
});

import type { Agent, Approval, Project, Review, Task, TaskPlan } from "@zeno/contracts";
import { create } from "zustand";

export interface OrchestratorStoreState {
  loading: boolean;
  loaded: boolean;
  error: string | undefined;
  projects: Project[];
  plans: TaskPlan[];
  tasksByPlan: Record<string, Task[]>;
  approvals: Approval[];
  agents: Agent[];
  reviews: Review[];
  refresh: () => Promise<void>;
  approvePlan: (planId: string) => Promise<void>;
  rejectPlan: (planId: string) => Promise<void>;
  retryTask: (taskId: string) => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  decideApproval: (id: string, status: "approved" | "rejected" | "expired") => Promise<void>;
  addProject: (path: string, name?: string) => Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useOrchestratorStore = create<OrchestratorStoreState>((set, get) => {
  async function runAction(action: () => Promise<unknown>): Promise<void> {
    set({ error: undefined });
    try {
      await action();
      await get().refresh();
    } catch (error) {
      set({ error: errorMessage(error) });
    }
  }

  return {
    loading: false,
    loaded: false,
    error: undefined,
    projects: [],
    plans: [],
    tasksByPlan: {},
    approvals: [],
    agents: [],
    reviews: [],

    refresh: async () => {
      const api = window.zeno?.orchestrator;
      if (!api) return;
      set({ loading: true, error: undefined });
      try {
        const [projects, plans, approvals, agents, reviews] = await Promise.all([
          api.listProjects(),
          api.listPlans(),
          api.listApprovals(),
          api.listAgents(),
          api.listReviews(),
        ]);
        const taskEntries = await Promise.all(
          plans.map(async (plan) => [plan.id, await api.listTasks(plan.id)] as const),
        );
        set({
          projects,
          plans,
          approvals,
          agents,
          reviews,
          tasksByPlan: Object.fromEntries(taskEntries),
          loaded: true,
          loading: false,
        });
      } catch (error) {
        set({ loading: false, error: errorMessage(error) });
      }
    },

    approvePlan: (planId) => runAction(() => window.zeno.orchestrator.approvePlan(planId)),
    rejectPlan: (planId) => runAction(() => window.zeno.orchestrator.rejectPlan(planId)),
    retryTask: (taskId) => runAction(() => window.zeno.orchestrator.retryTask(taskId)),
    cancelTask: (taskId) => runAction(() => window.zeno.orchestrator.cancelTask(taskId)),
    decideApproval: (id, status) =>
      runAction(() => window.zeno.orchestrator.decideApproval(id, status)),
    addProject: (path, name) => runAction(() => window.zeno.orchestrator.createProject(path, name)),
  };
});

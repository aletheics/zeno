import type {
  Agent,
  Approval,
  ApprovalStatus,
  Project,
  Review,
  Task,
  TaskPlan,
} from "@zeno/contracts";
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { validateTaskPlan } from "./plan-validator.ts";
import { evaluateScheduler } from "./scheduler.ts";
import { OrchestratorStore, OrchestratorStoreError } from "./store.ts";

export class OrchestratorError extends Error {}

export interface ProposedPlan {
  plan: TaskPlan;
  tasks: Task[];
  approval: Approval;
}

export interface TickResult {
  /** Tasks moved pending → ready because all dependencies completed. */
  promoted: string[];
  /** Tasks moved to blocked because a dependency failed/blocked/cancelled. */
  blocked: string[];
  /** Ready tasks selected to start within the concurrency limit. */
  ready: string[];
}

export interface OrchestratorOptions {
  maxConcurrency?: number;
  newId?: () => string;
  onError?: (error: unknown) => void;
}

/**
 * Executes a task that the scheduler moved to `running` (creates the workspace
 * and worker in main). Kept as an interface so the pure orchestration logic can
 * be tested without spawning processes.
 */
export interface OrchestratorDispatcher {
  startTask(task: Task): Promise<void>;
  cancelTask?(taskId: string): Promise<void>;
}

export function planApprovalId(planId: string): string {
  return `plan-approval:${planId}`;
}

/**
 * Deterministic orchestration service. It owns task/plan state transitions and
 * DAG scheduling; LLM sessions (Manager/Planner) operate it only through
 * validated tools and can never mutate state directly.
 */
export class Orchestrator {
  private readonly maxConcurrency: number;
  private readonly newId: () => string;
  private readonly onError: (error: unknown) => void;
  private dispatcher: OrchestratorDispatcher | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: OrchestratorStore,
    options: OrchestratorOptions = {},
  ) {
    this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? 4));
    this.newId = options.newId ?? (() => randomUUID());
    this.onError =
      options.onError ??
      ((error) => {
        console.error("[orchestrator]", error);
      });
  }

  setDispatcher(dispatcher: OrchestratorDispatcher | undefined): void {
    this.dispatcher = dispatcher;
  }

  /** Mark runs/tasks left active by a previous app session as interrupted/failed. */
  recoverInterruptedRuns(): number {
    let recovered = 0;
    for (const run of this.store.listActiveRuns()) {
      try {
        this.store.transitionRun(run.id, "interrupted", { exitReason: "app_restart" });
        const task = this.store.getTask(run.taskId);
        if (task?.status === "running") {
          this.store.transitionTask(task.id, "failed");
        }
        recovered += 1;
      } catch (error) {
        this.onError(error);
      }
    }
    return recovered;
  }

  #serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  get concurrencyLimit(): number {
    return this.maxConcurrency;
  }

  listProjects(): Project[] {
    return this.store.listProjects();
  }

  /** Register a real existing directory as a Zeno project (idempotent by path). */
  createProject(path: unknown, name?: unknown): Project {
    if (typeof path !== "string" || !path.trim()) {
      throw new OrchestratorError("Project path must be a non-empty string");
    }
    const resolved = resolve(path.trim());
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
      throw new OrchestratorError(`Project path is not an existing directory: ${resolved}`);
    }
    const existing = this.store.listProjects().find((project) => project.path === resolved);
    if (existing) return existing;
    const displayName =
      typeof name === "string" && name.trim() ? name.trim() : basename(resolved) || resolved;
    return this.store.createProject({ id: this.newId(), path: resolved, name: displayName });
  }

  listPlans(): TaskPlan[] {
    return this.store.listPlans();
  }

  listApprovals(status?: ApprovalStatus): Approval[] {
    return this.store.listApprovals(status);
  }

  decideApproval(id: string, status: unknown): Approval {
    if (status !== "approved" && status !== "rejected" && status !== "expired") {
      throw new OrchestratorError(`Invalid approval decision: ${String(status)}`);
    }
    return this.store.decideApproval(id, status);
  }

  listAgents(): Agent[] {
    return this.store.listAgents();
  }

  listReviews(): Review[] {
    return this.store.listReviews();
  }

  /**
   * Validate a Planner/Manager-proposed plan and persist it atomically as
   * awaiting user approval. Returns the created plan, tasks and approval.
   */
  async proposePlan(projectId: unknown, draftInput: unknown): Promise<ProposedPlan> {
    if (typeof projectId !== "string" || !projectId.trim()) {
      throw new OrchestratorError("projectId must be a non-empty string");
    }
    const project = this.store.getProject(projectId);
    if (!project) {
      throw new OrchestratorError(`Unknown project: ${projectId}`);
    }
    const validation = validateTaskPlan(draftInput);
    if (!validation.ok || !validation.normalized) {
      const detail = validation.errors.map((issue) => `${issue.code}: ${issue.message}`).join("; ");
      throw new OrchestratorError(`Invalid task plan: ${detail}`);
    }

    return this.#serialize(async () => {
      const planId = this.newId();
      const normalized = validation.normalized!;
      const { tasks } = this.store.createPlanWithTasks(
        { id: planId, projectId, goal: normalized.goal },
        normalized.tasks.map((task) => {
          const input = {
            id: task.id,
            title: task.title,
            description: task.description,
            acceptanceCriteria: task.acceptanceCriteria,
            priority: task.priority,
            estimatedComplexity: task.estimatedComplexity,
            requiredCapabilities: task.requiredCapabilities,
            dependsOn: task.dependsOn,
          };
          return {
            ...input,
            ...(task.suggestedAgentRole ? { suggestedAgentRole: task.suggestedAgentRole } : {}),
            ...(task.workspaceRequirements !== undefined
              ? { workspaceRequirements: task.workspaceRequirements }
              : {}),
            ...(task.fileScopes !== undefined ? { fileScopes: task.fileScopes } : {}),
          };
        }),
      );
      const awaiting = this.store.transitionPlan(planId, "awaiting_approval");
      const approval = this.store.createApproval({
        id: planApprovalId(planId),
        projectId,
        kind: "plan",
        payload: { planId, goal: normalized.goal, taskCount: tasks.length },
      });
      return { plan: awaiting, tasks, approval };
    });
  }

  /** User-approved plan → executing; starts scheduling immediately. */
  async approvePlan(
    planId: string,
    approvedBy = "user",
  ): Promise<{ plan: TaskPlan; tick: TickResult }> {
    const plan = this.store.getPlan(planId);
    if (!plan) throw new OrchestratorError(`Unknown plan: ${planId}`);
    if (plan.status !== "awaiting_approval") {
      throw new OrchestratorError(
        `Plan ${planId} is ${plan.status}; only awaiting_approval plans can be approved`,
      );
    }
    this.store.transitionPlan(planId, "approved", { approvedBy });
    const approvalId = planApprovalId(planId);
    const approval = this.store.getApproval(approvalId);
    if (approval && approval.status === "pending") {
      this.store.decideApproval(approvalId, "approved");
    }
    this.store.transitionPlan(planId, "executing");
    const tick = await this.tick();
    return { plan: this.store.getPlan(planId)!, tick };
  }

  /** Reject a proposed plan: plan cancelled, approval rejected. */
  async rejectPlan(planId: string): Promise<TaskPlan> {
    return this.#serialize(async () => {
      const plan = this.store.getPlan(planId);
      if (!plan) throw new OrchestratorError(`Unknown plan: ${planId}`);
      if (plan.status !== "awaiting_approval" && plan.status !== "draft") {
        throw new OrchestratorError(
          `Plan ${planId} is ${plan.status}; only unapproved plans can be rejected`,
        );
      }
      const approvalId = planApprovalId(planId);
      const approval = this.store.getApproval(approvalId);
      if (approval && approval.status === "pending") {
        this.store.decideApproval(approvalId, "rejected");
      }
      if (plan.status === "awaiting_approval") {
        this.store.transitionPlan(planId, "cancelled");
      }
      return this.store.getPlan(planId)!;
    });
  }

  listTasks(planId: string): Task[] {
    return this.store.listTasks(planId);
  }

  getTask(taskId: string): Task | undefined {
    return this.store.getTask(taskId);
  }

  /** Retry a failed/blocked/needs_fix task by moving it back to ready and ticking. */
  async retryTask(taskId: string): Promise<Task> {
    return this.#serialize(async () => {
      const task = this.store.getTask(taskId);
      if (!task) throw new OrchestratorError(`Unknown task: ${taskId}`);
      if (task.status !== "failed" && task.status !== "blocked" && task.status !== "needs_fix") {
        throw new OrchestratorError(`Task ${taskId} is ${task.status}; it cannot be retried`);
      }
      const updated = this.store.transitionTask(taskId, "ready");
      await this.tickUnsafe();
      return updated;
    });
  }

  /** Cancel a task that has not reached a terminal state. */
  async cancelTask(taskId: string): Promise<Task> {
    return this.#serialize(async () => {
      const task = this.store.getTask(taskId);
      if (!task) throw new OrchestratorError(`Unknown task: ${taskId}`);
      if (task.status === "completed" || task.status === "cancelled") {
        throw new OrchestratorError(`Task ${taskId} is already ${task.status}`);
      }
      if (task.status === "running" && this.dispatcher?.cancelTask) {
        await this.dispatcher.cancelTask(taskId);
        const refreshed = this.store.getTask(taskId);
        if (refreshed?.status === "cancelled") return refreshed;
      }
      const fresh = this.store.getTask(taskId);
      if (!fresh) throw new OrchestratorError(`Unknown task: ${taskId}`);
      if (fresh.status === "cancelled") return fresh;
      return this.store.transitionTask(taskId, "cancelled");
    });
  }

  /**
   * One scheduling pass over executing plans: block dependents of failed
   * tasks, promote newly unblocked tasks to ready, and pick ready tasks within
   * the global concurrency limit.
   */
  tick(): Promise<TickResult> {
    return this.#serialize(() => this.tickUnsafe());
  }

  private async tickUnsafe(): Promise<TickResult> {
    const promoted: string[] = [];
    const blocked: string[] = [];
    const ready: string[] = [];
    const executingPlans = this.store.listPlans().filter((plan) => plan.status === "executing");
    for (const plan of executingPlans) {
      const tasks = this.store.listTasks(plan.id);
      const evaluation = evaluateScheduler({
        tasks,
        activeRunCount: this.store.countActiveRuns(),
        maxConcurrency: this.maxConcurrency,
      });
      for (const id of evaluation.block) {
        const task = this.store.getTask(id);
        if (task && (task.status === "pending" || task.status === "ready")) {
          try {
            this.store.transitionTask(id, "blocked");
            blocked.push(id);
          } catch (error) {
            if (!(error instanceof OrchestratorStoreError)) throw error;
          }
        }
      }
      for (const id of evaluation.promoteToReady) {
        const task = this.store.getTask(id);
        if (task?.status === "pending") {
          this.store.transitionTask(id, "ready");
          promoted.push(id);
        }
      }
      for (const id of evaluation.start) {
        const task = this.store.getTask(id);
        if (task?.status !== "ready") continue;
        ready.push(id);
        if (!this.dispatcher) continue;
        // Reserve the task by moving it to running before the async dispatch, so
        // a concurrent tick cannot start it twice; a startup failure marks it failed.
        const running = this.store.transitionTask(id, "running");
        void this.dispatchStart(running);
      }
    }
    return { promoted, blocked, ready };
  }

  private async dispatchStart(task: Task): Promise<void> {
    try {
      await this.dispatcher?.startTask(task);
    } catch (error) {
      this.onError(error);
      try {
        const current = this.store.getTask(task.id);
        if (current?.status === "running") {
          this.store.transitionTask(task.id, "failed");
        }
      } catch (transitionError) {
        this.onError(transitionError);
      }
    }
  }
}

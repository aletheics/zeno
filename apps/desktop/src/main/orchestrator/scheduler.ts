import type { TaskPriority, TaskStatus } from "@zeno/contracts";
import { PRIORITY_RANK } from "./plan-validator.ts";

export interface SchedulerTask {
  id: string;
  status: TaskStatus;
  priority: TaskPriority;
  dependsOn: readonly string[];
}

export interface SchedulerInput {
  tasks: readonly SchedulerTask[];
  /** Runs currently in an active status across the orchestrator. */
  activeRunCount: number;
  maxConcurrency: number;
}

export interface SchedulerEvaluation {
  /** Pending tasks whose dependencies are all completed → should become `ready`. */
  promoteToReady: string[];
  /** Pending/ready tasks whose dependency failed/blocked/was cancelled → should become `blocked`. */
  block: string[];
  /** Ready tasks chosen to start now, in deterministic priority order, within capacity. */
  start: string[];
}

const DEPENDENCY_FAILED_STATUSES: ReadonlySet<TaskStatus> = new Set([
  "failed",
  "blocked",
  "cancelled",
]);

/**
 * Pure DAG scheduling step. Ready = every dependency is `completed`.
 * A dependency that failed/blocked/cancelled blocks dependents instead of
 * leaving them pending forever. Capacity is global; when full, ready tasks stay
 * `ready` until the next tick.
 */
export function evaluateScheduler(input: SchedulerInput): SchedulerEvaluation {
  const byId = new Map(input.tasks.map((task) => [task.id, task]));
  const promoteToReady: string[] = [];
  const block: string[] = [];
  const effectiveStatus = new Map<string, TaskStatus>();

  for (const task of input.tasks) {
    if (task.status === "blocked") {
      effectiveStatus.set(task.id, "blocked");
      continue;
    }
    if (task.status !== "pending") {
      effectiveStatus.set(task.id, task.status);
      continue;
    }
    {
      let blocked = false;
      let allCompleted = true;
      for (const depId of task.dependsOn) {
        const dep = byId.get(depId);
        if (!dep) {
          blocked = true;
          break;
        }
        if (DEPENDENCY_FAILED_STATUSES.has(dep.status)) {
          blocked = true;
          break;
        }
        if (dep.status !== "completed") allCompleted = false;
      }
      if (blocked) {
        block.push(task.id);
        effectiveStatus.set(task.id, "blocked");
      } else if (allCompleted) {
        promoteToReady.push(task.id);
        effectiveStatus.set(task.id, "ready");
      } else {
        effectiveStatus.set(task.id, "pending");
      }
    }
  }

  const capacity = Math.max(
    0,
    Math.floor(input.maxConcurrency) - Math.max(0, input.activeRunCount),
  );
  const candidates = input.tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => effectiveStatus.get(task.id) === "ready")
    .filter(({ task }) => task.dependsOn.every((depId) => byId.get(depId)?.status === "completed"))
    .sort((a, b) => {
      const priority = PRIORITY_RANK[b.task.priority] - PRIORITY_RANK[a.task.priority];
      if (priority !== 0) return priority;
      return a.index - b.index;
    });

  return {
    promoteToReady,
    block,
    start: candidates.slice(0, capacity).map(({ task }) => task.id),
  };
}

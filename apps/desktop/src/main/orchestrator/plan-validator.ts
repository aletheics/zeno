import type { AgentRole, TaskPriority } from "@zeno/contracts";

export const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const PRIORITIES: ReadonlySet<string> = new Set(["low", "medium", "high", "urgent"]);
const AGENT_ROLES: ReadonlySet<string> = new Set([
  "manager",
  "planner",
  "developer",
  "reviewer",
  "tester",
]);

export interface TaskPlanDraftTask {
  id: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  priority: TaskPriority;
  estimatedComplexity: string;
  requiredCapabilities: string[];
  suggestedAgentRole?: AgentRole;
  workspaceRequirements?: string;
  fileScopes?: string[];
  dependsOn: string[];
}

export interface TaskPlanDraft {
  goal: string;
  tasks: TaskPlanDraftTask[];
}

export interface PlanValidationIssue {
  code:
    | "empty_goal"
    | "empty_tasks"
    | "empty_task_id"
    | "duplicate_task_id"
    | "empty_title"
    | "empty_description"
    | "missing_acceptance_criteria"
    | "invalid_priority"
    | "invalid_agent_role"
    | "empty_complexity"
    | "invalid_capabilities"
    | "invalid_file_scope"
    | "unknown_dependency"
    | "self_dependency"
    | "dependency_cycle"
    | "file_scope_conflict";
  message: string;
  taskId?: string;
}

export interface PlanValidationResult {
  ok: boolean;
  errors: PlanValidationIssue[];
  normalized?: TaskPlanDraft;
}

/** Repo-relative path with forward slashes, no absolute root and no `..` escape. */
export function normalizeFileScope(raw: string): string | null {
  const unified = raw.trim().replace(/\\/g, "/");
  if (!unified) return null;
  if (unified.startsWith("/") || /^[A-Za-z]:\//.test(unified)) return null;
  const parts = unified.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0) return null;
  if (parts.some((part) => part === "..")) return null;
  return parts.join("/");
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function detectCycle(edges: Map<string, string[]>): string[][] {
  // Returns one concrete cycle (as a list of task ids) per strongly connected region; enough
  // to report every cyclic group without enumerating all cycles.
  const cycles: string[][] = [];
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const seenCycleGroups = new Set<string>();

  const visit = (node: string): void => {
    state.set(node, 1);
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 0) {
        visit(next);
      } else if (nextState === 1) {
        const start = stack.indexOf(next);
        const cycle = stack.slice(start);
        const signature = [...cycle].sort().join("|");
        if (!seenCycleGroups.has(signature)) {
          seenCycleGroups.add(signature);
          cycles.push([...cycle, next]);
        }
      }
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const node of edges.keys()) {
    if ((state.get(node) ?? 0) === 0) visit(node);
  }
  return cycles;
}

function reachableDependencies(taskId: string, depsById: Map<string, string[]>): Set<string> {
  const visited = new Set<string>();
  const queue = [...(depsById.get(taskId) ?? [])];
  while (queue.length > 0) {
    const next = queue.pop();
    if (!next || visited.has(next)) continue;
    visited.add(next);
    for (const dep of depsById.get(next) ?? []) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }
  return visited;
}

/**
 * Validate a Planner-produced plan before it can be shown/approved/executed:
 * dependencies exist, no cycles, every task has acceptance criteria, file
 * scopes are safe repo-relative paths, and tasks declared to touch the same
 * files are ordered by a dependency so they cannot run in parallel.
 */
export function validateTaskPlan(draft: TaskPlanDraft): PlanValidationResult {
  const errors: PlanValidationIssue[] = [];
  const goal = typeof draft.goal === "string" ? draft.goal.trim() : "";
  if (!goal) {
    errors.push({ code: "empty_goal", message: "Plan goal must not be empty" });
  }
  const rawTasks = Array.isArray(draft.tasks) ? draft.tasks : [];
  if (rawTasks.length === 0) {
    errors.push({ code: "empty_tasks", message: "Plan must contain at least one task" });
    return { ok: false, errors };
  }

  const ids = new Map<string, TaskPlanDraftTask>();
  const duplicateIds = new Set<string>();
  for (const task of rawTasks) {
    const id = typeof task.id === "string" ? task.id.trim() : "";
    if (!id) {
      errors.push({ code: "empty_task_id", message: "Every task needs a non-empty id" });
      continue;
    }
    if (ids.has(id) || duplicateIds.has(id)) {
      duplicateIds.add(id);
      continue;
    }
    ids.set(id, task);
  }
  for (const id of duplicateIds) {
    errors.push({
      code: "duplicate_task_id",
      message: `Duplicate task id "${id}"`,
      taskId: id,
    });
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const normalizedTasks: TaskPlanDraftTask[] = [];
  const depsById = new Map<string, string[]>();
  const scopesById = new Map<string, string[]>();

  for (const task of rawTasks) {
    const id = task.id.trim();
    const title = typeof task.title === "string" ? task.title.trim() : "";
    const description = typeof task.description === "string" ? task.description.trim() : "";
    if (!title) {
      errors.push({ code: "empty_title", message: `Task "${id}" needs a title`, taskId: id });
    }
    if (!description) {
      errors.push({
        code: "empty_description",
        message: `Task "${id}" needs a description`,
        taskId: id,
      });
    }
    if (!Array.isArray(task.acceptanceCriteria)) {
      errors.push({
        code: "missing_acceptance_criteria",
        message: `Task "${id}" needs acceptance criteria`,
        taskId: id,
      });
    }

    const acceptanceCriteria = Array.isArray(task.acceptanceCriteria)
      ? task.acceptanceCriteria
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    if (Array.isArray(task.acceptanceCriteria) && acceptanceCriteria.length === 0) {
      errors.push({
        code: "missing_acceptance_criteria",
        message: `Task "${id}" needs at least one acceptance criterion`,
        taskId: id,
      });
    }
    if (!PRIORITIES.has(task.priority)) {
      errors.push({
        code: "invalid_priority",
        message: `Task "${id}" has invalid priority "${String(task.priority)}"`,
        taskId: id,
      });
    }
    if (task.suggestedAgentRole !== undefined && !AGENT_ROLES.has(task.suggestedAgentRole)) {
      errors.push({
        code: "invalid_agent_role",
        message: `Task "${id}" has unknown role "${String(task.suggestedAgentRole)}"`,
        taskId: id,
      });
    }
    const complexity =
      typeof task.estimatedComplexity === "string" ? task.estimatedComplexity.trim() : "";
    if (!complexity) {
      errors.push({
        code: "empty_complexity",
        message: `Task "${id}" needs an estimated complexity`,
        taskId: id,
      });
    }
    if (!isStringArray(task.requiredCapabilities)) {
      errors.push({
        code: "invalid_capabilities",
        message: `Task "${id}" has invalid required capabilities`,
        taskId: id,
      });
    }

    const dependsOn = Array.isArray(task.dependsOn)
      ? [...new Set(task.dependsOn.map((dep) => (typeof dep === "string" ? dep.trim() : "")))]
      : [];
    if (dependsOn.includes("")) {
      errors.push({
        code: "unknown_dependency",
        message: `Task "${id}" has an empty dependency id`,
        taskId: id,
      });
    }
    for (const dep of dependsOn) {
      if (!dep) continue;
      if (dep === id) {
        errors.push({
          code: "self_dependency",
          message: `Task "${id}" depends on itself`,
          taskId: id,
        });
      } else if (!ids.has(dep)) {
        errors.push({
          code: "unknown_dependency",
          message: `Task "${id}" depends on unknown task "${dep}"`,
          taskId: id,
        });
      }
    }
    depsById.set(
      id,
      dependsOn.filter((dep) => dep && dep !== id && ids.has(dep)),
    );

    const fileScopes: string[] = [];
    if (task.fileScopes !== undefined) {
      if (!Array.isArray(task.fileScopes)) {
        errors.push({
          code: "invalid_file_scope",
          message: `Task "${id}" has invalid file scopes`,
          taskId: id,
        });
      } else {
        for (const rawScope of task.fileScopes) {
          if (typeof rawScope !== "string") {
            errors.push({
              code: "invalid_file_scope",
              message: `Task "${id}" has a non-string file scope`,
              taskId: id,
            });
            continue;
          }
          const scope = normalizeFileScope(rawScope);
          if (!scope) {
            errors.push({
              code: "invalid_file_scope",
              message: `Task "${id}" has unsafe file scope "${rawScope}"`,
              taskId: id,
            });
            continue;
          }
          if (!fileScopes.includes(scope)) fileScopes.push(scope);
        }
      }
    }
    scopesById.set(id, fileScopes);

    const normalized: TaskPlanDraftTask = {
      id,
      title,
      description,
      acceptanceCriteria: [...new Set(acceptanceCriteria)],
      priority: task.priority,
      estimatedComplexity: complexity,
      requiredCapabilities: isStringArray(task.requiredCapabilities)
        ? [...new Set(task.requiredCapabilities.map((cap) => cap.trim()).filter(Boolean))]
        : [],
      dependsOn,
    };
    if (task.suggestedAgentRole !== undefined) {
      normalized.suggestedAgentRole = task.suggestedAgentRole;
    }
    if (task.workspaceRequirements !== undefined) {
      normalized.workspaceRequirements = task.workspaceRequirements.trim();
    }
    if (task.fileScopes !== undefined) {
      normalized.fileScopes = fileScopes;
    }
    normalizedTasks.push(normalized);
  }

  const cycles = detectCycle(depsById);
  for (const cycle of cycles) {
    errors.push({
      code: "dependency_cycle",
      message: `Dependency cycle: ${cycle.join(" -> ")}`,
      ...(cycle[0] ? { taskId: cycle[0] } : {}),
    });
  }

  if (cycles.length === 0) {
    const ancestors = new Map<string, Set<string>>();
    for (const id of ids.keys()) {
      ancestors.set(id, reachableDependencies(id, depsById));
    }
    const orderedIds = normalizedTasks.map((task) => task.id);
    for (let i = 0; i < orderedIds.length; i += 1) {
      for (let j = i + 1; j < orderedIds.length; j += 1) {
        const a = orderedIds[i]!;
        const b = orderedIds[j]!;
        const aScopes = scopesById.get(a) ?? [];
        const bScopes = scopesById.get(b) ?? [];
        if (aScopes.length === 0 || bScopes.length === 0) continue;
        const ordered = ancestors.get(a)?.has(b) || ancestors.get(b)?.has(a);
        if (ordered) continue;
        const overlap = aScopes.filter((scope) => bScopes.includes(scope));
        if (overlap.length > 0) {
          errors.push({
            code: "file_scope_conflict",
            message: `Tasks "${a}" and "${b}" both modify ${overlap.join(", ")} but have no dependency ordering them`,
            taskId: a,
          });
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    errors: [],
    normalized: { goal, tasks: normalizedTasks },
  };
}

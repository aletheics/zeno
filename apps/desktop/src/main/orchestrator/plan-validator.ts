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
    | "invalid_shape"
    | "invalid_task"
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function detectCycle(edges: Map<string, string[]>): string[][] {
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
 * Validate a Planner-produced plan (from model tool args or UI input) before it
 * can be shown/approved/executed: shape, dependencies exist, no cycles, every
 * task has acceptance criteria, file scopes are safe repo-relative paths, and
 * tasks declared to touch the same files are ordered by a dependency so they
 * cannot run in parallel. Accepts `unknown` because callers are untrusted.
 */
export function validateTaskPlan(input: unknown): PlanValidationResult {
  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [{ code: "invalid_shape", message: "Plan must be an object with goal and tasks" }],
    };
  }
  const errors: PlanValidationIssue[] = [];
  const goal = typeof input.goal === "string" ? input.goal.trim() : "";
  if (!goal) {
    errors.push({ code: "empty_goal", message: "Plan goal must not be empty" });
  }
  const rawTasks = Array.isArray(input.tasks) ? input.tasks : [];
  if (rawTasks.length === 0) {
    errors.push({ code: "empty_tasks", message: "Plan must contain at least one task" });
    return { ok: false, errors };
  }

  const parsedTasks: Array<{ raw: Record<string, unknown>; id: string }> = [];
  const ids = new Set<string>();
  const duplicateIds = new Set<string>();
  for (let index = 0; index < rawTasks.length; index += 1) {
    const raw = rawTasks[index];
    if (!isRecord(raw)) {
      errors.push({
        code: "invalid_task",
        message: `Task at index ${index} must be an object`,
      });
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id) {
      errors.push({
        code: "empty_task_id",
        message: `Task at index ${index} needs a non-empty id`,
      });
      continue;
    }
    if (ids.has(id) || duplicateIds.has(id)) {
      duplicateIds.add(id);
      continue;
    }
    ids.add(id);
    parsedTasks.push({ raw, id });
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

  for (const { raw, id } of parsedTasks) {
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const description = typeof raw.description === "string" ? raw.description.trim() : "";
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

    if (!Array.isArray(raw.acceptanceCriteria)) {
      errors.push({
        code: "missing_acceptance_criteria",
        message: `Task "${id}" needs acceptance criteria`,
        taskId: id,
      });
    }
    const acceptanceCriteria = Array.isArray(raw.acceptanceCriteria)
      ? raw.acceptanceCriteria
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    if (Array.isArray(raw.acceptanceCriteria) && acceptanceCriteria.length === 0) {
      errors.push({
        code: "missing_acceptance_criteria",
        message: `Task "${id}" needs at least one acceptance criterion`,
        taskId: id,
      });
    }

    const priority = raw.priority;
    if (typeof priority !== "string" || !PRIORITIES.has(priority)) {
      errors.push({
        code: "invalid_priority",
        message: `Task "${id}" has invalid priority "${String(priority)}"`,
        taskId: id,
      });
    }
    if (
      raw.suggestedAgentRole !== undefined &&
      (typeof raw.suggestedAgentRole !== "string" || !AGENT_ROLES.has(raw.suggestedAgentRole))
    ) {
      errors.push({
        code: "invalid_agent_role",
        message: `Task "${id}" has unknown role "${JSON.stringify(raw.suggestedAgentRole)}"`,
        taskId: id,
      });
    }

    const complexity =
      typeof raw.estimatedComplexity === "string" ? raw.estimatedComplexity.trim() : "";
    if (!complexity) {
      errors.push({
        code: "empty_complexity",
        message: `Task "${id}" needs an estimated complexity`,
        taskId: id,
      });
    }

    const capabilitiesOk =
      raw.requiredCapabilities === undefined ||
      (Array.isArray(raw.requiredCapabilities) &&
        raw.requiredCapabilities.every((item) => typeof item === "string"));
    if (!capabilitiesOk) {
      errors.push({
        code: "invalid_capabilities",
        message: `Task "${id}" has invalid required capabilities`,
        taskId: id,
      });
    }
    const requiredCapabilities = Array.isArray(raw.requiredCapabilities)
      ? [
          ...new Set(
            raw.requiredCapabilities
              .filter((item): item is string => typeof item === "string")
              .map((cap) => cap.trim())
              .filter(Boolean),
          ),
        ]
      : [];

    const rawDeps = raw.dependsOn === undefined ? [] : raw.dependsOn;
    const depsShapeOk = Array.isArray(rawDeps) && rawDeps.every((item) => typeof item === "string");
    if (!depsShapeOk) {
      errors.push({
        code: "unknown_dependency",
        message: `Task "${id}" has an invalid dependency list`,
        taskId: id,
      });
    }
    const dependsOn = Array.isArray(rawDeps)
      ? [
          ...new Set(
            rawDeps
              .filter((item): item is string => typeof item === "string")
              .map((dep) => dep.trim()),
          ),
        ]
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
    if (raw.fileScopes !== undefined) {
      if (!Array.isArray(raw.fileScopes)) {
        errors.push({
          code: "invalid_file_scope",
          message: `Task "${id}" has invalid file scopes`,
          taskId: id,
        });
      } else {
        for (const rawScope of raw.fileScopes) {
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
      priority: (typeof priority === "string" && PRIORITIES.has(priority)
        ? priority
        : "medium") as TaskPriority,
      estimatedComplexity: complexity,
      requiredCapabilities,
      dependsOn,
    };
    if (typeof raw.suggestedAgentRole === "string" && AGENT_ROLES.has(raw.suggestedAgentRole)) {
      normalized.suggestedAgentRole = raw.suggestedAgentRole as AgentRole;
    }
    if (typeof raw.workspaceRequirements === "string") {
      normalized.workspaceRequirements = raw.workspaceRequirements.trim();
    }
    if (raw.fileScopes !== undefined) {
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
    for (const id of ids) {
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
        if (ancestors.get(a)?.has(b) || ancestors.get(b)?.has(a)) continue;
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

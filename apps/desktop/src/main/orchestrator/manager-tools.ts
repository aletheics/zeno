import type { OrchestratorToolDescriptor, Task } from "@zeno/contracts";
import { OrchestratorError, type Orchestrator } from "./orchestrator.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(args: Record<string, unknown>, key: string, toolName: string): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new OrchestratorError(`${toolName}: "${key}" must be a non-empty string`);
  }
  return value;
}

function summarizeTask(task: Task) {
  return {
    id: task.id,
    planId: task.planId,
    title: task.title,
    status: task.status,
    priority: task.priority,
    dependsOn: task.dependsOn,
    acceptanceCriteria: task.acceptanceCriteria,
    suggestedAgentRole: task.suggestedAgentRole,
  };
}

const TASK_PROPERTIES = {
  id: { type: "string", description: "Unique task id inside the plan" },
  title: { type: "string" },
  description: { type: "string", description: "What the worker must implement" },
  acceptanceCriteria: {
    type: "array",
    minItems: 1,
    items: { type: "string" },
    description: "Concrete, verifiable completion criteria",
  },
  priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
  estimatedComplexity: { type: "string", description: "e.g. small, medium, large" },
  requiredCapabilities: { type: "array", items: { type: "string" } },
  suggestedAgentRole: {
    type: "string",
    enum: ["manager", "planner", "developer", "reviewer", "tester"],
  },
  workspaceRequirements: { type: "string" },
  fileScopes: {
    type: "array",
    items: { type: "string" },
    description: "Repo-relative paths this task may modify (used to detect parallel conflicts)",
  },
  dependsOn: {
    type: "array",
    items: { type: "string" },
    description: "Ids of tasks that must complete before this one starts",
  },
};

/**
 * Tools exposed to the Manager pi session. The model can only call these;
 * validation, persistence and state transitions happen in main's Orchestrator.
 */
export const MANAGER_ORCHESTRATOR_TOOLS: readonly OrchestratorToolDescriptor[] = [
  {
    name: "zeno_plan_propose",
    label: "Propose development plan",
    description:
      "Submit a structured task plan for the user's goal. The plan is validated (dependencies, cycles, acceptance criteria, parallel file conflicts) and stored as awaiting user approval; no work starts until the user approves.",
    promptSnippet: "zeno_plan_propose: propose a validated task plan for user approval",
    parameters: {
      type: "object",
      required: ["projectId", "goal", "tasks"],
      properties: {
        projectId: { type: "string", description: "Id of the Zeno project" },
        goal: { type: "string", description: "The user's development goal" },
        tasks: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: [
              "id",
              "title",
              "description",
              "acceptanceCriteria",
              "priority",
              "estimatedComplexity",
              "requiredCapabilities",
              "dependsOn",
            ],
            properties: TASK_PROPERTIES,
          },
        },
      },
    },
  },
  {
    name: "zeno_task_list",
    label: "List plan tasks",
    description: "List tasks and their current status for a plan.",
    parameters: {
      type: "object",
      required: ["planId"],
      properties: { planId: { type: "string" } },
    },
  },
  {
    name: "zeno_task_retry",
    label: "Retry task",
    description: "Move a failed, blocked or needs_fix task back to ready so it can run again.",
    parameters: {
      type: "object",
      required: ["taskId"],
      properties: { taskId: { type: "string" } },
    },
  },
  {
    name: "zeno_task_cancel",
    label: "Cancel task",
    description: "Cancel a task that has not completed yet.",
    parameters: {
      type: "object",
      required: ["taskId"],
      properties: { taskId: { type: "string" } },
    },
  },
];

/**
 * Dispatch a Manager tool call received from a host (`orchestrator.toolRequest`)
 * to the deterministic Orchestrator. Arguments arrive untrusted from the model.
 */
export function createOrchestratorToolHandler(
  orchestrator: Orchestrator,
): (toolName: string, args: unknown) => Promise<unknown> {
  return async (toolName, args) => {
    switch (toolName) {
      case "zeno_plan_propose": {
        if (!isRecord(args)) {
          throw new OrchestratorError("zeno_plan_propose: arguments must be an object");
        }
        const projectId = requireString(args, "projectId", toolName);
        const result = await orchestrator.proposePlan(projectId, args);
        return {
          planId: result.plan.id,
          goal: result.plan.goal,
          status: result.plan.status,
          approvalId: result.approval.id,
          tasks: result.tasks.map(summarizeTask),
        };
      }
      case "zeno_task_list": {
        if (!isRecord(args)) {
          throw new OrchestratorError("zeno_task_list: arguments must be an object");
        }
        const planId = requireString(args, "planId", toolName);
        return { tasks: orchestrator.listTasks(planId).map(summarizeTask) };
      }
      case "zeno_task_retry": {
        if (!isRecord(args)) {
          throw new OrchestratorError("zeno_task_retry: arguments must be an object");
        }
        const taskId = requireString(args, "taskId", toolName);
        return { task: summarizeTask(await orchestrator.retryTask(taskId)) };
      }
      case "zeno_task_cancel": {
        if (!isRecord(args)) {
          throw new OrchestratorError("zeno_task_cancel: arguments must be an object");
        }
        const taskId = requireString(args, "taskId", toolName);
        return { task: summarizeTask(await orchestrator.cancelTask(taskId)) };
      }
      default:
        throw new OrchestratorError(`Unknown orchestrator tool: ${toolName}`);
    }
  };
}

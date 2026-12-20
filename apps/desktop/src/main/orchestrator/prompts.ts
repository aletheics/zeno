import type { Task } from "@zeno/contracts";

/** System prompt appended to Developer worker sessions (in-memory only). */
export const WORKER_SYSTEM_PROMPT = [
  "You are a Developer worker in Zeno's AI development team.",
  "You work only inside the task worktree you were given. Implement the task completely and verify it with the project's own checks (tests, typecheck, lint, build) before finishing.",
  "Do not push, merge, deploy, or modify files outside the worktree. Do not create other agents; the Manager and orchestrator coordinate the team.",
  "When you finish, reply with a concise summary of what changed, which checks you ran and their results, and anything a Reviewer should inspect.",
].join("\n");

export interface WorkerPromptContext {
  workspacePath: string;
  branch: string;
  handoff?: string;
}

/** Prompt sent to a Developer worker for one task run. */
export function buildWorkerPrompt(task: Task, context: WorkerPromptContext): string {
  const lines = [
    `Task ${task.id}: ${task.title}`,
    "",
    task.description,
    "",
    "Acceptance criteria:",
    ...task.acceptanceCriteria.map((criterion) => `- ${criterion}`),
    "",
    `Workspace: ${context.workspacePath}`,
    `Branch: ${context.branch}`,
  ];
  if (task.workspaceRequirements) {
    lines.push(`Workspace requirements: ${task.workspaceRequirements}`);
  }
  if (task.fileScopes?.length) {
    lines.push(`Declared file scope: ${task.fileScopes.join(", ")}`);
  }
  if (context.handoff?.trim()) {
    lines.push("", "Handoff notes from the previous attempt / reviewer:", context.handoff.trim());
  }
  lines.push(
    "",
    "Implement this task in the workspace, run the relevant checks, and finish with a summary of changes and verification results.",
  );
  return lines.join("\n");
}

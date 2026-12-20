import type { Task } from "@zeno/contracts";
import { describe, expect, it } from "vite-plus/test";
import { WORKER_SYSTEM_PROMPT, buildWorkerPrompt } from "./prompts.ts";

const task: Task = {
  id: "t1",
  planId: "plan1",
  projectId: "p1",
  title: "Add login page",
  description: "Create the login page and wire it to the API.",
  acceptanceCriteria: ["Form submits credentials", "Shows error on 401"],
  priority: "high",
  estimatedComplexity: "medium",
  requiredCapabilities: ["typescript"],
  suggestedAgentRole: "developer",
  workspaceRequirements: "Node 22 workspace",
  fileScopes: ["src/login.tsx", "src/api.ts"],
  status: "running",
  dependsOn: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("worker prompts", () => {
  it("includes task details, acceptance criteria, workspace and scope", () => {
    const prompt = buildWorkerPrompt(task, {
      workspacePath: "C:/worktrees/repo/login",
      branch: "zeno/add-login-page-t1",
    });
    expect(prompt).toContain("Task t1: Add login page");
    expect(prompt).toContain("Create the login page");
    expect(prompt).toContain("- Form submits credentials");
    expect(prompt).toContain("- Shows error on 401");
    expect(prompt).toContain("Workspace: C:/worktrees/repo/login");
    expect(prompt).toContain("Branch: zeno/add-login-page-t1");
    expect(prompt).toContain("Node 22 workspace");
    expect(prompt).toContain("src/login.tsx, src/api.ts");
    expect(prompt).not.toContain("Handoff notes");
    expect(WORKER_SYSTEM_PROMPT).toContain("Do not push, merge, deploy");
  });

  it("appends handoff notes when resuming or fixing review feedback", () => {
    const prompt = buildWorkerPrompt(task, {
      workspacePath: "/w",
      branch: "b",
      handoff: "Reviewer asked for a loading state.",
    });
    expect(prompt).toContain("Handoff notes from the previous attempt / reviewer:");
    expect(prompt).toContain("Reviewer asked for a loading state.");
  });
});

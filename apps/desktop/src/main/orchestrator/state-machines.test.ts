import { describe, expect, it } from "vite-plus/test";
import {
  APPROVAL_TRANSITIONS,
  PLAN_TRANSITIONS,
  REVIEW_TRANSITIONS,
  RUN_TRANSITIONS,
  WORKSPACE_TRANSITIONS,
  canTransitionApproval,
  canTransitionPlan,
  canTransitionReview,
  canTransitionRun,
  canTransitionTask,
  canTransitionWorkspace,
  isActiveRunStatus,
  isTerminalTaskStatus,
  isTerminalRunStatus,
} from "./state-machines.ts";

describe("orchestrator state machines", () => {
  it("walks a task through the happy path and back from review fixes", () => {
    const path = [
      ["pending", "ready"],
      ["ready", "running"],
      ["running", "waiting_review"],
      ["waiting_review", "needs_fix"],
      ["needs_fix", "ready"],
      ["ready", "running"],
      ["running", "waiting_review"],
      ["waiting_review", "waiting_approval"],
      ["waiting_approval", "merging"],
      ["merging", "completed"],
    ] as const;
    for (const [from, to] of path) {
      expect(canTransitionTask(from, to)).toBe(true);
    }
    expect(isTerminalTaskStatus("completed")).toBe(true);
    expect(isTerminalTaskStatus("cancelled")).toBe(true);
    expect(isTerminalTaskStatus("failed")).toBe(false); // failed tasks may be retried
  });

  it("forbids skipping review or approval before merge and completion", () => {
    expect(canTransitionTask("running", "completed")).toBe(false);
    expect(canTransitionTask("running", "waiting_approval")).toBe(false);
    expect(canTransitionTask("waiting_review", "merging")).toBe(false);
    expect(canTransitionTask("waiting_approval", "completed")).toBe(false);
    expect(canTransitionTask("completed", "ready")).toBe(false);
    expect(canTransitionTask("cancelled", "running")).toBe(false);
  });

  it("keeps terminal runs terminal and identifies active runs", () => {
    for (const status of [
      "succeeded",
      "failed",
      "cancelled",
      "timed_out",
      "interrupted",
    ] as const) {
      expect(isTerminalRunStatus(status)).toBe(true);
      expect(RUN_TRANSITIONS[status]).toEqual([]);
      expect(isActiveRunStatus(status)).toBe(false);
    }
    for (const status of [
      "queued",
      "starting",
      "running",
      "waiting_permission",
      "waiting_input",
    ] as const) {
      expect(isActiveRunStatus(status)).toBe(true);
    }
    expect(canTransitionRun("running", "succeeded")).toBe(true);
    expect(canTransitionRun("succeeded", "running")).toBe(false);
    expect(canTransitionRun("waiting_input", "running")).toBe(true);
  });

  it("gates plan execution behind approval", () => {
    expect(canTransitionPlan("draft", "executing")).toBe(false);
    expect(canTransitionPlan("draft", "awaiting_approval")).toBe(true);
    expect(canTransitionPlan("awaiting_approval", "approved")).toBe(true);
    expect(canTransitionPlan("approved", "executing")).toBe(true);
    expect(PLAN_TRANSITIONS.completed).toEqual([]);
  });

  it("allows workspace failure only before it is ready and cleanup only from ready/cleaning", () => {
    expect(canTransitionWorkspace("creating", "ready")).toBe(true);
    expect(canTransitionWorkspace("creating", "failed")).toBe(true);
    expect(canTransitionWorkspace("ready", "cleaning")).toBe(true);
    expect(canTransitionWorkspace("cleaning", "removed")).toBe(true);
    expect(canTransitionWorkspace("failed", "ready")).toBe(false);
    expect(canTransitionWorkspace("removed", "ready")).toBe(false);
    expect(WORKSPACE_TRANSITIONS.creating).not.toContain("removed");
  });

  it("requires reviews and approvals to settle exactly once", () => {
    expect(canTransitionReview("pending", "in_review")).toBe(true);
    expect(canTransitionReview("in_review", "changes_requested")).toBe(true);
    expect(canTransitionReview("changes_requested", "approved")).toBe(false);
    expect(REVIEW_TRANSITIONS.approved).toEqual([]);
    expect(canTransitionApproval("pending", "approved")).toBe(true);
    expect(canTransitionApproval("approved", "rejected")).toBe(false);
    expect(APPROVAL_TRANSITIONS.rejected).toEqual([]);
  });
});

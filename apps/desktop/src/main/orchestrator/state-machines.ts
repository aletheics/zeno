import type {
  ApprovalStatus,
  PlanStatus,
  ReviewStatus,
  RunStatus,
  TaskStatus,
  WorkspaceStatus,
} from "@zeno/contracts";

/**
 * Orchestrator state machines. Every persisted status change goes through these
 * tables (and a CAS UPDATE in the store), so no agent or UI path can invent a
 * transition that skips verification or approvals.
 */

export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ["ready", "blocked", "cancelled"],
  ready: ["running", "blocked", "cancelled"],
  running: ["waiting_review", "failed", "cancelled"],
  waiting_review: ["waiting_approval", "needs_fix", "failed", "cancelled"],
  needs_fix: ["ready", "blocked", "cancelled"],
  waiting_approval: ["merging", "cancelled"],
  merging: ["completed", "blocked", "cancelled"],
  blocked: ["ready", "cancelled"],
  failed: ["ready", "cancelled"],
  completed: [],
  cancelled: [],
};

export const RUN_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  queued: ["starting", "cancelled", "interrupted"],
  starting: ["running", "failed", "cancelled", "timed_out", "interrupted"],
  running: [
    "waiting_permission",
    "waiting_input",
    "succeeded",
    "failed",
    "cancelled",
    "timed_out",
    "interrupted",
  ],
  waiting_permission: ["running", "failed", "cancelled", "timed_out", "interrupted"],
  waiting_input: ["running", "failed", "cancelled", "timed_out", "interrupted"],
  succeeded: [],
  failed: [],
  cancelled: [],
  timed_out: [],
  interrupted: [],
};

export const PLAN_TRANSITIONS: Record<PlanStatus, readonly PlanStatus[]> = {
  draft: ["awaiting_approval", "cancelled", "superseded"],
  awaiting_approval: ["approved", "draft", "cancelled", "superseded"],
  approved: ["executing", "cancelled", "superseded"],
  executing: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  superseded: [],
};

export const WORKSPACE_TRANSITIONS: Record<WorkspaceStatus, readonly WorkspaceStatus[]> = {
  creating: ["ready", "failed"],
  ready: ["cleaning"],
  cleaning: ["removed", "failed"],
  failed: [],
  removed: [],
};

export const REVIEW_TRANSITIONS: Record<ReviewStatus, readonly ReviewStatus[]> = {
  pending: ["in_review", "rejected"],
  in_review: ["changes_requested", "approved", "rejected"],
  changes_requested: [],
  approved: [],
  rejected: [],
};

export const APPROVAL_TRANSITIONS: Record<ApprovalStatus, readonly ApprovalStatus[]> = {
  pending: ["approved", "rejected", "expired"],
  approved: [],
  rejected: [],
  expired: [],
};

const ACTIVE_RUN_STATUSES: ReadonlySet<RunStatus> = new Set([
  "queued",
  "starting",
  "running",
  "waiting_permission",
  "waiting_input",
]);

function canTransition<S extends string>(
  transitions: Record<S, readonly S[]>,
  from: S,
  to: S,
): boolean {
  return transitions[from].includes(to);
}

function isTerminal<S extends string>(transitions: Record<S, readonly S[]>, status: S): boolean {
  return transitions[status].length === 0;
}

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return canTransition(TASK_TRANSITIONS, from, to);
}

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return isTerminal(TASK_TRANSITIONS, status);
}

export function canTransitionRun(from: RunStatus, to: RunStatus): boolean {
  return canTransition(RUN_TRANSITIONS, from, to);
}

export function isActiveRunStatus(status: RunStatus): boolean {
  return ACTIVE_RUN_STATUSES.has(status);
}

export function isTerminalRunStatus(status: RunStatus): boolean {
  return isTerminal(RUN_TRANSITIONS, status);
}

export function canTransitionPlan(from: PlanStatus, to: PlanStatus): boolean {
  return canTransition(PLAN_TRANSITIONS, from, to);
}

export function canTransitionWorkspace(from: WorkspaceStatus, to: WorkspaceStatus): boolean {
  return canTransition(WORKSPACE_TRANSITIONS, from, to);
}

export function canTransitionReview(from: ReviewStatus, to: ReviewStatus): boolean {
  return canTransition(REVIEW_TRANSITIONS, from, to);
}

export function canTransitionApproval(from: ApprovalStatus, to: ApprovalStatus): boolean {
  return canTransition(APPROVAL_TRANSITIONS, from, to);
}

import type {
  AgentRole,
  ApprovalKind,
  ApprovalStatus,
  PlanStatus,
  TaskPriority,
  TaskStatus,
} from "@zeno/contracts";
import type { MessageKey } from "../../lib/i18n.ts";

export const TASK_STATUS_KEY: Record<TaskStatus, MessageKey> = {
  pending: "taskStatus.pending",
  ready: "taskStatus.ready",
  running: "taskStatus.running",
  waiting_review: "taskStatus.waiting_review",
  needs_fix: "taskStatus.needs_fix",
  waiting_approval: "taskStatus.waiting_approval",
  merging: "taskStatus.merging",
  completed: "taskStatus.completed",
  failed: "taskStatus.failed",
  blocked: "taskStatus.blocked",
  cancelled: "taskStatus.cancelled",
};

export const TASK_STATUS_TONE: Record<TaskStatus, string> = {
  pending: "border-border bg-muted text-muted-foreground",
  ready: "border-primary/30 bg-primary/10 text-primary",
  running: "border-primary/40 bg-primary/15 text-primary",
  waiting_review: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  needs_fix: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  waiting_approval: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  merging: "border-primary/30 bg-primary/10 text-primary",
  completed: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  failed: "border-destructive/30 bg-destructive/10 text-destructive",
  blocked: "border-destructive/30 bg-destructive/10 text-destructive",
  cancelled: "border-border bg-muted text-muted-foreground line-through",
};

export const PRIORITY_KEY: Record<TaskPriority, MessageKey> = {
  low: "priority.low",
  medium: "priority.medium",
  high: "priority.high",
  urgent: "priority.urgent",
};

export const PLAN_STATUS_KEY: Record<PlanStatus, MessageKey> = {
  draft: "planStatus.draft",
  awaiting_approval: "planStatus.awaiting_approval",
  approved: "planStatus.approved",
  executing: "planStatus.executing",
  completed: "planStatus.completed",
  cancelled: "planStatus.cancelled",
  superseded: "planStatus.superseded",
};

export const AGENT_ROLE_KEY: Record<AgentRole, MessageKey> = {
  manager: "agentRole.manager",
  planner: "agentRole.planner",
  developer: "agentRole.developer",
  reviewer: "agentRole.reviewer",
  tester: "agentRole.tester",
};

export const APPROVAL_KIND_KEY: Record<ApprovalKind, MessageKey> = {
  plan: "approvalKind.plan",
  merge: "approvalKind.merge",
  push: "approvalKind.push",
  deploy: "approvalKind.deploy",
  risky_tool: "approvalKind.risky_tool",
};

export const APPROVAL_STATUS_KEY: Record<ApprovalStatus, MessageKey> = {
  pending: "approvalStatus.pending",
  approved: "approvalStatus.approved",
  rejected: "approvalStatus.rejected",
  expired: "approvalStatus.expired",
};

export const TASK_RETRYABLE: ReadonlySet<TaskStatus> = new Set(["failed", "blocked", "needs_fix"]);

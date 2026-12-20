/**
 * Orchestrator domain contracts — Manager-driven multi-agent development.
 *
 * Persisted by the deterministic Orchestrator in Electron main (Phase 3+).
 * Task, AgentSession and AgentRun are distinct: a Task can go through multiple
 * AgentRuns and hand off between Agents; an AgentSession points at one pi
 * session file owned by pi (Zeno never duplicates its transcript).
 */

export type PlanStatus =
  | "draft"
  | "awaiting_approval"
  | "approved"
  | "executing"
  | "completed"
  | "cancelled"
  | "superseded";

export type TaskStatus =
  | "pending"
  | "ready"
  | "running"
  | "waiting_review"
  | "needs_fix"
  | "waiting_approval"
  | "merging"
  | "completed"
  | "failed"
  | "blocked"
  | "cancelled";

export type RunStatus =
  | "queued"
  | "starting"
  | "running"
  | "waiting_permission"
  | "waiting_input"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "timed_out"
  | "interrupted";

export type AgentRole = "manager" | "planner" | "developer" | "reviewer" | "tester";

export type TaskPriority = "low" | "medium" | "high" | "urgent";

export type WorkspaceStatus = "creating" | "ready" | "failed" | "cleaning" | "removed";

export type ReviewStatus = "pending" | "in_review" | "changes_requested" | "approved" | "rejected";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

export type ApprovalKind = "plan" | "merge" | "push" | "deploy" | "risky_tool";

export type QualityGateStatus = "passed" | "failed" | "skipped" | "error";

export interface Project {
  id: string;
  path: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskPlan {
  id: string;
  projectId: string;
  goal: string;
  status: PlanStatus;
  createdAt: string;
  approvedAt?: string;
  approvedBy?: string;
}

export interface Task {
  id: string;
  planId: string;
  projectId: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  priority: TaskPriority;
  estimatedComplexity: string;
  requiredCapabilities: string[];
  suggestedAgentRole?: AgentRole;
  workspaceRequirements?: string;
  /** Declared repo-relative paths the task may modify; used for parallel-conflict validation. */
  fileScopes?: string[];
  status: TaskStatus;
  dependsOn: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Agent {
  id: string;
  role: AgentRole;
  name: string;
  provider: "pi";
  model?: string;
  systemPrompt?: string;
  capabilities: string[];
  createdAt: string;
}

export interface AgentSession {
  id: string;
  agentId: string;
  piSessionFile: string;
  cwd: string;
  createdAt: string;
  lastResumedAt?: string;
}

export interface AgentRun {
  id: string;
  taskId: string;
  agentId: string;
  sessionId: string;
  workspaceId?: string;
  attempt: number;
  dispatchId: string;
  status: RunStatus;
  startedAt?: string;
  endedAt?: string;
  exitReason?: string;
  error?: string;
}

export interface Workspace {
  id: string;
  projectId: string;
  taskId?: string;
  path: string;
  branch: string;
  baseCommit?: string;
  status: WorkspaceStatus;
  createdAt: string;
  cleanedAt?: string;
}

export interface RunEventRecord {
  id: number;
  runId: string;
  taskId: string;
  seq: number;
  type: string;
  payload: unknown;
  ts: string;
}

export interface TaskHandoff {
  id: string;
  taskId: string;
  fromRunId?: string;
  toRunId?: string;
  summary: string;
  artifacts: unknown;
  createdAt: string;
}

export interface ReviewComment {
  file: string;
  line?: number;
  severity: "info" | "warning" | "error";
  body: string;
}

export interface Review {
  id: string;
  taskId: string;
  runId: string;
  reviewerRunId?: string;
  status: ReviewStatus;
  summary: string;
  comments: ReviewComment[];
  createdAt: string;
}

export interface Approval {
  id: string;
  projectId: string;
  taskId?: string;
  runId?: string;
  kind: ApprovalKind;
  payload: unknown;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
}

export interface QualityGateResult {
  id: string;
  taskId: string;
  runId?: string;
  name: string;
  command: string;
  exitCode: number | null;
  status: QualityGateStatus;
  outputExcerpt: string;
  durationMs: number;
}

/**
 * Descriptor for a main-owned orchestrator tool exposed to a Manager/Planner
 * pi session. `parameters` is a JSON Schema (TypeBox-shaped) sent to the host so
 * pi can validate model tool calls before they cross the IPC bridge.
 */
export interface OrchestratorToolDescriptor {
  name: string;
  label: string;
  description: string;
  promptSnippet?: string;
  promptGuidelines?: string[];
  parameters: Record<string, unknown>;
}

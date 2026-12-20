import type {
  Agent,
  AgentRole,
  AgentRun,
  AgentSession,
  Approval,
  ApprovalKind,
  ApprovalStatus,
  PlanStatus,
  Project,
  QualityGateResult,
  QualityGateStatus,
  Review,
  ReviewComment,
  ReviewStatus,
  RunEventRecord,
  RunStatus,
  Task,
  TaskHandoff,
  TaskPlan,
  TaskPriority,
  TaskStatus,
  Workspace,
  WorkspaceStatus,
} from "@zeno/contracts";
import type { OrchestratorDatabase } from "./db/database.ts";
import {
  canTransitionApproval,
  canTransitionPlan,
  canTransitionReview,
  canTransitionRun,
  canTransitionTask,
  canTransitionWorkspace,
  isActiveRunStatus,
  isTerminalRunStatus,
} from "./state-machines.ts";

export class OrchestratorStoreError extends Error {}
export class OrchestratorTransitionError extends OrchestratorStoreError {}
export class OrchestratorConflictError extends OrchestratorStoreError {}

function parseStringArray(json: string | null): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseComments(json: string | null): ReviewComment[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as ReviewComment[]) : [];
  } catch {
    return [];
  }
}

function parseUnknown(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

interface ProjectRow {
  id: string;
  path: string;
  name: string;
  created_at: string;
  updated_at: string;
}

interface PlanRow {
  id: string;
  project_id: string;
  goal: string;
  status: PlanStatus;
  created_at: string;
  approved_at: string | null;
  approved_by: string | null;
}

interface TaskRow {
  id: string;
  plan_id: string;
  project_id: string;
  title: string;
  description: string;
  acceptance_criteria_json: string;
  priority: TaskPriority;
  estimated_complexity: string;
  required_capabilities_json: string;
  suggested_agent_role: AgentRole | null;
  workspace_requirements: string | null;
  file_scopes_json: string | null;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
}

interface AgentRow {
  id: string;
  role: AgentRole;
  name: string;
  provider: "pi";
  model: string | null;
  system_prompt: string | null;
  capabilities_json: string;
  created_at: string;
}

interface WorkspaceRow {
  id: string;
  project_id: string;
  task_id: string | null;
  path: string;
  branch: string;
  base_commit: string | null;
  status: WorkspaceStatus;
  created_at: string;
  cleaned_at: string | null;
}

interface RunRow {
  id: string;
  task_id: string;
  agent_id: string;
  session_id: string;
  workspace_id: string | null;
  attempt: number;
  dispatch_id: string;
  status: RunStatus;
  started_at: string | null;
  ended_at: string | null;
  exit_reason: string | null;
  error: string | null;
}

interface RunEventRow {
  id: number;
  run_id: string;
  task_id: string;
  seq: number;
  type: string;
  payload_json: string;
  ts: string;
}

interface HandoffRow {
  id: string;
  task_id: string;
  from_run_id: string | null;
  to_run_id: string | null;
  summary: string;
  artifacts_json: string;
  created_at: string;
}

interface ReviewRow {
  id: string;
  task_id: string;
  run_id: string;
  reviewer_run_id: string | null;
  status: ReviewStatus;
  summary: string;
  comments_json: string;
  created_at: string;
}

interface ApprovalRow {
  id: string;
  project_id: string;
  task_id: string | null;
  run_id: string | null;
  kind: ApprovalKind;
  payload_json: string;
  status: ApprovalStatus;
  requested_at: string;
  decided_at: string | null;
}

interface QualityGateRow {
  id: string;
  task_id: string;
  run_id: string | null;
  name: string;
  command: string;
  exit_code: number | null;
  status: QualityGateStatus;
  output_excerpt: string;
  duration_ms: number;
}

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    path: row.path,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toPlan(row: PlanRow): TaskPlan {
  const plan: TaskPlan = {
    id: row.id,
    projectId: row.project_id,
    goal: row.goal,
    status: row.status,
    createdAt: row.created_at,
  };
  if (row.approved_at) plan.approvedAt = row.approved_at;
  if (row.approved_by) plan.approvedBy = row.approved_by;
  return plan;
}

function toTask(row: TaskRow): Task {
  const task: Task = {
    id: row.id,
    planId: row.plan_id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    acceptanceCriteria: parseStringArray(row.acceptance_criteria_json),
    priority: row.priority,
    estimatedComplexity: row.estimated_complexity,
    requiredCapabilities: parseStringArray(row.required_capabilities_json),
    status: row.status,
    dependsOn: [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.suggested_agent_role) task.suggestedAgentRole = row.suggested_agent_role;
  if (row.workspace_requirements !== null) task.workspaceRequirements = row.workspace_requirements;
  if (row.file_scopes_json !== null) task.fileScopes = parseStringArray(row.file_scopes_json);
  return task;
}

function toAgent(row: AgentRow): Agent {
  const agent: Agent = {
    id: row.id,
    role: row.role,
    name: row.name,
    provider: row.provider,
    capabilities: parseStringArray(row.capabilities_json),
    createdAt: row.created_at,
  };
  if (row.model !== null) agent.model = row.model;
  if (row.system_prompt !== null) agent.systemPrompt = row.system_prompt;
  return agent;
}

function toWorkspace(row: WorkspaceRow): Workspace {
  const workspace: Workspace = {
    id: row.id,
    projectId: row.project_id,
    path: row.path,
    branch: row.branch,
    status: row.status,
    createdAt: row.created_at,
  };
  if (row.task_id) workspace.taskId = row.task_id;
  if (row.base_commit) workspace.baseCommit = row.base_commit;
  if (row.cleaned_at) workspace.cleanedAt = row.cleaned_at;
  return workspace;
}

function toRun(row: RunRow): AgentRun {
  const run: AgentRun = {
    id: row.id,
    taskId: row.task_id,
    agentId: row.agent_id,
    sessionId: row.session_id,
    attempt: row.attempt,
    dispatchId: row.dispatch_id,
    status: row.status,
  };
  if (row.workspace_id) run.workspaceId = row.workspace_id;
  if (row.started_at) run.startedAt = row.started_at;
  if (row.ended_at) run.endedAt = row.ended_at;
  if (row.exit_reason) run.exitReason = row.exit_reason;
  if (row.error) run.error = row.error;
  return run;
}

export interface CreateTaskInput {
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
  fileScopes?: string[];
  dependsOn?: string[];
}

/**
 * Persistence layer for the orchestration domain. All multi-row writes run in a
 * transaction; status changes are compare-and-set guarded by the state machines.
 */
export class OrchestratorStore {
  constructor(
    private readonly database: OrchestratorDatabase,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  private get db() {
    return this.database.db;
  }

  createProject(input: { id: string; path: string; name: string }): Project {
    const ts = this.now();
    this.db
      .prepare(
        "INSERT INTO projects (id, path, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(input.id, input.path, input.name, ts, ts);
    return { id: input.id, path: input.path, name: input.name, createdAt: ts, updatedAt: ts };
  }

  getProject(id: string): Project | undefined {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as
      | ProjectRow
      | undefined;
    return row ? toProject(row) : undefined;
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare("SELECT * FROM projects ORDER BY created_at, id")
      .all() as unknown as ProjectRow[];
    return rows.map(toProject);
  }

  createPlan(input: { id: string; projectId: string; goal: string }): TaskPlan {
    const ts = this.now();
    this.db
      .prepare(
        "INSERT INTO task_plans (id, project_id, goal, status, created_at) VALUES (?, ?, ?, 'draft', ?)",
      )
      .run(input.id, input.projectId, input.goal, ts);
    return {
      id: input.id,
      projectId: input.projectId,
      goal: input.goal,
      status: "draft",
      createdAt: ts,
    };
  }

  getPlan(id: string): TaskPlan | undefined {
    const row = this.db.prepare("SELECT * FROM task_plans WHERE id = ?").get(id) as
      | PlanRow
      | undefined;
    return row ? toPlan(row) : undefined;
  }

  listPlans(): TaskPlan[] {
    const rows = this.db
      .prepare("SELECT * FROM task_plans ORDER BY created_at, id")
      .all() as unknown as PlanRow[];
    return rows.map(toPlan);
  }

  transitionPlan(id: string, to: PlanStatus, options: { approvedBy?: string } = {}): TaskPlan {
    this.database.transaction(() => {
      const row = this.db.prepare("SELECT * FROM task_plans WHERE id = ?").get(id) as
        | PlanRow
        | undefined;
      if (!row) throw new OrchestratorStoreError(`Task plan not found: ${id}`);
      if (!canTransitionPlan(row.status, to)) {
        throw new OrchestratorTransitionError(`Plan ${id}: ${row.status} -> ${to} is not allowed`);
      }
      const approvedAt = to === "approved" ? this.now() : row.approved_at;
      const approvedBy = to === "approved" ? (options.approvedBy ?? "user") : row.approved_by;
      const result = this.db
        .prepare(
          "UPDATE task_plans SET status = ?, approved_at = ?, approved_by = ? WHERE id = ? AND status = ?",
        )
        .run(to, approvedAt, approvedBy, id, row.status);
      if (Number(result.changes) !== 1) {
        throw new OrchestratorConflictError(`Plan ${id} changed concurrently`);
      }
    });
    return this.getPlan(id)!;
  }

  createTask(input: CreateTaskInput): Task {
    this.database.transaction(() => {
      this.insertTaskRow(input, this.now());
    });
    return this.getTask(input.id)!;
  }

  /**
   * Persist a plan and all its tasks/dependencies in one transaction, so a
   * partially created plan can never be observed or approved.
   */
  createPlanWithTasks(
    input: { id: string; projectId: string; goal: string },
    tasks: ReadonlyArray<Omit<CreateTaskInput, "planId" | "projectId">>,
  ): { plan: TaskPlan; tasks: Task[] } {
    const ts = this.now();
    this.database.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO task_plans (id, project_id, goal, status, created_at) VALUES (?, ?, ?, 'draft', ?)",
        )
        .run(input.id, input.projectId, input.goal, ts);
      for (const task of tasks) {
        this.insertTaskRow({ ...task, planId: input.id, projectId: input.projectId }, ts);
      }
    });
    return {
      plan: this.getPlan(input.id)!,
      tasks: this.listTasks(input.id),
    };
  }

  private insertTaskRow(input: CreateTaskInput, ts: string): void {
    const dependsOn = [...new Set(input.dependsOn ?? [])];
    for (const dep of dependsOn) {
      if (dep === input.id) {
        throw new OrchestratorStoreError(`Task ${input.id} cannot depend on itself`);
      }
      const depRow = this.db.prepare("SELECT plan_id FROM tasks WHERE id = ?").get(dep) as
        | { plan_id: string }
        | undefined;
      if (!depRow || depRow.plan_id !== input.planId) {
        throw new OrchestratorStoreError(
          `Task ${input.id} depends on unknown task "${dep}" in plan ${input.planId}`,
        );
      }
    }
    this.db
      .prepare(
        `INSERT INTO tasks (
          id, plan_id, project_id, title, description, acceptance_criteria_json, priority,
          estimated_complexity, required_capabilities_json, suggested_agent_role,
          workspace_requirements, file_scopes_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        input.id,
        input.planId,
        input.projectId,
        input.title,
        input.description,
        JSON.stringify(input.acceptanceCriteria),
        input.priority,
        input.estimatedComplexity,
        JSON.stringify(input.requiredCapabilities),
        input.suggestedAgentRole ?? null,
        input.workspaceRequirements ?? null,
        input.fileScopes !== undefined ? JSON.stringify(input.fileScopes) : null,
        ts,
        ts,
      );
    const insertDep = this.db.prepare(
      "INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES (?, ?)",
    );
    for (const dep of dependsOn) {
      insertDep.run(input.id, dep);
    }
  }

  getTask(id: string): Task | undefined {
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
    if (!row) return undefined;
    const task = toTask(row);
    const deps = this.db
      .prepare("SELECT depends_on_task_id FROM task_dependencies WHERE task_id = ? ORDER BY rowid")
      .all(id) as Array<{ depends_on_task_id: string }>;
    task.dependsOn = deps.map((dep) => dep.depends_on_task_id);
    return task;
  }

  listTasks(planId: string): Task[] {
    const rows = this.db
      .prepare("SELECT id FROM tasks WHERE plan_id = ? ORDER BY created_at, id")
      .all(planId) as Array<{ id: string }>;
    return rows.map((row) => this.getTask(row.id)).filter((task): task is Task => Boolean(task));
  }

  transitionTask(id: string, to: TaskStatus): Task {
    this.database.transaction(() => {
      const row = this.db.prepare("SELECT status FROM tasks WHERE id = ?").get(id) as
        | { status: TaskStatus }
        | undefined;
      if (!row) throw new OrchestratorStoreError(`Task not found: ${id}`);
      if (!canTransitionTask(row.status, to)) {
        throw new OrchestratorTransitionError(`Task ${id}: ${row.status} -> ${to} is not allowed`);
      }
      const result = this.db
        .prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ? AND status = ?")
        .run(to, this.now(), id, row.status);
      if (Number(result.changes) !== 1) {
        throw new OrchestratorConflictError(`Task ${id} changed concurrently`);
      }
    });
    return this.getTask(id)!;
  }

  createAgent(input: {
    id: string;
    role: AgentRole;
    name: string;
    model?: string;
    systemPrompt?: string;
    capabilities?: string[];
  }): Agent {
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO agents (id, role, name, provider, model, system_prompt, capabilities_json, created_at)
         VALUES (?, ?, ?, 'pi', ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.role,
        input.name,
        input.model ?? null,
        input.systemPrompt ?? null,
        JSON.stringify(input.capabilities ?? []),
        ts,
      );
    return this.getAgent(input.id)!;
  }

  getAgent(id: string): Agent | undefined {
    const row = this.db.prepare("SELECT * FROM agents WHERE id = ?").get(id) as
      | AgentRow
      | undefined;
    return row ? toAgent(row) : undefined;
  }

  listAgents(): Agent[] {
    const rows = this.db
      .prepare("SELECT * FROM agents ORDER BY created_at, id")
      .all() as unknown as AgentRow[];
    return rows.map(toAgent);
  }

  createSession(input: {
    id: string;
    agentId: string;
    piSessionFile: string;
    cwd: string;
  }): AgentSession {
    const ts = this.now();
    this.db
      .prepare(
        "INSERT INTO agent_sessions (id, agent_id, pi_session_file, cwd, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(input.id, input.agentId, input.piSessionFile, input.cwd, ts);
    return {
      id: input.id,
      agentId: input.agentId,
      piSessionFile: input.piSessionFile,
      cwd: input.cwd,
      createdAt: ts,
    };
  }

  /** Bind the pi-owned session file once the host reports it (session id stays Zeno's). */
  updateSessionFile(sessionId: string, piSessionFile: string): void {
    this.db
      .prepare("UPDATE agent_sessions SET pi_session_file = ?, last_resumed_at = ? WHERE id = ?")
      .run(piSessionFile, this.now(), sessionId);
  }

  createWorkspace(input: {
    id: string;
    projectId: string;
    taskId?: string;
    path: string;
    branch: string;
    baseCommit?: string;
  }): Workspace {
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO workspaces (id, project_id, task_id, path, branch, base_commit, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'creating', ?)`,
      )
      .run(
        input.id,
        input.projectId,
        input.taskId ?? null,
        input.path,
        input.branch,
        input.baseCommit ?? null,
        ts,
      );
    return this.getWorkspace(input.id)!;
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) as
      | WorkspaceRow
      | undefined;
    return row ? toWorkspace(row) : undefined;
  }

  transitionWorkspace(id: string, to: WorkspaceStatus): Workspace {
    this.database.transaction(() => {
      const row = this.db.prepare("SELECT status FROM workspaces WHERE id = ?").get(id) as
        | { status: WorkspaceStatus }
        | undefined;
      if (!row) throw new OrchestratorStoreError(`Workspace not found: ${id}`);
      if (!canTransitionWorkspace(row.status, to)) {
        throw new OrchestratorTransitionError(
          `Workspace ${id}: ${row.status} -> ${to} is not allowed`,
        );
      }
      const cleanedAt = to === "removed" ? this.now() : null;
      const result = this.db
        .prepare(
          "UPDATE workspaces SET status = ?, cleaned_at = COALESCE(?, cleaned_at) WHERE id = ? AND status = ?",
        )
        .run(to, cleanedAt, id, row.status);
      if (Number(result.changes) !== 1) {
        throw new OrchestratorConflictError(`Workspace ${id} changed concurrently`);
      }
    });
    return this.getWorkspace(id)!;
  }

  createRun(input: {
    id: string;
    taskId: string;
    agentId: string;
    sessionId: string;
    workspaceId?: string;
    attempt: number;
    dispatchId: string;
  }): AgentRun {
    if (!Number.isInteger(input.attempt) || input.attempt < 1) {
      throw new OrchestratorStoreError("Run attempt must be a positive integer");
    }
    this.db
      .prepare(
        `INSERT INTO agent_runs (id, task_id, agent_id, session_id, workspace_id, attempt, dispatch_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'queued')`,
      )
      .run(
        input.id,
        input.taskId,
        input.agentId,
        input.sessionId,
        input.workspaceId ?? null,
        input.attempt,
        input.dispatchId,
      );
    return this.getRun(input.id)!;
  }

  getRun(id: string): AgentRun | undefined {
    const row = this.db.prepare("SELECT * FROM agent_runs WHERE id = ?").get(id) as
      | RunRow
      | undefined;
    return row ? toRun(row) : undefined;
  }

  listRunsByTask(taskId: string): AgentRun[] {
    const rows = this.db
      .prepare("SELECT * FROM agent_runs WHERE task_id = ? ORDER BY attempt, id")
      .all(taskId) as unknown as RunRow[];
    return rows.map(toRun);
  }

  countActiveRuns(): number {
    const rows = this.db.prepare("SELECT status FROM agent_runs").all() as Array<{
      status: RunStatus;
    }>;
    return rows.filter((row) => isActiveRunStatus(row.status)).length;
  }

  listActiveRuns(): AgentRun[] {
    const rows = this.db.prepare("SELECT * FROM agent_runs").all() as unknown as RunRow[];
    return rows.map(toRun).filter((run) => isActiveRunStatus(run.status));
  }

  transitionRun(
    id: string,
    to: RunStatus,
    patch: { exitReason?: string; error?: string } = {},
  ): AgentRun {
    this.database.transaction(() => {
      const row = this.db.prepare("SELECT * FROM agent_runs WHERE id = ?").get(id) as
        | RunRow
        | undefined;
      if (!row) throw new OrchestratorStoreError(`Run not found: ${id}`);
      if (!canTransitionRun(row.status, to)) {
        throw new OrchestratorTransitionError(`Run ${id}: ${row.status} -> ${to} is not allowed`);
      }
      const ts = this.now();
      const startedAt =
        row.started_at ??
        (to === "starting" || to === "running" || isTerminalRunStatus(to) ? ts : null);
      const endedAt = isTerminalRunStatus(to) ? ts : row.ended_at;
      const exitReason = patch.exitReason ?? row.exit_reason;
      const error = patch.error ?? row.error;
      const result = this.db
        .prepare(
          `UPDATE agent_runs
           SET status = ?, started_at = ?, ended_at = ?, exit_reason = ?, error = ?
           WHERE id = ? AND status = ?`,
        )
        .run(to, startedAt, endedAt, exitReason, error, id, row.status);
      if (Number(result.changes) !== 1) {
        throw new OrchestratorConflictError(`Run ${id} changed concurrently`);
      }
    });
    return this.getRun(id)!;
  }

  appendRunEvent(runId: string, taskId: string, type: string, payload: unknown): RunEventRecord {
    return this.database.transaction(() => {
      const row = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM run_events WHERE run_id = ?")
        .get(runId) as { seq: number };
      const seq = Number(row.seq) + 1;
      const ts = this.now();
      const payloadJson = JSON.stringify(payload ?? null);
      const info = this.db
        .prepare(
          "INSERT INTO run_events (run_id, task_id, seq, type, payload_json, ts) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(runId, taskId, seq, type, payloadJson, ts);
      return {
        id: Number(info.lastInsertRowid),
        runId,
        taskId,
        seq,
        type,
        payload: payload ?? null,
        ts,
      };
    });
  }

  listRunEvents(runId: string): RunEventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM run_events WHERE run_id = ? ORDER BY seq")
      .all(runId) as unknown as RunEventRow[];
    return rows.map((row) => ({
      id: Number(row.id),
      runId: row.run_id,
      taskId: row.task_id,
      seq: Number(row.seq),
      type: row.type,
      payload: parseUnknown(row.payload_json),
      ts: row.ts,
    }));
  }

  createHandoff(input: {
    id: string;
    taskId: string;
    fromRunId?: string;
    toRunId?: string;
    summary: string;
    artifacts?: unknown;
  }): TaskHandoff {
    const ts = this.now();
    const artifacts = input.artifacts ?? null;
    this.db
      .prepare(
        `INSERT INTO task_handoffs (id, task_id, from_run_id, to_run_id, summary, artifacts_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.taskId,
        input.fromRunId ?? null,
        input.toRunId ?? null,
        input.summary,
        JSON.stringify(artifacts),
        ts,
      );
    const row = this.db.prepare("SELECT * FROM task_handoffs WHERE id = ?").get(input.id) as
      | HandoffRow
      | undefined;
    if (!row) throw new OrchestratorStoreError("Failed to read back task handoff");
    const handoff: TaskHandoff = {
      id: row.id,
      taskId: row.task_id,
      summary: row.summary,
      artifacts: parseUnknown(row.artifacts_json),
      createdAt: row.created_at,
    };
    if (row.from_run_id) handoff.fromRunId = row.from_run_id;
    if (row.to_run_id) handoff.toRunId = row.to_run_id;
    return handoff;
  }

  createReview(input: {
    id: string;
    taskId: string;
    runId: string;
    reviewerRunId?: string;
    summary?: string;
    comments?: ReviewComment[];
  }): Review {
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO reviews (id, task_id, run_id, reviewer_run_id, status, summary, comments_json, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
      .run(
        input.id,
        input.taskId,
        input.runId,
        input.reviewerRunId ?? null,
        input.summary ?? "",
        JSON.stringify(input.comments ?? []),
        ts,
      );
    return this.getReview(input.id)!;
  }

  getReview(id: string): Review | undefined {
    const row = this.db.prepare("SELECT * FROM reviews WHERE id = ?").get(id) as
      | ReviewRow
      | undefined;
    if (!row) return undefined;
    const review: Review = {
      id: row.id,
      taskId: row.task_id,
      runId: row.run_id,
      status: row.status,
      summary: row.summary,
      comments: parseComments(row.comments_json),
      createdAt: row.created_at,
    };
    if (row.reviewer_run_id) review.reviewerRunId = row.reviewer_run_id;
    return review;
  }

  listReviews(): Review[] {
    const rows = this.db
      .prepare("SELECT * FROM reviews ORDER BY created_at, id")
      .all() as unknown as ReviewRow[];
    return rows.map((row) => {
      const review: Review = {
        id: row.id,
        taskId: row.task_id,
        runId: row.run_id,
        status: row.status,
        summary: row.summary,
        comments: parseComments(row.comments_json),
        createdAt: row.created_at,
      };
      if (row.reviewer_run_id) review.reviewerRunId = row.reviewer_run_id;
      return review;
    });
  }

  transitionReview(
    id: string,
    to: ReviewStatus,
    patch: { summary?: string; comments?: ReviewComment[]; reviewerRunId?: string } = {},
  ): Review {
    this.database.transaction(() => {
      const row = this.db.prepare("SELECT * FROM reviews WHERE id = ?").get(id) as
        | ReviewRow
        | undefined;
      if (!row) throw new OrchestratorStoreError(`Review not found: ${id}`);
      if (!canTransitionReview(row.status, to)) {
        throw new OrchestratorTransitionError(
          `Review ${id}: ${row.status} -> ${to} is not allowed`,
        );
      }
      const summary = patch.summary ?? row.summary;
      const comments = patch.comments ?? parseComments(row.comments_json);
      const reviewerRunId = patch.reviewerRunId ?? row.reviewer_run_id;
      const result = this.db
        .prepare(
          `UPDATE reviews SET status = ?, summary = ?, comments_json = ?, reviewer_run_id = ?
           WHERE id = ? AND status = ?`,
        )
        .run(to, summary, JSON.stringify(comments), reviewerRunId, id, row.status);
      if (Number(result.changes) !== 1) {
        throw new OrchestratorConflictError(`Review ${id} changed concurrently`);
      }
    });
    return this.getReview(id)!;
  }

  createApproval(input: {
    id: string;
    projectId: string;
    taskId?: string;
    runId?: string;
    kind: ApprovalKind;
    payload: unknown;
  }): Approval {
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO approvals (id, project_id, task_id, run_id, kind, payload_json, status, requested_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        input.id,
        input.projectId,
        input.taskId ?? null,
        input.runId ?? null,
        input.kind,
        JSON.stringify(input.payload ?? null),
        ts,
      );
    return this.getApproval(input.id)!;
  }

  getApproval(id: string): Approval | undefined {
    const row = this.db.prepare("SELECT * FROM approvals WHERE id = ?").get(id) as
      | ApprovalRow
      | undefined;
    if (!row) return undefined;
    const approval: Approval = {
      id: row.id,
      projectId: row.project_id,
      kind: row.kind,
      payload: parseUnknown(row.payload_json),
      status: row.status,
      requestedAt: row.requested_at,
    };
    if (row.task_id) approval.taskId = row.task_id;
    if (row.run_id) approval.runId = row.run_id;
    if (row.decided_at) approval.decidedAt = row.decided_at;
    return approval;
  }

  listApprovals(status?: ApprovalStatus): Approval[] {
    const rows = (status
      ? this.db
          .prepare("SELECT * FROM approvals WHERE status = ? ORDER BY requested_at, id")
          .all(status)
      : this.db
          .prepare("SELECT * FROM approvals ORDER BY requested_at, id")
          .all()) as unknown as ApprovalRow[];
    return rows.map((row) => {
      const approval: Approval = {
        id: row.id,
        projectId: row.project_id,
        kind: row.kind,
        payload: parseUnknown(row.payload_json),
        status: row.status,
        requestedAt: row.requested_at,
      };
      if (row.task_id) approval.taskId = row.task_id;
      if (row.run_id) approval.runId = row.run_id;
      if (row.decided_at) approval.decidedAt = row.decided_at;
      return approval;
    });
  }

  decideApproval(id: string, to: Exclude<ApprovalStatus, "pending">): Approval {
    this.database.transaction(() => {
      const row = this.db.prepare("SELECT * FROM approvals WHERE id = ?").get(id) as
        | ApprovalRow
        | undefined;
      if (!row) throw new OrchestratorStoreError(`Approval not found: ${id}`);
      if (!canTransitionApproval(row.status, to)) {
        throw new OrchestratorTransitionError(
          `Approval ${id}: ${row.status} -> ${to} is not allowed`,
        );
      }
      const result = this.db
        .prepare("UPDATE approvals SET status = ?, decided_at = ? WHERE id = ? AND status = ?")
        .run(to, this.now(), id, row.status);
      if (Number(result.changes) !== 1) {
        throw new OrchestratorConflictError(`Approval ${id} changed concurrently`);
      }
    });
    return this.getApproval(id)!;
  }

  recordQualityGateResult(input: QualityGateResult): QualityGateResult {
    this.db
      .prepare(
        `INSERT INTO quality_gate_results (id, task_id, run_id, name, command, exit_code, status, output_excerpt, duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.taskId,
        input.runId ?? null,
        input.name,
        input.command,
        input.exitCode,
        input.status,
        input.outputExcerpt,
        input.durationMs,
      );
    return input;
  }

  listQualityGateResults(taskId: string): QualityGateResult[] {
    const rows = this.db
      .prepare("SELECT * FROM quality_gate_results WHERE task_id = ? ORDER BY rowid")
      .all(taskId) as unknown as QualityGateRow[];
    return rows.map((row) => {
      const result: QualityGateResult = {
        id: row.id,
        taskId: row.task_id,
        name: row.name,
        command: row.command,
        exitCode: row.exit_code === null ? null : Number(row.exit_code),
        status: row.status,
        outputExcerpt: row.output_excerpt,
        durationMs: Number(row.duration_ms),
      };
      if (row.run_id) result.runId = row.run_id;
      return result;
    });
  }
}

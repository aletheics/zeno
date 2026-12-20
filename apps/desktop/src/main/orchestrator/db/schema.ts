export interface OrchestratorMigration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Forward-only schema migrations for the Orchestrator database.
 * Add new versions at the end; never edit an applied migration.
 * Pattern follows Orca's versioned SQLite stores (MIT, see NOTICE).
 */
export const ORCHESTRATOR_MIGRATIONS: readonly OrchestratorMigration[] = [
  {
    version: 1,
    name: "initial_orchestrator_schema",
    sql: `
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE task_plans (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        goal TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'executing', 'completed', 'cancelled', 'superseded')),
        created_at TEXT NOT NULL,
        approved_at TEXT,
        approved_by TEXT
      );

      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL,
        priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
        estimated_complexity TEXT NOT NULL,
        required_capabilities_json TEXT NOT NULL,
        suggested_agent_role TEXT CHECK (suggested_agent_role IS NULL OR suggested_agent_role IN ('manager', 'planner', 'developer', 'reviewer', 'tester')),
        workspace_requirements TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'running', 'waiting_review', 'needs_fix', 'waiting_approval', 'merging', 'completed', 'failed', 'blocked', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE task_dependencies (
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        PRIMARY KEY (task_id, depends_on_task_id),
        CHECK (task_id <> depends_on_task_id)
      );

      CREATE TABLE agents (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('manager', 'planner', 'developer', 'reviewer', 'tester')),
        name TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider = 'pi'),
        model TEXT,
        system_prompt TEXT,
        capabilities_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE agent_sessions (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        pi_session_file TEXT NOT NULL,
        cwd TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_resumed_at TEXT
      );

      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        path TEXT NOT NULL UNIQUE,
        branch TEXT NOT NULL,
        base_commit TEXT,
        status TEXT NOT NULL CHECK (status IN ('creating', 'ready', 'failed', 'cleaning', 'removed')),
        created_at TEXT NOT NULL,
        cleaned_at TEXT
      );

      CREATE TABLE agent_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE RESTRICT,
        session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE RESTRICT,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        attempt INTEGER NOT NULL CHECK (attempt >= 1),
        dispatch_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('queued', 'starting', 'running', 'waiting_permission', 'waiting_input', 'succeeded', 'failed', 'cancelled', 'timed_out', 'interrupted')),
        started_at TEXT,
        ended_at TEXT,
        exit_reason TEXT,
        error TEXT
      );

      CREATE UNIQUE INDEX agent_runs_one_active_per_task
        ON agent_runs (task_id)
        WHERE status IN ('queued', 'starting', 'running', 'waiting_permission', 'waiting_input');

      CREATE TABLE run_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        ts TEXT NOT NULL,
        UNIQUE (run_id, seq)
      );

      CREATE INDEX run_events_by_task ON run_events (task_id, id);

      CREATE TABLE task_handoffs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        from_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
        to_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
        summary TEXT NOT NULL,
        artifacts_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE reviews (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        reviewer_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'in_review', 'changes_requested', 'approved', 'rejected')),
        summary TEXT NOT NULL,
        comments_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE approvals (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
        kind TEXT NOT NULL CHECK (kind IN ('plan', 'merge', 'push', 'deploy', 'risky_tool')),
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
        requested_at TEXT NOT NULL,
        decided_at TEXT
      );

      CREATE TABLE quality_gate_results (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        command TEXT NOT NULL,
        exit_code INTEGER,
        status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'skipped', 'error')),
        output_excerpt TEXT NOT NULL,
        duration_ms INTEGER NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "add_task_file_scopes",
    sql: `
      ALTER TABLE tasks ADD COLUMN file_scopes_json TEXT;
    `,
  },
];

export const LATEST_ORCHESTRATOR_SCHEMA_VERSION = ORCHESTRATOR_MIGRATIONS.reduce(
  (max, migration) => Math.max(max, migration.version),
  0,
);

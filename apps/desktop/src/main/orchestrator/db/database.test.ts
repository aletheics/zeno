import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  OrchestratorDatabase,
  OrchestratorSchemaError,
  openOrchestratorDatabase,
} from "./database.ts";
import { LATEST_ORCHESTRATOR_SCHEMA_VERSION, ORCHESTRATOR_MIGRATIONS } from "./schema.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "zeno-orchestrator-db-"));
  tempDirs.push(dir);
  return join(dir, "orchestrator.db");
}

function seedProject(db: OrchestratorDatabase): void {
  db.db
    .prepare("INSERT INTO projects (id, path, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run("p1", "C:/repo", "repo", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  db.db
    .prepare(
      "INSERT INTO task_plans (id, project_id, goal, status, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run("plan1", "p1", "ship it", "approved", "2026-01-01T00:00:00.000Z");
  db.db
    .prepare(
      `INSERT INTO tasks (id, plan_id, project_id, title, description, acceptance_criteria_json, priority, estimated_complexity, required_capabilities_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      "task1",
      "plan1",
      "p1",
      "Task one",
      "Do the thing",
      "[]",
      "high",
      "small",
      "[]",
      "running",
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
    );
  db.db
    .prepare(
      "INSERT INTO agents (id, role, name, provider, capabilities_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run("agent1", "developer", "Dev", "pi", "[]", "2026-01-01T00:00:00.000Z");
  db.db
    .prepare(
      "INSERT INTO agent_sessions (id, agent_id, pi_session_file, cwd, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run("sess1", "agent1", "sess.jsonl", "C:/repo", "2026-01-01T00:00:00.000Z");
}

function insertRun(db: OrchestratorDatabase, id: string, dispatchId: string, status: string): void {
  db.db
    .prepare(
      `INSERT INTO agent_runs (id, task_id, agent_id, session_id, attempt, dispatch_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, "task1", "agent1", "sess1", 1, dispatchId, status);
}

describe("OrchestratorDatabase", () => {
  it("creates the current schema on an empty database and lists all domain tables", () => {
    const db = openOrchestratorDatabase(":memory:", { now: () => "2026-12-20T00:00:00.000Z" });
    expect(db.schemaVersion).toBe(LATEST_ORCHESTRATOR_SCHEMA_VERSION);
    const tables = (
      db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
        name: string;
      }>
    ).map((row) => row.name);
    for (const expected of [
      "projects",
      "task_plans",
      "tasks",
      "task_dependencies",
      "agents",
      "agent_sessions",
      "workspaces",
      "agent_runs",
      "run_events",
      "task_handoffs",
      "reviews",
      "approvals",
      "quality_gate_results",
      "schema_migrations",
    ]) {
      expect(tables).toContain(expected);
    }
    db.close();
  });

  it("is idempotent when reopening a file database", () => {
    const path = tempDbPath();
    const first = openOrchestratorDatabase(path);
    expect(first.schemaVersion).toBe(LATEST_ORCHESTRATOR_SCHEMA_VERSION);
    first.close();

    const second = openOrchestratorDatabase(path);
    expect(second.schemaVersion).toBe(LATEST_ORCHESTRATOR_SCHEMA_VERSION);
    const rows = second.db.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get() as {
      count: number;
    };
    expect(Number(rows.count)).toBe(LATEST_ORCHESTRATOR_SCHEMA_VERSION);
    second.close();
  });

  it("upgrades an existing v1 database to the latest schema", () => {
    const path = tempDbPath();
    const v1Migrations = ORCHESTRATOR_MIGRATIONS.filter((migration) => migration.version === 1);
    const v1 = openOrchestratorDatabase(path, { migrations: v1Migrations });
    expect(v1.schemaVersion).toBe(1);
    v1.close();

    const upgraded = openOrchestratorDatabase(path);
    expect(upgraded.schemaVersion).toBe(LATEST_ORCHESTRATOR_SCHEMA_VERSION);
    const columns = (
      upgraded.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(columns).toContain("file_scopes_json");
    upgraded.close();
  });

  it("refuses a database written by a newer schema version", () => {
    const path = tempDbPath();
    const db = openOrchestratorDatabase(path);
    db.db
      .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
      .run(LATEST_ORCHESTRATOR_SCHEMA_VERSION + 1, "future", "2099-01-01T00:00:00.000Z");
    db.close();

    expect(() => openOrchestratorDatabase(path)).toThrow(OrchestratorSchemaError);
  });

  it("enforces foreign keys and at most one active run per task", () => {
    const db = openOrchestratorDatabase(":memory:");
    expect(() => insertRun(db, "orphan", "dispatch-orphan", "queued")).toThrow();

    seedProject(db);
    insertRun(db, "run1", "dispatch-1", "running");

    // A second active run for the same task violates the partial unique index.
    expect(() => insertRun(db, "run2", "dispatch-2", "queued")).toThrow();

    // Once the first run settles, a retry run is allowed.
    db.db.prepare("UPDATE agent_runs SET status = 'failed' WHERE id = 'run1'").run();
    insertRun(db, "run2", "dispatch-2", "queued");

    // Run events are unique per (run_id, seq).
    const insertEvent = db.db.prepare(
      "INSERT INTO run_events (run_id, task_id, seq, type, payload_json, ts) VALUES (?, ?, ?, ?, ?, ?)",
    );
    insertEvent.run("run1", "task1", 1, "agent.started", "{}", "2026-01-01T00:00:00.000Z");
    expect(() =>
      insertEvent.run("run1", "task1", 1, "agent.started", "{}", "2026-01-01T00:00:00.000Z"),
    ).toThrow();
    db.close();
  });

  it("rolls back a failed transaction and commits a successful one", () => {
    const db = openOrchestratorDatabase(":memory:");
    expect(() =>
      db.transaction(() => {
        seedProject(db);
        throw new Error("abort");
      }),
    ).toThrow("abort");
    const count = db.db.prepare("SELECT COUNT(*) AS count FROM projects").get() as {
      count: number;
    };
    expect(Number(count.count)).toBe(0);

    db.transaction(() => seedProject(db));
    const after = db.db.prepare("SELECT COUNT(*) AS count FROM projects").get() as {
      count: number;
    };
    expect(Number(after.count)).toBe(1);
    db.close();
  });
});

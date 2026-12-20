import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { OrchestratorMigration } from "./schema.ts";
import { LATEST_ORCHESTRATOR_SCHEMA_VERSION, ORCHESTRATOR_MIGRATIONS } from "./schema.ts";

export class OrchestratorSchemaError extends Error {}

export interface OrchestratorDatabaseOptions {
  migrations?: readonly OrchestratorMigration[];
  /** Injectable clock for migration timestamps/tests. */
  now?: () => string;
}

/**
 * Owner of the Orchestrator SQLite database (`userData/zeno-orchestrator.db`).
 * Wraps `node:sqlite`'s synchronous DatabaseSync with foreign keys, busy
 * timeout, WAL on files, forward-only migrations and explicit transactions.
 */
export class OrchestratorDatabase {
  readonly db: DatabaseSync;
  readonly path: string;
  private readonly migrations: readonly OrchestratorMigration[];
  private readonly now: () => string;

  constructor(path: string, options: OrchestratorDatabaseOptions = {}) {
    this.path = path;
    this.migrations = options.migrations ?? ORCHESTRATOR_MIGRATIONS;
    this.now = options.now ?? (() => new Date().toISOString());
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    if (path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    try {
      this.migrate();
    } catch (error) {
      try {
        this.db.close();
      } catch {
        // Already closed.
      }
      throw error;
    }
  }

  get schemaVersion(): number {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations")
      .get() as { version: number };
    return Number(row.version);
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Transaction may already be rolled back by SQLite.
      }
      throw error;
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    const current = this.schemaVersion;
    const latest = this.migrations.reduce(
      (max, migration) => Math.max(max, migration.version),
      LATEST_ORCHESTRATOR_SCHEMA_VERSION,
    );
    if (current > latest) {
      throw new OrchestratorSchemaError(
        `Orchestrator database schema version ${current} is newer than supported ${latest}`,
      );
    }
    const pending = [...this.migrations]
      .filter((migration) => migration.version > current)
      .sort((a, b) => a.version - b.version);
    for (const migration of pending) {
      this.transaction(() => {
        this.db.exec(migration.sql);
        this.db
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, this.now());
      });
    }
  }
}

export function openOrchestratorDatabase(
  path: string,
  options?: OrchestratorDatabaseOptions,
): OrchestratorDatabase {
  return new OrchestratorDatabase(path, options);
}

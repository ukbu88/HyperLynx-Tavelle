import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createDb, type TavelleDb } from "@tavelle/db";

function normalizeArg(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  return String(value);
}

function makeMeta(changes = 0, lastRowId = 0) {
  return {
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  };
}

/**
 * Minimal Cloudflare D1 shim backed by Node's built-in `node:sqlite` (`DatabaseSync`)
 * for local migration and Hono route integration tests.
 */
export function createSqliteD1(sqlite: DatabaseSync): D1Database {
  const buildStatement = (query: string, bound: SQLInputValue[] = []) => {
    const stmt = sqlite.prepare(query);
    const hasColumns = () => stmt.columns().length > 0;

    const prepared = {
      bind(...values: unknown[]) {
        return buildStatement(query, values.map(normalizeArg));
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        if (!hasColumns()) {
          stmt.run(...bound);
          return null;
        }
        const row = stmt.get(...bound) as Record<string, unknown> | undefined;
        if (!row) return null;
        const plain = { ...row };
        if (colName !== undefined) {
          return (plain[colName] ?? null) as T | null;
        }
        return plain as T;
      },
      async run() {
        if (hasColumns()) {
          const rows = stmt.all(...bound) as Record<string, unknown>[];
          return {
            results: rows.map((r) => ({ ...r })),
            success: true as const,
            meta: makeMeta(rows.length, 0),
          };
        }
        const res = stmt.run(...bound);
        return {
          results: [],
          success: true as const,
          meta: makeMeta(Number(res.changes ?? 0), Number(res.lastInsertRowid ?? 0)),
        };
      },
      async all<T = Record<string, unknown>>() {
        if (!hasColumns()) {
          const res = stmt.run(...bound);
          return {
            results: [] as T[],
            success: true as const,
            meta: makeMeta(Number(res.changes ?? 0), Number(res.lastInsertRowid ?? 0)),
          };
        }
        const rows = stmt.all(...bound) as Record<string, unknown>[];
        return {
          results: rows.map((r) => ({ ...r })) as T[],
          success: true as const,
          meta: makeMeta(0, 0),
        };
      },
      async raw<T = unknown[]>(opts?: { columnNames?: boolean }): Promise<T[]> {
        if (!hasColumns()) {
          stmt.run(...bound);
          return [];
        }
        const rows = stmt.all(...bound) as Record<string, unknown>[];
        const values = rows.map((r) => Object.values(r));
        if (opts?.columnNames) {
          const cols = stmt.columns().map((c) => c.name);
          return [cols, ...values] as unknown as T[];
        }
        return values as unknown as T[];
      },
    };

    return prepared;
  };

  return {
    prepare(query: string) {
      return buildStatement(query) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const out: D1Result<T>[] = [];
        for (const s of statements) {
          out.push(await s.all<T>());
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    withSession() {
      return this as unknown as D1DatabaseSession;
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;
}

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../packages/db/migrations",
);

export type MigratedTestDb = {
  sqlite: DatabaseSync;
  d1: D1Database;
  db: TavelleDb;
  appliedMigrations: string[];
};

/**
 * Create a fresh in-memory SQLite database with foreign keys enabled and apply
 * every Drizzle migration in `packages/db/migrations/meta/_journal.json`.
 */
export function createMigratedTestDb(): MigratedTestDb {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const journalRaw = readFileSync(path.join(MIGRATIONS_DIR, "meta/_journal.json"), "utf8");
  const journal = JSON.parse(journalRaw) as { entries: Array<{ tag: string }> };

  const appliedMigrations: string[] = [];
  for (const entry of journal.entries) {
    const sqlPath = path.join(MIGRATIONS_DIR, `${entry.tag}.sql`);
    const sqlText = readFileSync(sqlPath, "utf8");
    const statements = sqlText
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of statements) {
      sqlite.exec(statement);
    }
    appliedMigrations.push(entry.tag);
  }

  const d1 = createSqliteD1(sqlite);
  return { sqlite, d1, db: createDb(d1), appliedMigrations };
}

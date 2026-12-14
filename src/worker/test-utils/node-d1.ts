/// <reference types="node" />
/**
 * Shim mínimo de `D1Database` sobre `node:sqlite` (Node >= 22.5) para testes de
 * integração em Vitest: aplica a migration real e roda Drizzle/Better Auth
 * contra um SQLite em memória, sem depender do Miniflare.
 */
import { readFileSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";

type SqlValue = null | number | bigint | string | Uint8Array;

function normalizeParam(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return value as SqlValue;
}

class NodeD1PreparedStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly query: string,
    private readonly params: SqlValue[] = []
  ) {}

  bind(...values: unknown[]) {
    return new NodeD1PreparedStatement(
      this.db,
      this.query,
      values.map(normalizeParam)
    );
  }

  private stmt(): StatementSync {
    return this.db.prepare(this.query);
  }

  async all<T = Record<string, unknown>>() {
    const results = this.stmt().all(...this.params) as T[];
    return { results, success: true, meta: {} };
  }

  async first<T = Record<string, unknown>>(column?: string) {
    const row = this.stmt().get(...this.params) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async run() {
    const info = this.stmt().run(...this.params);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
      },
    };
  }

  async raw<T = unknown[]>() {
    const stmt = this.stmt();
    stmt.setReturnArrays(true);
    return stmt.all(...this.params) as unknown as T[];
  }
}

export interface NodeD1 {
  d1: D1Database;
  sqlite: DatabaseSync;
}

export function createNodeD1(migrationPaths: string[] = []): NodeD1 {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  for (const path of migrationPaths) {
    sqlite.exec(readFileSync(path, "utf8"));
  }

  const d1 = {
    prepare: (query: string) => new NodeD1PreparedStatement(sqlite, query),
    batch: async (statements: Array<{ all: () => Promise<unknown> }>) => {
      const out: unknown[] = [];
      for (const statement of statements) out.push(await statement.all());
      return out;
    },
    exec: async (query: string) => {
      sqlite.exec(query);
      return { count: 0, duration: 0 };
    },
    dump: async () => new ArrayBuffer(0),
  } as unknown as D1Database;

  return { d1, sqlite };
}

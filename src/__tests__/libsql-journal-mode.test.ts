import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "libsql"
import { AgState } from "../proxy/backends/antigravityState"
import { createSqliteStores } from "../telemetry/sqlite"

function seedLegacyWal(path: string, sql: string): void {
  // Let the writer exit so no native handle from seeding can prevent conversion.
  const child = spawnSync(process.execPath, ["-e", `
    const Database = require(${JSON.stringify(require.resolve("libsql"))});
    const db = new Database(${JSON.stringify(path)});
    try {
      if (db.pragma("journal_mode = WAL")[0]?.journal_mode !== "wal") {
        throw new Error("Could not seed a WAL database");
      }
      db.exec(${JSON.stringify(sql)});
    } finally { db.close(); }
  `], { encoding: "utf8", timeout: 5_000 })
  if (child.error) throw child.error
  expect(child.status, child.stderr).toBe(0)
}

const unexpired = Number.MAX_SAFE_INTEGER
const stores = [
  {
    name: "telemetry",
    table: "diagnostic_logs",
    legacySql: `CREATE TABLE diagnostic_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp INTEGER NOT NULL,
      level TEXT NOT NULL, category TEXT NOT NULL, request_id TEXT, message TEXT NOT NULL
    ); INSERT INTO diagnostic_logs (timestamp, level, category, message) VALUES (1, 'info', 'session', 'before upgrade');`,
    exercise(path: string): void {
      const store = createSqliteStores(path, 7)
      try {
        store.diagnostics.session("after upgrade")
        expect(store.diagnostics.getRecent().map(log => log.message)).toEqual(["after upgrade", "before upgrade"])
      } finally {
        store.close()
      }
    },
  },
  {
    name: "Antigravity state",
    table: "ag_state",
    legacySql: `CREATE TABLE ag_state (
      kind TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, json TEXT NOT NULL,
      bytes INTEGER NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(kind,id)
    ); INSERT INTO ag_state VALUES ('fixture', 'before', 'scope', '{}', 2, ${unexpired});`,
    exercise(path: string): void {
      const store = new AgState(path)
      try {
        store.put("fixture", "after", "scope", "[]", unexpired, 2, 1024)
        expect(store.list("fixture")).toEqual(["[]", "{}"])
      } finally {
        store.close()
      }
    },
  },
]

for (const { name, table, legacySql, exercise } of stores) {
  describe(`${name} journal mode`, () => {
    let directory: string
    let path: string

    beforeEach(() => {
      directory = mkdtempSync(join(tmpdir(), "meridian-journal-"))
      path = join(directory, "legacy.sqlite")
      seedLegacyWal(path, legacySql)
    })

    afterEach(() => {
      if (process.platform === "win32") Bun.gc(true)
      rmSync(directory, { recursive: true, force: true, maxRetries: 5 })
    })

    it("converts an inactive WAL database to a rollback journal", () => {
      exercise(path)

      const observer = new Database(path)
      try {
        expect(observer.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "delete" })
      } finally {
        observer.close()
      }
    })

    it("keeps reading and writing in WAL while an older reader has it open", () => {
      const reader = new Database(path)
      try {
        reader.exec("BEGIN")
        try {
          expect(reader.prepare(`SELECT count(*) AS held FROM ${table}`).get()).toMatchObject({ held: 1 })
          exercise(path)
          expect(reader.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "wal" })
        } finally {
          reader.exec("ROLLBACK")
        }
      } finally {
        reader.close()
      }
    }, 15_000)
  })
}

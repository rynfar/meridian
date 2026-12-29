import { describe, expect, it, beforeEach, afterEach } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import Database from "libsql"
import { createSqliteStores } from "../telemetry/sqlite"
import { collapseRouteChains, summarizeRoutes } from "../telemetry/routeChain"
import type { ITelemetryStore, IDiagnosticLogStore, RequestMetric } from "../telemetry/types"

function makeMetric(overrides: Partial<RequestMetric> = {}): RequestMetric {
  return {
    requestId: `req-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    model: "sonnet",
    mode: "stream",
    isResume: false,
    isPassthrough: false,
    status: 200,
    queueWaitMs: 5,
    proxyOverheadMs: 12,
    ttfbMs: 120,
    upstreamDurationMs: 800,
    totalDurationMs: 850,
    contentBlocks: 3,
    textEvents: 10,
    error: null,
    ...overrides,
  }
}

describe("SqliteTelemetryStore", () => {
  let tmpDir: string
  let store: ITelemetryStore
  let logStore: IDiagnosticLogStore
  let close: () => void

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "meridian-test-"))
    const dbPath = join(tmpDir, "test.db")
    const stores = createSqliteStores(dbPath, 7)
    store = stores.telemetry
    logStore = stores.diagnostics
    close = stores.close
  })

  afterEach(() => {
    close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("records and retrieves metrics (newest first)", () => {
    store.record(makeMetric({ requestId: "r1", timestamp: 1000 }))
    store.record(makeMetric({ requestId: "r2", timestamp: 2000 }))

    expect(store.size).toBe(2)
    const recent = store.getRecent()
    expect(recent.length).toBe(2)
    expect(recent[0]!.requestId).toBe("r2")
    expect(recent[1]!.requestId).toBe("r1")
  })

  it("respects limit parameter", () => {
    for (let i = 0; i < 10; i++) {
      store.record(makeMetric({ timestamp: 1000 + i }))
    }
    const recent = store.getRecent({ limit: 3 })
    expect(recent.length).toBe(3)
  })

  it("describes itself as durable, with the retention and file behind it", () => {
    store.record(makeMetric({ timestamp: 5_000 }))
    store.record(makeMetric({ timestamp: 9_000 }))

    const described = store.describe()
    expect(described.kind).toBe("sqlite")
    expect(described.held).toBe(2)
    expect(described.retentionDays).toBe(7)
    expect(described.oldestTimestamp).toBe(5_000)
    expect(described.dbPath).toBe(join(tmpDir, "test.db"))
    expect(described.dbBytes).toBeGreaterThan(0)
    // A ring capacity would be a lie here: nothing is evicted by count.
    expect(described.capacity).toBeUndefined()
  })

  it("filters by model", () => {
    store.record(makeMetric({ model: "sonnet" }))
    store.record(makeMetric({ model: "opus" }))
    store.record(makeMetric({ model: "sonnet" }))

    const sonnets = store.getRecent({ model: "sonnet" })
    expect(sonnets.length).toBe(2)
    expect(sonnets.every(m => m.model === "sonnet")).toBe(true)
  })

  it("filters by since timestamp", () => {
    store.record(makeMetric({ timestamp: 1000, requestId: "old" }))
    store.record(makeMetric({ timestamp: 2000, requestId: "new" }))

    const filtered = store.getRecent({ since: 1500 })
    expect(filtered.length).toBe(1)
    expect(filtered[0]!.requestId).toBe("new")
  })

  it("clears all metrics", () => {
    store.record(makeMetric())
    store.record(makeMetric())
    store.clear()

    expect(store.size).toBe(0)
    expect(store.getRecent().length).toBe(0)
  })

  it("summarize output matches MemoryTelemetryStore for same data", () => {
    const { MemoryTelemetryStore } = require("../telemetry/store")
    const memStore = new MemoryTelemetryStore(100)

    const metrics = [
      makeMetric({ model: "sonnet", totalDurationMs: 100, timestamp: Date.now() - 1000 }),
      makeMetric({ model: "opus", totalDurationMs: 300, timestamp: Date.now() }),
      makeMetric({ model: "sonnet", totalDurationMs: 200, error: "api_error", timestamp: Date.now() }),
    ]

    for (const m of metrics) {
      store.record(m)
      memStore.record(m)
    }

    const sqlSummary = store.summarize(3600_000)
    const memSummary = memStore.summarize(3600_000)

    expect(sqlSummary.totalRequests).toBe(memSummary.totalRequests)
    expect(sqlSummary.errorCount).toBe(memSummary.errorCount)
    expect(sqlSummary.totalDuration.p50).toBe(memSummary.totalDuration.p50)
    expect(sqlSummary.byModel["sonnet"]!.count).toBe(memSummary.byModel["sonnet"]!.count)
  })

  it("handles null ttfb values", () => {
    store.record(makeMetric({ ttfbMs: null }))
    store.record(makeMetric({ ttfbMs: 100 }))

    const recent = store.getRecent()
    expect(recent[0]!.ttfbMs).toBe(100)
    expect(recent[1]!.ttfbMs).toBeNull()
  })

  it("preserves all RequestMetric fields through round-trip", () => {
    const metric = makeMetric({
      requestId: "rt-1",
      adapter: "opencode",
      model: "sonnet",
      requestModel: "claude-sonnet-4-6-20250312",
      resolvedModel: "claude-sonnet-4-6-20250312",
      mode: "stream",
      isResume: true,
      isPassthrough: true,
      lineageType: "continuation",
      hasDeferredTools: true,
      deferredToolCount: 44,
      toolCount: 50,
      discoveredTools: ["task_update", "lsp_diagnostics"],
      sessionDiscoveredCount: 3,
      messageCount: 5,
      sdkSessionId: "sess-abc",
      status: 200,
      queueWaitMs: 5,
      sessionQueueWaitMs: 2,
      sdkQueueWaitMs: 3,
      proxyOverheadMs: 12,
      ttfbMs: 120,
      upstreamDurationMs: 800,
      totalDurationMs: 850,
      contentBlocks: 3,
      textEvents: 10,
      error: null,
      inputTokens: 1200,
      outputTokens: 340,
      cacheReadInputTokens: 900,
      cacheCreationInputTokens: 120,
      cacheHitRate: 0.88,
    })

    store.record(metric)
    const [retrieved] = store.getRecent()

    expect(retrieved!.requestId).toBe("rt-1")
    expect(retrieved!.adapter).toBe("opencode")
    expect(retrieved!.requestModel).toBe("claude-sonnet-4-6-20250312")
    expect(retrieved!.resolvedModel).toBe("claude-sonnet-4-6-20250312")
    expect(retrieved!.isResume).toBe(true)
    expect(retrieved!.isPassthrough).toBe(true)
    expect(retrieved!.lineageType).toBe("continuation")
    expect(retrieved!.hasDeferredTools).toBe(true)
    expect(retrieved!.deferredToolCount).toBe(44)
    expect(retrieved!.toolCount).toBe(50)
    expect(retrieved!.discoveredTools).toEqual(["task_update", "lsp_diagnostics"])
    expect(retrieved!.sessionDiscoveredCount).toBe(3)
    expect(retrieved!.messageCount).toBe(5)
    expect(retrieved!.sdkSessionId).toBe("sess-abc")
    expect(retrieved!.sessionQueueWaitMs).toBe(2)
    expect(retrieved!.sdkQueueWaitMs).toBe(3)
    expect(retrieved!.inputTokens).toBe(1200)
    expect(retrieved!.outputTokens).toBe(340)
    expect(retrieved!.cacheReadInputTokens).toBe(900)
    expect(retrieved!.cacheCreationInputTokens).toBe(120)
    expect(retrieved!.cacheHitRate).toBe(0.88)
  })

  it("returns the latest successful metric for an SDK session", () => {
    store.record(makeMetric({ requestId: "older-ok", sdkSessionId: "sdk-1", inputTokens: 100 }))
    store.record(makeMetric({ requestId: "latest-error", sdkSessionId: "sdk-1", error: "api_error", inputTokens: 200 }))
    store.record(makeMetric({ requestId: "other-session", sdkSessionId: "sdk-2", inputTokens: 300 }))

    const metric = store.getLastForSession("sdk-1")

    expect(metric?.requestId).toBe("older-ok")
    expect(metric?.inputTokens).toBe(100)
  })

  it("handles interleaved timestamps correctly", () => {
    store.record(makeMetric({ requestId: "r1", timestamp: 3000 }))
    store.record(makeMetric({ requestId: "r2", timestamp: 1000 }))
    store.record(makeMetric({ requestId: "r3", timestamp: 2000 }))

    const recent = store.getRecent()
    expect(recent[0]!.requestId).toBe("r1")
    expect(recent[1]!.requestId).toBe("r3")
    expect(recent[2]!.requestId).toBe("r2")
  })

  it("preserves legacy Haiku pin pricing after restart without relabeling original aliases", () => {
    const dbPath = join(tmpDir, "haiku-pin.db")
    const first = createSqliteStores(dbPath, 7)
    first.telemetry.record(makeMetric({ model: "haiku", requestModel: "haiku", resolvedModel: "claude-haiku-4-5", inputTokens: 10_000, outputTokens: 1_000 }))
    first.close()
    const reopened = createSqliteStores(dbPath, 7)
    try {
      const row = reopened.telemetry.getRecent()[0]!
      expect(row.model).toBe("haiku")
      expect(row.requestModel).toBe("haiku")
      expect(row.resolvedModel).toBe("claude-haiku-4-5")
      expect(reopened.telemetry.summarize().costEstimate.totalUsd).toBeCloseTo(0.015, 6)
    } finally { reopened.close() }
  })

  it("persists data across close/reopen", () => {
    const dbPath = join(tmpDir, "persist-test.db")
    const stores1 = createSqliteStores(dbPath, 7)
    stores1.telemetry.record(makeMetric({ requestId: "survive" }))
    stores1.close()

    const stores2 = createSqliteStores(dbPath, 7)
    const recent = stores2.telemetry.getRecent()
    expect(recent.length).toBe(1)
    expect(recent[0]!.requestId).toBe("survive")
    stores2.close()
  })
})

describe("SqliteDiagnosticLogStore", () => {
  let tmpDir: string
  let logStore: IDiagnosticLogStore
  let close: () => void

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "meridian-test-"))
    const dbPath = join(tmpDir, "test.db")
    const stores = createSqliteStores(dbPath, 7)
    logStore = stores.diagnostics
    close = stores.close
  })

  afterEach(() => {
    close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("records and retrieves logs (newest first)", () => {
    logStore.session("msg1")
    logStore.error("msg2")

    const logs = logStore.getRecent()
    expect(logs.length).toBe(2)
    expect(logs[0]!.message).toBe("msg2")
    expect(logs[0]!.category).toBe("error")
    expect(logs[1]!.message).toBe("msg1")
    expect(logs[1]!.category).toBe("session")
  })

  it("filters by category", () => {
    logStore.session("s1")
    logStore.error("e1")
    logStore.lineage("l1")

    const errors = logStore.getRecent({ category: "error" })
    expect(errors.length).toBe(1)
    expect(errors[0]!.message).toBe("e1")
  })

  it("filters by since timestamp", () => {
    logStore.log({ level: "info", category: "session", message: "old" })
    logStore.log({ level: "info", category: "session", message: "new" })

    const all = logStore.getRecent()
    const since = all[all.length - 1]!.timestamp + 1
    const filtered = logStore.getRecent({ since })
    expect(filtered.length).toBeLessThan(all.length)
  })

  it("attaches requestId", () => {
    logStore.session("test", "req-42")
    const [log] = logStore.getRecent()
    expect(log!.requestId).toBe("req-42")
  })

  it("clears all logs", () => {
    logStore.session("x")
    logStore.error("y")
    logStore.clear()
    expect(logStore.getRecent().length).toBe(0)
  })
})

describe("SqliteTelemetryStore error handling", () => {
  it("record() does not throw on disk error", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-test-"))
    const dbPath = join(tmpDir, "err-test.db")
    const stores = createSqliteStores(dbPath, 7)

    stores.close()

    expect(() => {
      stores.telemetry.record(makeMetric())
    }).not.toThrow()

    rmSync(tmpDir, { recursive: true, force: true })
  })
})

describe("SqliteTelemetryStore beside another writer", () => {
  it("does not block record() on a held lock, fails flush fast, and persists once released", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-test-"))
    const dbPath = join(tmpDir, "held.db")
    const stores = createSqliteStores(dbPath, 7, { flushIntervalMs: 60_000, busyTimeoutMs: 50 })
    const writer = new Database(dbPath)
    try {
      writer.exec("BEGIN IMMEDIATE")
      const recordStart = performance.now()
      stores.telemetry.record(makeMetric({ requestId: "held" }))
      const recordElapsed = performance.now() - recordStart
      expect(recordElapsed).toBeLessThan(50)

      const flushStart = performance.now()
      const flushResult = stores.flush()
      const flushElapsed = performance.now() - flushStart
      expect(flushResult.busy).toBe(true)
      expect(flushElapsed).toBeLessThan(300)
      expect(stores.stats().pendingMetrics).toBe(1)
      expect(stores.telemetry.size).toBe(0)

      writer.exec("ROLLBACK")
      stores.telemetry.record(makeMetric({ requestId: "released" }))
      const recent = stores.telemetry.getRecent().map(m => m.requestId)
      expect(recent).toHaveLength(2)
      expect(new Set(recent)).toEqual(new Set(["held", "released"]))
      expect(stores.stats().pendingMetrics).toBe(0)
    } finally {
      writer.close()
      stores.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("records a request while another process briefly holds the write lock", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-test-"))
    const dbPath = join(tmpDir, "shared.db")
    const stores = createSqliteStores(dbPath, 7)
    // A second process takes the database's write lock, says so, holds it
    // for 150ms and commits - what an import or an operator's sqlite3 does.
    const holder = Bun.spawn([process.execPath, "-e", `
      const Database = require(${JSON.stringify(Bun.resolveSync("libsql", import.meta.dir))})
      const db = new Database(process.env.HOLD_DB)
      db.exec("BEGIN IMMEDIATE")
      db.prepare("INSERT INTO diagnostic_logs (timestamp, level, category, message) VALUES (1, 'info', 'test', 'held')").run()
      console.log("locked")
      Bun.sleepSync(150)
      db.exec("COMMIT")
    `], { env: { ...process.env, HOLD_DB: dbPath }, stdout: "pipe", stderr: "pipe" })
    // Drain both pipes and join the holder before releasing its database.
    const stderr = new Response(holder.stderr).text()
    const reader = holder.stdout.getReader()
    try {
      const { value } = await reader.read()
      expect(new TextDecoder().decode(value)).toContain("locked")
      stores.telemetry.record(makeMetric({ requestId: "while-locked" }))

      expect(await holder.exited).toBe(0)
      expect(stores.telemetry.getRecent().map(m => m.requestId)).toEqual(["while-locked"])
    } finally {
      holder.kill()
      await holder.exited
      try {
        await Promise.all([
          (async () => { while (!(await reader.read()).done) { /* drain to EOF */ } })(),
          stderr,
        ])
      } finally {
        reader.releaseLock()
        stores.close()
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  })
})

describe("SqliteTelemetryStore retention", () => {
  it("cleanup removes rows older than retention period", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-test-"))
    const dbPath = join(tmpDir, "retention-test.db")
    const stores = createSqliteStores(dbPath, 1)

    const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000
    const now = Date.now()

    stores.telemetry.record(makeMetric({ requestId: "old", timestamp: twoDaysAgo }))
    stores.telemetry.record(makeMetric({ requestId: "new", timestamp: now }))

    ;(stores.telemetry as any).cleanup()

    const recent = stores.telemetry.getRecent({ limit: 100 })
    expect(recent.length).toBe(1)
    expect(recent[0]!.requestId).toBe("new")

    stores.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })
})

describe("SqliteTelemetryStore — memory-store parity for newer fields", () => {
  // Regression guard for the silent-drop class: the sqlite schema is a fixed
  // column list, so any field added to RequestMetric without a matching
  // column + migration is silently discarded on persist — while the memory
  // store (and every unit test using it) keeps working. profileId and
  // envelopeViolations both shipped with exactly this gap.
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "meridian-parity-"))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("round-trips profileId and envelopeViolations through persist + read", () => {
    const { telemetry: telemetryStore } = createSqliteStores(join(tmpDir, "t.db"), 7)
    telemetryStore.record(makeMetric({
      requestId: "req-parity-1",
      profileId: "work",
      envelopeViolations: ["dangling_block", "undelivered_tool_use"],
    }))
    telemetryStore.record(makeMetric({ requestId: "req-parity-2" }))

    const rows = telemetryStore.getRecent({ limit: 10 })
    const withFields = rows.find(r => r.requestId === "req-parity-1")!
    const without = rows.find(r => r.requestId === "req-parity-2")!
    expect(withFields.profileId).toBe("work")
    expect(withFields.envelopeViolations).toEqual(["dangling_block", "undelivered_tool_use"])
    expect(without.profileId).toBeUndefined()
    expect(without.envelopeViolations).toBeUndefined()
  })

  it("summarize over 30 days includes traffic older than 24 hours", () => {
    const { telemetry: telemetryStore, close } = createSqliteStores(join(tmpDir, "month.db"), 30)
    const now = Date.now()
    telemetryStore.record(makeMetric({ timestamp: now - 2 * 24 * 60 * 60 * 1000, profileId: "acct", inputTokens: 1_000 }))
    telemetryStore.record(makeMetric({ timestamp: now - 1000, profileId: "acct", inputTokens: 1_000 }))

    expect(telemetryStore.summarize(24 * 60 * 60 * 1000).costEstimate.byProfile["acct"]!.requests).toBe(1)
    expect(telemetryStore.summarize(30 * 24 * 60 * 60 * 1000).costEstimate.byProfile["acct"]!.requests).toBe(2)
    close()
  })

  it("summarize surfaces byProfile and envelopeViolationCount from persisted data", () => {
    const { telemetry: telemetryStore } = createSqliteStores(join(tmpDir, "t2.db"), 7)
    telemetryStore.record(makeMetric({ requestModel: "claude-opus-4-8", profileId: "personal", inputTokens: 1_000_000 }))
    telemetryStore.record(makeMetric({ profileId: "personal", envelopeViolations: ["dangling_block"] }))

    const summary = telemetryStore.summarize(60 * 60 * 1000)
    expect(summary.costEstimate.byProfile["personal"]!.requests).toBe(2)
    expect(summary.costEstimate.byProfile["personal"]!.estimatedUsd).toBeCloseTo(5, 4)
    expect(summary.envelopeViolationCount).toBe(1)
  })

  it("migrates a genuinely legacy DB that predates the added columns", () => {
    const dbPath = join(tmpDir, "t3.db")

    // Build the OLD table by hand. Opening through createSqliteStores would
    // create today's schema, so every ALTER TABLE could be deleted and the
    // test would still pass — it has to start from a table that really is
    // missing the columns.
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE metrics (
        id                   INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id           TEXT    NOT NULL,
        timestamp            INTEGER NOT NULL,
        adapter              TEXT,
        model                TEXT    NOT NULL,
        request_model        TEXT,
        mode                 TEXT    NOT NULL,
        is_resume            INTEGER NOT NULL,
        is_passthrough       INTEGER NOT NULL,
        lineage_type         TEXT,
        has_deferred_tools   INTEGER,
        deferred_tool_count  INTEGER,
        tool_count           INTEGER,
        discovered_tools     TEXT,
        session_discovered_count INTEGER,
        message_count        INTEGER,
        sdk_session_id       TEXT,
        status               INTEGER NOT NULL,
        queue_wait_ms        REAL    NOT NULL,
        proxy_overhead_ms    REAL    NOT NULL,
        ttfb_ms              REAL,
        upstream_duration_ms REAL    NOT NULL,
        total_duration_ms    REAL    NOT NULL,
        content_blocks       INTEGER NOT NULL,
        text_events          INTEGER NOT NULL,
        error                TEXT,
        input_tokens         INTEGER,
        output_tokens        INTEGER,
        cache_read_input_tokens INTEGER,
        cache_creation_input_tokens INTEGER,
        cache_hit_rate       REAL
      );
    `)
    const legacyColumns = (legacy.prepare("PRAGMA table_info(metrics)").all() as Array<{ name: string }>)
      .map(c => c.name)
    expect(legacyColumns).not.toContain("session_queue_wait_ms")
    expect(legacyColumns).not.toContain("sdk_queue_wait_ms")
    expect(legacyColumns).not.toContain("profile_id")
    expect(legacyColumns).not.toContain("route_kind")
    expect(legacyColumns).not.toContain("route_refused_bucket")
    expect(legacyColumns).not.toContain("resolved_model")

    legacy.exec(`
      INSERT INTO metrics (
        request_id, timestamp, model, mode, is_resume, is_passthrough, status,
        queue_wait_ms, proxy_overhead_ms, ttfb_ms, upstream_duration_ms,
        total_duration_ms, content_blocks, text_events
      ) VALUES ('req-old', ${Date.now()}, 'sonnet', 'stream', 0, 0, 200, 5, 12, 120, 800, 850, 3, 10);
    `)
    legacy.close()

    // Opening through the real entrypoint must run the ALTERs in place.
    const migrated = createSqliteStores(dbPath, 7)
    migrated.telemetry.record(makeMetric({
      requestId: "req-new",
      profileId: "work",
      resolvedModel: "claude-haiku-4-5",
      sessionQueueWaitMs: 42,
      sdkQueueWaitMs: 7,
      routeKind: "active+priority-hop",
      routeGroupId: "g1",
      routeAttempt: 2,
      routeRefusedBucket: "five_hour",
    }))

    const rows = migrated.telemetry.getRecent({ limit: 10 })
    const fresh = rows.find(r => r.requestId === "req-new")!
    expect(fresh.profileId).toBe("work")
    expect(fresh.resolvedModel).toBe("claude-haiku-4-5")
    expect(fresh.sessionQueueWaitMs).toBe(42)
    expect(fresh.sdkQueueWaitMs).toBe(7)
    expect(fresh.routeKind).toBe("active+priority-hop")
    expect(fresh.routeGroupId).toBe("g1")
    expect(fresh.routeAttempt).toBe(2)
    expect(fresh.routeRefusedBucket).toBe("five_hour")

    // The pre-existing row survives and reads back on the NOT NULL DEFAULT 0
    // columns rather than throwing or coming back null.
    const old = rows.find(r => r.requestId === "req-old")!
    expect(old).toBeDefined()
    expect(old.profileId).toBeUndefined()
    expect(old.resolvedModel).toBeUndefined()
    expect(old.sessionQueueWaitMs ?? 0).toBe(0)
    expect(old.sdkQueueWaitMs ?? 0).toBe(0)

    // Idempotent: a second open re-runs the ALTERs and must not throw.
    expect(() => createSqliteStores(dbPath, 7)).not.toThrow()
  })

  it("rebuilds a failover's account chain from a database reopened after a restart", () => {
    // The point of persisting the route columns at all: the ring buffer holds
    // under an hour, so "which account refused last night" is only answerable
    // if the hops survive the process. Reopening the file is the restart.
    const dbPath = join(tmpDir, "reopen.db")
    const first = createSqliteStores(dbPath, 7)
    first.telemetry.record(makeMetric({
      requestId: "req-1", profileId: "corp4", timestamp: 1000,
      routeKind: "priority-hop", routeGroupId: "g1", routeAttempt: 1,
      status: 429, error: "rate_limit_error", routeRefusedBucket: "seven_day",
    }))
    first.telemetry.record(makeMetric({
      requestId: "req-1", profileId: "corp2", timestamp: 2000,
      routeKind: "priority-hop", routeGroupId: "g1", routeAttempt: 2,
    }))
    first.close()

    const reopened = createSqliteStores(dbPath, 7)
    const collapsed = collapseRouteChains(reopened.telemetry.getRecent({ limit: 10 }))
    reopened.close()

    expect(collapsed).toHaveLength(1)
    expect(collapsed[0]!.routeKind).toBe("priority")
    expect(collapsed[0]!.profileId).toBe("corp2")
    expect(collapsed[0]!.routeChain).toEqual([
      { profileId: "corp4", ok: false, status: 429, error: "rate_limit_error", refusedBucket: "seven_day" },
      { profileId: "corp2", ok: true, status: 200, error: null },
    ])
  })

  it("tallies accounts across a reopened database", () => {
    const dbPath = join(tmpDir, "tally.db")
    const first = createSqliteStores(dbPath, 7)
    first.telemetry.record(makeMetric({
      profileId: "corp4", timestamp: 1000, routeKind: "priority",
      status: 429, error: "rate_limit_error", routeRefusedBucket: "five_hour",
    }))
    first.telemetry.record(makeMetric({ profileId: "corp2", timestamp: 2000, routeKind: "priority" }))
    first.close()

    const reopened = createSqliteStores(dbPath, 7)
    const tally = summarizeRoutes(collapseRouteChains(reopened.telemetry.getRecent({ limit: 10 })))
    reopened.close()

    expect(tally.requests).toBe(2)
    expect(tally.unserved).toBe(1)
    expect(tally.byProfile.corp4).toEqual({ served: 0, refused: 1, refusedBuckets: { five_hour: 1 } })
    expect(tally.byProfile.corp2!.served).toBe(1)
  })

  it("summarizeCost matches computeCostEstimate across tiers, overrides, unpriced models, keepalives, and null profiles", async () => {
    const { computeCostEstimate } = await import("../telemetry/pricing")
    const { setPricingOverride, resetPricingOverridesCache } = await import("../telemetry/pricingStore")
    const savedPricingPath = process.env.MERIDIAN_PRICING_CONFIG
    process.env.MERIDIAN_PRICING_CONFIG = join(tmpDir, "model-pricing.json")
    resetPricingOverridesCache()
    const dbPath = join(tmpDir, "cost-parity.db")
    const { telemetry, close } = createSqliteStores(dbPath, 30)
    try {
      const now = Date.now()
      setPricingOverride("claude-opus-4-8", { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5 })
      const metrics: RequestMetric[] = [
        // Haiku 5.5 at exact 100K boundary (short tier) and 100,001 (long tier)
        makeMetric({ timestamp: now - 10_000, profileId: "acct-a", model: "haiku", requestModel: "claude-haiku-5-5", inputTokens: 80_000, cacheReadInputTokens: 15_000, cacheCreationInputTokens: 5_000, outputTokens: 1_000 }),
        makeMetric({ timestamp: now - 9_000, profileId: "acct-a", model: "haiku", requestModel: "claude-haiku-5-5", inputTokens: 80_001, cacheReadInputTokens: 15_000, cacheCreationInputTokens: 5_000, outputTokens: 1_000 }),
        // OpenAI contextTiers at exact 272K boundary (base) and 272,001 (long)
        makeMetric({ timestamp: now - 8_000, profileId: undefined, model: "gpt-5.4", requestModel: "gpt-5.4", inputTokens: 200_000, cacheReadInputTokens: 72_000, cacheCreationInputTokens: 0, outputTokens: 5_000 }),
        makeMetric({ timestamp: now - 7_000, profileId: undefined, model: "gpt-5.4", requestModel: "gpt-5.4", inputTokens: 200_001, cacheReadInputTokens: 72_000, cacheCreationInputTokens: 0, outputTokens: 5_000 }),
        // Custom override
        makeMetric({ timestamp: now - 6_000, profileId: "acct-b", model: "opus", requestModel: "claude-opus-4-8", inputTokens: 50_000, outputTokens: 2_000, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }),
        // Resolved pin pricing
        makeMetric({ timestamp: now - 5_000, profileId: "acct-b", model: "haiku", requestModel: "haiku", resolvedModel: "claude-haiku-4-5", inputTokens: 10_000, outputTokens: 1_000, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }),
        // Unpriced model
        makeMetric({ timestamp: now - 4_000, profileId: "acct-a", model: "mystery-model", requestModel: "mystery-model", inputTokens: 5_000, outputTokens: 500, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }),
        // Null token fields
        makeMetric({ timestamp: now - 3_000, profileId: "acct-a", model: "sonnet", requestModel: "claude-sonnet-4-6" }),
        // Keepalive beat (must be excluded)
        makeMetric({ timestamp: now - 2_000, profileId: "acct-a", requestSource: "cache-keepalive", model: "opus", inputTokens: 500_000, outputTokens: 10_000 }),
      ]
      for (const m of metrics) telemetry.record(m)

      const overrides = {
        "claude-opus-4-8": { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5 },
      }
      const expected = computeCostEstimate(metrics.filter(m => m.requestSource !== "cache-keepalive"), overrides)
      const actual = telemetry.summarizeCost!(30 * 24 * 60 * 60 * 1000)
      expect(actual.truncated).toBe(false)
      expect(actual.costEstimate).toEqual(expected)
      expect(actual.costEstimate.byProfile["default"]?.requests).toBe(2)
      expect(actual.costEstimate.unpricedRequestCount).toBe(1)
    } finally {
      if (savedPricingPath === undefined) delete process.env.MERIDIAN_PRICING_CONFIG
      else process.env.MERIDIAN_PRICING_CONFIG = savedPricingPath
      resetPricingOverridesCache()
      close()
    }
  })

  it("summarizeCost propagates SQLite errors instead of returning $0", () => {
    const dbPath = join(tmpDir, "cost-err.db")
    const { telemetry, close } = createSqliteStores(dbPath, 30)
    close()
    expect(() => telemetry.summarizeCost!(30 * 24 * 60 * 60 * 1000)).toThrow()
  })

  it("counts all 260,000 rows in summarizeCost with no row cap while summarize stays capped at 100,000 and marks truncated", () => {
    const dbPath = join(tmpDir, "busy-month.db")
    const stores = createSqliteStores(dbPath, 30)
    stores.close()

    const totalRows = 260_000
    const now = Date.now()
    const startTs = now - 29 * 24 * 60 * 60 * 1000
    const db = new Database(dbPath)
    const insert = db.prepare(`
      INSERT INTO metrics (
        request_id, timestamp, model, request_model, mode, is_resume, is_passthrough,
        status, queue_wait_ms, proxy_overhead_ms, upstream_duration_ms, total_duration_ms,
        content_blocks, text_events, input_tokens, output_tokens, profile_id
      ) VALUES (?, ?, 'opus', 'claude-opus-4-8', 'stream', 0, 0, 200, 1, 1, 10, 12, 1, 1, 1000, 100, ?)
    `)
    db.exec("BEGIN")
    for (let i = 0; i < totalRows; i++) {
      // Put "oldest-only" exclusively in the earliest 5,000 rows (beyond 250,000 from newest).
      const profileId = i < 5_000 ? "oldest-only" : "busy"
      insert.run(`r-${i}`, startTs + i * 1000, profileId)
    }
    db.exec("COMMIT")
    db.close()

    const reopened = createSqliteStores(dbPath, 30)
    try {
      const monthMs = 30 * 24 * 60 * 60 * 1000
      const memBefore = process.memoryUsage()
      const t0 = performance.now()
      const cost = reopened.telemetry.summarizeCost!(monthMs)
      const costMs = performance.now() - t0
      const memAfter = process.memoryUsage()

      expect(cost.truncated).toBe(false)
      expect(cost.costEstimate.byProfile["oldest-only"]).toEqual({
        requests: 5_000,
        // Each row: 1000 in ($0.005) + 100 out ($0.0025) = $0.0075 * 5000 = $37.50
        estimatedUsd: 37.5,
      })
      expect(cost.costEstimate.byProfile["busy"]).toEqual({
        requests: 255_000,
        estimatedUsd: 1912.5,
      })
      expect(cost.costEstimate.totalUsd).toBe(1950)

      const s0 = performance.now()
      const fullSummary = reopened.telemetry.summarize(monthMs)
      const fullMs = performance.now() - s0
      expect(fullSummary.truncated).toBe(true)
      expect(fullSummary.totalRequests).toBe(100_000)

      console.log(
        `[bench:260k] summarizeCost=${costMs.toFixed(1)}ms rssDelta=${((memAfter.rss - memBefore.rss) / 1024 / 1024).toFixed(2)}MiB heapDelta=${((memAfter.heapUsed - memBefore.heapUsed) / 1024 / 1024).toFixed(2)}MiB fullSummarize=${fullMs.toFixed(1)}ms`,
      )
    } finally {
      reopened.close()
    }
  }, 30_000)
})

describe("SqliteTelemetryStore buffered batching and chunked cleanup", () => {
  it("batches metrics and diagnostic logs in memory and flushes on interval", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-batch-"))
    const dbPath = join(tmpDir, "batch.db")
    const stores = createSqliteStores(dbPath, 7, { flushIntervalMs: 60, flushBatchSize: 100 })
    const reader = new Database(dbPath)
    try {
      stores.telemetry.record(makeMetric({ requestId: "b1" }))
      stores.telemetry.record(makeMetric({ requestId: "b2" }))
      stores.telemetry.record(makeMetric({ requestId: "b3" }))
      stores.diagnostics.session("log-1")
      stores.diagnostics.error("log-2")

      expect((reader.prepare("SELECT COUNT(*) as cnt FROM metrics").get() as { cnt: number }).cnt).toBe(0)
      expect((reader.prepare("SELECT COUNT(*) as cnt FROM diagnostic_logs").get() as { cnt: number }).cnt).toBe(0)

      await Bun.sleep(160)

      expect((reader.prepare("SELECT COUNT(*) as cnt FROM metrics").get() as { cnt: number }).cnt).toBe(3)
      expect((reader.prepare("SELECT COUNT(*) as cnt FROM diagnostic_logs").get() as { cnt: number }).cnt).toBe(2)
      expect(stores.stats().pendingMetrics).toBe(0)
      expect(stores.stats().pendingLogs).toBe(0)
    } finally {
      reader.close()
      stores.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("flushes promptly when pending queue hits flushBatchSize", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-threshold-"))
    const dbPath = join(tmpDir, "threshold.db")
    const stores = createSqliteStores(dbPath, 7, { flushIntervalMs: 60_000, flushBatchSize: 5 })
    const reader = new Database(dbPath)
    try {
      for (let i = 0; i < 5; i++) {
        stores.telemetry.record(makeMetric({ requestId: `t-${i}` }))
      }
      await Bun.sleep(60)
      expect((reader.prepare("SELECT COUNT(*) as cnt FROM metrics").get() as { cnt: number }).cnt).toBe(5)
    } finally {
      reader.close()
      stores.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("flushes buffered metrics and logs on graceful close()", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-shutdown-"))
    const dbPath = join(tmpDir, "shutdown.db")
    const stores = createSqliteStores(dbPath, 7, { flushIntervalMs: 60_000, flushBatchSize: 1000 })
    stores.telemetry.record(makeMetric({ requestId: "s1" }))
    stores.telemetry.record(makeMetric({ requestId: "s2" }))
    stores.diagnostics.session("d1")
    stores.diagnostics.error("d2")
    stores.close()

    const reader = new Database(dbPath)
    try {
      expect((reader.prepare("SELECT COUNT(*) as cnt FROM metrics").get() as { cnt: number }).cnt).toBe(2)
      expect((reader.prepare("SELECT COUNT(*) as cnt FROM diagnostic_logs").get() as { cnt: number }).cnt).toBe(2)
    } finally {
      reader.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("caps pending queues by dropping oldest rows and tracking drop counters", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-cap-"))
    const dbPath = join(tmpDir, "cap.db")
    const stores = createSqliteStores(dbPath, 7, {
      flushIntervalMs: 60_000,
      flushBatchSize: 1000,
      maxPendingMetrics: 3,
      maxPendingLogs: 2,
    })
    try {
      for (let i = 1; i <= 5; i++) {
        stores.telemetry.record(makeMetric({ requestId: `m${i}`, timestamp: 1000 + i }))
      }
      for (let i = 1; i <= 4; i++) {
        stores.diagnostics.session(`l${i}`)
      }

      const beforeFlush = stores.stats()
      expect(beforeFlush.pendingMetrics).toBe(3)
      expect(beforeFlush.droppedMetrics).toBe(2)
      expect(beforeFlush.pendingLogs).toBe(2)
      expect(beforeFlush.droppedLogs).toBe(2)

      expect(stores.telemetry.getRecent({ limit: 10 }).map(m => m.requestId)).toEqual(["m5", "m4", "m3"])
      expect(stores.diagnostics.getRecent({ limit: 10 }).map(l => l.message)).toEqual(["l4", "l3"])
    } finally {
      stores.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("getLastForSession serves buffered metrics without blocking on a locked DB", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-hotread-"))
    const dbPath = join(tmpDir, "hotread.db")
    const stores = createSqliteStores(dbPath, 7, { flushIntervalMs: 60_000, busyTimeoutMs: 50 })
    const locker = new Database(dbPath)
    try {
      locker.exec("BEGIN EXCLUSIVE")
      stores.telemetry.record(makeMetric({
        requestId: "buffered-session-hit",
        sdkSessionId: "sess-hot-1",
        inputTokens: 777,
      }))
      const start = performance.now()
      const hit = stores.telemetry.getLastForSession("sess-hot-1")
      const elapsed = performance.now() - start
      expect(elapsed).toBeLessThan(20)
      expect(hit?.requestId).toBe("buffered-session-hit")
      expect(hit?.inputTokens).toBe(777)
      locker.exec("ROLLBACK")
    } finally {
      locker.close()
      stores.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("deletes expired rows in LIMIT-bounded chunks and drains remaining chunks asynchronously", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "meridian-chunk-cleanup-"))
    const dbPath = join(tmpDir, "chunk.db")
    const stores = createSqliteStores(dbPath, 1, {
      flushIntervalMs: 60_000,
      cleanupBatchLimit: 3,
      cleanupChunkPauseMs: 25,
    })
    try {
      const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000
      const now = Date.now()
      for (let i = 0; i < 7; i++) {
        stores.telemetry.record(makeMetric({ requestId: `old-${i}`, timestamp: twoDaysAgo + i }))
      }
      stores.telemetry.record(makeMetric({ requestId: "fresh", timestamp: now }))
      stores.flush()

      const seed = new Database(dbPath)
      try {
        seed.exec("BEGIN IMMEDIATE")
        const stmt = seed.prepare(
          "INSERT INTO diagnostic_logs (timestamp, level, category, request_id, message) VALUES (?, 'info', 'session', NULL, ?)"
        )
        for (let i = 0; i < 7; i++) stmt.run(twoDaysAgo + i, `old-log-${i}`)
        stmt.run(now, "fresh-log")
        seed.exec("COMMIT")
      } finally {
        seed.close()
      }

      const firstChunk = (stores.telemetry as any).cleanup()
      expect(firstChunk).toEqual({ deletedMetrics: 3, deletedLogs: 3, hasMore: true })
      expect(stores.telemetry.size).toBe(5)

      await Bun.sleep(200)

      expect(stores.telemetry.getRecent({ limit: 100 }).map(m => m.requestId)).toEqual(["fresh"])
      expect(stores.diagnostics.getRecent({ limit: 100 }).map(l => l.message)).toEqual(["fresh-log"])
    } finally {
      stores.close()
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

import Database from "libsql"
import { statSync } from "node:fs"
import type { RequestMetric, TelemetryCostSummary, TelemetrySummary, ITelemetryStore, IDiagnosticLogStore, DiagnosticLog, TelemetryRetention } from "./types"
import { CACHE_KEEPALIVE_REQUEST_SOURCE, computeSummary } from "./percentiles"
import { computeCostEstimateFromGroups, costPromptTierThresholds, type CostAggregationGroup } from "./pricing"
import { getPricingOverrides } from "./pricingStore"
import { retentionTruncates } from "./timeseries"

const METRICS_SCHEMA = `
CREATE TABLE IF NOT EXISTS metrics (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id           TEXT    NOT NULL,
  timestamp            INTEGER NOT NULL,
  adapter              TEXT,
  request_source       TEXT,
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
  session_queue_wait_ms REAL   NOT NULL DEFAULT 0,
  sdk_queue_wait_ms     REAL   NOT NULL DEFAULT 0,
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
  cache_hit_rate       REAL,
  profile_id           TEXT,
  envelope_violations  TEXT,
  route_kind           TEXT,
  route_group_id       TEXT,
  route_attempt        INTEGER,
  route_refused_bucket TEXT,
  resolved_model       TEXT,
  reasoning_output_tokens INTEGER,
  fallback_from_model  TEXT
);
CREATE INDEX IF NOT EXISTS idx_metrics_ts    ON metrics(timestamp);
CREATE INDEX IF NOT EXISTS idx_metrics_model ON metrics(model);
CREATE INDEX IF NOT EXISTS idx_metrics_session_success ON metrics(sdk_session_id, timestamp DESC, id DESC);
`

/**
 * Additive column migrations for existing databases. SQLite doesn't fail
 * the CREATE TABLE IF NOT EXISTS when new columns are added to the schema,
 * so any DB created before a given column existed needs ALTER TABLE.
 * Each entry runs at startup; errors (column already exists) are ignored.
 */
const METRICS_MIGRATIONS = [
  "ALTER TABLE metrics ADD COLUMN request_source TEXT",
  "ALTER TABLE metrics ADD COLUMN profile_id TEXT",
  "ALTER TABLE metrics ADD COLUMN envelope_violations TEXT",
  "ALTER TABLE metrics ADD COLUMN session_queue_wait_ms REAL NOT NULL DEFAULT 0",
  "ALTER TABLE metrics ADD COLUMN sdk_queue_wait_ms REAL NOT NULL DEFAULT 0",
  "ALTER TABLE metrics ADD COLUMN route_kind TEXT",
  "ALTER TABLE metrics ADD COLUMN route_group_id TEXT",
  "ALTER TABLE metrics ADD COLUMN route_attempt INTEGER",
  "ALTER TABLE metrics ADD COLUMN route_refused_bucket TEXT",
  "ALTER TABLE metrics ADD COLUMN resolved_model TEXT",
  "ALTER TABLE metrics ADD COLUMN reasoning_output_tokens INTEGER",
  "ALTER TABLE metrics ADD COLUMN fallback_from_model TEXT",
]

const LOGS_SCHEMA = `
CREATE TABLE IF NOT EXISTS diagnostic_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp  INTEGER NOT NULL,
  level      TEXT    NOT NULL,
  category   TEXT    NOT NULL,
  request_id TEXT,
  message    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_ts  ON diagnostic_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_logs_cat ON diagnostic_logs(category);
`

const CLEANUP_INTERVAL = 1000
const SUMMARY_MAX_ROWS = 100_000

/**
 * How long a write waits for another connection's write lock. libsql's own
 * default is zero, so a row recorded while anything else writes the file - a
 * second process importing history, an operator's sqlite3 - fails at once and
 * is dropped, and a migration below fails as if its column already existed.
 * The driver is synchronous, so the wait blocks the event loop: long enough
 * for another connection's ordinary transaction. This cap applies to each
 * write, including diagnostic logs; a held lock can therefore stall every
 * stream for one second per attempted write and still drop that write.
 */
const BUSY_TIMEOUT_MS = 1000

function initializeDatabase(db: Database.Database): void {
  db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`)
  try {
    db.pragma("journal_mode = DELETE")
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "SQLITE_BUSY")) throw error
  }
  db.pragma("synchronous = NORMAL")
  db.exec(METRICS_SCHEMA)
  db.exec(LOGS_SCHEMA)
  // Additive schema migrations for existing DBs. Swallow "duplicate column"
  // errors so this is safe to rerun on every boot.
  for (const sql of METRICS_MIGRATIONS) {
    try { db.exec(sql) } catch { /* column already exists */ }
  }
}

class SqliteTelemetryStore implements ITelemetryStore {
  private db: Database.Database
  private retentionMs: number
  private retentionDays: number
  private insertCount = 0
  private insertStmt: Database.Statement
  private countStmt: Database.Statement
  private oldestStmt: Database.Statement

  constructor(db: Database.Database, retentionDays: number, private readonly dbPath: string) {
    this.db = db
    this.retentionDays = retentionDays
    this.retentionMs = retentionDays * 24 * 60 * 60 * 1000

    this.insertStmt = db.prepare(`
      INSERT INTO metrics (
        request_id, timestamp, adapter, request_source, model, request_model, resolved_model, mode,
        is_resume, is_passthrough, lineage_type,
        has_deferred_tools, deferred_tool_count, tool_count, discovered_tools, session_discovered_count,
        message_count, sdk_session_id,
        status, queue_wait_ms, session_queue_wait_ms, sdk_queue_wait_ms, proxy_overhead_ms, ttfb_ms,
        upstream_duration_ms, total_duration_ms, content_blocks, text_events, error,
        input_tokens, output_tokens, cache_read_input_tokens,
        cache_creation_input_tokens, cache_hit_rate, profile_id, envelope_violations,
        route_kind, route_group_id, route_attempt, route_refused_bucket,
        reasoning_output_tokens, fallback_from_model
      ) VALUES (
        @requestId, @timestamp, @adapter, @requestSource, @model, @requestModel, @resolvedModel, @mode,
        @isResume, @isPassthrough, @lineageType,
        @hasDeferredTools, @deferredToolCount, @toolCount, @discoveredTools, @sessionDiscoveredCount,
        @messageCount, @sdkSessionId,
        @status, @queueWaitMs, @sessionQueueWaitMs, @sdkQueueWaitMs, @proxyOverheadMs, @ttfbMs,
        @upstreamDurationMs, @totalDurationMs, @contentBlocks, @textEvents, @error,
        @inputTokens, @outputTokens, @cacheReadInputTokens,
        @cacheCreationInputTokens, @cacheHitRate, @profileId, @envelopeViolations,
        @routeKind, @routeGroupId, @routeAttempt, @routeRefusedBucket,
        @reasoningOutputTokens, @fallbackFromModel
      )
    `)

    this.countStmt = db.prepare("SELECT COUNT(*) as cnt FROM metrics")
    // Served by idx_metrics_ts, so this stays a b-tree seek rather than the
    // table scan a MIN() over an unindexed column would be.
    this.oldestStmt = db.prepare("SELECT MIN(timestamp) as oldest FROM metrics")
  }

  record(metric: RequestMetric): void {
    try {
      this.insertStmt.run({
        requestId: metric.requestId,
        timestamp: metric.timestamp,
        adapter: metric.adapter ?? null,
        requestSource: metric.requestSource ?? null,
        model: metric.model,
        requestModel: metric.requestModel ?? null,
        resolvedModel: metric.resolvedModel ?? null,
        mode: metric.mode,
        isResume: metric.isResume ? 1 : 0,
        isPassthrough: metric.isPassthrough ? 1 : 0,
        lineageType: metric.lineageType ?? null,
        hasDeferredTools: metric.hasDeferredTools ? 1 : metric.hasDeferredTools === false ? 0 : null,
        deferredToolCount: metric.deferredToolCount ?? null,
        toolCount: metric.toolCount ?? null,
        discoveredTools: metric.discoveredTools ? JSON.stringify(metric.discoveredTools) : null,
        sessionDiscoveredCount: metric.sessionDiscoveredCount ?? null,
        messageCount: metric.messageCount ?? null,
        sdkSessionId: metric.sdkSessionId ?? null,
        status: metric.status,
        queueWaitMs: metric.queueWaitMs,
        sessionQueueWaitMs: metric.sessionQueueWaitMs ?? 0,
        sdkQueueWaitMs: metric.sdkQueueWaitMs ?? 0,
        proxyOverheadMs: metric.proxyOverheadMs,
        ttfbMs: metric.ttfbMs ?? null,
        upstreamDurationMs: metric.upstreamDurationMs,
        totalDurationMs: metric.totalDurationMs,
        contentBlocks: metric.contentBlocks,
        textEvents: metric.textEvents,
        error: metric.error ?? null,
        inputTokens: metric.inputTokens ?? null,
        outputTokens: metric.outputTokens ?? null,
        cacheReadInputTokens: metric.cacheReadInputTokens ?? null,
        cacheCreationInputTokens: metric.cacheCreationInputTokens ?? null,
        cacheHitRate: metric.cacheHitRate ?? null,
        profileId: metric.profileId ?? null,
        // JSON text; the common clean case stays NULL.
        envelopeViolations: metric.envelopeViolations && metric.envelopeViolations.length > 0
          ? JSON.stringify(metric.envelopeViolations)
          : null,
        routeKind: metric.routeKind ?? null,
        routeGroupId: metric.routeGroupId ?? null,
        routeAttempt: metric.routeAttempt ?? null,
        routeRefusedBucket: metric.routeRefusedBucket ?? null,
        reasoningOutputTokens: metric.reasoningOutputTokens ?? null,
        fallbackFromModel: metric.fallbackFromModel ?? null,
      })
    } catch (err) {
      console.error("[telemetry] SQLite write failed, skipping:", err)
      return
    }
    if (++this.insertCount % CLEANUP_INTERVAL === 0) {
      this.cleanup()
    }
  }

  get size(): number {
    try {
      return (this.countStmt.get() as { cnt: number }).cnt
    } catch {
      return 0
    }
  }

  describe(): TelemetryRetention {
    let oldestTimestamp: number | null = null
    try {
      oldestTimestamp = (this.oldestStmt.get() as { oldest: number | null }).oldest ?? null
    } catch { /* reported as unknown rather than failing the whole page */ }
    return {
      kind: "sqlite",
      held: this.size,
      retentionDays: this.retentionDays,
      dbPath: this.dbPath,
      dbBytes: this.fileBytes(),
      oldestTimestamp,
    }
  }

  /** Database plus its write-ahead log, which after a busy hour and before a
   *  checkpoint holds a real share of the bytes on disk. */
  private fileBytes(): number | undefined {
    let total: number | undefined
    for (const suffix of ["", "-wal"]) {
      try {
        total = (total ?? 0) + statSync(`${this.dbPath}${suffix}`).size
      } catch { /* absent: no WAL yet, or the db itself is gone */ }
    }
    return total
  }

  getRecent(options: { limit?: number; since?: number; until?: number; model?: string } = {}): RequestMetric[] {
    const { limit = 50, since, until, model } = options
    const conditions: string[] = []
    const params: Record<string, unknown> = { limit }

    if (since !== undefined) {
      conditions.push("timestamp >= @since")
      params.since = since
    }
    if (until !== undefined) {
      conditions.push("timestamp < @until")
      params.until = until
    }
    if (model !== undefined) {
      conditions.push("model = @model")
      params.model = model
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""
    const sql = `SELECT * FROM metrics ${where} ORDER BY timestamp DESC, id DESC LIMIT @limit`

    try {
      const rows = this.db.prepare(sql).all(params) as Record<string, unknown>[]
      return rows.map(rowToMetric)
    } catch {
      return []
    }
  }

  getLastForSession(sdkSessionId: string): RequestMetric | undefined {
    try {
      const row = this.db.prepare(
        `SELECT * FROM metrics WHERE sdk_session_id = ? AND error IS NULL
           AND (request_source IS NULL OR request_source != ?)
         ORDER BY timestamp DESC, id DESC LIMIT 1`
      ).get(sdkSessionId, CACHE_KEEPALIVE_REQUEST_SOURCE) as Record<string, unknown> | undefined
      return row ? rowToMetric(row) : undefined
    } catch {
      return undefined
    }
  }

  summarize(windowMs: number = 60 * 60 * 1000): TelemetrySummary {
    const now = Date.now()
    const since = now - windowMs
    const rows = this.getRecent({ limit: SUMMARY_MAX_ROWS + 1, since })
    const limitReached = rows.length > SUMMARY_MAX_ROWS
    const metrics = limitReached ? rows.slice(0, SUMMARY_MAX_ROWS) : rows
    const truncated = limitReached || retentionTruncates(this.describe(), since, now)
    return computeSummary(metrics, windowMs, getPricingOverrides(), truncated)
  }

  summarizeCost(windowMs: number = 60 * 60 * 1000): TelemetryCostSummary {
    const now = Date.now()
    const since = now - windowMs
    const overrides = getPricingOverrides()
    const thresholds = costPromptTierThresholds(overrides)
    const promptExpr = "(COALESCE(input_tokens, 0) + COALESCE(cache_read_input_tokens, 0) + COALESCE(cache_creation_input_tokens, 0))"
    const caseWhens = thresholds.map((_, i) => `WHEN ${promptExpr} <= @t${i} THEN ${i}`).join(" ")
    const tierExpr = thresholds.length > 0 ? `CASE ${caseWhens} ELSE ${thresholds.length} END` : "0"
    const params: Record<string, number | string> = {
      since,
      keepalive: CACHE_KEEPALIVE_REQUEST_SOURCE,
    }
    for (let i = 0; i < thresholds.length; i++) {
      params[`t${i}`] = thresholds[i]!
    }
    const sql = `
      SELECT
        profile_id,
        model,
        request_model,
        resolved_model,
        ${tierExpr} AS tier_bucket,
        MAX(${promptExpr}) AS max_prompt_tokens,
        COUNT(*) AS requests,
        SUM(COALESCE(input_tokens, 0)) AS input_tokens,
        SUM(COALESCE(output_tokens, 0)) AS output_tokens,
        SUM(COALESCE(cache_read_input_tokens, 0)) AS cache_read_tokens,
        SUM(COALESCE(cache_creation_input_tokens, 0)) AS cache_creation_tokens
      FROM metrics
      WHERE timestamp >= @since
        AND (request_source IS NULL OR request_source != @keepalive)
      GROUP BY profile_id, model, request_model, resolved_model, tier_bucket
    `
    // Do not swallow query errors into an empty $0 estimate; let the route report 503.
    const rows = this.db.prepare(sql).all(params) as Array<{
      profile_id: string | null
      model: string
      request_model: string | null
      resolved_model: string | null
      max_prompt_tokens: number
      requests: number
      input_tokens: number
      output_tokens: number
      cache_read_tokens: number
      cache_creation_tokens: number
    }>
    const groups: CostAggregationGroup[] = rows.map(row => ({
      profileId: row.profile_id,
      model: row.model,
      requestModel: row.request_model,
      resolvedModel: row.resolved_model,
      maxPromptTokens: row.max_prompt_tokens,
      requests: row.requests,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheReadTokens: row.cache_read_tokens,
      cacheCreationTokens: row.cache_creation_tokens,
    }))
    return {
      windowMs,
      truncated: retentionTruncates(this.describe(), since, now),
      costEstimate: computeCostEstimateFromGroups(groups, overrides),
    }
  }

  clear(): void {
    try {
      this.db.exec("DELETE FROM metrics")
    } catch { /* ignore */ }
  }

  cleanup(): void {
    try {
      const cutoff = Date.now() - this.retentionMs
      this.db.prepare("DELETE FROM metrics WHERE timestamp < ?").run(cutoff)
      this.db.prepare("DELETE FROM diagnostic_logs WHERE timestamp < ?").run(cutoff)
      this.db.pragma("wal_checkpoint(TRUNCATE)")
    } catch (err) {
      console.error("[telemetry] SQLite cleanup failed:", err)
    }
  }
}

class SqliteDiagnosticLogStore implements IDiagnosticLogStore {
  private db: Database.Database
  private insertStmt: Database.Statement

  constructor(db: Database.Database) {
    this.db = db
    this.insertStmt = db.prepare(`
      INSERT INTO diagnostic_logs (timestamp, level, category, request_id, message)
      VALUES (@timestamp, @level, @category, @requestId, @message)
    `)
  }

  log(entry: Omit<DiagnosticLog, "timestamp">): void {
    try {
      this.insertStmt.run({
        timestamp: Date.now(),
        level: entry.level,
        category: entry.category,
        requestId: entry.requestId ?? null,
        message: entry.message,
      })
    } catch (err) {
      console.error("[telemetry] SQLite log write failed:", err)
    }
  }

  session(message: string, requestId?: string): void {
    this.log({ level: "info", category: "session", message, requestId })
  }

  lineage(message: string, requestId?: string): void {
    this.log({ level: "warn", category: "lineage", message, requestId })
  }

  error(message: string, requestId?: string): void {
    this.log({ level: "error", category: "error", message, requestId })
  }

  getRecent(options: { limit?: number; since?: number; category?: string } = {}): DiagnosticLog[] {
    const { limit = 100, since, category } = options
    const conditions: string[] = []
    const params: Record<string, unknown> = { limit }

    if (since !== undefined) {
      conditions.push("timestamp >= @since")
      params.since = since
    }
    if (category !== undefined) {
      conditions.push("category = @category")
      params.category = category
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""
    const sql = `SELECT * FROM diagnostic_logs ${where} ORDER BY timestamp DESC, id DESC LIMIT @limit`

    try {
      const rows = this.db.prepare(sql).all(params) as Record<string, unknown>[]
      return rows.map((r) => ({
        timestamp: r.timestamp as number,
        level: r.level as DiagnosticLog["level"],
        category: r.category as DiagnosticLog["category"],
        requestId: (r.request_id as string) ?? undefined,
        message: r.message as string,
      }))
    } catch {
      return []
    }
  }

  clear(): void {
    try {
      this.db.exec("DELETE FROM diagnostic_logs")
    } catch { /* ignore */ }
  }
}

function parseEnvelopeViolations(raw: unknown): string[] | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : undefined
  } catch {
    return undefined
  }
}

function rowToMetric(r: Record<string, unknown>): RequestMetric {
  return {
    requestId: r.request_id as string,
    timestamp: r.timestamp as number,
    adapter: (r.adapter as string) ?? undefined,
    requestSource: (r.request_source as string) ?? undefined,
    model: r.model as string,
    requestModel: (r.request_model as string) ?? undefined,
    resolvedModel: (r.resolved_model as string) ?? undefined,
    mode: r.mode as RequestMetric["mode"],
    isResume: r.is_resume === 1,
    isPassthrough: r.is_passthrough === 1,
    lineageType: (r.lineage_type as RequestMetric["lineageType"]) ?? undefined,
    hasDeferredTools: r.has_deferred_tools === 1 ? true : r.has_deferred_tools === 0 ? false : undefined,
    deferredToolCount: (r.deferred_tool_count as number) ?? undefined,
    toolCount: (r.tool_count as number) ?? undefined,
    discoveredTools: r.discovered_tools ? JSON.parse(r.discovered_tools as string) : undefined,
    sessionDiscoveredCount: (r.session_discovered_count as number) ?? undefined,
    messageCount: (r.message_count as number) ?? undefined,
    sdkSessionId: (r.sdk_session_id as string) ?? undefined,
    status: r.status as number,
    queueWaitMs: r.queue_wait_ms as number,
    sessionQueueWaitMs: (r.session_queue_wait_ms as number) ?? 0,
    sdkQueueWaitMs: (r.sdk_queue_wait_ms as number) ?? 0,
    proxyOverheadMs: r.proxy_overhead_ms as number,
    ttfbMs: (r.ttfb_ms as number) ?? null,
    upstreamDurationMs: r.upstream_duration_ms as number,
    totalDurationMs: r.total_duration_ms as number,
    contentBlocks: r.content_blocks as number,
    textEvents: r.text_events as number,
    error: (r.error as string) ?? null,
    inputTokens: (r.input_tokens as number) ?? undefined,
    outputTokens: (r.output_tokens as number) ?? undefined,
    cacheReadInputTokens: (r.cache_read_input_tokens as number) ?? undefined,
    cacheCreationInputTokens: (r.cache_creation_input_tokens as number) ?? undefined,
    cacheHitRate: (r.cache_hit_rate as number) ?? undefined,
    profileId: (r.profile_id as string) ?? undefined,
    envelopeViolations: parseEnvelopeViolations(r.envelope_violations),
    routeKind: (r.route_kind as RequestMetric["routeKind"]) ?? undefined,
    routeGroupId: (r.route_group_id as string) ?? undefined,
    routeAttempt: (r.route_attempt as number) ?? undefined,
    routeRefusedBucket: (r.route_refused_bucket as string) ?? undefined,
    reasoningOutputTokens: (r.reasoning_output_tokens as number) ?? undefined,
    fallbackFromModel: (r.fallback_from_model as string) ?? undefined,
  }
}

export function createSqliteStores(dbPath: string, retentionDays: number) {
  const db = new Database(dbPath)
  try {
    initializeDatabase(db)
    return {
      telemetry: new SqliteTelemetryStore(db, retentionDays, dbPath) as ITelemetryStore,
      diagnostics: new SqliteDiagnosticLogStore(db) as IDiagnosticLogStore,
      close: () => { try { db.close() } catch { /* ignore */ } },
    }
  } catch (error) {
    db.close()
    throw error
  }
}

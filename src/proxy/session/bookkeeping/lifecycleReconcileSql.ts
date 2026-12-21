import { setImmediate as yieldPage } from "node:timers/promises"
import { sessionDeletionRuntime, type ReconcileResult, type SessionLifecycleOptions } from "../../sessionLifecycle"
import { SessionLifecycleCorruptError, SessionLifecycleError, SessionLifecycleReentrancyError } from "../lifecycleErrors"
import { parseProcessIncarnation, processIncarnationIsDead, processIncarnationPredatesBoot } from "../processIncarnation"
import { connectionFor } from "./connection"
import { resourceKey } from "./locator"
import { PIN_LOOKUP_SQL } from "./mappings"
import { directoryFor, normalizeInput, nowMs, pendingCount, positiveOption } from "./lifecycleRowsSql"
import { readResource } from "./resources"
import { withBookkeepingRead, withBookkeepingWriteAsync } from "./transaction"
import type { BookkeepingReader, BookkeepingResource, BookkeepingTransaction, SqlRow, TranscriptLocator } from "./types"

function nonNegative(value: number | undefined, fallback: number, name: string): number {
  const result = value ?? fallback
  if (!Number.isSafeInteger(result) || result < 0) throw new TypeError(`${name} must be a non-negative integer`)
  return result
}

function deadLease(row: SqlRow, now: number, ttl: number): boolean {
  const incarnation = (column: string) => {
    const parsed = parseProcessIncarnation(JSON.parse(String(row[column])))
    if (!parsed) throw new SessionLifecycleCorruptError("invalid active transcript incarnation")
    return parsed
  }
  if (row.executor_json !== null) return row.executor_recoverable === 0
    ? processIncarnationPredatesBoot(incarnation("executor_json"))
    : processIncarnationIsDead(incarnation("executor_json"))
  return now - Number(row.created_at) > ttl || processIncarnationIsDead(incarnation("owner_json"))
}

function recoverable(resource: BookkeepingResource): boolean {
  if (resource.state !== "deleting") return false
  // A live/unknown proxy still owns the original child and pipe handles.
  if (!resource.deletionOwner || !processIncarnationIsDead(resource.deletionOwner)) return false
  if (resource.deletionExecutor && resource.deletionProcessGroupId !== undefined)
    return processIncarnationIsDead(resource.deletionExecutor)
      && (process.platform === "win32" || sessionDeletionRuntime.processGroupIsEmpty(resource.deletionProcessGroupId))
  return !resource.deletionExecutor
}

function indexPins(pins: readonly TranscriptLocator[], options: SessionLifecycleOptions) {
  const index = new Map<string, Set<string | undefined>>()
  for (const locator of pins) {
    const normalized = normalizeInput(locator, options), key = resourceKey(normalized)
    let generations = index.get(key)
    if (!generations) index.set(key, generations = new Set())
    generations.add(normalized.lifecycleGeneration)
  }
  return index
}

function pinned(tx: BookkeepingTransaction, resource: BookkeepingResource, pins: ReturnType<typeof indexPins>): boolean {
  const generations = pins.get(resource.key)
  return !!(generations?.has(undefined) || generations?.has(resource.generation)
    || tx.get(PIN_LOOKUP_SQL, resource.key, resource.generation))
}

const emptyResult = (): ReconcileResult => ({ preparedRetired: 0, liveRetired: 0, resourcesPinned: 0, deletingRecovered: 0 })

const PAGE_SIZE = 128

function ephemeralMatches(resource: BookkeepingResource, pins: ReturnType<typeof indexPins>): boolean {
  const generations = pins.get(resource.key)
  return !!(generations?.has(undefined) || generations?.has(resource.generation))
}

function readRescueCandidateKeys(
  reader: BookkeepingReader,
  after: string,
  upper: string,
): string[] {
  return reader.all(
    `SELECT key FROM (
       SELECT DISTINCT resource_key AS key FROM resource_leases WHERE resource_key>? AND resource_key<=?
       UNION
       SELECT key FROM resources WHERE state='deleting' AND key>? AND key<=?
       UNION
       SELECT r.key FROM resources r
       WHERE r.state IN ('prepared','retired','deleted') AND r.key>? AND r.key<=?
         AND EXISTS (SELECT 1 FROM mapping_pins p WHERE p.resource_key=r.key AND (p.generation IS NULL OR p.generation=r.generation))
     ) ORDER BY key LIMIT ${PAGE_SIZE}`,
    after, upper, after, upper, after, upper,
  ).map((row) => String(row.key))
}

function readRetireCandidateKeys(
  reader: BookkeepingReader,
  after: string,
  upper: string,
  cutoff: number,
  canRetireLive: boolean,
): string[] {
  if (canRetireLive) {
    return reader.all(
      `SELECT key FROM (
         SELECT r.key FROM resources r
         WHERE r.state='live' AND r.key>? AND r.key<=?
           AND NOT EXISTS (SELECT 1 FROM mapping_pins p WHERE p.resource_key=r.key AND (p.generation IS NULL OR p.generation=r.generation))
           AND NOT EXISTS (SELECT 1 FROM resource_leases l WHERE l.resource_key=r.key)
         UNION
         SELECT r.key FROM resources r
         WHERE r.state='prepared' AND r.updated_at<=? AND r.key>? AND r.key<=?
           AND NOT EXISTS (SELECT 1 FROM resource_leases l WHERE l.resource_key=r.key)
         UNION
         SELECT r.key FROM resources r
         WHERE r.state IN ('prepared','retired','deleted') AND r.key>? AND r.key<=?
           AND EXISTS (SELECT 1 FROM mapping_pins p WHERE p.resource_key=r.key AND (p.generation IS NULL OR p.generation=r.generation))
       ) ORDER BY key LIMIT ${PAGE_SIZE}`,
      after, upper, cutoff, after, upper, after, upper,
    ).map((row) => String(row.key))
  }
  return reader.all(
    `SELECT key FROM (
       SELECT r.key FROM resources r
       WHERE r.state='prepared' AND r.updated_at<=? AND r.key>? AND r.key<=?
         AND NOT EXISTS (SELECT 1 FROM resource_leases l WHERE l.resource_key=r.key)
       UNION
       SELECT r.key FROM resources r
       WHERE r.state IN ('prepared','retired','deleted') AND r.key>? AND r.key<=?
         AND EXISTS (SELECT 1 FROM mapping_pins p WHERE p.resource_key=r.key AND (p.generation IS NULL OR p.generation=r.generation))
     ) ORDER BY key LIMIT ${PAGE_SIZE}`,
    cutoff, after, upper, after, upper,
  ).map((row) => String(row.key))
}

function mergePageKeys(
  sqlKeys: string[],
  pinKeys: string[],
  after: string,
  upper: string,
): { keys: string[]; hasMore: boolean } {
  const merged = new Set(sqlKeys)
  for (const key of pinKeys) {
    if (key > after && key <= upper) merged.add(key)
  }
  if (!merged.size) return { keys: [], hasMore: false }
  const sorted = [...merged].sort()
  const truncated = sorted.length > PAGE_SIZE
  const keys = truncated ? sorted.slice(0, PAGE_SIZE) : sorted
  return { keys, hasMore: truncated || sqlKeys.length === PAGE_SIZE }
}

/** Two bounded passes: reclaim/rescue ALL candidate pages before admitting passive retirement.
 * Observations never cross into a transaction without a generation/version CAS.
 * Durable pins are re-read under the write lock, including on the retirement pass.
 * Clean pinned live rows with no leases are skipped without taking write transactions. */
export async function reconcile(pins: readonly TranscriptLocator[], options: SessionLifecycleOptions = {}): Promise<ReconcileResult> {
  const directory = directoryFor(options)
  if (connectionFor(directory).scope) throw new SessionLifecycleReentrancyError("reconcile requires outside-transaction observation")
  indexPins(pins, options)
  const now = nowMs(options)
  const cutoff = now - nonNegative(options.preparedGraceMs, 5 * 60_000, "preparedGraceMs")
  const ttl = nonNegative(options.unarmedLeaseTtlMs, 11 * 60_000, "unarmedLeaseTtlMs")
  const grace = nonNegative(options.retiredGraceMs, 11 * 60_000, "retiredGraceMs")
  const maximum = positiveOption(options.maxPending, 256, "maxPending")
  const limit = maximum > 1 ? maximum - 1 : maximum
  const upper = withBookkeepingRead(directory, (reader) => reader.get("SELECT max(key) AS key FROM resources")?.key)
  const result = emptyResult()
  if (typeof upper !== "string") return result
  let latestPins = indexPins(options.pinProvider?.() ?? pins, options)
  for (const phase of ["rescue", "retire"] as const) {
    let after = ""
    while (true) {
      const pinKeys = [...latestPins.keys()]
      const { page, hasMore, lastKey } = withBookkeepingRead(directory, (reader) => {
        const sqlKeys = phase === "rescue"
          ? readRescueCandidateKeys(reader, after, upper)
          : readRetireCandidateKeys(reader, after, upper, cutoff, pendingCount(reader) < limit)
        const merged = mergePageKeys(sqlKeys, pinKeys, after, upper)
        const rows = merged.keys.flatMap((key) => {
          const resource = readResource(reader, key)
          if (!resource) return []
          return [{
            resource,
            leases: phase === "rescue" ? reader.all("SELECT * FROM resource_leases WHERE resource_key=?", key) : [],
            durablyPinned: !!reader.get(PIN_LOOKUP_SQL, resource.key, resource.generation),
          }]
        })
        return { page: rows, hasMore: merged.hasMore, lastKey: merged.keys.at(-1) }
      })
      if (!lastKey) break
      const observations = page.map(({ resource, leases, durablyPinned }) => ({
        resource,
        durablyPinned,
        dead: leases.filter((lease) => deadLease(lease, now, ttl)),
        recover: phase === "rescue" && recoverable(resource),
      }))
      const finalPins = indexPins(options.pinProvider?.() ?? pins, options)
      latestPins = finalPins
      const needsWrite = observations.some(({ resource, durablyPinned, dead, recover }) => {
        const isPinned = durablyPinned || ephemeralMatches(resource, finalPins)
        if (phase === "rescue") {
          return dead.length > 0 || recover || (isPinned && resource.state !== "live")
        }
        if (isPinned) return resource.state !== "live"
        return (resource.state === "prepared" && resource.updatedAt <= cutoff) || resource.state === "live"
      })
      if (needsWrite) {
        const applied = await withBookkeepingWriteAsync(directory, options, (tx) => {
          const counts = emptyResult()
          let pending = pendingCount(tx)
          for (const observation of observations) {
            const { resource: snapshot } = observation
            let current = readResource(tx, snapshot.key)
            if (!current || current.generation !== snapshot.generation || current.rowVersion !== snapshot.rowVersion) continue
            if (phase === "rescue") {
              for (const lease of observation.dead) {
                tx.run(`DELETE FROM resource_leases WHERE resource_key=? AND token=? AND owner_json=?
                  AND executor_json IS ? AND executor_recoverable IS ? AND purpose IS ? AND created_at=?
                  AND EXISTS(SELECT 1 FROM resources WHERE key=? AND generation=? AND row_version=?)`,
                current.key, lease.token!, lease.owner_json!, lease.executor_json!, lease.executor_recoverable!,
                lease.purpose!, lease.created_at!, current.key, current.generation, current.rowVersion)
                current = readResource(tx, current.key)!
              }
              if (observation.recover) {
                counts.deletingRecovered += tx.run(`UPDATE resources SET state='retired',updated_at=?,next_attempt_at=?,
                  deletion_token=NULL,deletion_owner_json=NULL,deletion_executor_json=NULL,deletion_process_group_id=NULL,
                  row_version=row_version+1 WHERE key=? AND generation=? AND row_version=? AND state='deleting'
                  AND deletion_token IS ? AND deletion_owner_json IS ? AND deletion_executor_json IS ? AND deletion_process_group_id IS ?`,
                now, now, current.key, current.generation, current.rowVersion, snapshot.deletionToken ?? null,
                snapshot.deletionOwner ? JSON.stringify(snapshot.deletionOwner) : null,
                snapshot.deletionExecutor ? JSON.stringify(snapshot.deletionExecutor) : null, snapshot.deletionProcessGroupId ?? null)
                current = readResource(tx, current.key)!
              }
            }
            if (pinned(tx, current, finalPins)) {
              if (current.state === "deleted") throw new SessionLifecycleError(`pinned transcript ${current.key} was already deleted`)
              if (current.state === "prepared" || current.state === "retired") pending -= tx.run(`UPDATE resources
                SET state='live',updated_at=?,next_attempt_at=NULL,last_error=NULL,row_version=row_version+1
                WHERE key=? AND generation=? AND row_version=? AND state=?`,
              now, current.key, current.generation, current.rowVersion, current.state)
              continue
            }
            if (phase !== "retire" || tx.get("SELECT token FROM resource_leases WHERE resource_key=? LIMIT 1", current.key)) continue
            if (current.state === "prepared" && current.updatedAt <= cutoff || current.state === "live" && pending < limit) {
              const changed = tx.run(`UPDATE resources SET state='retired',updated_at=?,next_attempt_at=?,row_version=row_version+1
                WHERE key=? AND generation=? AND row_version=? AND state=?`,
              now, now + grace, current.key, current.generation, current.rowVersion, current.state)
              if (current.state === "prepared") counts.preparedRetired += changed
              else { counts.liveRetired += changed; pending += changed }
            }
          }
          return counts
        })
        for (const key of Object.keys(result) as Array<keyof ReconcileResult>) result[key] += applied[key]
      }
      after = lastKey
      if (!hasMore) break
      await yieldPage()
    }
    await yieldPage()
  }
  const finalPins = indexPins(options.pinProvider?.() ?? pins, options)
  result.resourcesPinned = withBookkeepingRead(directory, (reader) => {
    let count = Number(reader.get(
      `SELECT count(*) AS n FROM resources r
       WHERE r.key<=?
         AND EXISTS (SELECT 1 FROM mapping_pins p WHERE p.resource_key=r.key AND (p.generation IS NULL OR p.generation=r.generation))`,
      upper,
    )?.n ?? 0)
    for (const key of finalPins.keys()) {
      if (key > upper) continue
      const resource = readResource(reader, key)
      if (!resource || !ephemeralMatches(resource, finalPins)) continue
      if (resource.state === "deleted") throw new SessionLifecycleError(`pinned transcript ${resource.key} was already deleted`)
      if (!reader.get(PIN_LOOKUP_SQL, resource.key, resource.generation)) count++
    }
    return count
  })
  return result
}

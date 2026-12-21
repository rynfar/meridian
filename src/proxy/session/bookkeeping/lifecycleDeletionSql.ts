import { randomUUID } from "node:crypto"
import { sessionDeletionRuntime as runtime, type BatchDeletionVerdict, type GcResult, type SessionLifecycleOptions } from "../../sessionLifecycle"
import { captureProcessIncarnation, parseProcessIncarnation, type ProcessIncarnation } from "../processIncarnation"
import { SessionLifecycleError, SessionLifecycleReentrancyError } from "../lifecycleErrors"
import { checkParameters, connectionFor } from "./connection"
import { canonicalizeLocator, resourceKey } from "./locator"
import { PIN_LOOKUP_SQL } from "./mappings"
import { readResource, readRetiredPage } from "./resources"
import { directoryFor, nowMs, positiveOption, pruneTombstones } from "./lifecycleRowsSql"
import { retryDeferredLeaseReleases } from "./lifecycleLeasesSql"
import { withBookkeepingRead, withBookkeepingWriteAsync } from "./transaction"
import type { BookkeepingResource, TranscriptLocator } from "./types"

function outsideScope(options: SessionLifecycleOptions): void {
  if (connectionFor(directoryFor(options)).scope)
    throw new SessionLifecycleReentrancyError("deletion requires outside-transaction observation")
}

function indexPins(pins: readonly TranscriptLocator[], options: SessionLifecycleOptions) {
  outsideScope(options)
  const result = new Map<string, Set<string | undefined>>()
  const paths = new Map<string, string>()
  for (const pin of pins) {
    checkParameters(Object.values(pin).filter((value): value is string => typeof value === "string"))
    const normalized = canonicalizeLocator(pin, paths)
    const key = resourceKey(normalized)
    let generations = result.get(key)
    if (!generations) result.set(key, generations = new Set())
    generations.add(normalized.lifecycleGeneration)
  }
  return result
}

function ephemeralPin(resource: BookkeepingResource, pins: ReturnType<typeof indexPins>): boolean {
  const generations = pins.get(resource.key)
  return generations !== undefined && (generations.has(undefined) || generations.has(resource.generation))
}

/** Claim only already-retired rows. Dead-lease observations/pruning belong to the preceding sweep. */
export async function claimDeletion(pins: readonly TranscriptLocator[], options: SessionLifecycleOptions = {}) {
  outsideScope(options)
  const finalPins = indexPins(options.pinProvider?.() ?? pins, options)
  const owner = captureProcessIncarnation()
  const token = randomUUID()
  return withBookkeepingWriteAsync(directoryFor(options), options, (tx) => {
    const now = nowMs(options)
    let afterTime = Number.MIN_SAFE_INTEGER
    let afterKey = ""
    while (true) {
      const page = readRetiredPage(tx, afterTime, afterKey, 128)
      for (const row of page) {
        const resource = readResource(tx, String(row.key))!
        if ((resource.nextAttemptAt ?? 0) > now || ephemeralPin(resource, finalPins)
          || tx.get(PIN_LOOKUP_SQL, resource.key, resource.generation)
          || tx.get("SELECT token FROM resource_leases WHERE resource_key=? LIMIT 1", resource.key)) continue
        if (!owner) throw new SessionLifecycleError("cannot capture deletion owner process incarnation")
        const changed = tx.run(`UPDATE resources SET state='deleting',updated_at=?,deletion_token=?,
          deletion_owner_json=?,deletion_executor_json=NULL,deletion_process_group_id=NULL,row_version=row_version+1
          WHERE key=? AND generation=? AND row_version=? AND state='retired'`,
        now, token, JSON.stringify(owner), resource.key, resource.generation, resource.rowVersion)
        if (changed !== 1) throw new SessionLifecycleError(`deletion claim for ${resource.key} was lost`)
        return readResource(tx, resource.key)
      }
      if (page.length < 128) return undefined
      afterTime = Number(page.at(-1)!.updated_at)
      afterKey = String(page.at(-1)!.key)
    }
  })
}

export async function attachDeletionExecutor(key: string, token: string, executor: ProcessIncarnation,
  processGroupId: number, options: SessionLifecycleOptions = {}): Promise<void> {
  checkParameters([key, token, ...Object.values(executor)])
  const parsed = parseProcessIncarnation(executor)
  if (!parsed || !Number.isSafeInteger(processGroupId) || processGroupId <= 0)
    throw new TypeError("invalid deletion executor incarnation/process group")
  await withBookkeepingWriteAsync(directoryFor(options), options, (tx) => {
    const resource = readResource(tx, key)
    if (!resource || resource.state !== "deleting" || resource.deletionToken !== token)
      throw new SessionLifecycleError(`deletion lease for ${key} was lost before executor handshake`)
    const changed = tx.run(`UPDATE resources SET deletion_executor_json=?,deletion_process_group_id=?,
      updated_at=?,row_version=row_version+1 WHERE key=? AND generation=? AND row_version=?
      AND state='deleting' AND deletion_token=? AND deletion_owner_json IS ?`,
    JSON.stringify(parsed), processGroupId, nowMs(options), key, resource.generation, resource.rowVersion,
    token, resource.deletionOwner ? JSON.stringify(resource.deletionOwner) : null)
    if (changed !== 1) throw new SessionLifecycleError(`deletion lease for ${key} was lost before executor handshake`)
  })
}

export async function finishDeletion(key: string, token: string, failure: unknown,
  options: SessionLifecycleOptions = {}): Promise<void> {
  checkParameters([key, token])
  await withBookkeepingWriteAsync(directoryFor(options), options, (tx) => {
    const resource = readResource(tx, key)
    if (!resource || resource.state !== "deleting" || resource.deletionToken !== token)
      throw new SessionLifecycleError(`deletion lease for ${key} was lost`)
    const now = nowMs(options)
    const attempts = resource.attempts + (failure ? 1 : 0)
    const delay = failure ? Math.min(positiveOption(options.retryMaxMs, runtime.retryMaxMs, "retryMaxMs"),
      positiveOption(options.retryBaseMs, runtime.retryBaseMs, "retryBaseMs") * 2 ** Math.min(attempts - 1, 20)) : 0
    const error = failure ? (failure instanceof Error ? failure.message : String(failure)).slice(0, 1000) : null
    const changed = tx.run(`UPDATE resources SET state=?,updated_at=?,attempts=?,next_attempt_at=?,last_error=?,
      deletion_token=NULL,deletion_owner_json=NULL,deletion_executor_json=NULL,deletion_process_group_id=NULL,
      row_version=row_version+1 WHERE key=? AND generation=? AND row_version=? AND state='deleting'
      AND deletion_token=? AND deletion_owner_json IS ?`,
    failure ? "retired" : "deleted", now, attempts, failure ? now + delay : null, error,
    key, resource.generation, resource.rowVersion, token,
    resource.deletionOwner ? JSON.stringify(resource.deletionOwner) : null)
    if (changed !== 1) throw new SessionLifecycleError(`deletion lease for ${key} was lost`)
    pruneTombstones(tx, options)
  })
}

const DEFAULT_DELETION_BATCH_SIZE = 32
const MAX_BATCH_SCAN_PAGES = 4

/** Claim up to maxBatch eligible retired rows sharing one configDir in a single transaction. */
export async function claimDeletionBatch(
  pins: readonly TranscriptLocator[],
  maxBatch: number,
  options: SessionLifecycleOptions = {},
): Promise<BookkeepingResource[]> {
  outsideScope(options)
  const bounded = Math.max(1, Math.min(32, positiveOption(maxBatch, DEFAULT_DELETION_BATCH_SIZE, "deletionBatchSize")))
  const finalPins = indexPins(options.pinProvider?.() ?? pins, options)
  const owner = captureProcessIncarnation()
  return withBookkeepingWriteAsync(directoryFor(options), options, (tx) => {
    const now = nowMs(options)
    let afterTime = Number.MIN_SAFE_INTEGER
    let afterKey = ""
    let targetConfigDir: string | undefined
    let pagesScannedAfterFirst = 0
    const claimed: BookkeepingResource[] = []
    while (claimed.length < bounded) {
      const page = readRetiredPage(tx, afterTime, afterKey, 128)
      for (const row of page) {
        if (claimed.length >= bounded) break
        if (row.next_attempt_at !== null && Number(row.next_attempt_at) > now) continue
        const resource = readResource(tx, String(row.key))!
        if ((resource.nextAttemptAt ?? 0) > now || ephemeralPin(resource, finalPins)
          || tx.get(PIN_LOOKUP_SQL, resource.key, resource.generation)
          || tx.get("SELECT token FROM resource_leases WHERE resource_key=? LIMIT 1", resource.key)) continue
        if (targetConfigDir === undefined) targetConfigDir = resource.locator.configDir
        else if (resource.locator.configDir !== targetConfigDir) continue
        if (!owner) throw new SessionLifecycleError("cannot capture deletion owner process incarnation")
        const token = randomUUID()
        const changed = tx.run(`UPDATE resources SET state='deleting',updated_at=?,deletion_token=?,
          deletion_owner_json=?,deletion_executor_json=NULL,deletion_process_group_id=NULL,row_version=row_version+1
          WHERE key=? AND generation=? AND row_version=? AND state='retired'`,
        now, token, JSON.stringify(owner), resource.key, resource.generation, resource.rowVersion)
        if (changed !== 1) throw new SessionLifecycleError(`deletion claim for ${resource.key} was lost`)
        claimed.push(readResource(tx, resource.key)!)
      }
      if (page.length < 128) break
      if (targetConfigDir !== undefined && ++pagesScannedAfterFirst >= MAX_BATCH_SCAN_PAGES) break
      afterTime = Number(page.at(-1)!.updated_at)
      afterKey = String(page.at(-1)!.key)
    }
    return claimed
  })
}

export async function attachDeletionExecutorBatch(
  claims: ReadonlyArray<{ key: string; token: string }>,
  executor: ProcessIncarnation,
  processGroupId: number,
  options: SessionLifecycleOptions = {},
): Promise<void> {
  if (claims.length === 0) return
  checkParameters([...claims.flatMap((c) => [c.key, c.token]), ...Object.values(executor)])
  const parsed = parseProcessIncarnation(executor)
  if (!parsed || !Number.isSafeInteger(processGroupId) || processGroupId <= 0)
    throw new TypeError("invalid deletion executor incarnation/process group")
  const executorJson = JSON.stringify(parsed)
  await withBookkeepingWriteAsync(directoryFor(options), options, (tx) => {
    const now = nowMs(options)
    for (const { key, token } of claims) {
      const resource = readResource(tx, key)
      if (!resource || resource.state !== "deleting" || resource.deletionToken !== token)
        throw new SessionLifecycleError(`deletion lease for ${key} was lost before executor handshake`)
      const changed = tx.run(`UPDATE resources SET deletion_executor_json=?,deletion_process_group_id=?,
        updated_at=?,row_version=row_version+1 WHERE key=? AND generation=? AND row_version=?
        AND state='deleting' AND deletion_token=? AND deletion_owner_json IS ?`,
      executorJson, processGroupId, now, key, resource.generation, resource.rowVersion,
      token, resource.deletionOwner ? JSON.stringify(resource.deletionOwner) : null)
      if (changed !== 1) throw new SessionLifecycleError(`deletion lease for ${key} was lost before executor handshake`)
    }
  })
}

export async function finishDeletionBatch(
  settlements: ReadonlyArray<{ key: string; token: string; failure: unknown }>,
  options: SessionLifecycleOptions = {},
): Promise<void> {
  if (settlements.length === 0) return
  checkParameters(settlements.flatMap((s) => [s.key, s.token]))
  await withBookkeepingWriteAsync(directoryFor(options), options, (tx) => {
    const now = nowMs(options)
    for (const { key, token, failure } of settlements) {
      const resource = readResource(tx, key)
      if (!resource || resource.state !== "deleting" || resource.deletionToken !== token)
        throw new SessionLifecycleError(`deletion lease for ${key} was lost`)
      const attempts = resource.attempts + (failure ? 1 : 0)
      const delay = failure ? Math.min(positiveOption(options.retryMaxMs, runtime.retryMaxMs, "retryMaxMs"),
        positiveOption(options.retryBaseMs, runtime.retryBaseMs, "retryBaseMs") * 2 ** Math.min(attempts - 1, 20)) : 0
      const error = failure ? (failure instanceof Error ? failure.message : String(failure)).slice(0, 1000) : null
      const changed = tx.run(`UPDATE resources SET state=?,updated_at=?,attempts=?,next_attempt_at=?,last_error=?,
        deletion_token=NULL,deletion_owner_json=NULL,deletion_executor_json=NULL,deletion_process_group_id=NULL,
        row_version=row_version+1 WHERE key=? AND generation=? AND row_version=? AND state='deleting'
        AND deletion_token=? AND deletion_owner_json IS ?`,
      failure ? "retired" : "deleted", now, attempts, failure ? now + delay : null, error,
      key, resource.generation, resource.rowVersion, token,
      resource.deletionOwner ? JSON.stringify(resource.deletionOwner) : null)
      if (changed !== 1) throw new SessionLifecycleError(`deletion lease for ${key} was lost`)
    }
    pruneTombstones(tx, options)
  })
}

/** Internal post-sweep phase; does NOT reconcile. lifecycleGcSql composes the public SQL runGc.
 * Retries deferred releases; callers must already have reconciled resources/dead leases.
 * The run deadline gates the next claim, not the full timeout of an already-claimed deletion. */
export async function runDeletionPhase(pins: readonly TranscriptLocator[],
  options: SessionLifecycleOptions = {}): Promise<GcResult> {
  outsideScope(options)
  await retryDeferredLeaseReleases(options)
  let currentPins = pins
  indexPins(currentPins, options)
  let remaining = positiveOption(options.maxDeletesPerRun, runtime.maxDeletes, "maxDeletesPerRun")
  const batchSize = positiveOption(options.deletionBatchSize, DEFAULT_DELETION_BATCH_SIZE, "deletionBatchSize")
  const lowerRemaining = () => {
    const allowance = options.maxRemainingDeletes?.() ?? remaining
    if (!Number.isSafeInteger(allowance) || allowance < 0)
      throw new TypeError("maxRemainingDeletes must be a non-negative integer")
    remaining = Math.min(remaining, allowance)
  }
  const result: GcResult = { deleted: 0, notFound: 0, failed: 0, deferred: 0 }
  const deadline = Date.now() + positiveOption(options.runTimeoutMs, runtime.timeoutMs, "runTimeoutMs")
  while (remaining > 0) {
    lowerRemaining()
    if (remaining === 0 || Date.now() >= deadline) break
    currentPins = options.pinProvider?.() ?? currentPins
    const timeout = positiveOption(options.deletionTimeoutMs, runtime.timeoutMs, "deletionTimeoutMs")
    if (options.deleter || batchSize === 1 || remaining === 1) {
      const candidate = await claimDeletion(currentPins, options)
      if (!candidate) break
      let failure: unknown
      let notFound = false
      try {
        if (options.deleter) await runtime.awaitCustomDeleter(options.deleter(candidate.locator), timeout, directoryFor(options))
        else await runtime.deleteWithSdkChild(candidate.locator, candidate.deletionToken!, timeout,
          (executor, group, signal) => attachDeletionExecutor(candidate.key, candidate.deletionToken!, executor, group,
            { ...options, admissionSignal: signal }), options)
      } catch (error) {
        if (error instanceof runtime.DeletionStillRunningError) {
          break
        }
        if (runtime.isNotFoundError(error, candidate.locator.sessionId)) notFound = true
        else failure = error
      }
      await finishDeletion(candidate.key, candidate.deletionToken!, failure, options)
      if (failure) result.failed++
      else if (notFound) result.notFound++
      else result.deleted++
      lowerRemaining()
      remaining = Math.max(0, remaining - 1)
      continue
    }
    const batch = await claimDeletionBatch(currentPins, Math.min(remaining, batchSize), options)
    if (batch.length === 0) break
    if (batch.length === 1) {
      const candidate = batch[0]!
      let failure: unknown
      let notFound = false
      try {
        await runtime.deleteWithSdkChild(candidate.locator, candidate.deletionToken!, timeout,
          (executor, group, signal) => attachDeletionExecutor(candidate.key, candidate.deletionToken!, executor, group,
            { ...options, admissionSignal: signal }), options)
      } catch (error) {
        if (error instanceof runtime.DeletionStillRunningError) {
          break
        }
        if (runtime.isNotFoundError(error, candidate.locator.sessionId)) notFound = true
        else failure = error
      }
      await finishDeletion(candidate.key, candidate.deletionToken!, failure, options)
      if (failure) result.failed++
      else if (notFound) result.notFound++
      else result.deleted++
      lowerRemaining()
      remaining = Math.max(0, remaining - 1)
      continue
    }
    const claims = batch.map((item) => ({ key: item.key, token: item.deletionToken! }))
    const batchItems = batch.map((item) => ({
      key: item.key,
      locator: item.locator,
      deletionToken: item.deletionToken!,
    }))
    let verdicts: Map<string, BatchDeletionVerdict> | undefined
    let batchFailure: unknown
    try {
      const outcome = await runtime.deleteBatchWithSdkChild(
        batch[0]!.locator.configDir,
        batchItems,
        timeout,
        (executor, group, signal) => attachDeletionExecutorBatch(claims, executor, group, {
          ...options,
          admissionSignal: signal,
        }),
        options,
      )
      verdicts = outcome.verdicts
      batchFailure = outcome.failure
    } catch (error) {
      if (error instanceof runtime.DeletionStillRunningError) {
        break
      }
      batchFailure = error
    }
    const settlements = batch.map((item) => {
      const verdict = verdicts?.get(item.key)
      if (verdict) {
        if (verdict.status === "failed") {
          return { key: item.key, token: item.deletionToken!, failure: new Error(verdict.error ?? "session deletion failed") }
        }
        return { key: item.key, token: item.deletionToken!, failure: undefined }
      }
      if (batchFailure) return { key: item.key, token: item.deletionToken!, failure: batchFailure }
      return { key: item.key, token: item.deletionToken!, failure: new Error("missing batch deletion verdict") }
    })
    // Once the child is joined, durable settlement must commit even if the caller's
    // admissionSignal aborted mid-batch so recorded verdicts are not left fenced.
    await finishDeletionBatch(settlements, { ...options, admissionSignal: undefined })
    for (const item of batch) {
      const verdict = verdicts?.get(item.key)
      if (verdict) {
        if (verdict.status === "failed") result.failed++
        else if (verdict.status === "not_found") result.notFound++
        else result.deleted++
      } else {
        result.failed++
      }
    }
    // Include this joined batch if shutdown lowered the allowance while
    // deletion or settlement was in progress. An increase never replenishes it.
    lowerRemaining()
    remaining = Math.max(0, remaining - batch.length)
    if (options.admissionSignal?.aborted) break
  }
  const finalPins = indexPins(currentPins, options)
  result.deferred += withBookkeepingRead(directoryFor(options), (reader) =>
    reader.all(
      `SELECT r.key,r.generation FROM resources r WHERE r.state IN ('retired','deleting')
       AND NOT EXISTS (SELECT 1 FROM mapping_pins p WHERE p.resource_key=r.key AND (p.generation IS NULL OR p.generation=r.generation))`,
    ).filter((row) => {
      const generations = finalPins.get(String(row.key))
      return !(generations !== undefined && (generations.has(undefined) || generations.has(String(row.generation))))
    }).length)
  return result
}

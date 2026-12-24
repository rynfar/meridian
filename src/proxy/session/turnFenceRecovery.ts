import type { SharedSessionLookupResult } from "../sessionStore"
import type { CrossProcessTurnLease } from "./crossProcessTurnCoordinator"
import type { SessionTurnLease } from "./turnCoordinator"

export const DEFAULT_TURN_FENCE_RETRY_INITIAL_MS = 1_000
export const DEFAULT_TURN_FENCE_RETRY_MAX_MS = 60_000

const MAX_DIAGNOSTIC_DETAIL_LENGTH = 240

export type SessionTurnFenceCause =
  | "priority_rollback_failed"
  | "evict_session_failed"
  | "priority_rollback_exception"
  | "evict_session_exception"
  | "publication_commit_uncertain"

export type SessionTurnFenceCleanupOutcome =
  | { readonly state: "cleaned" | "already_gone" | "superseded" }
  | { readonly state: "still_blocked"; readonly detail: string }

export interface SessionTurnFenceRecord {
  readonly cause: SessionTurnFenceCause
  readonly detail: string
  readonly key?: string
  readonly expectedGeneration?: string
  readonly retryCleanup: () => Promise<SessionTurnFenceCleanupOutcome>
}

export interface TurnFenceDiagnostic {
  readonly cause: SessionTurnFenceCause
  readonly causes: readonly SessionTurnFenceCause[]
  readonly detail: string
  readonly key?: string
  readonly expectedGeneration?: string
}

export interface TurnFenceRecoveryEvent {
  readonly requestId: string
  readonly turnKey: string
  readonly diagnostic: TurnFenceDiagnostic
}

export interface TurnFenceRetryFailureEvent {
  readonly requestId: string
  readonly turnKey: string
  readonly attempt: number
  readonly nextDelayMs: number
  readonly cause: SessionTurnFenceCause
  readonly detail: string
}

export interface TurnFenceRecoverySuccessEvent {
  readonly requestId: string
  readonly turnKey: string
  readonly attempts: number
  readonly outcomes: readonly string[]
}

export interface TurnFenceRecoveryOptions {
  readonly initialDelayMs?: number
  readonly maxDelayMs?: number
  readonly onFenced?: (event: TurnFenceRecoveryEvent) => void
  readonly onRetryFailed?: (event: TurnFenceRetryFailureEvent) => void
  readonly onRecovered?: (event: TurnFenceRecoverySuccessEvent) => void
  readonly onCrossProcessReleaseFailed?: (event: { readonly requestId: string; readonly turnKey: string; readonly error: string }) => void
}

interface ActiveFence {
  readonly requestId: string
  readonly turnKey: string
  readonly sessionTurnLease?: SessionTurnLease
  readonly crossProcessTurnLease?: CrossProcessTurnLease
  readonly pending: SessionTurnFenceRecord[]
  readonly outcomes: string[]
  timer?: ReturnType<typeof setTimeout>
  lastLoggedDetail?: string
  resolved: boolean
}

function positiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive finite number`)
  }
  return value
}

/** Collapse newlines and cap length so diagnostic log lines stay concise and single-line. */
export function sanitizeFenceDetail(detail: string): string {
  const collapsed = detail.replace(/\s+/g, " ").trim()
  if (!collapsed) return "unspecified error"
  if (collapsed.length <= MAX_DIAGNOSTIC_DETAIL_LENGTH) return collapsed
  return `${collapsed.slice(0, MAX_DIAGNOSTIC_DETAIL_LENGTH - 3)}...`
}

/** Bounded exponential backoff delay; repeats maxDelayMs until recovery succeeds or shutdown aborts it. */
export function computeTurnFenceRetryDelayMs(
  attempt: number,
  initialDelayMs: number,
  maxDelayMs: number,
): number {
  const exponent = Math.min(Math.max(0, attempt), 30)
  return Math.min(maxDelayMs, initialDelayMs * (2 ** exponent))
}

export function formatTurnFenceDiagnostic(records: readonly SessionTurnFenceRecord[]): TurnFenceDiagnostic {
  const primary = records[0]!
  const causes = [...new Set(records.map((record) => record.cause))]
  const detail = sanitizeFenceDetail(primary.detail)
  return {
    cause: primary.cause,
    causes,
    detail,
    ...(primary.key ? { key: primary.key } : {}),
    ...(primary.expectedGeneration ? { expectedGeneration: primary.expectedGeneration } : {}),
  }
}

/**
 * Determine whether a failed eviction/rollback can be released safely based on
 * an authoritative store lookup. Only a missing row or a different generation
 * allows release; matching rows and read errors keep the fence held.
 */
export function classifyMappingCleanupState(
  lookup: SharedSessionLookupResult,
  expectedGeneration?: string,
): SessionTurnFenceCleanupOutcome {
  if (lookup.status === "missing") {
    if (!lookup.existing) return { state: "already_gone" }
    if (expectedGeneration !== undefined && lookup.generation !== expectedGeneration) {
      return { state: "superseded" }
    }
    return {
      state: "still_blocked",
      detail: expectedGeneration !== undefined
        ? `legacy mapping still present at expected generation ${expectedGeneration}`
        : "legacy mapping still present",
    }
  }
  if (lookup.status === "found") {
    if (expectedGeneration !== undefined && lookup.generation !== expectedGeneration) {
      return { state: "superseded" }
    }
    return {
      state: "still_blocked",
      detail: expectedGeneration !== undefined
        ? `mapping still present at expected generation ${expectedGeneration}`
        : "mapping still present",
    }
  }
  return {
    state: "still_blocked",
    detail: `store lookup failed: ${sanitizeFenceDetail(lookup.error.message)}`,
  }
}

export function describeMappingCleanupMismatch(
  lookup: SharedSessionLookupResult,
  expectedGeneration?: string,
): string {
  if (lookup.status === "missing") {
    if (!lookup.existing) return "mapping absent"
    return `legacy mapping present (expected=${expectedGeneration ?? "any"}, actual=${lookup.generation})`
  }
  if (lookup.status === "found") {
    if (expectedGeneration !== undefined && lookup.generation !== expectedGeneration) {
      return `expected generation mismatch (expected=${expectedGeneration}, actual=${lookup.generation})`
    }
    return `mapping still present at expected generation ${lookup.generation}`
  }
  return `store lookup failed: ${sanitizeFenceDetail(lookup.error.message)}`
}

/**
 * Owns fenced session turns and their bounded exponential-backoff cleanup loops.
 *
 * A fenced turn keeps both its in-process and cross-process leases continuously
 * held until every recorded mandatory durable cleanup either succeeds or
 * verifies the mapping is already gone or safely superseded. Shutdown cancels
 * future retry timers, stops cross-process heartbeats without releasing locks,
 * and joins any retry attempt currently in flight.
 */
export class TurnFenceRecoveryRegistry {
  private readonly initialDelayMs: number
  private readonly maxDelayMs: number
  private readonly options: TurnFenceRecoveryOptions
  private readonly active = new Set<ActiveFence>()
  private readonly inFlight = new Set<Promise<void>>()
  private closed = false
  private closePromise: Promise<void> | undefined

  constructor(options: TurnFenceRecoveryOptions = {}) {
    this.initialDelayMs = positiveFinite(
      options.initialDelayMs ?? DEFAULT_TURN_FENCE_RETRY_INITIAL_MS,
      "initialDelayMs",
    )
    this.maxDelayMs = Math.max(
      this.initialDelayMs,
      positiveFinite(options.maxDelayMs ?? DEFAULT_TURN_FENCE_RETRY_MAX_MS, "maxDelayMs"),
    )
    this.options = options
  }

  get activeCount(): number {
    return this.active.size
  }

  retain(params: {
    readonly requestId: string
    readonly turnKey: string
    readonly records: readonly SessionTurnFenceRecord[]
    readonly sessionTurnLease?: SessionTurnLease
    readonly crossProcessTurnLease?: CrossProcessTurnLease
  }): void {
    if (params.records.length === 0) return
    const diagnostic = formatTurnFenceDiagnostic(params.records)
    // Fence synchronously before returning so queued waiters and new requests
    // fail fast with 409 instead of hanging behind the held lease.
    params.sessionTurnLease?.fence(diagnostic.cause)
    this.options.onFenced?.({
      requestId: params.requestId,
      turnKey: params.turnKey,
      diagnostic,
    })

    if (this.closed) {
      params.crossProcessTurnLease?.stopHeartbeat?.()
      return
    }

    const entry: ActiveFence = {
      requestId: params.requestId,
      turnKey: params.turnKey,
      sessionTurnLease: params.sessionTurnLease,
      crossProcessTurnLease: params.crossProcessTurnLease,
      pending: [...params.records],
      outcomes: [],
      resolved: false,
    }
    this.active.add(entry)
    this.scheduleRetry(entry, 0)
  }

  close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    for (const entry of this.active) {
      if (entry.timer) {
        clearTimeout(entry.timer)
        entry.timer = undefined
      }
      // Stop the heartbeat timer without releasing the lock or dropping its
      // live token so nothing can resume unsafely while cleanup has not run.
      entry.crossProcessTurnLease?.stopHeartbeat?.()
    }
    this.closePromise = Promise.allSettled([...this.inFlight]).then(() => undefined)
    return this.closePromise
  }

  private scheduleRetry(entry: ActiveFence, attempt: number): void {
    if (this.closed || entry.resolved) return
    const delayMs = computeTurnFenceRetryDelayMs(attempt, this.initialDelayMs, this.maxDelayMs)
    const timer = setTimeout(() => {
      entry.timer = undefined
      if (this.closed || entry.resolved) return
      const run = this.runAttempt(entry, attempt).finally(() => {
        this.inFlight.delete(run)
      })
      this.inFlight.add(run)
    }, delayMs)
    timer.unref?.()
    entry.timer = timer
  }

  private async runAttempt(entry: ActiveFence, attempt: number): Promise<void> {
    const remaining: SessionTurnFenceRecord[] = []
    let firstFailure: { cause: SessionTurnFenceCause; detail: string } | undefined

    for (const record of entry.pending) {
      let outcome: SessionTurnFenceCleanupOutcome
      try {
        outcome = await record.retryCleanup()
      } catch (error) {
        outcome = {
          state: "still_blocked",
          detail: sanitizeFenceDetail(error instanceof Error ? error.message : String(error)),
        }
      }
      if (outcome.state === "still_blocked") {
        remaining.push(record)
        firstFailure ??= { cause: record.cause, detail: sanitizeFenceDetail(outcome.detail) }
      } else {
        entry.outcomes.push(`${record.cause}:${outcome.state}`)
      }
    }

    entry.pending.length = 0
    entry.pending.push(...remaining)

    if (entry.pending.length === 0) {
      entry.resolved = true
      this.active.delete(entry)
      entry.sessionTurnLease?.release()
      if (entry.crossProcessTurnLease) {
        void entry.crossProcessTurnLease.release().catch((error: unknown) => {
          const message = sanitizeFenceDetail(error instanceof Error ? error.message : String(error))
          this.options.onCrossProcessReleaseFailed?.({
            requestId: entry.requestId,
            turnKey: entry.turnKey,
            error: message,
          })
        })
      }
      this.options.onRecovered?.({
        requestId: entry.requestId,
        turnKey: entry.turnKey,
        attempts: attempt + 1,
        outcomes: [...entry.outcomes],
      })
      return
    }

    const nextDelayMs = computeTurnFenceRetryDelayMs(attempt + 1, this.initialDelayMs, this.maxDelayMs)
    const detail = firstFailure?.detail ?? "cleanup still blocked"
    const cause = firstFailure?.cause ?? entry.pending[0]!.cause
    if (attempt === 0 || detail !== entry.lastLoggedDetail || nextDelayMs >= this.maxDelayMs) {
      entry.lastLoggedDetail = detail
      this.options.onRetryFailed?.({
        requestId: entry.requestId,
        turnKey: entry.turnKey,
        attempt: attempt + 1,
        nextDelayMs,
        cause,
        detail,
      })
    }
    this.scheduleRetry(entry, attempt + 1)
  }
}

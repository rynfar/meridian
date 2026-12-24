import type {
  DurablePriorityAssignment,
  PriorityAssignmentLookupResult,
  PriorityRecoveryStateLookupResult,
  PriorityRollbackMarker,
  SharedSessionLookupResult,
  StoredSession,
} from "../sessionStore"
import type { CrossProcessTurnLease } from "./crossProcessTurnCoordinator"
import type { SessionTurnLease } from "./turnCoordinator"

export const DEFAULT_TURN_FENCE_RETRY_INITIAL_MS = 1_000
export const DEFAULT_TURN_FENCE_RETRY_MAX_MS = 60_000

const SAFE_FENCE_CAUSES = new Set<SessionTurnFenceCause>([
  "priority_rollback_failed",
  "evict_session_failed",
  "priority_rollback_exception",
  "evict_session_exception",
  "publication_commit_uncertain",
])

const SAFE_ERROR_CLASSES = new Set<string>([
  "Error",
  "TypeError",
  "RangeError",
  "AggregateError",
  "AbortError",
  "TimeoutError",
  "SessionLifecycleError",
  "SessionLifecycleLockError",
  "SessionLifecycleCorruptError",
  "SessionLifecycleBacklogError",
  "SessionLifecycleQueueCapacityError",
  "SessionLifecycleQueueStalledError",
  "SessionLifecycleReentrancyError",
  "SessionLifecycleOperationUnavailableError",
  "SessionTurnFencedError",
  "SessionStoreLockTimeoutError",
  "CrossProcessTurnAcquireTimeoutError",
  "CrossProcessTurnOwnershipError",
  "BookkeepingError",
  "BookkeepingBusyError",
  "BookkeepingGuardBusyError",
  "BookkeepingCommitUncertainError",
  "BookkeepingMaintenanceRequiredError",
  "BookkeepingFormatError",
  "BookkeepingTextParameterError",
  "BookkeepingAdmissionSeamError",
  "BookkeepingOwnerMismatchError",
  "SQLiteError",
  "LibsqlError",
])

const SAFE_ERROR_CODES = new Set<string>([
  "SQLITE_BUSY",
  "SQLITE_BUSY_RECOVERY",
  "SQLITE_BUSY_SNAPSHOT",
  "SQLITE_LOCKED",
  "SQLITE_LOCKED_SHAREDCACHE",
  "SQLITE_IOERR",
  "SQLITE_IOERR_READ",
  "SQLITE_IOERR_WRITE",
  "SQLITE_IOERR_FSYNC",
  "SQLITE_IOERR_LOCK",
  "SQLITE_IOERR_CLOSE",
  "SQLITE_IOERR_TRUNCATE",
  "SQLITE_IOERR_ACCESS",
  "SQLITE_FULL",
  "SQLITE_CORRUPT",
  "SQLITE_CANTOPEN",
  "SQLITE_READONLY",
  "SQLITE_READONLY_RECOVERY",
  "SQLITE_CONSTRAINT",
  "SQLITE_NOMEM",
  "SQLITE_ABORT",
  "SQLITE_PERM",
  "SQLITE_NOTADB",
  "SQLITE_PROTOCOL",
  "SQLITE_ERROR",
  "ERR_SQLITE_ERROR",
  "ERR_STREAM_DESTROYED",
  "ENOENT",
  "EACCES",
  "EPERM",
  "ENOSPC",
  "EBUSY",
  "ETIMEDOUT",
  "EAGAIN",
  "EIO",
  "EROFS",
  "EXDEV",
  "EMFILE",
  "ENFILE",
  "ENOTEMPTY",
  "EISDIR",
  "ENOTDIR",
  "EEXIST",
  "EPIPE",
])

export type SafeFenceReasonTag =
  | "unknown_error"
  | "unspecified_error"
  | "cleanup_still_blocked"
  | "mapping_absent"
  | "mapping_still_present"
  | "legacy_mapping_still_present"
  | "same_transcript_generation_changed"
  | "expected_generation_mismatch"
  | "missing_session_key"
  | "store_lookup_failed"
  | "publication_commit_uncertain"
  | "missing_priority_rollback_snapshot"
  | "priority_rollback_protected"
  | "priority_rollback_marker_present"
  | "priority_attempt_pending"
  | "priority_attempt_foreign_owner"
  | "priority_assignment_still_published"
  | "priority_assignment_points_to_poisoned_mapping"
  | "priority_recovery_incomplete"
  | "rollback_transcript_identity_unavailable"

const SAFE_REASON_TAGS = new Set<string>([
  "unknown_error",
  "unspecified_error",
  "cleanup_still_blocked",
  "mapping_absent",
  "mapping_still_present",
  "legacy_mapping_still_present",
  "same_transcript_generation_changed",
  "expected_generation_mismatch",
  "missing_session_key",
  "store_lookup_failed",
  "publication_commit_uncertain",
  "missing_priority_rollback_snapshot",
  "priority_rollback_protected",
  "priority_rollback_marker_present",
  "priority_attempt_pending",
  "priority_attempt_foreign_owner",
  "priority_assignment_still_published",
  "priority_assignment_points_to_poisoned_mapping",
  "priority_recovery_incomplete",
  "rollback_transcript_identity_unavailable",
])

const CLASSIFIED_ERROR_PATTERN = /^([A-Za-z][A-Za-z0-9]*)(?:\(([A-Z0-9_]+)\))?$/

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

function extractSafeErrorCode(error: unknown, depth = 0): string | undefined {
  if (depth > 3 || error === null || typeof error !== "object") return undefined
  const candidate = error as { code?: unknown; cause?: unknown; errors?: unknown }
  if (typeof candidate.code === "string" && SAFE_ERROR_CODES.has(candidate.code)) {
    return candidate.code
  }
  const fromCause = extractSafeErrorCode(candidate.cause, depth + 1)
  if (fromCause) return fromCause
  if (Array.isArray(candidate.errors)) {
    for (const nested of candidate.errors.slice(0, 3)) {
      const fromNested = extractSafeErrorCode(nested, depth + 1)
      if (fromNested) return fromNested
    }
  }
  return undefined
}

function isSafeClassifiedError(value: string): boolean {
  const match = CLASSIFIED_ERROR_PATTERN.exec(value)
  if (!match) return false
  const [, className, code] = match
  if (!className || !SAFE_ERROR_CLASSES.has(className)) return false
  if (code !== undefined && !SAFE_ERROR_CODES.has(code)) return false
  return true
}

/** Validate a fence cause against the closed union before logging or returning HTTP 409. */
export function sanitizeFenceCause(cause: string): SessionTurnFenceCause | "unknown_error" {
  return SAFE_FENCE_CAUSES.has(cause as SessionTurnFenceCause)
    ? (cause as SessionTurnFenceCause)
    : "unknown_error"
}

/**
 * Classify an arbitrary thrown value into a strictly allowlisted error class
 * name and optional OS/SQLite code. Raw error messages, paths, tokens, and
 * non-Error strings are never emitted.
 */
export function classifyFenceError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown_error"
  const ctorName = error.constructor?.name
  const className = typeof ctorName === "string" && SAFE_ERROR_CLASSES.has(ctorName)
    ? ctorName
    : SAFE_ERROR_CLASSES.has(error.name)
      ? error.name
      : "Error"
  const code = extractSafeErrorCode(error)
  return code ? `${className}(${code})` : className
}

export function formatFenceErrorDetail(tag: SafeFenceReasonTag, error: unknown): string {
  return `${tag}:${classifyFenceError(error)}`
}

/** Enforce the controlled allowlist of reason tags and classified error codes. */
export function sanitizeFenceDetail(detail: string): string {
  const trimmed = detail.trim()
  if (SAFE_REASON_TAGS.has(trimmed)) return trimmed
  if (isSafeClassifiedError(trimmed)) return trimmed
  const colon = trimmed.indexOf(":")
  if (colon > 0) {
    const tag = trimmed.slice(0, colon)
    const classified = trimmed.slice(colon + 1)
    if (SAFE_REASON_TAGS.has(tag) && isSafeClassifiedError(classified)) {
      return `${tag}:${classified}`
    }
    if (SAFE_REASON_TAGS.has(tag) && classified === "unknown_error") {
      return `${tag}:unknown_error`
    }
  }
  return "unknown_error"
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

export interface PriorityCleanupExpectation {
  readonly key: string
  readonly routeKey: string
  readonly attemptOwnerToken: string
  readonly publishedMappingGeneration?: string
  readonly poisonedClaudeSessionId?: string
  readonly publishedAssignmentGeneration?: string
  readonly publishedTurnDigest?: string
  readonly publishedTurnIssuedAt?: number
  readonly previousMapping: StoredSession | null
  readonly previousAssignment: DurablePriorityAssignment | null
  readonly previousRollbackClaudeSessionId?: string
  readonly expectedRestoredRollbackMarker?: PriorityRollbackMarker | null
}

function sameRollbackMarker(
  left: PriorityRollbackMarker | null | undefined,
  right: PriorityRollbackMarker | null | undefined,
): boolean {
  if (!left || !right) return !left && !right
  return left.mappingKey === right.mappingKey && left.mappingGeneration === right.mappingGeneration
}

function matchesPreviousAssignmentIdentity(
  actual: DurablePriorityAssignment,
  previous: DurablePriorityAssignment | null,
): boolean {
  if (!previous) return false
  return actual.profileId === previous.profileId
    && actual.lastHumanTurnDigest === previous.lastHumanTurnDigest
    && actual.lastHumanTurnIssuedAt === previous.lastHumanTurnIssuedAt
    && actual.mappingKey === previous.mappingKey
}

function matchesPublishedTurn(
  actual: DurablePriorityAssignment,
  expectation: PriorityCleanupExpectation,
): boolean {
  return actual.mappingKey === expectation.key
    && expectation.publishedTurnDigest !== undefined
    && expectation.publishedTurnIssuedAt !== undefined
    && actual.lastHumanTurnDigest === expectation.publishedTurnDigest
    && actual.lastHumanTurnIssuedAt === expectation.publishedTurnIssuedAt
}

function isStillPublishedAssignment(
  lookup: Extract<PriorityAssignmentLookupResult, { status: "found" }>,
  expectation: PriorityCleanupExpectation,
): boolean {
  if (
    expectation.publishedAssignmentGeneration !== undefined
    && lookup.generation === expectation.publishedAssignmentGeneration
  ) {
    return true
  }
  const actual = lookup.assignment
  return actual.mappingKey === expectation.key
    && expectation.publishedMappingGeneration !== undefined
    && actual.mappingGeneration === expectation.publishedMappingGeneration
}

/**
 * Determine whether a failed eviction/rollback can be released safely based on
 * an authoritative store lookup. Only a missing row or a genuinely distinct
 * SDK transcript (`claudeSessionId !== poisonedClaudeSessionId`) allows
 * release; generation bumps on the same transcript, unknown transcript
 * identities, and read errors keep the fence held.
 */
export function classifyMappingCleanupState(
  lookup: SharedSessionLookupResult,
  expectedGeneration?: string,
  poisonedClaudeSessionId?: string,
): SessionTurnFenceCleanupOutcome {
  if (lookup.status === "missing") {
    if (!lookup.existing) return { state: "already_gone" }
    if (poisonedClaudeSessionId !== undefined && lookup.existing.claudeSessionId !== poisonedClaudeSessionId) {
      return { state: "superseded" }
    }
    return {
      state: "still_blocked",
      detail: poisonedClaudeSessionId !== undefined && expectedGeneration !== undefined && lookup.generation !== expectedGeneration
        ? "same_transcript_generation_changed"
        : "legacy_mapping_still_present",
    }
  }
  if (lookup.status === "found") {
    if (poisonedClaudeSessionId !== undefined && lookup.session.claudeSessionId !== poisonedClaudeSessionId) {
      return { state: "superseded" }
    }
    return {
      state: "still_blocked",
      detail: poisonedClaudeSessionId !== undefined && expectedGeneration !== undefined && lookup.generation !== expectedGeneration
        ? "same_transcript_generation_changed"
        : "mapping_still_present",
    }
  }
  return {
    state: "still_blocked",
    detail: formatFenceErrorDetail("store_lookup_failed", lookup.error),
  }
}

/**
 * Authoritatively classify ALL affected durable priority records together:
 * mapping, rollback mapping (when distinct), priority assignment, rollback
 * protection marker, and pending attempt. Every record must be absent,
 * restored, or safely superseded before a priority fence may release.
 */
export function classifyPriorityCleanupState(
  recoveryState: PriorityRecoveryStateLookupResult,
  expectation: PriorityCleanupExpectation,
): SessionTurnFenceCleanupOutcome {
  if (recoveryState.status === "error") {
    return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", recoveryState.error) }
  }
  if (recoveryState.mapping.status === "error") {
    return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", recoveryState.mapping.error) }
  }
  if (recoveryState.assignment.status === "error") {
    return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", recoveryState.assignment.error) }
  }
  if (recoveryState.rollbackMapping?.status === "error") {
    return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", recoveryState.rollbackMapping.error) }
  }

  const mappingOutcome = classifyMappingCleanupState(
    recoveryState.mapping,
    expectation.publishedMappingGeneration,
    expectation.poisonedClaudeSessionId,
  )
  if (mappingOutcome.state === "still_blocked") {
    return mappingOutcome
  }

  let assignmentState: "already_gone" | "restored" | "superseded"
  if (recoveryState.assignment.status === "missing") {
    assignmentState = "already_gone"
  } else {
    if (isStillPublishedAssignment(recoveryState.assignment, expectation)) {
      return { state: "still_blocked", detail: "priority_assignment_still_published" }
    }
    const actual = recoveryState.assignment.assignment
    const previous = expectation.previousAssignment
    if (previous && matchesPreviousAssignmentIdentity(actual, previous)) {
      if (previous.mappingKey !== expectation.key) {
        if (actual.mappingGeneration !== previous.mappingGeneration) {
          return { state: "still_blocked", detail: "expected_generation_mismatch" }
        }
        const rollbackMapping = recoveryState.rollbackMapping
        if (!rollbackMapping) {
          return { state: "still_blocked", detail: "priority_recovery_incomplete" }
        }
        if (rollbackMapping.status === "missing") {
          return {
            state: "still_blocked",
            detail: rollbackMapping.existing ? "legacy_mapping_still_present" : "mapping_absent",
          }
        }
        if (
          rollbackMapping.generation === undefined
          || rollbackMapping.generation !== previous.mappingGeneration
        ) {
          return { state: "still_blocked", detail: "expected_generation_mismatch" }
        }
        if (expectation.previousRollbackClaudeSessionId === undefined) {
          return { state: "still_blocked", detail: "rollback_transcript_identity_unavailable" }
        }
        if (rollbackMapping.session.claudeSessionId !== expectation.previousRollbackClaudeSessionId) {
          return { state: "still_blocked", detail: "expected_generation_mismatch" }
        }
        assignmentState = "restored"
      } else {
        const restoredSameKeyMapping =
          recoveryState.mapping.status === "found"
          && recoveryState.mapping.generation !== undefined
          && recoveryState.mapping.generation === actual.mappingGeneration
          && expectation.previousMapping !== null
          && recoveryState.mapping.session.claudeSessionId === expectation.previousMapping.claudeSessionId
        if (!restoredSameKeyMapping) {
          return {
            state: "still_blocked",
            detail: matchesPublishedTurn(actual, expectation)
              ? "priority_assignment_still_published"
              : recoveryState.mapping.status === "missing"
                ? (recoveryState.mapping.existing ? "legacy_mapping_still_present" : "mapping_absent")
                : "expected_generation_mismatch",
          }
        }
        assignmentState = "restored"
      }
    } else if (matchesPublishedTurn(actual, expectation)) {
      return { state: "still_blocked", detail: "priority_assignment_still_published" }
    } else {
      assignmentState = "superseded"
    }
  }

  if (recoveryState.mappingRollbackProtected) {
    return { state: "still_blocked", detail: "priority_rollback_protected" }
  }
  if (recoveryState.rollbackMarker !== null) {
    const markerMatchesExpectedRestored = expectation.expectedRestoredRollbackMarker !== undefined
      && sameRollbackMarker(recoveryState.rollbackMarker, expectation.expectedRestoredRollbackMarker)
    const markerOwnedByDistinctNewerTurn = assignmentState === "superseded"
      && recoveryState.rollbackMarker.mappingKey !== expectation.key
      && recoveryState.rollbackMarker.mappingKey !== expectation.previousAssignment?.mappingKey
    if (!markerMatchesExpectedRestored && !markerOwnedByDistinctNewerTurn) {
      return { state: "still_blocked", detail: "priority_rollback_marker_present" }
    }
  }

  const attempt = recoveryState.assignment.attempt
  if (attempt?.ownerToken === expectation.attemptOwnerToken) {
    return { state: "still_blocked", detail: "priority_attempt_pending" }
  }
  if (attempt?.ownerToken !== null && attempt?.ownerToken !== undefined) {
    if (assignmentState !== "superseded") {
      return { state: "still_blocked", detail: "priority_attempt_foreign_owner" }
    }
  }

  return {
    state: mappingOutcome.state === "already_gone" && assignmentState === "already_gone"
      ? "already_gone"
      : "superseded",
  }
}

export function describeMappingCleanupMismatch(
  lookup: SharedSessionLookupResult,
  expectedGeneration?: string,
  poisonedClaudeSessionId?: string,
): string {
  if (lookup.status === "missing") {
    if (!lookup.existing) return "mapping_absent"
    if (poisonedClaudeSessionId !== undefined && lookup.existing.claudeSessionId !== poisonedClaudeSessionId) {
      return "expected_generation_mismatch"
    }
    if (poisonedClaudeSessionId !== undefined && expectedGeneration !== undefined && lookup.generation !== expectedGeneration) {
      return "same_transcript_generation_changed"
    }
    return "legacy_mapping_still_present"
  }
  if (lookup.status === "found") {
    if (poisonedClaudeSessionId !== undefined && lookup.session.claudeSessionId !== poisonedClaudeSessionId) {
      return "expected_generation_mismatch"
    }
    if (poisonedClaudeSessionId !== undefined && expectedGeneration !== undefined && lookup.generation !== expectedGeneration) {
      return "same_transcript_generation_changed"
    }
    return "mapping_still_present"
  }
  return formatFenceErrorDetail("store_lookup_failed", lookup.error)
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
          detail: classifyFenceError(error),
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
          this.options.onCrossProcessReleaseFailed?.({
            requestId: entry.requestId,
            turnKey: entry.turnKey,
            error: classifyFenceError(error),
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
    const detail = firstFailure?.detail ?? "cleanup_still_blocked"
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

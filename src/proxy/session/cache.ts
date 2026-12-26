/**
 * Session cache management.
 *
 * Manages in-memory LRU caches for session and fingerprint lookups,
 * coordinates with the shared file store for cross-proxy session resume.
 */

import { mapStoreMutation } from "./storeMutationResult"
import { LRUMap } from "../../utils/lruMap"
import { diagnosticLog } from "../../telemetry"
import {
  lookupSharedSession,
  lookupSharedSessionResult,
  lookupSharedSessionByClaudeIdResult,
  storeSharedSession,
  storeSharedSessionAndPriorityAssignment,
  rollbackSharedSessionAndPriorityAssignment,
  recoverPriorityPublicationRollback,
  finalizeSharedSessionAndPriorityAssignment,
  clearSharedSessions,
  evictSharedSession,
  getSessionStoreDir,
  type DurablePriorityAssignment,
  type PriorityAssignmentGeneration,
  type StoredSession,
  type StoredSessionGeneration,
} from "../sessionStore"
import { activeStoreBackend } from "./bookkeeping/storeBackend"
import { connectionFor } from "./bookkeeping/connection"
import { withStoreRead, withStoreWrite } from "./bookkeeping/storeScope"
import { withBookkeepingWriteAsync } from "./bookkeeping/transaction"
import { getConversationFingerprint } from "./fingerprint"
import {
  computeLineageHash,
  formatLineageMismatch,
  computeMessageBlockHashes,
  computeMessageHashes,
  verifyLineage,
  type SessionState,
  type TokenUsage,
  type LineageResult,
} from "./lineage"
import {
  markableSource,
  recordStillMarks,
  type InterruptedSessionSource,
  type InterruptedTurn,
  type InterruptedTurnRecord,
} from "./interruptedTurn"

export type { InterruptedSessionSource }

export interface PrioritySessionPublication {
  readonly routeKey: string
  readonly profileId: string
  readonly lastHumanTurnDigest: string
  readonly lastHumanTurnIssuedAt: number
  /** Exact durable pre-SDK attempt claim. */
  readonly attemptOwnerToken: string
  expectedAssignmentGeneration: PriorityAssignmentGeneration
  rollback?: {
    readonly key: string
    readonly previousMapping: StoredSession | null
    readonly previousAssignment: DurablePriorityAssignment | null
    publishedMappingGeneration: StoredSessionGeneration
    publishedAssignmentGeneration: PriorityAssignmentGeneration
    publishedClaudeSessionId: string
  }
}

// --- Cache setup ---

const DEFAULT_MAX_SESSIONS = 1000

export function getMaxSessionsLimit(): number {
  const raw = process.env.MERIDIAN_MAX_SESSIONS ?? process.env.CLAUDE_PROXY_MAX_SESSIONS
  if (!raw) return DEFAULT_MAX_SESSIONS

  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(`[PROXY] Invalid MERIDIAN_MAX_SESSIONS value "${raw}"; using default ${DEFAULT_MAX_SESSIONS}`)
    return DEFAULT_MAX_SESSIONS
  }

  return parsed
}

function removeFingerprintEntriesByClaudeSessionId(claudeSessionId: string): void {
  for (const [key, state] of fingerprintCache.entries()) {
    if (state.claudeSessionId === claudeSessionId) {
      fingerprintCache.delete(key)
    }
  }
}

function removeSessionEntriesByClaudeSessionId(claudeSessionId: string): void {
  for (const [key, state] of sessionCache.entries()) {
    if (state.claudeSessionId === claudeSessionId) {
      sessionCache.delete(key)
    }
  }
}

function createSessionCache(maxSize: number) {
  return new LRUMap<string, SessionState>(maxSize, (_key, evictedState) => {
    removeFingerprintEntriesByClaudeSessionId(evictedState.claudeSessionId)
  })
}

function createFingerprintCache(maxSize: number) {
  return new LRUMap<string, SessionState>(maxSize, (_key, evictedState) => {
    removeSessionEntriesByClaudeSessionId(evictedState.claudeSessionId)
  })
}

// Read limit once at module load — no hot-reload in createProxyServer to avoid
// silently dropping all sessions mid-operation. clearSessionCache() re-reads the
// env var so tests can override the limit.
let activeMaxSessions = getMaxSessionsLimit()
let sessionCache = createSessionCache(activeMaxSessions)
let fingerprintCache = createFingerprintCache(activeMaxSessions)
let cacheEpoch = 0

/**
 * Interrupted turns this process kept, by durable mapping key. The store keeps
 * such a mapping with its SDK reuse proof withheld, which every reader treats
 * as a replay; only this record, bound to the exact generation it wrote, lets
 * the next request here restore the proof after the interrupted-turn check.
 * Process memory on purpose: a restart or another process finds no record and
 * replays. See the session spec, *Interrupted turns*.
 */
let interruptedTurns = new LRUMap<string, InterruptedTurnRecord>(activeMaxSessions)

function isSessionStoreTransactionActive(): boolean {
  return !!activeStoreBackend() && connectionFor(getSessionStoreDir()).scope !== undefined
}

function afterSessionStoreCommit(effect: () => void): void {
  const scope = activeStoreBackend() ? connectionFor(getSessionStoreDir()).scope : undefined
  if (scope === "write") {
    // Join the engine's existing scope; never open another transaction.
    withStoreWrite(getSessionStoreDir(), tx => { tx.afterCommit(effect) })
  } else if (scope !== "read") {
    effect()
  }
}

function afterSessionCacheCommit(effect: () => void, epoch = cacheEpoch): void {
  afterSessionStoreCommit(() => {
    if (epoch === cacheEpoch) effect()
  })
}

function lookupSharedSessionForCache(key: string): ReturnType<typeof lookupSharedSessionResult> {
  // Address the engine before the store's degraded-read catch. Its own read joins this
  // scope, so a foreign publication cannot turn into LRU authority.
  return activeStoreBackend()
    ? withStoreRead(getSessionStoreDir(), () => lookupSharedSessionResult(key))
    : lookupSharedSessionResult(key)
}

/** Reset memory immediately; await ordered, best-effort durable cleanup before relying on its result.
 * Re-reads MERIDIAN_MAX_SESSIONS / CLAUDE_PROXY_MAX_SESSIONS so tests can override the limit. */
export async function clearSessionCache(): Promise<void> {
  cacheEpoch++
  const configuredLimit = getMaxSessionsLimit()
  const clearMemory = () => {
    sessionCache.clear()
    fingerprintCache.clear()
    interruptedTurns.clear()
  }
  if (configuredLimit !== activeMaxSessions) {
    activeMaxSessions = configuredLimit
    sessionCache = createSessionCache(activeMaxSessions)
    fingerprintCache = createFingerprintCache(activeMaxSessions)
    interruptedTurns = new LRUMap<string, InterruptedTurnRecord>(activeMaxSessions)
  } else {
    clearMemory()
  }
  try {
    if (!activeStoreBackend()) {
      await clearSharedSessions(clearMemory)
      return
    }
    const directory = getSessionStoreDir()
    const clearDurable = () => {
      // Earlier FIFO writers or reads may have repopulated memory while admission waited.
      // Clear at COMMIT, before any later publication; never in an await continuation.
      clearSharedSessions(clearMemory)
    }
    if (isSessionStoreTransactionActive()) {
      // Internal synchronous callers join their existing scope. Its COMMIT or
      // rollback finishes before a consumer can observe this promise settling.
      clearDurable()
    } else {
      await withBookkeepingWriteAsync(directory, { scope: "store" }, clearDurable)
    }
  } catch {
    return // Preserve the exported cleanup's existing best-effort error policy.
  }
}

/** Evict a stale session from all caches and the shared store.
 *  Used when a resume/undo fails because the upstream Claude session is gone. */
export function evictSession(
  sessionId: string | undefined,
  workingDirectory?: string,
  messages?: Array<{ role: string; content: any }>,
  expectedGeneration?: StoredSessionGeneration,
): boolean | Promise<boolean> {
  const epoch = cacheEpoch
  if (sessionId) {
    const invalidate = () => {
      const cached = sessionCache.get(sessionId)
      if (cached) {
        removeFingerprintEntriesByClaudeSessionId(cached.claudeSessionId)
        sessionCache.delete(sessionId)
      }
    }
    const sql = !!activeStoreBackend()
    if (!sql) invalidate()
    // Store failures are safety-significant: callers must not release a turn
    // after claiming cleanup succeeded while the durable mapping remains.
    // Header-keyed and fingerprint-keyed conversations are independent durable
    // keys. Never apply one key's generation token to the other key.
    return mapStoreMutation(evictSharedSession(sessionId, expectedGeneration), evicted => {
      if (evicted) afterSessionCacheCommit(invalidate, epoch)
      if (evicted) afterSessionCacheCommit(() => { interruptedTurns.delete(sessionId) }, epoch)
      return evicted
    })
  }
  if (messages) {
    const fp = getConversationFingerprint(messages, workingDirectory)
    if (fp) {
      const invalidate = () => {
        const cached = fingerprintCache.get(fp)
        if (cached) {
          removeSessionEntriesByClaudeSessionId(cached.claudeSessionId)
          fingerprintCache.delete(fp)
        }
      }
      const sql = !!activeStoreBackend()
      if (!sql) invalidate()
      return mapStoreMutation(evictSharedSession(fp, expectedGeneration), evicted => {
        if (evicted) afterSessionCacheCommit(invalidate, epoch)
        if (evicted) afterSessionCacheCommit(() => { interruptedTurns.delete(fp) }, epoch)
        return evicted
      })
    }
  }
  return false
}

// --- Session operations ---

/** Refresh lastAccess on a verified session so LRU eviction reflects actual usage */
function touchSession(state: SessionState): SessionState {
  state.lastAccess = Date.now()
  return state
}

function stateFromSharedSession(
  shared: NonNullable<ReturnType<typeof lookupSharedSession>>,
): SessionState {
  return {
    claudeSessionId: shared.claudeSessionId,
    lastAccess: Date.now(),
    messageCount: shared.messageCount || 0,
    lineageHash: shared.lineageHash || "",
    clientLineageHash: shared.clientLineageHash,
    resumeContextHash: shared.resumeContextHash,
    messageHashes: shared.messageHashes,
    messageBlockHashes: shared.messageBlockHashes,
    sdkMessageUuids: shared.sdkMessageUuids,
    passthroughToolCallAssistantUuid: shared.passthroughToolCallAssistantUuid,
    passthroughToolCallIds: shared.passthroughToolCallIds,
    contextUsage: shared.contextUsage,
    currentTranscript: shared.currentTranscript,
    previousTranscript: shared.previousTranscript,
  }
}

/** Drop rollback authority only after the response terminal is irrevocable. */
export function finalizePrioritySessionPublication(
  publication: PrioritySessionPublication,
  beforePublish?: () => void,
): boolean | Promise<boolean> {
  const rollback = publication.rollback
  if (!rollback) return true
  return mapStoreMutation(finalizeSharedSessionAndPriorityAssignment({
    key: rollback.key,
    routeKey: publication.routeKey,
    expectedMappingGeneration: rollback.publishedMappingGeneration,
    expectedAssignmentGeneration: rollback.publishedAssignmentGeneration,
    rollbackMappingKey: rollback.previousAssignment?.mappingKey === rollback.key
      ? undefined
      : rollback.previousAssignment?.mappingKey,
    attemptOwnerToken: publication.attemptOwnerToken,
  }, beforePublish), finalized => {
    if (!finalized) return false
    afterSessionStoreCommit(() => { publication.rollback = undefined })
    return true
  })
}

/** Revoke a late atomic route+mapping publication and restore pre-request authority. */
export function rollbackPrioritySessionPublication(
  sessionId: string | undefined,
  messages: Array<{ role: string; content: unknown }>,
  workingDirectory: string | undefined,
  publication: PrioritySessionPublication,
): StoredSessionGeneration | false | Promise<StoredSessionGeneration | false> {
  const epoch = cacheEpoch
  const rollback = publication.rollback
  if (!rollback) return false
  const fingerprint = !sessionId ? getConversationFingerprint(messages, workingDirectory) : null
  return mapStoreMutation(rollbackSharedSessionAndPriorityAssignment({
    key: rollback.key,
    routeKey: publication.routeKey,
    expectedMappingGeneration: rollback.publishedMappingGeneration,
    expectedAssignmentGeneration: rollback.publishedAssignmentGeneration,
    previousMapping: rollback.previousMapping,
    previousAssignment: rollback.previousAssignment,
    attemptOwnerToken: publication.attemptOwnerToken,
  }), restored => {
    if (!restored) return false

    afterSessionStoreCommit(() => {
      publication.expectedAssignmentGeneration = restored.assignmentGeneration
      publication.rollback = undefined
    })
    afterSessionCacheCommit(() => {
      if (sessionId) {
        if (restored.restoredMapping) sessionCache.set(sessionId, stateFromSharedSession(restored.restoredMapping))
        else sessionCache.delete(sessionId)
      } else if (fingerprint) {
        if (restored.restoredMapping) fingerprintCache.set(fingerprint, stateFromSharedSession(restored.restoredMapping))
        else fingerprintCache.delete(fingerprint)
      }
    }, epoch)
    return restored.mappingGeneration
  })
}

/**
 * Atomically recover a fenced priority publication (failed rollback or landed
 * uncertain commit), restoring mapping + assignment + rollback marker and
 * blocking any still-pending attempt owned by `attemptOwnerToken`.
 */
export function recoverPrioritySessionPublicationRollback(
  sessionId: string | undefined,
  messages: Array<{ role: string; content: unknown }>,
  workingDirectory: string | undefined,
  target: {
    readonly key: string
    readonly routeKey: string
    readonly expectedMappingGeneration: StoredSessionGeneration
    readonly expectedAssignmentGeneration: PriorityAssignmentGeneration
    readonly previousMapping: StoredSession | null
    readonly previousAssignment: DurablePriorityAssignment | null
    readonly attemptOwnerToken: string
    readonly publication?: PrioritySessionPublication
  },
): StoredSessionGeneration | false | Promise<StoredSessionGeneration | false> {
  const epoch = cacheEpoch
  const fingerprint = !sessionId ? getConversationFingerprint(messages, workingDirectory) : null
  return mapStoreMutation(recoverPriorityPublicationRollback({
    key: target.key,
    routeKey: target.routeKey,
    expectedMappingGeneration: target.expectedMappingGeneration,
    expectedAssignmentGeneration: target.expectedAssignmentGeneration,
    previousMapping: target.previousMapping,
    previousAssignment: target.previousAssignment,
    attemptOwnerToken: target.attemptOwnerToken,
    settlePendingAttempt: "block",
  }), restored => {
    if (!restored) return false

    afterSessionStoreCommit(() => {
      if (target.publication) {
        target.publication.expectedAssignmentGeneration = restored.assignmentGeneration
        if (target.publication.rollback?.publishedMappingGeneration === target.expectedMappingGeneration) {
          target.publication.rollback = undefined
        }
      }
    })
    afterSessionCacheCommit(() => {
      if (sessionId) {
        if (restored.restoredMapping) sessionCache.set(sessionId, stateFromSharedSession(restored.restoredMapping))
        else sessionCache.delete(sessionId)
      } else if (fingerprint) {
        if (restored.restoredMapping) fingerprintCache.set(fingerprint, stateFromSharedSession(restored.restoredMapping))
        else fingerprintCache.delete(fingerprint)
      }
      interruptedTurns.delete(target.key)
    }, epoch)
    return restored.mappingGeneration
  })
}

function classifyLineage(
  state: SessionState,
  messages: Array<{ role: string; content: any }>,
  cacheKey: string
): LineageResult {
  const result = verifyLineage(state, messages, {
    compactionSurvival: process.env.MERIDIAN_COMPACTION_SURVIVAL === "1",
  })

  // Said before the verdict's own line, which then reads in incoming positions.
  if (result.regrouped) {
    const { runs, storedMessages, incomingMessages } = result.regrouped
    const resumes = result.type === "continuation" || result.type === "compaction"
    const msg = `Regrouped user messages (key=${cacheKey.slice(0, 8)}…): ${runs} run${runs === 1 ? "" : "s"}, stored ${storedMessages} -> incoming ${incomingMessages}${resumes ? "; resuming." : "."}`
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  }

  if (result.type === "continuation" && result.resumeContentFrom !== undefined) {
    const msg = `Parallel tool-result continuation (key=${cacheKey.slice(0, 8)}…): resume from message ${result.resumeFrom}, content block ${result.resumeContentFrom}.`
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  } else if (result.type === "compaction") {
    const msg = `Compaction detected (key=${cacheKey.slice(0, 8)}…): suffix overlap ${result.suffixOverlap}/${state.messageCount}, resume from incoming message ${result.resumeFrom}.`
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  } else if (result.type === "diverged" && result.reason === "compaction") {
    const msg = `Client compaction detected (key=${cacheKey.slice(0, 8)}…): shorter summarized head; replaying supplied history.`
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  } else if (result.type === "undo") {
    const msg = `Undo detected (key=${cacheKey.slice(0, 8)}…): prefix overlap ${result.prefixOverlap}/${state.messageCount}, rollback UUID: ${result.rollbackUuid || "none (legacy session)"}.`
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  } else if (result.type === "diverged" && (result.reason === "modified-history" || result.reason === "undo-gap")) {
    // The overlap count alone is not actionable — name the message that broke,
    // which verifyLineage already worked out to reach this branch.
    const detail = result.mismatch ? formatLineageMismatch(result.mismatch) : undefined
    const msg = `Stale session detected (key=${cacheKey.slice(0, 8)}…): prefix overlap ${result.prefixOverlap || 0}/${state.messageCount}, incoming ${messages.length} msgs. Starting fresh replay.`
      + (result.reason === "undo-gap" ? " reason=undo-gap (rollback would omit supplied history)." : "")
      + (detail ? `\n  ${detail}` : "")
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  } else if (result.type === "diverged") {
    // Every remaining rejection was silent. A stored session existed under
    // this key and was refused, but the request line renders all of them as
    // the same `lineage=new`, so `unverifiable`, `replayed-request` and
    // `unrelated-history` were indistinguishable from a key that never
    // resolved (#820).
    //
    // `not-found` never reaches here: `lookupSession` returns it before
    // classifying, which is right — it is the first turn of every
    // conversation, so it belongs on the request line that is printed anyway
    // rather than on a diagnostic line of its own.
    const msg = `Session not resumable (key=${cacheKey.slice(0, 8)}…): reason=${result.reason}, prefix overlap ${result.prefixOverlap || 0}/${state.messageCount}, incoming ${messages.length} msgs. Starting fresh replay.`
    console.error(`[PROXY] ${msg}`)
    diagnosticLog.lineage(msg)
  }

  return result
}

/** Look up a cached session by header or fingerprint.
 *  Returns a LineageResult that classifies the mutation and includes the
 *  session state needed for the correct SDK action. */
let warnedDegradedFingerprint = false

/** Reset between tests; the warning is one-shot per process by design. */
export function resetDegradedFingerprintWarningForTests(): void {
  warnedDegradedFingerprint = false
}

function warnDegradedFingerprintOnce(): void {
  if (warnedDegradedFingerprint) return
  warnedDegradedFingerprint = true
  const msg =
    "[PROXY] Session fingerprint has no working directory, so it hashes only the opening "
    + "user message — two conversations in different directories that start with the same text "
    + "will share a session. The directory is read from the <env> block of the system prompt; a "
    + "plugin implementing experimental.chat.system.transform (for example opencode-scrub) may "
    + "have removed it. Send a session header (meridian setup) to key conversations explicitly."
  console.warn(msg)
  diagnosticLog.lineage(msg)
}

let warnedHeaderlessToolLoop = false

/** Reset between tests; the warning is one-shot per process by design. */
export function resetHeaderlessToolLoopWarningForTests(): void {
  warnedHeaderlessToolLoop = false
}

/**
 * Say once that a client's tool loop is not resuming.
 *
 * The headerless tool-result bypass is the most expensive lineage outcome in
 * the field and the only one that printed nothing at all: #820 measured 99.8%
 * of 1000+-message pi requests skipping resume, and two reporters
 * independently drained a Max window before finding it — one measured ~280k
 * cache-write tokens per turn against ~214 with a session key. Every request
 * still returns 200, so nothing in the proxy's own success metrics moves.
 *
 * Warned once per process, matching the degraded-fingerprint warning above:
 * it is a property of how the client is wired, not of a turn, and one line per
 * tool round would bury it. The per-request detail rides on the request line
 * as `diverged=independent-request:headerless-tool-result`.
 */
export function warnHeaderlessToolLoopOnce(adapterName: string): void {
  if (warnedHeaderlessToolLoop) return
  warnedHeaderlessToolLoop = true
  const msg =
    `[PROXY] Client-driven tool loop with no session identity (adapter=${adapterName}): `
    + "the request ends in a tool_result and carries no session key, so this and every "
    + "following tool round starts a fresh SDK session. The conversation does not resume, "
    + "and the model sees none of its own earlier turns. This is correct for concurrent "
    + "headless workflow loops, which must not share one conversation fingerprint; an "
    + "interactive client should send a session header instead — see \"Session identity\" "
    + "in docs/configuration.md."
  console.warn(msg)
  diagnosticLog.lineage(msg)
}

export function lookupSession(
  sessionId: string | undefined,
  messages: Array<{ role: string; content: any }>,
  workingDirectory?: string
): LineageResult {
  if (sessionId) {
    // A durable absence is an authoritative eviction. Only an actual store
    // read error may use the local fallback; otherwise another proxy's abort
    // could be resurrected from stale memory.
    const shared = lookupSharedSessionForCache(sessionId)
    const inTransaction = isSessionStoreTransactionActive()
    const cached = inTransaction ? undefined : sessionCache.get(sessionId)
    const state = shared.status === "found"
      ? stateFromSharedSession(shared.session)
      : shared.status === "error" ? cached : undefined
    if (shared.status === "missing") {
      afterSessionCacheCommit(() => {
        const stale = sessionCache.get(sessionId)
        sessionCache.delete(sessionId)
        if (stale) {
          removeSessionEntriesByClaudeSessionId(stale.claudeSessionId)
          removeFingerprintEntriesByClaudeSessionId(stale.claudeSessionId)
        }
      })
    }
    if (!state) return { type: "diverged", reason: "not-found" }
    const result = classifyLineage(state, messages, sessionId)
    if (result.type === "continuation" || result.type === "compaction") {
      afterSessionCacheCommit(() => { sessionCache.set(sessionId, touchSession(state)) })
    }
    return result
  }

  // A fingerprint keyed WITHOUT a working directory is a degraded key: it is a
  // hash of the opening user message alone, so two conversations in different
  // repositories that begin with the same text collide onto one session (#889).
  //
  // The directory is regexed out of the `<env>` block in the system prompt, and
  // any plugin implementing `experimental.chat.system.transform` may legally
  // remove that block — `opencode-scrub` deletes it deliberately, and #769
  // tracks an official equivalent. Nothing said so, which is the actual
  // problem: the reporter observed no misbehaviour precisely because the
  // opencode adapter's session header keeps this path unreached.
  //
  // Warned once per process rather than per request: it is a property of the
  // deployment, not of a turn, and per-request would bury it.
  if (!workingDirectory) warnDegradedFingerprintOnce()
  const fp = getConversationFingerprint(messages, workingDirectory)
  if (fp) {
    const shared = lookupSharedSessionForCache(fp)
    const inTransaction = isSessionStoreTransactionActive()
    const cached = inTransaction ? undefined : fingerprintCache.get(fp)
    const state = shared.status === "found"
      ? stateFromSharedSession(shared.session)
      : shared.status === "error" ? cached : undefined
    if (shared.status === "missing") {
      afterSessionCacheCommit(() => {
        const stale = fingerprintCache.get(fp)
        fingerprintCache.delete(fp)
        if (stale) {
          removeSessionEntriesByClaudeSessionId(stale.claudeSessionId)
          removeFingerprintEntriesByClaudeSessionId(stale.claudeSessionId)
        }
      })
    }
    if (!state) return { type: "diverged", reason: "not-found" }
    const result = classifyLineage(state, messages, fp)
    if (result.type === "continuation" || result.type === "compaction") {
      afterSessionCacheCommit(() => { fingerprintCache.set(fp, touchSession(state)) })
    }
    return result
  }
  return { type: "diverged", reason: "not-found" }
}

/** A copy of a conversation's session kept under another account's key. */
export interface CopyElsewhere {
  /** The account it is kept under. */
  readonly profileId: string
  readonly key: string
  readonly session: StoredSession
  /** The copy against the history at hand: what resuming it would be. */
  readonly lineage: LineageResult
}

/**
 * How many of the history's leading messages a session holds, by its lineage
 * against that history: a continuation or compaction holds what it resumes
 * from and the reply it wrote to the last of that; an undo, all but the new
 * message; a diverged session, nothing the history can use.
 */
export function messagesHeld(lineage: LineageResult, messages: ReadonlyArray<{ role: string }>): number {
  switch (lineage.type) {
    case "continuation":
    case "compaction":
      return lineage.resumeFrom + (messages[lineage.resumeFrom]?.role === "assistant" ? 1 : 0)
    case "undo":
      return lineage.prefixOverlap
    case "diverged":
      return 0
  }
}

/**
 * The copy of this conversation on another account that holds more of the
 * history at hand than this account's own (which holds `own.held` messages of
 * it), with its lineage: of several, the one holding the most, a continuation
 * before another kind, then the most recently used. Undefined when none holds
 * more.
 *
 * Copies are kept per account and outlive a move (DEFAULT_PROFILE_COPY_GRACE_MS),
 * so a conversation that comes back to an account finds the session it left
 * there, which ends where the conversation was then. A copy elsewhere holding
 * more says the conversation went on there since: resumed, the one here would
 * be sent those turns as a delta, and a resume delta keeps only the user's
 * side of them, taking the assistant's for turns the session wrote itself. A
 * copy elsewhere holding no more says nothing against the one here, however
 * recently it was used: the conversation came back before it went on there,
 * or it has gone further than a rewind the history went back to.
 *
 * Lineage here is the raw client history's, which decides ownership. A copy
 * published from a plugin-rewritten execution keeps only its raw-client proof
 * (`clientLineageHash`), and verifyLineage still measures it by that.
 *
 * Reads the shared store only. Missing copies do not count; read failures
 * reject the lookup. Only
 * copies used since `own.lastUsedAt` are checked against the history, so a
 * conversation whose own copy is the newest costs a store read per account.
 */
export function copyElsewhereHoldingMore(
  others: ReadonlyArray<{ readonly profileId: string; readonly key: string }>,
  messages: Array<{ role: string; content: any }>,
  own: { readonly lastUsedAt: number; readonly held: number },
): CopyElsewhere | undefined {
  const holdingMore = others.flatMap(other => {
    const found = lookupSharedSessionResult(other.key)
    if (found.status === "error") {
      throw new Error(`Shared session store is unavailable: ${found.error.message}`)
    }
    if (found.status !== "found" || found.session.lastUsedAt <= own.lastUsedAt) return []
    const lineage = verifyLineage(stateFromSharedSession(found.session), messages, {
      compactionSurvival: process.env.MERIDIAN_COMPACTION_SURVIVAL === "1",
    })
    const held = messagesHeld(lineage, messages)
    return held > own.held ? [{ copy: { ...other, session: found.session, lineage }, held }] : []
  }).sort((left, right) =>
    right.held - left.held
    || Number(right.copy.lineage.type === "continuation") - Number(left.copy.lineage.type === "continuation")
    || right.copy.session.lastUsedAt - left.copy.session.lastUsedAt)
  return holdingMore[0]?.copy
}

/** Look up a session by the Claude SDK session ID returned in responses.
 *  Searches both in-memory caches and the shared file store, returning the
 *  freshest matching state if multiple cache keys point to the same Claude session. */
export function getSessionByClaudeId(claudeSessionId: string): SessionState | undefined {
  const shared = lookupSharedSessionByClaudeIdResult(claudeSessionId)
  if (shared.status === "error") {
    throw new Error(`Shared session store is unavailable: ${shared.error.message}`)
  }
  if (shared.status === "missing") {
    afterSessionCacheCommit(() => {
      removeSessionEntriesByClaudeSessionId(claudeSessionId)
      removeFingerprintEntriesByClaudeSessionId(claudeSessionId)
    })
    return undefined
  }
  return stateFromSharedSession(shared.session)
}

/** Store a session mapping with lineage hash and SDK UUIDs for divergence detection.
 *  @param sdkMessageUuids — per-message SDK assistant UUIDs (null for user messages).
 *    If provided, merged with any previously stored UUIDs to build a complete map.
 *  @param contextUsage — optional last observed token usage to attach to the session. */
export function storeSession(
  sessionId: string | undefined,
  messages: Array<{ role: string; content: unknown }>,
  claudeSessionId: string,
  workingDirectory?: string,
  sdkMessageUuids?: Array<string | null>,
  contextUsage?: TokenUsage,
  passthroughToolCallAssistantUuid?: string | null,
  passthroughToolCallIds?: string[] | null,
  currentTranscript?: { sessionId: string; configDir: string; projectDir?: string },
  sourceTranscript?: { sessionId: string; configDir: string; projectDir?: string },
  expectedGeneration?: StoredSessionGeneration | null,
  priorityPublication?: PrioritySessionPublication,
  sdkPrefixMatchesClient = true,
  resumeContextHash?: string,
  beforePublish?: () => void,
): StoredSessionGeneration | false | Promise<StoredSessionGeneration | false> {
  if (!claudeSessionId) return false
  const epoch = cacheEpoch
  sdkMessageUuids = sdkMessageUuids?.slice()
  contextUsage = contextUsage === undefined ? undefined : structuredClone(contextUsage)
  passthroughToolCallIds = passthroughToolCallIds?.slice() ?? passthroughToolCallIds
  currentTranscript = currentTranscript === undefined ? undefined : { ...currentTranscript }
  sourceTranscript = sourceTranscript === undefined ? undefined : { ...sourceTranscript }
  const rawLineageHash = computeLineageHash(messages)
  const lineageHash = sdkPrefixMatchesClient ? rawLineageHash : ""
  const clientLineageHash = sdkPrefixMatchesClient ? undefined : rawLineageHash
  const messageHashes = computeMessageHashes(messages)
  const messageBlockHashes = computeMessageBlockHashes(messages)
  // A transformed fresh run can certify only its newly observed assistant.
  const publishedUuids = sdkPrefixMatchesClient ? sdkMessageUuids : sdkMessageUuids?.map((uuid, index) =>
    index === messages.length ? uuid : null)
  const state: SessionState = {
    claudeSessionId,
    lastAccess: Date.now(),
    messageCount: messages?.length || 0,
    lineageHash,
    ...(clientLineageHash ? { clientLineageHash } : {}),
    resumeContextHash,
    messageHashes,
    messageBlockHashes,
    sdkMessageUuids: publishedUuids,
    ...(sdkPrefixMatchesClient && passthroughToolCallAssistantUuid ? { passthroughToolCallAssistantUuid } : {}),
    ...(sdkPrefixMatchesClient && passthroughToolCallIds ? { passthroughToolCallIds } : {}),
    ...(contextUsage ? { contextUsage } : {}),
    ...(currentTranscript ? { currentTranscript } : {}),
    ...(sourceTranscript ? { previousTranscript: sourceTranscript } : {}),
  }
  const fp = getConversationFingerprint(messages, workingDirectory)
  const key = sessionId || fp
  if (!key) return false
  let storedGeneration: StoredSessionGeneration | false | Promise<StoredSessionGeneration | false>
  if (priorityPublication) {
    if (expectedGeneration === undefined || expectedGeneration === null) {
      throw new Error("priority publication requires an exact mapping generation")
    }
    const rollback = priorityPublication.rollback
    if (rollback && rollback.key !== key) {
      throw new Error("priority publication changed mapping keys within one request")
    }
    storedGeneration = mapStoreMutation(storeSharedSessionAndPriorityAssignment({
      key,
      claudeSessionId,
      messageCount: state.messageCount,
      lineageHash,
      clientLineageHash,
      resumeContextHash,
      messageHashes,
      sdkMessageUuids: publishedUuids,
      contextUsage,
      messageBlockHashes,
      passthroughToolCallAssistantUuid: sdkPrefixMatchesClient ? passthroughToolCallAssistantUuid ?? null : null,
      passthroughToolCallIds: sdkPrefixMatchesClient ? passthroughToolCallIds ?? null : null,
      currentTranscript,
      sourceTranscript,
      expectedMappingGeneration: expectedGeneration,
      rollbackMappingKey: rollback?.previousAssignment?.mappingKey,
      attemptOwnerToken: priorityPublication.attemptOwnerToken,
      priority: {
        routeKey: priorityPublication.routeKey,
        profileId: priorityPublication.profileId,
        lastHumanTurnDigest: priorityPublication.lastHumanTurnDigest,
        lastHumanTurnIssuedAt: priorityPublication.lastHumanTurnIssuedAt,
        expectedAssignmentGeneration: priorityPublication.expectedAssignmentGeneration,
      },
    }, beforePublish), published => {
      if (!published) return false
      afterSessionStoreCommit(() => {
        priorityPublication.rollback = {
          key,
          previousMapping: rollback?.previousMapping ?? published.previousMapping,
          previousAssignment: rollback?.previousAssignment ?? published.previousAssignment,
          publishedMappingGeneration: published.mappingGeneration,
          publishedAssignmentGeneration: published.assignmentGeneration,
          publishedClaudeSessionId: claudeSessionId,
        }
        priorityPublication.expectedAssignmentGeneration = published.assignmentGeneration
      })
      return published.mappingGeneration
    })
  } else {
    storedGeneration = storeSharedSession(
      key,
      claudeSessionId,
      state.messageCount,
      lineageHash,
      messageHashes,
      publishedUuids,
      contextUsage,
      messageBlockHashes,
      // undefined would preserve the stored checkpoint; a full store must rewrite it.
      sdkPrefixMatchesClient ? passthroughToolCallAssistantUuid ?? null : null,
      sdkPrefixMatchesClient ? passthroughToolCallIds ?? null : null,
      currentTranscript,
      sourceTranscript,
      expectedGeneration,
      clientLineageHash ?? null,
      resumeContextHash ?? null,
      beforePublish,
    )
  }
  return mapStoreMutation(storedGeneration, generation => {
    if (!generation) return false

    // The CAS may have joined an outer publication transaction.
    afterSessionCacheCommit(() => {
      if (sessionId) sessionCache.set(sessionId, state)
      if (fp && !sessionId) fingerprintCache.set(fp, state)
      interruptedTurns.delete(key)
    }, epoch)
    return generation
  })
}

/**
 * Keep the mapping an interrupted turn resumed, marked interrupted.
 *
 * The durable record keeps its session, transcript locators and per-message
 * hashes but loses its SDK reuse proof: an empty `lineageHash` with the hash
 * kept as `clientLineageHash`, the encoding every reader already treats as
 * "lineage owned, resume unproved", so a restart, another process or an older
 * Meridian replays. This process records the turn against the generation it
 * wrote; `takeInterruptedTurn` hands it to the next request. Returns the new
 * generation, or false when the mapping is no longer the turn's source.
 */
export function markSessionInterrupted(
  sessionId: string | undefined,
  workingDirectory: string | undefined,
  messages: Array<{ role: string; content: any }>,
  expectedGeneration: StoredSessionGeneration,
  source: InterruptedSessionSource,
  turn: InterruptedTurn,
): StoredSessionGeneration | false | Promise<StoredSessionGeneration | false> {
  const key = sessionId || getConversationFingerprint(messages, workingDirectory)
  if (!key) return false
  const epoch = cacheEpoch
  const current = lookupSharedSessionResult(key)
  if (current.status === "error") throw current.error
  if (current.status !== "found" || current.generation !== expectedGeneration) return false
  if (!markableSource(current.session, source, turn)) return false
  return mapStoreMutation(storeSharedSession(
    key,
    source.claudeSessionId,
    source.messageCount,
    "",
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    expectedGeneration,
    source.lineageHash,
    undefined,
  ), generation => {
    if (!generation) return false
    afterSessionCacheCommit(() => {
      // The memory copies still carry the proof; drop them so a store read
      // failure cannot fall back to a resumable state.
      if (sessionId) sessionCache.delete(sessionId)
      else fingerprintCache.delete(key)
      interruptedTurns.set(key, { generation, markedFrom: expectedGeneration, claudeSessionId: source.claudeSessionId, turn })
    }, epoch)
    return generation
  })
}

/** An interrupted turn recorded for the mapping the next request read. */
export interface InterruptedTurnClaim {
  readonly turn: InterruptedTurn
  readonly generation: StoredSessionGeneration
  readonly markedFrom: StoredSessionGeneration
  /** The mapping with its SDK reuse proof restored, for a resume. */
  readonly restored: SessionState
}

/**
 * Take the interrupted turn recorded for `key`, if the mapping read at
 * `generation` is still exactly the one this process marked. The record is
 * removed either way: one request decides it.
 */
export function takeInterruptedTurn(
  key: string | undefined,
  generation: StoredSessionGeneration | undefined,
  stored: StoredSession | undefined,
): InterruptedTurnClaim | undefined {
  if (!key) return undefined
  const record = interruptedTurns.get(key)
  if (!record) return undefined
  interruptedTurns.delete(key)
  if (!stored || !recordStillMarks(record, generation, stored)) return undefined
  const state = stateFromSharedSession(stored)
  return {
    turn: record.turn,
    generation: record.generation,
    markedFrom: record.markedFrom,
    restored: { ...state, lineageHash: record.turn.lineageHash, clientLineageHash: undefined },
  }
}

/** Forget this process's interrupted-turn records, as a restart would. */
export function forgetInterruptedTurnsForTests(): void {
  interruptedTurns.clear()
}


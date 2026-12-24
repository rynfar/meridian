import {
  STORE_META_KEY, STORE_META_VERSION, PRIORITY_STORE_META_VERSION, keyDigest, getStoredSessionGeneration,
  UUID_PATTERN, emptyStoreDocument, parseStoreDocument, serializeLegacyStore,
} from "./session/bookkeeping/legacyCodec"
import type {
  StoredSessionGeneration, DurablePriorityAssignment, PriorityAssignmentGeneration,
  SessionStoreMeta, SessionStoreDocument,
} from "./session/bookkeeping/legacyCodec"
export { getStoredSessionGeneration, parseStoreDocument, serializeLegacyStore } from "./session/bookkeeping/legacyCodec"
export type {
  StoredSessionGeneration, DurablePriorityAssignment, PriorityAssignmentGeneration, DurablePriorityAttempt,
} from "./session/bookkeeping/legacyCodec"
/**
 * File-based session store for cross-proxy session resume.
 *
 * When running per-terminal proxies (each on a different port),
 * sessions need to be shared so you can resume a conversation
 * started in one terminal from another. This stores session
 * mappings in a JSON file that all proxy instances read/write.
 *
 * Format: { [key]: { claudeSessionId, createdAt, lastUsedAt } }
 * Keys are either OpenCode session IDs or conversation fingerprints.
 */

import {
  chmodSync,
  fchmodSync,
  linkSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { link, open, readFile, rename, unlink, type FileHandle } from "node:fs/promises"
import { setTimeout as waitForLockRetry } from "node:timers/promises"
import { createHash, randomUUID } from "node:crypto"
import { SessionStoreLockTimeoutError } from "./session/storeErrors"
import { homedir, hostname } from "node:os"
import { basename, dirname, isAbsolute, join } from "node:path"
import {
  directoryRenameWasBlockedSync,
  syncDirectoryDurably,
  syncDirectoryDurablySync,
} from "./session/durableFileSystem"
import type { TokenUsage } from "./session/lineage"
import {
  createRecoveryClaimOwner,
  getRecoveryClaimPath,
  getRecoveryClaimTombstonePath,
  parseRecoveryClaimOwnerJson,
  recoveryClaimIsAbandoned,
  type RecoveryClaimOwner,
} from "./session/recoveryClaim"
import {
  abandonedBySelf,
  dropLockToken,
  holdLockToken,
  lockRegistryId,
  retryAbandonedLockRelease,
} from "./session/liveLockTokens"
import {
  captureProcessIncarnation,
  parseProcessIncarnation,
  processIncarnationIsDead,
  type ProcessIncarnation,
} from "./session/processIncarnation"

import type { TranscriptLocator, StoredSession } from "./session/bookkeeping/types"
export type { TranscriptLocator, StoredSession } from "./session/bookkeeping/types"
import { activeStoreBackend } from "./session/bookkeeping/storeBackend"
import { selectProfileCopies, type ProfileCopyPruneOptions } from "./session/bookkeeping/profileCopies"
export type { ProfileCopyPruneOptions } from "./session/bookkeeping/profileCopies"
import { assertBookkeepingIdentityChangeAllowed } from "./session/bookkeeping/storeIdentity"
import { retainedBookkeepingRuntimeDirectory } from "./session/bookkeeping/runtimeIdentity"
export { setSessionStoreBackendForTest } from "./session/bookkeeping/storeBackend"
import type {
  SharedSessionLookupResult, PriorityAssignmentLookupResult, PriorityRecoveryStateLookupResult,
  PriorityAttemptTurn, PriorityAttemptClaim,
  SharedSessionAndPriorityAssignmentOptions, SharedSessionAndPriorityAssignmentResult,
  FinalizeSharedSessionAndPriorityAssignmentOptions, RollbackSharedSessionAndPriorityAssignmentOptions,
  RecoverPriorityPublicationRollbackOptions,
  RollbackSharedSessionAndPriorityAssignmentResult,
} from "./session/bookkeeping/storeTypes"
export type {
  SharedSessionLookupResult, PriorityAssignmentLookupResult, PriorityRecoveryStateLookupResult,
  PriorityRollbackMarker, PriorityAttemptTurn, PriorityAttemptClaim,
  SharedSessionPriorityPublication, SharedSessionAndPriorityAssignmentOptions, SharedSessionAndPriorityAssignmentResult,
  FinalizeSharedSessionAndPriorityAssignmentOptions, RollbackSharedSessionAndPriorityAssignmentOptions,
  RecoverPriorityPublicationRollbackOptions,
  RollbackSharedSessionAndPriorityAssignmentResult,
} from "./session/bookkeeping/storeTypes"

function keySlot(key: string): string {
  // At most 65,536 counters are persisted. A collision can reject safe work,
  // but can never admit stale work because the full key digest is in the token.
  //
  // A mapping's slot advances only when the mapping is removed. Absence is
  // the only generation a slot names: a present mapping's generation is its
  // own generationId, so creating or rewriting one already changes every
  // generation that could see it, and only a removal can return a key to an
  // absence that looks like the one it left. Advancing on every write made
  // each turn of one busy conversation fail the fresh turn of another whose
  // absent key happened to hash to the same slot.
  return keyDigest(key).slice(0, 4)
}

function absenceGeneration(key: string, meta: SessionStoreMeta): StoredSessionGeneration {
  return `a:${keyDigest(key)}:${meta.slots[keySlot(key)] ?? 0}`
}

function keyGeneration(
  key: string,
  session: StoredSession | undefined,
  meta: SessionStoreMeta,
): StoredSessionGeneration {
  return session ? getStoredSessionGeneration(session, key) : absenceGeneration(key, meta)
}

function priorityGenerationKey(routeKey: string): string {
  return `priority:${routeKey}`
}

function priorityAbsenceGeneration(
  routeKey: string,
  meta: SessionStoreMeta,
): PriorityAssignmentGeneration {
  return absenceGeneration(priorityGenerationKey(routeKey), meta)
}

export function getPriorityAssignmentGeneration(
  assignment: DurablePriorityAssignment,
  routeKey: string,
): PriorityAssignmentGeneration {
  return `r:${keyDigest(priorityGenerationKey(routeKey))}:${assignment.generationId}`
}

function priorityAssignmentGeneration(
  routeKey: string,
  assignment: DurablePriorityAssignment | undefined,
  meta: SessionStoreMeta,
): PriorityAssignmentGeneration {
  return assignment
    ? getPriorityAssignmentGeneration(assignment, routeKey)
    : priorityAbsenceGeneration(routeKey, meta)
}

function advanceKeySlot(key: string, meta: SessionStoreMeta): void {
  const slot = keySlot(key)
  const current = meta.slots[slot] ?? 0
  if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER) {
    throw new Error(`session store generation slot ${slot} is exhausted`)
  }
  meta.slots[slot] = current + 1
}

// No time-based session expiry. SDK sessions persist on Anthropic's side
// for weeks — discarding our mapping just forces a destructive flat-text
// replay on the next request. Storage is bounded by MAX_STORED_SESSIONS.
const DEFAULT_MAX_STORED_SESSIONS = 10_000
const DEFAULT_MAX_PRIORITY_ASSIGNMENTS = 5_000
const DEFAULT_MAX_PRIORITY_ATTEMPTS = 5_000
const STALE_LOCK_THRESHOLD_MS = 30_000
const DEFAULT_LOCK_WAIT_MS = 10_000
const LOCK_RETRY_MS = 10

export function getMaxStoredSessionsLimit(): number {
  const raw = process.env.MERIDIAN_MAX_STORED_SESSIONS ?? process.env.CLAUDE_PROXY_MAX_STORED_SESSIONS
  if (!raw) return DEFAULT_MAX_STORED_SESSIONS
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_STORED_SESSIONS
  return parsed
}

export function getMaxPriorityAssignmentsLimit(): number {
  const raw = process.env.MERIDIAN_MAX_PRIORITY_ASSIGNMENTS
  if (!raw) return DEFAULT_MAX_PRIORITY_ASSIGNMENTS
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_PRIORITY_ASSIGNMENTS
  return parsed
}

export function getMaxPriorityAttemptsLimit(): number {
  const raw = process.env.MERIDIAN_MAX_PRIORITY_ATTEMPTS
  if (!raw) return DEFAULT_MAX_PRIORITY_ATTEMPTS
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_PRIORITY_ATTEMPTS
  return parsed
}

function getLockWaitMs(): number {
  const raw = process.env.MERIDIAN_SESSION_LOCK_TIMEOUT_MS
    ?? process.env.CLAUDE_PROXY_SESSION_LOCK_TIMEOUT_MS
  if (!raw) return DEFAULT_LOCK_WAIT_MS
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_LOCK_WAIT_MS
  return parsed
}

interface StoreLock {
  path: string
  token: string
  /** The owner record's `token` field, held in liveLockTokens. */
  ownerToken: string
}

interface StoreLockCandidate {
  /** Become the lock with an atomic no-replace hard link. False: it is held. */
  publish: () => Promise<boolean>
  /** Drop the staging name. A published candidate stays linked as the lock. */
  discard: () => Promise<void>
}

/** Initialise fully written lock metadata once per acquisition, off the event
 *  loop, and re-link it on every attempt.
 *
 *  The fsync is load-bearing: stale-lock recovery retires only a lock whose
 *  owner it can parse and prove dead, so a crash must never leave the lock
 *  linked to an unwritten inode. One fsync per attempt does not follow from
 *  that, and on a slow disk it made every retry cost a journal commit on the
 *  directory the holder is about to fsync. This is the same protocol as the
 *  session lifecycle sidecar lock. */
async function createInitializedLockCandidate(path: string, contents: string): Promise<StoreLockCandidate> {
  const staging = `${path}.candidate-${process.pid}-${randomUUID()}`
  const discard = async (): Promise<void> => {
    try {
      await unlink(staging)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("[sessionStore] lock staging cleanup failed:", (error as Error).message)
      }
    }
  }
  let handle: FileHandle | undefined
  try {
    handle = await open(staging, "wx", 0o600)
    await handle.chmod(0o600)
    await handle.writeFile(contents, "utf8")
    await handle.sync()
    await handle.close()
    handle = undefined
  } catch (error) {
    if (handle) {
      await handle.close().catch((closeError: unknown) => {
        console.error("[sessionStore] lock staging close failed:", (closeError as Error).message)
      })
    }
    await discard()
    throw error
  }
  return {
    publish: async () => {
      try {
        await link(staging, path)
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") return false
        throw error
      }
    },
    discard,
  }
}

interface CanonicalStoreLockOwner {
  pid: number
  hostname: string
  token: string
  lockRegistryId?: string
  incarnation: ProcessIncarnation
}

function parseCanonicalStoreLockOwner(contents: string): CanonicalStoreLockOwner | undefined {
  try {
    const owner = JSON.parse(contents) as Record<string, unknown>
    const incarnation = parseProcessIncarnation(owner.incarnation)
    if (
      typeof owner.pid !== "number"
      || !Number.isInteger(owner.pid)
      || owner.pid <= 0
      || typeof owner.hostname !== "string"
      || owner.hostname.length === 0
      || typeof owner.token !== "string"
      || owner.token.length === 0
      || !incarnation
    ) return undefined
    return {
      pid: owner.pid,
      hostname: owner.hostname,
      token: owner.token,
      lockRegistryId: typeof owner.lockRegistryId === "string" ? owner.lockRegistryId : undefined,
      incarnation,
    }
  } catch {
    return undefined
  }
}

/** Whether no running operation can hold this lock. One this live process
 *  left behind when its release failed is abandoned at once; otherwise the
 *  lock must be stale and its owner proven dead. */
function storeLockIsAbandoned(contents: string, mtimeMs: number, staleMs: number): boolean {
  const owner = parseCanonicalStoreLockOwner(contents)
  if (!owner) return false
  if (abandonedBySelf(owner)) return true
  return Date.now() - mtimeMs > staleMs && processIncarnationIsDead(owner.incarnation)
}

interface StoreRecoveryClaimSnapshot {
  dev: number
  ino: number
  owner?: RecoveryClaimOwner
}

function snapshotStoreRecoveryClaim(claimPath: string): StoreRecoveryClaimSnapshot | undefined {
  let info: ReturnType<typeof lstatSync>
  try {
    info = lstatSync(claimPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return { dev: info.dev, ino: info.ino }

  let owner: RecoveryClaimOwner | undefined
  try {
    owner = parseRecoveryClaimOwnerJson(readFileSync(join(claimPath, "owner.json"), "utf8"))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  return { dev: info.dev, ino: info.ino, owner }
}

/** Atomically publish a fully initialized, non-empty recovery owner directory. */
function publishStoreRecoveryClaim(claimPath: string, owner: RecoveryClaimOwner): boolean {
  // Held until the recoverer releases the claim (see liveLockTokens).
  holdLockToken(owner.token)
  let claimed = false
  const candidate = `${claimPath}.candidate-${process.pid}-${owner.token}`
  let fd: number | undefined
  let published = false
  try {
    mkdirSync(candidate, { mode: 0o700 })
    fd = openSync(join(candidate, "owner.json"), "wx", 0o600)
    writeFileSync(fd, JSON.stringify(owner), "utf8")
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    syncDirectoryDurablySync(candidate)

    // Protocol-created destinations are non-empty directories, so rename is
    // atomic and no-replace. Refuse malformed pre-existing paths as well.
    try {
      lstatSync(claimPath)
      return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    try {
      renameSync(candidate, claimPath)
      published = true
      syncDirectoryDurablySync(dirname(claimPath))
      claimed = true
      return true
    } catch (error) {
      if (directoryRenameWasBlockedSync(error, claimPath)) return false
      throw error
    }
  } finally {
    // Unless the caller now owns the claim, nothing here holds it.
    if (!claimed) dropLockToken(owner.token)
    if (fd !== undefined) {
      try { closeSync(fd) } catch (error) {
        console.error("[sessionStore] recovery claim owner close failed:", (error as Error).message)
      }
    }
    if (!published) {
      try { rmSync(candidate, { recursive: true, force: true }) } catch (error) {
        console.error("[sessionStore] recovery claim candidate cleanup failed:", (error as Error).message)
      }
    }
  }
}

/** Retire only the observed abandoned claim generation. Its tombstone fences ABA. */
function retireDeadStoreRecoveryClaim(claimPath: string, generation: string): boolean {
  const observed = snapshotStoreRecoveryClaim(claimPath)
  if (!observed) return true
  if (
    !observed.owner
    || observed.owner.generation !== generation
    || !recoveryClaimIsAbandoned(observed.owner)
  ) return false

  const tombstone = getRecoveryClaimTombstonePath(claimPath, observed.owner.token)
  try {
    lstatSync(tombstone)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }

  const current = snapshotStoreRecoveryClaim(claimPath)
  if (
    !current
    || current.dev !== observed.dev
    || current.ino !== observed.ino
    || current.owner?.token !== observed.owner.token
    || current.owner.generation !== generation
    || !recoveryClaimIsAbandoned(current.owner)
  ) return !current

  try {
    renameSync(claimPath, tombstone)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT") return true
    if (directoryRenameWasBlockedSync(error, tombstone)) return false
    throw error
  }

  const moved = snapshotStoreRecoveryClaim(tombstone)
  if (
    !moved
    || moved.dev !== observed.dev
    || moved.ino !== observed.ino
    || moved.owner?.token !== observed.owner.token
    || moved.owner.generation !== generation
  ) throw new Error("recovery claim identity changed during retirement")
  return true
}

function releaseStoreRecoveryClaim(claimPath: string, owner: RecoveryClaimOwner): void {
  try {
    const current = snapshotStoreRecoveryClaim(claimPath)
    if (current?.owner?.token === owner.token && current.owner.generation === owner.generation) {
      rmSync(claimPath, { recursive: true })
    }
  } catch (error) {
    console.error("[sessionStore] stale recovery claim cleanup failed:", (error as Error).message)
  }
}

function cleanupStoreRecoveryTombstones(claimPath: string): void {
  const prefix = `${basename(claimPath)}.orphan-`
  try {
    for (const name of readdirSync(dirname(claimPath))) {
      if (!name.startsWith(prefix)) continue
      const path = join(dirname(claimPath), name)
      const info = lstatSync(path)
      if (info.isDirectory() && !info.isSymbolicLink()) {
        rmSync(path, { recursive: true })
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("[sessionStore] stale recovery tombstone cleanup failed:", (error as Error).message)
    }
  }
}

function retireStaleLock(lockPath: string, staleMs = STALE_LOCK_THRESHOLD_MS): boolean {
  let token: string
  let info: ReturnType<typeof statSync>
  try {
    token = readFileSync(lockPath, "utf8")
    info = statSync(lockPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true
    throw new Error(`[sessionStore] stale lock inspection failed: ${(error as Error).message}`, { cause: error })
  }
  if (!storeLockIsAbandoned(token, info.mtimeMs, staleMs)) return false

  const generation = token
  const claimPath = getRecoveryClaimPath(lockPath, generation)
  const claimOwner = createRecoveryClaimOwner(generation)
  try {
    if (!publishStoreRecoveryClaim(claimPath, claimOwner)) {
      if (!retireDeadStoreRecoveryClaim(claimPath, generation)) return false
      if (!publishStoreRecoveryClaim(claimPath, claimOwner)) return false
    }
  } catch (error) {
    throw new Error(`[sessionStore] stale recovery claim failed: ${(error as Error).message}`, { cause: error })
  }

  let generationResolved = false
  try {
    let currentToken: string
    let currentInfo: ReturnType<typeof statSync>
    try {
      currentToken = readFileSync(lockPath, "utf8")
      currentInfo = statSync(lockPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        generationResolved = true
        return true
      }
      throw error
    }
    if (
      currentToken !== token
      || currentInfo.dev !== info.dev
      || currentInfo.ino !== info.ino
    ) {
      generationResolved = true
      return true
    }
    if (!storeLockIsAbandoned(currentToken, currentInfo.mtimeMs, staleMs)) return false

    const retiredPath = `${lockPath}.stale-${process.pid}-${randomUUID()}`
    renameSync(lockPath, retiredPath)
    generationResolved = true
    try {
      const movedToken = readFileSync(retiredPath, "utf8")
      if (movedToken !== currentToken) {
        throw new Error("claimed lock identity changed during stale recovery")
      }
      unlinkSync(retiredPath)
    } catch (error) {
      console.error("[sessionStore] stale lock cleanup failed:", (error as Error).message)
    }
    return true
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err.code === "ENOENT") {
      generationResolved = true
      return true
    }
    throw new Error(`[sessionStore] stale lock recovery failed: ${err.message}`, { cause: err })
  } finally {
    releaseStoreRecoveryClaim(claimPath, claimOwner)
    // A claim whose cleanup failed now reads as abandoned, not live.
    dropLockToken(claimOwner.token)
    if (generationResolved) cleanupStoreRecoveryTombstones(claimPath)
  }
}

async function acquireLock(lockPath: string, waitMs = getLockWaitMs(), staleMs = STALE_LOCK_THRESHOLD_MS): Promise<StoreLock> {
  const incarnation = captureProcessIncarnation()
  if (!incarnation) throw new Error("[sessionStore] cannot capture lock owner process incarnation")
  const ownerToken = randomUUID()
  const token = JSON.stringify({
    pid: process.pid,
    hostname: hostname(),
    token: ownerToken,
    lockRegistryId,
    incarnation,
  })
  const deadline = performance.now() + waitMs

  let candidate: StoreLockCandidate
  try {
    candidate = await createInitializedLockCandidate(lockPath, token)
  } catch (error) {
    throw new Error(`[sessionStore] lock acquire failed: ${(error as Error).message}`, { cause: error })
  }
  // Held until the release attempt is over, so a lock file that a failed
  // release leaves behind reads as abandoned, not live (liveLockTokens).
  holdLockToken(ownerToken)
  let acquired = false
  try {
    while (true) {
      try {
        if (await candidate.publish()) {
          acquired = true
          return { path: lockPath, token, ownerToken }
        }
      } catch (error) {
        throw new Error(`[sessionStore] lock acquire failed: ${(error as Error).message}`, { cause: error })
      }

      if (deadline - performance.now() <= 0) {
        throw new SessionStoreLockTimeoutError(`[sessionStore] timed out waiting for lock ${lockPath}`)
      }
      if (retireStaleLock(lockPath, staleMs)) continue
      const remaining = deadline - performance.now()
      if (remaining <= 0) {
        throw new SessionStoreLockTimeoutError(`[sessionStore] timed out waiting for lock ${lockPath}`)
      }
      await waitForLockRetry(Math.min(LOCK_RETRY_MS, remaining))
    }
  } finally {
    if (!acquired) dropLockToken(ownerToken)
    await candidate.discard()
  }
}

async function releaseLock(lock: StoreLock): Promise<void> {
  let releaseFailed = false
  try {
    if (await readFile(lock.path, "utf8") !== lock.token) {
      console.error("[sessionStore] lock ownership changed before release")
      return
    }
    await unlink(lock.path)
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err.code !== "ENOENT") {
      releaseFailed = true
      console.error("[sessionStore] lock release failed:", err.message)
    }
  } finally {
    // The operation is over whether or not the file went away.
    dropLockToken(lock.ownerToken)
  }
  if (releaseFailed) retryStoreLockRelease(lock)
}

/** Keep clearing a lock this process's failed release left behind, so other
 *  processes waiting on it are unblocked once the error clears. It goes
 *  through stale recovery, whose claim and identity recheck guard a successor. */
function retryStoreLockRelease(lock: StoreLock): void {
  const stillLeaked = async (): Promise<boolean> => {
    try {
      return await readFile(lock.path, "utf8") === lock.token
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
      throw error
    }
  }
  retryAbandonedLockRelease("sessionStore", async () => {
    if (!await stillLeaked()) return
    retireStaleLock(lock.path)
    if (await stillLeaked()) throw new Error(`abandoned lock ${lock.path} is still present`)
  })
}

// One store's mutations run one at a time within this process, in call order.
// The lock file arbitrates between processes; this queue keeps a process's own
// writers from polling that lock against each other, which would let a later
// caller's write land before an earlier one's.
const storeMutationQueues = new Map<string, Promise<void>>()

function runStoreMutationInOrder(lockPath: string, mutation: () => Promise<void>): Promise<void> {
  const previous = storeMutationQueues.get(lockPath) ?? Promise.resolve()
  const current = previous.then(mutation)
  const tail = current.catch(() => undefined)
  storeMutationQueues.set(lockPath, tail)
  void tail.then(() => {
    if (storeMutationQueues.get(lockPath) === tail) storeMutationQueues.delete(lockPath)
  })
  return current
}

/** Settles, never rejecting, once every store mutation this process has
 *  already started has landed. Mutations started later are not waited for. */
export function sessionStoreWritesSettled(): Promise<void> {
  return storeMutationQueues.get(`${getStorePath()}.lock`) ?? Promise.resolve()
}

const maintenanceLockWaitBuffer = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(milliseconds: number): void {
  Atomics.wait(maintenanceLockWaitBuffer, 0, 0, milliseconds)
}

/** Publish fully initialized lock metadata with an atomic no-replace hard link. */
function publishInitializedLockFile(path: string, contents: string): boolean {
  const staging = `${path}.candidate-${process.pid}-${randomUUID()}`
  let fd: number | undefined
  try {
    fd = openSync(staging, "wx", 0o600)
    fchmodSync(fd, 0o600)
    writeFileSync(fd, contents, "utf8")
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    try {
      linkSync(staging, path)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false
      throw error
    }
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch (error) {
        console.error("[sessionStore] lock staging close failed:", (error as Error).message)
      }
    }
    try { unlinkSync(staging) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("[sessionStore] lock staging cleanup failed:", (error as Error).message)
      }
    }
  }
}

function lockPathIsOccupied(lockPath: string): boolean {
  try {
    lstatSync(lockPath)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  }
}

function acquireLegacyMaintenanceLockSync(lockPath: string, waitMs = getLockWaitMs(), staleMs = STALE_LOCK_THRESHOLD_MS): StoreLock {
  const incarnation = captureProcessIncarnation()
  if (!incarnation) throw new Error("[sessionStore] cannot capture lock owner process incarnation")
  const ownerToken = randomUUID()
  const token = JSON.stringify({
    pid: process.pid,
    hostname: hostname(),
    token: ownerToken,
    lockRegistryId,
    incarnation,
  })
  const deadline = performance.now() + waitMs
  // Held until the release attempt is over (liveLockTokens).
  holdLockToken(ownerToken)
  let acquired = false
  try {
    while (true) {
      try {
        // The occupancy check avoids needless durable staging, not the atomic publication check.
        if (!lockPathIsOccupied(lockPath) && publishInitializedLockFile(lockPath, token)) {
          acquired = true
          return { path: lockPath, token, ownerToken }
        }
      } catch (error) {
        throw new Error(`[sessionStore] lock acquire failed: ${(error as Error).message}`, { cause: error })
      }

      if (deadline - performance.now() <= 0) {
        throw new SessionStoreLockTimeoutError(`[sessionStore] timed out waiting for lock ${lockPath}`)
      }
      if (retireStaleLock(lockPath, staleMs)) continue
      const remaining = deadline - performance.now()
      if (remaining <= 0) {
        throw new SessionStoreLockTimeoutError(`[sessionStore] timed out waiting for lock ${lockPath}`)
      }
      sleepSync(Math.min(LOCK_RETRY_MS, remaining))
    }
  } finally {
    if (!acquired) dropLockToken(ownerToken)
  }
}

function releaseLegacyMaintenanceLockSync(lock: StoreLock): void {
  try {
    if (readFileSync(lock.path, "utf8") !== lock.token) {
      console.error("[sessionStore] lock ownership changed before release")
      return
    }
    unlinkSync(lock.path)
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err.code !== "ENOENT") {
      console.error("[sessionStore] lock release failed:", err.message)
    }
  }
}

/** Offline migration only: reuse legacy acquisition; never release a substituted barrier. */
export function withLegacyStoreMaintenanceLock<T>(directory: string, operation: () => T): T {
  const lock = acquireLegacyMaintenanceLockSync(join(directory, "sessions.json.lock"), 100, 0)
  try {
    return operation()
  } finally {
    try {
      if (readFileSync(lock.path, "utf8") === lock.token) releaseLegacyMaintenanceLockSync(lock)
    } finally {
      // Also when the lock became a barrier or could not be read: nothing
      // here holds it any more.
      dropLockToken(lock.ownerToken)
    }
  }
}

/** Override for testing — avoids env var race when test files run in parallel */
let sessionDirOverride: string | null = null

/** Set an explicit session store directory. Takes priority over env var.
 *  Pass null to clear. For testing only. The legacy options parameter remains
 *  accepted for compatibility, but transactions are always locked. */
export function setSessionStoreDir(dir: string | null, _opts?: { skipLocking?: boolean }): void {
  assertBookkeepingIdentityChangeAllowed()
  sessionDirOverride = dir
}

/** Return the directory containing the cross-process session store. */
export function getSessionStoreDir(): string {
  const retained = retainedBookkeepingRuntimeDirectory()
  if (retained) return retained
  return sessionDirOverride
    || process.env.MERIDIAN_SESSION_DIR
    || process.env.CLAUDE_PROXY_SESSION_DIR
    || getDefaultCacheDir()
}

function getStorePath(): string {
  const dir = getSessionStoreDir()
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  chmodSync(dir, 0o700)
  return join(dir, "sessions.json")
}

/**
 * Resolve the default cache directory, auto-migrating from the old name.
 * If ~/.cache/opencode-claude-max-proxy exists but ~/.cache/meridian does not,
 * creates a symlink so sessions are preserved without user action.
 */
function getDefaultCacheDir(): string {
  const newDir = join(homedir(), ".cache", "meridian")
  const oldDir = join(homedir(), ".cache", "opencode-claude-max-proxy")

  // Already using the new directory
  if (existsSync(newDir)) return newDir

  // Old directory exists — create symlink for seamless migration
  if (existsSync(oldDir)) {
    try {
      const { symlinkSync } = require("fs")
      symlinkSync(oldDir, newDir)
    } catch {
      // Symlink failed (permissions, already exists race, etc.) — fall back to old dir
      return oldDir
    }
    return newDir
  }

  // Neither exists — use new name
  return newDir
}

interface StoreFileIdentity {
  dev: number
  ino: number
  mtimeMs: number
  ctimeMs: number
  size: number
}

interface StoreDocumentCache extends StoreFileIdentity {
  path: string
  document: SessionStoreDocument
}

function sameStoreFile(cached: StoreDocumentCache | undefined, path: string, info: StoreFileIdentity): boolean {
  return cached?.path === path
    && cached.dev === info.dev
    && cached.ino === info.ino
    && cached.mtimeMs === info.mtimeMs
    && cached.ctimeMs === info.ctimeMs
    && cached.size === info.size
}

// Takes the synchronous full-file parse — well over a hundred milliseconds on a
// long-lived store — off every lookup and every locked mutation. Identity
// keying is exact because every writer, this process or a foreign one,
// publishes through rename and therefore a new inode with fresh times.
// The document and its sessions are immutable: mutateStore hands mutators a
// copy-on-write view, and entries are replaced rather than edited in place.
let storeDocumentCache: StoreDocumentCache | undefined

function freezeStoreValue(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return
  // History has hundreds of thousands of small block-hash arrays. Iterate
  // arrays directly instead of allocating another array for every row.
  if (Array.isArray(value)) {
    for (const child of value) freezeStoreValue(child)
  } else {
    for (const child of Object.values(value)) freezeStoreValue(child)
  }
  Object.freeze(value)
}

function freezeSessionForRead(session: StoredSession): StoredSession {
  // Parsed arrays are privately owned until a lookup exposes the entry. Freeze
  // them at that boundary, avoiding a full-store walk for a single cold lookup.
  for (const child of Object.values(session)) freezeStoreValue(child)
  return Object.freeze(session)
}

function cacheStoreDocument(path: string, info: StoreFileIdentity, document: SessionStoreDocument): void {
  // An in-place edit would reach disk through the serialization memo or be
  // lost on the next write; freezing turns that into an immediate error.
  for (const session of Object.values(document.sessions)) Object.freeze(session)
  freezeStoreValue(document.meta)
  Object.freeze(document.sessions)
  Object.freeze(document)
  storeDocumentCache = {
    path,
    dev: info.dev,
    ino: info.ino,
    mtimeMs: info.mtimeMs,
    ctimeMs: info.ctimeMs,
    size: info.size,
    document,
  }
}

function readStoreDocumentCached(path: string): SessionStoreDocument {
  let fd: number | undefined
  try {
    const info = statSync(path)
    if (sameStoreFile(storeDocumentCache, path, info)) return storeDocumentCache!.document
    // Identity is re-taken from the same fd the content is read from, so a
    // rename landing between stat and read can never pair one file's identity
    // with another file's bytes.
    fd = openSync(path, "r")
    const identity = fstatSync(fd)
    const document = parseStoreDocument(readFileSync(fd, "utf8"))
    cacheStoreDocument(path, identity, document)
    return document
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    storeDocumentCache = undefined
    return emptyStoreDocument()
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** Publish a just-written document under the identity of the file it landed in.
 *  A failure to read that identity only costs the next reader a re-parse, so it
 *  must never turn a committed write into a thrown mutation. */
function publishStoreCache(path: string, document: SessionStoreDocument): void {
  try {
    cacheStoreDocument(path, statSync(path), document)
  } catch {
    storeDocumentCache = undefined
  }
}



function readStoreStrict(path: string): Record<string, StoredSession> {
  const sessions = readStoreDocumentCached(path).sessions
  for (const session of Object.values(sessions)) freezeSessionForRead(session)
  return sessions
}

/** Read a strict, coherent snapshot for maintenance tasks such as session GC.
 *  Unlike lookup helpers, malformed JSON and I/O errors are propagated. */
export function readSessionStoreSnapshot(): Record<string, StoredSession> {
  const backend = activeStoreBackend()
  if (backend) return backend.readSessionStoreSnapshot(getSessionStoreDir())
  return readStoreStrict(getStorePath())
}

/** Locator-only API; the SQLite backend must not hydrate history to supply durable pins. */
export function readSessionTranscriptPins(): TranscriptLocator[] {
  const backend = activeStoreBackend()
  if (backend) return backend.readSessionTranscriptPins(getSessionStoreDir())
  return Object.values(readSessionStoreSnapshot()).flatMap((session) =>
    [session.currentTranscript, session.previousTranscript].flatMap((locator) => locator ? [{ ...locator }] : []))
}

/** Capture exact durable generations for one adapter session across profile keys. */
export function readSessionStoreGenerationSnapshot(
  adapterSessionId: string,
  profileIds: readonly string[] = [],
): Record<string, StoredSessionGeneration> {
  const backend = activeStoreBackend()
  if (backend) return backend.readSessionStoreGenerationSnapshot(getSessionStoreDir(), adapterSessionId, profileIds)
  const document = readStoreDocumentCached(getStorePath())
  const keys = new Set(Object.keys(document.sessions).filter((key) =>
    key === adapterSessionId || key.endsWith(`:${adapterSessionId}`)))
  keys.add(adapterSessionId)
  // Profile selection happens after the cross-process turn lease is acquired.
  // Snapshot every configured profile's absent generation now so a mapping
  // created while this request waits can be distinguished from durable absence.
  for (const profileId of profileIds) {
    if (profileId && profileId !== "default") keys.add(`${profileId}:${adapterSessionId}`)
  }
  return Object.fromEntries([...keys].map((key) => [
    key,
    keyGeneration(key, document.sessions[key], document.meta),
  ]))
}


function readStore(): Record<string, StoredSession> {
  try {
    return readSessionStoreSnapshot()
  } catch (error) {
    console.error("[sessionStore] read failed:", (error as Error).message)
    return {}
  }
}

async function fsyncParentDirectory(path: string): Promise<void> {
  try {
    await syncDirectoryDurably(dirname(path))
  } catch (error) {
    // Preserve the store's legacy best-effort parent flush on supported filesystems.
    void error
  }
}

// Entries are immutable once cached, so each is stringified and UTF-8 encoded
// at most once; a mutation re-encodes only the entries it replaced. Encoding
// the whole store was most of a write's CPU, all of it blocking the loop.
const serializedEntries = new WeakMap<StoredSession, Buffer>()

function serializeStoreDocument(document: SessionStoreDocument): Buffer {
  // Compact on purpose: machine-read only, and indentation costs ~20% of the
  // bytes and of the stringify CPU on a large store.
  const chunks: Buffer[] = [Buffer.from(`{${JSON.stringify(STORE_META_KEY)}:${JSON.stringify(document.meta)}`, "utf8")]
  for (const [key, session] of Object.entries(document.sessions)) {
    let entry = serializedEntries.get(session)
    if (entry === undefined) {
      entry = Buffer.from(JSON.stringify(session), "utf8")
      serializedEntries.set(session, entry)
    }
    chunks.push(Buffer.from(`,${JSON.stringify(key)}:`, "utf8"), entry)
  }
  chunks.push(Buffer.from("}", "utf8"))
  return Buffer.concat(chunks)
}

/** Write the document to a temporary file, fsync it, then rename it over the
 *  store. Every step is awaited on a file handle: on a busy filesystem one
 *  fsync of the store can take seconds, and doing it synchronously stopped the
 *  whole proxy for that long. */
async function writeStore(path: string, document: SessionStoreDocument, beforePublish?: () => void): Promise<void> {
  const tmp = `${path}.tmp-${process.pid}-${randomUUID()}`
  let handle: FileHandle | undefined
  try {
    handle = await open(tmp, "wx", 0o600)
    await handle.chmod(0o600)
    await handle.writeFile(serializeStoreDocument(document))
    await handle.sync()
    await handle.close()
    handle = undefined
    // Disk waits yield to cancellation and forced shutdown. Recheck authority
    // at the publication boundary, without yielding before dispatching rename.
    beforePublish?.()
    await rename(tmp, path)
  } catch (error) {
    if (handle) {
      await handle.close().catch((closeError: unknown) => {
        console.error("[sessionStore] temp close failed:", (closeError as Error).message)
      })
    }
    try {
      await unlink(tmp)
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("[sessionStore] temp cleanup failed:", (cleanupError as Error).message)
      }
    }
    throw new Error(`[sessionStore] write failed: ${(error as Error).message}`, { cause: error })
  }
}

async function mutateStore(mutator: (document: SessionStoreDocument) => boolean, beforePublish?: () => void, afterCommit?: () => void): Promise<void> {
  const path = getStorePath()
  const lockPath = `${path}.lock`
  await runStoreMutationInOrder(lockPath, async () => {
    const lock = await acquireLock(lockPath)
    try {
      // Every writer publishes while holding this lock, so the file identity
      // checked here cannot change before our own rename: a cache hit is the
      // current durable document without a re-parse. The draft shares entries
      // with it; mutators replace entries and never edit them in place.
      const current = readStoreDocumentCached(path)
      const draft: SessionStoreDocument = {
        sessions: { ...current.sessions },
        meta: structuredClone(current.meta),
      }
      if (mutator(draft)) {
        // A new entry may still reference caller-owned arrays or usage objects.
        // Own and freeze those values before memoizing bytes; otherwise later
        // caller/lookup edits make memory disagree with the durable serialization.
        // Unchanged entries are already deeply frozen and retain their memo keys.
        for (const [key, session] of Object.entries(draft.sessions)) {
          if (!Object.isFrozen(session)) {
            const owned = structuredClone(session)
            freezeStoreValue(owned)
            draft.sessions[key] = owned
          }
        }
        await writeStore(path, draft, beforePublish)
        // Readers see the renamed file from here on whether or not the
        // directory flush below has finished; publishing now spares them a
        // re-parse of the whole store while that flush waits on the disk.
        publishStoreCache(path, draft)
        await fsyncParentDirectory(path)
      }
      // Complete local effects before releasing this writer or admitting the next.
      afterCommit?.()
    } finally {
      await releaseLock(lock)
    }
  })
}

function hasLegacyUserDenialBoundary(session: StoredSession): boolean {
  const legacy = (session as StoredSession & { passthroughResumeUuid?: unknown }).passthroughResumeUuid
  return typeof legacy === "string" && legacy.length > 0 && !session.passthroughToolCallAssistantUuid
}

/** Distinguish an authoritative absence from a transient/corrupt read. */
export function lookupSharedSessionResult(key: string): SharedSessionLookupResult {
  const backend = activeStoreBackend()
  if (backend) return backend.lookupSharedSessionResult(getSessionStoreDir(), key)
  try {
    const document = readStoreDocumentCached(getStorePath())
    const session = document.sessions[key]
    const generation = keyGeneration(key, session, document.meta)
    if (!session) return { status: "missing", generation }
    freezeSessionForRead(session)
    // Versions 1.61.0–1.62.3 stored a user/tool_result UUID even though the SDK's
    // resumeSessionAt accepts assistant UUIDs only. Replaying once is safer than
    // resuming that invalid tail and re-triggering full-history cache churn.
    if (hasLegacyUserDenialBoundary(session)) return { status: "missing", existing: session, generation }
    return { status: "found", session, generation }
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(String(error))
    console.error("[sessionStore] read failed:", normalized.message)
    return { status: "error", error: normalized }
  }
}

export function lookupSharedSession(key: string): StoredSession | undefined {
  const result = lookupSharedSessionResult(key)
  return result.status === "found" ? result.session : undefined
}

/** Read one exact durable route. V1 documents authoritatively contain none. */
export function lookupPriorityAssignmentResult(routeKey: string): PriorityAssignmentLookupResult {
  const backend = activeStoreBackend()
  if (backend) return backend.lookupPriorityAssignmentResult(getSessionStoreDir(), routeKey)
  try {
    const document = readStoreDocumentCached(getStorePath())
    const assignment = document.meta.version === PRIORITY_STORE_META_VERSION
      ? document.meta.priorityAssignments[routeKey]
      : undefined
    const generation = priorityAssignmentGeneration(routeKey, assignment, document.meta)
    const attempt = document.meta.version === PRIORITY_STORE_META_VERSION
      ? document.meta.priorityAttempts[routeKey]
      : undefined
    return assignment
      ? { status: "found", assignment, generation, attempt }
      : { status: "missing", generation, attempt }
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(String(error))
    console.error("[sessionStore] priority route read failed:", normalized.message)
    return { status: "error", error: normalized }
  }
}

function readSharedSessionFromDocument(document: SessionStoreDocument, key: string): SharedSessionLookupResult {
  const session = document.sessions[key]
  const generation = keyGeneration(key, session, document.meta)
  if (!session) return { status: "missing", generation }
  freezeSessionForRead(session)
  if (hasLegacyUserDenialBoundary(session)) return { status: "missing", existing: session, generation }
  return { status: "found", session, generation }
}

/** Atomically inspect mapping, assignment, attempt, and rollback protection for fence recovery. */
export function lookupPriorityRecoveryState(
  routeKey: string,
  mappingKey: string,
  rollbackMappingKey?: string,
): PriorityRecoveryStateLookupResult {
  const backend = activeStoreBackend()
  if (backend) return backend.lookupPriorityRecoveryState(getSessionStoreDir(), routeKey, mappingKey, rollbackMappingKey)
  try {
    const document = readStoreDocumentCached(getStorePath())
    const mapping = readSharedSessionFromDocument(document, mappingKey)
    const rollbackMapping = rollbackMappingKey && rollbackMappingKey !== mappingKey
      ? readSharedSessionFromDocument(document, rollbackMappingKey)
      : undefined
    const assignmentRecord = document.meta.version === PRIORITY_STORE_META_VERSION
      ? document.meta.priorityAssignments[routeKey]
      : undefined
    const generation = priorityAssignmentGeneration(routeKey, assignmentRecord, document.meta)
    const attempt = document.meta.version === PRIORITY_STORE_META_VERSION
      ? document.meta.priorityAttempts[routeKey]
      : undefined
    const assignment: PriorityAssignmentLookupResult = assignmentRecord
      ? { status: "found", assignment: assignmentRecord, generation, attempt }
      : { status: "missing", generation, attempt }
    const marker = document.meta.version === PRIORITY_STORE_META_VERSION
      ? document.meta.priorityRollbackMappings[routeKey]
      : undefined
    const rollbackMarker = marker
      ? { mappingKey: marker.mappingKey, mappingGeneration: marker.mappingGeneration }
      : null
    return {
      status: "ok",
      mapping,
      ...(rollbackMapping !== undefined ? { rollbackMapping } : {}),
      assignment,
      rollbackMarker,
      mappingRollbackProtected: isPriorityRollbackMapping(document.meta, mappingKey),
    }
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(String(error))
    return { status: "error", error: normalized }
  }
}

export function lookupSharedSessionByClaudeIdResult(claudeSessionId: string): SharedSessionLookupResult {
  const backend = activeStoreBackend()
  if (backend) return backend.lookupSharedSessionByClaudeIdResult(getSessionStoreDir(), claudeSessionId)
  try {
    const document = readStoreDocumentCached(getStorePath())
    let newest: StoredSession | undefined
    let newestKey: string | undefined
    for (const [key, session] of Object.entries(document.sessions)) {
      if (session.claudeSessionId !== claudeSessionId || hasLegacyUserDenialBoundary(session)) continue
      if (!newest || session.lastUsedAt > newest.lastUsedAt) {
        newest = session
        newestKey = key
      }
    }
    return newest && newestKey
      ? { status: "found", session: freezeSessionForRead(newest), generation: getStoredSessionGeneration(newest, newestKey) }
      : { status: "missing" }
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(String(error))
    console.error("[sessionStore] read failed:", normalized.message)
    return { status: "error", error: normalized }
  }
}

export function lookupSharedSessionByClaudeId(claudeSessionId: string): StoredSession | undefined {
  const result = lookupSharedSessionByClaudeIdResult(claudeSessionId)
  return result.status === "found" ? result.session : undefined
}

function validateTranscriptLocator(locator: TranscriptLocator, claudeSessionId: string): void {
  if (locator.sessionId !== claudeSessionId) {
    throw new Error("currentTranscript.sessionId must match claudeSessionId")
  }
  if (!isAbsolute(locator.configDir)) {
    throw new Error("currentTranscript.configDir must be an absolute path")
  }
  if (locator.projectDir !== undefined && !isAbsolute(locator.projectDir)) {
    throw new Error("currentTranscript.projectDir must be an absolute path")
  }
  if (locator.lifecycleGeneration !== undefined
    && (typeof locator.lifecycleGeneration !== "string" || locator.lifecycleGeneration.length === 0)) {
    throw new Error("currentTranscript.lifecycleGeneration must be non-empty")
  }
}

function isPriorityRollbackMapping(meta: SessionStoreMeta, key: string): boolean {
  return meta.version === PRIORITY_STORE_META_VERSION
    && Object.values(meta.priorityRollbackMappings).some((rollback) => rollback.mappingKey === key)
}

export function storeSharedSession(
  key: string,
  claudeSessionId: string,
  messageCount?: number,
  lineageHash?: string,
  messageHashes?: string[],
  sdkMessageUuids?: Array<string | null>,
  contextUsage?: TokenUsage,
  messageBlockHashes?: string[][],
  passthroughToolCallAssistantUuid?: string | null,
  passthroughToolCallIds?: string[] | null,
  currentTranscript?: TranscriptLocator,
  sourceTranscript?: TranscriptLocator,
  expectedGeneration?: StoredSessionGeneration | null,
  clientLineageHash?: string | null,
  resumeContextHash?: string | null,
  beforePublish?: () => void,
): StoredSessionGeneration | false | Promise<StoredSessionGeneration | false> {
  const backend = activeStoreBackend()
  if (backend) {
    beforePublish?.()
    return backend.storeSharedSession(getSessionStoreDir(), key, claudeSessionId, messageCount,
    lineageHash, messageHashes, sdkMessageUuids, contextUsage, messageBlockHashes, passthroughToolCallAssistantUuid,
    passthroughToolCallIds, currentTranscript, sourceTranscript, expectedGeneration, clientLineageHash, resumeContextHash)
  }
  // Capture caller-owned history before the queue or disk yields. Validation
  // and publication must refer to the same values even if the caller reuses
  // its arrays or locators while this transaction waits.
  return (async () => {
    messageHashes = messageHashes?.slice()
    sdkMessageUuids = sdkMessageUuids?.slice()
    contextUsage = contextUsage === undefined ? undefined : structuredClone(contextUsage)
    messageBlockHashes = messageBlockHashes?.map(blocks => blocks.slice())
    passthroughToolCallIds = passthroughToolCallIds?.slice() ?? passthroughToolCallIds
    currentTranscript = currentTranscript === undefined ? undefined : { ...currentTranscript }
    sourceTranscript = sourceTranscript === undefined ? undefined : { ...sourceTranscript }
    if (currentTranscript !== undefined) {
      validateTranscriptLocator(currentTranscript, claudeSessionId)
    }
    if (sourceTranscript !== undefined) {
      if (!isAbsolute(sourceTranscript.configDir)) {
        throw new Error("sourceTranscript.configDir must be an absolute path")
      }
      if (sourceTranscript.projectDir !== undefined && !isAbsolute(sourceTranscript.projectDir)) {
        throw new Error("sourceTranscript.projectDir must be an absolute path")
      }
    }

    let storedGeneration: StoredSessionGeneration | false = false
    return mutateStore(({ sessions: store, meta }) => {
      if (isPriorityRollbackMapping(meta, key)) return false
      const existing = store[key]
      if (expectedGeneration !== undefined) {
        const actual = keyGeneration(key, existing, meta)
        const expected = expectedGeneration === null
          ? `a:${keyDigest(key)}:0`
          : expectedGeneration
        if (actual !== expected) return false
      }
      // Preserve the previous Claude session ID when the mapping changes.
      // This enables recovery when a lineage bug causes the original session
      // to be abandoned — the old ID still identifies the full conversation
      // through the supported Agent SDK session APIs.
      const sessionIdChanged = existing !== undefined && existing.claudeSessionId !== claudeSessionId
      if (sourceTranscript !== undefined) {
        if (!sessionIdChanged || sourceTranscript.sessionId !== existing?.claudeSessionId) {
          throw new Error("sourceTranscript.sessionId must match the replaced claudeSessionId")
        }
      }
      const previousClaudeSessionId = sessionIdChanged
        ? existing.claudeSessionId
        : existing?.previousClaudeSessionId
      const resolvedCurrentTranscript = sessionIdChanged
        ? currentTranscript
        : existing?.currentTranscript ?? currentTranscript
      const previousTranscript = sessionIdChanged
        ? existing?.currentTranscript ?? sourceTranscript
        : existing?.previousTranscript
      store[key] = {
        claudeSessionId,
        revision: (existing?.revision ?? 0) + 1,
        generationId: randomUUID(),
        createdAt: existing?.createdAt || Date.now(),
        lastUsedAt: Date.now(),
        messageCount: messageCount ?? existing?.messageCount ?? 0,
        lineageHash: lineageHash ?? existing?.lineageHash,
        clientLineageHash: clientLineageHash === undefined
          ? existing?.clientLineageHash
          : clientLineageHash ?? undefined,
        resumeContextHash: resumeContextHash === undefined
          ? sessionIdChanged ? undefined : existing?.resumeContextHash
          : resumeContextHash ?? undefined,
        messageHashes: messageHashes ?? existing?.messageHashes,
        messageBlockHashes: messageBlockHashes ?? existing?.messageBlockHashes,
        sdkMessageUuids: sdkMessageUuids ?? existing?.sdkMessageUuids,
        passthroughToolCallAssistantUuid: passthroughToolCallAssistantUuid === undefined
          ? existing?.passthroughToolCallAssistantUuid
          : passthroughToolCallAssistantUuid ?? undefined,
        passthroughToolCallIds: passthroughToolCallIds === undefined
          ? existing?.passthroughToolCallIds
          : passthroughToolCallIds ?? undefined,
        contextUsage: contextUsage ?? existing?.contextUsage,
        // Copy, never alias: the document is republished as the read cache, so a
        // later mutation of the caller's locator would diverge it from the file.
        ...(resolvedCurrentTranscript ? { currentTranscript: { ...resolvedCurrentTranscript } } : {}),
        ...(previousTranscript ? { previousTranscript: { ...previousTranscript } } : {}),
        ...(previousClaudeSessionId ? { previousClaudeSessionId } : {}),
      }

      // Prune only mappings that are not exact route authorities. If the
      // configured bound cannot admit this protected write, reject the whole CAS
      // rather than leave a dangling route or silently exceed the limit.
      const maxEntries = getMaxStoredSessionsLimit()
      const keys = Object.keys(store)
      const protectedMappings = meta.version === PRIORITY_STORE_META_VERSION
        ? new Set([
          ...Object.values(meta.priorityAssignments).map((assignment) => assignment.mappingKey),
          ...Object.values(meta.priorityRollbackMappings).map((rollback) => rollback.mappingKey),
        ])
        : new Set<string>()
      protectedMappings.add(key)
      const removeCount = Math.max(0, keys.length - maxEntries)
      const removable = keys
        .filter((candidate) => !protectedMappings.has(candidate))
        .sort((a, b) => (store[a]!.lastUsedAt || 0) - (store[b]!.lastUsedAt || 0))
      if (removable.length < removeCount) return false
      for (const candidate of removable.slice(0, removeCount)) {
        delete store[candidate]
        advanceKeySlot(candidate, meta)
      }
      storedGeneration = getStoredSessionGeneration(store[key]!, key)
      if (meta.version === PRIORITY_STORE_META_VERSION) {
        for (const [routeKey, assignment] of Object.entries(meta.priorityAssignments)) {
          if (assignment.mappingKey !== key) continue
          assignment.mappingGeneration = storedGeneration
          assignment.generationId = randomUUID()
          assignment.updatedAt = Date.now()
          advanceKeySlot(priorityGenerationKey(routeKey), meta)
        }
      }
      return true
    }, beforePublish).then(() => storedGeneration)
  })()
}

function validatePriorityAttemptTurn(turn: PriorityAttemptTurn | undefined): void {
  if (!turn) return
  if (!/^[A-Za-z0-9_-]{43}$/.test(turn.turnId)
    || !Number.isSafeInteger(turn.issuedAt)
    || turn.issuedAt < 0) {
    throw new Error("priority attempt requires a valid trusted turn")
  }
}

/**
 * Reserve one durable route attempt before any SDK work can become exposed.
 * A blocked/crashed attempt can be superseded only by a strictly newer trusted
 * human turn. The prior blocker remains until the newer turn publishes.
 */
export function claimPriorityAttempt(options: {
  routeKey: string
  expectedAssignmentGeneration: PriorityAssignmentGeneration
  turn?: PriorityAttemptTurn
}): PriorityAttemptClaim | false | Promise<PriorityAttemptClaim | false> {
  const backend = activeStoreBackend()
  if (backend) return backend.claimPriorityAttempt(getSessionStoreDir(), options)
  return (async () => {
    options = structuredClone(options)
    if (!options.routeKey || options.routeKey.length > 512) {
      throw new Error("priority attempt requires a bounded route key")
    }
    validatePriorityAttemptTurn(options.turn)
    const ownerToken = randomUUID()
    let claimed = false
    return mutateStore((document) => {
      const assignment = document.meta.version === PRIORITY_STORE_META_VERSION
        ? document.meta.priorityAssignments[options.routeKey]
        : undefined
      if (priorityAssignmentGeneration(options.routeKey, assignment, document.meta)
        !== options.expectedAssignmentGeneration) return false

      const existing = document.meta.version === PRIORITY_STORE_META_VERSION
        ? document.meta.priorityAttempts[options.routeKey]
        : undefined
      if (existing) {
        const floor = Math.max(
          assignment?.lastHumanTurnIssuedAt ?? -1,
          existing.blockedTurnIssuedAt ?? -1,
          existing.pendingTurnIssuedAt ?? -1,
        )
        if (!options.turn || options.turn.issuedAt <= floor) return false
      } else if (document.meta.version === PRIORITY_STORE_META_VERSION
        && Object.keys(document.meta.priorityAttempts).length >= getMaxPriorityAttemptsLimit()) {
        return false
      }

      if (document.meta.version === STORE_META_VERSION) {
        document.meta = {
          version: PRIORITY_STORE_META_VERSION,
          slots: document.meta.slots,
          priorityAssignments: {},
          priorityAttempts: {},
          priorityRollbackMappings: {},
        }
      }
      const previous = document.meta.priorityAttempts[options.routeKey]
      let blocked = previous?.blocked ?? false
      let blockedTurnDigest = previous?.blockedTurnDigest ?? null
      let blockedTurnIssuedAt = previous?.blockedTurnIssuedAt ?? null
      if (previous?.ownerToken) {
        blocked = true
        if (previous.pendingTurnIssuedAt !== null
          && (blockedTurnIssuedAt === null || previous.pendingTurnIssuedAt > blockedTurnIssuedAt)) {
          blockedTurnDigest = previous.pendingTurnDigest
          blockedTurnIssuedAt = previous.pendingTurnIssuedAt
        }
      }
      document.meta.priorityAttempts[options.routeKey] = {
        blocked,
        blockedTurnDigest,
        blockedTurnIssuedAt,
        pendingTurnDigest: options.turn?.turnId ?? null,
        pendingTurnIssuedAt: options.turn?.issuedAt ?? null,
        ownerToken,
        generationId: randomUUID(),
        updatedAt: Date.now(),
      }
      advanceKeySlot(`priority-attempt:${options.routeKey}`, document.meta)
      claimed = true
      return true
    }).then(() => claimed ? { ownerToken } : false)
  })()
}

async function settlePriorityAttempt(
  routeKey: string,
  ownerToken: string,
  disposition: "release" | "block",
): Promise<boolean> {
  if (!routeKey || routeKey.length > 512 || !UUID_PATTERN.test(ownerToken)) return false
  let settled = false
  return mutateStore((document) => {
    if (document.meta.version !== PRIORITY_STORE_META_VERSION) return false
    const attempt = document.meta.priorityAttempts[routeKey]
    if (!attempt || attempt.ownerToken !== ownerToken) return false
    if (disposition === "block") {
      attempt.blocked = true
      if (attempt.pendingTurnIssuedAt !== null
        && (attempt.blockedTurnIssuedAt === null || attempt.pendingTurnIssuedAt > attempt.blockedTurnIssuedAt)) {
        attempt.blockedTurnDigest = attempt.pendingTurnDigest
        attempt.blockedTurnIssuedAt = attempt.pendingTurnIssuedAt
      }
      attempt.pendingTurnDigest = null
      attempt.pendingTurnIssuedAt = null
      attempt.ownerToken = null
      attempt.generationId = randomUUID()
      attempt.updatedAt = Date.now()
    } else if (attempt.blocked) {
      attempt.pendingTurnDigest = null
      attempt.pendingTurnIssuedAt = null
      attempt.ownerToken = null
      attempt.generationId = randomUUID()
      attempt.updatedAt = Date.now()
    } else {
      delete document.meta.priorityAttempts[routeKey]
    }
    advanceKeySlot(`priority-attempt:${routeKey}`, document.meta)
    settled = true
    return true
  }).then(() => settled)
}

/** Release an unexposed attempt; an older blocker remains intact. */
export function releasePriorityAttempt(routeKey: string, ownerToken: string): boolean | Promise<boolean> {
  const backend = activeStoreBackend()
  if (backend) return backend.releasePriorityAttempt(getSessionStoreDir(), routeKey, ownerToken)
  return settlePriorityAttempt(routeKey, ownerToken, "release")
}

/** Persist exposure before returning an account-shaped error or cancellation. */
export function blockPriorityAttempt(routeKey: string, ownerToken: string): boolean | Promise<boolean> {
  const backend = activeStoreBackend()
  if (backend) return backend.blockPriorityAttempt(getSessionStoreDir(), routeKey, ownerToken)
  return settlePriorityAttempt(routeKey, ownerToken, "block")
}

function validatePriorityPublicationInput(options: SharedSessionAndPriorityAssignmentOptions): void {
  if (!options.key || options.key.length > 1_024) throw new Error("priority publication requires a bounded mapping key")
  if (!options.priority.routeKey || options.priority.routeKey.length > 512) {
    throw new Error("priority publication requires a bounded route key")
  }
  if (!options.priority.profileId || options.priority.profileId.length > 128) {
    throw new Error("priority publication requires a bounded profile ID")
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(options.priority.lastHumanTurnDigest)) {
    throw new Error("priority publication requires a valid human-turn digest")
  }
  if (!Number.isSafeInteger(options.priority.lastHumanTurnIssuedAt) || options.priority.lastHumanTurnIssuedAt < 0) {
    throw new Error("priority publication requires a valid human-turn issue time")
  }
  if (options.attemptOwnerToken !== undefined && !UUID_PATTERN.test(options.attemptOwnerToken)) {
    throw new Error("priority publication requires a valid attempt owner token")
  }
  if (options.currentTranscript !== undefined) validateTranscriptLocator(options.currentTranscript, options.claudeSessionId)
  if (options.rollbackMappingKey !== undefined && (
    !options.rollbackMappingKey || options.rollbackMappingKey.length > 1_024
  )) {
    throw new Error("priority publication requires a bounded rollback mapping key")
  }
  if (options.sourceTranscript !== undefined) {
    if (!isAbsolute(options.sourceTranscript.configDir)) {
      throw new Error("sourceTranscript.configDir must be an absolute path")
    }
    if (options.sourceTranscript.projectDir !== undefined && !isAbsolute(options.sourceTranscript.projectDir)) {
      throw new Error("sourceTranscript.projectDir must be an absolute path")
    }
  }
}

/**
 * Publish one session mapping and its selected priority route as one locked,
 * durable compare-and-swap. A v1 document upgrades only when this transaction
 * wins; all ordinary mapping writes preserve either input version.
 */
export function storeSharedSessionAndPriorityAssignment(
  options: SharedSessionAndPriorityAssignmentOptions,
  beforePublish?: () => void,
): SharedSessionAndPriorityAssignmentResult | false | Promise<SharedSessionAndPriorityAssignmentResult | false> {
  const backend = activeStoreBackend()
  if (backend) {
    beforePublish?.()
    return backend.storeSharedSessionAndPriorityAssignment(getSessionStoreDir(), options)
  }
  return (async () => {
    options = structuredClone(options)
    validatePriorityPublicationInput(options)
    let result: SharedSessionAndPriorityAssignmentResult | false = false
    return mutateStore((document) => {
      const existing = document.sessions[options.key]
      const actualMappingGeneration = keyGeneration(options.key, existing, document.meta)
      if (actualMappingGeneration !== options.expectedMappingGeneration) return false
      if (document.meta.version === PRIORITY_STORE_META_VERSION) {
        const markerOwners = Object.entries(document.meta.priorityRollbackMappings)
          .filter(([, rollback]) => rollback.mappingKey === options.key)
        if (markerOwners.some(([routeKey]) => routeKey !== options.priority.routeKey)) return false
        const ownMarker = document.meta.priorityRollbackMappings[options.priority.routeKey]
        if (ownMarker?.mappingKey === options.key && ownMarker.mappingGeneration !== actualMappingGeneration) return false
      }

      const existingAssignments = document.meta.version === PRIORITY_STORE_META_VERSION
        ? document.meta.priorityAssignments
        : {}
      const existingAssignment = existingAssignments[options.priority.routeKey]
      const actualAssignmentGeneration = priorityAssignmentGeneration(
        options.priority.routeKey,
        existingAssignment,
        document.meta,
      )
      if (actualAssignmentGeneration !== options.priority.expectedAssignmentGeneration) return false
      const existingAttempt = document.meta.version === PRIORITY_STORE_META_VERSION
        ? document.meta.priorityAttempts[options.priority.routeKey]
        : undefined
      if (options.attemptOwnerToken !== undefined) {
        if (existingAttempt?.ownerToken !== options.attemptOwnerToken) return false
      } else if (existingAttempt) {
        // A direct/older writer cannot bypass an in-flight or exposed claim.
        return false
      }

      const sessionIdChanged = existing !== undefined && existing.claudeSessionId !== options.claudeSessionId
      if (options.sourceTranscript !== undefined) {
        if (!sessionIdChanged || options.sourceTranscript.sessionId !== existing?.claudeSessionId) {
          throw new Error("sourceTranscript.sessionId must match the replaced claudeSessionId")
        }
      }
      const previousClaudeSessionId = sessionIdChanged
        ? existing.claudeSessionId
        : existing?.previousClaudeSessionId
      const resolvedCurrentTranscript = sessionIdChanged
        ? options.currentTranscript
        : existing?.currentTranscript ?? options.currentTranscript
      const previousTranscript = sessionIdChanged
        ? existing?.currentTranscript ?? options.sourceTranscript
        : existing?.previousTranscript
      const stored: StoredSession = {
        claudeSessionId: options.claudeSessionId,
        revision: (existing?.revision ?? 0) + 1,
        generationId: randomUUID(),
        createdAt: existing?.createdAt || Date.now(),
        lastUsedAt: Date.now(),
        messageCount: options.messageCount,
        lineageHash: options.lineageHash,
        clientLineageHash: options.clientLineageHash,
        resumeContextHash: options.resumeContextHash,
        messageHashes: options.messageHashes,
        messageBlockHashes: options.messageBlockHashes,
        sdkMessageUuids: options.sdkMessageUuids,
        passthroughToolCallAssistantUuid: options.passthroughToolCallAssistantUuid ?? undefined,
        passthroughToolCallIds: options.passthroughToolCallIds ?? undefined,
        contextUsage: options.contextUsage,
        ...(resolvedCurrentTranscript ? { currentTranscript: { ...resolvedCurrentTranscript } } : {}),
        ...(previousTranscript ? { previousTranscript: { ...previousTranscript } } : {}),
        ...(previousClaudeSessionId ? { previousClaudeSessionId } : {}),
      }
      document.sessions[options.key] = stored
      const mappingGeneration = getStoredSessionGeneration(stored, options.key)

      if (document.meta.version === STORE_META_VERSION) {
        document.meta = {
          version: PRIORITY_STORE_META_VERSION,
          slots: document.meta.slots,
          priorityAssignments: {},
          priorityAttempts: {},
          priorityRollbackMappings: {},
        }
      }
      const assignment: DurablePriorityAssignment = {
        profileId: options.priority.profileId,
        lastHumanTurnDigest: options.priority.lastHumanTurnDigest,
        lastHumanTurnIssuedAt: options.priority.lastHumanTurnIssuedAt,
        mappingKey: options.key,
        mappingGeneration,
        generationId: randomUUID(),
        updatedAt: Date.now(),
      }
      const priorityAssignments = document.meta.priorityAssignments
      const priorityRollbackMappings = document.meta.priorityRollbackMappings
      priorityAssignments[options.priority.routeKey] = assignment
      const existingRollback = priorityRollbackMappings[options.priority.routeKey]
      const rollbackMappingKey = options.rollbackMappingKey ?? existingAssignment?.mappingKey
      if (rollbackMappingKey && rollbackMappingKey !== options.key) {
        const rollbackMapping = document.sessions[rollbackMappingKey]
        if (!rollbackMapping) {
          throw new Error("priority rollback mapping disappeared before publication")
        }
        const rollbackMappingGeneration = getStoredSessionGeneration(rollbackMapping, rollbackMappingKey)
        if (
          existingAssignment?.mappingKey === rollbackMappingKey
          && existingAssignment.mappingGeneration !== rollbackMappingGeneration
        ) return false
        priorityRollbackMappings[options.priority.routeKey] = existingRollback?.mappingKey === rollbackMappingKey
          ? existingRollback
          : { mappingKey: rollbackMappingKey, mappingGeneration: rollbackMappingGeneration }
      } else {
        delete priorityRollbackMappings[options.priority.routeKey]
      }
      advanceKeySlot(priorityGenerationKey(options.priority.routeKey), document.meta)

      const maxSessions = getMaxStoredSessionsLimit()
      const maxAssignments = getMaxPriorityAssignmentsLimit()
      const referencedMappingKeys = (): Set<string> => new Set(
        Object.values(priorityAssignments).map((candidate) => candidate.mappingKey),
      )

      // Route retention cannot exceed the number of exact mapping proofs the
      // session bound can retain. Evict unrelated routes first, then their now-
      // unreferenced mappings. The route being published is never a victim.
      const sortedRoutes = Object.keys(priorityAssignments)
        .filter((candidate) => (
          candidate !== options.priority.routeKey
          && priorityRollbackMappings[candidate] === undefined
        ))
        .sort((left, right) => (
          priorityAssignments[left]!.updatedAt - priorityAssignments[right]!.updatedAt
        ))
      while (
        Object.keys(priorityAssignments).length > maxAssignments
        || referencedMappingKeys().size > maxSessions
      ) {
        const candidate = sortedRoutes.shift()
        if (!candidate) return false
        delete priorityAssignments[candidate]
        delete priorityRollbackMappings[candidate]
        advanceKeySlot(priorityGenerationKey(candidate), document.meta)
      }

      const protectedMappings = referencedMappingKeys()
      protectedMappings.add(options.key)
      // A late cancel must be able to restore every in-flight pre-publication
      // route. Those different fallback mappings form a separately bounded
      // rollback backlog: at most one retained mapping per durable route.
      for (const rollback of Object.values(priorityRollbackMappings)) {
        protectedMappings.add(rollback.mappingKey)
      }
      const protectedExistingCount = [...protectedMappings]
        .filter((candidate) => document.sessions[candidate] !== undefined)
        .length
      const retainedSessionLimit = Math.max(maxSessions, protectedExistingCount)
      const sortedSessions = Object.keys(document.sessions)
        .filter((candidate) => !protectedMappings.has(candidate))
        .sort((left, right) => document.sessions[left]!.lastUsedAt - document.sessions[right]!.lastUsedAt)
      while (Object.keys(document.sessions).length > retainedSessionLimit) {
        const candidate = sortedSessions.shift()
        if (!candidate) break
        delete document.sessions[candidate]
        advanceKeySlot(candidate, document.meta)
      }

      result = {
        mappingGeneration,
        assignmentGeneration: getPriorityAssignmentGeneration(assignment, options.priority.routeKey),
        previousMapping: existing ? structuredClone(existing) : null,
        previousAssignment: existingAssignment ? structuredClone(existingAssignment) : null,
      }
      return true
    }, beforePublish).then(() => result)
  })()
}

/**
 * Make a successful publication irrevocable and prune its rollback backlog.
 * Exact route+mapping CAS prevents a late finalizer from touching newer work.
 */
export function finalizeSharedSessionAndPriorityAssignment(
  options: FinalizeSharedSessionAndPriorityAssignmentOptions,
  beforePublish?: () => void,
): boolean | Promise<boolean> {
  const backend = activeStoreBackend()
  if (backend) {
    beforePublish?.()
    return backend.finalizeSharedSessionAndPriorityAssignment(getSessionStoreDir(), options)
  }
  return (async () => {
    options = structuredClone(options)
    let finalized = false
    return mutateStore((document) => {
      if (document.meta.version !== PRIORITY_STORE_META_VERSION) return false
      const mapping = document.sessions[options.key]
      if (keyGeneration(options.key, mapping, document.meta) !== options.expectedMappingGeneration) return false
      const assignment = document.meta.priorityAssignments[options.routeKey]
      if (
        !assignment
        || priorityAssignmentGeneration(options.routeKey, assignment, document.meta)
        !== options.expectedAssignmentGeneration
      ) return false
      const rollback = document.meta.priorityRollbackMappings[options.routeKey]
      if (rollback?.mappingKey !== options.rollbackMappingKey) return false
      const attempt = document.meta.priorityAttempts[options.routeKey]
      if (options.attemptOwnerToken !== undefined) {
        if (attempt?.ownerToken !== options.attemptOwnerToken) return false
      } else if (attempt) return false

      delete document.meta.priorityRollbackMappings[options.routeKey]
      if (options.attemptOwnerToken !== undefined) {
        delete document.meta.priorityAttempts[options.routeKey]
        advanceKeySlot(`priority-attempt:${options.routeKey}`, document.meta)
      }
      assignment.generationId = randomUUID()
      assignment.updatedAt = Date.now()
      advanceKeySlot(priorityGenerationKey(options.routeKey), document.meta)
      const protectedMappings = new Set([
        ...Object.values(document.meta.priorityAssignments).map((candidate) => candidate.mappingKey),
        ...Object.values(document.meta.priorityRollbackMappings).map((rollback) => rollback.mappingKey),
      ])
      const maxSessions = getMaxStoredSessionsLimit()
      const protectedExistingCount = [...protectedMappings]
        .filter((candidate) => document.sessions[candidate] !== undefined)
        .length
      const retainedLimit = Math.max(maxSessions, protectedExistingCount)
      const removable = Object.keys(document.sessions)
        .filter((candidate) => !protectedMappings.has(candidate))
        .sort((left, right) => document.sessions[left]!.lastUsedAt - document.sessions[right]!.lastUsedAt)
      while (Object.keys(document.sessions).length > retainedLimit) {
        const candidate = removable.shift()
        if (!candidate) break
        delete document.sessions[candidate]
        advanceKeySlot(candidate, document.meta)
      }
      finalized = true
      return true
    }, beforePublish).then(() => finalized)
  })()
}

function performSharedPriorityRollback(
  options: RollbackSharedSessionAndPriorityAssignmentOptions,
  recoveryOptions?: { allowSettledAttempt: boolean; blockMatchingAttempt: boolean },
): Promise<RollbackSharedSessionAndPriorityAssignmentResult | false> {
  return (async () => {
    options = structuredClone(options)
    let result: RollbackSharedSessionAndPriorityAssignmentResult | false = false
    return mutateStore((document) => {
      if (document.meta.version !== PRIORITY_STORE_META_VERSION) return false
      const currentMapping = document.sessions[options.key]
      if (keyGeneration(options.key, currentMapping, document.meta) !== options.expectedMappingGeneration) return false
      const currentAssignment = document.meta.priorityAssignments[options.routeKey]
      if (
        priorityAssignmentGeneration(options.routeKey, currentAssignment, document.meta)
        !== options.expectedAssignmentGeneration
      ) return false
      const attempt = document.meta.priorityAttempts[options.routeKey]
      if (recoveryOptions?.allowSettledAttempt) {
        if (options.attemptOwnerToken !== undefined) {
          if (attempt?.ownerToken !== null && attempt?.ownerToken !== undefined
            && attempt.ownerToken !== options.attemptOwnerToken) return false
        } else if (attempt) return false
      } else if (options.attemptOwnerToken !== undefined) {
        if (attempt?.ownerToken !== options.attemptOwnerToken) return false
      } else if (attempt) return false
      const expectedRollback = options.previousAssignment
        && options.previousAssignment.mappingKey !== options.key
        ? {
          mappingKey: options.previousAssignment.mappingKey,
          mappingGeneration: options.previousAssignment.mappingGeneration,
        }
        : undefined
      const actualRollback = document.meta.priorityRollbackMappings[options.routeKey]
      if (
        actualRollback?.mappingKey !== expectedRollback?.mappingKey
        || actualRollback?.mappingGeneration !== expectedRollback?.mappingGeneration
      ) return false

      let restoredMapping: StoredSession | null = null
      if (options.previousMapping) {
        restoredMapping = {
          ...structuredClone(options.previousMapping),
          revision: (options.previousMapping.revision ?? 0) + 1,
          generationId: randomUUID(),
        }
        document.sessions[options.key] = restoredMapping
      } else {
        delete document.sessions[options.key]
        advanceKeySlot(options.key, document.meta)
      }
      const mappingGeneration = keyGeneration(options.key, restoredMapping ?? undefined, document.meta)

      let restoredAssignment: DurablePriorityAssignment | null = null
      if (options.previousAssignment) {
        restoredAssignment = {
          ...structuredClone(options.previousAssignment),
          mappingGeneration: options.previousAssignment.mappingKey === options.key
            ? mappingGeneration
            : options.previousAssignment.mappingGeneration,
          generationId: randomUUID(),
          updatedAt: Date.now(),
        }
        document.meta.priorityAssignments[options.routeKey] = restoredAssignment
      } else {
        delete document.meta.priorityAssignments[options.routeKey]
      }
      delete document.meta.priorityRollbackMappings[options.routeKey]
      if (recoveryOptions?.blockMatchingAttempt && options.attemptOwnerToken !== undefined
        && attempt?.ownerToken === options.attemptOwnerToken) {
        const blockedTurnIssuedAt = attempt.pendingTurnIssuedAt !== null
          && (attempt.blockedTurnIssuedAt === null || attempt.pendingTurnIssuedAt > attempt.blockedTurnIssuedAt)
          ? attempt.pendingTurnIssuedAt
          : attempt.blockedTurnIssuedAt
        const blockedTurnDigest = attempt.pendingTurnIssuedAt !== null
          && (attempt.blockedTurnIssuedAt === null || attempt.pendingTurnIssuedAt > attempt.blockedTurnIssuedAt)
          ? attempt.pendingTurnDigest
          : attempt.blockedTurnDigest
        document.meta.priorityAttempts[options.routeKey] = {
          blocked: true,
          blockedTurnDigest,
          blockedTurnIssuedAt,
          pendingTurnDigest: null,
          pendingTurnIssuedAt: null,
          ownerToken: null,
          generationId: randomUUID(),
          updatedAt: Date.now(),
        }
        advanceKeySlot(`priority-attempt:${options.routeKey}`, document.meta)
      }
      advanceKeySlot(priorityGenerationKey(options.routeKey), document.meta)
      const assignmentGeneration = priorityAssignmentGeneration(
        options.routeKey,
        restoredAssignment ?? undefined,
        document.meta,
      )
      result = {
        mappingGeneration,
        assignmentGeneration,
        restoredMapping,
        restoredAssignment,
      }
      return true
    }).then(() => result)
  })()
}

/** Restore the exact pre-request authorities after a canceled late publication. */
export function rollbackSharedSessionAndPriorityAssignment(
  options: RollbackSharedSessionAndPriorityAssignmentOptions,
): RollbackSharedSessionAndPriorityAssignmentResult | false | Promise<RollbackSharedSessionAndPriorityAssignmentResult | false> {
  const backend = activeStoreBackend()
  if (backend) return backend.rollbackSharedSessionAndPriorityAssignment(getSessionStoreDir(), options)
  return performSharedPriorityRollback(options)
}

/** Atomically roll back a priority publication during fence recovery, blocking a still-pending owned attempt. */
export function recoverPriorityPublicationRollback(
  options: RecoverPriorityPublicationRollbackOptions,
): RollbackSharedSessionAndPriorityAssignmentResult | false | Promise<RollbackSharedSessionAndPriorityAssignmentResult | false> {
  const backend = activeStoreBackend()
  if (backend) return backend.recoverPriorityPublicationRollback(getSessionStoreDir(), options)
  return performSharedPriorityRollback(options, {
    allowSettledAttempt: true,
    blockMatchingAttempt: options.settlePendingAttempt === "block",
  })
}

function sameTranscriptLocator(left: TranscriptLocator | undefined, right: TranscriptLocator): boolean {
  return left?.sessionId === right.sessionId
    && left.configDir === right.configDir
    && left.projectDir === right.projectDir
    && left.lifecycleGeneration === right.lifecycleGeneration
}

/** Attach an exact transcript locator without changing lineage or SDK identity.
 * The durable revision advances so concurrent readers cannot miss the mutation. */
export function attachSharedTranscriptLocator(
  key: string,
  expectedClaudeSessionId: string,
  locator: TranscriptLocator,
  expectedGeneration?: StoredSessionGeneration,
  beforePublish?: () => void,
): StoredSessionGeneration | false | Promise<StoredSessionGeneration | false> {
  const backend = activeStoreBackend()
  if (backend) {
    beforePublish?.()
    return backend.attachSharedTranscriptLocator(getSessionStoreDir(), key,
    expectedClaudeSessionId, locator, expectedGeneration)
  }
  return (async () => {
    locator = { ...locator }
    validateTranscriptLocator(locator, expectedClaudeSessionId)
    let attachedGeneration: StoredSessionGeneration | false = false
    return mutateStore(({ sessions: store, meta }) => {
      if (isPriorityRollbackMapping(meta, key)) return false
      const existing = store[key]
      if (!existing || existing.claudeSessionId !== expectedClaudeSessionId) return false
      if (expectedGeneration !== undefined && getStoredSessionGeneration(existing, key) !== expectedGeneration) return false
      if (!sameTranscriptLocator(existing.currentTranscript, locator)) {
        // Copy, never alias — same reason as in storeSharedSession.
        const attached: StoredSession = {
          ...existing,
          currentTranscript: { ...locator },
          revision: (existing.revision ?? 0) + 1,
          generationId: randomUUID(),
        }
        store[key] = attached
        attachedGeneration = getStoredSessionGeneration(attached, key)
        if (meta.version === PRIORITY_STORE_META_VERSION) {
          for (const [routeKey, assignment] of Object.entries(meta.priorityAssignments)) {
            if (assignment.mappingKey !== key) continue
            assignment.mappingGeneration = attachedGeneration
            assignment.generationId = randomUUID()
            assignment.updatedAt = Date.now()
            advanceKeySlot(priorityGenerationKey(routeKey), meta)
          }
        }
      } else {
        attachedGeneration = getStoredSessionGeneration(existing, key)
        // API success is independent of publication: this locked draft is unchanged.
        return false
      }
      return true
    }, beforePublish).then(() => attachedGeneration)
  })()
}

/** Ensure a single session is absent from the shared file store.
 *  Used when a session is detected as stale (e.g. expired upstream).
 *  Absence is an idempotent success; false is reserved for a present mapping
 *  whose exact expected generation no longer matches. */
export function evictSharedSession(
  key: string,
  expectedGeneration?: StoredSessionGeneration,
): boolean | Promise<boolean> {
  const backend = activeStoreBackend()
  if (backend) return backend.evictSharedSession(getSessionStoreDir(), key, expectedGeneration)
  return (async () => {
    let evicted = false
    return mutateStore(({ sessions: store, meta }) => {
      const existing = store[key]
      if (!existing) {
        evicted = true
        return false
      }
      if (expectedGeneration !== undefined && getStoredSessionGeneration(existing, key) !== expectedGeneration) return false
      if (isPriorityRollbackMapping(meta, key)) return false
      delete store[key]
      advanceKeySlot(key, meta)
      evicted = true
      return true
    }).then(() => evicted)
  })()
}

/**
 * How long a superseded copy is kept. A conversation that moves to another
 * account and comes back - typically once the first account's 5-hour usage
 * window has reset - finds the copy it left there, which lacks the turns it
 * took since. That copy is resumed only while no other account's copy holds
 * more of the history the client sends (copyElsewhereHoldingMore), as after a
 * rewind to a point it holds; otherwise, and once it is gone, the history is
 * replayed as flattened, window-trimmed text.
 */
export const DEFAULT_PROFILE_COPY_GRACE_MS = 24 * 60 * 60_000

function pinnedTranscriptCount(session: StoredSession): number {
  let count = 0
  if (session.currentTranscript?.sessionId === session.claudeSessionId) count++
  if (session.previousTranscript && session.previousTranscript.sessionId === session.previousClaudeSessionId) count++
  return count
}

function selectSupersededProfileCopies(
  document: SessionStoreDocument,
  options: ProfileCopyPruneOptions,
  now: number,
): string[] {
  const protectedKeys = new Set(document.meta.version === PRIORITY_STORE_META_VERSION
    ? [
        ...Object.values(document.meta.priorityAssignments).map(assignment => assignment.mappingKey),
        ...Object.values(document.meta.priorityRollbackMappings).map(rollback => rollback.mappingKey),
      ] : [])
  return selectProfileCopies(Object.entries(document.sessions).map(([key, session]) => ({
    key, lastUsedAt: session.lastUsedAt || 0, pinnedTranscripts: pinnedTranscriptCount(session),
  })), protectedKeys, options, now)
}

/** Candidate conversations only; callers must fence turns before deleting their mappings. */
export function listSupersededProfileConversations(options: ProfileCopyPruneOptions): string[] {
  const backend = activeStoreBackend()
  if (backend) return backend.listSupersededProfileConversations(getSessionStoreDir(), options)
  const profileIds = new Set(options.profileIds)
  const candidates = selectSupersededProfileCopies(readStoreDocumentCached(getStorePath()),
    { ...options, profileIds }, Date.now())
  return [...new Set(candidates.map(key => {
    const separator = key.indexOf(":")
    return separator > 0 && key.slice(0, separator) !== "default" && profileIds.has(key.slice(0, separator))
      ? key.slice(separator + 1) : key
  }))]
}

/**
 * Remove mappings superseded by a newer copy of the same conversation under
 * another profile, oldest first. Past the grace window a copy is rarely
 * returned to, yet it keeps its per-message hashes in every store write and
 * its transcript pinned. Removal unpins those transcripts; lifecycle
 * reconciliation retires them through the normal bounded backlog.
 * Returns the number of mappings removed.
 */
export function pruneSupersededProfileCopies(options: ProfileCopyPruneOptions): number | Promise<number> {
  const backend = activeStoreBackend()
  if (backend) return backend.pruneSupersededProfileCopies(getSessionStoreDir(), options)
  return (async () => {
    options = { ...options, profileIds: new Set(options.profileIds) }
    // Select from the cached document first so the common no-op sweep takes no
    // lock and writes nothing.
    if (selectSupersededProfileCopies(readStoreDocumentCached(getStorePath()), options, Date.now()).length === 0) {
      return 0
    }
    let pruned = 0
    return mutateStore(({ sessions, meta }) => {
      const victims = selectSupersededProfileCopies({ sessions, meta }, options, Date.now())
      for (const key of victims) {
        delete sessions[key]
        advanceKeySlot(key, meta)
      }
      pruned = victims.length
      return pruned > 0
    }).then(() => pruned)
  })()
}

/** Look up recovery information for a session key.
 *  Returns the current and previous Claude session IDs, plus derived
 *  file paths and CLI commands for conversation recovery. */
export function lookupSessionRecovery(key: string): {
  claudeSessionId: string
  previousClaudeSessionId?: string
  createdAt: number
  lastUsedAt: number
  messageCount: number
} | undefined {
  const backend = activeStoreBackend()
  if (backend) return backend.lookupSessionRecovery(getSessionStoreDir(), key)
  const store = readStore()
  const session = store[key]
  if (!session) return undefined
  return {
    claudeSessionId: session.claudeSessionId,
    previousClaudeSessionId: session.previousClaudeSessionId,
    createdAt: session.createdAt,
    lastUsedAt: session.lastUsedAt,
    messageCount: session.messageCount,
  }
}

/** List all stored session keys and their Claude session IDs.
 *  Used by the recovery endpoint to find sessions by partial match. */
export function listStoredSessions(): Array<{
  key: string
  claudeSessionId: string
  previousClaudeSessionId?: string
  createdAt: number
  lastUsedAt: number
  messageCount: number
}> {
  const backend = activeStoreBackend()
  if (backend) return backend.listStoredSessions(getSessionStoreDir())
  const store = readStore()
  return Object.entries(store).map(([key, session]) => ({
    key,
    claudeSessionId: session.claudeSessionId,
    previousClaudeSessionId: session.previousClaudeSessionId,
    createdAt: session.createdAt,
    lastUsedAt: session.lastUsedAt,
    messageCount: session.messageCount,
  }))
}

export function clearSharedSessions(afterCommit?: () => void): void | Promise<void> {
  const backend = activeStoreBackend()
  if (backend) return backend.clearSharedSessions(getSessionStoreDir(), afterCommit)
  return mutateStore(({ sessions: store, meta }) => {
    for (const key of Object.keys(store)) {
      delete store[key]
      advanceKeySlot(key, meta)
    }
    if (meta.version === PRIORITY_STORE_META_VERSION) {
      for (const routeKey of Object.keys(meta.priorityAssignments)) {
        delete meta.priorityAssignments[routeKey]
        delete meta.priorityRollbackMappings[routeKey]
        advanceKeySlot(priorityGenerationKey(routeKey), meta)
      }
      for (const routeKey of Object.keys(meta.priorityAttempts)) {
        delete meta.priorityAttempts[routeKey]
        advanceKeySlot(`priority-attempt:${routeKey}`, meta)
      }
    }
    return true
  }, undefined, afterCommit)
}

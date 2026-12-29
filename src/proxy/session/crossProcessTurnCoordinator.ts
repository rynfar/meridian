import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { hostname, uptime } from "node:os"
import { basename, dirname, join } from "node:path"
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises"
import {
  directoryRenameWasBlocked,
  syncDirectoryDurably,
} from "./durableFileSystem"
import {
  createRecoveryClaimOwner,
  getRecoveryClaimPath,
  getRecoveryClaimTombstonePath,
  parseRecoveryClaimOwnerJson,
  recoveryClaimIsAbandoned,
  type RecoveryClaimOwner,
} from "./recoveryClaim"
import {
  DEFAULT_RELEASE_RETRY_DELAYS_MS,
  abandonedBySelf,
  dropLockToken,
  holdLockToken,
  lockRegistryId,
} from "./liveLockTokens"
import {
  captureProcessIncarnation,
  parseProcessIncarnation,
  processIncarnationIsDead,
  type ProcessIncarnation,
} from "./processIncarnation"

const OWNER_FILE = "owner.json"
const DEFAULT_ACQUIRE_TIMEOUT_MS = 30_000
const DEFAULT_STALE_AFTER_MS = 30_000
const DEFAULT_RETRY_DELAY_MS = 25
// os.uptime() is whole seconds on some platforms, so the boot instant derived
// from it can land up to a second late. Only activity clearly before it counts
// as belonging to an earlier boot.
const BOOT_CLOCK_TOLERANCE_MS = 5_000

export interface CrossProcessTurnCoordinatorOptions {
  /** Maximum time an acquire may wait. Acquires always have a finite bound. */
  acquireTimeoutMs?: number
  /** A lock with no fresh heartbeat for this long may be recovered. */
  staleAfterMs?: number
  /** Defaults to one third of `staleAfterMs`. Must be shorter than it. */
  heartbeatIntervalMs?: number
  /** Delay between attempts while another process owns the turn. */
  retryDelayMs?: number
  /**
   * Background retry delays after a release fails on a filesystem error. The
   * last delay repeats until the lock is gone; an empty list disables retries.
   */
  releaseRetryDelaysMs?: readonly number[]
  /** Wall-clock instant the host booted. Injected by tests. */
  bootTimeMs?: () => number
  /**
   * Disable filesystem cross-process turn locks for single-instance
   * deployments where in-process SessionTurnCoordinator already serializes all
   * turns on the shared session directory. Defaults to false.
   */
  disabled?: boolean
}

export interface CrossProcessTurnLease {
  readonly waitedMs: number
  /** Stop the heartbeat and release the lock if this lease still owns it. */
  release(): Promise<void>
  /** Stop the heartbeat timer without releasing ownership (used when shutting down a fenced lease). */
  stopHeartbeat?(): void
}

interface OwnerRecord {
  token: string
  lockRegistryId?: string
  pid: number
  hostname: string
  createdAt: number
  incarnation: ProcessIncarnation
}

interface LockSnapshot {
  dev: bigint
  ino: bigint
  mtimeMs: number
  owner?: OwnerRecord
  /**
   * Freshest heartbeat. Without a readable owner the token is unknown, so this
   * is the newest of owner.json and every heartbeat file in the directory.
   */
  heartbeatMtimeMs?: number
}

export class CrossProcessTurnAcquireTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out acquiring cross-process turn lock after ${timeoutMs}ms`)
    this.name = "CrossProcessTurnAcquireTimeoutError"
  }
}

export class CrossProcessTurnOwnershipError extends Error {
  constructor(message = "Cross-process turn lease no longer owns its lock") {
    super(message)
    this.name = "CrossProcessTurnOwnershipError"
  }
}

function abortError(reason?: unknown): Error {
  if (reason instanceof Error) return reason
  return new DOMException(
    typeof reason === "string" && reason ? reason : "The request was cancelled",
    "AbortError",
  )
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code
}

function positiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive finite number`)
  }
  return value
}

function heartbeatName(token: string): string {
  return `heartbeat-${token}`
}

function lockName(key: string): string {
  return `${createHash("sha256").update(key).digest("hex")}.lock`
}

async function readOwner(lockPath: string): Promise<OwnerRecord | undefined> {
  let raw: string
  try {
    raw = await readFile(join(lockPath, OWNER_FILE), "utf8")
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined
    throw error
  }

  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    // A host crash can leave owner.json with its size but not its data (all
    // NUL bytes). canRecover decides when such an ownerless directory is
    // abandoned.
    return undefined
  }
  if (
    typeof value === "object"
    && value !== null
    && "token" in value
    && typeof value.token === "string"
    && value.token.length > 0
    && "pid" in value
    && typeof value.pid === "number"
    && Number.isInteger(value.pid)
    && value.pid > 0
    && "hostname" in value
    && typeof value.hostname === "string"
    && "createdAt" in value
    && typeof value.createdAt === "number"
    && Number.isFinite(value.createdAt)
    && "incarnation" in value
    && parseProcessIncarnation(value.incarnation) !== undefined
  ) {
    return value as OwnerRecord
  }
  return undefined
}

async function snapshotLock(lockPath: string): Promise<LockSnapshot | undefined> {
  let lockStat
  try {
    lockStat = await lstat(lockPath, { bigint: true })
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined
    throw error
  }
  if (!lockStat.isDirectory()) {
    throw new Error(`Cross-process turn lock is not a directory: ${lockPath}`)
  }

  const owner = await readOwner(lockPath)
  let heartbeatMtimeMs: number | undefined
  if (owner) {
    try {
      heartbeatMtimeMs = (await stat(join(lockPath, heartbeatName(owner.token)))).mtimeMs
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error
    }
  } else {
    heartbeatMtimeMs = await newestOwnerlessActivity(lockPath)
  }

  return {
    dev: lockStat.dev,
    ino: lockStat.ino,
    mtimeMs: Number(lockStat.mtimeMs),
    owner,
    heartbeatMtimeMs,
  }
}

async function newestOwnerlessActivity(lockPath: string): Promise<number | undefined> {
  let names: string[]
  try {
    names = await readdir(lockPath)
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined
    throw error
  }
  let newest: number | undefined
  for (const name of names) {
    if (name !== OWNER_FILE && !name.startsWith("heartbeat-")) continue
    try {
      const { mtimeMs } = await stat(join(lockPath, name))
      newest = newest === undefined ? mtimeMs : Math.max(newest, mtimeMs)
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error
    }
  }
  return newest
}

function currentBootTimeMs(): number {
  return Date.now() - uptime() * 1000
}

function sameIdentity(left: LockSnapshot, right: LockSnapshot): boolean {
  return left.dev === right.dev && left.ino === right.ino
}

function ownerIsDead(owner: OwnerRecord | undefined): boolean {
  return owner ? processIncarnationIsDead(owner.incarnation) : false
}

interface RecoveryPolicy {
  staleAfterMs: number
  bootTimeMs: () => number
}

/**
 * Whether an ownerless lock's last activity is from before the current boot.
 *
 * Nothing from an earlier boot is still running, so such a lock cannot belong
 * to a live process, whatever wrote it. Activity during this boot proves
 * nothing either way: an older writer may be paused between creating the
 * directory and its owner write, or a live holder's owner record may be
 * unreadable for another reason. Those stay fail-closed however old they are
 * (#1223: elapsed time alone admitted a second holder while the first was
 * alive). Every heartbeat file counts as activity, since the token is unknown.
 */
function ownerlessFromEarlierBoot(snapshot: LockSnapshot, policy: RecoveryPolicy): boolean {
  const lastActivity = Math.max(snapshot.mtimeMs, snapshot.heartbeatMtimeMs ?? 0)
  return lastActivity < policy.bootTimeMs() - BOOT_CLOCK_TOLERANCE_MS
}

function canRecover(snapshot: LockSnapshot, policy: RecoveryPolicy, now = Date.now()): boolean {
  // This process released the lease, but the release failed (for example
  // ENOSPC while renaming the lock away). Its heartbeat has stopped and its
  // turn is over, but the owner process is alive, so the dead-owner rule
  // below would keep the session wedged until a restart.
  if (snapshot.owner && abandonedBySelf(snapshot.owner)) return true
  // Never steal from a process that may still be executing: without a fencing
  // token in sessions.json, a stale-but-live owner could later overwrite its
  // successor. Same-host PID death is authoritative. An ownerless directory is
  // recoverable only when its last activity predates the current boot.
  // Cross-host locks fail closed and require operator cleanup after the host
  // is confirmed dead.
  const lastHeartbeat = snapshot.owner
    ? snapshot.heartbeatMtimeMs ?? snapshot.mtimeMs
    : Math.max(snapshot.mtimeMs, snapshot.heartbeatMtimeMs ?? 0)
  if (now - lastHeartbeat <= policy.staleAfterMs) return false
  if (snapshot.owner) return ownerIsDead(snapshot.owner)
  return ownerlessFromEarlierBoot(snapshot, policy)
}

interface RecoveryClaimSnapshot {
  dev: bigint
  ino: bigint
  owner?: RecoveryClaimOwner
}

async function snapshotRecoveryClaim(claimPath: string): Promise<RecoveryClaimSnapshot | undefined> {
  let info
  try {
    info = await lstat(claimPath, { bigint: true })
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined
    throw error
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return { dev: info.dev, ino: info.ino }

  let owner: RecoveryClaimOwner | undefined
  try {
    owner = parseRecoveryClaimOwnerJson(await readFile(join(claimPath, OWNER_FILE), "utf8"))
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error
  }
  return { dev: info.dev, ino: info.ino, owner }
}

/** Atomically publish a fully initialized, non-empty recovery owner directory. */
async function tryPublishRecoveryClaim(
  claimPath: string,
  generation: string,
): Promise<RecoveryClaimOwner | undefined> {
  const owner = createRecoveryClaimOwner(generation)
  // Held until the recoverer releases the claim (see liveLockTokens).
  holdLockToken(owner.token)
  let claimed = false
  const candidate = `${claimPath}.candidate-${process.pid}-${owner.token}`
  let handle: Awaited<ReturnType<typeof open>> | undefined
  let published = false
  try {
    await mkdir(candidate, { mode: 0o700 })
    handle = await open(join(candidate, OWNER_FILE), "wx", 0o600)
    await handle.writeFile(JSON.stringify(owner), "utf8")
    await handle.sync()
    await handle.close()
    handle = undefined
    await syncDirectoryDurably(candidate)

    // Every protocol-created destination is non-empty, which makes directory
    // rename an atomic no-replace publication. Malformed existing paths block.
    try {
      await lstat(claimPath)
      return undefined
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error
    }
    try {
      await rename(candidate, claimPath)
      published = true
      await syncDirectoryDurably(dirname(claimPath))
      claimed = true
      return owner
    } catch (error) {
      if (await directoryRenameWasBlocked(error, claimPath)) return undefined
      throw error
    }
  } finally {
    // Unless the caller now owns the claim, nothing here holds it.
    if (!claimed) dropLockToken(owner.token)
    await handle?.close().catch(() => undefined)
    if (!published) await rm(candidate, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Retire only the observed abandoned claim generation. Its tombstone fences ABA. */
async function retireDeadRecoveryClaim(claimPath: string, generation: string): Promise<boolean> {
  const observed = await snapshotRecoveryClaim(claimPath)
  if (!observed) return true
  if (
    !observed.owner
    || observed.owner.generation !== generation
    || !recoveryClaimIsAbandoned(observed.owner)
  ) return false

  const tombstone = getRecoveryClaimTombstonePath(claimPath, observed.owner.token)
  try {
    await lstat(tombstone)
    return false
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error
  }

  const current = await snapshotRecoveryClaim(claimPath)
  if (!current) return true
  const currentOwner = current.owner
  if (
    current.dev !== observed.dev
    || current.ino !== observed.ino
    || !currentOwner
    || currentOwner.token !== observed.owner.token
    || currentOwner.generation !== generation
    || !recoveryClaimIsAbandoned(currentOwner)
  ) return false

  try {
    await rename(claimPath, tombstone)
  } catch (error) {
    if (isErrno(error, "ENOENT")) return true
    if (await directoryRenameWasBlocked(error, tombstone)) return false
    throw error
  }

  const moved = await snapshotRecoveryClaim(tombstone)
  if (
    !moved
    || moved.dev !== observed.dev
    || moved.ino !== observed.ino
    || moved.owner?.token !== observed.owner.token
    || moved.owner?.generation !== generation
  ) throw new CrossProcessTurnOwnershipError("Recovery claim changed during retirement")
  return true
}

async function releaseRecoveryClaim(
  claimPath: string,
  owner: RecoveryClaimOwner,
): Promise<void> {
  const current = await snapshotRecoveryClaim(claimPath).catch(() => undefined)
  if (current?.owner?.token === owner.token && current.owner.generation === owner.generation) {
    await rm(claimPath, { recursive: true }).catch(() => undefined)
  }
}

async function cleanupRecoveryTombstones(claimPath: string): Promise<void> {
  const prefix = `${basename(claimPath)}.orphan-`
  try {
    for (const name of await readdir(dirname(claimPath))) {
      if (!name.startsWith(prefix)) continue
      const path = join(dirname(claimPath), name)
      const info = await lstat(path)
      if (info.isDirectory() && !info.isSymbolicLink()) {
        await rm(path, { recursive: true })
      }
    }
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error
  }
}

async function restoreMovedLock(movedPath: string, lockPath: string): Promise<void> {
  try {
    await rename(movedPath, lockPath)
  } catch (error) {
    throw new CrossProcessTurnOwnershipError(
      `Lock changed during atomic recovery and could not be restored: ${(error as Error).message}`,
    )
  }
}

/**
 * Serializes one logical turn key across processes using atomic filesystem
 * directory operations. Lock errors never cause an unlocked turn to proceed.
 */
export class CrossProcessTurnCoordinator {
  private readonly root: string
  private readonly acquireTimeoutMs: number
  private readonly staleAfterMs: number
  private readonly heartbeatIntervalMs: number
  private readonly retryDelayMs: number
  private readonly releaseRetryDelaysMs: readonly number[]
  private readonly recoveryPolicy: RecoveryPolicy
  private readonly disabled: boolean
  private rootInitialized = false
  private rootInitPromise: Promise<void> | undefined

  constructor(root: string, options: CrossProcessTurnCoordinatorOptions = {}) {
    if (!root) throw new TypeError("root must not be empty")
    this.root = root
    this.disabled = options.disabled === true
    this.acquireTimeoutMs = positiveFinite(
      options.acquireTimeoutMs ?? DEFAULT_ACQUIRE_TIMEOUT_MS,
      "acquireTimeoutMs",
    )
    this.staleAfterMs = positiveFinite(
      options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
      "staleAfterMs",
    )
    this.heartbeatIntervalMs = positiveFinite(
      options.heartbeatIntervalMs ?? Math.max(1, Math.floor(this.staleAfterMs / 3)),
      "heartbeatIntervalMs",
    )
    this.retryDelayMs = positiveFinite(
      options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
      "retryDelayMs",
    )
    if (this.heartbeatIntervalMs >= this.staleAfterMs) {
      throw new TypeError("heartbeatIntervalMs must be shorter than staleAfterMs")
    }
    this.releaseRetryDelaysMs = (options.releaseRetryDelaysMs ?? DEFAULT_RELEASE_RETRY_DELAYS_MS)
      .map((delay) => positiveFinite(delay, "releaseRetryDelaysMs"))
    this.recoveryPolicy = {
      staleAfterMs: this.staleAfterMs,
      bootTimeMs: options.bootTimeMs ?? currentBootTimeMs,
    }
  }

  /** Whether any process holds the turn lock for key, or left it behind stale. */
  isHeld(key: string): boolean {
    if (this.disabled) return false
    return existsSync(join(this.root, lockName(key)))
  }

  /** Try once without waiting or recovering a busy/dead lock. Used by maintenance. */
  async tryAcquireIdle(key: string): Promise<CrossProcessTurnLease | undefined> {
    if (this.disabled) {
      return { waitedMs: 0, stopHeartbeat: () => {}, release: () => Promise.resolve() }
    }
    const arrivedAt = Date.now()
    await this.ensureRoot()
    return this.tryAcquire(join(this.root, lockName(key)), arrivedAt)
  }

  private async ensureRoot(): Promise<void> {
    if (this.rootInitialized) return
    if (!this.rootInitPromise) {
      this.rootInitPromise = this.initializeRoot()
        .then(() => {
          this.rootInitialized = true
        })
        .finally(() => {
          this.rootInitPromise = undefined
        })
    }
    await this.rootInitPromise
  }

  private async initializeRoot(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const rootInfo = await lstat(this.root)
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
      throw new Error(`Cross-process turn root is not a private directory: ${this.root}`)
    }
    await chmod(this.root, 0o700)
  }

  async acquire(key: string, signal?: AbortSignal): Promise<CrossProcessTurnLease> {
    if (signal?.aborted) throw abortError(signal.reason)
    if (this.disabled) {
      return { waitedMs: 0, stopHeartbeat: () => {}, release: () => Promise.resolve() }
    }

    const arrivedAt = Date.now()
    const deadline = arrivedAt + this.acquireTimeoutMs
    const lockPath = join(this.root, lockName(key))
    await this.ensureRoot()

    while (true) {
      if (signal?.aborted) throw abortError(signal.reason)
      const remainingMs = deadline - Date.now()
      if (remainingMs <= 0) {
        throw new CrossProcessTurnAcquireTimeoutError(this.acquireTimeoutMs)
      }

      const lease = await this.tryAcquire(lockPath, arrivedAt)
      if (lease) {
        if (signal?.aborted) {
          await lease.release()
          throw abortError(signal.reason)
        }
        if (Date.now() > deadline) {
          await lease.release()
          throw new CrossProcessTurnAcquireTimeoutError(this.acquireTimeoutMs)
        }
        return lease
      }

      const snapshot = await snapshotLock(lockPath)
      if (snapshot && canRecover(snapshot, this.recoveryPolicy)) {
        await this.recover(lockPath, snapshot)
        continue
      }

      await this.wait(Math.min(this.retryDelayMs, remainingMs), signal)
    }
  }

  private async tryAcquire(
    lockPath: string,
    arrivedAt: number,
  ): Promise<CrossProcessTurnLease | undefined> {
    try {
      return await this.tryAcquireOnce(lockPath, arrivedAt)
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error
      // The cached turn-locks root was removed externally; re-create it once
      // and retry the acquisition.
      this.rootInitialized = false
      await this.ensureRoot()
      return this.tryAcquireOnce(lockPath, arrivedAt)
    }
  }

  private async tryAcquireOnce(
    lockPath: string,
    arrivedAt: number,
  ): Promise<CrossProcessTurnLease | undefined> {
    const incarnation = captureProcessIncarnation()
    if (!incarnation) throw new Error("cannot capture turn-lock owner process incarnation")
    const owner: OwnerRecord = {
      token: randomUUID(),
      lockRegistryId,
      pid: process.pid,
      hostname: hostname(),
      createdAt: Date.now(),
      incarnation,
    }
    // Held from before publication until the lease's release attempt is over.
    holdLockToken(owner.token)
    const candidate = `${lockPath}.candidate-${process.pid}-${owner.token}`
    let published = false
    let acquired = false
    try {
      await mkdir(candidate, { mode: 0o700 })
      await writeFile(join(candidate, OWNER_FILE), JSON.stringify(owner), {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      })
      await writeFile(join(candidate, heartbeatName(owner.token)), "", {
        flag: "wx",
        mode: 0o600,
      })
      // Renaming a fully initialized, non-empty directory publishes one lock
      // generation atomically. A competing initialized directory cannot be
      // replaced by rename on supported filesystems (EEXIST/ENOTEMPTY).
      try {
        await rename(candidate, lockPath)
        published = true
      } catch (error) {
        if (await directoryRenameWasBlocked(error, lockPath)) return undefined
        throw error
      }

      const lease = this.createLease(lockPath, owner, Date.now() - arrivedAt)
      acquired = true
      return lease
    } finally {
      if (!acquired) dropLockToken(owner.token)
      if (!published) await rm(candidate, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private createLease(
    lockPath: string,
    owner: OwnerRecord,
    waitedMs: number,
  ): CrossProcessTurnLease {
    const heartbeatPath = join(lockPath, heartbeatName(owner.token))
    let heartbeatError: Error | undefined
    let refreshing = false
    let released = false
    let releasePromise: Promise<void> | undefined

    const timer = setInterval(() => {
      if (refreshing || released) return
      refreshing = true
      const now = new Date()
      void utimes(heartbeatPath, now, now)
        .then(() => {
          heartbeatError = undefined
        })
        .catch((error: unknown) => {
          // Keep retrying. A transient filesystem error must not silently stop
          // all future heartbeats; a persistent one is reported on release.
          heartbeatError = error instanceof Error ? error : new Error(String(error))
        })
        .finally(() => {
          refreshing = false
        })
    }, this.heartbeatIntervalMs)
    timer.unref()

    return {
      waitedMs,
      stopHeartbeat: () => {
        clearInterval(timer)
      },
      release: () => {
        if (releasePromise) return releasePromise
        released = true
        clearInterval(timer)
        releasePromise = this.releaseOwned(lockPath, owner.token, heartbeatError)
          .catch((error: unknown) => {
            if (!(error instanceof CrossProcessTurnOwnershipError)) {
              this.retryRelease(lockPath, owner.token, 0)
            }
            throw error
          })
          .finally(() => {
            // The turn is over whether or not the directory moved. Dropping the
            // token lets this process reclaim a lock the release left behind.
            dropLockToken(owner.token)
          })
        return releasePromise
      },
    }
  }

  /**
   * Keep clearing a lock whose release failed on a filesystem error, so a
   * process waiting on this key is unblocked once the error clears. This
   * process does not depend on it: its own acquires reclaim the lock directly.
   *
   * It goes through `recover`, not `releaseOwned`: the generation's recovery
   * claim makes it and a same-process reclaim mutually exclusive, and the
   * identity recheck under that claim means it never moves a successor's lock.
   */
  private retryRelease(lockPath: string, token: string, attempt: number): void {
    const delays = this.releaseRetryDelaysMs
    if (delays.length === 0) return
    const delayMs = delays[Math.min(attempt, delays.length - 1)]!
    const timer = setTimeout(() => {
      void (async () => {
        const snapshot = await snapshotLock(lockPath)
        // Gone, or a later generation: the abandoned lock was already cleared.
        if (!snapshot || snapshot.owner?.token !== token) return
        await this.recover(lockPath, snapshot)
        if ((await snapshotLock(lockPath))?.owner?.token === token) {
          throw new Error("abandoned turn lock is still present")
        }
      })().catch((error: unknown) => {
        if (attempt + 1 === delays.length) {
          console.error(
            "[crossProcessTurnCoordinator] abandoned turn lock release still failing; retrying:",
            (error as Error).message,
          )
        }
        this.retryRelease(lockPath, token, attempt + 1)
      })
    }, delayMs)
    timer.unref()
  }

  private async recover(lockPath: string, snapshot: LockSnapshot): Promise<void> {
    // An ownerless lock has no token, so its directory identity names the
    // generation. Recovery re-checks that identity before moving anything.
    const generation = snapshot.owner?.token
      ?? `ownerless:${snapshot.dev}:${snapshot.ino}:${snapshot.mtimeMs}`
    const claimPath = getRecoveryClaimPath(lockPath, generation)
    let claimOwner = await tryPublishRecoveryClaim(claimPath, generation)
    if (!claimOwner) {
      if (!await retireDeadRecoveryClaim(claimPath, generation)) return
      claimOwner = await tryPublishRecoveryClaim(claimPath, generation)
      if (!claimOwner) return
    }

    let generationResolved = false
    try {
      // Only one recoverer may act on this exact generation. Dead claim owners
      // are moved to token-scoped tombstones before a successor claim appears.
      const current = await snapshotLock(lockPath)
      if (!current || !sameIdentity(snapshot, current)) {
        generationResolved = true
        return
      }
      if (!canRecover(current, this.recoveryPolicy)) return

      const movedPath = `${lockPath}.stale-${randomUUID()}`
      await rename(lockPath, movedPath)
      generationResolved = true
      const moved = await snapshotLock(movedPath)
      if (!moved || !sameIdentity(current, moved)) {
        throw new CrossProcessTurnOwnershipError("Lock changed during claimed stale recovery")
      }
      await rm(movedPath, { recursive: true })
      if (!current.owner) {
        console.error(`[crossProcessTurnCoordinator] reclaimed turn lock ${basename(lockPath)} with no readable owner from before the current boot`)
      }
    } catch (error) {
      if (isErrno(error, "ENOENT")) generationResolved = true
      else throw error
    } finally {
      await releaseRecoveryClaim(claimPath, claimOwner)
      // A claim whose cleanup failed now reads as abandoned, not live.
      dropLockToken(claimOwner.token)
      if (generationResolved) {
        await cleanupRecoveryTombstones(claimPath).catch((error) => {
          console.error("[crossProcessTurnCoordinator] recovery tombstone cleanup failed:", (error as Error).message)
        })
      }
    }
  }

  private async releaseOwned(
    lockPath: string,
    token: string,
    heartbeatError?: Error,
  ): Promise<void> {
    const before = await snapshotLock(lockPath)
    if (!before || before.owner?.token !== token) {
      throw new CrossProcessTurnOwnershipError()
    }

    const movedPath = `${lockPath}.released-${token}`
    try {
      await rename(lockPath, movedPath)
    } catch (error) {
      if (isErrno(error, "ENOENT")) throw new CrossProcessTurnOwnershipError()
      throw error
    }

    const moved = await snapshotLock(movedPath)
    if (!moved || !sameIdentity(before, moved) || moved.owner?.token !== token) {
      await restoreMovedLock(movedPath, lockPath)
      throw new CrossProcessTurnOwnershipError("Refused to release a lock owned by another token")
    }

    await rm(movedPath, { recursive: true })
    if (heartbeatError) {
      throw new Error(`Cross-process turn heartbeat failed: ${heartbeatError.message}`, {
        cause: heartbeatError,
      })
    }
  }

  private wait(delayMs: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        if (signal) signal.removeEventListener("abort", onAbort)
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(() => finish(), delayMs)
      timer.unref()
      const onAbort = () => {
        clearTimeout(timer)
        finish(abortError(signal?.reason))
      }
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true })
        if (signal.aborted) onAbort()
      }
    })
  }
}

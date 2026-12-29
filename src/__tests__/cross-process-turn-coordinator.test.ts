import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises"
import { hostname, tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  CrossProcessTurnAcquireTimeoutError,
  CrossProcessTurnCoordinator,
  CrossProcessTurnOwnershipError,
} from "../proxy/session/crossProcessTurnCoordinator"
import { captureProcessIncarnation } from "../proxy/session/processIncarnation"

const coordinatorModule = pathToFileURL(
  resolve(dirname(fileURLToPath(import.meta.url)), "../proxy/session/crossProcessTurnCoordinator.ts"),
).href
const processIncarnationModule = pathToFileURL(
  resolve(dirname(fileURLToPath(import.meta.url)), "../proxy/session/processIncarnation.ts"),
).href

const workerSource = String.raw`
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { hostname } from "node:os"
const { CrossProcessTurnCoordinator } = await import(process.env.COORDINATOR_MODULE)
const { captureProcessIncarnation } = await import(process.env.PROCESS_INCARNATION_MODULE)
const currentIncarnation = captureProcessIncarnation()
if (!currentIncarnation) throw new Error("worker process incarnation unavailable")
const deadIncarnation = (pid) => ({
  ...currentIncarnation,
  pid,
  bootId: "00000000-0000-4000-8000-000000000000",
})
const root = process.env.LOCK_ROOT
const eventFile = process.env.EVENT_FILE
const key = process.env.LOCK_KEY
const action = process.env.ACTION
const options = JSON.parse(process.env.OPTIONS)
const event = async (name, extra = {}) => {
  await appendFile(eventFile, JSON.stringify({ name, at: Date.now(), pid: process.pid, ...extra }) + "\n")
}
const keepAlive = setInterval(() => {}, 1_000)
try {
  if (action === "seed-stale") {
    const hash = createHash("sha256").update(key).digest("hex")
    const lockPath = join(root, hash + ".lock")
    await mkdir(lockPath, { recursive: true })
    await writeFile(join(lockPath, "owner.json"), JSON.stringify({
      token: "stale-seed", pid: 999_999_999, hostname: hostname(), createdAt: 1,
      incarnation: deadIncarnation(999_999_999),
    }))
    const heartbeat = join(lockPath, "heartbeat-stale-seed")
    await writeFile(heartbeat, "")
    const old = new Date(1)
    await Bun.file(heartbeat).exists()
    const { utimes } = await import("node:fs/promises")
    await utimes(heartbeat, old, old)
    await event("seeded")
  } else if (action === "seed-orphan-claim") {
    const hash = createHash("sha256").update(key).digest("hex")
    const lockPath = join(root, hash + ".lock")
    await mkdir(lockPath, { recursive: true })
    const staleToken = "stale-with-orphan-claim"
    await writeFile(join(lockPath, "owner.json"), JSON.stringify({
      token: staleToken, pid: 999_999_999, hostname: hostname(), createdAt: 1,
      incarnation: deadIncarnation(999_999_999),
    }))
    const heartbeat = join(lockPath, "heartbeat-" + staleToken)
    await writeFile(heartbeat, "")
    const claimIdentity = createHash("sha256").update(staleToken).digest("hex")
    const claimPath = lockPath + ".recover-" + claimIdentity
    const firstClaimToken = "first-dead-recovery-claim"
    const firstTombstone = claimPath + ".orphan-"
      + createHash("sha256").update(firstClaimToken).digest("hex")
    await mkdir(firstTombstone, { recursive: true })
    await writeFile(join(firstTombstone, "owner.json"), JSON.stringify({
      version: 2, generation: staleToken, token: firstClaimToken,
      pid: 999_999_998, hostname: hostname(), createdAt: 1,
      incarnation: deadIncarnation(999_999_998),
    }))
    await mkdir(claimPath, { recursive: true })
    const claimToken = "second-dead-recovery-claim"
    await writeFile(join(claimPath, "owner.json"), JSON.stringify({
      version: 2, generation: staleToken, token: claimToken,
      pid: 999_999_999, hostname: hostname(), createdAt: 1,
      incarnation: deadIncarnation(999_999_999),
    }))
    const { utimes } = await import("node:fs/promises")
    const old = new Date(1)
    await utimes(heartbeat, old, old)
    await event("seeded-orphan-claim")
  } else {
    const coordinator = new CrossProcessTurnCoordinator(root, options)
    if (action === "abort") {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), Number(process.env.ABORT_AFTER_MS))
      try {
        await coordinator.acquire(key, controller.signal)
        await event("unexpected-acquire")
      } catch (error) {
        await event("acquire-error", { errorName: error.name })
      } finally {
        clearTimeout(timer)
      }
    } else if (action === "timeout") {
      try {
        const lease = await coordinator.acquire(key)
        await event("unexpected-acquire")
        await lease.release()
      } catch (error) {
        await event("acquire-error", { errorName: error.name })
      }
    } else {
      const lease = await coordinator.acquire(key)
      await event("acquired", { waitedMs: lease.waitedMs })
      if (action === "crash") {
        clearInterval(keepAlive)
        process.exit(0)
      }
      if (action === "tamper-release") {
        const hash = createHash("sha256").update(key).digest("hex")
        const ownerPath = join(root, hash + ".lock", "owner.json")
        const owner = JSON.parse(await readFile(ownerPath, "utf8"))
        owner.token = "not-the-lease-token"
        await writeFile(ownerPath, JSON.stringify(owner))
        try {
          await lease.release()
          await event("unexpected-release")
        } catch (error) {
          await event("release-refused", { errorName: error.name })
        }
        await Bun.sleep(Number(process.env.HOLD_MS))
      } else {
        await Bun.sleep(Number(process.env.HOLD_MS || 0))
        await event("leaving")
        await lease.release()
        await lease.release()
        await event("released")
      }
    }
  }
} finally {
  clearInterval(keepAlive)
}
`

type WorkerAction = "hold" | "abort" | "timeout" | "crash" | "seed-stale" | "seed-orphan-claim" | "tamper-release"
interface WorkerEvent {
  name: string
  at: number
  pid: number
  waitedMs?: number
  errorName?: string
}

const tempRoots: string[] = []
const children = new Set<ReturnType<typeof Bun.spawn>>()

afterEach(async () => {
  for (const child of children) child.kill()
  children.clear()
  await Promise.all(tempRoots.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function makeFiles(): Promise<{ base: string, locks: string, events: string }> {
  const base = await mkdtemp(join(tmpdir(), "meridian-cross-process-turn-"))
  tempRoots.push(base)
  return { base, locks: join(base, "locks"), events: join(base, "events.jsonl") }
}

function spawnWorker(
  action: WorkerAction,
  paths: { locks: string, events: string },
  overrides: Record<string, string> = {},
): ReturnType<typeof Bun.spawn> {
  const child = Bun.spawn([process.execPath, "-e", workerSource], {
    env: {
      ...process.env,
      COORDINATOR_MODULE: coordinatorModule,
      PROCESS_INCARNATION_MODULE: processIncarnationModule,
      LOCK_ROOT: paths.locks,
      EVENT_FILE: paths.events,
      LOCK_KEY: "logical-session",
      ACTION: action,
      HOLD_MS: "0",
      OPTIONS: JSON.stringify({
        acquireTimeoutMs: 10_000,
        staleAfterMs: 800,
        heartbeatIntervalMs: 100,
        retryDelayMs: 10,
      }),
      ...overrides,
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  children.add(child)
  void child.exited.then(() => children.delete(child))
  return child
}

async function events(path: string): Promise<WorkerEvent[]> {
  try {
    const text = await readFile(path, "utf8")
    return text.trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as WorkerEvent)
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return []
    throw error
  }
}

async function waitForEvent(path: string, name: string, timeoutMs = 5_000): Promise<WorkerEvent> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = (await events(path)).find(item => item.name === name)
    if (found) return found
    await Bun.sleep(10)
  }
  throw new Error(`Timed out waiting for worker event ${name}`)
}

function lockDirectory(locks: string, key: string): string {
  return join(locks, `${createHash("sha256").update(key).digest("hex")}.lock`)
}

/**
 * Fail the lease's release the way a full disk did: the rename that moves the
 * lock away is refused, so the directory stays behind with this process's
 * owner record. A read-only lock root refuses the rename for a non-root user.
 */
async function failRelease(locks: string, release: () => Promise<void>): Promise<unknown> {
  await chmod(locks, 0o500)
  try {
    return await release().then(() => undefined, (error: unknown) => error)
  } finally {
    await chmod(locks, 0o700)
  }
}

// Root ignores directory permissions and Windows has no POSIX modes, so the
// refused rename cannot be staged there.
const canStageFailedRelease = process.platform !== "win32" && process.getuid?.() !== 0

async function expectSuccess(child: ReturnType<typeof Bun.spawn>): Promise<void> {
  const exitCode = await child.exited
  if (exitCode === 0) return
  const stderr = child.stderr instanceof ReadableStream
    ? await new Response(child.stderr).text()
    : String(child.stderr ?? "")
  throw new Error(`Worker exited ${exitCode}: ${stderr}`)
}

describe("cross-process turn coordinator", () => {
  test("serializes the same logical key in independent processes", async () => {
    const paths = await makeFiles()
    const heartbeatOptions = JSON.stringify({
      acquireTimeoutMs: 10_000,
      staleAfterMs: 120,
      heartbeatIntervalMs: 25,
      retryDelayMs: 10,
    })
    const first = spawnWorker("hold", paths, { HOLD_MS: "500", OPTIONS: heartbeatOptions })
    const firstAcquired = await waitForEvent(paths.events, "acquired")
    const second = spawnWorker("hold", paths, { HOLD_MS: "0", OPTIONS: heartbeatOptions })

    await Promise.all([expectSuccess(first), expectSuccess(second)])
    const all = await events(paths.events)
    const firstLeaving = all.find(item => item.name === "leaving" && item.pid === firstAcquired.pid)!
    const secondAcquired = all.find(item => item.name === "acquired" && item.pid !== firstAcquired.pid)!
    expect(firstLeaving.at).toBeLessThanOrEqual(secondAcquired.at)
    expect(secondAcquired.waitedMs).toBeGreaterThanOrEqual(0)
  })

  test("aborts a bounded cross-process acquire without entering the turn", async () => {
    const paths = await makeFiles()
    const holder = spawnWorker("hold", paths, { HOLD_MS: "400" })
    const held = await waitForEvent(paths.events, "acquired")
    const waiter = spawnWorker("abort", paths, { ABORT_AFTER_MS: "60" })

    await expectSuccess(waiter)
    const all = await events(paths.events)
    const failure = all.find(item => item.name === "acquire-error" && item.pid !== held.pid)
    expect(failure?.errorName).toBe("AbortError")
    expect(all.some(item => item.name === "unexpected-acquire")).toBe(false)
    await expectSuccess(holder)
  })

  test("atomically recovers locks left by dead and stale owners", async () => {
    const deadPaths = await makeFiles()
    const deadOwner = spawnWorker("crash", deadPaths)
    await waitForEvent(deadPaths.events, "acquired")
    await expectSuccess(deadOwner)
    const deadSuccessor = spawnWorker("hold", deadPaths)
    await expectSuccess(deadSuccessor)
    const deadAcquisitions = (await events(deadPaths.events)).filter(item => item.name === "acquired")
    expect(deadAcquisitions).toHaveLength(2)
    // Parent death is necessary but not sufficient: quarantine the last fresh
    // heartbeat so an orphan SDK child cannot overlap its successor.
    expect(deadAcquisitions[1]!.waitedMs).toBeGreaterThanOrEqual(500)

    const stalePaths = await makeFiles()
    const seeder = spawnWorker("seed-stale", stalePaths)
    await expectSuccess(seeder)
    const staleSuccessor = spawnWorker("hold", stalePaths)
    await expectSuccess(staleSuccessor)
    expect((await events(stalePaths.events)).some(item => item.name === "released")).toBe(true)
  })

  test("repeatedly adopts dead recovery claims and cleans resolved tombstones", async () => {
    const paths = await makeFiles()
    const seeder = spawnWorker("seed-orphan-claim", paths)
    await expectSuccess(seeder)
    const recoveryOptions = {
      OPTIONS: JSON.stringify({
        acquireTimeoutMs: 10_000,
        staleAfterMs: 100,
        heartbeatIntervalMs: 25,
        retryDelayMs: 10,
      }),
    }
    const successors = [
      spawnWorker("hold", paths, recoveryOptions),
      spawnWorker("hold", paths, recoveryOptions),
    ]
    await Promise.all(successors.map(expectSuccess))
    const all = await events(paths.events)
    expect(all.filter((item) => item.name === "acquired")).toHaveLength(2)
    expect(all.filter((item) => item.name === "released")).toHaveLength(2)
    expect((await readdir(paths.locks)).some((name) => name.includes(".recover-"))).toBe(false)
  })

  test("fails closed for live and remote recovery claim owners", async () => {
    for (const [claimHostname, claimPid] of [[hostname(), process.pid], ["remote.example", 999_999_999]] as const) {
      const paths = await makeFiles()
      const key = "logical-session"
      const lockPath = join(paths.locks, `${createHash("sha256").update(key).digest("hex")}.lock`)
      const generation = `blocked-${claimHostname}`
      await mkdir(lockPath, { recursive: true })
      await writeFile(join(lockPath, "owner.json"), JSON.stringify({
        token: generation,
        pid: 999_999_999,
        hostname: hostname(),
        createdAt: 1,
      }))
      const heartbeat = join(lockPath, `heartbeat-${generation}`)
      await writeFile(heartbeat, "")
      await utimes(heartbeat, new Date(1), new Date(1))

      const claimPath = `${lockPath}.recover-${createHash("sha256").update(generation).digest("hex")}`
      await mkdir(claimPath, { recursive: true })
      await writeFile(join(claimPath, "owner.json"), JSON.stringify({
        version: 2,
        generation,
        token: `claim-${claimHostname}`,
        pid: claimPid,
        hostname: claimHostname,
        createdAt: 1,
        incarnation: claimHostname !== hostname()
          ? { ...captureProcessIncarnation()!, pid: claimPid, hostId: "b".repeat(64) }
          : claimPid === process.pid
            ? captureProcessIncarnation()
            : {
              ...captureProcessIncarnation()!,
              pid: claimPid,
              bootId: "00000000-0000-4000-8000-000000000000",
            },
      }))

      const contender = spawnWorker("timeout", paths, {
        OPTIONS: JSON.stringify({
          acquireTimeoutMs: 120,
          staleAfterMs: 20,
          heartbeatIntervalMs: 5,
          retryDelayMs: 5,
        }),
      })
      await expectSuccess(contender)
      const failure = (await events(paths.events)).find((item) => item.name === "acquire-error")
      expect(failure?.errorName).toBe("CrossProcessTurnAcquireTimeoutError")
      expect(await readFile(join(claimPath, "owner.json"), "utf8")).toContain(`claim-${claimHostname}`)
    }
  })

  test("a lease cannot release a directory whose owner token changed", async () => {
    const paths = await makeFiles()
    const owner = spawnWorker("tamper-release", paths, {
      HOLD_MS: "450",
      OPTIONS: JSON.stringify({
        acquireTimeoutMs: 10_000,
        staleAfterMs: 2_000,
        heartbeatIntervalMs: 100,
        retryDelayMs: 10,
      }),
    })
    await waitForEvent(paths.events, "release-refused")

    const contender = spawnWorker("timeout", paths, {
      OPTIONS: JSON.stringify({
        acquireTimeoutMs: 120,
        staleAfterMs: 2_000,
        heartbeatIntervalMs: 100,
        retryDelayMs: 10,
      }),
    })
    await expectSuccess(contender)
    const failure = (await events(paths.events)).find(
      item => item.name === "acquire-error" && item.pid !== owner.pid,
    )
    expect(failure?.errorName).toBe("CrossProcessTurnAcquireTimeoutError")

    await expectSuccess(owner)
    const hash = createHash("sha256").update("logical-session").digest("hex")
    expect(await Bun.file(join(paths.locks, `${hash}.lock`, "owner.json")).exists()).toBe(true)
  })

  test.skipIf(!canStageFailedRelease)("reclaims a lock its own failed release left behind", async () => {
    const paths = await makeFiles()
    const coordinator = new CrossProcessTurnCoordinator(paths.locks, {
      acquireTimeoutMs: 10_000,
      // Far beyond the test: the abandoned lock is reclaimed because this
      // process released it, not because its heartbeat aged out.
      staleAfterMs: 60_000,
      heartbeatIntervalMs: 1_000,
      retryDelayMs: 10,
      releaseRetryDelaysMs: [60_000],
    })
    const first = await coordinator.acquire("logical-session")
    const failure = await failRelease(paths.locks, () => first.release())
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(CrossProcessTurnOwnershipError)
    const lockPath = lockDirectory(paths.locks, "logical-session")
    expect(await Bun.file(join(lockPath, "owner.json")).exists()).toBe(true)

    const second = await coordinator.acquire("logical-session")
    // Well inside the 60s stale window: reclaimed, not aged out.
    expect(second.waitedMs).toBeLessThan(10_000)
    await second.release()
    expect(await Bun.file(join(lockPath, "owner.json")).exists()).toBe(false)
  })

  test("never reclaims a lock this process still holds", async () => {
    const paths = await makeFiles()
    const options = { staleAfterMs: 60_000, heartbeatIntervalMs: 1_000, retryDelayMs: 10 }
    // Only the contender's bound is short: it is expected to run out.
    const held = await new CrossProcessTurnCoordinator(paths.locks, { ...options, acquireTimeoutMs: 10_000 })
      .acquire("logical-session")
    try {
      const contender = await new CrossProcessTurnCoordinator(paths.locks, { ...options, acquireTimeoutMs: 150 })
        .acquire("logical-session").then(
        () => undefined,
        (error: unknown) => error,
      )
      expect(contender).toBeInstanceOf(CrossProcessTurnAcquireTimeoutError)
    } finally {
      await held.release()
    }
  })

  test.skipIf(!canStageFailedRelease)("retries a failed release in the background for other processes", async () => {
    const paths = await makeFiles()
    const coordinator = new CrossProcessTurnCoordinator(paths.locks, {
      acquireTimeoutMs: 10_000,
      staleAfterMs: 60_000,
      heartbeatIntervalMs: 1_000,
      retryDelayMs: 10,
      releaseRetryDelaysMs: [50, 250, 1_000],
    })
    const lease = await coordinator.acquire("logical-session")
    expect(await failRelease(paths.locks, () => lease.release())).toBeInstanceOf(Error)

    // No acquire in this process: only the background retry can move it.
    const ownerFile = join(lockDirectory(paths.locks, "logical-session"), "owner.json")
    const deadline = Date.now() + 5_000
    while (await Bun.file(ownerFile).exists()) {
      if (Date.now() > deadline) throw new Error("abandoned lock was never released")
      await Bun.sleep(10)
    }
  })

  test.skipIf(!canStageFailedRelease)("the background retry never moves a lease that re-acquired the key", async () => {
    const paths = await makeFiles()
    const coordinator = new CrossProcessTurnCoordinator(paths.locks, {
      acquireTimeoutMs: 10_000,
      staleAfterMs: 60_000,
      heartbeatIntervalMs: 1_000,
      retryDelayMs: 10,
      releaseRetryDelaysMs: [100],
    })
    const first = await coordinator.acquire("logical-session")
    expect(await failRelease(paths.locks, () => first.release())).toBeInstanceOf(Error)
    // Reclaim before the retry fires; the retry then finds a newer generation.
    const second = await coordinator.acquire("logical-session")
    try {
      const ownerFile = join(lockDirectory(paths.locks, "logical-session"), "owner.json")
      const secondToken = (JSON.parse(await readFile(ownerFile, "utf8")) as { token: string }).token
      await Bun.sleep(400)
      expect((JSON.parse(await readFile(ownerFile, "utf8")) as { token: string }).token).toBe(secondToken)
      const contender = await new CrossProcessTurnCoordinator(paths.locks, {
        acquireTimeoutMs: 150,
        staleAfterMs: 60_000,
        heartbeatIntervalMs: 1_000,
        retryDelayMs: 10,
      }).acquire("logical-session").then(() => undefined, (error: unknown) => error)
      expect(contender).toBeInstanceOf(CrossProcessTurnAcquireTimeoutError)
    } finally {
      await second.release()
    }
  })
})

describe("cross-process turn coordinator: locks without a readable owner", () => {
  const key = "logical-session"
  const DAY_MS = 24 * 3_600_000
  const options = { acquireTimeoutMs: 10_000, staleAfterMs: 100, heartbeatIntervalMs: 25, retryDelayMs: 10 }

  /** What a host crash left of an unflushed lock: owner.json with its size but not its data. */
  async function tornLock(locks: string, lastActivityMs: number): Promise<string> {
    const lockPath = lockDirectory(locks, key)
    await mkdir(lockPath, { recursive: true })
    await writeFile(join(lockPath, "owner.json"), "\0".repeat(338))
    await writeFile(join(lockPath, "heartbeat-unknown-token"), "")
    const at = new Date(lastActivityMs)
    for (const name of await readdir(lockPath)) await utimes(join(lockPath, name), at, at)
    await utimes(lockPath, at, at)
    return lockPath
  }

  test("reclaims a torn lock whose last activity predates the current boot", async () => {
    const { locks } = await makeFiles()
    const bootedAt = Date.now() - 60_000
    await tornLock(locks, bootedAt - 3_600_000)
    const coordinator = new CrossProcessTurnCoordinator(locks, { ...options, bootTimeMs: () => bootedAt })
    const lease = await coordinator.acquire(key)
    const owner = JSON.parse(await readFile(join(lockDirectory(locks, key), "owner.json"), "utf8")) as { pid: number }
    expect(owner.pid).toBe(process.pid)
    await lease.release()
  })

  test("never reclaims a torn lock from the current boot, however old it is", async () => {
    const { locks } = await makeFiles()
    // A month-long boot, and a lock untouched for 29 days of it.
    const bootedAt = Date.now() - 30 * DAY_MS
    const lockPath = await tornLock(locks, Date.now() - 29 * DAY_MS)
    const coordinator = new CrossProcessTurnCoordinator(locks, { ...options, acquireTimeoutMs: 300, bootTimeMs: () => bootedAt })
    const refusal = await coordinator.acquire(key).then(() => undefined, (error: unknown) => error)
    expect(refusal).toBeInstanceOf(CrossProcessTurnAcquireTimeoutError)
    expect((await readFile(join(lockPath, "owner.json"))).every(byte => byte === 0)).toBe(true)
  })

  test("only one of two contenders gets a reclaimed torn lock", async () => {
    const { locks } = await makeFiles()
    const bootedAt = Date.now() - 60_000
    await tornLock(locks, bootedAt - 3_600_000)
    const contender = () => new CrossProcessTurnCoordinator(locks, { ...options, acquireTimeoutMs: 5_000, bootTimeMs: () => bootedAt })
      .acquire(key).then(lease => lease, (error: unknown) => error)
    const results = await Promise.all([contender(), contender()])
    const leases = results.filter(result => !(result instanceof Error))
    expect(leases).toHaveLength(1)
    expect(results.filter(result => result instanceof CrossProcessTurnAcquireTimeoutError)).toHaveLength(1)
    await (leases[0] as { release(): Promise<void> }).release()
  })

  // #1223's review probe: a live holder, paused, whose owner record is then
  // made unreadable and whose heartbeats age far past stale. It is from the
  // current boot, so no amount of age hands its lock to a second process.
  test.skipIf(process.platform === "win32")("never grants a second lease beside a paused live holder with an unreadable owner", async () => {
    const paths = await makeFiles()
    const holder = spawnWorker("hold", paths, { HOLD_MS: "30000" })
    await waitForEvent(paths.events, "acquired", 10_000)
    holder.kill("SIGSTOP")
    try {
      const lockPath = lockDirectory(paths.locks, key)
      await writeFile(join(lockPath, "owner.json"), "\0".repeat(338))
      const aged = new Date(Date.now() - 3_000)
      for (const name of await readdir(lockPath)) await utimes(join(lockPath, name), aged, aged)
      await utimes(lockPath, aged, aged)

      const refusal = await new CrossProcessTurnCoordinator(paths.locks, { ...options, acquireTimeoutMs: 500 })
        .acquire(key).then(() => undefined, (error: unknown) => error)
      expect(refusal).toBeInstanceOf(CrossProcessTurnAcquireTimeoutError)
      expect(() => process.kill(holder.pid, 0)).not.toThrow()
    } finally {
      holder.kill("SIGCONT")
      holder.kill()
    }
  }, 20_000)
})

describe("CrossProcessTurnCoordinator root caching and disabled mode", () => {
  test("caches initializeRoot() across acquires and recovers automatically on ENOENT", async () => {
    const { existsSync } = await import("node:fs")
    const { stat } = await import("node:fs/promises")
    const { locks } = await makeFiles()
    const coordinator = new CrossProcessTurnCoordinator(locks, {
      acquireTimeoutMs: 5_000,
      staleAfterMs: 1_000,
      heartbeatIntervalMs: 200,
      retryDelayMs: 10,
    })

    const first = await coordinator.acquire("session:cached-root")
    await first.release()
    expect(existsSync(locks)).toBe(true)
    expect((await stat(locks)).mode & 0o777).toBe(0o700)

    // Change root permissions; a cached initializeRoot() must NOT re-run chmod
    // on the hot path.
    await chmod(locks, 0o755)
    const second = await coordinator.acquire("session:cached-root")
    await second.release()
    expect((await stat(locks)).mode & 0o777).toBe(0o755)

    // If the root directory is deleted externally, the next acquire recovers on
    // ENOENT by re-running initializeRoot() and restoring 0o700.
    await rm(locks, { recursive: true, force: true })
    expect(existsSync(locks)).toBe(false)
    const third = await coordinator.acquire("session:cached-root")
    await third.release()
    expect(existsSync(locks)).toBe(true)
    expect((await stat(locks)).mode & 0o777).toBe(0o700)
  })

  test("disabled mode skips all filesystem operations while honoring AbortSignal", async () => {
    const { existsSync } = await import("node:fs")
    const { locks } = await makeFiles()
    const root = join(dirname(locks), "never-created-turn-locks")
    const coordinator = new CrossProcessTurnCoordinator(root, { disabled: true })

    expect(coordinator.isHeld("session:single-instance")).toBe(false)
    const lease = await coordinator.acquire("session:single-instance")
    expect(lease.waitedMs).toBe(0)
    lease.stopHeartbeat?.()
    await lease.release()

    const idleLease = await coordinator.tryAcquireIdle("session:single-instance")
    expect(idleLease).toBeDefined()
    expect(idleLease!.waitedMs).toBe(0)
    idleLease!.stopHeartbeat?.()
    await idleLease!.release()

    expect(existsSync(root)).toBe(false)

    const aborted = new AbortController()
    aborted.abort("cancelled")
    const err = await coordinator.acquire("session:single-instance", aborted.signal).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(err).toBeDefined()
    expect((err as Error).name).toBe("AbortError")
  })
})

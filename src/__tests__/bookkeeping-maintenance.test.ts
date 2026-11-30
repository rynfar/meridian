import { unexpectedNodeSqliteStderr } from "./fixtures/bookkeeping-support"
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test"
import { NativeDatabase as Database } from "../proxy/session/bookkeeping/nativeDatabase"
import { randomUUID } from "node:crypto"
import { spawn, spawnSync } from "node:child_process"
import * as fs from "node:fs"
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import {
  acquireMaintenanceGuard,
  acquireRuntimeGuard,
  assertGuardLease,
  BookkeepingGuardBusyError,
  MAINTENANCE_GUARD_FILENAME,
} from "../proxy/session/bookkeeping/guard"
import type { GuardLease } from "../proxy/session/bookkeeping/guard"
import { checkpointBookkeeping, checkpointBookkeepingOffline, initializeSessionBookkeeping, withBookkeepingWrite } from "../proxy/session/bookkeeping/database"
import type { BookkeepingHandle } from "../proxy/session/bookkeeping/database"
import { bootstrapResidues } from "../proxy/session/bookkeeping/bootstrapOwner"
import { BookkeepingBusyError } from "../proxy/session/bookkeeping/storagePaths"
import { captureProcessIncarnation } from "../proxy/session/processIncarnation"
import { openForMaintenance } from "../proxy/session/bookkeeping/maintenance"
import { buildNodeFixture } from "./fixtures/bookkeeping-support"

let directory: string
const held: Array<{ close(): void }> = []
function track<T extends { close(): void }>(handle: T): T {
  held.push(handle)
  return handle
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "bookkeeping-maintenance-"))
})
afterEach(() => {
  for (const handle of held.splice(0).reverse()) handle.close()
  rmSync(directory, { recursive: true, force: true })
})

it("refuses offline TRUNCATE from a sole local runtime owner without shrinking its WAL", () => {
  const runtime = track(initializeSessionBookkeeping(directory))
  withBookkeepingWrite(directory, { scope: "store" }, tx => tx.run("INSERT INTO fence_slots VALUES('store','abcd',1)"))
  const wal = runtime.path + "-wal"
  const before = statSync(wal).size
  expect(before).toBeGreaterThan(0)
  expect(() => checkpointBookkeepingOffline(directory, "TRUNCATE")).toThrow("exclusive maintenance")
  expect(statSync(wal).size).toBe(before)
  // Runtime owners retain their ordinary non-truncating checkpoint path.
  expect(checkpointBookkeeping(directory).busy).toBe(0)
})

it("allows native TRUNCATE only after runtime owners close and exclusive maintenance is acquired", () => {
  const runtime = track(initializeSessionBookkeeping(directory))
  expect(() => acquireMaintenanceGuard(directory)).toThrow(BookkeepingGuardBusyError)
  runtime.close()
  const guard = track(acquireMaintenanceGuard(directory))
  const maintenance = track(openForMaintenance(directory, { expectPhase: "READY", guard }))
  withBookkeepingWrite(directory, { scope: "store" }, tx => tx.run("INSERT INTO fence_slots VALUES('store','abcd',1)"))
  expect(statSync(maintenance.path + "-wal").size).toBeGreaterThan(0)
  expect(() => acquireRuntimeGuard(directory)).toThrow(BookkeepingGuardBusyError)
  expect(checkpointBookkeepingOffline(directory, "TRUNCATE").busy).toBe(0)
  expect(statSync(maintenance.path + "-wal").size).toBe(0)
})

it("allows multiple shared holders and requires every one to stop before maintenance", () => {
  const first = track(acquireRuntimeGuard(directory))
  const second = track(acquireRuntimeGuard(directory))
  expect(first.mode).toBe("shared")
  expect(second.mode).toBe("shared")
  expect(() => acquireMaintenanceGuard(directory)).toThrow("stop all proxies")
  first.close()
  expect(() => acquireMaintenanceGuard(directory)).toThrow(BookkeepingGuardBusyError)
  second.close()
  const exclusive = track(acquireMaintenanceGuard(directory))
  expect(exclusive.mode).toBe("exclusive")
  expect(() => acquireRuntimeGuard(directory)).toThrow(BookkeepingGuardBusyError)
})

it("uses a private rollback-journal guard with durable format identity", () => {
  const lease = track(acquireRuntimeGuard(directory))
  expect(statSync(lease.path).mode & 0o777).toBe(0o600)
  lease.close()
  const db = new Database(lease.path)
  try {
    expect(db.pragma("journal_mode")).toEqual([{ journal_mode: "delete" }])
    expect(db.pragma("user_version")).toEqual([{ user_version: 1 }])
    expect(db.prepare("SELECT format,epoch FROM maintenance_guard").all()).toEqual([
      { format: "meridian-bookkeeping-guard", epoch: 0 },
    ])
  } finally {
    db.close()
  }
  expect(existsSync(lease.path + "-wal")).toBe(false)
})

it("ties a shared guard to the main registry lifetime, including poisoned/reopened connections", () => {
  let fail = true
  const first = track(
    initializeSessionBookkeeping(directory, {
      executeTransaction(db, sql) {
        if (sql === "COMMIT" && fail) {
          fail = false
          throw new Error("injected uncertain commit")
        }
        db.exec(sql)
      },
    }),
  )
  const second = track(initializeSessionBookkeeping(directory))
  expect(() => acquireMaintenanceGuard(directory)).toThrow(BookkeepingGuardBusyError)
  expect(() => withBookkeepingWrite(directory, {}, () => true)).toThrow("outcome unknown")
  expect(() => acquireMaintenanceGuard(directory)).toThrow(BookkeepingGuardBusyError)
  expect(withBookkeepingWrite(directory, {}, () => 42)).toBe(42)
  first.close()
  expect(() => acquireMaintenanceGuard(directory)).toThrow(BookkeepingGuardBusyError)
  second.close()
  track(acquireMaintenanceGuard(directory))
})

it("holds exclusive maintenance around the main handle without stealing its caller-owned guard", () => {
  track(initializeSessionBookkeeping(directory)).close()
  const guard = track(acquireMaintenanceGuard(directory))
  const main = track(openForMaintenance(directory, { expectPhase: "READY", guard }))
  expect(() => guard.close()).toThrow("close guarded main handles")
  expect(() => guard.toShared(() => undefined)).toThrow("close guarded main handles")
  expect(() => initializeSessionBookkeeping(directory)).toThrow("stop all proxies")
  main.close()
  assertGuardLease(guard, directory, "exclusive")
  expect(() => acquireRuntimeGuard(directory)).toThrow(BookkeepingGuardBusyError)
  let rechecked = false
  const shared = guard.toShared(() => {
    rechecked = true
  })
  expect(rechecked).toBe(true)
  expect(shared.mode).toBe("shared")
  track(initializeSessionBookkeeping(directory)).close()
  expect(() => acquireMaintenanceGuard(directory)).toThrow(BookkeepingGuardBusyError)
  shared.close()
  track(acquireMaintenanceGuard(directory))
})

it("rejects a foreign guard and releases a failed initialization lease", () => {
  const fake: GuardLease = { path: "fake", mode: "exclusive", close() {} }
  expect(() => assertGuardLease(fake, directory, "exclusive")).toThrow("foreign")
  writeFileSync(join(directory, "sessions.json"), "{}")
  expect(() => initializeSessionBookkeeping(directory)).toThrow("offline migration")
  track(acquireMaintenanceGuard(directory))
})

it("rechecks backend only under the new shared lease and releases it when that recheck fails", () => {
  const guard = track(acquireMaintenanceGuard(directory))
  expect(() =>
    guard.toShared(() => {
      throw new Error("backend is exporting")
    }),
  ).toThrow("exporting")
  expect(() => assertGuardLease(guard, directory, "shared")).toThrow("closed")
  track(acquireMaintenanceGuard(directory))
})

it("fails closed on zero-byte, wrong-format and WAL guard databases", () => {
  const path = join(directory, MAINTENANCE_GUARD_FILENAME)
  writeFileSync(path, "")
  expect(() => acquireRuntimeGuard(directory)).toThrow()
  rmSync(path)
  const guard = track(acquireRuntimeGuard(directory))
  guard.close()
  const db = new Database(path)
  db.pragma("user_version=2")
  db.close()
  expect(() => acquireRuntimeGuard(directory)).toThrow("format/version")
  const wal = new Database(path)
  wal.pragma("user_version=1")
  wal.pragma("journal_mode=WAL")
  wal.close()
  expect(() => acquireRuntimeGuard(directory)).toThrow("never WAL")
})

it("cleans a dead guard bootstrap candidate, without silently changing directory permissions", async () => {
  expect((await buildNodeFixture("bookkeeping-guard.ts", "guard.mjs", directory)).success).toBe(true)
  const orphan = spawnSync("node", [join(directory, "guard.mjs"), directory, "orphan"])
  expect(orphan.status).toBe(0)
  track(acquireRuntimeGuard(directory)).close()
  expect(readdirSync(directory).some((name) => name.includes(".tmp-"))).toBe(false)
  chmodSync(directory, 0o755)
  expect(() => acquireRuntimeGuard(directory)).toThrow("already be private")
  chmodSync(directory, 0o700)
})

it("closing one of two same-process guard leases does not drop the survivor's physical lock", async () => {
  expect((await buildNodeFixture("bookkeeping-guard.ts", "guard.mjs", directory)).success).toBe(true)
  const first = track(acquireRuntimeGuard(directory))
  const second = track(acquireRuntimeGuard(directory))
  const probe = () => spawnSync("node", [join(directory, "guard.mjs"), directory, "probe-maintenance"], {
    encoding: "utf8", timeout: 4000,
  })
  expect(probe().status).toBe(73)
  first.close()
  expect(probe().status).toBe(73)
  second.close()
  expect(probe().status).toBe(0)
})

it("detects a second process winning the exclusive-to-shared gap", async () => {
  expect((await buildNodeFixture("bookkeeping-guard.ts", "guard.mjs", directory)).success).toBe(true)
  const guard = track(acquireMaintenanceGuard(directory))
  let verified = false
  expect(() =>
    guard.toShared(
      () => {
        verified = true
      },
      () => {
        const child = spawnSync("node", [join(directory, "guard.mjs"), directory, "commit-maintenance"], {
          encoding: "utf8",
          timeout: 4000,
        })
        expect({ exit: child.status, stderr: unexpectedNodeSqliteStderr(child.stderr) }).toEqual({ exit: 0, stderr: "" })
      },
    ),
  ).toThrow(BookkeepingGuardBusyError)
  expect(verified).toBe(false)
  track(acquireRuntimeGuard(directory))
})

it("retries inspection when another bootstrap removes a listed retirement intent", () => {
  const guard = join(directory, MAINTENANCE_GUARD_FILENAME)
  const temporary = `${guard}.tmp-${process.pid}-${randomUUID()}`
  const releasing = `${temporary}.deletion-intent.releasing-${randomUUID()}-${randomUUID()}`
  writeFileSync(releasing, "{}", { mode: 0o600 })
  expect(() => bootstrapResidues(guard)).toThrow("invalid retirement intent")

  const readDirectory = fs.readdirSync
  let removedAfterEnumeration = false
  const readdir = spyOn(fs, "readdirSync").mockImplementation((...args) => {
    const entries = Reflect.apply(readDirectory, fs, args)
    if (args[0] === directory && !removedAfterEnumeration) {
      unlinkSync(releasing)
      removedAfterEnumeration = true
    }
    return entries
  })
  try {
    expect(() => bootstrapResidues(guard)).toThrow(BookkeepingBusyError)
    expect(removedAfterEnumeration).toBe(true)
    expect(bootstrapResidues(guard)).toEqual([])
  } finally {
    readdir.mockRestore()
  }
})

it("retries inspection when a bootstrap hardlink appears after directory enumeration", () => {
  const guard = join(directory, MAINTENANCE_GUARD_FILENAME)
  const temporary = `${guard}.tmp-${process.pid}-${randomUUID()}`
  const owner = captureProcessIncarnation()
  expect(owner).toBeDefined()

  const readDirectory = fs.readdirSync
  let publishedAfterEnumeration = false
  const readdir = spyOn(fs, "readdirSync").mockImplementation((...args) => {
    const entries = Reflect.apply(readDirectory, fs, args)
    if (args[0] === directory && !publishedAfterEnumeration) {
      writeFileSync(temporary + ".owner.json", JSON.stringify(owner), { mode: 0o600 })
      writeFileSync(temporary, "fixture", { mode: 0o600 })
      fs.linkSync(temporary, guard)
      publishedAfterEnumeration = true
    }
    return entries
  })
  try {
    expect(() => bootstrapResidues(guard)).toThrow(BookkeepingBusyError)
    expect(publishedAfterEnumeration).toBe(true)
    expect(statSync(guard).nlink).toBe(2)
    expect(bootstrapResidues(guard)).toEqual([
      { path: basename(temporary), kind: "bootstrap-alias", verdict: "live" },
    ])
  } finally {
    readdir.mockRestore()
  }
})

it("retries inspection when a listed alias links after the public inode snapshot", () => {
  const guard = join(directory, MAINTENANCE_GUARD_FILENAME)
  const temporary = `${guard}.tmp-${process.pid}-${randomUUID()}`
  const owner = captureProcessIncarnation()
  expect(owner).toBeDefined()
  writeFileSync(temporary + ".owner.json", JSON.stringify(owner), { mode: 0o600 })
  writeFileSync(temporary, "fixture", { mode: 0o600 })

  const statPath = fs.lstatSync
  let publishedAfterSnapshot = false
  const stat = (...args: Parameters<typeof statPath>) => {
    if (args[0] === temporary && !publishedAfterSnapshot) {
      fs.linkSync(temporary, guard)
      publishedAfterSnapshot = true
    }
    return Reflect.apply(statPath, fs, args)
  }
  const lstat = spyOn(fs, "lstatSync").mockImplementation(stat as typeof statPath)
  try {
    expect(() => bootstrapResidues(guard)).toThrow(BookkeepingBusyError)
    expect(publishedAfterSnapshot).toBe(true)
    expect(bootstrapResidues(guard)).toEqual([
      { path: basename(temporary), kind: "bootstrap-alias", verdict: "live" },
    ])
  } finally {
    lstat.mockRestore()
  }
})

it("inspects safely when a bootstrap alias disappears before its stat", () => {
  const guard = join(directory, MAINTENANCE_GUARD_FILENAME)
  const temporary = `${guard}.tmp-${process.pid}-${randomUUID()}`
  writeFileSync(temporary + ".owner.json", JSON.stringify(captureProcessIncarnation()), { mode: 0o600 })
  writeFileSync(temporary, "fixture", { mode: 0o600 })
  const statPath = fs.lstatSync
  let unlinked = false
  const stat = (...args: Parameters<typeof statPath>) => {
    if (args[0] === temporary && !unlinked) {
      unlinkSync(temporary)
      unlinked = true
    }
    return Reflect.apply(statPath, fs, args)
  }
  const lstat = spyOn(fs, "lstatSync").mockImplementation(stat as typeof statPath)
  try {
    expect(() => bootstrapResidues(guard)).not.toThrow()
    expect(unlinked).toBe(true)
    expect(bootstrapResidues(guard)).toEqual([])
  } finally {
    lstat.mockRestore()
  }
})

it("rejects a listed alias hardlinked to an inode other than the public guard", () => {
  const guard = join(directory, MAINTENANCE_GUARD_FILENAME)
  const temporary = `${guard}.tmp-${process.pid}-${randomUUID()}`
  writeFileSync(temporary + ".owner.json", JSON.stringify(captureProcessIncarnation()), { mode: 0o600 })
  writeFileSync(temporary, "fixture", { mode: 0o600 })
  fs.linkSync(temporary, join(directory, "foreign-alias"))
  expect(() => bootstrapResidues(guard)).toThrow("foreign bootstrap hardlink")
})

it("rejects a stable hardlink without a recorded bootstrap owner", () => {
  const guard = join(directory, MAINTENANCE_GUARD_FILENAME)
  const foreign = join(directory, "unrecorded-alias")
  writeFileSync(foreign, "fixture", { mode: 0o600 })
  fs.linkSync(foreign, guard)
  expect(() => bootstrapResidues(guard)).toThrow("bootstrap hardlink has no matching owner provenance")
})

it("two real runtime processes exclude maintenance until the last process releases its lease", async () => {
  expect((await buildNodeFixture("bookkeeping-guard.ts", "guard.mjs", directory)).success).toBe(true)
  const script = join(directory, "guard.mjs")
  const children = [0, 1].map(() =>
    spawn("node", [script, directory, "runtime"], {
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    }),
  )
  const errors = ["", ""]
  children.forEach((child, n) =>
    child.stderr?.on("data", (chunk) => {
      errors[n] += String(chunk)
    }),
  )
  const exits = children.map(
    (child) =>
      new Promise<number | null>((resolve, reject) => {
        child.once("exit", resolve)
        child.once("error", reject)
      }),
  )
  const ready = children.map((child, n) =>
    Promise.race([
      new Promise<void>((resolve) => child.once("message", () => resolve())),
      exits[n]!.then((code) => {
        throw new Error(`runtime ${n} exited early: ${code}: ${errors[n]}`)
      }),
    ]),
  )
  const timer = setTimeout(() => children.forEach((child) => child.kill("SIGTERM")), 10000)
  const probe = () =>
    spawnSync("node", [script, directory, "probe-maintenance"], {
      encoding: "utf8",
      timeout: 4000,
    })
  try {
    await Promise.all(ready)
    expect(probe().status).toBe(73)
    children[0]!.send("close")
    expect(await exits[0]).toBe(0)
    expect(probe().status).toBe(73)
    children[1]!.send("close")
    expect(await exits[1]).toBe(0)
    const last = probe()
    expect({ exit: last.status, stderr: unexpectedNodeSqliteStderr(last.stderr) }).toEqual({ exit: 0, stderr: "" })
    expect(errors.map(unexpectedNodeSqliteStderr)).toEqual(["", ""])
  } finally {
    clearTimeout(timer)
    children.forEach((child) => {
      if (child.exitCode === null) child.kill("SIGTERM")
    })
    await Promise.allSettled(exits)
  }
}, 15000)

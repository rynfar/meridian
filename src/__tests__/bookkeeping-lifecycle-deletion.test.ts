import { bookkeepingBunPreloadArgs, expectRealNodeRuntime } from "./fixtures/bookkeeping-support"
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { sqliteLifecycleBackend } from "../proxy/session/bookkeeping/lifecycleSql"
import * as facade from "../proxy/sessionLifecycle"
import * as incarnations from "../proxy/session/processIncarnation"
import { initializeSessionBookkeeping, withBookkeepingWrite, type BookkeepingHandle }
  from "../proxy/session/bookkeeping/database"
import { BookkeepingTextParameterError, connectionFor } from "../proxy/session/bookkeeping/connection"
import { allocateResource, insertResourceLease, readResource } from "../proxy/session/bookkeeping/resources"
import { canonicalizeLocator, resourceKey } from "../proxy/session/bookkeeping/locator"
import { writeMappingRow } from "../proxy/session/bookkeeping/mappings"
import { claimDeletion, attachDeletionExecutor, finishDeletion, claimDeletionBatch, finishDeletionBatch, runDeletionPhase }
  from "../proxy/session/bookkeeping/lifecycleDeletionSql"
import { sqliteLifecycleLeases, releaseJoinedTranscriptLease } from "../proxy/session/bookkeeping/lifecycleLeasesSql"
import { lifecycleBackendMethods, SessionLifecycleOperationUnavailableError }
  from "../proxy/session/bookkeeping/lifecycleBackend"
import type { TranscriptLocator, TranscriptResourceState } from "../proxy/session/bookkeeping/types"

let directory: string, handle: BookkeepingHandle, options: facade.SessionLifecycleOptions
let onCommit: (() => void) | undefined
beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "lifecycle-deletion-")))
  onCommit = undefined
  handle = initializeSessionBookkeeping(directory, { executeTransaction(db, sql) {
    if (sql === "COMMIT") onCommit?.()
    db.exec(sql)
  } })
  options = { storeDir: directory, now: () => 1000 }
})
afterEach(() => {
  onCommit = undefined
  facade.setSessionLifecycleBackendForTest(null)
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})
function seed(id = "a", state: TranscriptResourceState = "retired", updatedAt = 1): TranscriptLocator {
  return withBookkeepingWrite(directory, {}, (tx) => {
    const row = allocateResource(tx, canonicalizeLocator({ configDir: directory, sessionId: id }),
      { state, createdAt: 1, updatedAt, attempts: 0 })
    return { ...row.locator, lifecycleGeneration: row.generation }
  })
}
const row = (locator: TranscriptLocator) => readResource(handle.reader, resourceKey(locator))!
function pin(locator: TranscriptLocator, generation: string | undefined) {
  withBookkeepingWrite(directory, {}, (tx) => writeMappingRow(tx, locator.sessionId, {
    claudeSessionId: locator.sessionId, createdAt: 1, lastUsedAt: 1, messageCount: 0,
    generationId: "mapping", currentTranscript: canonicalizeLocator({ ...locator, lifecycleGeneration: generation }),
  }))
}
function lease(locator: TranscriptLocator) {
  const owner = incarnations.captureProcessIncarnation()!
  withBookkeepingWrite(directory, {}, (tx) => insertResourceLease(tx, resourceKey(locator),
    { token: "lease", owner, createdAt: 1000 }))
  return { token: "lease", resourceKeys: [resourceKey(locator)] }
}

it("an explicitly empty partial backend still refuses public runGc rather than falling through to JSON", async () => {
  facade.setSessionLifecycleBackendForTest({}, lifecycleBackendMethods)
  await expect(facade.runGc([], options)).rejects.toBeInstanceOf(SessionLifecycleOperationUnavailableError)
})

for (const mode of ["null", "exact", "foreign"] as const) {
  it(`durable ${mode} pin cannot be removed by an empty deletion-phase pins argument`, async () => {
    const locator = seed()
    pin(locator, mode === "null" ? undefined : mode === "exact" ? locator.lifecycleGeneration : "foreign")
    let deletes = 0
    const result = await runDeletionPhase([], { ...options, pinProvider: () => [], deleter: async () => { deletes++ } })
    expect(deletes).toBe(mode === "foreign" ? 1 : 0)
    expect(row(locator).state).toBe(mode === "foreign" ? "deleted" : "retired")
    expect(result).toEqual({ deleted: deletes, notFound: 0, failed: 0, deferred: 0 })
  })
}

it("honors ephemeral wildcard/exact pins and refreshes provider outside the transaction", async () => {
  const locator = seed()
  expect(await claimDeletion([{ ...locator, lifecycleGeneration: undefined }], options)).toBeUndefined()
  expect(await claimDeletion([locator], options)).toBeUndefined()
  expect(await claimDeletion([], { ...options, pinProvider: () => {
    expect(connectionFor(directory).scope).toBeUndefined()
    return [locator]
  } })).toBeUndefined()
  expect((await claimDeletion([{ ...locator, lifecycleGeneration: "foreign" }], options))?.state).toBe("deleting")
})

it("claims oldest eligible row across pages, preserving leases, backoff and non-retired states", async () => {
  const leased = seed("leased", "retired", 0)
  lease(leased)
  const future = seed("future", "retired", 0)
  withBookkeepingWrite(directory, {}, (tx) => tx.run("UPDATE resources SET next_attempt_at=1001 WHERE key=?", resourceKey(future)))
  for (const state of ["prepared", "live", "deleted"] as const) seed(state, state, 0)
  const blocked: TranscriptLocator[] = []
  for (let i = 0; i < 130; i++) blocked.push(seed(`p${i}`, "retired", 1))
  const a = seed("z", "retired", 2), b = seed("y", "retired", 2)
  const expected = [a, b].sort((left, right) => resourceKey(left).localeCompare(resourceKey(right)))
  const first = await claimDeletion(blocked, options)
  expect(first?.key).toBe(resourceKey(expected[0]!))
  expect(first?.deletionToken).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
  expect(first?.deletionOwner?.pid).toBe(process.pid)
  expect(first?.rowVersion).toBe(2)
  expect((await claimDeletion(blocked, options))?.key).toBe(resourceKey(expected[1]!))
  expect(await claimDeletion(blocked, options)).toBeUndefined()
  expect(row(leased).state).toBe("retired")
  expect(row(future).state).toBe("retired")
})

it("captures owner outside scope; missing incarnation cannot mutate a row", async () => {
  const locator = seed()
  const original = incarnations.captureProcessIncarnation
  const capture = spyOn(incarnations, "captureProcessIncarnation").mockImplementation(() => {
    expect(connectionFor(directory).scope).toBeUndefined()
    return undefined
  })
  try { await expect(claimDeletion([], options)).rejects.toThrow("cannot capture") }
  finally { capture.mockRestore() }
  expect(row(locator).state).toBe("retired")
  expect(original()).toBeDefined()
})

it("rechecks durable pins inside claim after outside observations have completed", async () => {
  const locator = seed()
  const original = incarnations.captureProcessIncarnation
  const capture = spyOn(incarnations, "captureProcessIncarnation").mockImplementation(() => {
    pin(locator, undefined)
    return original()
  })
  try { expect(await claimDeletion([], options)).toBeUndefined() }
  finally { capture.mockRestore() }
  expect(row(locator).state).toBe("retired")
})

it("defaults to the JSON retry base and cap; invalid finish options roll back the claim unchanged", async () => {
  const locator = seed()
  const candidate = (await claimDeletion([], options))!
  await expect(finishDeletion(candidate.key, candidate.deletionToken!, new Error("error"),
    { ...options, retryBaseMs: 0 })).rejects.toThrow("retryBaseMs")
  expect(row(locator)).toEqual(candidate)
  await finishDeletion(candidate.key, candidate.deletionToken!, new Error("error"), options)
  expect(row(locator).nextAttemptAt).toBe(6000)
  withBookkeepingWrite(directory, {}, (tx) => tx.run("UPDATE resources SET attempts=50,next_attempt_at=0 WHERE key=?", candidate.key))
  const retry = (await claimDeletion([], options))!
  await finishDeletion(retry.key, retry.deletionToken!, "error", options)
  expect(row(locator).nextAttemptAt).toBe(3_601_000)
})

it("phase rejects invalid budgets before claims and invalid scalars without side effects", async () => {
  const locator = seed()
  await expect(runDeletionPhase([], { ...options, maxDeletesPerRun: 0 })).rejects.toThrow("maxDeletesPerRun")
  await expect(runDeletionPhase([], { ...options, runTimeoutMs: 0 })).rejects.toThrow("runTimeoutMs")
  await expect(claimDeletion([], { ...options, now: () => NaN })).rejects.toThrow("finite")
  expect(row(locator).state).toBe("retired")
})

it("claim and finish counters roll back with COMMIT failure; no callback replay", async () => {
  const locator = seed()
  const before = row(locator)
  const counts = handle.reader.all("SELECT * FROM bookkeeping_counts ORDER BY kind")
  onCommit = () => { throw Object.assign(new Error("busy commit"), { code: "SQLITE_BUSY" }) }
  await expect(claimDeletion([], options)).rejects.toThrow("COMMIT busy")
  onCommit = undefined
  expect(row(locator)).toEqual(before)
  expect(handle.reader.all("SELECT * FROM bookkeeping_counts ORDER BY kind")).toEqual(counts)
  const claimed = (await claimDeletion([], options))!
  onCommit = () => { throw Object.assign(new Error("busy commit"), { code: "SQLITE_BUSY" }) }
  await expect(finishDeletion(claimed.key, claimed.deletionToken!, undefined, options)).rejects.toThrow("COMMIT busy")
  onCommit = undefined
  expect(row(locator)).toEqual(claimed)
})

it("attach and finish reject stale token/missing state and only resolve after commit", async () => {
  const locator = seed(), owner = incarnations.captureProcessIncarnation()!
  const candidate = (await claimDeletion([], options))!
  let gateOpened = false
  await expect(attachDeletionExecutor(candidate.key, "wrong", owner, owner.pid, options)
    .then(() => { gateOpened = true })).rejects.toThrow("handshake")
  expect(gateOpened).toBe(false)
  await expect(finishDeletion(candidate.key, "wrong", undefined, options)).rejects.toThrow("was lost")
  expect(row(locator)).toEqual(candidate)
  let committed = false
  onCommit = () => { expect(gateOpened).toBe(false); committed = true }
  await attachDeletionExecutor(candidate.key, candidate.deletionToken!, owner, owner.pid, options)
  expect(committed).toBe(true)
  gateOpened = true
  onCommit = undefined
  expect(row(locator).deletionExecutor).toEqual(owner)
  expect(row(locator).deletionProcessGroupId).toBe(owner.pid)
  await finishDeletion(candidate.key, candidate.deletionToken!, undefined, options)
  expect(row(locator).state).toBe("deleted")
  expect(row(locator).deletionToken).toBeUndefined()
  expect(row(locator).deletionOwner).toBeUndefined()
  expect(row(locator).deletionExecutor).toBeUndefined()
  await expect(attachDeletionExecutor(candidate.key, candidate.deletionToken!, owner, owner.pid, options)).rejects.toThrow("handshake")
  await expect(finishDeletion("missing", "x", undefined, options)).rejects.toThrow("was lost")
  expect(handle.reader.get("SELECT value FROM bookkeeping_counts WHERE kind='resources:deleted'")?.value).toBe(1)
  expect(handle.reader.get("SELECT value FROM bookkeeping_counts WHERE kind='resources:deleting'")?.value).toBe(0)
})

it("failure increments attempts, clips error and applies exponential capped backoff with inclusive due time", async () => {
  const locator = seed()
  let time = 1000
  const opts = { ...options, now: () => time, retryBaseMs: 10, retryMaxMs: 15 }
  for (let attempt = 1; attempt <= 3; attempt++) {
    const candidate = (await claimDeletion([], opts))!
    await finishDeletion(candidate.key, candidate.deletionToken!, new Error("x".repeat(1200)), opts)
    expect(row(locator).attempts).toBe(attempt)
    expect(row(locator).lastError).toHaveLength(1000)
    expect(row(locator).nextAttemptAt).toBe(time + (attempt === 1 ? 10 : 15))
    expect(await claimDeletion([], opts)).toBeUndefined()
    time = row(locator).nextAttemptAt!
  }
  const candidate = (await claimDeletion([], opts))!
  await finishDeletion(candidate.key, candidate.deletionToken!, undefined, opts)
  expect(row(locator).attempts).toBe(3)
  expect(row(locator).lastError).toBeUndefined()
  expect(row(locator).nextAttemptAt).toBeUndefined()
})

it("prunes tombstones by descending timestamp and ascending key tie-break in the finish transaction", async () => {
  const old = seed("old", "deleted", 10), a = seed("a", "deleted", 1000), b = seed("b")
  const candidate = (await claimDeletion([], options))!
  await finishDeletion(candidate.key, candidate.deletionToken!, undefined, { ...options, maxTombstones: 1 })
  expect(readResource(handle.reader, resourceKey(old))).toBeUndefined()
  const winner = [resourceKey(a), resourceKey(b)].sort()[0]
  expect(handle.reader.all("SELECT key FROM resources WHERE state='deleted'")).toEqual([{ key: winner! }])
  expect(handle.reader.get("SELECT value FROM bookkeeping_counts WHERE kind='resources:deleted'")?.value).toBe(1)
})

it("rejects NUL scalars and recursive observation before mutation", async () => {
  const locator = seed(), owner = incarnations.captureProcessIncarnation()!
  await expect(claimDeletion([{ ...locator, sessionId: "bad\0" }], options)).rejects.toBeInstanceOf(BookkeepingTextParameterError)
  await expect(attachDeletionExecutor("bad\0", "x", owner, owner.pid, options)).rejects.toBeInstanceOf(BookkeepingTextParameterError)
  await expect(finishDeletion("x", "bad\0", undefined, options)).rejects.toBeInstanceOf(BookkeepingTextParameterError)
  let nested: Promise<unknown> | undefined
  withBookkeepingWrite(directory, {}, () => { nested = claimDeletion([], options); void nested.catch(() => undefined) })
  await expect(nested!).rejects.toBeInstanceOf(facade.SessionLifecycleReentrancyError)
  expect(row(locator).state).toBe("retired")
})

it("phase runs physical work outside scope and enforces maxDeletesPerRun", async () => {
  seed("a"); seed("b")
  const result = await runDeletionPhase([], { ...options, maxDeletesPerRun: 1, deleter: async (locator) => {
    expect(connectionFor(directory).scope).toBeUndefined()
    expect(row(locator).state).toBe("deleting")
    await Promise.resolve()
    expect(connectionFor(directory).scope).toBeUndefined()
  } })
  expect(result).toEqual({ deleted: 1, notFound: 0, failed: 0, deferred: 1 })
  expect(existsSync(join(directory, "session-gc.json"))).toBe(false)
})

it("phase distinguishes session-specific absence from a generic ENOENT/failure", async () => {
  seed("absent"); seed("failed")
  const result = await runDeletionPhase([], { ...options, deleter: async (locator) => {
    throw new Error(locator.sessionId === "absent" ? "Session absent not found" : "ENOENT SDK module not found")
  } })
  expect(result).toEqual({ deleted: 0, notFound: 1, failed: 1, deferred: 1 })
})

it("hung custom deleter retains its fence and counts the one deferred resource once", async () => {
  const locator = seed()
  let calls = 0
  let settle: (() => void) | undefined
  const keepAlive = setInterval(() => undefined, 100)
  try {
    const result = await runDeletionPhase([], { ...options, deletionTimeoutMs: 15, deleter: () => {
      calls++
      return new Promise<void>((resolve) => { settle = resolve })
    } })
    expect(result).toEqual({ deleted: 0, notFound: 0, failed: 0, deferred: 1 })
    const fenced = row(locator)
    settle!()
    expect(await runDeletionPhase([], { ...options, deleter: async () => { calls++ } }))
      .toEqual({ deleted: 0, notFound: 0, failed: 0, deferred: 1 })
    expect(calls).toBe(1)
    expect(row(locator)).toEqual(fenced)
  } finally { settle?.(); clearInterval(keepAlive) }
})

it("run deadline stops the next claim, not an already started deletion's full timeout", async () => {
  seed("a"); seed("b")
  const result = await runDeletionPhase([], { ...options, runTimeoutMs: 20, deletionTimeoutMs: 500,
    deleter: async () => { await new Promise((resolve) => setTimeout(resolve, 40)) } })
  expect(result).toEqual({ deleted: 1, notFound: 0, failed: 0, deferred: 1 })
})

it("an opened, hung real Node deletion executor stays fenced across GC and reconcile until exact finish", async () => {
  facade.setSessionLifecycleBackendForTest(sqliteLifecycleBackend)
  const locator = seed(), marker = join(directory, "hung-deletion-marker.json")
  const claim = (await claimDeletion([], options))!
  const child = spawn(facade.getSessionGcNodeExecutable(), ["-e", `
    const fs = require('node:fs');
    process.stdin.once('data', () => {
      fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify({pid: process.pid, node: process.versions.node, bun: process.versions.bun ?? null}));
      process.stdout.write('deletion-entered');
      setInterval(() => {}, 1000);
    });
  `], { detached: true, stdio: ["pipe", "pipe", "pipe"] })
  const exited = once(child, "exit")
  const entered = once(child.stdout!, "data")
  let joined = false
  try {
    let executor: ReturnType<typeof incarnations.captureProcessIncarnation>
    for (let attempt = 0; attempt < 100 && !executor; attempt++) {
      executor = incarnations.captureProcessIncarnation(child.pid!)
      if (!executor) await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(executor).toBeDefined()
    expect(existsSync(marker)).toBe(false)
    await attachDeletionExecutor(claim.key, claim.deletionToken!, executor!, child.pid!, options)
    child.stdin!.write("open gate")
    const timeout = setTimeout(() => child.kill("SIGKILL"), 5000)
    try {
      await Promise.race([entered, exited.then(() => { throw new Error("executor exited before gate entry") })])
    } finally { clearTimeout(timeout) }
    const gateMarker = JSON.parse(readFileSync(marker, "utf8")) as { pid: number | undefined; node: string; bun: string | null }
    expect(gateMarker).toEqual({ pid: child.pid, node: expect.any(String), bun: null })
    expectRealNodeRuntime(gateMarker)
    const fenced = row(locator)
    expect(fenced.state).toBe("deleting")
    expect(fenced.deletionToken).toBe(claim.deletionToken)
    let deletions = 0
    for (let pass = 0; pass < 2; pass++) {
      expect(await facade.runGc([], { ...options, deleter: async () => { deletions++ } }))
        .toEqual({ deleted: 0, notFound: 0, failed: 0, deferred: 1 })
      expect((await facade.reconcile([], options)).deletingRecovered).toBe(0)
      expect(row(locator)).toEqual(fenced)
      expect(await claimDeletion([], options)).toBeUndefined()
    }
    expect(deletions).toBe(0)
    await expect(finishDeletion(claim.key, "foreign-token", undefined, options)).rejects.toThrow("was lost")
    expect(row(locator)).toEqual(fenced)
    // Join only during cleanup; none of the sweeps above observed child completion.
    child.kill("SIGKILL"); await exited; joined = true
    await finishDeletion(claim.key, claim.deletionToken!, undefined, options)
    expect(row(locator).state).toBe("deleted")
  } finally {
    if (!joined) { child.kill("SIGKILL"); await exited }
  }
}, 10_000)

it("retries deferred lease release before claim instead of leaving a retired row fenced", async () => {
  const locator = seed(), active = lease(locator)
  // Aborted async admission produces the same retryable lifecycle lock error as overload.
  const abort = new AbortController(); abort.abort(new facade.SessionLifecycleLockError("admission unavailable"))
  await releaseJoinedTranscriptLease(active, { ...options, admissionSignal: abort.signal })
  expect(handle.reader.all("SELECT token FROM resource_leases")).toHaveLength(1)
  expect(await runDeletionPhase([], { ...options, deleter: async () => undefined }))
    .toEqual({ deleted: 1, notFound: 0, failed: 0, deferred: 0 })
  expect(handle.reader.all("SELECT token FROM resource_leases")).toHaveLength(0)
  expect(Object.keys(sqliteLifecycleLeases)).not.toContain("runGc")
})

it("SIGKILL of the real deletion parent after the SDK gate opens never releases its unjoined executor fence", async () => {
  facade.setSessionLifecycleBackendForTest(sqliteLifecycleBackend)
  const locator = seed(), marker = join(directory, "orphan-marker.json"), sdk = join(directory, "orphan-sdk.mjs")
  writeFileSync(sdk, `import { writeFileSync } from 'node:fs';
    export async function deleteSession(id) {
      writeFileSync(${JSON.stringify(marker)}, JSON.stringify({id,pid:process.pid,node:process.versions.node,bun:process.versions.bun??null}));
      setInterval(() => {}, 1000); await new Promise(() => {});
    }`)
  const moduleUrl = (name: string) => pathToFileURL(join(import.meta.dir, "../proxy/session/bookkeeping", name)).href
  const parent = Bun.spawn([process.execPath, ...bookkeepingBunPreloadArgs(), "--eval", `
    import { initializeSessionBookkeeping } from ${JSON.stringify(moduleUrl("database.ts"))};
    import { sqliteLifecycleBackend } from ${JSON.stringify(moduleUrl("lifecycleSql.ts"))};
    const handle = initializeSessionBookkeeping(${JSON.stringify(directory)});
    await sqliteLifecycleBackend.runGc([], {
      storeDir: ${JSON.stringify(directory)}, now: () => 1000,
      deletionTimeoutMs: 60000, sdkModuleUrl: ${JSON.stringify(pathToFileURL(sdk).href)}
    });
    handle.close();
  `], { stdout: "ignore", stderr: "pipe" })
  let executor: ReturnType<typeof incarnations.captureProcessIncarnation>
  try {
    for (let attempt = 0; attempt < 500 && !existsSync(marker); attempt++) await Bun.sleep(10)
    expect(existsSync(marker)).toBe(true)
    const entered = JSON.parse(readFileSync(marker, "utf8")) as { id: string; pid: number; node: string; bun: string | null }
    expect(entered.id).toBe(locator.sessionId); expectRealNodeRuntime(entered)
    const fenced = row(locator)
    executor = fenced.deletionExecutor
    expect(executor?.pid).toBe(entered.pid)
    expect(fenced.deletionOwner?.pid).toBe(parent.pid)
    expect(existsSync(join(directory, "deletion-gates", `${fenced.deletionToken}.go`))).toBe(true)
    parent.kill("SIGKILL"); await parent.exited
    expect(incarnations.processIncarnationIsDead(fenced.deletionOwner!)).toBe(true)
    expect(incarnations.processIncarnationIsDead(executor!)).toBe(false)
    let calls = 0
    for (let pass = 0; pass < 2; pass++) {
      expect(await facade.runGc([], { ...options, deleter: async () => { calls++ } }))
        .toEqual({ deleted: 0, notFound: 0, failed: 0, deferred: 1 })
      expect((await facade.reconcile([], options)).deletingRecovered).toBe(0)
      expect(row(locator)).toEqual(fenced)
      expect(await claimDeletion([], options)).toBeUndefined()
    }
    expect(calls).toBe(0)
    process.kill(executor!.pid, "SIGKILL")
    for (let attempt = 0; attempt < 500 && !incarnations.processIncarnationIsDead(executor!); attempt++) await Bun.sleep(10)
    expect(incarnations.processIncarnationIsDead(executor!)).toBe(true)
    await finishDeletion(fenced.key, fenced.deletionToken!, undefined, options)
    expect(row(locator).state).toBe("deleted")
  } finally {
    parent.kill("SIGKILL"); await parent.exited
    executor ??= row(locator).deletionExecutor
    if (executor && !incarnations.processIncarnationIsDead(executor)) process.kill(executor.pid, "SIGKILL")
  }
}, 15_000)

it("real Node child enters marker SDK only after executor attachment commits; capture has no SQL scope", async () => {
  const locator = seed(), marker = join(directory, "marker.json"), sdk = join(directory, "marker-sdk.mjs")
  writeFileSync(sdk, `import { writeFileSync } from 'node:fs';
    export async function deleteSession(id) { writeFileSync(${JSON.stringify(marker)}, JSON.stringify({id,pid:process.pid,node:process.versions.node,bun:process.versions.bun??null})); }`)
  const original = incarnations.captureProcessIncarnation
  const capture = spyOn(incarnations, "captureProcessIncarnation").mockImplementation((pid) => {
    expect(connectionFor(directory).scope).toBeUndefined()
    return original(pid)
  })
  let observedAttachmentCommit = false
  onCommit = () => {
    // The raw connection observes the pending update; the gate must not exist until COMMIT returns.
    const connection = connectionFor(directory)
    const pending = connection.db!.prepare("SELECT deletion_token,deletion_executor_json FROM resources WHERE key=?").get(resourceKey(locator)) as
      { deletion_token: string | null; deletion_executor_json: string | null }
    if (pending.deletion_executor_json !== null) {
      observedAttachmentCommit = true
      expect(existsSync(join(directory, "deletion-gates", `${pending.deletion_token}.go`))).toBe(false)
      expect(existsSync(marker)).toBe(false)
    }
  }
  try {
    expect(await runDeletionPhase([], { ...options, sdkModuleUrl: pathToFileURL(sdk).href, deletionTimeoutMs: 2000 }))
      .toEqual({ deleted: 1, notFound: 0, failed: 0, deferred: 0 })
  } finally { capture.mockRestore(); onCommit = undefined }
  expect(observedAttachmentCommit).toBe(true)
  const value = JSON.parse(readFileSync(marker, "utf8")) as { id: string; pid: number; node: string; bun: string | null }
  expect(value.id).toBe("a"); expect(value.pid).not.toBe(process.pid); expectRealNodeRuntime(value)
})

it("failed attachment COMMIT never opens real child gate or runs marker SDK", async () => {
  const locator = seed(), marker = join(directory, "marker"), sdk = join(directory, "marker-sdk.mjs")
  writeFileSync(sdk, `import { writeFileSync } from 'node:fs'; export async function deleteSession() { writeFileSync(${JSON.stringify(marker)}, 'bad'); }`)
  let refused = false
  onCommit = () => {
    const pending = connectionFor(directory).db!.prepare("SELECT deletion_executor_json FROM resources WHERE key=?").get(resourceKey(locator)) as
      { deletion_executor_json: string | null }
    if (pending.deletion_executor_json !== null && !refused) {
      refused = true
      throw Object.assign(new Error("attachment commit refused"), { code: "SQLITE_BUSY" })
    }
  }
  const result = await runDeletionPhase([], { ...options, sdkModuleUrl: pathToFileURL(sdk).href, deletionTimeoutMs: 1000 })
  expect(refused).toBe(true)
  expect(existsSync(marker)).toBe(false)
  expect(result.failed).toBe(1)
  expect(row(locator).state).toBe("retired")
})

it("real child preserves session-specific not-found and ordinary SDK failure classifications", async () => {
  seed("absent"); seed("error")
  const sdk = join(directory, "errors-sdk.mjs")
  writeFileSync(sdk, `export async function deleteSession(id) {
    throw new Error(id === 'absent' ? 'Session absent not found' : 'SDK module not found');
  }`)
  expect(await runDeletionPhase([], { ...options, sdkModuleUrl: pathToFileURL(sdk).href, deletionTimeoutMs: 2000 }))
    .toEqual({ deleted: 0, notFound: 1, failed: 1, deferred: 1 })
})

it("batched real child deletes same-configDir rows in one process and isolates distinct configDirs", async () => {
  const dirA = realpathSync(mkdtempSync(join(tmpdir(), "gc-batch-a-")))
  const dirB = realpathSync(mkdtempSync(join(tmpdir(), "gc-batch-b-")))
  const logFile = join(directory, "batch-log.ndjson")
  const sdk = join(directory, "batch-sdk.mjs")
  writeFileSync(sdk, `import { appendFileSync } from 'node:fs';
    export async function deleteSession(id) {
      appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ id, pid: process.pid, configDir: process.env.CLAUDE_CONFIG_DIR }) + '\\n');
      if (id === 'a-absent') throw new Error('Session a-absent not found');
      if (id === 'a-fail') throw new Error('transient disk error');
    }`)
  try {
    withBookkeepingWrite(directory, {}, (tx) => {
      for (const id of ["a-1", "a-2", "a-absent", "a-fail", "a-3", "a-4"]) {
        allocateResource(tx, canonicalizeLocator({ configDir: dirA, sessionId: id }),
          { state: "retired", createdAt: 1, updatedAt: 1, attempts: 0 })
      }
      for (const id of ["b-1", "b-2"]) {
        allocateResource(tx, canonicalizeLocator({ configDir: dirB, sessionId: id }),
          { state: "retired", createdAt: 1, updatedAt: 2, attempts: 0 })
      }
    })
    const res = await runDeletionPhase([], {
      ...options,
      sdkModuleUrl: pathToFileURL(sdk).href,
      deletionTimeoutMs: 5000,
      deletionBatchSize: 8,
    })
    expect(res).toEqual({ deleted: 6, notFound: 1, failed: 1, deferred: 1 })
    const entries = readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { id: string; pid: number; configDir: string })
    expect(entries).toHaveLength(8)
    const pidsA = new Set(entries.filter((e) => e.configDir === dirA).map((e) => e.pid))
    const pidsB = new Set(entries.filter((e) => e.configDir === dirB).map((e) => e.pid))
    expect(pidsA.size).toBe(1)
    expect(pidsB.size).toBe(1)
    expect([...pidsA][0]).not.toBe([...pidsB][0])
  } finally {
    rmSync(dirA, { recursive: true, force: true })
    rmSync(dirB, { recursive: true, force: true })
  }
})

it("batched real child counts a joined batch against a mid-run maxRemainingDeletes drop", async () => {
  for (let i = 0; i < 10; i++) seed(`drop-${i}`, "retired", i + 1)
  const sdk = join(directory, "noop-sdk.mjs")
  writeFileSync(sdk, "export async function deleteSession() {}")
  let calls = 0
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 5000,
    maxDeletesPerRun: 10,
    deletionBatchSize: 4,
    maxRemainingDeletes: () => {
      calls++
      return calls === 1 ? 10 : 2
    },
  })
  expect(res).toEqual({ deleted: 4, notFound: 0, failed: 0, deferred: 6 })
})

it("batched real child preserves verdicts after noisy stdout exceeding the diagnostic buffer cap", async () => {
  seed("noisy-a", "retired", 1)
  seed("noisy-b", "retired", 2)
  const sdk = join(directory, "noisy-sdk.mjs")
  writeFileSync(sdk, `export async function deleteSession(id) {
    process.stdout.write("x".repeat(600 * 1024) + "\\n");
    if (id === "noisy-b") throw new Error("Session noisy-b not found");
  }`)
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 5000,
    deletionBatchSize: 8,
  })
  expect(res).toEqual({ deleted: 1, notFound: 1, failed: 0, deferred: 0 })
  expect(existsSync(join(directory, "deletion-gates"))).toBe(true)
  expect(readdirSync(join(directory, "deletion-gates"))).toEqual([])
})

it("claimDeletionBatch skips pinned, leased, and backed-off rows and clamps maxBatch to 32", async () => {
  const leased = seed("leased", "retired", 0)
  lease(leased)
  const future = seed("future", "retired", 0)
  withBookkeepingWrite(directory, {}, (tx) => tx.run("UPDATE resources SET next_attempt_at=1001 WHERE key=?", resourceKey(future)))
  const durablePinned = seed("durable-pin", "retired", 0)
  pin(durablePinned, undefined)
  const ephemeralPinned = seed("ephemeral-pin", "retired", 0)
  for (let i = 0; i < 35; i++) seed(`ok-${i}`, "retired", 1)

  await expect(claimDeletionBatch([], 0, options)).rejects.toThrow("deletionBatchSize")
  const batch = await claimDeletionBatch([ephemeralPinned], 100, options)
  expect(batch).toHaveLength(32)
  expect(batch.every((r) => r.locator.sessionId.startsWith("ok-"))).toBe(true)
  expect(row(leased).state).toBe("retired")
  expect(row(future).state).toBe("retired")
  expect(row(durablePinned).state).toBe("retired")
  expect(row(ephemeralPinned).state).toBe("retired")
})

it("finishDeletionBatch rolls back all settlements atomically if any token is stale", async () => {
  const a = seed("atomic-a", "retired", 1)
  const b = seed("atomic-b", "retired", 2)
  const batch = await claimDeletionBatch([], 8, options)
  expect(batch).toHaveLength(2)
  await expect(finishDeletionBatch([
    { key: batch[0]!.key, token: batch[0]!.deletionToken!, failure: undefined },
    { key: batch[1]!.key, token: "stale-token", failure: undefined },
  ], options)).rejects.toThrow("was lost")
  expect(row(a).state).toBe("deleting")
  expect(row(a).deletionToken).toBe(batch.find((r) => r.key === resourceKey(a))!.deletionToken)
  expect(row(b).state).toBe("deleting")
  expect(row(b).deletionToken).toBe(batch.find((r) => r.key === resourceKey(b))!.deletionToken)
})

it("batched real child passes large projectDir payloads without hitting env size limits", async () => {
  const longBase = join(directory, "p".repeat(120), "q".repeat(120), "r".repeat(120))
  const sdk = join(directory, "long-path-sdk.mjs")
  const logFile = join(directory, "long-path-log.ndjson")
  writeFileSync(sdk, `import { appendFileSync } from 'node:fs';
    export async function deleteSession(id, opts) {
      appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ id, dirLen: opts?.dir?.length ?? 0 }) + '\\n');
    }`)
  withBookkeepingWrite(directory, {}, (tx) => {
    for (let i = 0; i < 32; i++) {
      allocateResource(tx, canonicalizeLocator({ configDir: directory, projectDir: `${longBase}-${i}`, sessionId: `lp-${i}` }),
        { state: "retired", createdAt: 1, updatedAt: i + 1, attempts: 0 })
    }
  })
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 5000,
    maxDeletesPerRun: 32,
    deletionBatchSize: 32,
  })
  expect(res).toEqual({ deleted: 32, notFound: 0, failed: 0, deferred: 0 })
  const entries = readFileSync(logFile, "utf8").trim().split("\n")
  expect(entries).toHaveLength(32)
})

it("batched real child progressively settles emitted verdicts when a later item times out", async () => {
  const first = seed("prog-1", "retired", 1)
  const second = seed("prog-2", "retired", 2)
  const marker = join(directory, "prog-2-started.flag")
  const sdk = join(directory, "progressive-timeout-sdk.mjs")
  writeFileSync(sdk, `import { writeFileSync } from 'node:fs';
    export async function deleteSession(id) {
      if (id === 'prog-2') {
        writeFileSync(${JSON.stringify(marker)}, 'started');
        setInterval(() => {}, 1000);
        await new Promise(() => {});
      }
    }`)
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 400,
    deletionBatchSize: 8,
  })
  expect(existsSync(marker)).toBe(true)
  expect(res).toEqual({ deleted: 1, notFound: 0, failed: 1, deferred: 1 })
  expect(row(first).state).toBe("deleted")
  const retried = row(second)
  expect(retried.state).toBe("retired")
  expect(retried.attempts).toBe(1)
  expect(retried.lastError).toMatch(/timed out/)
  expect(retried.deletionToken).toBeUndefined()
  expect(retried.deletionExecutor).toBeUndefined()
  expect(readdirSync(join(directory, "deletion-gates"))).toEqual([])
}, 15_000)

it("batched real child succeeds when total batch time exceeds 1x per-item timeout", async () => {
  const locators = [1, 2, 3, 4].map((i) => seed(`paced-${i}`, "retired", i))
  const sdk = join(directory, "paced-sdk.mjs")
  writeFileSync(sdk, `import { setTimeout as wait } from 'node:timers/promises';
    export async function deleteSession() {
      await wait(220);
    }`)
  const started = performance.now()
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 500,
    deletionBatchSize: 8,
  })
  const elapsedMs = performance.now() - started
  expect(elapsedMs).toBeGreaterThan(500)
  expect(res).toEqual({ deleted: 4, notFound: 0, failed: 0, deferred: 0 })
  for (const locator of locators) expect(row(locator).state).toBe("deleted")
  expect(readdirSync(join(directory, "deletion-gates"))).toEqual([])
}, 15_000)

it("batched real child uses stdin transport with no extra files in deletion-gates/", async () => {
  seed("stdin-1", "retired", 1)
  seed("stdin-2", "retired", 2)
  const snapshotFile = join(directory, "gate-dir-snapshot.json")
  const gateDir = join(directory, "deletion-gates")
  const sdk = join(directory, "stdin-check-sdk.mjs")
  writeFileSync(sdk, `import { readdirSync, writeFileSync } from 'node:fs';
    export async function deleteSession(id) {
      if (id === 'stdin-1') {
        writeFileSync(${JSON.stringify(snapshotFile)}, JSON.stringify(readdirSync(${JSON.stringify(gateDir)})));
      }
    }`)
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 5000,
    deletionBatchSize: 8,
  })
  expect(res).toEqual({ deleted: 2, notFound: 0, failed: 0, deferred: 0 })
  const duringRun = JSON.parse(readFileSync(snapshotFile, "utf8")) as string[]
  expect(duringRun).toHaveLength(1)
  expect(duringRun[0]).toMatch(/\.go$/)
  expect(readdirSync(gateDir)).toEqual([])
})

it("batched real child decodes split multi-byte UTF-8 verdicts and partial final lines without trailing newline", async () => {
  const utf8Item = seed("utf8-fail", "retired", 1)
  const partialItem = seed("partial-last", "retired", 2)
  const sdk = join(directory, "utf8-partial-sdk.mjs")
  const expectedError = "disk full 🔥 日本語"
  writeFileSync(sdk, `import { setTimeout as wait } from 'node:timers/promises';
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, encoding, cb) => {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      if (text.includes('__MERIDIAN_GC_BATCH_RESULT_')) {
        if (text.includes('utf8-fail')) {
          const buf = Buffer.from(text, 'utf8');
          const prefixSplit = 12;
          const emoji = Buffer.from('🔥', 'utf8');
          const emojiIdx = buf.indexOf(emoji);
          const midEmoji = emojiIdx + 2;
          origWrite(buf.subarray(0, prefixSplit));
          setTimeout(() => {
            origWrite(buf.subarray(prefixSplit, midEmoji));
            setTimeout(() => {
              origWrite(buf.subarray(midEmoji));
            }, 25);
          }, 25);
          if (typeof encoding === 'function') encoding();
          else if (typeof cb === 'function') cb();
          return true;
        }
        if (text.includes('partial-last')) {
          return origWrite(text.replace(/\\n$/, ''), encoding, cb);
        }
      }
      return origWrite(chunk, encoding, cb);
    };
    export async function deleteSession(id) {
      if (id === 'utf8-fail') throw new Error(${JSON.stringify(expectedError)});
      await wait(120);
    }`)
  const res = await runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 5000,
    deletionBatchSize: 8,
  })
  expect(res).toEqual({ deleted: 1, notFound: 0, failed: 1, deferred: 1 })
  expect(row(utf8Item).state).toBe("retired")
  expect(row(utf8Item).lastError).toBe(expectedError)
  expect(row(partialItem).state).toBe("deleted")
  expect(readdirSync(join(directory, "deletion-gates"))).toEqual([])
}, 15_000)

it("batched real child settles completed items and cancels un-verdicted items on admissionSignal abort", async () => {
  const first = seed("abort-1", "retired", 1)
  const second = seed("abort-2", "retired", 2)
  const marker = join(directory, "abort-2-started.flag")
  const sdk = join(directory, "abort-sdk.mjs")
  writeFileSync(sdk, `import { writeFileSync } from 'node:fs';
    export async function deleteSession(id) {
      if (id === 'abort-2') {
        writeFileSync(${JSON.stringify(marker)}, 'started');
        setInterval(() => {}, 1000);
        await new Promise(() => {});
      }
    }`)
  const controller = new AbortController()
  const runPromise = runDeletionPhase([], {
    ...options,
    sdkModuleUrl: pathToFileURL(sdk).href,
    deletionTimeoutMs: 10_000,
    deletionBatchSize: 8,
    admissionSignal: controller.signal,
  })
  try {
    for (let attempt = 0; attempt < 500 && !existsSync(marker); attempt++) await Bun.sleep(10)
    expect(existsSync(marker)).toBe(true)
    // Allow the preceding stdout verdict line for abort-1 to reach the parent pipe before aborting.
    await Bun.sleep(50)
    controller.abort(new Error("caller cancelled batch"))
    const res = await runPromise
    expect(res).toEqual({ deleted: 1, notFound: 0, failed: 1, deferred: 1 })
    expect(row(first).state).toBe("deleted")
    const retried = row(second)
    expect(retried.state).toBe("retired")
    expect(retried.attempts).toBe(1)
    expect(retried.lastError).toContain("caller cancelled batch")
    expect(retried.deletionToken).toBeUndefined()
    expect(retried.deletionExecutor).toBeUndefined()
    expect(readdirSync(join(directory, "deletion-gates"))).toEqual([])
  } finally {
    if (!controller.signal.aborted) controller.abort()
  }
}, 15_000)

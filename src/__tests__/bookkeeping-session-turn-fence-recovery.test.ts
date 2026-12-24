import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { createOwnedCredentialStore } from "./modelsMock"
import {
  assistantMessage,
  blockStop,
  messageDelta,
  messageStart,
  messageStop,
  textBlockStart,
  textDelta,
  withMockSdkSessionId,
} from "./helpers"
import { createPriorityAttestation } from "../../plugin/priority-attestation"
import {
  initializeSessionBookkeeping,
  type BookkeepingHandle,
} from "../proxy/session/bookkeeping/database"
import { initializeProxyBookkeeping } from "../proxy/session/bookkeeping/runtime"
import {
  lookupPriorityRecoveryState,
  readSessionStoreSnapshot,
  setSessionStoreDir,
} from "../proxy/sessionStore"
import { processSessionTurns } from "../proxy/session/turnCoordinator"

const PRIORITY_KEY = Buffer.alloc(32, 0x71)
const PRIORITY_KEY_B64 = PRIORITY_KEY.toString("base64url")

let queries = 0
let capturedOptions: Array<{ resume?: string; sessionId?: string; configDir?: string }> = []
let commitFault: "after" | "before" | undefined
let commitFaultMinMappings = 1
let onSdkStreamStarted: (() => void) | undefined
let holdSdkStream: Promise<void> | undefined
let loggedEvents: Array<{ event: string; fields?: Record<string, unknown> }> = []
let failRollbackAttempts = 0
let failProfileConfigDir: string | undefined

installSdkMock(() => ({
  query: (params: { options?: { sessionId?: string; resume?: string; includePartialMessages?: boolean; env?: Record<string, string> } }) =>
    (async function* () {
      queries++
      const configDir = params.options?.env?.CLAUDE_CONFIG_DIR ?? ""
      capturedOptions.push({ resume: params.options?.resume, sessionId: params.options?.sessionId, configDir })
      if (failProfileConfigDir && configDir.includes(failProfileConfigDir)) {
        throw new Error("API Error: 429 rate limited")
      }
      if (params.options?.includePartialMessages) {
        yield withMockSdkSessionId(messageStart(), params.options)
        onSdkStreamStarted?.()
        onSdkStreamStarted = undefined
        if (holdSdkStream) await holdSdkStream
        holdSdkStream = undefined
        yield withMockSdkSessionId(textBlockStart(0), params.options)
        yield withMockSdkSessionId(textDelta(0, "ok"), params.options)
        yield withMockSdkSessionId(blockStop(0), params.options)
        yield withMockSdkSessionId(messageDelta("end_turn"), params.options)
        yield withMockSdkSessionId(messageStop(), params.options)
      }
      yield withMockSdkSessionId(assistantMessage([{ type: "text", text: "ok" }]), params.options)
    })(),
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "bookkeeping-session-turn-fence-recovery.test.ts")

installLoggerMock(() => ({
  claudeLog: (event: string, fields?: Record<string, unknown>) => {
    loggedEvents.push({ event, fields })
  },
  withClaudeLogContext: (_ctx: unknown, callback: () => unknown) => callback(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const sessionStore = await import("../proxy/sessionStore")
const { resetActiveProfile } = await import("../proxy/profiles")
const { __setFetchOAuthUsageOverride, resetOAuthUsageCache } = await import("../proxy/oauthUsage")
const { rateLimitStore } = await import("../proxy/rateLimitStore")

const SECRET_TOKEN = "sk-ant-oat01-SENSITIVE_SECRET_12345"

function turnLockPath(storeDir: string, sessionId: string): string {
  const hash = createHash("sha256").update(`session:${sessionId}`).digest("hex")
  return join(storeDir, "turn-locks", `${hash}.lock`)
}

function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      if (predicate()) return resolve()
      if (Date.now() - started > timeoutMs) return reject(new Error("Timed out waiting for condition"))
      setTimeout(tick, 10)
    }
    tick()
  })
}

function signedOpenCodeHeaders(sessionId: string, humanMessageId: string, issuedAt: number): Record<string, string> {
  const token = createPriorityAttestation({
    generation: "oc1",
    sessionId,
    agentId: "build",
    humanMessageId,
    issuedAt,
  }, PRIORITY_KEY)
  if (!token) throw new Error("failed to create priority attestation")
  return {
    "content-type": "application/json",
    "x-opencode-session": sessionId,
    "x-opencode-request": humanMessageId,
    "x-opencode-agent-name": "build",
    "x-opencode-agent-mode": "primary",
    "x-meridian-opencode-turn": token,
  }
}

let root: string
let directory: string
let observer: BookkeepingHandle | undefined
let startup: BookkeepingHandle | undefined
let proxy: ReturnType<typeof createProxyServer> | undefined
let rollbackSpy: ReturnType<typeof spyOn> | undefined
let recoverSpy: ReturnType<typeof spyOn> | undefined
let blockAttemptSpy: ReturnType<typeof spyOn> | undefined
let storePrioritySpy: ReturnType<typeof spyOn> | undefined
let plogLines: string[]
let consoleErrorSpy: ReturnType<typeof spyOn> | undefined
let consoleLogSpy: ReturnType<typeof spyOn> | undefined
let storeOverride: ReturnType<typeof spyOn> | undefined
let baseIssuedAt = Math.floor(Date.now() / 1000)

const savedEnv: Record<string, string | undefined> = {}
const envKeys = [
  "MERIDIAN_BOOKKEEPING",
  "MERIDIAN_ROUTING",
  "MERIDIAN_PROFILE_ORDER",
  "MERIDIAN_OPENCODE_ATTESTATION_KEY",
  "MERIDIAN_PRIORITY_FAILBACK",
  "MERIDIAN_PASSTHROUGH",
  "MERIDIAN_SESSION_GC_GRACE_MS",
  "MERIDIAN_NO_UPDATE_CHECK",
  "MERIDIAN_CONFIG_DIR",
  "MERIDIAN_WORKDIR",
  "MERIDIAN_PROFILES_DIR",
  "MERIDIAN_SESSION_TURN_FENCE_RETRY_MS",
  "MERIDIAN_SESSION_TURN_FENCE_RETRY_MAX_MS",
  "MERIDIAN_PROFILES",
]

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "meridian-sqlite-fence-")))
  directory = join(root, "sessions")
  const configDir = join(root, "config")
  const profilesDir = join(root, "profiles")
  const workDir = join(profilesDir, "prof-work")
  const spareDir = join(profilesDir, "prof-spare")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(workDir, { recursive: true })
  mkdirSync(spareDir, { recursive: true })
  const expiresAt = Date.now() + 6 * 3_600_000
  for (const [id, dir] of [["prof-work", workDir], ["prof-spare", spareDir]] as const) {
    writeFileSync(join(dir, ".credentials.json"), JSON.stringify({
      claudeAiOauth: { accessToken: `fake-${id}`, refreshToken: "fake-refresh", expiresAt, subscriptionType: "max" },
    }))
  }
  const tokens = await import("../proxy/tokenRefresh")
  tokens.setCredentialStorePlatformForTests("linux")
  storeOverride = spyOn(tokens, "createPlatformCredentialStore").mockImplementation(options =>
    createOwnedCredentialStore(root, options?.claudeConfigDir ?? workDir))
  baseIssuedAt = Math.floor(Date.now() / 1000)
  for (const key of envKeys) savedEnv[key] = process.env[key]
  Object.assign(process.env, {
    MERIDIAN_BOOKKEEPING: "sqlite",
    MERIDIAN_ROUTING: "active+priority",
    MERIDIAN_PROFILE_ORDER: "prof-work,prof-spare",
    MERIDIAN_OPENCODE_ATTESTATION_KEY: PRIORITY_KEY_B64,
    MERIDIAN_PRIORITY_FAILBACK: "next-user-turn",
    MERIDIAN_PASSTHROUGH: "0",
    MERIDIAN_SESSION_GC_GRACE_MS: "3600000",
    MERIDIAN_NO_UPDATE_CHECK: "1",
    MERIDIAN_CONFIG_DIR: configDir,
    MERIDIAN_WORKDIR: root,
    MERIDIAN_PROFILES_DIR: profilesDir,
    MERIDIAN_SESSION_TURN_FENCE_RETRY_MS: "25",
    MERIDIAN_SESSION_TURN_FENCE_RETRY_MAX_MS: "50",
  })
  delete process.env.MERIDIAN_PROFILES
  resetOAuthUsageCache()
  resetActiveProfile()
  rateLimitStore.clear()
  __setFetchOAuthUsageOverride(async () => null)
  setSessionStoreDir(directory)
  queries = 0
  capturedOptions = []
  commitFault = undefined
  commitFaultMinMappings = 1
  onSdkStreamStarted = undefined
  holdSdkStream = undefined
  loggedEvents = []
  failRollbackAttempts = 0
  failProfileConfigDir = undefined
  plogLines = []
  consoleErrorSpy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    plogLines.push(args.map(String).join(" "))
  })
  consoleLogSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    plogLines.push(args.map(String).join(" "))
  })

  observer = initializeSessionBookkeeping(directory, {
    executeTransaction(db, sql) {
      if (
        sql === "COMMIT"
        && db.inTransaction
        && commitFault
        && Number((db.prepare("SELECT count(*) AS n FROM mappings").get() as { n: number }).n) >= commitFaultMinMappings
      ) {
        const mode = commitFault
        commitFault = undefined
        if (mode === "after") db.exec(sql)
        throw Object.assign(new Error(`injected SQLITE_IOERR ${SECRET_TOKEN}`), { code: "SQLITE_IOERR" })
      }
      db.exec(sql)
    },
  })
  startup = await initializeProxyBookkeeping()
  await clearSessionCache()
  proxy = createProxyServer({
    port: 0,
    host: "127.0.0.1",
    silent: false,
    profiles: [
      { id: "prof-work", claudeConfigDir: workDir },
      { id: "prof-spare", claudeConfigDir: spareDir },
    ],
    defaultProfile: "prof-work",
  })
})

afterEach(async () => {
  rollbackSpy?.mockRestore()
  rollbackSpy = undefined
  recoverSpy?.mockRestore()
  recoverSpy = undefined
  blockAttemptSpy?.mockRestore()
  blockAttemptSpy = undefined
  storePrioritySpy?.mockRestore()
  storePrioritySpy = undefined
  storeOverride?.mockRestore()
  storeOverride = undefined
  consoleErrorSpy?.mockRestore()
  consoleLogSpy?.mockRestore()
  proxy?.beginDrain?.()
  await proxy?.closeBackend?.()
  proxy = undefined
  await clearSessionCache()
  startup?.close()
  startup = undefined
  observer?.close()
  observer = undefined
  setSessionStoreDir(null)
  __setFetchOAuthUsageOverride(null)
  rateLimitStore.clear()
  resetActiveProfile()
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(root, { recursive: true, force: true })
})

describe("SQLite bookkeeping session turn fence recovery (#1589)", () => {
  it("keeps fence held on failed priority rollback until mapping, assignment, rollback protection, and pending attempt are atomically recovered", async () => {
    const sessionId = "sqlite-priority-rollback-1"
    const lockPath = turnLockPath(directory, sessionId)
    const opening = [{ role: "user", content: "hello priority" }]
    const followUp = [...opening, { role: "assistant", content: "ok" }, { role: "user", content: "fail back" }]

    // Turn 1 publishes on prof-work and creates the initial durable route assignment.
    const turn1 = await proxy!.app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: signedOpenCodeHeaders(sessionId, "turn-1", baseIssuedAt - 10),
      body: JSON.stringify({ model: "haiku", stream: false, messages: opening }),
    }))
    expect(turn1.status).toBe(200)
    await turn1.text()
    const initialAssignment = observer!.reader.get("SELECT * FROM priority_assignments")
    expect(initialAssignment?.profile_id).toBe("prof-work")
    const workMappingKey = String(initialAssignment!.mapping_key)
    const workSessionId = String(observer!.reader.get("SELECT claude_session_id FROM mappings WHERE key=?", workMappingKey)?.claude_session_id)

    // Fail prof-work on Turn 2 so priority routes to prof-spare (creating a distinct
    // mapping key AND a priority_rollbacks row protecting workMappingKey).
    failProfileConfigDir = "prof-work"
    const realRollback = sessionStore.rollbackSharedSessionAndPriorityAssignment
    const realRecover = sessionStore.recoverPriorityPublicationRollback
    let sawRollbackFailure = false
    rollbackSpy = spyOn(sessionStore, "rollbackSharedSessionAndPriorityAssignment").mockImplementation((options) => {
      sawRollbackFailure = true
      throw Object.assign(new Error(`rollback IO fault ${SECRET_TOKEN}`), { code: "SQLITE_IOERR" })
    })
    let recoverCalls = 0
    let allowRecover = false
    recoverSpy = spyOn(sessionStore, "recoverPriorityPublicationRollback").mockImplementation((options) => {
      recoverCalls++
      if (!allowRecover || recoverCalls <= 2) {
        failRollbackAttempts++
        return false
      }
      return realRecover(options)
    })

    // Abort Turn 2 deterministically right after atomic priority publication commits
    // so rollback runs with options.priorityPublication.rollback populated.
    const abortController = new AbortController()
    const realStorePriority = sessionStore.storeSharedSessionAndPriorityAssignment
    storePrioritySpy = spyOn(sessionStore, "storeSharedSessionAndPriorityAssignment").mockImplementation((options, beforePublish) => {
      const result = realStorePriority(options, beforePublish)
      if (result) {
        abortController.abort()
      }
      return result
    })
    const turn2 = await proxy!.app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: signedOpenCodeHeaders(sessionId, "turn-2", baseIssuedAt - 5),
      body: JSON.stringify({ model: "haiku", stream: true, messages: followUp }),
      signal: abortController.signal,
    }))
    await turn2.text()
    storePrioritySpy.mockRestore()
    storePrioritySpy = undefined

    if (!sawRollbackFailure) {
      expect(realRollback).toBeDefined()
    }
    expect(sawRollbackFailure).toBe(true)
    await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === "priority_rollback_exception")
    expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("priority_rollback_exception")
    expect(existsSync(lockPath)).toBe(true)

    // Verify controlled diagnostics contain zero secret leakage.
    const allLogs = `${plogLines.join("\n")}\n${JSON.stringify(loggedEvents)}`
    expect(allLogs).not.toContain(SECRET_TOKEN)
    expect(loggedEvents.some(e =>
      e.event === "session.turn_fenced_after_cleanup_failure"
      && e.fields?.cause === "priority_rollback_exception"
      && e.fields?.detail === "Error(SQLITE_IOERR)",
    )).toBe(true)

    // While recover fails, ALL affected records remain un-released and fence stays held.
    await waitFor(() => failRollbackAttempts >= 2)
    expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("priority_rollback_exception")
    expect(observer!.reader.all("SELECT * FROM priority_rollbacks")).toHaveLength(1)
    expect(observer!.reader.get("SELECT profile_id FROM priority_assignments")?.profile_id).toBe("prof-spare")

    // Once recover succeeds, mapping + assignment + rollback marker + pending attempt are all recovered.
    allowRecover = true
    await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
    await waitFor(() => !existsSync(lockPath))
    expect(recoverCalls).toBeGreaterThanOrEqual(3)

    const finalAssignments = observer!.reader.all("SELECT * FROM priority_assignments")
    expect(finalAssignments).toHaveLength(1)
    expect(finalAssignments[0]?.profile_id).toBe("prof-work")
    expect(finalAssignments[0]?.mapping_key).toBe(workMappingKey)
    expect(observer!.reader.all("SELECT * FROM priority_rollbacks")).toHaveLength(0)

    const spareMappings = observer!.reader.all("SELECT key FROM mappings WHERE key<>?", workMappingKey)
    expect(spareMappings).toHaveLength(0)
    expect(observer!.reader.get("SELECT claude_session_id FROM mappings WHERE key=?", workMappingKey)?.claude_session_id).toBe(workSessionId)

    // Pending attempt has no live owner_token left behind (either blocked with null owner_token or absent).
    const attempts = observer!.reader.all("SELECT * FROM priority_attempts")
    for (const attempt of attempts) {
      expect(attempt.owner_token).toBeNull()
      expect(attempt.blocked).toBe(1)
    }

    expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)
  })

  it("recovers uncertain SQLite priority publication (post-COMMIT IOERR): preserves transcript pins while fenced and atomically cleans poisoned mapping, route, rollback marker, and pending attempt", async () => {
    const sessionId = "sqlite-uncertain-priority-1"
    const lockPath = turnLockPath(directory, sessionId)
    const opening = [{ role: "user", content: "hello uncertain priority" }]
    const followUp = [...opening, { role: "assistant", content: "ok" }, { role: "user", content: "switch profile" }]

    // Turn 1 establishes prof-work mapping + route assignment cleanly.
    const turn1 = await proxy!.app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: signedOpenCodeHeaders(sessionId, "u-turn-1", baseIssuedAt - 10),
      body: JSON.stringify({ model: "haiku", stream: false, messages: opening }),
    }))
    expect(turn1.status).toBe(200)
    await turn1.text()
    const initialAssignment = observer!.reader.get("SELECT * FROM priority_assignments")
    const workMappingKey = String(initialAssignment!.mapping_key)
    const routeKey = String(initialAssignment!.route_key)
    const workSdkId = String(observer!.reader.get("SELECT claude_session_id FROM mappings WHERE key=?", workMappingKey)?.claude_session_id)

    // Keep the pending attempt's owner_token alive by blocking external blockPriorityAttempt once
    // so recovery itself must atomically clean up the pending attempt along with the landed commit.
    const realBlock = sessionStore.blockPriorityAttempt
    let blockedOnce = false
    blockAttemptSpy = spyOn(sessionStore, "blockPriorityAttempt").mockImplementation((route, token) => {
      if (!blockedOnce) {
        blockedOnce = true
        return false
      }
      return realBlock(route, token)
    })

    // Turn 2 routes to prof-spare and throws SQLITE_IOERR *after* SQLite actually commits
    // the second mapping (so claimPriorityAttempt's earlier COMMIT succeeds cleanly).
    failProfileConfigDir = "prof-work"
    commitFaultMinMappings = 2
    commitFault = "after"
    const turn2 = await proxy!.app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: signedOpenCodeHeaders(sessionId, "u-turn-2", baseIssuedAt - 5),
      body: JSON.stringify({ model: "haiku", stream: false, messages: followUp }),
    }))
    expect(turn2.status).toBe(503)
    await turn2.text()
    expect(commitFault).toBeUndefined()

    // Immediately after the uncertain COMMIT: fence is held, cross-process lock is held,
    // poisoned mapping landed in SQLite, transcript pins are preserved even across GC sweep.
    expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("publication_commit_uncertain")
    expect(existsSync(lockPath)).toBe(true)
    await proxy!.sweepSessionGc?.()
    expect(observer!.reader.get("SELECT count(*) AS n FROM mappings")?.n).toBe(2)
    expect(observer!.reader.get("SELECT count(*) AS n FROM mapping_pins")?.n).toBe(2)
    const pinnedResourceStates = observer!.reader.all(
      "SELECT r.state FROM resources r JOIN mapping_pins p ON p.resource_key = r.key",
    )
    expect(pinnedResourceStates).toHaveLength(2)
    for (const row of pinnedResourceStates) {
      expect(row.state).toBe("live")
    }

    // Check atomic recovery state helper sees rollback marker and attempt still present before recovery.
    const beforeState = lookupPriorityRecoveryState(routeKey, workMappingKey)
    expect(beforeState.status).toBe("ok")
    if (beforeState.status === "ok" && beforeState.assignment.status !== "error") {
      expect(beforeState.mappingRollbackProtected).toBe(true)
      expect(beforeState.rollbackMarker?.mappingKey).toBe(workMappingKey)
      expect(beforeState.assignment.attempt?.ownerToken).toBeTruthy()
    } else {
      throw new Error("expected ok priority recovery state before recovery")
    }

    // Wait for background recovery to atomically restore prof-work, remove the poisoned spare mapping,
    // clear priority_rollbacks, and block the pending attempt (clearing owner_token).
    await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
    await waitFor(() => !existsSync(lockPath))

    const allLogs = `${plogLines.join("\n")}\n${JSON.stringify(loggedEvents)}`
    expect(allLogs).not.toContain(SECRET_TOKEN)
    expect(loggedEvents.some(e =>
      e.event === "session.turn_fenced_after_cleanup_failure"
      && e.fields?.cause === "publication_commit_uncertain"
      && e.fields?.detail === "publication_commit_uncertain:BookkeepingCommitUncertainError(SQLITE_IOERR)",
    )).toBe(true)

    expect(observer!.reader.get("SELECT count(*) AS n FROM mappings")?.n).toBe(1)
    expect(observer!.reader.get("SELECT claude_session_id FROM mappings WHERE key=?", workMappingKey)?.claude_session_id).toBe(workSdkId)
    expect(observer!.reader.get("SELECT profile_id FROM priority_assignments WHERE route_key=?", routeKey)?.profile_id).toBe("prof-work")
    expect(observer!.reader.all("SELECT * FROM priority_rollbacks")).toHaveLength(0)

    const attempts = observer!.reader.all("SELECT * FROM priority_attempts WHERE route_key=?", routeKey)
    expect(attempts).toHaveLength(1)
    expect(attempts[0]?.owner_token).toBeNull()
    expect(attempts[0]?.blocked).toBe(1)

    // Both the restored source transcript and the formerly uncertain transcript stay live (never deleted by recovery).
    const survivingResources = observer!.reader.all(
      "SELECT state FROM resources WHERE key IN (SELECT resource_key FROM mapping_pins)",
    )
    expect(survivingResources).toHaveLength(1)
    expect(survivingResources[0]?.state).toBe("live")
    expect(observer!.reader.all("SELECT state FROM resources WHERE state='deleted'")).toHaveLength(0)
    expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)
  })

  it("recovers uncertain non-priority SQLite publication (post-COMMIT IOERR): preserves transcript pin while fenced, cleans poisoned mapping, and replays fresh", async () => {
    process.env.MERIDIAN_ROUTING = "manual"
    const sessionId = "sqlite-uncertain-manual-1"
    const lockPath = turnLockPath(directory, sessionId)
    const opening = [{ role: "user", content: "hello uncertain manual" }]

    commitFault = "after"
    const turn1 = await proxy!.app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-opencode-session": sessionId },
      body: JSON.stringify({ model: "haiku", stream: false, messages: opening }),
    }))
    expect(turn1.status).toBe(503)
    await turn1.text()
    expect(commitFault).toBeUndefined()

    expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("publication_commit_uncertain")
    expect(existsSync(lockPath)).toBe(true)
    await proxy!.sweepSessionGc?.()
    expect(Object.keys(readSessionStoreSnapshot())).toHaveLength(1)
    expect(observer!.reader.get("SELECT count(*) AS n FROM mapping_pins")?.n).toBe(1)
    expect(observer!.reader.get("SELECT state FROM resources")?.state).toBe("live")

    await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
    await waitFor(() => !existsSync(lockPath))
    expect(Object.keys(readSessionStoreSnapshot())).toHaveLength(0)
    expect(observer!.reader.get("SELECT state FROM resources")?.state).toBe("live")
    expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)

    const beforeTurn2 = capturedOptions.length
    const turn2 = await proxy!.app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-opencode-session": sessionId },
      body: JSON.stringify({ model: "haiku", stream: false, messages: opening }),
    }))
    expect(turn2.status).toBe(200)
    await turn2.text()
    expect(capturedOptions[beforeTurn2]?.resume).toBeUndefined()
  })
})

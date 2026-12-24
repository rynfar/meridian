import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import {
  assistantMessage,
  blockStop,
  messageDelta,
  messageStart,
  messageStop,
  resolveMockSdkSessionId,
  textBlockStart,
  textDelta,
} from "./helpers"

let queryCalls = 0
let capturedOptions: Array<{ resume?: string; sessionId?: string }> = []
let loggedEvents: Array<{ event: string; fields?: Record<string, unknown> }> = []
let turnStarted: (() => void) | undefined
let releaseTurn: Promise<void> | undefined

installSdkMock(() => ({
  query: (params: { options?: { resume?: string; sessionId?: string } }) => {
    queryCalls++
    capturedOptions.push({ resume: params.options?.resume, sessionId: params.options?.sessionId })
    const sessionId = resolveMockSdkSessionId(params.options, `sdk-fence-${queryCalls}`)
    const onStart = turnStarted
    turnStarted = undefined
    const wait = releaseTurn
    releaseTurn = undefined

    const generator = (async function* () {
      yield { ...messageStart(), session_id: sessionId }
      onStart?.()
      if (wait) await wait
      yield { ...textBlockStart(0), session_id: sessionId }
      yield { ...textDelta(0, "ok"), session_id: sessionId }
      yield { ...blockStop(0), session_id: sessionId }
      yield { ...messageDelta("end_turn"), session_id: sessionId }
      yield { ...messageStop(), session_id: sessionId }
      yield { ...assistantMessage([{ type: "text", text: "ok" }]), session_id: sessionId }
    })()
    return Object.assign(generator, { close: () => {} })
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "proxy-session-turn-fence-recovery.test.ts")

installLoggerMock(() => ({
  claudeLog: (event: string, fields?: Record<string, unknown>) => {
    loggedEvents.push({ event, fields })
  },
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, startProxyServer, clearSessionCache } = await import("../proxy/server")
const sessionStore = await import("../proxy/sessionStore")
const lifecycle = await import("../proxy/sessionLifecycle")
const { SessionLifecycleLockError } = await import("../proxy/session/lifecycleErrors")
const { processSessionTurns } = await import("../proxy/session/turnCoordinator")

function messagesRequest(
  messages: Array<{ role: string; content: string }>,
  sessionId: string,
  stream = true,
): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-opencode-session": sessionId,
    },
    body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: 128, stream, messages }),
  })
}

function responsesRequest(input: string, sessionId: string): Request {
  return new Request("http://localhost/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-codex-turn-metadata": JSON.stringify({ thread_id: sessionId }),
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      stream: false,
      input,
    }),
  })
}

function turnLockPath(storeDir: string, sessionId: string): string {
  const hash = createHash("sha256").update(`session:${sessionId}`).digest("hex")
  return join(storeDir, "turn-locks", `${hash}.lock`)
}

function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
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

const savedEnv = {
  retryMs: process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MS,
  maxRetryMs: process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MAX_MS,
  profiles: process.env.MERIDIAN_PROFILES,
  passthrough: process.env.MERIDIAN_PASSTHROUGH,
}

let tempDir: string
let plogLines: string[]
let consoleErrorSpy: ReturnType<typeof spyOn> | undefined
let consoleLogSpy: ReturnType<typeof spyOn> | undefined
let evictSpy: ReturnType<typeof spyOn> | undefined
let publishSpy: ReturnType<typeof spyOn> | undefined

describe("HTTP session turn fence recovery (#1589)", () => {
  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "meridian-fence-recovery-"))
    sessionStore.setSessionStoreDir(tempDir)
    await clearSessionCache()
    process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MS = "25"
    process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MAX_MS = "50"
    process.env.MERIDIAN_PASSTHROUGH = "0"
    delete process.env.MERIDIAN_PROFILES
    queryCalls = 0
    capturedOptions = []
    loggedEvents = []
    turnStarted = undefined
    releaseTurn = undefined
    plogLines = []
    consoleErrorSpy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      plogLines.push(args.map(String).join(" "))
    })
    consoleLogSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      plogLines.push(args.map(String).join(" "))
    })
  })

  afterEach(async () => {
    evictSpy?.mockRestore()
    evictSpy = undefined
    publishSpy?.mockRestore()
    publishSpy = undefined
    consoleErrorSpy?.mockRestore()
    consoleLogSpy?.mockRestore()
    if (savedEnv.retryMs === undefined) delete process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MS
    else process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MS = savedEnv.retryMs
    if (savedEnv.maxRetryMs === undefined) delete process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MAX_MS
    else process.env.MERIDIAN_SESSION_TURN_FENCE_RETRY_MAX_MS = savedEnv.maxRetryMs
    if (savedEnv.profiles === undefined) delete process.env.MERIDIAN_PROFILES
    else process.env.MERIDIAN_PROFILES = savedEnv.profiles
    if (savedEnv.passthrough === undefined) delete process.env.MERIDIAN_PASSTHROUGH
    else process.env.MERIDIAN_PASSTHROUGH = savedEnv.passthrough
    await clearSessionCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it("logs cause, fails fast with 409 for queued and new waiters across routes, unaffected session works, and recovers cleanly", async () => {
    const proxy = createProxyServer({ silent: false })
    const sessionId = "fence-recover-1"
    const otherSessionId = "fence-other-1"
    const lockPath = turnLockPath(tempDir, sessionId)

    try {
      // Turn 1 succeeds and persists a resumable mapping.
      const turn1 = await proxy.app.fetch(messagesRequest([{ role: "user", content: "hello" }], sessionId, false))
      expect(turn1.status).toBe(200)
      await turn1.text()
      const firstSdkId = capturedOptions[0]?.sessionId
      expect(firstSdkId).toBeTruthy()
      expect(sessionStore.lookupSharedSession(sessionId)?.claudeSessionId).toBe(firstSdkId)

      // Inject 2 eviction failures, then allow the real eviction to succeed.
      const realEvict = sessionStore.evictSharedSession
      let evictAttempts = 0
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation((key, expectedGeneration) => {
        evictAttempts++
        if (evictAttempts <= 2) {
          return Promise.reject(new Error("ENOSPC: simulated disk full during eviction"))
        }
        return realEvict(key, expectedGeneration)
      })

      // Hold Turn 2 mid-stream so a waiter queues behind its turn lease, then
      // fail publication with SessionLifecycleLockError so deferTerminalPublication
      // invokes evictSession while resumedMappingMayBeAdvanced is true.
      publishSpy = spyOn(lifecycle, "publishPinnedTranscript").mockImplementation(async () => {
        throw new SessionLifecycleLockError("simulated lifecycle lock contention")
      })
      let resolveStarted!: () => void
      const started = new Promise<void>(resolve => { resolveStarted = resolve })
      turnStarted = resolveStarted
      let releaseTurn2!: () => void
      releaseTurn = new Promise<void>(resolve => { releaseTurn2 = resolve })

      const turn2Messages = [
        { role: "user", content: "hello" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "follow up" },
      ]
      const turn2Res = await proxy.app.fetch(messagesRequest(turn2Messages, sessionId, true))
      expect(turn2Res.status).toBe(200)
      await started

      // Queue a waiter behind Turn 2 BEFORE Turn 2 fails and retains the fence.
      const queuedWaiterPromise = proxy.app.fetch(messagesRequest(turn2Messages, sessionId, false))
      await new Promise(resolve => setTimeout(resolve, 20))

      // Trigger Turn 2 completion into publication failure and consume stream.
      releaseTurn2()
      await turn2Res.text()
      publishSpy.mockRestore()
      publishSpy = undefined

      // (b) The already-queued waiter must fail fast with 409 (not hang).
      const queuedWaiterRes = await queuedWaiterPromise
      expect(queuedWaiterRes.status).toBe(409)
      expect(queuedWaiterRes.headers.get("retry-after")).toBeTruthy()
      const queuedBody = await queuedWaiterRes.json() as { type: string; error: { type: string; message: string } }
      expect(queuedBody.type).toBe("error")
      expect(queuedBody.error.type).toBe("conflict_error")
      expect(queuedBody.error.message).toContain("fenced pending durable cleanup recovery")

      // (a) Concrete plog diagnostic cause and detail were written (no raw prompts).
      const fenceLogLine = plogLines.find(line =>
        line.includes("retaining session turn fence after mandatory durable cleanup failed"),
      )
      expect(fenceLogLine).toBeDefined()
      expect(fenceLogLine).toContain("cause=evict_session_exception")
      expect(fenceLogLine).toContain("ENOSPC: simulated disk full during eviction")
      expect(fenceLogLine).not.toContain("follow up")
      expect(loggedEvents.some(e =>
        e.event === "session.turn_fenced_after_cleanup_failure"
        && e.fields?.cause === "evict_session_exception",
      )).toBe(true)

      // Cross-process turn lock is still held while fenced.
      expect(existsSync(lockPath)).toBe(true)

      // New request on /v1/messages fails fast with Anthropic 409 envelope.
      const newAnthropicRes = await proxy.app.fetch(messagesRequest(turn2Messages, sessionId, false))
      expect(newAnthropicRes.status).toBe(409)
      const newAnthropicBody = await newAnthropicRes.json() as { type: string; error: { type: string; message: string } }
      expect(newAnthropicBody.type).toBe("error")
      expect(newAnthropicBody.error.type).toBe("conflict_error")

      // New request on /v1/responses fails fast with OpenAI 409 envelope.
      const newOpenAiRes = await proxy.app.fetch(responsesRequest("hello again", sessionId))
      expect(newOpenAiRes.status).toBe(409)
      const newOpenAiBody = await newOpenAiRes.json() as { error: { type: string; message: string; code: null } }
      expect(newOpenAiBody.error.type).toBe("conflict_error")
      expect(newOpenAiBody.error.code).toBeNull()
      expect(newOpenAiBody.error.message).toContain("fenced pending durable cleanup recovery")

      // Unrelated session is completely unaffected.
      const otherRes = await proxy.app.fetch(messagesRequest([{ role: "user", content: "unrelated" }], otherSessionId, false))
      expect(otherRes.status).toBe(200)
      await otherRes.text()

      // (c) Wait for background retry to succeed and release both leases.
      await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
      await waitFor(() => !existsSync(lockPath))
      expect(evictAttempts).toBeGreaterThanOrEqual(3)
      expect(sessionStore.lookupSharedSession(sessionId)).toBeUndefined()
      expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)

      // Next turn succeeds cleanly and replays fresh (does NOT resume stale SDK session).
      const beforeRecoveryCalls = capturedOptions.length
      const turn3Res = await proxy.app.fetch(messagesRequest(turn2Messages, sessionId, false))
      expect(turn3Res.status).toBe(200)
      await turn3Res.text()
      expect(capturedOptions[beforeRecoveryCalls]?.resume).toBeUndefined()
    } finally {
      await proxy.closeBackend?.()
    }
  })

  it("releases safely when evict returns false because the mapping was already superseded", async () => {
    const proxy = createProxyServer({ silent: false })
    const sessionId = "fence-superseded-1"
    const lockPath = turnLockPath(tempDir, sessionId)

    try {
      const turn1 = await proxy.app.fetch(messagesRequest([{ role: "user", content: "hello" }], sessionId, false))
      expect(turn1.status).toBe(200)
      await turn1.text()

      const realEvict = sessionStore.evictSharedSession
      let replaced = false
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation((key, expectedGeneration) => {
        if (!replaced && key === sessionId) {
          replaced = true
          // Simulate a competing writer finishing its replacement before eviction returns false.
          return Promise.resolve(sessionStore.storeSharedSession(
            key,
            "sdk-replacement",
            1,
            "replacement-hash",
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            expectedGeneration,
          )).then(() => false)
        }
        return realEvict(key, expectedGeneration)
      })

      publishSpy = spyOn(lifecycle, "publishPinnedTranscript").mockImplementation(async () => {
        throw new SessionLifecycleLockError("simulated lifecycle lock contention")
      })
      const turn2Res = await proxy.app.fetch(messagesRequest([
        { role: "user", content: "hello" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "follow up" },
      ], sessionId, true))
      expect(turn2Res.status).toBe(200)
      await turn2Res.text()
      publishSpy.mockRestore()
      publishSpy = undefined

      await waitFor(() => plogLines.some(line => line.includes("cause=evict_session_failed")))
      const fenceLine = plogLines.find(line => line.includes("cause=evict_session_failed"))!
      expect(fenceLine).toContain("expected generation mismatch")

      // Retry verifies the mapping is safely superseded and releases the fence.
      await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
      await waitFor(() => !existsSync(lockPath))
      expect(sessionStore.lookupSharedSession(sessionId)?.claudeSessionId).toBe("sdk-replacement")
      expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)
    } finally {
      await proxy.closeBackend?.()
    }
  })

  it("keeps fence held on persistent eviction failure and closes cleanly via ProxyInstance.close()", async () => {
    const instance = await startProxyServer({ port: 0, silent: false })
    const addr = instance.server.address()
    if (!addr || typeof addr === "string") throw new Error("Expected TCP server address")
    const baseUrl = `http://127.0.0.1:${addr.port}`
    const sessionId = "fence-persistent-1"
    const lockPath = turnLockPath(tempDir, sessionId)
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on("unhandledRejection", onUnhandled)
    let releaseLeaseForTestHygiene = false

    try {
      const turn1 = await fetch(`${baseUrl}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-opencode-session": sessionId },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 128,
          stream: false,
          messages: [{ role: "user", content: "hello" }],
        }),
      })
      expect(turn1.status).toBe(200)
      await turn1.text()

      let evictCalls = 0
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation(() => {
        evictCalls++
        // Return false persistently while the mapping stays at expected generation.
        return Promise.resolve(false)
      })

      publishSpy = spyOn(lifecycle, "publishPinnedTranscript").mockImplementation(async () => {
        throw new SessionLifecycleLockError("simulated lifecycle lock contention")
      })
      const turn2 = await fetch(`${baseUrl}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-opencode-session": sessionId },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 128,
          stream: true,
          messages: [
            { role: "user", content: "hello" },
            { role: "assistant", content: "ok" },
            { role: "user", content: "follow up" },
          ],
        }),
      })
      expect(turn2.status).toBe(200)
      await turn2.text()
      publishSpy.mockRestore()
      publishSpy = undefined

      // Let several retry attempts run.
      await waitFor(() => evictCalls >= 3)
      // (d) Fence must remain held and never resume unsafely.
      expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("evict_session_failed")
      expect(existsSync(lockPath)).toBe(true)
      const callsBeforeBlockedReq = queryCalls
      const blockedRes = await fetch(`${baseUrl}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-opencode-session": sessionId },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 128,
          stream: false,
          messages: [{ role: "user", content: "retry while fenced" }],
        }),
      })
      expect(blockedRes.status).toBe(409)
      await blockedRes.text()
      expect(queryCalls).toBe(callsBeforeBlockedReq)

      // (e) Closing the instance stops retries cleanly without unhandled rejections or early release.
      const callsAtClose = evictCalls
      await instance.close()
      await new Promise(resolve => setTimeout(resolve, 120))
      expect(evictCalls).toBe(callsAtClose)
      expect(unhandled).toEqual([])
      expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("evict_session_failed")
      expect(existsSync(lockPath)).toBe(true)
      releaseLeaseForTestHygiene = true
    } finally {
      process.off("unhandledRejection", onUnhandled)
      if (!releaseLeaseForTestHygiene) await instance.close()
    }
  })
})

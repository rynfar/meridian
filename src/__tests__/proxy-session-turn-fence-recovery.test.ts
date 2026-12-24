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
let customQueryHandler: ((params: { options?: { resume?: string; sessionId?: string } }) => AsyncGenerator<unknown> & { close: () => void }) | undefined

installSdkMock(() => ({
  query: (params: { options?: { resume?: string; sessionId?: string } }) => {
    if (customQueryHandler) return customQueryHandler(params)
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

const SECRET_TOKEN = "sk-ant-oat01-SENSITIVE_SECRET_12345"
const SECRET_PROMPT = "secret prompt snippet for negative regression"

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

function chatCompletionsRequest(
  messages: Array<{ role: string; content: string }>,
  sessionId: string,
  stream: boolean,
): Request {
  return new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-opencode-session": sessionId,
    },
    body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: 128, stream, messages }),
  })
}

function responsesRequest(input: string, sessionId: string, stream = false): Request {
  return new Request("http://localhost/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-codex-turn-metadata": JSON.stringify({ thread_id: sessionId }),
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      stream,
      input,
    }),
  })
}

const LOOPBACK = { incoming: { socket: { remoteAddress: "127.0.0.1" } } }

function inflightRequest(): Request {
  return new Request("http://127.0.0.1/inflight", { method: "GET" })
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
    customQueryHandler = undefined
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

  it("logs controlled diagnostics without secrets, rejects queued and new waiters across stream/non-stream routes with 409 and zero leaked inflight slots, and recovers cleanly", async () => {
    const proxy = createProxyServer({ silent: false })
    const sessionId = "fence-recover-1"
    const otherSessionId = "fence-other-1"
    const lockPath = turnLockPath(tempDir, sessionId)

    try {
      const turn1 = await proxy.app.fetch(messagesRequest([{ role: "user", content: "hello" }], sessionId, false))
      expect(turn1.status).toBe(200)
      await turn1.text()
      const firstSdkId = capturedOptions[0]?.sessionId
      expect(firstSdkId).toBeTruthy()
      expect(sessionStore.lookupSharedSession(sessionId)?.claudeSessionId).toBe(firstSdkId)

      const realEvict = sessionStore.evictSharedSession
      let evictAttempts = 0
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation((key, expectedGeneration) => {
        evictAttempts++
        if (evictAttempts <= 4) {
          return Promise.reject(Object.assign(
            new Error(`ENOSPC: ${SECRET_TOKEN} ${SECRET_PROMPT}`),
            { code: "ENOSPC" },
          ))
        }
        return realEvict(key, expectedGeneration)
      })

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

      const queuedWaiterPromise = proxy.app.fetch(messagesRequest(turn2Messages, sessionId, false))
      await new Promise(resolve => setTimeout(resolve, 20))

      releaseTurn2()
      await turn2Res.text()
      publishSpy.mockRestore()
      publishSpy = undefined

      // Queued waiter rejects fast with 409 + Retry-After.
      const queuedWaiterRes = await queuedWaiterPromise
      expect(queuedWaiterRes.status).toBe(409)
      expect(queuedWaiterRes.headers.get("retry-after")).toBeTruthy()
      const queuedText = await queuedWaiterRes.text()
      const queuedBody = JSON.parse(queuedText) as { type: string; error: { type: string; message: string } }
      expect(queuedBody.type).toBe("error")
      expect(queuedBody.error.type).toBe("conflict_error")
      expect(queuedBody.error.message).toContain("fenced pending durable cleanup recovery (evict_session_exception)")
      expect(queuedText).not.toContain(SECRET_TOKEN)
      expect(queuedText).not.toContain(SECRET_PROMPT)

      // Diagnostic logs use controlled tags/codes only; zero secret/prompt leakage.
      const fenceLogLine = plogLines.find(line =>
        line.includes("retaining session turn fence after mandatory durable cleanup failed"),
      )
      expect(fenceLogLine).toBeDefined()
      expect(fenceLogLine).toContain("cause=evict_session_exception")
      expect(fenceLogLine).toContain("detail=Error(ENOSPC)")
      const allLogs = `${plogLines.join("\n")}\n${JSON.stringify(loggedEvents)}`
      expect(allLogs).not.toContain(SECRET_TOKEN)
      expect(allLogs).not.toContain(SECRET_PROMPT)
      expect(allLogs).not.toContain("follow up")
      expect(loggedEvents.some(e =>
        e.event === "session.turn_fenced_after_cleanup_failure"
        && e.fields?.cause === "evict_session_exception"
        && e.fields?.detail === "Error(ENOSPC)",
      )).toBe(true)

      expect(existsSync(lockPath)).toBe(true)

      // HTTP matrix across all three endpoints for both stream: false and stream: true.
      const matrix: Array<{
        label: string
        request: Request
        shape: "anthropic" | "openai"
      }> = [
        { label: "/v1/messages non-stream", request: messagesRequest(turn2Messages, sessionId, false), shape: "anthropic" },
        { label: "/v1/messages stream", request: messagesRequest(turn2Messages, sessionId, true), shape: "anthropic" },
        { label: "/v1/chat/completions non-stream", request: chatCompletionsRequest(turn2Messages, sessionId, false), shape: "anthropic" },
        { label: "/v1/chat/completions stream", request: chatCompletionsRequest(turn2Messages, sessionId, true), shape: "anthropic" },
        { label: "/v1/responses non-stream", request: responsesRequest("hello again", sessionId, false), shape: "openai" },
        { label: "/v1/responses stream", request: responsesRequest("hello again", sessionId, true), shape: "openai" },
      ]

      for (const entry of matrix) {
        const res = await proxy.app.fetch(entry.request)
        expect(res.status, entry.label).toBe(409)
        expect(res.headers.get("retry-after"), entry.label).toBeTruthy()
        const text = await res.text()
        expect(text, entry.label).not.toContain(SECRET_TOKEN)
        expect(text, entry.label).not.toContain(SECRET_PROMPT)
        const parsed = JSON.parse(text) as { type?: string; error: { type: string; message: string; code?: unknown } }
        expect(parsed.error.type, entry.label).toBe("conflict_error")
        expect(parsed.error.message, entry.label).toContain("fenced pending durable cleanup recovery")
        if (entry.shape === "anthropic") {
          expect(parsed.type, entry.label).toBe("error")
        } else {
          expect(parsed.type, entry.label).toBeUndefined()
          expect(parsed.error.code, entry.label).toBeNull()
        }
      }

      // Zero leaked request slots after queued and new waiters were rejected.
      const inflightWhileFenced = await proxy.app.fetch(inflightRequest(), LOOPBACK)
      expect(inflightWhileFenced.status).toBe(200)
      const inflightBodyWhileFenced = await inflightWhileFenced.json() as { total: number }
      expect(inflightBodyWhileFenced.total).toBe(0)

      // Unrelated session is completely unaffected.
      const otherRes = await proxy.app.fetch(messagesRequest([{ role: "user", content: "unrelated" }], otherSessionId, false))
      expect(otherRes.status).toBe(200)
      await otherRes.text()

      // Wait for background retry to succeed and release both leases.
      await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
      await waitFor(() => !existsSync(lockPath))
      expect(evictAttempts).toBeGreaterThanOrEqual(5)
      expect(sessionStore.lookupSharedSession(sessionId)).toBeUndefined()
      expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)

      const inflightAfterRecovery = await proxy.app.fetch(inflightRequest(), LOOPBACK)
      expect(inflightAfterRecovery.status).toBe(200)
      expect(((await inflightAfterRecovery.json()) as { total: number }).total).toBe(0)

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

  it("keeps fence held when generation increments with the SAME claudeSessionId, then evicts at the new generation before releasing", async () => {
    const proxy = createProxyServer({ silent: false })
    const sessionId = "fence-same-sdk-new-gen-1"
    const lockPath = turnLockPath(tempDir, sessionId)

    try {
      const turn1 = await proxy.app.fetch(messagesRequest([{ role: "user", content: "hello" }], sessionId, false))
      expect(turn1.status).toBe(200)
      await turn1.text()
      const initialLookup = sessionStore.lookupSharedSessionResult(sessionId)
      expect(initialLookup.status).toBe("found")
      if (initialLookup.status !== "found" || !initialLookup.generation) throw new Error("expected stored session")
      const poisonedSdkId = initialLookup.session.claudeSessionId
      const oldGeneration = initialLookup.generation

      const realEvict = sessionStore.evictSharedSession
      let bumpedGeneration: string | undefined
      const evictGenerations: Array<string | undefined> = []
      let blockNewGenOnce = true
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation((key, expectedGeneration) => {
        if (key === sessionId) {
          evictGenerations.push(expectedGeneration)
          if (!bumpedGeneration) {
            // Simulate a metadata update (e.g. transcript locator attach) that
            // increments generation while keeping the EXACT same claudeSessionId.
            return Promise.resolve(sessionStore.storeSharedSession(
              key,
              poisonedSdkId,
              initialLookup.session.messageCount,
              initialLookup.session.lineageHash,
              initialLookup.session.messageHashes,
              initialLookup.session.sdkMessageUuids,
              undefined,
              initialLookup.session.messageBlockHashes,
              null,
              null,
              { sessionId: poisonedSdkId, configDir: tempDir },
              undefined,
              oldGeneration,
            )).then((newGen) => {
              if (!newGen) throw new Error("expected metadata generation bump")
              bumpedGeneration = newGen
              return false
            })
          }
          if (expectedGeneration === bumpedGeneration && blockNewGenOnce) {
            blockNewGenOnce = false
            return Promise.resolve(false)
          }
        }
        return realEvict(key, expectedGeneration)
      })

      publishSpy = spyOn(lifecycle, "publishPinnedTranscript").mockImplementation(async () => {
        throw new SessionLifecycleLockError("simulated lifecycle lock contention")
      })
      const turn2Messages = [
        { role: "user", content: "hello" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "follow up" },
      ]
      const turn2Res = await proxy.app.fetch(messagesRequest(turn2Messages, sessionId, true))
      expect(turn2Res.status).toBe(200)
      await turn2Res.text()
      publishSpy.mockRestore()
      publishSpy = undefined

      // Must detect same transcript at changed generation and stay fenced (NOT release early!).
      await waitFor(() => plogLines.some(line => line.includes("detail=same_transcript_generation_changed")))
      expect(bumpedGeneration).toBeDefined()
      expect(bumpedGeneration).not.toBe(oldGeneration)
      expect(processSessionTurns.getFenceReason(`session:${sessionId}`)).toBe("evict_session_failed")
      expect(existsSync(lockPath)).toBe(true)

      // Recovery must retry eviction using the newly observed generation and only then release.
      await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
      await waitFor(() => !existsSync(lockPath))
      expect(evictGenerations).toContain(bumpedGeneration)
      expect(sessionStore.lookupSharedSession(sessionId)).toBeUndefined()
      expect(loggedEvents.some(e => e.event === "session.turn_fence_recovered")).toBe(true)

      // Next turn replays fresh instead of resuming the poisoned transcript.
      const beforeRecoveryCalls = capturedOptions.length
      const turn3Res = await proxy.app.fetch(messagesRequest(turn2Messages, sessionId, false))
      expect(turn3Res.status).toBe(200)
      await turn3Res.text()
      expect(capturedOptions[beforeRecoveryCalls]?.resume).toBeUndefined()
    } finally {
      await proxy.closeBackend?.()
    }
  })

  it("releases safely when evict returns false because a distinct SDK transcript replaced the mapping", async () => {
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
      expect(fenceLine).toContain("expected_generation_mismatch")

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

      await waitFor(() => evictCalls >= 3)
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

  it("redacts thrown primitive strings from plog, structured logs, and response bodies", async () => {
    const secretStringThrow = "sk-ant-oat01-SENSITIVE_STRING_THROW"
    const proxy = createProxyServer({ silent: false })
    const sessionId = "fence-string-throw-1"

    try {
      const turn1 = await proxy.app.fetch(messagesRequest([{ role: "user", content: "hello" }], sessionId, false))
      expect(turn1.status).toBe(200)
      await turn1.text()

      const realEvict = sessionStore.evictSharedSession
      let threwOnce = false
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation((key, expectedGeneration) => {
        if (!threwOnce && key === sessionId) {
          threwOnce = true
          return Promise.reject(`raw primitive failure ${secretStringThrow}`)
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
      ], sessionId, false))
      const turn2Body = await turn2Res.text()
      publishSpy.mockRestore()
      publishSpy = undefined

      expect(threwOnce).toBe(true)
      expect(turn2Res.status).toBe(500)
      expect(turn2Body).not.toContain(secretStringThrow)
      expect(turn2Body).toContain("session turn fenced after cleanup failure (unknown_error)")

      const allLogs = `${plogLines.join("\n")}\n${JSON.stringify(loggedEvents)}`
      expect(allLogs).not.toContain(secretStringThrow)
      expect(loggedEvents.some(e =>
        e.event === "session.turn_fenced_after_cleanup_failure"
        && e.fields?.cause === "evict_session_exception"
        && e.fields?.detail === "unknown_error",
      )).toBe(true)

      await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
    } finally {
      await proxy.closeBackend?.()
    }
  })

  it("redacts fenced cleanup Error messages from streaming SSE event: error payloads and all logs", async () => {
    const secretStreamErr = "sk-ant-oat01-SENSITIVE_STREAM_ERR"
    const proxy = createProxyServer({ silent: false })
    const sessionId = "fence-stream-err-1"

    try {
      const turn1 = await proxy.app.fetch(messagesRequest([{ role: "user", content: "hello" }], sessionId, false))
      expect(turn1.status).toBe(200)
      await turn1.text()

      const realEvict = sessionStore.evictSharedSession
      let threwOnce = false
      evictSpy = spyOn(sessionStore, "evictSharedSession").mockImplementation((key, expectedGeneration) => {
        if (!threwOnce && key === sessionId) {
          threwOnce = true
          return Promise.reject(Object.assign(
            new Error(`cleanup exploded with ${secretStreamErr}`),
            { code: "ENOSPC" },
          ))
        }
        return realEvict(key, expectedGeneration)
      })

      // Trigger evictSession inside the stream catch block so the wrapped error
      // escapes straight into terminateFailedStream and emits SSE event: error.
      process.env.MERIDIAN_PASSTHROUGH = "1"
      customQueryHandler = (params) => {
        const sid = resolveMockSdkSessionId(params.options, "sdk-stream-err")
        const generator = (async function* () {
          yield { ...messageStart(), session_id: sid }
          yield {
            type: "stream_event",
            session_id: sid,
            event: {
              type: "content_block_start",
              index: 0,
              content_block: { type: "tool_use", id: "toolu_1", name: "test_tool", input: {} },
            },
          }
          throw new Error("simulated stream failure")
        })()
        return Object.assign(generator, { close: () => {} })
      }

      const turn2Res = await proxy.app.fetch(messagesRequest([
        { role: "user", content: "hello" },
        { role: "assistant", content: "ok" },
        { role: "user", content: "follow up" },
      ], sessionId, true))
      expect(turn2Res.status).toBe(200)
      const sseBody = await turn2Res.text()
      customQueryHandler = undefined

      expect(threwOnce).toBe(true)
      expect(sseBody).toContain("event: error")
      expect(sseBody).toContain("session turn fenced after cleanup failure (Error(ENOSPC))")
      expect(sseBody).not.toContain(secretStreamErr)

      const allLogs = `${plogLines.join("\n")}\n${JSON.stringify(loggedEvents)}`
      expect(allLogs).not.toContain(secretStreamErr)
      expect(loggedEvents.some(e =>
        e.event === "stream.handler_failed"
        && String(e.fields?.error).includes("session turn fenced after cleanup failure (Error(ENOSPC))"),
      )).toBe(true)
      expect(loggedEvents.some(e =>
        e.event === "session.turn_fenced_after_cleanup_failure"
        && e.fields?.cause === "evict_session_exception"
        && e.fields?.detail === "Error(ENOSPC)",
      )).toBe(true)

      await waitFor(() => processSessionTurns.getFenceReason(`session:${sessionId}`) === undefined)
    } finally {
      await proxy.closeBackend?.()
    }
  })
})

import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { progressBody, PROGRESS_FIRST_PROMPT, PROGRESS_PROMPT, PROGRESS_WORK } from "./fixtures/claude-code-progress"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  assistantMessage,
  messageStart,
  textBlockStart,
  textDelta,
  blockStop,
  messageDelta,
  messageStop,
  resolveMockSdkSessionId,
} from "./helpers"

interface AttemptControl {
  release: () => void
  started: Promise<void>
}

let activeQueries = 0
let maxActiveQueries = 0
let queryCalls = 0
let controls: AttemptControl[] = []
let heldAttempts: readonly ReturnType<typeof deferredAttempt>[] | undefined
let capturedParams: Array<{ prompt?: unknown; options?: { resume?: string; resumeSessionAt?: string; sessionId?: string; env?: Record<string, string> } }> = []
let rateLimitWorkQueries = false
let loggedEvents: Array<{ event: string; fields?: Record<string, unknown> }> = []

function deferredAttempt(): AttemptControl & { wait: Promise<void>; markStarted: () => void } {
  let release = () => {}
  let markStarted = () => {}
  const wait = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { markStarted = resolve })
  return { release, started, wait, markStarted }
}

installSdkMock(() => ({
  query: (params: { options?: { resume?: string; sessionId?: string; env?: Record<string, string> } }) => {
    capturedParams.push(params)
    queryCalls++
    const held = heldAttempts?.[queryCalls - 1]
    const control = held ?? deferredAttempt()
    if (heldAttempts && !held) control.release()
    controls.push(control)
    const sessionId = resolveMockSdkSessionId(params.options, `sdk-concurrency-${queryCalls}`)
    const generator = (async function* () {
      activeQueries++
      maxActiveQueries = Math.max(maxActiveQueries, activeQueries)
      control.markStarted()
      try {
        if (rateLimitWorkQueries && params.options?.env?.CLAUDE_CONFIG_DIR?.includes("hot-work")) {
          throw new Error("429 rate limit reached for this account")
        }
        yield { ...messageStart(), session_id: sessionId }
        await control.wait
        yield { ...textBlockStart(0), session_id: sessionId }
        yield { ...textDelta(0, "ok"), session_id: sessionId }
        yield { ...blockStop(0), session_id: sessionId }
        yield { ...messageDelta("end_turn"), session_id: sessionId }
        yield { ...messageStop(), session_id: sessionId }
        yield { ...assistantMessage([{ type: "text", text: "ok" }]), session_id: sessionId }
      } finally {
        activeQueries--
      }
    })()
    return Object.assign(generator, { close: () => {} })
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "proxy-concurrency-coordination.test.ts")

installLoggerMock(() => ({
  claudeLog: (event: string, fields?: Record<string, unknown>) => {
    loggedEvents.push({ event, fields })
  },
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const { resetProcessSdkSemaphoreForTests } = await import("../proxy/concurrency")
const { telemetryStore } = await import("../telemetry")
const { setSessionStoreDir, storeSharedSession, readSessionStoreSnapshot } = await import("../proxy/sessionStore")
const { processSessionTurns } = await import("../proxy/session/turnCoordinator")
const { computeLineageHash, computeMessageHashes, verifyLineage } = await import("../proxy/session/lineage")
const { deriveToolLoopSessionId, openAiAdapter } = await import("../proxy/adapters/openai")
const { claudeCodeSessionKey } = await import("../proxy/adapters/claudecode")
const { translateOpenAiToAnthropic } = await import("../proxy/openai")

function request(
  messages: Array<{ role: string; content: unknown }>,
  sessionId: string,
  stream = false,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-opencode-session": sessionId,
      ...extraHeaders,
    },
    body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: 128, stream, messages }),
    signal,
  })
}

/**
 * Oh My Pi has no per-flow header: every caller in one conversation, main turn
 * and side calls alike, stamps the same id in `metadata.user_id`.
 */
function piRequest(
  messages: Array<{ role: string; content: unknown }>,
  sessionId: string,
  extraHeaders: Record<string, string> = {},
): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-meridian-agent": "pi",
      ...extraHeaders,
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 128,
      stream: false,
      messages,
      metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
    }),
  })
}

/**
 * Headless Claude Code sends `metadata.user_id = {"session_id": "..."}` with
 * a `claude-cli/...` User-Agent and no per-flow header.
 */
function claudeCodeRequest(
  messages: Array<{ role: string; content: unknown }>,
  sessionId: string,
  extraHeaders: Record<string, string> = {},
): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "user-agent": "claude-cli/2.1.277",
      ...extraHeaders,
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 128,
      stream: false,
      messages,
      metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
    }),
  })
}

/**
 * Claude Code's auto-mode permission classifier: the conversation's own
 * session id, no tools, not streamed, and stop sequences closing its verdict.
 */
function claudeCodeClassifierRequest(sessionId: string, extraHeaders: Record<string, string> = {}): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "user-agent": "claude-cli/2.1.286",
      ...extraHeaders,
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      stream: false,
      stop_sequences: ["</block>"],
      messages: [
        { role: "user", content: "<transcript>User: run the tests</transcript>" },
        { role: "user", content: "Should this action be blocked?" },
      ],
      metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
    }),
  })
}

/**
 * A Claude Code Agent-tool subagent turn: the parent conversation's own
 * metadata session id plus the subagent's `x-claude-code-agent-id`.
 */
function claudeCodeSubagentRequest(
  messages: Array<{ role: string; content: unknown }>,
  sessionId: string,
  agentId: string,
): Request {
  return claudeCodeRequest(messages, sessionId, { "x-claude-code-agent-id": agentId })
}

function claudeCodeSubagentKey(sessionId: string, agentId: string): string {
  const key = claudeCodeSessionKey(agentId, { metadata: { user_id: JSON.stringify({ session_id: sessionId }) } })
  if (key === undefined) throw new Error("test subagent key did not derive")
  return key
}

/**
 * Claude Code's session-state classifier: the conversation's own session id,
 * one user message summing up the session, no tools, no stop sequence, and
 * not streamed.
 */
/**
 * Interactive Claude Code's startup session-title generator
 * (`querySource: "generate_session_title"`): streamed, zero tools, one user
 * message wrapped in `<session>…</session>`, and the session-naming system
 * prompt block under the conversation's own session id.
 */
function claudeCodeSessionTitleRequest(sessionId: string, prompt = "Run the tests"): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "user-agent": "claude-cli/2.1.299",
      "x-claude-code-session-id": "b2004dfc-6042-48d9-9c23-b4475f64b6f5",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 32000,
      stream: true,
      tools: [],
      thinking: { type: "disabled" },
      system: [
        { type: "text", text: "x-anthropic-billing-header: cc_version=2.1.299; cc_entrypoint=cli;" },
        { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
        {
          type: "text",
          text: "You are naming a coding session so the user can pick it out of a long list of sessions. The title is a name for what the session is about, not a sentence describing the task.\n\nReturn JSON with a single \"title\" field. Capitalize the first letter of the title.",
        },
      ],
      messages: [{
        role: "user",
        content: [{
          type: "text",
          text: `<session>\n${prompt}\n</session>\n\nWrite the title in the predominant language of the session — a stray word or code token in another language doesn't change it, and neither does the English of these instructions.`,
        }],
      }],
      metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
    }),
  })
}

function claudeCodeStateCardRequest(sessionId: string): Request {
  return new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "user-agent": "claude-cli/2.1.291",
      "x-claude-code-session-id": "b2004dfc-6042-48d9-9c23-b4475f64b6f5",
    },
    body: JSON.stringify({
      model: "claude-opus-4-8",
      max_tokens: 1024,
      messages: [{
        role: "user",
        content: "Current state: working (for 2m)\nTool calls so far: Bash\nUser's most recent ask: \"Run the tests\"\n\nAssistant message tail (last 15 chars):\nRunning tests.",
      }],
      metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
    }),
  })
}

/**
 * A generic OpenAI client running its own tool loop sends no session header.
 * The derived key (deriveToolLoopSessionId) is what the inner hop resolves, so
 * two rounds of one loop that collide share it.
 */
function chatRequest(messages: unknown[]): Request {
  return new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": "dummy" },
    body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: 128, stream: false, messages }),
  })
}

function observeTurnArrival(sessionId: string) {
  let markArrived = () => {}
  const arrived = new Promise<void>(resolve => { markArrived = resolve })
  const acquire = processSessionTurns.acquire.bind(processSessionTurns)
  const observer = spyOn(processSessionTurns, "acquire").mockImplementation((key, signal) => {
    const pending = acquire(key, signal)
    if (key === `session:${sessionId}`) markArrived()
    return pending
  })
  return { arrived, restore: () => observer.mockRestore() }
}

async function within<T>(event: Promise<T>, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${description}`)), 5_000)
  })
  try {
    return await Promise.race([event, deadline])
  } finally {
    clearTimeout(timer)
  }
}

async function waitForControl(index: number, timeoutMs = 3000): Promise<AttemptControl> {
  const deadline = Date.now() + timeoutMs
  while (!controls[index]) {
    // A refused request never reaches the SDK, so without this the assertion
    // "it was admitted" would surface as an opaque test-runner timeout.
    if (Date.now() > deadline) throw new Error(`SDK attempt #${index} never started`)
    await Bun.sleep(1)
  }
  const control = controls[index]!
  await control.started
  return control
}

describe("SDK and Session concurrency coordination", () => {
  let testSessionDir: string
  const originalMax = process.env.MERIDIAN_MAX_CONCURRENT
  const originalHold = process.env.MERIDIAN_SESSION_TURN_MAX_HOLD_MS
  const originalRouting = process.env.MERIDIAN_ROUTING

  beforeEach(async () => {
    testSessionDir = mkdtempSync(join(tmpdir(), "meridian-concurrency-"))
    setSessionStoreDir(testSessionDir)
    process.env.MERIDIAN_MAX_CONCURRENT = "1"
    activeQueries = 0
    maxActiveQueries = 0
    queryCalls = 0
    controls = []
    heldAttempts = undefined
    capturedParams = []
    rateLimitWorkQueries = false
    loggedEvents = []
    await clearSessionCache()
    resetProcessSdkSemaphoreForTests()
    telemetryStore.clear()
  })

  afterEach(() => {
    resetProcessSdkSemaphoreForTests()
    setSessionStoreDir(null)
    rmSync(testSessionDir, { recursive: true, force: true })
    if (originalMax === undefined) delete process.env.MERIDIAN_MAX_CONCURRENT
    else process.env.MERIDIAN_MAX_CONCURRENT = originalMax
    if (originalHold === undefined) delete process.env.MERIDIAN_SESSION_TURN_MAX_HOLD_MS
    else process.env.MERIDIAN_SESSION_TURN_MAX_HOLD_MS = originalHold
    if (originalRouting === undefined) delete process.env.MERIDIAN_ROUTING
    else process.env.MERIDIAN_ROUTING = originalRouting
  })

  it("holds the SDK permit for the complete streaming lifecycle", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const first = await app.fetch(request([{ role: "user", content: "one" }], "stream-one", true))
    const firstControl = await waitForControl(0)
    const second = await app.fetch(request([{ role: "user", content: "two" }], "stream-two", true))

    await Bun.sleep(10)
    expect(queryCalls).toBe(1)
    expect(activeQueries).toBe(1)

    firstControl.release()
    await first.text()
    const secondControl = await waitForControl(1)
    expect(maxActiveQueries).toBe(1)
    secondControl.release()
    await second.text()
    expect(activeQueries).toBe(0)
  })

  it("shares the SDK permit across ProxyServer instances", async () => {
    const firstApp = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const secondApp = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app

    const first = await firstApp.fetch(request([{ role: "user", content: "one" }], "process-one", true))
    const firstControl = await waitForControl(0)
    const second = await secondApp.fetch(request([{ role: "user", content: "two" }], "process-two", true))

    await Bun.sleep(10)
    expect(queryCalls).toBe(1)
    expect(activeQueries).toBe(1)

    firstControl.release()
    await first.text()
    const secondControl = await waitForControl(1)
    expect(maxActiveQueries).toBe(1)
    secondControl.release()
    await second.text()
  })

  it("uses the latest resume state for a continuation that waited", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const opening = [{ role: "user", content: "hello" }]
    const continuation = [
      ...opening,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ]
    const firstP = app.fetch(request(opening, "shared"))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(request(continuation, "shared"))

    await Bun.sleep(10)
    expect(queryCalls).toBe(1)
    firstControl.release()
    expect((await firstP).status).toBe(200)

    const secondControl = await waitForControl(1)
    expect(capturedParams[0]?.options?.sessionId).toMatch(/^[0-9a-f-]{36}$/)
    expect(capturedParams[1]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)
    secondControl.release()
    expect((await secondP).status).toBe(200)
  })

  it("returns an Anthropic-compatible invalid request for a stale repeated branch", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const messages = [{ role: "user", content: "same request" }]
    const firstP = app.fetch(request(messages, "conflict"))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(request(messages, "conflict"))

    firstControl.release()
    expect((await firstP).status).toBe(200)
    const second = await secondP
    expect(second.status).toBe(400)
    expect(second.headers.get("x-meridian-conflict")).toBeNull()
    expect(await second.json()).toEqual({
      type: "error",
      error: {
        type: "invalid_request_error",
        message: "This session advanced while the request was waiting. Retry with the latest conversation history or use a distinct session ID.",
      },
    })
    expect(queryCalls).toBe(1)

    // A refusal that never reaches telemetry is a refusal operators can't
    // count, so the rate of concurrency conflicts stays invisible.
    const conflicts = telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]!.status).toBe(400)
    expect(conflicts[0]!.upstreamDurationMs).toBe(0)
  })

  it("answers, instead of refusing, the loser of a race an adapter declares (#870)", async () => {
    // Reproduces the omp report: a side question asked mid-turn and the main
    // tool loop reach the proxy under one session id, holding branches that
    // share a prefix and differ at the last message. Serializing them is
    // right; refusing the loser is not, because the 400 is a hard error that
    // pushes the client onto a fallback model for a turn it could have run.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const shared = [
      { role: "user", content: "start the task" },
      { role: "assistant", content: "ok" },
    ]
    const sideQuestion = [...shared, { role: "user", content: "by the way, which branch is this?" }]
    const mainLoop = [...shared, { role: "user", content: "tool result for step 12" }]

    const sideP = app.fetch(piRequest(sideQuestion, "omp-session"))
    const sideControl = await waitForControl(0)
    const mainP = app.fetch(piRequest(mainLoop, "omp-session"))

    sideControl.release()
    expect((await sideP).status).toBe(200)
    const mainControl = await waitForControl(1)
    mainControl.release()
    expect((await mainP).status).toBe(200)
    // One session id still means one turn at a time: the second SDK query only
    // started once the first had finished.
    expect(maxActiveQueries).toBe(1)
    expect(queryCalls).toBe(2)

    // The loser carries a branch the winner never had, so it runs fresh rather
    // than resuming the winner's session and merging two histories.
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)

    // The mapping follows the turn that ran last, so the next main-loop request
    // resumes instead of paying a second fresh replay.
    const loserSessionId = capturedParams[1]?.options?.sessionId
    expect(loserSessionId).toMatch(/^[0-9a-f-]{36}$/)
    const stored = Object.values(readSessionStoreSnapshot()).map(s => s.claudeSessionId)
    expect(stored).toContain(loserSessionId!)
  })

  it("answers, instead of refusing, a plugin-less OpenCode client's concurrent turn (#1024)", async () => {
    // OpenCode fires a Haiku `agent=title` stream and the primary turn about a
    // second apart on ONE session id. With Meridian's plugin the title says so
    // in a header and is detached; a client running some other plugin sends no
    // such header, so both look like the same conversation and the loser used
    // to take a hard 400 on the FIRST turn of every new session.
    //
    // It is exactly pi's situation — one session id for the main turn and its
    // side calls, no per-flow signal available — so it gets pi's treatment.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const ua = { "user-agent": "opencode/1.18.30 ai-sdk/provider-utils/4.0.46 runtime/bun/1.3.14" }
    const messages = [{ role: "user", content: "same request" }]
    const firstP = app.fetch(request(messages, "pluginless", false, ua))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(request(messages, "pluginless", false, ua))

    firstControl.release()
    expect((await firstP).status).toBe(200)
    const secondControl = await waitForControl(1)
    secondControl.release()
    expect((await secondP).status).toBe(200)

    // Degraded, not waved through: still one turn at a time, and the loser runs
    // fresh rather than resuming the winner and merging two conversations.
    expect(maxActiveQueries).toBe(1)
    expect(queryCalls).toBe(2)
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)
  })

  it("still refuses the loser when the OpenCode plugin's signal is present", async () => {
    // The control for #1024: relaxing the rule must reach ONLY clients that
    // cannot send the signal. A plugin-equipped client that genuinely races
    // itself keeps the loud failure, because for it a collision is a defect
    // rather than an unavoidable protocol shape.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const headers = {
      "user-agent": "opencode/1.18.30 ai-sdk/provider-utils/4.0.46 runtime/bun/1.3.14",
      "x-opencode-agent-mode": "primary",
    }
    const messages = [{ role: "user", content: "same request" }]
    const firstP = app.fetch(request(messages, "plugged", false, headers))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(request(messages, "plugged", false, headers))

    firstControl.release()
    expect((await firstP).status).toBe(200)
    const second = await secondP
    expect(second.status).toBe(400)
    expect((await second.json() as { error: { message: string } }).error.message)
      .toContain("advanced while the request was waiting")
    expect(queryCalls).toBe(1)
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(1)
  })

  it("refuses a client that spoofs the synthesized-session marker", async () => {
    // The marker relaxes this guard and is read off the ordinary client-facing
    // request path, so it cannot be self-asserted. Only Meridian's own internal
    // hop carries the proof — the per-instance x-meridian-internal-hop token —
    // so a client sending the marker without that token earns nothing and keeps
    // the loud conflict the previous test pins.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const headers = {
      "user-agent": "opencode/1.18.30 ai-sdk/provider-utils/4.0.46 runtime/bun/1.3.14",
      "x-opencode-agent-mode": "primary",
      "x-meridian-synthesized-session": "1",
    }
    const messages = [{ role: "user", content: "same request" }]
    const firstP = app.fetch(request(messages, "spoofed", false, headers))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(request(messages, "spoofed", false, headers))

    firstControl.release()
    expect((await firstP).status).toBe(200)
    const second = await secondP
    expect(second.status).toBe(400)
    expect(queryCalls).toBe(1)
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(1)
  })

  it("answers, instead of refusing, a headless Claude Code client's concurrent turn (#1043)", async () => {
    // Claude Code in headless mode (`claude -p "..."`) fires a session-start
    // side request and the primary prompt concurrently under the same session
    // ID in metadata.user_id. The primary request waits for turn lease, then
    // gets rejected with HTTP 400 because sessionTurnLease.advancedWhileWaiting
    // is true and !declaresConcurrentFlow. With
    // runsConcurrentTurnsPerSessionKey: true, the loser is reclassified as a
    // fresh replay instead of failing with HTTP 400.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = "claude-code-race"
    const sideRequest = [{ role: "user", content: "session warmup" }]
    const primaryRequest = [
      { role: "user", content: "Reply with exactly the word OK" },
    ]

    const firstP = app.fetch(claudeCodeRequest(sideRequest, sessionId))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(claudeCodeRequest(primaryRequest, sessionId))

    firstControl.release()
    expect((await firstP).status).toBe(200)
    const secondControl = await waitForControl(1)
    secondControl.release()
    expect((await secondP).status).toBe(200)

    expect(maxActiveQueries).toBe(1)
    expect(queryCalls).toBe(2)
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)
  })

  it("keeps a Claude Code conversation resumable across an auto-mode classifier request", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-aux-${crypto.randomUUID()}`
    const opening = [{ role: "user", content: "Run the tests" }]

    const firstP = app.fetch(claudeCodeRequest(opening, sessionId))
    ;(await waitForControl(0)).release()
    expect((await firstP).status).toBe(200)
    const published = readSessionStoreSnapshot()[sessionId]
    expect(published?.messageCount).toBe(1)

    const auxP = app.fetch(claudeCodeClassifierRequest(sessionId))
    ;(await waitForControl(1)).release()
    expect((await auxP).status).toBe(200)
    // Answered on its own body, and the conversation's mapping is untouched.
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(readSessionStoreSnapshot()[sessionId]).toEqual(published)

    const nextP = app.fetch(claudeCodeRequest([
      ...opening,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ], sessionId))
    ;(await waitForControl(2)).release()
    expect((await nextP).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)
  })

  it("keeps a Claude Code conversation resumable across a session-state classifier request", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-state-${crypto.randomUUID()}`
    const opening = [{ role: "user", content: "Run the tests" }]

    const firstP = app.fetch(claudeCodeRequest(opening, sessionId))
    ;(await waitForControl(0)).release()
    expect((await firstP).status).toBe(200)
    const published = readSessionStoreSnapshot()[sessionId]
    expect(published?.messageCount).toBe(1)

    const cardP = app.fetch(claudeCodeStateCardRequest(sessionId))
    ;(await waitForControl(1)).release()
    expect((await cardP).status).toBe(200)
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(readSessionStoreSnapshot()[sessionId]).toEqual(published)

    const nextP = app.fetch(claudeCodeRequest([
      ...opening,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ], sessionId))
    ;(await waitForControl(2)).release()
    expect((await nextP).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)
  })

  it("never queues a classifier request behind the conversation's running turn", async () => {
    // Two SDK permits, so only the session lease could make the side call wait.
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-aux-lease-${crypto.randomUUID()}`
    const opening = [{ role: "user", content: "Run the tests" }]

    const mainP = app.fetch(claudeCodeRequest(opening, sessionId))
    const mainControl = await waitForControl(0)
    // The main turn is inside the SDK and holds the session lease.
    const auxP = app.fetch(claudeCodeClassifierRequest(sessionId))
    const auxControl = await waitForControl(1)
    auxControl.release()
    expect((await auxP).status).toBe(200)
    expect(telemetryStore.getRecent().find(m => m.sessionQueueWaitMs !== undefined && m.sessionQueueWaitMs > 50))
      .toBeUndefined()

    // The main turn still commits normally after the side call finished first.
    mainControl.release()
    expect((await mainP).status).toBe(200)
    expect(readSessionStoreSnapshot()[sessionId]?.messageCount).toBe(1)
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)
  })

  it("never queues a Claude Desktop tool-less unstreamed side call behind the active turn, while serializing Desktop turns", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-desktop-aux-lease-${crypto.randomUUID()}`
    const desktopBilling = [
      { type: "text", text: "x-anthropic-billing-header: cc_version=2.1.198.542; cc_entrypoint=claude-desktop;" },
      { type: "text", text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." },
    ]
    const desktopHeaders = {
      "Content-Type": "application/json",
      "user-agent": "claude-cli/2.1.198",
      "x-meridian-source": "fork-desktop-laptop",
    }
    const desktopTool = [{ name: "Read", description: "Read a file", input_schema: { type: "object", properties: {} } }]
    const desktopTurn = (messages: Array<{ role: string; content: unknown }>, stream = true) =>
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: desktopHeaders,
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 128,
          stream,
          tools: desktopTool,
          system: desktopBilling,
          messages,
          metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
        }),
      })
    const desktopSideCall = () =>
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: desktopHeaders,
        body: JSON.stringify({
          model: "claude-opus-4-8",
          max_tokens: 64,
          stream: false,
          system: desktopBilling,
          messages: [{ role: "user", content: "Generate a short conversation title." }],
          metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
        }),
      })

    const opening = [{ role: "user", content: "Check the logs" }]
    const turn1P = app.fetch(desktopTurn(opening, true))
    const turn1Control = await waitForControl(0)

    // Without x-claude-code-session-id or stop_sequences, the Desktop side call
    // bypasses the active session turn lease and leaves the mapping untouched.
    const sideP = app.fetch(desktopSideCall())
    const sideControl = await waitForControl(1)
    expect(maxActiveQueries).toBe(2)
    sideControl.release()
    expect((await sideP).status).toBe(200)
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(readSessionStoreSnapshot()[sessionId]).toBeUndefined()
    expect(telemetryStore.getRecent().find(m => m.sessionQueueWaitMs !== undefined && m.sessionQueueWaitMs > 50))
      .toBeUndefined()

    turn1Control.release()
    const turn1Res = await turn1P
    expect(turn1Res.status).toBe(200)
    expect(await turn1Res.text()).toContain("message_stop")
    expect(readSessionStoreSnapshot()[sessionId]?.messageCount).toBe(1)

    // Two real Desktop session-mutating turns (carrying tools) remain serialized
    // on the turn lease even with a spare SDK permit and fork-desktop-* header.
    const continued = [...opening, { role: "assistant", content: "ok" }, { role: "user", content: "follow up" }]
    const turn2P = app.fetch(desktopTurn(continued, false))
    const turn2Control = await waitForControl(2)
    const turn3P = app.fetch(desktopTurn(continued, false))
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(queryCalls).toBe(3)
    expect(activeQueries).toBe(1)

    turn2Control.release()
    expect((await turn2P).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)

    const turn3Control = await waitForControl(3)
    turn3Control.release()
    expect((await turn3P).status).toBe(200)
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)
  })

  it("still serializes tool-less unstreamed requests carrying only x-meridian-source: fork-desktop-*", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-desktop-fork-only-${crypto.randomUUID()}`
    const headers = { "x-meridian-source": "fork-desktop-laptop" }

    const firstP = app.fetch(claudeCodeRequest([{ role: "user", content: "Turn one" }], sessionId, headers))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(claudeCodeRequest([{ role: "user", content: "Turn two" }], sessionId, headers))
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(queryCalls).toBe(1)
    expect(activeQueries).toBe(1)

    firstControl.release()
    expect((await firstP).status).toBe(200)
    const secondControl = await waitForControl(1)
    secondControl.release()
    expect((await secondP).status).toBe(200)
  })

  it("preserves a subagent's working mapping across a streaming progress summary", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-progress-${crypto.randomUUID()}`
    const agentId = "progress-agent"
    const key = claudeCodeSubagentKey(sessionId, agentId)
    const firstP = app.fetch(claudeCodeSubagentRequest(PROGRESS_WORK, sessionId, agentId))
    ;(await waitForControl(0)).release()
    expect((await firstP).status).toBe(200)
    const published = readSessionStoreSnapshot()[key]
    expect(published?.messageCount).toBe(3)

    const summaryP = app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "claude-cli/2.1.287", "x-claude-code-agent-id": agentId },
      body: JSON.stringify(progressBody(sessionId)),
    }))
    ;(await waitForControl(1)).release()
    const summary = await summaryP
    expect(summary.status).toBe(200)
    expect(await summary.text()).toContain("message_stop")
    expect(readSessionStoreSnapshot()[key]).toEqual(published)

    const nextP = app.fetch(claudeCodeSubagentRequest([
      ...PROGRESS_WORK,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ], sessionId, agentId))
    ;(await waitForControl(2)).release()
    expect((await nextP).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)
  })

  /** A subagent's streaming caption request carrying the given history. */
  function claudeCodeCaptionRequest(
    messages: Array<{ role: string; content: unknown }>,
    sessionId: string,
    agentId: string,
  ): Request {
    return new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "claude-cli/2.1.287", "x-claude-code-agent-id": agentId },
      body: JSON.stringify({ ...progressBody(sessionId), messages }),
    })
  }

  async function expectCaptionLeavesSubagentSession(
    work: Array<{ role: string; content: unknown }>,
    caption: Array<{ role: string; content: unknown }>,
    next: Array<{ role: string; content: unknown }>,
  ) {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-progress-${crypto.randomUUID()}`
    const agentId = "progress-agent"
    const key = claudeCodeSubagentKey(sessionId, agentId)
    const workP = app.fetch(claudeCodeSubagentRequest(work, sessionId, agentId))
    ;(await waitForControl(0)).release()
    expect((await workP).status).toBe(200)
    const published = readSessionStoreSnapshot()[key]
    expect(published?.messageCount).toBe(work.length)

    const captionP = app.fetch(claudeCodeCaptionRequest(caption, sessionId, agentId))
    ;(await waitForControl(1)).release()
    const captionResponse = await captionP
    expect(captionResponse.status).toBe(200)
    expect(await captionResponse.text()).toContain("message_stop")
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(readSessionStoreSnapshot()[key]).toEqual(published)

    const nextP = app.fetch(claudeCodeSubagentRequest(next, sessionId, agentId))
    ;(await waitForControl(2)).release()
    expect((await nextP).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)
  }

  it("resumes the subagent session after a caption sent as its own user message", async () => {
    const answered = [...PROGRESS_WORK, { role: "assistant", content: "alpha.txt contains ALPHA." }]
    await expectCaptionLeavesSubagentSession(
      answered,
      [...answered, { role: "user", content: PROGRESS_FIRST_PROMPT }],
      [...answered, { role: "user", content: "continue" }],
    )
  })

  it("isolates the interactive session-title side call from the conversation mapping and lease, while keeping ordinary streamed tool-less turns on the session", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-title-${crypto.randomUUID()}`
    const turn1 = [
      { role: "user", content: "Use the Agent tool to launch two subagents" },
      { role: "system", content: "Today's date is 2026-10-14." },
    ]

    // Interactive startup sends generate_session_title (msgCount=1, tools=0,
    // stream=true) immediately before the first real working turn (msgCount=2).
    const titleP = app.fetch(claudeCodeSessionTitleRequest(sessionId, "Use the Agent tool to launch two subagents"))
    const titleControl = await waitForControl(0)
    const turn1P = app.fetch(claudeCodeRequest(turn1, sessionId))
    const turn1Control = await waitForControl(1)

    // Neither waits on the other's session lease, and the title call never
    // writes the conversation mapping.
    expect(maxActiveQueries).toBe(2)
    titleControl.release()
    const titleRes = await titleP
    expect(titleRes.status).toBe(200)
    expect(await titleRes.text()).toContain("message_stop")
    expect(readSessionStoreSnapshot()[sessionId]).toBeUndefined()

    turn1Control.release()
    expect((await turn1P).status).toBe(200)
    expect(readSessionStoreSnapshot()[sessionId]?.messageCount).toBe(2)
    expect(telemetryStore.getRecent().find(m => m.sessionQueueWaitMs !== undefined && m.sessionQueueWaitMs > 50))
      .toBeUndefined()

    const turn2P = app.fetch(claudeCodeRequest([
      ...turn1,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ], sessionId))
    ;(await waitForControl(2)).release()
    expect((await turn2P).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[1]?.options?.sessionId)

    // Negative control: an ordinary streamed tool-less single-message turn
    // without the session-title prompt still creates and resumes its session.
    const ordinarySessionId = `claude-code-ordinary-${crypto.randomUUID()}`
    const ordinaryTurn1P = app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "user-agent": "claude-cli/2.1.299",
        "x-claude-code-session-id": "b2004dfc-6042-48d9-9c23-b4475f64b6f5",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 32000,
        stream: true,
        tools: [],
        system: [{ type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." }],
        messages: [{ role: "user", content: "Summarise this module" }],
        metadata: { user_id: JSON.stringify({ session_id: ordinarySessionId }) },
      }),
    }))
    ;(await waitForControl(3)).release()
    await (await ordinaryTurn1P).text()
    expect(readSessionStoreSnapshot()[ordinarySessionId]?.messageCount).toBe(1)

    const ordinaryTurn2P = app.fetch(claudeCodeRequest([
      { role: "user", content: "Summarise this module" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ], ordinarySessionId))
    ;(await waitForControl(4)).release()
    expect((await ordinaryTurn2P).status).toBe(200)
    expect(capturedParams[4]?.options?.resume).toBe(capturedParams[3]?.options?.sessionId)
  })

  it("resumes the subagent session after a first-turn caption whose context attachments trail as a system message", async () => {
    const systemContext = "The following deferred tools are now available via ToolSearch.\n\n# Environment\n - Primary working directory: /tmp/project\n\nToday's date is 2026-10-14."
    const turn1 = [
      {
        role: "user",
        content: [
          { type: "text", text: "<system-reminder>\nAttribution for git commits\n</system-reminder>" },
          { type: "text", text: "Run `sleep 40` three times." },
        ],
      },
      { role: "system", content: systemContext },
    ]
    const firstCaption = [
      {
        role: "user",
        content: [
          { type: "text", text: "<system-reminder>\nAttribution for git commits\n</system-reminder>" },
          { type: "text", text: "Run `sleep 40` three times." },
          { type: "text", text: PROGRESS_FIRST_PROMPT },
        ],
      },
      { role: "system", content: systemContext },
    ]
    const turn2 = [
      ...turn1,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
      { role: "system", content: "<system-reminder>\n<total_tokens>4151 / 200000 tokens left</total_tokens>\n</system-reminder>" },
    ]
    await expectCaptionLeavesSubagentSession(turn1, firstCaption, turn2)
  })

  it("resumes the subagent session after a caption appended after tool results and text", async () => {
    const lastUser = [
      { type: "tool_result", tool_use_id: "read-1", content: "ALPHA" },
      { type: "text", text: "Note: alpha.txt is a plain text file." },
    ]
    const work = [...PROGRESS_WORK.slice(0, -1), { role: "user", content: lastUser }]
    await expectCaptionLeavesSubagentSession(
      work,
      [...work.slice(0, -1), { role: "user", content: [...lastUser, { type: "text", text: PROGRESS_FIRST_PROMPT }] }],
      [...work, { role: "assistant", content: "ok" }, { role: "user", content: "continue" }],
    )
  })

  // Every query builds its own SDK MCP server instance (one transport each), so
  // a caption running beside the working turn never shares one.
  it("gives a progress caption its own tool server beside the working turn", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `progress-mcp-${crypto.randomUUID()}`
    const agentId = "progress-agent"
    const toolServer = (index: number) => Object.values((capturedParams[index]?.options as any)?.mcpServers ?? {})
      .find((server: any) => server?.type === "sdk" && server?.name !== "opencode")
    const answered = [...PROGRESS_WORK, { role: "assistant", content: "ok" }]
    const firstP = app.fetch(claudeCodeCaptionRequest(PROGRESS_WORK, sessionId, agentId))
    ;(await waitForControl(0)).release()
    await (await firstP).text()

    const workP = app.fetch(claudeCodeCaptionRequest([...answered, { role: "user", content: "continue" }], sessionId, agentId))
    const work = await waitForControl(1)
    const captionP = app.fetch(claudeCodeCaptionRequest(progressBody(sessionId).messages, sessionId, agentId))
    ;(await waitForControl(2)).release()
    await (await captionP).text()
    work.release()
    await (await workP).text()

    expect(toolServer(0)).toBeDefined()
    expect(toolServer(1)).toBeDefined()
    expect(toolServer(2)).toBeDefined()
    expect(toolServer(2)).not.toBe(toolServer(1))

    const nextP = app.fetch(claudeCodeCaptionRequest([...answered, { role: "user", content: "continue" }, { role: "assistant", content: "ok" }, { role: "user", content: "next" }], sessionId, agentId))
    ;(await waitForControl(3)).release()
    await (await nextP).text()
    expect(toolServer(3)).toBeDefined()
    expect(toolServer(3)).not.toBe(toolServer(2))
  })

  it("replays a progress caption as one cacheable SDK input and leaves working turns unchanged", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `progress-layout-${crypto.randomUUID()}`
    const agentId = "progress-agent"
    const workP = app.fetch(claudeCodeSubagentRequest(PROGRESS_WORK, sessionId, agentId))
    ;(await waitForControl(0)).release()
    await (await workP).text()
    expect(typeof capturedParams[0]?.prompt).toBe("string")
    expect(capturedParams[0]?.options?.env?.FORCE_PROMPT_CACHING_5M).toBeUndefined()

    const captionP = app.fetch(claudeCodeCaptionRequest(progressBody(sessionId).messages, sessionId, agentId))
    ;(await waitForControl(1)).release()
    await (await captionP).text()
    const inputs: Array<{ message: { content: Array<{ text: string; cache_control?: unknown }> } }> = []
    for await (const input of capturedParams[1]!.prompt as AsyncIterable<any>) inputs.push(input)
    expect(inputs).toHaveLength(1)
    const blocks = inputs[0]!.message.content
    expect(blocks.filter(block => block.cache_control)).toHaveLength(1)
    expect(blocks.at(-1)!.text.endsWith(PROGRESS_PROMPT)).toBe(true)
    // No client breakpoint in this body: the marker closes the history.
    expect(blocks.find(block => block.cache_control)!.text).toContain("Previously called tool")
    expect(capturedParams[1]?.options?.env?.FORCE_PROMPT_CACHING_5M).toBe("1")
  })

  // Settings files may disable caching through their own `env`, which only
  // the CLI resolves, so any loaded setting source skips the breakpoint.
  it("adds no replay breakpoint when setting files are loaded", async () => {
    const original = process.env.MERIDIAN_LOAD_CONTEXT
    process.env.MERIDIAN_LOAD_CONTEXT = "1"
    try {
      const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
      const sessionId = `progress-settings-${crypto.randomUUID()}`
      const captionP = app.fetch(claudeCodeCaptionRequest([
        ...PROGRESS_WORK, { role: "assistant", content: "ok" }, { role: "user", content: PROGRESS_FIRST_PROMPT },
      ], sessionId, "progress-agent"))
      ;(await waitForControl(0)).release()
      await (await captionP).text()
      expect(typeof capturedParams[0]?.prompt).toBe("string")
    } finally {
      if (original === undefined) delete process.env.MERIDIAN_LOAD_CONTEXT
      else process.env.MERIDIAN_LOAD_CONTEXT = original
    }
  })

  // The per-family switches are covered by promptCachingDisabled's own tests:
  // the resolved model depends on the account the test run resolves.
  it("adds no replay breakpoint when DISABLE_PROMPT_CACHING turns caching off", async () => {
    const original = process.env.DISABLE_PROMPT_CACHING
    process.env.DISABLE_PROMPT_CACHING = " true "
    try {
      const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
      const sessionId = `progress-nocache-${crypto.randomUUID()}`
      const captionP = app.fetch(claudeCodeCaptionRequest([
        ...PROGRESS_WORK, { role: "assistant", content: "ok" }, { role: "user", content: PROGRESS_FIRST_PROMPT },
      ], sessionId, "progress-agent"))
      ;(await waitForControl(0)).release()
      await (await captionP).text()
      expect(typeof capturedParams[0]?.prompt).toBe("string")
    } finally {
      if (original === undefined) delete process.env.DISABLE_PROMPT_CACHING
      else process.env.DISABLE_PROMPT_CACHING = original
    }
  })

  it("does not queue a progress summary behind its subagent's running turn", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-progress-lease-${crypto.randomUUID()}`
    const agentId = "progress-agent"
    const key = claudeCodeSubagentKey(sessionId, agentId)
    const mainP = app.fetch(claudeCodeSubagentRequest(PROGRESS_WORK, sessionId, agentId))
    const mainControl = await waitForControl(0)
    const summaryP = app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "claude-cli/2.1.287", "x-claude-code-agent-id": agentId },
      body: JSON.stringify(progressBody(sessionId)),
    }))
    try {
      ;(await waitForControl(1)).release()
      const summary = await summaryP
      expect(summary.status).toBe(200)
      await summary.text()
      expect(readSessionStoreSnapshot()[key]).toBeUndefined()
      expect(maxActiveQueries).toBe(2)
    } finally {
      mainControl.release()
      await mainP
    }
    expect(readSessionStoreSnapshot()[key]?.messageCount).toBe(3)
  })

  it("treats a declared non-auxiliary request class as a normal turn", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-main-class-${crypto.randomUUID()}`
    const reqP = app.fetch(claudeCodeClassifierRequest(sessionId, { "x-claude-code-request-class": "main" }))
    ;(await waitForControl(0)).release()
    expect((await reqP).status).toBe(200)
    expect(readSessionStoreSnapshot()[sessionId]?.messageCount).toBe(2)
  })

  it("never queues a Claude Code subagent turn behind its parent's running turn", async () => {
    // Two SDK permits, so only the session lease could make the subagent wait.
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-subagent-lease-${crypto.randomUUID()}`

    const parentP = app.fetch(claudeCodeRequest([{ role: "user", content: "Spawn a reviewer" }], sessionId))
    const parentControl = await waitForControl(0)
    // The parent turn is inside the SDK and holds its session lease. Queued
    // behind it, the subagent would never reach the SDK and this would time out.
    const subP = app.fetch(claudeCodeSubagentRequest(
      [{ role: "user", content: "Review the diff" }], sessionId, "a4a81dc1bbf7ee837",
    ))
    const subControl = await waitForControl(1)
    subControl.release()
    expect((await subP).status).toBe(200)
    parentControl.release()
    expect((await parentP).status).toBe(200)

    expect(telemetryStore.getRecent().find(m => m.sessionQueueWaitMs !== undefined && m.sessionQueueWaitMs > 50))
      .toBeUndefined()
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)
  })

  it("resumes a Claude Code parent and its subagent each on their own session", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-subagent-${crypto.randomUUID()}`
    const agentId = "a9b1a8c1cf8639b90"
    const subagentKey = claudeCodeSubagentKey(sessionId, agentId)
    const parentOpening = [{ role: "user", content: "Spawn a reviewer" }]
    const subagentOpening = [{ role: "user", content: "Review the diff" }]

    const parentFirst = app.fetch(claudeCodeRequest(parentOpening, sessionId))
    ;(await waitForControl(0)).release()
    expect((await parentFirst).status).toBe(200)

    const subagentFirst = app.fetch(claudeCodeSubagentRequest(subagentOpening, sessionId, agentId))
    ;(await waitForControl(1)).release()
    expect((await subagentFirst).status).toBe(200)
    // A subagent's first turn starts a session of its own and leaves the
    // parent's mapping exactly as the parent left it.
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(readSessionStoreSnapshot()[sessionId]?.messageCount).toBe(1)
    expect(readSessionStoreSnapshot()[subagentKey]?.messageCount).toBe(1)

    const subagentNext = app.fetch(claudeCodeSubagentRequest([
      ...subagentOpening,
      { role: "assistant", content: "ok" },
      { role: "user", content: "the diff looks fine" },
    ], sessionId, agentId))
    ;(await waitForControl(2)).release()
    expect((await subagentNext).status).toBe(200)
    expect(capturedParams[2]?.options?.resume).toBe(capturedParams[1]?.options?.sessionId)

    const parentNext = app.fetch(claudeCodeRequest([
      ...parentOpening,
      { role: "assistant", content: "ok" },
      { role: "user", content: "continue" },
    ], sessionId))
    ;(await waitForControl(3)).release()
    expect((await parentNext).status).toBe(200)
    expect(capturedParams[3]?.options?.resume).toBe(capturedParams[0]?.options?.sessionId)
  })

  it("runs two parallel subagents of one conversation without serializing them", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-parallel-${crypto.randomUUID()}`

    const firstP = app.fetch(claudeCodeSubagentRequest(
      [{ role: "user", content: "Review alpha" }], sessionId, "a9b1a8c1cf8639b90",
    ))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(claudeCodeSubagentRequest(
      [{ role: "user", content: "Review beta" }], sessionId, "a974a04cc37ab3ce8",
    ))
    const secondControl = await waitForControl(1)
    expect(maxActiveQueries).toBe(2)
    secondControl.release()
    firstControl.release()
    expect((await firstP).status).toBe(200)
    expect((await secondP).status).toBe(200)
  })

  it("isolates a subagent's classifier call as auxiliary", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-subagent-aux-${crypto.randomUUID()}`
    const agentId = "a4a81dc1bbf7ee837"
    const subagentKey = claudeCodeSubagentKey(sessionId, agentId)

    const subagentFirst = app.fetch(claudeCodeSubagentRequest(
      [{ role: "user", content: "Review the diff" }], sessionId, agentId,
    ))
    ;(await waitForControl(0)).release()
    expect((await subagentFirst).status).toBe(200)
    const published = readSessionStoreSnapshot()[subagentKey]
    expect(published?.messageCount).toBe(1)

    const auxP = app.fetch(claudeCodeClassifierRequest(sessionId, { "x-claude-code-agent-id": agentId }))
    ;(await waitForControl(1)).release()
    expect((await auxP).status).toBe(200)
    expect(capturedParams[1]?.options?.resume).toBeUndefined()
    expect(readSessionStoreSnapshot()[subagentKey]).toEqual(published)
  })

  it("keeps the shared key when the agent id is malformed", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `claude-code-bad-agent-${crypto.randomUUID()}`

    const reqP = app.fetch(claudeCodeSubagentRequest([{ role: "user", content: "hello" }], sessionId, "not a valid id"))
    ;(await waitForControl(0)).release()
    expect((await reqP).status).toBe(200)
    expect(readSessionStoreSnapshot()[sessionId]?.messageCount).toBe(1)
    expect(Object.keys(readSessionStoreSnapshot()).some(key => key.startsWith(`${sessionId}:agent:`))).toBe(false)
  })

  it("replays a declared-flow loser instead of rewinding the turn it lost to (#870)", async () => {
    // A side call carries a prefix of the main history, so once the main turn
    // commits the loser reads as an undo against it. Honouring that would roll
    // the winner's SDK session back to serve a turn that merely arrived late,
    // so a declared flow is admitted on its own body, never on that lineage.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `omp-undo-${crypto.randomUUID()}`
    const committed = [
      { role: "user", content: "start the task" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "tool result for step 12" },
    ]
    const lease = await processSessionTurns.acquire(`session:${sessionId}`)
    const incoming = [...committed.slice(0, 2), { role: "user", content: "side question from the earlier turn" }]
    const arrival = observeTurnArrival(sessionId)
    const sideP = app.fetch(piRequest(incoming, sessionId))
    try { await arrival.arrived } finally { arrival.restore() }

    // The request has taken its coherent snapshot and joined the real queue.
    await storeSharedSession(
      sessionId,
      "winner-sdk",
      committed.length,
      computeLineageHash(committed),
      computeMessageHashes(committed),
      ["winner-uuid-1", "winner-uuid-2", "winner-uuid-3"],
    )
    // Ensure this fixture actually reaches the undo path under current proofs.
    const winner = readSessionStoreSnapshot()[sessionId]
    if (!winner?.lineageHash) throw new Error("Expected a verifiable winner mapping")
    expect(verifyLineage({ ...winner, lineageHash: winner.lineageHash, lastAccess: 0 }, incoming).type).toBe("undo")
    lease.markCommitted(sessionId)
    lease.release()

    const sideControl = await waitForControl(0)
    sideControl.release()
    expect((await sideP).status).toBe(200)
    // Neither resumed nor rolled back: the committed session is left alone.
    expect(capturedParams[0]?.options?.resume).toBeUndefined()
    expect(capturedParams[0]?.options?.resumeSessionAt).toBeUndefined()
  })

  it("keeps a per-request fork signal's undo when it loses the same race (#870)", async () => {
    // The protocol-level declaration exists because pi cannot mark its own side
    // calls, so an undo shape there is an accident of arrival order. A fork
    // source is the opposite: that caller named the boundary itself, so its
    // rollback is deliberate and must still be honoured after losing a race.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const sessionId = `omp-fork-${crypto.randomUUID()}`
    const committed = [
      { role: "user", content: "start the task" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "tool result for step 12" },
    ]
    const lease = await processSessionTurns.acquire(`session:${sessionId}`)
    const incoming = [...committed.slice(0, 2), { role: "user", content: "extract memory at this fork boundary" }]
    const arrival = observeTurnArrival(sessionId)
    const forkP = app.fetch(piRequest(incoming, sessionId, {
      "x-meridian-source": "fork-memory-extract",
    }))
    try { await arrival.arrived } finally { arrival.restore() }

    // Same admission boundary as the unmarked side call; no timing sleep.
    await storeSharedSession(
      sessionId,
      "winner-sdk",
      committed.length,
      computeLineageHash(committed),
      computeMessageHashes(committed),
      ["winner-uuid-1", "winner-uuid-2", "winner-uuid-3"],
    )
    // Ensure this fixture actually reaches the undo path under current proofs.
    const winner = readSessionStoreSnapshot()[sessionId]
    if (!winner?.lineageHash) throw new Error("Expected a verifiable winner mapping")
    expect(verifyLineage({ ...winner, lineageHash: winner.lineageHash, lastAccess: 0 }, incoming).type).toBe("undo")
    lease.markCommitted(sessionId)
    lease.release()

    const forkControl = await waitForControl(0)
    forkControl.release()
    expect((await forkP).status).toBe(200)
    expect(capturedParams[0]?.options?.resume).toBe("winner-sdk")
    expect(capturedParams[0]?.options?.resumeSessionAt).toBe("winner-uuid-2")
  })

  it("replays a synthesized-key loser instead of rewinding the session it lost to", async () => {
    // A generic OpenAI client owns its tool loop and sends no session header,
    // so Meridian derives one from the loop's first tool-call id. A later round
    // and an earlier one can still collide on it: the earlier body is a prefix
    // of what the committed round stored, so it reads as an undo. That shape is
    // an accident of arrival order — the client named no boundary — so
    // honouring it would rewind the session the later round just committed. The
    // synthesized-key proof (x-meridian-internal-hop; see the spoof test above)
    // earns the same soft reclassification a protocol that runs concurrent
    // turns per key already gets.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const call = { id: "call_race_1", type: "function", function: { name: "bash", arguments: "{}" } }
    const winner = [
      { role: "user", content: "start the task" },
      { role: "assistant", content: null, tool_calls: [call] },
      { role: "tool", tool_call_id: "call_race_1", content: "winner result" },
    ]
    const loser = [
      ...winner.slice(0, 2),
      { role: "tool", tool_call_id: "call_race_1", content: "earlier attempt, arrived late" },
    ]
    const derivedKey = deriveToolLoopSessionId({ messages: winner })
    expect(derivedKey).toBeDefined()
    // Same key, so the two rounds share one session and one turn lease; only the
    // final message differs, which is the undo shape.
    expect(deriveToolLoopSessionId({ messages: loser })).toBe(derivedKey!)

    // The lineage the inner hop will compare against: the OpenAI bodies
    // translated to Anthropic and canonicalized by the adapter the internal hop
    // selects. The loser shares the first two messages and rewrites the last.
    const committed = openAiAdapter.canonicalizeMessagesForLineage!(
      translateOpenAiToAnthropic({ messages: winner } as never, { preserveConversationHistory: true })!.messages,
    )
    const incoming = openAiAdapter.canonicalizeMessagesForLineage!(
      translateOpenAiToAnthropic({ messages: loser } as never, { preserveConversationHistory: true })!.messages,
    )

    const lease = await processSessionTurns.acquire(`session:${derivedKey}`)
    const arrival = observeTurnArrival(derivedKey!)
    const loserP = app.fetch(chatRequest(loser))
    try { await arrival.arrived } finally { arrival.restore() }

    // The round this request lost to has committed; its body reads as an undo.
    await storeSharedSession(
      derivedKey!,
      "winner-sdk",
      committed.length,
      computeLineageHash(committed),
      computeMessageHashes(committed),
      ["winner-uuid-1", "winner-uuid-2", "winner-uuid-3"],
    )
    const winnerStored = readSessionStoreSnapshot()[derivedKey!]
    if (!winnerStored?.lineageHash) throw new Error("Expected a verifiable winner mapping")
    expect(verifyLineage({ ...winnerStored, lineageHash: winnerStored.lineageHash, lastAccess: 0 }, incoming).type).toBe("undo")
    lease.markCommitted(derivedKey!)
    lease.release()

    const loserControl = await waitForControl(0)
    loserControl.release()
    expect((await loserP).status).toBe(200)
    // Neither resumed nor rolled back: the committed session is left alone, and
    // the loser replays its own body instead of being refused or rewinding.
    expect(capturedParams[0]?.options?.resume).toBeUndefined()
    expect(capturedParams[0]?.options?.resumeSessionAt).toBeUndefined()
    expect(telemetryStore.getRecent().filter(m => m.error === "session_turn_conflict")).toHaveLength(0)
  })

  it("does not refuse a turn because a DIFFERENT profile advanced the same session id", async () => {
    // One client session id backs an independent conversation per profile, each
    // with its own cache scope. A commit under "work" says nothing about the
    // lineage a queued "personal" request carries, so it must not refuse it.
    const app = createProxyServer({
      port: 0,
      host: "127.0.0.1",
      silent: true,
      profiles: [
        { id: "work", claudeConfigDir: "/tmp/meridian-test-turn-work" },
        { id: "personal", claudeConfigDir: "/tmp/meridian-test-turn-personal" },
      ],
      defaultProfile: "work",
    }).app
    const messages = [{ role: "user", content: "same request" }]
    const firstP = app.fetch(request(messages, "cross-profile", false, { "x-meridian-profile": "work" }))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(request(messages, "cross-profile", false, { "x-meridian-profile": "personal" }))

    // Still serialized — they share one client session id.
    await Bun.sleep(10)
    expect(queryCalls).toBe(1)

    firstControl.release()
    expect((await firstP).status).toBe(200)

    const secondControl = await waitForControl(1)
    secondControl.release()
    expect((await secondP).status).toBe(200)
    expect(queryCalls).toBe(2)
  })

  it("rejects a stale turn when a hot priority profile appears after the arrival snapshot", async () => {
    process.env.MERIDIAN_ROUTING = "priority"
    const profiles = [
      { id: "work", claudeConfigDir: "/tmp/meridian-test-hot-work" },
    ]
    const app = createProxyServer({
      port: 0,
      host: "127.0.0.1",
      silent: true,
      profiles,
      defaultProfile: "work",
    }).app
    const sessionId = `hot-profile-${crypto.randomUUID()}`
    // An unrelated earlier mapping on work, visible at arrival, so the
    // conversation is restored there and fails over to hot.
    await storeSharedSession(`work:${sessionId}`, "work-earlier-sdk", 2, "work-lineage", ["old-c", "old-d"])
    // If the guard regresses, let an unexpected hot SDK attempt complete so
    // the HTTP assertion fails rather than leaving that attempt blocked.
    heldAttempts = []
    const abort = new AbortController()
    const lease = await processSessionTurns.acquire(`session:${sessionId}`)
    const arrival = observeTurnArrival(sessionId)
    const pending = Promise.resolve(app.fetch(request(
      [{ role: "user", content: "stale body" }], sessionId, false, {}, abort.signal,
    )))
    try {
      // Registration is synchronous with the arrival snapshot. Install the
      // newer generation while the request is still queued behind the lease.
      await within(arrival.arrived, "the stale turn to enter the session queue")
      expect(queryCalls).toBe(0)
      profiles.push({ id: "hot", claudeConfigDir: "/tmp/meridian-test-hot-new" })
      // Older than work's mapping, so the restore still picks work.
      const clock = spyOn(Date, "now").mockReturnValue(Date.now() - 60 * 60_000)
      try {
        await storeSharedSession(`hot:${sessionId}`, "hot-existing-sdk", 2, "hot-lineage", ["old-a", "old-b"])
      } finally {
        clock.mockRestore()
      }
      rateLimitWorkQueries = true
      lease.release()

      const response = await within(pending, "the stale turn to be rejected")
      expect(response.status).toBe(400)
      expect((await response.json() as { error?: { message?: string } }).error?.message)
        .toContain("advanced while the request was waiting")
      expect(capturedParams.length).toBeGreaterThan(0)
      expect(capturedParams.every((params) =>
        params.options?.env?.CLAUDE_CONFIG_DIR?.includes("hot-work") === true
      )).toBe(true)
      expect(readSessionStoreSnapshot()[`hot:${sessionId}`]?.claudeSessionId).toBe("hot-existing-sdk")
    } finally {
      arrival.restore()
      abort.abort()
      lease.release()
      await Promise.allSettled([pending])
    }
  }, 10_000)

  it("lets a declared concurrent flow replay instead of refusing it", async () => {
    // fork-/subagent- sources knowingly run parallel turns under one session
    // key; a reclassification is their normal cost. Refusing them would break
    // flows that worked before turn coordination existed.
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const messages = [{ role: "user", content: "same request" }]
    const sessionId = "declared-flow"
    const abort = new AbortController()
    const firstControl = deferredAttempt()
    heldAttempts = [firstControl]
    const firstP = Promise.resolve(app.fetch(request(messages, sessionId, false, {}, abort.signal)))
    let secondP: Promise<Response> | undefined
    try {
      await within(firstControl.started, "the winning SDK attempt to start")
      const arrival = observeTurnArrival(sessionId)
      try {
        secondP = Promise.resolve(app.fetch(request(
          messages, sessionId, false, { "x-meridian-source": "subagent-scout" }, abort.signal,
        )))
        await within(arrival.arrived, "the declared flow to enter the session queue")
        expect(queryCalls).toBe(1)
      } finally {
        arrival.restore()
      }

      firstControl.release()
      expect((await within(firstP, "the winner to finish")).status).toBe(200)
      expect((await within(secondP, "the declared flow to finish")).status).toBe(200)
      expect(queryCalls).toBe(2)
      expect(capturedParams[1]?.options?.resume).toBeUndefined()
      expect(capturedParams[1]?.options?.resumeSessionAt).toBeUndefined()
      const replaySessionId = capturedParams[1]?.options?.sessionId
      expect(replaySessionId).toBeDefined()
      expect(replaySessionId).not.toBe(capturedParams[0]?.options?.sessionId)
      expect(readSessionStoreSnapshot()[sessionId]?.claudeSessionId).toBe(replaySessionId)
    } finally {
      abort.abort()
      firstControl.release()
      await Promise.allSettled([firstP, secondP])
    }
  })

  it("lets an OpenCode subagent mode replay instead of refusing it", async () => {
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
    const messages = [{ role: "user", content: "same request" }]
    const firstP = app.fetch(request(messages, "declared-mode"))
    const firstControl = await waitForControl(0)
    const secondP = app.fetch(
      request(messages, "declared-mode", false, { "x-opencode-agent-mode": "subagent" }),
    )

    firstControl.release()
    expect((await firstP).status).toBe(200)

    const secondControl = await waitForControl(1)
    secondControl.release()
    expect((await secondP).status).toBe(200)
    expect(queryCalls).toBe(2)
  })

  it("aborts a wedged turn without releasing its fencing lease early", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    process.env.MERIDIAN_SESSION_TURN_MAX_HOLD_MS = "2000"
    resetProcessSdkSemaphoreForTests()
    const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app

    // This mock intentionally ignores AbortSignal while blocked. The watchdog
    // may request cancellation, but must retain the lease until the SDK attempt
    // actually settles or an older request could overwrite its successor.
    const wedged = await app.fetch(request([{ role: "user", content: "one" }], "wedged", true))
    const wedgedControl = await waitForControl(0)
    const waiterAbort = new AbortController()
    const secondP = app.fetch(request(
      [{ role: "user", content: "two" }],
      "wedged",
      true,
      {},
      waiterAbort.signal,
    ))
    await new Promise((resolve) => setTimeout(resolve, 2100))
    expect(queryCalls).toBe(1)

    // A waiter can still cancel cleanly; it never enters the SDK while the old
    // attempt is unfenced. Settle the mock before cancelling the response body
    // so the test does not intentionally leave background work behind.
    waiterAbort.abort()
    expect((await secondP).status).toBe(499)
    wedgedControl.release()
    await wedged.body?.cancel()
  }, 10_000)

  it("clears the session-turn watchdog timer when a queued waiter cancels before acquiring the lease (#1380)", async () => {
    process.env.MERIDIAN_MAX_CONCURRENT = "2"
    // This checks timer ownership, not filesystem speed. The old 150ms live
    // watchdog could abort the holder during durable I/O before it finished.
    const holdMs = 60_137
    process.env.MERIDIAN_SESSION_TURN_MAX_HOLD_MS = String(holdMs)
    resetProcessSdkSemaphoreForTests()
    const clearTimeoutReal = globalThis.clearTimeout
    // Observe the real timer functions without replacing either implementation.
    const timerObserver = spyOn(globalThis, "setTimeout")
    const clearObserver = spyOn(globalThis, "clearTimeout")
    const watchdogTimers = () => timerObserver.mock.calls.flatMap(([, delay], index) => {
      const result = timerObserver.mock.results[index]
      return delay === holdMs && result?.type === "return" ? [result.value] : []
    })
    const pendingTimers = () => {
      const cleared = new Set<unknown>(clearObserver.mock.calls.map(([timer]) => timer))
      return watchdogTimers().filter(timer => !cleared.has(timer))
    }
    const waiterAbort = new AbortController()
    const responses: Array<Promise<Response>> = []
    let arrival: ReturnType<typeof observeTurnArrival> | undefined
    try {
      const app = createProxyServer({ port: 0, host: "127.0.0.1", silent: true }).app
      const firstP = Promise.resolve(app.fetch(request([{ role: "user", content: "one" }], "cancel-waiter-1380")))
      responses.push(firstP)
      const firstControl = await waitForControl(0)
      expect(pendingTimers()).toHaveLength(1)

      arrival = observeTurnArrival("cancel-waiter-1380")
      const secondP = Promise.resolve(app.fetch(request(
        [{ role: "user", content: "two" }], "cancel-waiter-1380", false, {}, waiterAbort.signal,
      )))
      responses.push(secondP)
      await arrival.arrived
      expect(watchdogTimers()).toHaveLength(2)
      expect(pendingTimers()).toHaveLength(2)
      expect(queryCalls).toBe(1)

      waiterAbort.abort()
      expect((await secondP).status).toBe(499)
      // The cancelled waiter must clear its own timer, even without a lease.
      expect(pendingTimers()).toHaveLength(1)

      firstControl.release()
      expect((await firstP).status).toBe(200)
      expect(pendingTimers()).toHaveLength(0)
      expect(loggedEvents.filter(e => e.event === "session.turn_watchdog_abort")).toEqual([])
    } finally {
      waiterAbort.abort()
      for (const control of controls) control.release()
      await Promise.allSettled(responses)
      arrival?.restore()
      for (const timer of pendingTimers()) Reflect.apply(clearTimeoutReal, globalThis, [timer])
      clearObserver.mockRestore()
      timerObserver.mockRestore()
    }
  })
})

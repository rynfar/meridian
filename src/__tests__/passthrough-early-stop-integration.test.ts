/**
 * Integration tests for the passthrough early stop — full HTTP layer, mocked SDK.
 *
 * The mock counts how many messages the proxy consumes from the SDK stream.
 * Tool turns must close to the client at turn 1 while the proxy invisibly drains
 * the hidden digest through a canonical result; only then is the assistant UUID
 * known durable enough for resumeSessionAt.
 */
import { describe, it, expect, mock, spyOn, beforeAll, beforeEach, afterEach, afterAll } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { progressBody, PROGRESS_WORK } from "./fixtures/claude-code-progress"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assistantMessage, messageStart, textBlockStart, textDelta, toolUseBlockStart, inputJsonDelta, blockStop, messageDelta, messageStop, parseSSE, resolveMockSdkSessionId } from "./helpers"

interface LifecycleResourceSnapshot {
  locator: { sessionId: string }
  state: string
}

let mockMessages: any[] = []
let yieldedCount = 0
let capturedQueryParams: any = null
let capturedQueryParamsAll: any[] = []
let mockTerminalError: Error | undefined
let mockBeforeTerminalError: (() => void | Promise<void>) | undefined
let mockLogObserver: ((event: string, fields?: Record<string, unknown>) => void) | undefined
/** What each PostToolBatch hook returned for a `test_post_tool_batch` step. */
let postToolBatchResults: Array<{ ids: string[]; result: unknown }> = []
/**
 * Per-attempt SDK scripts, consumed one per `query()` call. Retry paths need
 * the second attempt to behave differently from the first; without this every
 * attempt replays the same fixture and a retry is invisible. Empty (the
 * default) leaves `mockMessages` / `mockTerminalError` in charge.
 */
let mockAttemptScripts: Array<{ messages: any[]; terminalError?: Error }> = []
let forkSessionSequence = 0
let mockBaseSessionId = "test-session"
let mockReturnedSessionIdOverride: string | undefined
let mockOmitReturnedSessionId = false
const initialManagedSessionId = () => capturedQueryParamsAll[0]?.options?.sessionId ?? mockBaseSessionId

installSdkMock(() => ({
  query: (params: any) => {
    capturedQueryParams = params
    capturedQueryParamsAll.push(params)
    const script = mockAttemptScripts.length > 0 ? mockAttemptScripts.shift() : undefined
    const terminalError = script ? script.terminalError : mockTerminalError
    const preHook = params?.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
    const returnedSessionId = mockReturnedSessionIdOverride
      ?? resolveMockSdkSessionId(params?.options, mockBaseSessionId)
    return (async function* () {
      let sawSyntheticDeny = false
      let sawResult = false
      const explicitlyHookedIds = new Set<string>()
      for (const msg of script ? script.messages : mockMessages) {
        yieldedCount++
        if (msg?.type === "test_post_tool_batch") {
          const toolCalls = msg.tool_use_ids.map((id: string) => ({ tool_name: "read", tool_input: {}, tool_use_id: id }))
          for (const matcher of params?.options?.hooks?.PostToolBatch ?? []) {
            for (const hook of matcher.hooks) {
              const result = await hook({ hook_event_name: "PostToolBatch", tool_calls: toolCalls }, undefined,
                { signal: new AbortController().signal })
              postToolBatchResults.push({ ids: msg.tool_use_ids, result })
            }
          }
          continue
        }
        if (msg?.type === "test_pre_tool_hook") {
          explicitlyHookedIds.add(msg.tool_use_id)
          if (preHook) {
            await preHook({
              tool_name: msg.tool_name,
              tool_use_id: msg.tool_use_id,
              tool_input: msg.tool_input,
            }, undefined, { signal: new AbortController().signal })
          }
          continue
        }
        const { session_id: _ignoredSessionId, test_skip_pre_tool_hook, ...messageWithoutSessionId } = msg
        const delivered = {
          ...messageWithoutSessionId,
          ...(mockOmitReturnedSessionId ? {} : { session_id: returnedSessionId }),
        }
        if (delivered?.type === "user" && delivered?.message?.content?.some((b: any) => b?.type === "tool_result")) {
          sawSyntheticDeny = true
        }
        if (delivered?.type === "result") sawResult = true
        yield delivered
        if (preHook && !test_skip_pre_tool_hook && delivered?.type === "assistant" && Array.isArray(delivered?.message?.content)) {
          for (const block of delivered.message.content) {
            // Explicit timing fixtures already invoked this hook before metadata.
            if (block?.type !== "tool_use" || explicitlyHookedIds.has(block.id)) continue
            void Promise.resolve(preHook({
              tool_name: block.name,
              tool_use_id: block.id,
              tool_input: block.input,
            }, undefined, { signal: new AbortController().signal }))
          }
        }
      }
      if (terminalError) {
        await mockBeforeTerminalError?.()
        throw terminalError
      }
      // Real SDK queries terminate with a result, and that boundary is the only
      // persistence acknowledgement the live PTY transport gave us. Most test
      // fixtures predate that distinction, so synthesize the canonical result
      // after tool-deny flows unless a fixture provided one explicitly.
      if (sawSyntheticDeny && !sawResult) {
        yieldedCount++
        yield {
          type: "result",
          subtype: "success",
          is_error: false,
          ...(mockOmitReturnedSessionId ? {} : { session_id: returnedSessionId }),
        }
      }
    })()
  },
  createSdkMcpServer: () => ({
    type: "sdk",
    name: "test",
    instance: { tool: () => {}, registerTool: () => ({}) },
  }),
  tool: () => ({}),
}), "passthrough-early-stop-integration.test.ts")

installLoggerMock(() => ({
  claudeLog: (event: string, fields?: Record<string, unknown>) => { mockLogObserver?.(event, fields) },
  withClaudeLogContext: (_ctx: any, fn: any) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: { tool: () => {}, registerTool: () => ({}) } }),
}))

const { createProxyServer } = await import("../proxy/server")
const { clearSessionCache } = await import("../proxy/session/cache")
const { evictSharedSession, lookupSharedSession, readSessionStoreSnapshot, storeSharedSession, setSessionStoreDir } = await import("../proxy/sessionStore")
const { diagnosticLog, telemetryStore } = await import("../telemetry")

function userDenyMessage(toolUseId: string) {
  return {
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, content: "forwarded to client", is_error: true }],
    },
    parent_tool_use_id: null,
    uuid: crypto.randomUUID(),
    session_id: "test-session",
  }
}

function unavailableToolMessage(toolUseId: string, name: string) {
  return {
    ...userDenyMessage(toolUseId),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId,
        content: `<tool_use_error>Error: No such tool available: ${name}</tool_use_error>`, is_error: true }],
    },
  }
}

const TEST_RUN_ID = crypto.randomUUID()
const TEST_SESSION_DIR = mkdtempSync(join(tmpdir(), "meridian-early-stop-"))

const READ_TOOL = {
  name: "read",
  description: "Read a file",
  input_schema: { type: "object", properties: { file_path: { type: "string" } }, required: ["file_path"] },
}

const usedSessionKeys = new Set<string>()

async function waitForLifecycleState(sessionId: string, state: string): Promise<void> {
  const deadline = Date.now() + 1_000
  while (Date.now() < deadline) {
    const sidecar = JSON.parse(readFileSync(join(TEST_SESSION_DIR, "session-gc.json"), "utf8"))
    const resource = Object.values(sidecar.resources as Record<string, LifecycleResourceSnapshot>)
      .find((candidate) => candidate.locator.sessionId === sessionId)
    if (resource?.state === state) return
    await Bun.sleep(10)
  }
  throw new Error(`lifecycle resource ${sessionId} did not reach ${state}`)
}

async function post(app: any, body: any, sessionHeader = "es-session", extraHeaders: Record<string, string> = {}) {
  const sessionKey = `${sessionHeader}-${TEST_RUN_ID}`
  usedSessionKeys.add(sessionKey)
  return app.fetch(new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": "dummy",
      "x-opencode-session": sessionKey,
      "user-agent": "opencode/1.0.0",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  }))
}

async function readNaturallyClosedStream(response: Response): Promise<string> {
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let timedOut = false
  const deadline = setTimeout(() => {
    timedOut = true
    void reader.cancel("recovery did not terminate")
  }, 2_000)
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      chunks.push(chunk.value)
    }
  } finally {
    clearTimeout(deadline)
    reader.releaseLock()
  }
  expect(timedOut).toBe(false)
  return Buffer.concat(chunks).toString()
}

/** Live Claude Code request: session identity in metadata.user_id, claude-cli
 * UA, and no x-opencode-session header. */
async function postClaudeCode(app: any, body: any, sessionId: string, extraHeaders: Record<string, string> = {}) {
  usedSessionKeys.add(sessionId)
  return app.fetch(new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": "dummy",
      "user-agent": "claude-cli/2.1.259",
      ...extraHeaders,
    },
    body: JSON.stringify({
      metadata: { user_id: JSON.stringify({ session_id: sessionId }) },
      ...body,
    }),
  }))
}

describe("Integration: passthrough early stop", () => {
  let app: any
  let savedPassthrough: string | undefined
  let savedEarlyStop: string | undefined
  let savedUncapturedRecovery: string | undefined

  beforeAll(() => {
    setSessionStoreDir(TEST_SESSION_DIR)
    const { app: a } = createProxyServer({ port: 0, host: "127.0.0.1" })
    app = a
  })

  afterAll(() => {
    setSessionStoreDir(null)
    rmSync(TEST_SESSION_DIR, { recursive: true, force: true })
  })

  beforeEach(() => {
    savedPassthrough = process.env.MERIDIAN_PASSTHROUGH
    savedEarlyStop = process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP
    savedUncapturedRecovery = process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    process.env.MERIDIAN_PASSTHROUGH = "1"
    delete process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP
    mockMessages = []
    yieldedCount = 0
    capturedQueryParams = null
    capturedQueryParamsAll = []
    mockTerminalError = undefined
    mockBeforeTerminalError = undefined
    mockLogObserver = undefined
    postToolBatchResults = []
    mockAttemptScripts = []
    forkSessionSequence = 0
    mockBaseSessionId = `test-session-${crypto.randomUUID()}`
    mockReturnedSessionIdOverride = undefined
    mockOmitReturnedSessionId = false
  })

  afterEach(async () => {
    for (const key of usedSessionKeys) evictSharedSession(key)
    usedSessionKeys.clear()
    await clearSessionCache()
    if (savedPassthrough !== undefined) process.env.MERIDIAN_PASSTHROUGH = savedPassthrough
    else delete process.env.MERIDIAN_PASSTHROUGH
    if (savedEarlyStop !== undefined) process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP = savedEarlyStop
    else delete process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP
    if (savedUncapturedRecovery !== undefined) process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = savedUncapturedRecovery
    else delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
  })

  it("replays and replaces a legacy user-denial boundary without a false conflict", async () => {
    const sessionHeader = "es-legacy-upgrade"
    const sessionKey = `${sessionHeader}-${TEST_RUN_ID}`
    usedSessionKeys.add(sessionKey)
    const now = Date.now()
    writeFileSync(join(TEST_SESSION_DIR, "sessions.json"), JSON.stringify({
      [sessionKey]: {
        claudeSessionId: "legacy-sdk-session",
        revision: 1,
        createdAt: now,
        lastUsedAt: now,
        messageCount: 1,
        lineageHash: "legacy-lineage",
        passthroughResumeUuid: "legacy-user-denial-uuid",
      },
    }))
    mockMessages = [assistantMessage([{ type: "text", text: "fresh replay" }])]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      messages: [{ role: "user", content: "continue after upgrade" }],
    }, sessionHeader)
    expect(response.status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe(initialManagedSessionId())
  })

  it("non-stream: drains the hidden digest to a canonical result without leaking it", async () => {
    const hiddenDigest = assistantMessage([{ type: "text", text: "TURN2_GARBAGE_DIGEST" }])
    hiddenDigest.message.stop_reason = "end_turn"
    mockMessages = [
      assistantMessage([
        { type: "text", text: "Reading the file." },
        { type: "tool_use", id: "tu1", name: "read", input: { file_path: "/etc/hostname" } },
      ]),
      userDenyMessage("tu1"),
      hiddenDigest,
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read /etc/hostname" }],
    })

    const body = await response.json() as any
    expect(response.status).toBe(200)
    // The hidden digest ends normally, but must not overwrite turn 1's wire contract.
    expect(body.stop_reason).toBe("tool_use")
    const types = body.content.map((b: any) => b.type)
    expect(types).toContain("tool_use")
    expect(JSON.stringify(body.content)).not.toContain("TURN2_GARBAGE_DIGEST")
    // Turn 1 + deny + hidden digest + canonical result were consumed.
    expect(yieldedCount).toBe(4)
    expect(capturedQueryParams.options.abortController?.signal?.aborted ?? false).toBe(false)
  })

  it("non-stream: the early-stopped session is stored and the next turn resumes it", async () => {
    mockMessages = [
      assistantMessage([{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }]),
      userDenyMessage("tu1"),
    ]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    }, "es-resume")
    expect(first.status).toBe(200)

    // Client executed the tool; extended conversation comes back.
    mockMessages = [assistantMessage([{ type: "text", text: "the file says hi" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x" },
        { role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "hi" }] },
      ],
    }, "es-resume")
    expect(second.status).toBe(200)
    // Resume proof: the SDK was invoked with the stored session id.
    expect(capturedQueryParams.options.resume).toBe(initialManagedSessionId())
  })

  it("non-stream: resumes at the assistant tool-use boundary with structured real results", async () => {
    const assistantToolTurn = assistantMessage([
      { type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } },
    ])
    const assistantForkUuid = assistantToolTurn.uuid
    const syntheticDeny = userDenyMessage("tu1")
    mockMessages = [assistantToolTurn, syntheticDeny]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    }, "es-assistant-boundary")
    expect(first.status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "the file says hi" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x" },
        { role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "hi" }] },
      ],
    }, "es-assistant-boundary")
    expect(second.status).toBe(200)

    // resumeSessionAt only accepts SDKAssistantMessage UUIDs. The synthetic
    // user denial is a discarded side branch, not the canonical checkpoint.
    expect(capturedQueryParams.options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParams.options.resumeSessionAt).toBe(assistantForkUuid)
    expect(capturedQueryParams.options.resumeSessionAt).not.toBe(syntheticDeny.uuid)
    // The fork makes this rewind durable, replacing the persisted synthetic
    // denial tail with the client's real result in the new transcript.
    expect(capturedQueryParams.options.forkSession).toBe(true)

    const promptMessages: any[] = []
    for await (const message of capturedQueryParams.prompt) promptMessages.push(message)
    expect(promptMessages).toHaveLength(1)
    expect(promptMessages[0].type).toBe("user")
    expect(promptMessages[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "tu1", content: "hi" },
    ])
  })

  for (const fails of [false, true]) {
    it(`keeps the pending tool checkpoint for the next turn after a ${fails ? "failing" : "successful"} progress caption`, async () => {
      const sessionId = `progress-checkpoint-${crypto.randomUUID()}`
      const agentId = "checkpoint-agent"
      const key = `${sessionId}:agent:${agentId}`
      usedSessionKeys.add(key)
      const headers = { "x-claude-code-agent-id": agentId }
      const body = progressBody(sessionId)
      const toolTurn = assistantMessage([
        { type: "tool_use", id: "read-1", name: "Read", input: { file_path: "alpha.txt" } },
      ])
      mockMessages = [toolTurn, userDenyMessage("read-1")]
      const first = await postClaudeCode(app, { ...body, stream: false, messages: PROGRESS_WORK.slice(0, 1) }, sessionId, headers)
      expect(first.status).toBe(200)
      const published = lookupSharedSession(key)
      expect(published?.passthroughToolCallIds).toEqual(["read-1"])
      expect(published?.passthroughToolCallAssistantUuid).toBe(toolTurn.uuid)

      mockMessages = fails ? [] : [assistantMessage([{ type: "text", text: "Reading alpha.txt" }])]
      mockTerminalError = fails ? new Error("No conversation found with session ID") : undefined
      const summary = await postClaudeCode(app, body, sessionId, headers)
      const wire = await summary.text()
      expect(wire).toContain(fails ? "event: error" : "message_stop")
      expect(capturedQueryParams.options.resume).toBeUndefined()
      expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
      expect(lookupSharedSession(key)).toEqual(published)

      mockTerminalError = undefined
      mockMessages = [assistantMessage([{ type: "text", text: "ALPHA" }])]
      const next = await postClaudeCode(app, { ...body, stream: false, messages: PROGRESS_WORK }, sessionId, headers)
      expect(next.status).toBe(200)
      expect(capturedQueryParams.options.resume).toBe(published?.claudeSessionId)
      expect(capturedQueryParams.options.resumeSessionAt).toBe(toolTurn.uuid)
    })
  }

  it("non-stream: replays changed earlier history even when pending tool IDs match", async () => {
    const assistantToolTurn = assistantMessage([
      { type: "tool_use", id: "tu-envelope", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [assistantToolTurn, userDenyMessage("tu-envelope")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    }, "es-envelope-drift")).status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "done" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: [{ type: "text", text: "inserted volatile prefix" }] },
        { role: "user", content: [{ type: "text", text: "volatile envelope changed" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-envelope", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-envelope", content: "hi" }] },
      ],
    }, "es-envelope-drift")
    expect(second.status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(typeof capturedQueryParams.prompt).toBe("string")
    expect(capturedQueryParams.prompt).toContain("inserted volatile prefix")
    expect(capturedQueryParams.prompt).toContain("volatile envelope changed")
    expect(capturedQueryParams.prompt).toContain("hi")
  })

  it("non-stream: keeps the checkpoint when queued user text follows tool results", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "queued-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("queued-tool")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    }, "es-queued-user")).status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "the file says X" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "queued-tool", content: "X" }] },
        { role: "user", content: "also summarize it" },
      ],
    }, "es-queued-user")).status).toBe(200)

    const resumed = capturedQueryParamsAll[1]
    expect(resumed.options.resume).toBe(initialManagedSessionId())
    expect(resumed.options.resumeSessionAt).toBe(toolTurn.uuid)
    const promptMessages: any[] = []
    for await (const message of resumed.prompt) promptMessages.push(message)
    expect(promptMessages).toHaveLength(1)
    expect(promptMessages[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "queued-tool", content: "X" },
      { type: "text", text: "also summarize it" },
    ])
  })

  it("stream: keeps the checkpoint when queued user text follows tool results", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "queued-stream-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_queued_stream"),
      toolUseBlockStart(0, "read", "queued-stream-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("queued-stream-tool"),
    ]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    }, "es-queued-stream-user")
    expect(first.status).toBe(200)
    await first.text()

    mockMessages = [
      messageStart("msg_queued_stream_reply"),
      textBlockStart(0),
      textDelta(0, "the file says X"),
      blockStop(0),
      messageDelta("end_turn"),
      messageStop(),
      assistantMessage([{ type: "text", text: "the file says X" }]),
    ]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "queued-stream-tool", content: "X" }] },
        { role: "user", content: "also summarize it" },
      ],
    }, "es-queued-stream-user")
    expect(second.status).toBe(200)
    await second.text()

    const resumed = capturedQueryParamsAll[1]
    expect(resumed.options.resume).toBe(initialManagedSessionId())
    expect(resumed.options.resumeSessionAt).toBe(toolTurn.uuid)
    const promptMessages: any[] = []
    for await (const message of resumed.prompt) promptMessages.push(message)
    expect(promptMessages).toHaveLength(1)
    expect(promptMessages[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "queued-stream-tool", content: "X" },
      { type: "text", text: "also summarize it" },
    ])
  })

  it("non-stream: forks every repeated checkpoint resume so delivered results replace deny tails", async () => {
    const firstToolTurn = assistantMessage([
      { type: "tool_use", id: "tu-round-1", name: "read", input: { file_path: "a" } },
    ])
    mockMessages = [firstToolTurn, userDenyMessage("tu-round-1")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a" }],
    }, "es-repeated-boundary")).status).toBe(200)

    const secondToolTurn = assistantMessage([
      { type: "tool_use", id: "tu-round-2", name: "read", input: { file_path: "b" } },
    ])
    mockMessages = [secondToolTurn, userDenyMessage("tu-round-2")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a" },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-round-1", name: "read", input: { file_path: "a" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-round-1", content: "A" }] },
      ],
    }, "es-repeated-boundary")).status).toBe(200)
    const secondQuery = capturedQueryParamsAll[1]
    expect(secondQuery.options.resume).toBe(initialManagedSessionId())
    expect(secondQuery.options.resumeSessionAt).toBe(firstToolTurn.uuid)
    // resumeSessionAt alone rewinds only for this query. The source transcript
    // still ends in the persisted PreToolUse denial, so a later resume from the
    // newly produced assistant UUID serializes that marker in place of result A.
    // Forking makes the rewind durable: the new transcript appends result A and
    // subsequent assistant turns descend from the real client result.
    expect(secondQuery.options.forkSession).toBe(true)
    expect(secondQuery.options.sessionId).toMatch(/^[0-9a-f-]{36}$/)
    const storedSecond = lookupSharedSession(`es-repeated-boundary-${TEST_RUN_ID}`)
    expect(storedSecond?.claudeSessionId).toBe(secondQuery.options.sessionId)
    expect(storedSecond?.previousClaudeSessionId).toBe(initialManagedSessionId())
    expect(storedSecond?.currentTranscript?.sessionId).toBe(secondQuery.options.sessionId)
    expect(storedSecond?.previousTranscript?.sessionId).toBe(initialManagedSessionId())
    const secondSidecar = JSON.parse(readFileSync(join(TEST_SESSION_DIR, "session-gc.json"), "utf8"))
    const targetResource = Object.values(secondSidecar.resources as Record<string, any>)
      .find((resource) => resource.locator.sessionId === secondQuery.options.sessionId)
    expect(targetResource?.state).toBe("live")
    const secondPrompt: any[] = []
    for await (const message of secondQuery.prompt) secondPrompt.push(message)
    expect(secondPrompt[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "tu-round-1", content: "A" },
    ])

    const thirdToolTurn = assistantMessage([
      { type: "tool_use", id: "tu-round-3", name: "read", input: { file_path: "c" } },
    ])
    mockMessages = [thirdToolTurn, userDenyMessage("tu-round-3")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a" },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-round-1", name: "read", input: { file_path: "a" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-round-1", content: "A" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-round-2", name: "read", input: { file_path: "b" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-round-2", content: "B" }] },
      ],
    }, "es-repeated-boundary")).status).toBe(200)
    const thirdQuery = capturedQueryParamsAll[2]
    expect(thirdQuery.options.resume).toBe(secondQuery.options.sessionId)
    expect(thirdQuery.options.resumeSessionAt).toBe(secondToolTurn.uuid)
    // Every tool boundary has its own synthetic denial tail. Repeating the fork
    // is what keeps result B durable as the chain grows beyond three resumes.
    expect(thirdQuery.options.forkSession).toBe(true)
    expect(thirdQuery.options.sessionId).not.toBe(secondQuery.options.sessionId)
    const thirdPrompt: any[] = []
    for await (const message of thirdQuery.prompt) thirdPrompt.push(message)
    expect(thirdPrompt[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "tu-round-2", content: "B" },
    ])

    mockMessages = [assistantMessage([{ type: "text", text: "done" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a" },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-round-1", name: "read", input: { file_path: "a" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-round-1", content: "A" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-round-2", name: "read", input: { file_path: "b" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-round-2", content: "B" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "tu-round-3", name: "read", input: { file_path: "c" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-round-3", content: "C" }] },
      ],
    }, "es-repeated-boundary")).status).toBe(200)
    const fourthQuery = capturedQueryParamsAll[3]
    expect(fourthQuery.options.resume).toBe(thirdQuery.options.sessionId)
    expect(fourthQuery.options.resumeSessionAt).toBe(thirdToolTurn.uuid)
    expect(fourthQuery.options.forkSession).toBe(true)
    const fourthPrompt: any[] = []
    for await (const message of fourthQuery.prompt) fourthPrompt.push(message)
    expect(fourthPrompt[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "tu-round-3", content: "C" },
    ])
  })


  it("non-stream: rejects a fresh SDK session ID contradiction and retires both identities", async () => {
    const wrongSessionId = `wrong-fresh-${crypto.randomUUID()}`
    mockReturnedSessionIdOverride = wrongSessionId
    mockMessages = [assistantMessage([{ type: "text", text: "must not publish" }])]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      messages: [{ role: "user", content: "fresh id mismatch" }],
    }, "es-fresh-id-mismatch")
    expect(response.status).toBe(500)
    expect(await response.text()).toContain("Managed SDK fork returned")

    const targetId = capturedQueryParamsAll[0]?.options?.sessionId
    expect(targetId).toMatch(/^[0-9a-f-]{36}$/)
    expect(lookupSharedSession(`es-fresh-id-mismatch-${TEST_RUN_ID}`)).toBeUndefined()
    const sidecar = JSON.parse(readFileSync(join(TEST_SESSION_DIR, "session-gc.json"), "utf8"))
    const resources = Object.values(sidecar.resources as Record<string, LifecycleResourceSnapshot>)
    expect(resources.find((resource) => resource.locator.sessionId === targetId)?.state).toBe("retired")
    expect(resources.find((resource) => resource.locator.sessionId === wrongSessionId)?.state).toBe("retired")
  })

  it("stream: rejects a fresh SDK session ID contradiction without publishing it", async () => {
    const wrongSessionId = `wrong-fresh-stream-${crypto.randomUUID()}`
    mockReturnedSessionIdOverride = wrongSessionId
    mockMessages = [assistantMessage([{ type: "text", text: "must not publish" }])]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      messages: [{ role: "user", content: "fresh stream id mismatch" }],
    }, "es-fresh-stream-id-mismatch")
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain("event: error")
    expect(body).not.toContain("must not publish")
    expect(lookupSharedSession(`es-fresh-stream-id-mismatch-${TEST_RUN_ID}`)).toBeUndefined()

    const targetId = capturedQueryParamsAll[0]?.options?.sessionId
    await waitForLifecycleState(targetId, "retired")
    const sidecar = JSON.parse(readFileSync(join(TEST_SESSION_DIR, "session-gc.json"), "utf8"))
    const resources = Object.values(sidecar.resources as Record<string, LifecycleResourceSnapshot>)
    expect(resources.find((resource) => resource.locator.sessionId === targetId)?.state).toBe("retired")
    expect(resources.find((resource) => resource.locator.sessionId === wrongSessionId)?.state).toBe("retired")
  })

  it("stream: correlates a generic error with the fresh upstream session ID", async () => {
    const requestId = `fresh-stream-error-request-${TEST_RUN_ID}`
    telemetryStore.clear()
    diagnosticLog.clear()
    mockMessages = [messageStart("msg_fresh_stream_error")]
    mockTerminalError = new Error("Claude Code process exited with code 1")

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      messages: [{ role: "user", content: "fresh stream error correlation" }],
    }, "es-fresh-stream-error", { "x-request-id": requestId })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain("event: error")
    const freshSessionId = capturedQueryParamsAll[0]?.options?.sessionId
    expect(freshSessionId).toBeDefined()

    const log = diagnosticLog.getRecent({ limit: 200 })
      .find((entry) => entry.requestId === requestId && entry.level === "error")
    expect(log).toBeDefined()
    expect(log!.message).toContain(`session=${freshSessionId.slice(0, 8)}`)

    const row = telemetryStore.getRecent({ limit: 200 })
      .find((entry) => entry.requestId === requestId)
    expect(row).toBeDefined()
    expect(row!.sdkSessionId).toBe(freshSessionId)
  })

  it("non-stream: rejects an SDK fork ID mismatch without advancing the shared mapping", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "tu-id-mismatch", name: "read", input: { file_path: "a" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("tu-id-mismatch")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read for mismatch" }],
    }, "es-managed-id-mismatch")).status).toBe(200)

    // Keep 503 inside the opaque ID so this also proves error classification
    // does not mistake random UUID digits for an HTTP overload response.
    const wrongSessionId = "wrong-00000000-0000-4503-8000-000000000000"
    mockReturnedSessionIdOverride = wrongSessionId
    mockMessages = [assistantMessage([{ type: "text", text: "must not publish" }])]
    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read for mismatch" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "tu-id-mismatch", content: "A" },
        ] },
      ],
    }, "es-managed-id-mismatch")
    expect(response.status).toBe(500)
    expect(await response.text()).toContain("Managed SDK fork returned")

    const managedQuery = capturedQueryParamsAll[1]
    const targetId = managedQuery.options.sessionId
    expect(targetId).toMatch(/^[0-9a-f-]{36}$/)
    const stored = lookupSharedSession(`es-managed-id-mismatch-${TEST_RUN_ID}`)
    expect(stored?.claudeSessionId).toBe(initialManagedSessionId())
    expect(stored?.previousClaudeSessionId).toBeUndefined()
    const sidecar = JSON.parse(readFileSync(join(TEST_SESSION_DIR, "session-gc.json"), "utf8"))
    const resources = Object.values(sidecar.resources as Record<string, LifecycleResourceSnapshot>)
    const target = resources.find((resource) => resource.locator.sessionId === targetId)
    const unexpected = resources.find((resource) => resource.locator.sessionId === wrongSessionId)
    expect(target?.state).toBe("retired")
    expect(unexpected?.state).toBe("retired")
  })

  it("non-stream: rejects a managed fork that completes without a session ID", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "tu-id-missing", name: "read", input: { file_path: "a" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("tu-id-missing")]
    expect((await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false, tools: [READ_TOOL],
      messages: [{ role: "user", content: "read without returned id" }],
    }, "es-managed-id-missing")).status).toBe(200)

    mockOmitReturnedSessionId = true
    mockMessages = [assistantMessage([{ type: "text", text: "must not publish" }])]
    const response = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false, tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read without returned id" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-id-missing", content: "A" }] },
      ],
    }, "es-managed-id-missing")
    expect(response.status).toBe(500)
    expect(await response.text()).toContain("no session ID")
    expect(lookupSharedSession(`es-managed-id-missing-${TEST_RUN_ID}`)?.claudeSessionId).toBe(initialManagedSessionId())
  })

  it("stream: rejects a managed fork that completes without a session ID", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "tu-stream-id-missing", name: "read", input: { file_path: "a" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("tu-stream-id-missing")]
    const first = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [READ_TOOL],
      messages: [{ role: "user", content: "stream read without returned id" }],
    }, "es-stream-managed-id-missing")
    expect(first.status).toBe(200)
    await first.text()

    mockOmitReturnedSessionId = true
    mockMessages = [assistantMessage([{ type: "text", text: "must not publish" }])]
    const response = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [READ_TOOL],
      messages: [
        { role: "user", content: "stream read without returned id" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-stream-id-missing", content: "A" }] },
      ],
    }, "es-stream-managed-id-missing")
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain("must not publish")
    expect(lookupSharedSession(`es-stream-managed-id-missing-${TEST_RUN_ID}`)?.claudeSessionId).toBe(initialManagedSessionId())
    const targetId = capturedQueryParamsAll[1].options.sessionId
    await waitForLifecycleState(targetId, "retired")
    const sidecar = JSON.parse(readFileSync(join(TEST_SESSION_DIR, "session-gc.json"), "utf8"))
    const target = Object.values(sidecar.resources as Record<string, any>)
      .find((resource) => resource.locator.sessionId === targetId)
    expect(target == null || target.state === "retired" || target.state === "tombstoned").toBe(true)
  })

  it("non-stream: falls back to a fresh replay for partial parallel results", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "partial-1", name: "read", input: { file_path: "a" } },
      { type: "tool_use", id: "partial-2", name: "read", input: { file_path: "b" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("partial-1"), userDenyMessage("partial-2")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read both" }],
    }, "es-partial-results")).status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "safe replay" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read both" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "partial-1", content: "A" }] },
      ],
    }, "es-partial-results")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(typeof capturedQueryParams.prompt).toBe("string")
  })

  it("non-stream: preserves queued user text when partial results force a fresh replay", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "partial-queued-1", name: "read", input: { file_path: "a" } },
      { type: "tool_use", id: "partial-queued-2", name: "read", input: { file_path: "b" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("partial-queued-1"), userDenyMessage("partial-queued-2")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read both" }],
    }, "es-partial-queued-results")).status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "safe replay" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read both" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "partial-queued-1", content: "A" }] },
        { role: "user", content: "keep this queued" },
      ],
    }, "es-partial-queued-results")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(typeof capturedQueryParams.prompt).toBe("string")
    expect(capturedQueryParams.prompt).toContain("keep this queued")
  })

  it("non-stream: resumes when complete results are followed by an interrupted assistant turn", async () => {
    // A dropped connection ends a turn after its first streamed block, so the
    // client keeps a partial assistant message after the settled tool results.
    // Replaying the whole history for that would re-read the entire session.
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "settled-1", name: "read", input: { file_path: "a" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("settled-1")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "first instruction only" }],
    }, "es-settled-then-interrupted")).status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "resumed" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "first instruction only" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "settled-1", content: "A" }] },
        { role: "assistant", content: [{ type: "text", text: "partial answer cut by the network" }] },
        { role: "user", content: "are you still there?" },
      ],
    }, "es-settled-then-interrupted")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeDefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(JSON.stringify(capturedQueryParams.prompt)).toContain("are you still there?")
    expect(JSON.stringify(capturedQueryParams.prompt)).not.toContain("first instruction only")
  })

  it("non-stream: replays when a later turn adds an unknown tool result", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "settled-before-mismatch", name: "read", input: { file_path: "a" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("settled-before-mismatch")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a" }],
    }, "es-settled-then-unknown")).status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "safe replay" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "settled-before-mismatch", content: "A" }] },
        { role: "assistant", content: [{ type: "text", text: "partial answer" }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "unknown-later", content: "unexpected" }] },
        { role: "user", content: "continue" },
      ],
    }, "es-settled-then-unknown")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(typeof capturedQueryParams.prompt).toBe("string")
    expect(capturedQueryParams.prompt).toContain("unknown-later")
  })

  it("non-stream: preserves a nested multimodal tool_result wrapper", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "image-result", name: "read", input: { file_path: "image.png" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("image-result")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read image" }],
    }, "es-image-result")).status).toBe(200)

    const nestedImage = {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "aGVsbG8=" },
    }
    mockMessages = [assistantMessage([{ type: "text", text: "I see it" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read image" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "image-result", content: [nestedImage] }] },
      ],
    }, "es-image-result")).status).toBe(200)

    const promptMessages: any[] = []
    for await (const message of capturedQueryParams.prompt) promptMessages.push(message)
    expect(promptMessages[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "image-result", content: [nestedImage] },
    ])
  })

  it("non-stream: drops copied rollback UUIDs after a checkpoint fork", async () => {
    const firstFragment = assistantMessage([
      { type: "tool_use", id: "undo-parallel-1", name: "read", input: { file_path: "a" } },
    ])
    const finalFragment = assistantMessage([
      { type: "tool_use", id: "undo-parallel-2", name: "read", input: { file_path: "b" } },
    ])
    const combinedToolTurn = [...firstFragment.message.content, ...finalFragment.message.content]
    mockMessages = [
      firstFragment,
      finalFragment,
      userDenyMessage("undo-parallel-1"),
      userDenyMessage("undo-parallel-2"),
    ]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read both for undo" }],
    }, "es-parallel-undo")).status).toBe(200)

    const forkOutput = assistantMessage([{ type: "text", text: "both read" }])
    mockMessages = [forkOutput]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read both for undo" },
        { role: "assistant", content: combinedToolTurn },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "undo-parallel-1", content: "A" },
          { type: "tool_result", tool_use_id: "undo-parallel-2", content: "B" },
        ] },
      ],
    }, "es-parallel-undo")).status).toBe(200)
    expect(capturedQueryParams.options.resumeSessionAt).toBe(finalFragment.uuid)
    expect(capturedQueryParams.options.forkSession).toBe(true)
    const forkSessionId = capturedQueryParams.options.sessionId
    expect(forkSessionId).toMatch(/^[0-9a-f-]{36}$/)

    mockMessages = [assistantMessage([{ type: "text", text: "continued" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read both for undo" },
        { role: "assistant", content: combinedToolTurn },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "undo-parallel-1", content: "A" },
          { type: "tool_result", tool_use_id: "undo-parallel-2", content: "B" },
        ] },
        { role: "assistant", content: forkOutput.message.content },
        { role: "user", content: "continue after the fork" },
      ],
    }, "es-parallel-undo")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBe(forkSessionId)
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(capturedQueryParams.options.forkSession).toBe(true)

    const rewrittenBranch = [
      { role: "user", content: "read both for undo" },
      { role: "assistant", content: combinedToolTurn },
      { role: "user", content: "instead, take a different direction" },
      { role: "assistant", content: [{ type: "text", text: "branch draft" }] },
      { role: "user", content: "rewrite this branch" },
    ]
    mockMessages = [assistantMessage([{ type: "text", text: "changed direction" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: rewrittenBranch,
    }, "es-parallel-undo")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(capturedQueryParams.options.forkSession).toBeUndefined()

    // The fresh replay above has the same message count as the cached fork
    // continuation. It must not inherit forkOutput.uuid from the older slot.
    mockMessages = [assistantMessage([{ type: "text", text: "changed again" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        ...rewrittenBranch.slice(0, 4),
        { role: "user", content: "rewrite this branch again" },
      ],
    }, "es-parallel-undo")).status).toBe(200)
    expect(capturedQueryParams.options.resume).toBeUndefined()
    expect(capturedQueryParams.options.resumeSessionAt).toBeUndefined()
    expect(capturedQueryParams.options.forkSession).toBeUndefined()
  })

  it("non-stream: a plain resume with no deny boundary stays bare", async () => {
    // No forwarded tool call, so no deny is persisted and nothing needs
    // discharging — the delta must not grow a preamble on every ordinary turn.
    mockMessages = [assistantMessage([{ type: "text", text: "first answer" }])]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "just talk" }],
    }, "es-no-boundary")
    expect(first.status).toBe(200)

    mockMessages = [assistantMessage([{ type: "text", text: "second answer" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "just talk" },
        { role: "assistant", content: [{ type: "text", text: "first answer" }] },
        { role: "user", content: "and again" },
      ],
    }, "es-no-boundary")
    expect(second.status).toBe(200)
    expect(capturedQueryParams.options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParams.prompt).toBe("and again")
  })

  it("non-stream: waits for ALL parallel denies before stopping", async () => {
    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "tu1", name: "read", input: { file_path: "a" } },
        { type: "tool_use", id: "tu2", name: "grep", input: { pattern: "b" } },
      ]),
      userDenyMessage("tu1"),
      userDenyMessage("tu2"),
      assistantMessage([{ type: "text", text: "TURN2_GARBAGE_DIGEST" }]),
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a and grep b" }],
    })

    const body = await response.json() as any
    expect(response.status).toBe(200)
    // Both tool_use blocks reach the client — the first deny must not cut off tu2.
    const ids = body.content.filter((b: any) => b.type === "tool_use").map((b: any) => b.id)
    expect(ids).toContain("tu1")
    expect(ids).toContain("tu2")
    expect(yieldedCount).toBe(5) // turn1 + two denies + hidden digest + result
  })

  it("non-stream: text-only answers are unaffected (no tool calls, no abort)", async () => {
    mockMessages = [
      assistantMessage([{ type: "text", text: "just an answer" }]),
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "hi" }],
    })

    const body = await response.json() as any
    expect(response.status).toBe(200)
    expect(body.stop_reason).toBe("end_turn")
    expect(body.content[0].text).toBe("just an answer")
    expect(yieldedCount).toBe(1) // fully consumed (only 1 message)
    expect(capturedQueryParams.options.abortController?.signal?.aborted ?? false).toBe(false)
  })

  it("non-stream: a lifted budget stops after the batch holding a call captured for the client, not a dropped repeat (#1367)", async () => {
    mockMessages = [
      messageStart("msg_ns_forwarded_batch"),
      toolUseBlockStart(0, "read", "fb-1"),
      inputJsonDelta(0, '{"file_path":"a"}'),
      blockStop(0),
      messageDelta("tool_use"),
      { type: "test_pre_tool_hook", tool_name: "read", tool_use_id: "fb-1", tool_input: { file_path: "a" } },
      // The same call under a fresh id is an exact repeat: denied, not forwarded.
      { type: "test_pre_tool_hook", tool_name: "read", tool_use_id: "fb-repeat", tool_input: { file_path: "a" } },
      { type: "test_post_tool_batch", tool_use_ids: ["fb-repeat"] },
      { type: "test_post_tool_batch", tool_use_ids: ["fb-1"] },
      assistantMessage([{ type: "tool_use", id: "fb-1", name: "read", input: { file_path: "a" } }]),
      userDenyMessage("fb-1"),
    ]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL, { name: "aux", description: "Deferred fixture tool", input_schema: { type: "object", properties: {} }, defer_loading: true }],
      messages: [{ role: "user", content: "read a" }],
    }, "es-forwarded-batch")
    expect(res.status).toBe(200)
    expect(capturedQueryParams.options.maxTurns).toBe(4)
    expect(postToolBatchResults).toEqual([
      { ids: ["fb-repeat"], result: {} },
      { ids: ["fb-1"], result: { continue: false, stopReason: expect.any(String) } },
    ])
    const body = await res.json() as { content: Array<{ type: string; id?: string }> }
    expect(body.content.filter((block) => block.type === "tool_use").map((block) => block.id)).toEqual(["fb-1"])
  })

  it("kill switch restores the legacy full drain", async () => {
    process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP = "0"
    mockMessages = [
      assistantMessage([{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }]),
      userDenyMessage("tu1"),
      assistantMessage([{ type: "text", text: "digest" }]),
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    })

    expect(response.status).toBe(200)
    expect(yieldedCount).toBe(4) // assistant + deny + digest + canonical result
  })

  it("non-stream: a producer-side digest hook queued before the visible deny is pruned", async () => {
    const visibleTurn = assistantMessage([
      { type: "tool_use", id: "visible-race-tool", name: "read", input: { file_path: "visible" } },
    ])
    const hiddenTurn = assistantMessage([
      { type: "tool_use", id: "hidden-race-tool", name: "read", input: { file_path: "hidden" } },
    ])
    mockMessages = [
      visibleTurn,
      // The producer can start the hidden turn and run its hook before the
      // consumer pulls the already-queued visible deny from the iterator.
      { type: "test_pre_tool_hook", tool_name: "read", tool_use_id: "hidden-race-tool", tool_input: { file_path: "hidden" } },
      userDenyMessage("visible-race-tool"),
      hiddenTurn,
      userDenyMessage("hidden-race-tool"),
    ]

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read visible only" }],
    }, "es-hidden-hook-race")
    const firstBody = await first.json() as any
    expect(first.status).toBe(200)
    expect(firstBody.content.filter((b: any) => b.type === "tool_use").map((b: any) => b.id)).toEqual([
      "visible-race-tool",
    ])

    mockMessages = [assistantMessage([{ type: "text", text: "visible result accepted" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read visible only" },
        { role: "assistant", content: firstBody.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "visible-race-tool", content: "VISIBLE" }] },
      ],
    }, "es-hidden-hook-race")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(visibleTurn.uuid)
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).not.toBe(hiddenTurn.uuid)
  })

  it("hidden non-stream digest UUID does not replace the visible checkpoint", async () => {
    const visibleToolTurn = assistantMessage([
      { type: "tool_use", id: "kill-undo-tool", name: "read", input: { file_path: "x" } },
    ])
    const hiddenDigestTurn = assistantMessage([{ type: "text", text: "hidden digest" }])
    mockMessages = [visibleToolTurn, userDenyMessage("kill-undo-tool"), hiddenDigestTurn]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x for kill-switch undo" }],
    }, "es-kill-switch-undo")).status).toBe(200)

    // The hidden digest is drained internally and never belongs in the
    // client-echoed assistant message.
    const echoedAssistant = [...visibleToolTurn.message.content]
    mockMessages = [assistantMessage([{ type: "text", text: "continued" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x for kill-switch undo" },
        { role: "assistant", content: echoedAssistant },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "kill-undo-tool", content: "X" }] },
      ],
    }, "es-kill-switch-undo")).status).toBe(200)
    expect(capturedQueryParams.options.resumeSessionAt).toBe(visibleToolTurn.uuid)
    expect(capturedQueryParams.options.resumeSessionAt).not.toBe(hiddenDigestTurn.uuid)
    expect(capturedQueryParams.options.forkSession).toBe(true)
  })

  // claude-cli with mid-conversation-system on ends a tool-result delta with a
  // trailing system reminder (assistant[tool_use] -> user[tool_result] ->
  // system[text]); the generic helpers reject role=system and forced a fresh
  // replay. Oh My Pi (adapter pi) produces the same tail when it upgrades a
  // developer-origin note to a mid-conversation system turn, and OpenCode 2
  // for an instruction update. A keyed LiteLLM tool loop can send the same
  // tail. Supported adapters resume and deliver the reminder as user text.
  const reminderCases = [false, true].flatMap(stream =>
    ["claude-code", "pi", "opencode", "passthrough", "crush"].flatMap(adapter =>
      ["unchanged", "revised", "inserted"].flatMap(historyChange =>
        [false, true].map(image => ({ stream, adapter, historyChange, image })))))
  for (const { stream, adapter, historyChange, image } of reminderCases) {
    it(`scopes trailing reminder checkpoint resume to supported adapters (adapter=${adapter}, stream=${stream}, historyChange=${historyChange}, image=${image})`, async () => {
      const sessionId = `cc-delta-${adapter}-${stream}-${historyChange}-${image}-${TEST_RUN_ID}`
      const resultContent = image
        ? [{ type: "text", text: "hi" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "test-image" } }]
        : "hi"
      const headers: Record<string, string> = adapter === "passthrough"
        ? { "user-agent": "litellm/1.108.0", "x-litellm-session-id": sessionId }
        : { "x-meridian-agent": adapter, [adapter === "crush" ? "x-session-id" : "x-opencode-session"]: sessionId }
      const initialSystemText = "You are Claude Code, Anthropic's official CLI for Claude."
      const trailingSystemText = "<system-reminder>Total tokens: 4151</system-reminder>"
      const toolTurn = assistantMessage([
        { type: "tool_use", id: "cc-delta-tu1", name: "read", input: { file_path: "x" } },
      ])

      // Turn 1: initial user turn plus the system prompt as a text block with
      // cache_control — the captured request1 shape.
      mockMessages = [
        messageStart("msg_cc_delta_1"),
        toolUseBlockStart(0, "read", "cc-delta-tu1"),
        inputJsonDelta(0, '{"file_path":"x"}'),
        blockStop(0),
        messageDelta("tool_use"),
        toolTurn,
        userDenyMessage("cc-delta-tu1"),
        assistantMessage([{ type: "text", text: "CC_DELTA_GARBAGE_DIGEST" }]),
      ]
      const first = await postClaudeCode(app, {
        model: "claude-sonnet-4-5",
        max_tokens: 400,
        stream,
        tools: [READ_TOOL],
        messages: [
          { role: "user", content: "read x" },
          { role: "system", content: [{ type: "text", text: initialSystemText, cache_control: { type: "ephemeral" } }] },
        ],
      }, sessionId, headers)
      expect(first.status).toBe(200)
      expect(await first.text()).not.toContain("CC_DELTA_GARBAGE_DIGEST")
      let stored: any
      for (let i = 0; i < 500 && !stored?.passthroughToolCallAssistantUuid; i++) {
        stored = lookupSharedSession(sessionId)
        if (!stored?.passthroughToolCallAssistantUuid) await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(stored?.passthroughToolCallIds).toEqual(["cc-delta-tu1"])
      expect(stored?.passthroughToolCallAssistantUuid).toBe(toolTurn.uuid)

      // Turn 2: same prefix with the SAME system as an equivalent plain string
      // (the representation flip lineage canonicalizes), then the exact live
      // delta: echoed tool_use, real tool_result, trailing system reminder.
      mockMessages = [
        messageStart("msg_cc_delta_2"),
        textBlockStart(0),
        textDelta(0, "the file says hi"),
        blockStop(0),
        messageDelta("end_turn"),
        messageStop(),
        assistantMessage([{ type: "text", text: "the file says hi" }]),
      ]
      const requestId = `cc-delta-turn2-${TEST_RUN_ID}`
      const second = await postClaudeCode(app, {
        model: "claude-sonnet-4-5",
        max_tokens: 400,
        stream,
        tools: [READ_TOOL],
        messages: [
          { role: "user", content: historyChange === "revised" ? "Read the fixture with revised earlier instructions." : "read x" },
          { role: "system", content: initialSystemText },
          ...(historyChange === "inserted" ? [{ role: "user", content: "Inserted instruction before the echoed call." }] : []),
          { role: "assistant", content: [{ type: "tool_use", id: "cc-delta-tu1", name: "read", input: { file_path: "x" } }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "cc-delta-tu1", content: resultContent }] },
          { role: "system", content: [{ type: "text", text: trailingSystemText, cache_control: { type: "ephemeral" } }] },
        ],
      }, sessionId, { ...headers, "x-request-id": requestId })
      expect(second.status).toBe(200)
      const secondBody = await second.text()
      expect(secondBody).toContain(stream ? "message_stop" : "end_turn")
      expect(secondBody).toContain("the file says hi")
      expect(secondBody).not.toContain("CC_DELTA_GARBAGE_DIGEST")

      const optsIn = adapter !== "crush"
      if (!optsIn || historyChange !== "unchanged") {
        expect(capturedQueryParamsAll[1].options.resume).toBeUndefined()
        expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBeUndefined()
        const fresh = capturedQueryParamsAll[1]
        const inputs: unknown[] = []
        if (typeof fresh.prompt === "string") inputs.push(fresh.prompt)
        else for await (const message of fresh.prompt) inputs.push(message)
        const delivered = JSON.stringify(inputs)
        expect(delivered).toContain(trailingSystemText)
        expect(delivered).not.toContain(`[Assistant: ${trailingSystemText}]`)
        expect(delivered).toContain("</conversation_history>")
        if (historyChange === "revised") expect(delivered).toContain("revised earlier instructions")
        if (historyChange === "inserted") expect(delivered).toContain("Inserted instruction before the echoed call.")
        expect(JSON.stringify(fresh.options.systemPrompt)).not.toContain(trailingSystemText)
        return
      }

      // Resumed at the exact assistant checkpoint — not a fresh replay.
      const resumed = capturedQueryParamsAll[1]
      expect(resumed.options.resume).toBe(initialManagedSessionId())
      expect(resumed.options.resumeSessionAt).toBe(toolTurn.uuid)
      expect(resumed.options.forkSession).toBe(true)
      // No fresh-replay framing; the reminder never reaches the SDK system prompt.
      expect(secondBody).not.toContain("conversation_history")
      expect(JSON.stringify(resumed.options.systemPrompt ?? "")).not.toContain(trailingSystemText)
      // SDK prompt is exactly the native tool_result then the reminder as
      // ordinary user text, with cache_control stripped.
      expect(typeof resumed.prompt).not.toBe("string")
      const promptMessages: any[] = []
      for await (const message of resumed.prompt) promptMessages.push(message)
      expect(promptMessages).toHaveLength(1)
      expect(promptMessages[0].message.content).toEqual([
        { type: "tool_result", tool_use_id: "cc-delta-tu1", content: resultContent },
        { type: "text", text: trailingSystemText },
      ])

      let row: any
      for (let i = 0; i < 500 && !row; i++) {
        row = telemetryStore.getRecent({ limit: 200 }).find((m: any) => m.requestId === requestId)
        if (!row) await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(row).toBeDefined()
      expect(row!.adapter).toBe(adapter)
      expect(row!.isResume).toBe(true)
    })
  }

  // NOTE: agent-specific (claude-code). On claude-fable-5-1, claude-cli 2.1.289
  // appends a reminder to the trailing system turn that lives for that one
  // request: the next request carries the turn without it. Hashed into the
  // lineage, it made every tool round after the first replay the conversation
  // (E2E.md, "Claude Code system turns across tool rounds"). The shapes are
  // the captured ones.
  for (const stream of [false, true]) {
    it(`resumes the tool round after a system turn that carried a one-request reminder (stream=${stream})`, async () => {
      const sessionId = `cc-one-request-reminder-${stream}-${TEST_RUN_ID}`
      const headers = { "x-meridian-agent": "claude-code", "x-opencode-session": sessionId }
      const environment = "# Environment\nYou have been invoked in the following environment: ..."
      const batching = "First privately list what you need next; then request every item that doesn't depend on another's result in this one response."
      const tokensLeft = (count: number) => `<total_tokens>${count} tokens left</total_tokens>`
      const trailing = (count: number) => ({ role: "system", content: [
        { type: "text", text: tokensLeft(count), cache_control: { type: "ephemeral" } },
        { type: "text", text: batching },
      ] })
      const call = (id: string) => ({ type: "tool_use", id, name: "read", input: { file_path: id } })
      const toolTurnScript = (id: string, turn: ReturnType<typeof assistantMessage>) => [
        messageStart(`msg_${id}`),
        toolUseBlockStart(0, "read", id),
        inputJsonDelta(0, JSON.stringify({ file_path: id })),
        blockStop(0),
        messageDelta("tool_use"),
        turn,
        userDenyMessage(id),
        assistantMessage([{ type: "text", text: "ONE_REQUEST_REMINDER_DIGEST" }]),
      ]
      const checkpointAt = async (uuid: string) => {
        let stored: any
        for (let i = 0; i < 500 && stored?.passthroughToolCallAssistantUuid !== uuid; i++) {
          stored = lookupSharedSession(sessionId)
          if (stored?.passthroughToolCallAssistantUuid !== uuid) await new Promise((resolve) => setTimeout(resolve, 10))
        }
        expect(stored?.passthroughToolCallAssistantUuid).toBe(uuid)
      }
      const request = (messages: unknown[]) => postClaudeCode(app, {
        model: "claude-fable-5-1", max_tokens: 400, stream, tools: [READ_TOOL], messages,
      }, sessionId, headers)

      // Round one: the first user turn and the environment as a system turn.
      const firstTurn = assistantMessage([call("cc-orr-tu1")])
      mockMessages = toolTurnScript("cc-orr-tu1", firstTurn)
      const first = await request([
        { role: "user", content: "read the fixtures" },
        { role: "system", content: [{ type: "text", text: environment, cache_control: { type: "ephemeral" } }] },
      ])
      expect(first.status).toBe(200)
      await first.text()
      await checkpointAt(firstTurn.uuid)

      // Round two: its results, and a system turn ending in the reminder.
      const roundOne = [
        { role: "user", content: "read the fixtures" },
        { role: "system", content: environment },
        { role: "assistant", content: [call("cc-orr-tu1")] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "cc-orr-tu1", content: "one" }] },
      ]
      const secondTurn = assistantMessage([call("cc-orr-tu2")])
      mockMessages = toolTurnScript("cc-orr-tu2", secondTurn)
      const second = await request([...roundOne, trailing(14994880)])
      expect(second.status).toBe(200)
      await second.text()
      await checkpointAt(secondTurn.uuid)
      expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(firstTurn.uuid)

      // Round three: round two's system turn has come back without the
      // reminder, as a plain string, and a new one trails the new results.
      mockMessages = [
        messageStart("msg_cc_orr_3"),
        textBlockStart(0),
        textDelta(0, "both fixtures read"),
        blockStop(0),
        messageDelta("end_turn"),
        messageStop(),
        assistantMessage([{ type: "text", text: "both fixtures read" }]),
      ]
      const third = await request([...roundOne,
        { role: "system", content: tokensLeft(14994880) },
        { role: "assistant", content: [call("cc-orr-tu2")] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "cc-orr-tu2", content: "two" }] },
        trailing(14989880),
      ])
      expect(third.status).toBe(200)
      const thirdBody = await third.text()
      expect(thirdBody).toContain("both fixtures read")
      expect(thirdBody).not.toContain("conversation_history")

      const resumed = capturedQueryParamsAll[2]
      expect(resumed.options.resume).toBe(capturedQueryParamsAll[1].options.sessionId)
      expect(resumed.options.resumeSessionAt).toBe(secondTurn.uuid)
      // The SDK is handed round two's result and this request's own system
      // turn as user text, reminder included: it is dropped from the lineage,
      // not from what the model reads.
      expect(typeof resumed.prompt).not.toBe("string")
      const promptMessages: any[] = []
      for await (const message of resumed.prompt) promptMessages.push(message)
      expect(promptMessages).toHaveLength(1)
      expect(promptMessages[0].message.content).toEqual([
        { type: "tool_result", tool_use_id: "cc-orr-tu2", content: "two" },
        { type: "text", text: tokensLeft(14989880) },
        { type: "text", text: batching },
      ])
    })
  }

  for (const stream of [false, true]) {
    for (const revised of [false, true]) {
      for (const reminder of [false, true]) {
        it(`preserves durable system tails after cache breakpoints (stream=${stream}, revised=${revised}, reminder=${reminder})`, async () => {
          const sessionId = `cc-durable-tail-${stream}-${revised}-${reminder}-${TEST_RUN_ID}`
          const batching = "First privately list what you need next; then request every item that doesn't depend on another's result in this one response."
          const prefix = { type: "text", text: "Stable prefix.", cache_control: { type: "ephemeral" } }
          const durable = (text: string) => ({ role: "system", content: [prefix, { type: "text", text },
            ...(reminder ? [{ type: "text", text: batching }] : [])] })
          const call = { type: "tool_use", id: "cc-tail-tu", name: "read", input: { file_path: "fixture.txt" } }
          const firstTurn = assistantMessage([call])
          const request = (messages: unknown[]) => postClaudeCode(app, {
            model: "claude-fable-5-1", max_tokens: 400, stream, tools: [READ_TOOL], messages,
          }, sessionId, { "x-meridian-agent": "claude-code", "x-opencode-session": sessionId })
          mockMessages = [messageStart("msg_cc_tail"), toolUseBlockStart(0, "read", call.id),
            inputJsonDelta(0, JSON.stringify(call.input)), blockStop(0), messageDelta("tool_use"),
            firstTurn, userDenyMessage(call.id), assistantMessage([{ type: "text", text: "TAIL_DIGEST" }])]
          const first = await request([{ role: "user", content: "read the fixture" }, durable("Durable A.")])
          expect(first.status).toBe(200)
          await first.text()
          for (let i = 0; i < 500 && lookupSharedSession(sessionId)?.passthroughToolCallAssistantUuid !== firstTurn.uuid; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10))
          }
          expect(lookupSharedSession(sessionId)?.passthroughToolCallAssistantUuid).toBe(firstTurn.uuid)

          mockMessages = [messageStart("msg_cc_tail_answer"), textBlockStart(0), textDelta(0, "fixture read"),
            blockStop(0), messageDelta("end_turn"), messageStop(), assistantMessage([{ type: "text", text: "fixture read" }])]
          const durableText = revised ? "Durable B." : "Durable A."
          const requestId = `cc-durable-tail-request-${stream}-${revised}-${reminder}-${TEST_RUN_ID}`
          const second = await postClaudeCode(app, {
            model: "claude-fable-5-1", max_tokens: 400, stream, tools: [READ_TOOL], messages: [
              { role: "user", content: "read the fixture" }, durable(durableText),
              { role: "assistant", content: [call] },
              { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "fixture value" }] },
            ],
          }, sessionId, { "x-meridian-agent": "claude-code", "x-opencode-session": sessionId, "x-request-id": requestId })
          expect(second.status).toBe(200)
          expect(await second.text()).toContain("fixture read")
          const query = capturedQueryParamsAll[1]
          if (revised) {
            expect(query.options.resume).toBeUndefined()
            expect(query.options.resumeSessionAt).toBeUndefined()
            // The client marked its messages, so the replay keeps a breakpoint.
            const replayed = []
            for await (const message of query.prompt) replayed.push(message)
            expect(replayed).toHaveLength(1)
            const blocks = replayed[0].message.content
            expect(blocks.filter((block: { cache_control?: unknown }) => block.cache_control)).toHaveLength(1)
            const text = blocks.map((block: { text: string }) => block.text).join("")
            expect(text).toContain("<conversation_history>")
            expect(text).toContain("Durable B.")
            expect(text).not.toContain("Durable A.")
          } else {
            expect(query.options.resume).toBe(capturedQueryParamsAll[0].options.sessionId)
            expect(query.options.resumeSessionAt).toBe(firstTurn.uuid)
            const promptMessages = []
            for await (const message of query.prompt) promptMessages.push(message)
            expect(promptMessages).toHaveLength(1)
            expect(promptMessages[0].message.content).toEqual([
              { type: "tool_result", tool_use_id: call.id, content: "fixture value" },
            ])
          }
          let row = telemetryStore.getRecent({ limit: 200 }).find(message => message.requestId === requestId)
          for (let i = 0; i < 500 && !row; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10))
            row = telemetryStore.getRecent({ limit: 200 }).find(message => message.requestId === requestId)
          }
          expect(row).toMatchObject(revised
            ? { lineageType: "new", isResume: false }
            : { lineageType: "continuation", isResume: true })
          if (revised) expect(diagnosticLog.getRecent({ limit: 200 }).some(entry =>
            entry.message.includes(requestId) && entry.message.includes("diverged=modified-history"))).toBe(true)
        })
      }
    }
  }

  // NOTE: agent-specific (claude-code). claude-cli 2.1.294 on claude-fable-5-1
  // also ends a tool-result request with a system turn holding the reminder
  // alone, which the next request carries no trace of: the reply sits where
  // that turn was. Stored, every later round replayed `modified-history` (live
  // 2026-10-07/08: 187 subagent rounds, about 226K cache writes each against
  // 21K for a resumed round).
  for (const stream of [false, true]) {
    it(`resumes the tool round after a reminder-only system turn (stream=${stream})`, async () => {
      const sessionId = `cc-reminder-only-${stream}-${TEST_RUN_ID}`
      const headers = { "x-meridian-agent": "claude-code", "x-opencode-session": sessionId }
      const batching = "First privately list what you need next; then request every item that doesn't depend on another's result in this one response."
      const reminderOnly = { role: "system", content: [{ type: "text", text: batching }] }
      const call = (id: string) => ({ type: "tool_use", id, name: "read", input: { file_path: id } })
      const toolTurnScript = (id: string, turn: ReturnType<typeof assistantMessage>) => [
        messageStart(`msg_${id}`),
        toolUseBlockStart(0, "read", id),
        inputJsonDelta(0, JSON.stringify({ file_path: id })),
        blockStop(0),
        messageDelta("tool_use"),
        turn,
        userDenyMessage(id),
        assistantMessage([{ type: "text", text: "REMINDER_ONLY_DIGEST" }]),
      ]
      const checkpointAt = async (uuid: string) => {
        let stored: any
        for (let i = 0; i < 500 && stored?.passthroughToolCallAssistantUuid !== uuid; i++) {
          stored = lookupSharedSession(sessionId)
          if (stored?.passthroughToolCallAssistantUuid !== uuid) await new Promise((resolve) => setTimeout(resolve, 10))
        }
        expect(stored?.passthroughToolCallAssistantUuid).toBe(uuid)
        return stored
      }
      const request = (messages: unknown[]) => postClaudeCode(app, {
        model: "claude-fable-5-1", max_tokens: 400, stream, tools: [READ_TOOL], messages,
      }, sessionId, headers)

      const firstTurn = assistantMessage([call("cc-ro-tu1")])
      mockMessages = toolTurnScript("cc-ro-tu1", firstTurn)
      const first = await request([{ role: "user", content: "read the fixtures" }])
      expect(first.status).toBe(200)
      await first.text()
      await checkpointAt(firstTurn.uuid)

      // Round two: its results, then a system turn holding only the reminder.
      const roundOne = [
        { role: "user", content: "read the fixtures" },
        { role: "assistant", content: [call("cc-ro-tu1")] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "cc-ro-tu1", content: "one" }] },
      ]
      const secondTurn = assistantMessage([call("cc-ro-tu2")])
      mockMessages = toolTurnScript("cc-ro-tu2", secondTurn)
      const second = await request([...roundOne, reminderOnly])
      expect(second.status).toBe(200)
      await second.text()
      const afterSecond = await checkpointAt(secondTurn.uuid)
      // The reply's SDK message is recorded where the next request puts it:
      // after round one, not after the reminder that request will not carry.
      expect(afterSecond.messageCount).toBe(roundOne.length)
      expect(afterSecond.sdkMessageUuids?.[roundOne.length]).toBe(secondTurn.uuid)

      // Round three: no trace of round two's system turn; a new one trails.
      mockMessages = [
        messageStart("msg_cc_ro_3"),
        textBlockStart(0),
        textDelta(0, "both fixtures read"),
        blockStop(0),
        messageDelta("end_turn"),
        messageStop(),
        assistantMessage([{ type: "text", text: "both fixtures read" }]),
      ]
      const third = await request([...roundOne,
        { role: "assistant", content: [call("cc-ro-tu2")] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "cc-ro-tu2", content: "two" }] },
        reminderOnly,
      ])
      expect(third.status).toBe(200)
      const thirdBody = await third.text()
      expect(thirdBody).toContain("both fixtures read")

      const resumed = capturedQueryParamsAll[2]
      expect(resumed.options.resume).toBe(capturedQueryParamsAll[1].options.sessionId)
      expect(resumed.options.resumeSessionAt).toBe(secondTurn.uuid)
      // The model still reads this request's reminder: it is left out of the
      // lineage, not out of what the SDK is handed.
      expect(typeof resumed.prompt).not.toBe("string")
      const promptMessages: any[] = []
      for await (const message of resumed.prompt) promptMessages.push(message)
      expect(promptMessages).toHaveLength(1)
      expect(promptMessages[0].message.content).toEqual([
        { type: "tool_result", tool_use_id: "cc-ro-tu2", content: "two" },
        { type: "text", text: batching },
      ])
    })
  }

  // Fail-closed twin: a second trailing system breaks the one-reminder
  // contract, so the continuation must fall back to a fresh replay.
  it("stream: two trailing system reminders fail closed to a fresh replay", async () => {
    const sessionId = `cc-delta-fc-${TEST_RUN_ID}`
    const initialSystemText = "You are Claude Code, Anthropic's official CLI for Claude."
    const firstReminder = "<system-reminder>Total tokens: 4151</system-reminder>"
    const secondReminder = "<system-reminder>Context low</system-reminder>"
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "cc-delta-fc-tu1", name: "read", input: { file_path: "x" } },
    ])

    // Turn 1 mirrors the accepted test: arm the checkpoint.
    mockMessages = [
      messageStart("msg_cc_delta_fc_1"),
      toolUseBlockStart(0, "read", "cc-delta-fc-tu1"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("cc-delta-fc-tu1"),
      assistantMessage([{ type: "text", text: "CC_DELTA_FC_GARBAGE_DIGEST" }]),
    ]
    const first = await postClaudeCode(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x" },
        { role: "system", content: [{ type: "text", text: initialSystemText, cache_control: { type: "ephemeral" } }] },
      ],
    }, sessionId)
    expect(first.status).toBe(200)
    await first.text()
    let stored: any
    for (let i = 0; i < 500 && !stored?.passthroughToolCallAssistantUuid; i++) {
      stored = lookupSharedSession(sessionId)
      if (!stored?.passthroughToolCallAssistantUuid) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(stored?.passthroughToolCallIds).toEqual(["cc-delta-fc-tu1"])

    // Turn 2: the accepted delta, but with TWO trailing system messages.
    mockMessages = [
      messageStart("msg_cc_delta_fc_2"),
      textBlockStart(0),
      textDelta(0, "fresh replay answer"),
      blockStop(0),
      messageDelta("end_turn"),
      messageStop(),
      assistantMessage([{ type: "text", text: "fresh replay answer" }]),
    ]
    const requestId = `cc-delta-fc-turn2-${TEST_RUN_ID}`
    const second = await postClaudeCode(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x" },
        { role: "system", content: initialSystemText },
        { role: "assistant", content: [{ type: "tool_use", id: "cc-delta-fc-tu1", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "cc-delta-fc-tu1", content: "hi" }] },
        { role: "system", content: [{ type: "text", text: firstReminder }] },
        { role: "system", content: [{ type: "text", text: secondReminder }] },
      ],
    }, sessionId, { "x-request-id": requestId })
    expect(second.status).toBe(200)
    expect(await second.text()).toContain("message_stop")

    // Rejected checkpoint: fresh replay, no resume options, reminders kept out of the system prompt.
    const replayed = capturedQueryParamsAll[1]
    expect(replayed.options.resume).toBeUndefined()
    expect(replayed.options.resumeSessionAt).toBeUndefined()
    expect(JSON.stringify(replayed.options.systemPrompt ?? "")).not.toContain(firstReminder)
    expect(JSON.stringify(replayed.options.systemPrompt ?? "")).not.toContain(secondReminder)

    let row: any
    for (let i = 0; i < 500 && !row; i++) {
      row = telemetryStore.getRecent({ limit: 200 }).find((m: any) => m.requestId === requestId)
      if (!row) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(row).toBeDefined()
    expect(row!.isResume).toBe(false)
  })

  // The gate is the adapter check in server.ts: the same wire shape on any
  // adapter outside the opt-in gets no exception and stays a fresh replay.
  it("stream: adapters outside the opt-in never resume the reminder shape — it stays a fresh replay", async () => {
    const sessionKey = `es-crush-gate-${TEST_RUN_ID}`
    const crush = { "x-meridian-agent": "crush", "x-session-id": sessionKey }
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "crush-gate-tu1", name: "read", input: { file_path: "x" } },
    ])

    // Turn 1 through the Crush adapter: arm the checkpoint.
    mockMessages = [toolTurn, userDenyMessage("crush-gate-tu1")]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read gate x" }],
    }, "es-crush-gate", crush)
    expect(first.status).toBe(200)
    await first.text()
    expect(lookupSharedSession(sessionKey)?.passthroughToolCallIds).toEqual(["crush-gate-tu1"])

    // Turn 2: the accepted shape, but this adapter carries no opt-in.
    mockMessages = [assistantMessage([{ type: "text", text: "continued" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read gate x" },
        { role: "assistant", content: [{ type: "tool_use", id: "crush-gate-tu1", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "crush-gate-tu1", content: "hi" }] },
        { role: "system", content: [{ type: "text", text: "<system-reminder>Tokens: 4151</system-reminder>" }] },
      ],
    }, "es-crush-gate", crush)
    expect(second.status).toBe(200)
    await second.text()
    expect(capturedQueryParamsAll[1].options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBeUndefined()
  })

  // OpenCode 2 sends an instruction update (here a changed AGENTS.md) as a
  // native system update after the tool results, also when the user queued a
  // message during the tool call.
  it("non-stream: OpenCode instruction update after tool results and queued user text resumes the checkpoint", async () => {
    const update = "The instructions changed:\nInstructions from: /repo/AGENTS.md\n# Rules\nRun the gate before pushing."
    const toolTurn = assistantMessage([
      { type: "thinking", thinking: "write the file", signature: "sig" },
      { type: "tool_use", id: "oc-update-tu1", name: "write", input: { file_path: "AGENTS.md" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("oc-update-tu1")]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "rewrite AGENTS.md" }],
    }, "es-oc-update")
    expect(first.status).toBe(200)
    await first.text()

    mockMessages = [assistantMessage([{ type: "text", text: "rules updated" }])]
    const requestId = `oc-update-turn2-${TEST_RUN_ID}`
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "rewrite AGENTS.md" },
        { role: "assistant", content: toolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "oc-update-tu1", content: "Wrote file successfully." }] },
        { role: "user", content: "then commit it" },
        { role: "system", content: [{ type: "text", text: update, cache_control: { type: "ephemeral" } }] },
      ],
    }, "es-oc-update", { "x-request-id": requestId })).status).toBe(200)

    const resumed = capturedQueryParamsAll[1]
    expect(resumed.options.resume).toBe(initialManagedSessionId())
    expect(resumed.options.resumeSessionAt).toBe(toolTurn.uuid)
    expect(JSON.stringify(resumed.options.systemPrompt ?? "")).not.toContain("Run the gate before pushing.")
    const promptMessages: any[] = []
    for await (const message of resumed.prompt) promptMessages.push(message)
    expect(promptMessages).toHaveLength(1)
    expect(promptMessages[0].message.content).toEqual([
      { type: "tool_result", tool_use_id: "oc-update-tu1", content: "Wrote file successfully." },
      { type: "text", text: "then commit it" },
      { type: "text", text: update },
    ])

    let row: any
    for (let i = 0; i < 500 && !row; i++) {
      row = telemetryStore.getRecent({ limit: 200 }).find((m: any) => m.requestId === requestId)
      if (!row) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(row?.adapter).toBe("opencode")
    expect(row?.isResume).toBe(true)
  })

  it("resumes pi 0.85+ tool checkpoint across mid-conversation effort system messages (#1047)", async () => {
    const sessionId = `pi-effort-${TEST_RUN_ID}`
    const requestId = `pi-effort-turn2-${TEST_RUN_ID}`
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "pi-tu1", name: "read", input: { file_path: "foo.ts" } },
    ])
    mockMessages = [toolTurn, userDenyMessage("pi-tu1")]

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read foo" },
        { role: "system", content: [], output_config: { effort: "high" } },
      ],
    }, sessionId, { "user-agent": "pi/0.85.0", "x-session-affinity": sessionId })
    expect(first.status).toBe(200)
    await first.text()

    mockMessages = [assistantMessage([{ type: "text", text: "file read" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read foo" },
        { role: "system", content: [], output_config: { effort: "high" } },
        { role: "assistant", content: [{ type: "tool_use", id: "pi-tu1", name: "read", input: { file_path: "foo.ts" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "pi-tu1", content: "export const x = 1" }] },
        { role: "system", content: [], output_config: { effort: "high" } },
      ],
    }, sessionId, { "user-agent": "pi/0.85.0", "x-session-affinity": sessionId, "x-request-id": requestId })
    expect(second.status).toBe(200)
    await second.text()

    const resumed = capturedQueryParamsAll[1]
    expect(resumed.options.resume).toBe(initialManagedSessionId())
    expect(resumed.options.resumeSessionAt).toBe(toolTurn.uuid)
    expect(resumed.options.effort).toBe("high")

    let row: any
    for (let i = 0; i < 500 && !row; i++) {
      row = telemetryStore.getRecent({ limit: 200 }).find((m: any) => m.requestId === requestId)
      if (!row) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(row).toBeDefined()
    expect(row!.isResume).toBe(true)
  })

  it("stream: waits for late parallel assistant metadata before freezing the checkpoint", async () => {
    const firstFragment = assistantMessage([
      { type: "tool_use", id: "late-tu-1", name: "read", input: { file_path: "a" } },
    ])
    const finalFragment = assistantMessage([
      { type: "tool_use", id: "late-tu-2", name: "read", input: { file_path: "b" } },
    ])
    mockMessages = [
      messageStart("msg_late_parallel"),
      toolUseBlockStart(0, "read", "late-tu-1"),
      inputJsonDelta(0, '{"file_path":"a"}'),
      blockStop(0),
      toolUseBlockStart(1, "read", "late-tu-2"),
      inputJsonDelta(1, '{"file_path":"b"}'),
      blockStop(1),
      messageDelta("tool_use"),
      firstFragment,
      userDenyMessage("late-tu-1"),
      // The SDK can expose a deny before the final per-block assistant
      // metadata. This later fragment must extend, not follow, the checkpoint.
      finalFragment,
      userDenyMessage("late-tu-2"),
    ]

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a and b" }],
    }, "es-late-parallel")
    expect(first.status).toBe(200)
    await first.text()

    mockMessages = [assistantMessage([{ type: "text", text: "both complete" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a and b" },
        { role: "assistant", content: [
          { type: "tool_use", id: "late-tu-1", name: "read", input: { file_path: "a" } },
          { type: "tool_use", id: "late-tu-2", name: "read", input: { file_path: "b" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "late-tu-1", content: "A" },
          { type: "tool_result", tool_use_id: "late-tu-2", content: "B" },
        ] },
      ],
    }, "es-late-parallel")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(finalFragment.uuid)
  })

  // The non-stream counterpart of the late-parallel-metadata case above.
  // Passthrough asks for partial messages on both paths, so non-stream has the
  // same turn boundary AND the same hazard: after message_delta the tracker
  // knows only the calls whose assistant fragments it has consumed, and a deny
  // arriving before the final fragment settles that partial set. Freezing there
  // hands the client a SUBSET of what the model called — the calls past the
  // checkpoint are dropped, not replayed, so nothing on the wire looks wrong.
  it("non-stream: waits for late parallel assistant metadata before freezing the checkpoint", async () => {
    const firstFragment = assistantMessage([
      { type: "tool_use", id: "ns-late-1", name: "read", input: { file_path: "a" } },
    ])
    const finalFragment = assistantMessage([
      { type: "tool_use", id: "ns-late-2", name: "read", input: { file_path: "b" } },
    ])
    mockMessages = [
      messageStart("msg_ns_late_parallel"),
      toolUseBlockStart(0, "read", "ns-late-1"),
      inputJsonDelta(0, '{"file_path":"a"}'),
      blockStop(0),
      toolUseBlockStart(1, "read", "ns-late-2"),
      inputJsonDelta(1, '{"file_path":"b"}'),
      blockStop(1),
      messageDelta("tool_use"),
      { type: "test_pre_tool_hook", tool_name: "read", tool_use_id: "ns-late-1", tool_input: { file_path: "a" } },
      { type: "test_pre_tool_hook", tool_name: "read", tool_use_id: "ns-late-2", tool_input: { file_path: "b" } },
      firstFragment,
      userDenyMessage("ns-late-1"),
      userDenyMessage("ns-late-2"),
      // Both results can arrive before the last assistant metadata fragment.
      // Settlement must recheck after this fragment extends the expected set.
      finalFragment,
    ]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a and b" }],
    }, "es-ns-late-parallel")
    expect(res.status).toBe(200)
    const body = await res.json() as { content: Array<{ type: string; id?: string }> }
    const toolUses = body.content.filter((block) => block.type === "tool_use")
    expect(toolUses.map((toolUse) => toolUse.id).sort()).toEqual(["ns-late-1", "ns-late-2"])

    mockMessages = [assistantMessage([{ type: "text", text: "both complete" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a and b" },
        { role: "assistant", content: toolUses },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "ns-late-1", content: "A" },
          { type: "tool_result", tool_use_id: "ns-late-2", content: "B" },
        ] },
      ],
    }, "es-ns-late-parallel")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(finalFragment.uuid)
    expect(capturedQueryParamsAll[1].options.forkSession).toBe(true)
  })

  // The other half of the same gate. Above, the tracker lags the wire; here it
  // matches it exactly — but only because the turn has not finished emitting.
  // Settling on that agreement mid-generation freezes the checkpoint before the
  // remaining blocks exist, so the completeness oracle alone is not sufficient:
  // generation must also have ended.
  it("non-stream: does not freeze when the tracker matches the wire mid-generation", async () => {
    mockMessages = [
      messageStart("msg_ns_midgen"),
      toolUseBlockStart(0, "read", "ns-mid-1"),
      inputJsonDelta(0, '{"file_path":"a"}'),
      blockStop(0),
      // Armed and settled while the turn is still generating: at this point
      // expected and the streamed set agree on exactly {ns-mid-1}.
      assistantMessage([{ type: "tool_use", id: "ns-mid-1", name: "read", input: { file_path: "a" } }]),
      userDenyMessage("ns-mid-1"),
      // ...and only now does the second call reach the wire.
      toolUseBlockStart(1, "read", "ns-mid-2"),
      inputJsonDelta(1, '{"file_path":"b"}'),
      blockStop(1),
      messageDelta("tool_use"),
      assistantMessage([{ type: "tool_use", id: "ns-mid-2", name: "read", input: { file_path: "b" } }]),
      userDenyMessage("ns-mid-2"),
    ]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a and b" }],
    }, "es-ns-midgen")
    expect(res.status).toBe(200)
    const body = await res.json() as { content: Array<{ type: string; id?: string }> }
    const toolUses = body.content.filter((block) => block.type === "tool_use")
    expect(toolUses.map((toolUse) => toolUse.id).sort()).toEqual(["ns-mid-1", "ns-mid-2"])
  })

  // #742: a deny can become iterator-visible while a later tool_use block is
  // still mid-input_json_delta. Freezing or closing solely from the tracker's
  // currently-known set can force-emit that block's content_block_stop, so the client
  // gets a well-formed envelope wrapped around TRUNCATED JSON — invisible as a
  // wire error, which is why the envelope audit (framing) never caught it.
  //
  // This asserts payload integrity, not framing: the property #675 missed when
  // it triaged the same race as "client impact: none".
  it("stream: does not truncate a still-streaming parallel tool_use when the deny settles first (#742)", async () => {
    const TAIL = "TAIL_OF_THE_PROMPT"
    mockMessages = [
      messageStart("msg_es"),
      // First tool: completes normally and is the only one the tracker sees.
      toolUseBlockStart(0, "read", "tu1"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      assistantMessage([{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }]),
      // Second parallel tool opens and is still mid-JSON...
      toolUseBlockStart(1, "read", "tu2"),
      inputJsonDelta(1, '{"file_path":"y","note":"HEAD_'),
      // ...when tu1's deny lands. Every tool the tracker knows about is now
      // denied, while block 1 remains open and must continue streaming.
      userDenyMessage("tu1"),
      // The rest of tu2's JSON. Before the fix these are never forwarded.
      inputJsonDelta(1, TAIL + '"}'),
      blockStop(1),
      messageDelta("tool_use"),
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x and y" }],
    })

    expect(response.status).toBe(200)
    const text = await response.text()

    // Reassemble each block's input the way a client does: accumulate
    // input_json_delta per block index, then parse.
    const perBlock = new Map<number, string>()
    for (const line of text.split("\n")) {
      if (!line.startsWith("data: ")) continue
      let evt: any
      try { evt = JSON.parse(line.slice(6)) } catch { continue }
      if (evt?.type !== "content_block_delta") continue
      if (evt.delta?.type !== "input_json_delta") continue
      perBlock.set(evt.index, (perBlock.get(evt.index) ?? "") + evt.delta.partial_json)
    }

    const blockOne = perBlock.get(1) ?? ""
    // The failure signature: the client sees the head but never the tail.
    expect(blockOne).toContain("HEAD_")
    expect(blockOne).toContain(TAIL)
    // And what it assembles must actually parse — the client-visible symptom
    // was InputValidationError on unparseable JSON.
    expect(() => JSON.parse(blockOne)).not.toThrow()
    expect(JSON.parse(blockOne).note).toBe("HEAD_" + TAIL)
  })

  it("stream: legacy early-stop kill switch evicts the consumer-broken tool tail", async () => {
    process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP = "0"
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "kill-switch-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_kill_switch"),
      toolUseBlockStart(0, "read", "kill-switch-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("kill-switch-tool"),
      messageStart("msg_kill_switch_turn2"),
    ]

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x with early stop disabled" }],
    }, "es-stream-kill-switch")
    expect(first.status).toBe(200)
    await first.text()

    mockMessages = [assistantMessage([{ type: "text", text: "fresh after kill switch" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x with early stop disabled" },
        { role: "assistant", content: [{ type: "tool_use", id: "kill-switch-tool", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "kill-switch-tool", content: "X" }] },
      ],
    }, "es-stream-kill-switch")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBeUndefined()
  })

  it("stream: evicts an UUID-less turn-2-suppressed tail instead of plain-resuming it", async () => {
    const assistantWithoutUuid = {
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: "uuidless-tool", name: "read", input: { file_path: "x" } }],
      },
      session_id: "test-session",
    }
    mockMessages = [
      messageStart("msg_uuidless"),
      toolUseBlockStart(0, "read", "uuidless-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      assistantWithoutUuid,
      userDenyMessage("uuidless-tool"),
      messageStart("msg_uuidless_turn2"),
    ]

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x without a checkpoint" }],
    }, "es-uuidless-stream")
    expect(first.status).toBe(200)
    await first.text()

    mockMessages = [assistantMessage([{ type: "text", text: "fresh replay" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x without a checkpoint" },
        { role: "assistant", content: [{ type: "tool_use", id: "uuidless-tool", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "uuidless-tool", content: "X" }] },
      ],
    }, "es-uuidless-stream")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBeUndefined()
  })

  it("stream: evicts the mapping when the hidden durability drain errors", async () => {
    mockMessages = [
      messageStart("msg_drain_error"),
      toolUseBlockStart(0, "read", "drain-error-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      assistantMessage([{ type: "tool_use", id: "drain-error-tool", name: "read", input: { file_path: "x" } }]),
      userDenyMessage("drain-error-tool"),
    ]
    mockTerminalError = new Error("Claude Code process exited with code 1")

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x before a drain error" }],
    }, "es-stream-drain-error")
    expect(first.status).toBe(200)
    await first.text()

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "fresh replay" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x before a drain error" },
        { role: "assistant", content: [{ type: "tool_use", id: "drain-error-tool", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "drain-error-tool", content: "X" }] },
      ],
    }, "es-stream-drain-error")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBeUndefined()
  })

  it("stream: preserves a settled checkpoint at the one-turn SDK boundary", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "single-turn-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_single_turn"),
      toolUseBlockStart(0, "read", "single-turn-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("single-turn-tool"),
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x once" }],
    }, "es-single-turn-boundary")
    expect(first.status).toBe(200)
    const firstBody = await first.text()
    expect(firstBody).toContain('"type":"tool_use"')

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "the file says X" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x once" },
        { role: "assistant", content: [{ type: "tool_use", id: "single-turn-tool", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "single-turn-tool", content: "X" }] },
      ],
    }, "es-single-turn-boundary")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(toolTurn.uuid)
  })

  // The live SDK delivers its error result BEFORE the iterator throws — verified
  // against the real Agent SDK, which enqueues the result then replaces the exit
  // error with the result text. The fixture above omits that result, so it
  // exercises sawCanonicalResult=false; this one is the shape production
  // actually sees now that maxTurns is capped at 1.
  it("stream: stores the checkpoint when the capped stop delivers its result before throwing", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "capped-stream-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_capped_stream"),
      toolUseBlockStart(0, "read", "capped-stream-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("capped-stream-tool"),
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "test-session",
        usage: { output_tokens: 42 },
      },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const requestId = `capped-stream-recovery-${TEST_RUN_ID}`
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x capped" }],
    }, "es-capped-stream", { "x-request-id": requestId })
    expect(first.status).toBe(200)
    const firstBody = await first.text()
    expect(firstBody).toContain('"type":"tool_use"')
    expect(firstBody).toContain('"stop_reason":"tool_use"')
    expect(firstBody).toContain('"output_tokens":42')
    expect(capturedQueryParamsAll[0].options.maxTurns).toBe(1)
    const freshSessionId = capturedQueryParamsAll[0]?.options?.sessionId
    expect(freshSessionId).toBeDefined()
    // The hidden drain publishes this diagnostic after the client stream closes;
    // wait for that real completion signal rather than sampling the log early.
    let recoveryLog: any
    for (let i = 0; i < 500 && !recoveryLog; i++) {
      recoveryLog = diagnosticLog.getRecent({ limit: 200 })
        .find((entry) => entry.requestId === requestId && entry.message.includes("sdk_termination_recovered"))
      if (!recoveryLog) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(recoveryLog).toBeDefined()
    expect(recoveryLog!.message).toContain(`session=${freshSessionId.slice(0, 8)}`)

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "the file says X" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x capped" },
        { role: "assistant", content: [{ type: "tool_use", id: "capped-stream-tool", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "capped-stream-tool", content: "X" }] },
      ],
    }, "es-capped-stream")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(toolTurn.uuid)
  })

  // Claude Code re-sends a turn without streaming when its stream fails
  // (#1098). That turn arrives with no stream events, so nothing has opened
  // the client envelope when the capped stop throws. The captured call must
  // still reach the client instead of surfacing as a 500.
  it("stream: recovers a captured call from a non-streamed turn at the one-turn cap", async () => {
    const toolTurn = assistantMessage([
      { type: "text", text: "Reading x." },
      { type: "tool_use", id: "unstreamed-capped-tool", name: "read", input: { file_path: "x" } },
    ])
    toolTurn.message.stop_reason = "tool_use"
    mockMessages = [
      toolTurn,
      userDenyMessage("unstreamed-capped-tool"),
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "test-session",
        usage: { output_tokens: 42 },
      },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x unstreamed" }],
    }, "es-unstreamed-capped")
    expect(first.status).toBe(200)
    const events = parseSSE(await first.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(events.filter(e => e.event === "message_start")).toHaveLength(1)
    expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
    const starts = events.filter(e => e.event === "content_block_start")
    expect(starts.map(e => e.data.content_block)).toEqual([
      { type: "text", text: "" },
      { type: "tool_use", id: "unstreamed-capped-tool", name: "read", input: {} },
    ])
    expect(starts.map(e => e.data.index)).toEqual([0, 1])
    expect(events.filter(e => e.event === "content_block_delta").map(e => e.data.delta))
      .toEqual([
        { type: "text_delta", text: "Reading x." },
        { type: "input_json_delta", partial_json: '{"file_path":"x"}' },
      ])
    expect(events.filter(e => e.event === "message_delta").map(e => e.data.delta))
      .toEqual([{ stop_reason: "tool_use", stop_sequence: null }])

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "the file says X" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x unstreamed" },
        { role: "assistant", content: [
          { type: "text", text: "Reading x." },
          { type: "tool_use", id: "unstreamed-capped-tool", name: "read", input: { file_path: "x" } },
        ] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "unstreamed-capped-tool", content: "X" }] },
      ],
    }, "es-unstreamed-capped")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(toolTurn.uuid)
  })

  it("stream: recovers every parallel call from a non-streamed turn at the one-turn cap", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "unstreamed-parallel-a", name: "read", input: { file_path: "a" } },
      { type: "tool_use", id: "unstreamed-parallel-b", name: "read", input: { file_path: "b" } },
    ])
    mockMessages = [
      toolTurn,
      userDenyMessage("unstreamed-parallel-a"),
      userDenyMessage("unstreamed-parallel-b"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read a and b unstreamed" }],
    }, "es-unstreamed-parallel")
    const events = parseSSE(await response.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(events.filter(e => e.event === "content_block_start").map(e => e.data.content_block))
      .toEqual([
        { type: "tool_use", id: "unstreamed-parallel-a", name: "read", input: {} },
        { type: "tool_use", id: "unstreamed-parallel-b", name: "read", input: {} },
      ])
    expect(events.filter(e => e.event === "message_delta").map(e => e.data.delta))
      .toEqual([{ stop_reason: "tool_use", stop_sequence: null }])

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "a and b read" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read a and b unstreamed" },
        { role: "assistant", content: [
          { type: "tool_use", id: "unstreamed-parallel-a", name: "read", input: { file_path: "a" } },
          { type: "tool_use", id: "unstreamed-parallel-b", name: "read", input: { file_path: "b" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "unstreamed-parallel-a", content: "A" },
          { type: "tool_result", tool_use_id: "unstreamed-parallel-b", content: "B" },
        ] },
      ],
    }, "es-unstreamed-parallel")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(toolTurn.uuid)
  })

  it("stream: recovers a non-streamed capped call without a checkpoint when no result was delivered", async () => {
    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "unstreamed-no-result", name: "read", input: { file_path: "x" } },
      ]),
      userDenyMessage("unstreamed-no-result"),
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x without a result" }],
    }, "es-unstreamed-no-result")
    const events = parseSSE(await response.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(events.filter(e => e.event === "content_block_start").map(e => e.data.content_block))
      .toEqual([{ type: "tool_use", id: "unstreamed-no-result", name: "read", input: {} }])

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "fresh replay" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read x without a result" },
        { role: "assistant", content: [{ type: "tool_use", id: "unstreamed-no-result", name: "read", input: { file_path: "x" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "unstreamed-no-result", content: "X" }] },
      ],
    }, "es-unstreamed-no-result")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBeUndefined()
  })

  it("stream: does not recover a non-streamed turn when the budget was not the one-turn cap", async () => {
    process.env.MERIDIAN_PASSTHROUGH_MAX_TURNS = "3"
    try {
      mockMessages = [
        assistantMessage([
          { type: "tool_use", id: "unstreamed-pinned", name: "read", input: { file_path: "x" } },
        ]),
        userDenyMessage("unstreamed-pinned"),
        { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
      ]
      mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (3)")

      const response = await post(app, {
        model: "claude-sonnet-4-5",
        max_tokens: 400,
        stream: true,
        tools: [READ_TOOL],
        messages: [{ role: "user", content: "read x pinned" }],
      }, "es-unstreamed-pinned")
      const events = parseSSE(await response.text())
      expect(capturedQueryParamsAll[0].options.maxTurns).toBe(3)
      expect(events.filter(e => e.event === "error")).toHaveLength(1)
      expect(events.filter(e => e.event === "message_start")).toHaveLength(0)
    } finally {
      delete process.env.MERIDIAN_PASSTHROUGH_MAX_TURNS
    }
  })

  it("stream: leaves a non-streamed turn unopened when its failure is not recoverable", async () => {
    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "unstreamed-exit-tool", name: "read", input: { file_path: "x" } },
      ]),
      userDenyMessage("unstreamed-exit-tool"),
    ]
    mockTerminalError = new Error("Claude Code process exited with code 1")

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x then exit" }],
    }, "es-unstreamed-exit")
    const events = parseSSE(await response.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(1)
    expect(events.filter(e => e.event === "message_start")).toHaveLength(0)
    expect(events.filter(e => e.event === "content_block_start")).toHaveLength(0)
  })

  it.each([
    ["unstreamed", "publication", false, true],
    ["unstreamed", "invalidation", false, false],
    ["streamed", "publication", true, true],
    ["streamed", "invalidation", true, false],
  ] as const)("stream: closes %s capped recovery when %s loses its mapping", async (_mode, operation, streamed, canonical) => {
    const sessionHeader = `es-recovery-loss-${streamed}-${operation}`
    const sessionKey = `${sessionHeader}-${TEST_RUN_ID}`
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "recovery-loss-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      ...(streamed ? [
        messageStart("msg_recovery_loss"),
        toolUseBlockStart(0, "read", "recovery-loss-tool"),
        inputJsonDelta(0, '{"file_path":"x"}'),
        blockStop(0),
        messageDelta("tool_use"),
      ] : []),
      toolTurn,
      ...(canonical ? [userDenyMessage("recovery-loss-tool")] : []),
      ...(canonical ? [{ type: "result", subtype: "error_max_turns", is_error: true }] : []),
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    // Another publisher wins after this request read its generation. Recovery
    // must preserve that winner and report failure before authorizing tools.
    mockBeforeTerminalError = async () => {
      expect(await storeSharedSession(sessionKey, "concurrent-winner")).toBeTruthy()
    }
    const requestId = `recovery-loss-${streamed}-${operation}-${TEST_RUN_ID}`
    const response = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x during mapping conflict" }],
    }, sessionHeader, { "x-request-id": requestId })
    // Cancellation bounds a regression; only natural EOF is a passing close.
    const events = parseSSE(await readNaturallyClosedStream(response))
    expect(events.filter(e => e.event === "message_start")).toHaveLength(1)
    expect(events.filter(e => e.event === "message_delta").map(e => e.data.delta))
      .toEqual([{ stop_reason: "max_tokens", stop_sequence: null }])
    const errors = events.filter(e => e.event === "error")
    expect(errors).toHaveLength(1)
    expect(errors[0]!.data.error).toMatchObject({
      type: "api_error",
      message: `Shared session mapping changed before recovery ${operation}`,
    })
    expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
    expect(events.findIndex(e => e.event === "error"))
      .toBeLessThan(events.findIndex(e => e.event === "message_stop"))
    expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe("concurrent-winner")
    const row = telemetryStore.getRecent({ limit: 200 }).find(row => row.requestId === requestId)
    expect(row).toMatchObject({ status: 500, error: "api_error" })
  })

  it("stream: closes committed capped recovery without a second terminal pair when its telemetry observer throws", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "recovery-observer-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      toolTurn,
      userDenyMessage("recovery-observer-tool"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const requestId = `recovery-observer-${TEST_RUN_ID}`
    const originalRecord = telemetryStore.record.bind(telemetryStore)
    let observerFailures = 0
    const record = spyOn(telemetryStore, "record").mockImplementation(metric => {
      if (metric.requestId === requestId && metric.status === 200) {
        observerFailures++
        throw new Error("test recovery telemetry observer failed")
      }
      originalRecord(metric)
    })
    try {
      const response = await post(app, {
        model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [READ_TOOL],
        messages: [{ role: "user", content: "read x despite observer failure" }],
      }, "es-recovery-observer", { "x-request-id": requestId })
      const events = parseSSE(await readNaturallyClosedStream(response))
      expect(observerFailures).toBe(1)
      expect(events.filter(e => e.event === "message_delta").map(e => e.data.delta))
        .toEqual([{ stop_reason: "tool_use", stop_sequence: null }])
      expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
      expect(events.filter(e => e.event === "error")).toHaveLength(0)
      expect(events.at(-1)?.event).toBe("message_stop")
      expect(lookupSharedSession(`es-recovery-observer-${TEST_RUN_ID}`)?.claudeSessionId)
        .toBe(initialManagedSessionId())
    } finally {
      record.mockRestore()
    }
  })

  it("stream: naturally closes failed recovery even when its failure observers throw", async () => {
    const sessionHeader = "es-recovery-failed-observer"
    const sessionKey = `${sessionHeader}-${TEST_RUN_ID}`
    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "recovery-failed-observer-tool", name: "read", input: { file_path: "x" } },
      ]),
      userDenyMessage("recovery-failed-observer-tool"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    mockBeforeTerminalError = async () => {
      expect(await storeSharedSession(sessionKey, "concurrent-observer-winner")).toBeTruthy()
    }
    const requestId = `recovery-failed-observer-${TEST_RUN_ID}`
    let logFailures = 0
    let diagnosticFailures = 0
    let telemetryFailures = 0
    mockLogObserver = event => {
      if (event === "stream.handler_failed") {
        logFailures++
        throw new Error("test failure logger failed")
      }
    }
    const originalError = diagnosticLog.error.bind(diagnosticLog)
    const errorLog = spyOn(diagnosticLog, "error").mockImplementation((message, id) => {
      if (id === requestId && message.includes("stream_handler_failed")) {
        diagnosticFailures++
        throw new Error("test failure diagnostic observer failed")
      }
      originalError(message, id)
    })
    const originalRecord = telemetryStore.record.bind(telemetryStore)
    const record = spyOn(telemetryStore, "record").mockImplementation(metric => {
      if (metric.requestId === requestId && metric.status === 500) {
        telemetryFailures++
        throw new Error("test failure telemetry observer failed")
      }
      originalRecord(metric)
    })
    try {
      const response = await post(app, {
        model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [READ_TOOL],
        messages: [{ role: "user", content: "read x during mapping conflict and observer failure" }],
      }, sessionHeader, { "x-request-id": requestId })
      const events = parseSSE(await readNaturallyClosedStream(response))
      expect([logFailures, diagnosticFailures, telemetryFailures]).toEqual([1, 1, 1])
      expect(events.filter(e => e.event === "message_delta").map(e => e.data.delta))
        .toEqual([{ stop_reason: "max_tokens", stop_sequence: null }])
      const errors = events.filter(e => e.event === "error")
      expect(errors).toHaveLength(1)
      expect(errors[0]!.data.error).toMatchObject({
        type: "api_error", message: "Shared session mapping changed before recovery publication",
      })
      expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
      expect(events.at(-1)?.event).toBe("message_stop")
      expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe("concurrent-observer-winner")
    } finally {
      mockLogObserver = undefined
      errorLog.mockRestore()
      record.mockRestore()
    }
  })

  it("stream: a capped checkpoint fork retains parent rollback UUIDs across managed forks (#1371)", async () => {
    const parentToolTurn = assistantMessage([
      { type: "tool_use", id: "capped-fork-parent", name: "read", input: { file_path: "parent" } },
    ])
    mockMessages = [parentToolTurn, userDenyMessage("capped-fork-parent")]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read parent then child" }],
    }, "es-capped-fork-map")).status).toBe(200)

    const forkToolTurn = assistantMessage([
      { type: "tool_use", id: "capped-fork-child", name: "read", input: { file_path: "child" } },
    ])
    mockMessages = [
      messageStart("msg_capped_fork_child"),
      toolUseBlockStart(0, "read", "capped-fork-child"),
      inputJsonDelta(0, '{"file_path":"child"}'),
      blockStop(0),
      messageDelta("tool_use"),
      forkToolTurn,
      userDenyMessage("capped-fork-child"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const forkRequestId = `capped-fork-map-${TEST_RUN_ID}`
    const forked = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read parent then child" },
        { role: "assistant", content: parentToolTurn.message.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "capped-fork-parent", content: "P" }] },
      ],
    }, "es-capped-fork-map", { "x-request-id": forkRequestId })
    expect(forked.status).toBe(200)
    expect(await forked.text()).toContain('"type":"tool_use"')
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(parentToolTurn.uuid)
    expect(capturedQueryParamsAll[1].options.forkSession).toBe(true)
    let forkRow: any
    for (let i = 0; i < 500 && !forkRow; i++) {
      forkRow = telemetryStore.getRecent({ limit: 200 }).find((row: any) => row.requestId === forkRequestId)
      if (!forkRow) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(forkRow).toBeDefined()

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "fresh branch" }])]
    expect((await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read parent then child" },
        { role: "assistant", content: parentToolTurn.message.content },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "capped-fork-parent", content: "different parent result" },
        ] },
      ],
    }, "es-capped-fork-map")).status).toBe(200)
    expect(capturedQueryParamsAll[2].options.resume).toBe(capturedQueryParamsAll[1].options.sessionId)
    expect(capturedQueryParamsAll[2].options.resumeSessionAt).toBe(parentToolTurn.uuid)
    expect(capturedQueryParamsAll[2].options.forkSession).toBe(true)
  })

  it("non-stream: stores the checkpoint at the capped stop so the next turn resumes", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "capped-ns-tool", name: "read", input: { file_path: "y" } },
    ])
    mockMessages = [
      toolTurn,
      userDenyMessage("capped-ns-tool"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const requestId = `capped-ns-recovery-${TEST_RUN_ID}`
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read y capped" }],
    }, "es-capped-nonstream", { "x-request-id": requestId })
    expect(first.status).toBe(200)
    const firstJson = await first.json() as any
    expect(firstJson.stop_reason).toBe("tool_use")
    expect(firstJson.content.some((b: any) => b.type === "tool_use")).toBe(true)

    const freshSessionId = capturedQueryParamsAll[0]?.options?.sessionId
    expect(freshSessionId).toBeDefined()
    const recoveryLog = diagnosticLog.getRecent({ limit: 200 })
      .find((entry) => entry.requestId === requestId && entry.message.includes("sdk_termination_recovered"))
    expect(recoveryLog).toBeDefined()
    expect(recoveryLog!.message).toContain(`session=${freshSessionId.slice(0, 8)}`)

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "the file says Y" }])]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "read y capped" },
        { role: "assistant", content: [{ type: "tool_use", id: "capped-ns-tool", name: "read", input: { file_path: "y" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "capped-ns-tool", content: "Y" }] },
      ],
    }, "es-capped-nonstream")
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(toolTurn.uuid)
  })

  // The capped stop routes every passthrough tool turn through the error
  // recovery path. That path must still report tokens: it is now the common
  // case, and a metric with null token columns would blind exactly the
  // dashboards used to watch passthrough spend.
  it("stream: records token usage for a capped tool turn", async () => {
    telemetryStore.clear()
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "capped-usage-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_capped_usage"),
      toolUseBlockStart(0, "read", "capped-usage-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("capped-usage-tool"),
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "test-session",
        usage: {
          input_tokens: 11,
          output_tokens: 66,
          cache_read_input_tokens: 4242,
          cache_creation_input_tokens: 7,
        },
      },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    // Correlate by request id. Ordering is NOT safe here: the capped turn drains
    // asynchronously after its stream closes, so an earlier test's drain can
    // land a row after this one starts — reading getRecent()[0] then picks up
    // the straggler and compares against the wrong turn's tokens.
    const requestId = `capped-usage-${TEST_RUN_ID}`
    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x usage" }],
    }, "es-capped-usage", { "x-request-id": requestId })
    expect(res.status).toBe(200)
    await res.text()

    // The client stream closes at the tool boundary, so the response resolves
    // before the hidden drain reaches the capped stop and records the turn.
    // Wait for THIS turn's row rather than sampling the store too early.
    let row: any
    for (let i = 0; i < 500 && !row; i++) {
      row = telemetryStore.getRecent({ limit: 200 }).find((m: any) => m.requestId === requestId)
      if (!row) await new Promise((r) => setTimeout(r, 10))
    }
    expect(row).toBeDefined()
    expect(row!.outputTokens).toBe(66)
    expect(row!.cacheReadInputTokens).toBe(4242)
    expect(row!.cacheCreationInputTokens).toBe(7)
    expect(row!.inputTokens).toBe(11)
  })

  // The operator-facing usage line is how a capped tool turn's spend shows up
  // in `tail -f` on the proxy. It is emitted on the normal completion path
  // only, which the capped stop bypasses — so every tool turn would go quiet.
  it("stream: logs the usage line for a capped tool turn", async () => {
    const toolTurn = assistantMessage([
      { type: "tool_use", id: "capped-log-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_capped_log"),
      toolUseBlockStart(0, "read", "capped-log-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("capped-log-tool"),
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "test-session",
        usage: { input_tokens: 11, output_tokens: 66, cache_read_input_tokens: 4242 },
      },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    // Match on this turn's request id: a concurrently-draining turn from an
    // earlier test logs its own `usage:` line, and a bare substring search
    // would assert against whichever landed first.
    const requestId = `capped-logline-${TEST_RUN_ID}`
    const isMine = (l: string) => l.includes("usage:") && l.includes(requestId)
    const lines: string[] = []
    const realError = console.error
    console.error = (...args: unknown[]) => { lines.push(args.join(" ")) }
    try {
      const res = await post(app, {
        model: "claude-sonnet-4-5",
        max_tokens: 400,
        stream: true,
        tools: [READ_TOOL],
        messages: [{ role: "user", content: "read x logline" }],
      }, "es-capped-logline", { "x-request-id": requestId })
      await res.text()
      for (let i = 0; i < 500 && !lines.some(isMine); i++) {
        await new Promise((r) => setTimeout(r, 10))
      }
    } finally {
      console.error = realError
    }

    const usageLine = lines.find(isMine)
    expect(usageLine).toBeDefined()
    expect(usageLine).toContain("output=66")
  })

  it("non-stream: logs the usage line for a capped tool turn", async () => {
    mockMessages = [
      assistantMessage([{ type: "tool_use", id: "capped-ns-log", name: "read", input: { file_path: "y" } }]),
      userDenyMessage("capped-ns-log"),
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "test-session",
        usage: { input_tokens: 9, output_tokens: 42, cache_read_input_tokens: 1234 },
      },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const requestId = `capped-ns-logline-${TEST_RUN_ID}`
    const isMine = (l: string) => l.includes("usage:") && l.includes(requestId)
    const lines: string[] = []
    const realError = console.error
    console.error = (...args: unknown[]) => { lines.push(args.join(" ")) }
    let res: any
    try {
      res = await post(app, {
        model: "claude-sonnet-4-5",
        max_tokens: 400,
        stream: false,
        tools: [READ_TOOL],
        messages: [{ role: "user", content: "read y logline" }],
      }, "es-capped-ns-logline", { "x-request-id": requestId })
      await res.json()
    } finally {
      console.error = realError
    }

    expect(res.status).toBe(200)
    const usageLine = lines.find(isMine)
    expect(usageLine).toBeDefined()
    expect(usageLine).toContain("output=42")
  })

  // ADVERSARIAL: the cap makes max_turns the ordinary terminal state, so a turn
  // that trips it with NOTHING captured must still produce a usable envelope.
  // This is reachable: a thinking-only turn makes the CLI take another turn for
  // its no-visible-output nudge, and under
  // the cap that turn is refused. Before the cap it could not happen, because
  // the SDK had budget to finish. A 500 here is a hard user-visible regression.
  it("stream: a capped turn that captured no tool call does not fail the request", async () => {
    mockMessages = [
      messageStart("msg_capped_nothing"),
      assistantMessage([{ type: "thinking", thinking: "pondering", signature: "sig" }]),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "think only" }],
    }, "es-capped-nothing")
    expect(res.status).toBe(200)
    const body = await res.text()
    // The streaming path already degrades honestly (#768): the turn is reported
    // truncated, never as a clean finish. Pin that — a future change must not
    // quietly turn this into `end_turn`, which is the silent-turn shape.
    expect(body).toContain('"stop_reason":"max_tokens"')
    expect(body).not.toContain('"stop_reason":"end_turn"')
  })

  // The failure the streaming capped-turn branch exists for: the turn streamed
  // real content blocks before the cap refused it a next turn. 200 alone does
  // not make that turn usable — a streaming response's status left with
  // `message_start`, so an `event: error` in the body is what the client
  // renders, and that is how "Reached maximum number of turns (1)" surfaced
  // over text already on screen. Report truncation instead: no error frame,
  // and the client can continue from what it has.
  it("stream: a capped turn that streamed content reports truncation without an error frame", async () => {
    mockMessages = [
      messageStart("msg_capped_text"),
      textBlockStart(0),
      textDelta(0, "half an answer"),
      blockStop(0),
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        session_id: "test-session",
        usage: { output_tokens: 42 },
      },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "answer then stop" }],
    }, "es-capped-text")
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain("half an answer")
    expect(body).toContain('"stop_reason":"max_tokens"')
    expect(body).not.toContain("event: error")
    expect(body).toContain('"output_tokens":42')
    expect(body).toContain("event: message_stop")
  })

  // The lower boundary: honest degradation needs content to degrade. A capped
  // turn that forwarded only the message envelope delivered nothing, so
  // closing it cleanly would be the silent turn wearing `max_tokens` instead
  // of `end_turn`. It keeps the error frame.
  it("stream: a capped turn that forwarded no content still reports the failure", async () => {
    mockMessages = [
      messageStart("msg_capped_empty"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "nothing at all" }],
    }, "es-capped-empty")
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain("event: error")
  })

  // An empty text block is still an empty turn: content_block_start advances
  // the client block index, but without a text delta the client received no
  // actionable content. Keep the capped turn on the error path.
  it.each([false, true])("stream: a capped turn with an empty text block still reports the failure (empty delta=%s)", async (emptyDelta) => {
    mockMessages = [
      messageStart("msg_capped_empty_block"),
      textBlockStart(0),
      ...(emptyDelta ? [textDelta(0, "")] : []),
      blockStop(0),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "empty text block" }],
    }, "es-capped-empty-block")
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain("event: error")
  })
  // The SDK can stream a declared client call but reject its bare name before
  // PreToolUse runs ("No such tool available: read"). The proxy must deliver
  // that complete call to the client, then evict the unusable SDK checkpoint.
  // Incomplete calls must remain errors.
  it("stream: uncaptured declared Pi calls complete the handoff by default", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-capped-dangling"
    const tools = [READ_TOOL, { name: "glob", input_schema: { type: "object",
      properties: { pattern: { type: "string" } }, required: ["pattern"] } }]
    mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
    const seed = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      tools, messages: [{ role: "user", content: "seed" }],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    await seed.text()
    const sourceSessionId = lookupSharedSession(sessionHeader)?.claudeSessionId
    expect(sourceSessionId).toBeDefined()
    mockMessages = [
      messageStart("msg_capped_dangling"),
      toolUseBlockStart(0, "read", "toolu_dangling"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      toolUseBlockStart(1, "glob", "toolu_glob"),
      inputJsonDelta(1, '{"pattern":"*.ts"}'),
      blockStop(1),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_dangling", name: "read", input: { file_path: "/x" } },
        { type: "tool_use", id: "toolu_glob", name: "glob", input: { pattern: "*.ts" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_dangling", "read"),
      unavailableToolMessage("toolu_glob", "glob"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools,
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "call read and glob" },
      ],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader, "user-agent": "pi/0.85.0" })
    expect(res.status).toBe(200)
    const events = parseSSE(await res.text())
    expect(capturedQueryParamsAll[1]?.options.resume).toBe(sourceSessionId)
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    const toolNames = events.flatMap(({ event, data }) => {
      const block = data.content_block
      return event === "content_block_start" && block && typeof block === "object" &&
        "type" in block && block.type === "tool_use" && "name" in block && typeof block.name === "string"
        ? [block.name] : []
    })
    expect(toolNames).toEqual(["read", "glob"])
    const terminalReasons = events.flatMap(({ event, data }) => {
      const delta = data.delta
      return event === "message_delta" && delta && typeof delta === "object" &&
        "stop_reason" in delta && typeof delta.stop_reason === "string"
        ? [delta.stop_reason] : []
    })
    expect(terminalReasons).toEqual(["tool_use"])
    expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
    expect(lookupSharedSession(sessionHeader)).toBeUndefined()
    mockTerminalError = undefined
    mockMessages = [
      assistantMessage([{ type: "tool_use", id: "toolu_followup", name: "glob", input: { pattern: "*.ts" } }]),
      userDenyMessage("toolu_followup"),
    ]
    const continuation = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "call read and glob" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_dangling", name: "read", input: { file_path: "/x" } },
          { type: "tool_use", id: "toolu_glob", name: "glob", input: { pattern: "*.ts" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "toolu_dangling", content: "file contents" },
          { type: "tool_result", tool_use_id: "toolu_glob", content: "matched files" },
        ] },
      ],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    const continuationBody = await continuation.json()
    expect(capturedQueryParamsAll[2]?.options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[2]?.options.allowedTools).toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[2]?.options.allowedTools).toContain("mcp__oc__glob")
    expect(continuationBody.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "tool_use", name: "glob" }),
    ]))

    mockMessages = [assistantMessage([{ type: "text", text: "glob completed" }])]
    const followup = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "call read and glob" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_dangling", name: "read", input: { file_path: "/x" } },
          { type: "tool_use", id: "toolu_glob", name: "glob", input: { pattern: "*.ts" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "toolu_dangling", content: "file contents" },
          { type: "tool_result", tool_use_id: "toolu_glob", content: "matched files" },
        ] },
        { role: "assistant", content: continuationBody.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_followup", content: "found files" }] },
      ],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    expect((await followup.json()).content).toContainEqual({ type: "text", text: "glob completed" })
    expect(capturedQueryParamsAll[3]?.options.allowedTools).toContain("mcp__oc__glob")

    mockMessages = [assistantMessage([{ type: "text", text: "fresh branch" }])]
    const fresh = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [{ role: "user", content: "different independent prompt" }],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    await fresh.text()
    expect(capturedQueryParamsAll[4]?.options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[4]?.options.allowedTools ?? []).not.toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[4]?.options.allowedTools ?? []).not.toContain("mcp__oc__glob")
  })

  // Deferred tools lift the one-turn cap (maxTurns 4). The same bare-name
  // rejection then keeps the SDK going after the checkpoint: the model retries
  // under the registered name (dropped as hidden digest) or the bare name again
  // (rejected again), and the turn ends at max_turns (4). The client already
  // holds the complete streamed call, so it must still get a tool_use handoff.
  it("stream: a CLI-rejected call recovers at the deferred-tools turn budget", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-deferred-rejected"
    const tools = [
      { name: "bash", input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } },
      { name: "lsp_diagnostics", defer_loading: true, input_schema: { type: "object", properties: { file: { type: "string" } } } },
    ]
    mockMessages = [
      messageStart("msg_deferred_rejected"),
      toolUseBlockStart(0, "bash", "toolu_bare_bash"),
      inputJsonDelta(0, '{"command":"ls"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_bare_bash", name: "bash", input: { command: "ls" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_bare_bash", "bash"),
      assistantMessage([{ type: "tool_use", id: "toolu_retry_prefixed", name: "mcp__oc__bash", input: { command: "ls" } }]),
      userDenyMessage("toolu_retry_prefixed"),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_retry_bare", name: "bash", input: { command: "ls -la" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_retry_bare", "bash"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (4)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools,
      messages: [{ role: "user", content: "list the files" }],
    }, sessionHeader)
    expect(res.status).toBe(200)
    const events = parseSSE(await res.text())
    expect(capturedQueryParamsAll[0]?.options.maxTurns).toBe(4)
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    const toolBlocks = events.flatMap(({ event, data }) => {
      const block = data.content_block as { type?: string; id?: string; name?: string } | undefined
      return event === "content_block_start" && block?.type === "tool_use" ? [`${block.id}:${block.name}`] : []
    })
    expect(toolBlocks).toEqual(["toolu_bare_bash:bash"])
    const terminalReasons = events.flatMap(({ event, data }) => {
      const delta = data.delta as { stop_reason?: string } | undefined
      return event === "message_delta" && typeof delta?.stop_reason === "string" ? [delta.stop_reason] : []
    })
    expect(terminalReasons).toEqual(["tool_use"])
    expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
    expect(lookupSharedSession(`${sessionHeader}-${TEST_RUN_ID}`)).toBeUndefined()
  })

  it("stream: an uncaptured call without CLI rejection still errors at the deferred budget", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "1"
    const tools = [
      { name: "bash", input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } },
      { name: "lsp_diagnostics", defer_loading: true, input_schema: { type: "object", properties: { file: { type: "string" } } } },
    ]
    mockMessages = [
      messageStart("msg_deferred_unproven"),
      toolUseBlockStart(0, "bash", "toolu_unproven"),
      inputJsonDelta(0, '{"command":"ls"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_unproven", name: "bash", input: { command: "ls" } },
      ]), test_skip_pre_tool_hook: true },
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (4)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools,
      messages: [{ role: "user", content: "list the files" }],
    }, "es-deferred-unproven")
    const events = parseSSE(await res.text())
    expect(capturedQueryParamsAll[0]?.options.maxTurns).toBe(4)
    expect(events.filter(e => e.event === "error")).toHaveLength(1)
  })

  // When fine-grained tool streaming is on, a model that edits a tab-indented
  // file can put a raw TAB inside a string of its edit arguments. Claude Code
  // cannot parse them, rejects the call with InputValidationError before
  // PreToolUse, and hits the one-turn cap. The client already holds the
  // complete streamed call (Pi repairs that JSON), but got an SSE api_error
  // frame, "Reached maximum number of turns (1)", instead.
  const EDIT_TOOL = {
    name: "edit",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        edits: { type: "array", items: { type: "object",
          properties: { oldText: { type: "string" }, newText: { type: "string" } } } },
      },
      required: ["path", "edits"],
    },
  }
  // Split mid-string, as the API streams it; the TABs are literal.
  const RAW_TAB_EDIT_DELTAS = [
    '{"path": "/repo/lib/render.ts", "edits": [{"oldText":"\tlet text = \\"\\";\\n',
    '\\tif (x) {","newText":"\tlet text = \\"y\\";"}]}',
  ]
  const RAW_TAB_EDIT_INPUT = {
    path: "/repo/lib/render.ts",
    edits: [{ oldText: "\tlet text = \"\";\n\tif (x) {", newText: "\tlet text = \"y\";" }],
  }
  const unparsedInputMessage = (toolUseId: string, raw: string) => ({
    ...userDenyMessage(toolUseId),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: true,
        content: "<tool_use_error>InputValidationError: mcp__oc__edit was called with input that could not be parsed as JSON.\n" +
          `You sent (first ${Math.min(raw.length, 200)} of ${raw.length} bytes): ${raw.slice(0, 200)}\n` +
          "Common causes: unescaped backslashes in file paths (use / or \\\\), unescaped control characters, or truncated output. Retry with valid JSON.</tool_use_error>" }],
    },
  })
  const rawTabEditTurn = (toolUseId: string, deltas: string[]) => {
    const raw = deltas.join("")
    return [
      messageStart(`msg_${toolUseId}`),
      { type: "stream_event", event: { type: "content_block_start", index: 0,
        content_block: { type: "thinking", thinking: "", signature: "" } } },
      blockStop(0),
      toolUseBlockStart(1, "mcp__oc__edit", toolUseId),
      ...deltas.map(delta => inputJsonDelta(1, delta)),
      blockStop(1),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: toolUseId, name: "mcp__oc__edit",
          input: { __unparsedToolInput: { raw, len: raw.length } } },
      ]), test_skip_pre_tool_hook: true },
      unparsedInputMessage(toolUseId, raw),
    ]
  }
  const deliveredToolInputs = (events: Array<{ event: string; data: any }>) => {
    const starts = new Map<number, { id: string; name: string; json: string }>()
    for (const { event, data } of events) {
      if (event === "content_block_start" && data.content_block?.type === "tool_use") {
        starts.set(data.index, { id: data.content_block.id, name: data.content_block.name, json: "" })
      } else if (event === "content_block_delta" && data.delta?.type === "input_json_delta") {
        const block = starts.get(data.index)
        if (block) block.json += data.delta.partial_json
      }
    }
    return [...starts.values()]
  }

  for (const flag of [undefined, "1"] as const) {
    it(`stream: a CLI-rejected raw-tab edit completes the Pi handoff (recovery flag ${flag ?? "unset"})`, async () => {
      if (flag === undefined) delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
      else process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = flag
      const sessionHeader = `es-raw-tab-edit-${flag ?? "unset"}`
      const pi = { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader, "user-agent": "pi/1.1.0" }
      mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
      const seed = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: false,
        tools: [EDIT_TOOL], messages: [{ role: "user", content: "seed" }],
      }, sessionHeader, pi)
      await seed.text()
      const sourceSessionId = lookupSharedSession(sessionHeader)?.claudeSessionId
      expect(sourceSessionId).toBeDefined()
      diagnosticLog.clear()

      mockMessages = [
        ...rawTabEditTurn("toolu_raw_tab", RAW_TAB_EDIT_DELTAS),
        { type: "result", subtype: "error_max_turns", is_error: true },
      ]
      mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
      const res = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [EDIT_TOOL],
        messages: [
          { role: "user", content: "seed" },
          { role: "assistant", content: "seed" },
          { role: "user", content: "fix the tab-indented file" },
        ],
      }, sessionHeader, pi)
      expect(res.status).toBe(200)
      const events = parseSSE(await res.text())
      expect(capturedQueryParamsAll[1]?.options.resume).toBe(sourceSessionId)
      expect(capturedQueryParamsAll[1]?.options.maxTurns).toBe(1)
      expect(events.filter(e => e.event === "error")).toHaveLength(0)
      const delivered = deliveredToolInputs(events)
      expect(delivered.map(({ id, name }) => `${id}:${name}`)).toEqual(["toolu_raw_tab:edit"])
      // The buffered repair path hands the client strict JSON, so a client
      // without Pi's own repair can run the call too.
      expect(JSON.parse(delivered[0]!.json)).toEqual(RAW_TAB_EDIT_INPUT)
      expect(stopReasons(events)).toEqual(["tool_use"])
      expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
      // The rejected SDK transcript is never offered for resume.
      expect(lookupSharedSession(sessionHeader)).toBeUndefined()
      const logs = diagnosticLog.getRecent({ limit: 50 }).map(entry => entry.message)
      expect(logs.some(line => line.includes("sdk_termination_recovered_uncaptured"))).toBe(true)
    })
  }

  // A tool with only string arguments is not buffered, so its raw deltas
  // reach the client as the model wrote them. The completeness check must
  // accept what the client repairs (Pi's parseJsonWithRepair) and nothing more.
  it("stream: a CLI-rejected unbuffered call with a raw newline completes the Pi handoff", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const bashTool = { name: "bash", input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } }
    const raw = '{"command":"printf \'a\nb\'"}'
    mockMessages = [
      messageStart("msg_raw_newline"),
      toolUseBlockStart(0, "mcp__oc__bash", "toolu_raw_newline"),
      inputJsonDelta(0, raw.slice(0, 20)),
      inputJsonDelta(0, raw.slice(20)),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_raw_newline", name: "mcp__oc__bash",
          input: { __unparsedToolInput: { raw, len: raw.length } } },
      ]), test_skip_pre_tool_hook: true },
      {
        ...unparsedInputMessage("toolu_raw_newline", raw),
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_raw_newline", is_error: true,
          content: "<tool_use_error>InputValidationError: mcp__oc__bash was called with input that could not be parsed as JSON.\n" +
            `You sent (first ${raw.length} of ${raw.length} bytes): ${raw}\nCommon causes: truncated output. Retry with valid JSON.</tool_use_error>` }] },
      },
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [bashTool],
      messages: [{ role: "user", content: "print two lines" }],
    }, "es-raw-newline", { "x-meridian-agent": "pi", "user-agent": "pi/1.1.0" })
    expect(res.status).toBe(200)
    const events = parseSSE(await res.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    const delivered = deliveredToolInputs(events)
    expect(delivered.map(({ id, name }) => `${id}:${name}`)).toEqual(["toolu_raw_newline:bash"])
    expect(delivered[0]!.json).toBe(raw)
    expect(stopReasons(events)).toEqual(["tool_use"])
  })

  // The rejection proves only the call it names. A result for another id, or
  // for another tool under the streamed id, must not authorize the handoff.
  for (const mismatch of ["id", "name"] as const) {
    it(`stream: an unparseable-input rejection with a mismatched ${mismatch} keeps the error frame`, async () => {
      delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
      diagnosticLog.clear()
      const turn = rawTabEditTurn("toolu_raw_tab_streamed", RAW_TAB_EDIT_DELTAS)
      const raw = RAW_TAB_EDIT_DELTAS.join("")
      const rejection = unparsedInputMessage(mismatch === "id" ? "toolu_raw_tab_other" : "toolu_raw_tab_streamed", raw)
      if (mismatch === "name") {
        const block = rejection.message.content[0]!
        rejection.message.content[0] = { ...block, content: block.content.replace("mcp__oc__edit was called", "mcp__oc__write was called") }
      }
      mockMessages = [
        ...turn.slice(0, -1),
        rejection,
        { type: "result", subtype: "error_max_turns", is_error: true },
      ]
      mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
      const res = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [EDIT_TOOL],
        messages: [{ role: "user", content: "fix the tab-indented file" }],
      }, `es-raw-tab-mismatch-${mismatch}`, { "x-meridian-agent": "pi", "user-agent": "pi/1.1.0" })
      const events = parseSSE(await res.text())
      expect(events.filter(e => e.event === "error")).toHaveLength(1)
      expect(stopReasons(events)).not.toContain("tool_use")
      const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
        .map(entry => entry.message).find(line => line.includes("reason=max_turns"))
      expect(failure).toContain("uncaptured_veto=disabled cli_rejected=1")
    })
  }

  it("stream: MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY=0 keeps the raw-tab rejection an error", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "0"
    diagnosticLog.clear()
    mockMessages = [
      ...rawTabEditTurn("toolu_raw_tab_off", RAW_TAB_EDIT_DELTAS),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [EDIT_TOOL],
      messages: [{ role: "user", content: "fix the tab-indented file" }],
    }, "es-raw-tab-edit-off", { "x-meridian-agent": "pi", "user-agent": "pi/1.1.0" })
    const events = parseSSE(await res.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(1)
    expect(stopReasons(events)).not.toContain("tool_use")
    const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
      .map(entry => entry.message).find(line => line.includes("reason=max_turns"))
    expect(failure).toContain("uncaptured_veto=disabled")
  })

  it("stream: a CLI-rejected call with truncated arguments stays an error and names the veto", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    diagnosticLog.clear()
    telemetryStore.clear()
    const requestId = `raw-tab-truncated-${TEST_RUN_ID}`
    mockMessages = [
      ...rawTabEditTurn("toolu_truncated", ['{"path": "/repo/lib/render.ts", "edits": [{"oldText":"\tlet']),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error(
      "Claude Code returned an error result: Reached maximum number of turns (1)\n" +
      "Subprocess stderr: Warning: Custom betas are only available for API key users. Ignoring provided betas.",
    )
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [EDIT_TOOL],
      messages: [{ role: "user", content: "fix the tab-indented file" }],
    }, "es-raw-tab-truncated", { "x-meridian-agent": "pi", "user-agent": "pi/1.1.0", "x-request-id": requestId })
    const events = parseSSE(await res.text())
    const errors = events.filter(e => e.event === "error")
    expect(errors).toHaveLength(1)
    const errPayload = errors[0]!.data as { error: { type: string; message: string } }
    expect(errPayload.error.type).toBe("api_error")
    expect(errPayload.error.message).toContain('"edit"')
    expect(errPayload.error.message).not.toContain("Reached maximum number of turns")
    expect(errPayload.error.message).not.toContain("Custom betas")
    expect(stopReasons(events)).not.toContain("tool_use")
    const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
      .map(entry => entry.message).find(line => line.includes("reason=max_turns"))
    expect(failure).toContain("uncaptured_veto=incomplete_json cli_rejected=1")
    const row = telemetryStore.getRecent({ limit: 50 }).find(entry => entry.requestId === requestId)
    expect(row?.status).toBe(502)
    expect(row?.error).toBe("api_error")
  })

  it("stream: resumed unbuffered CLI-rejected unparseable JSON preserves prior session lineage", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-unparseable-stream-resume"
    usedSessionKeys.add(sessionHeader)
    const writeTool = {
      name: "write",
      input_schema: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
      },
    }
    const pi = { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader, "user-agent": "pi/1.1.0" }
    mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
    const seed = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: false,
      tools: [writeTool], messages: [{ role: "user", content: "seed" }],
    }, sessionHeader, pi)
    expect(seed.status).toBe(200)
    await seed.text()
    const sourceSessionId = lookupSharedSession(sessionHeader)?.claudeSessionId
    expect(sourceSessionId).toBeDefined()
    diagnosticLog.clear()

    const raw = '{"path":"C:\\Users\\new","content":"x"}'
    mockMessages = [
      messageStart("msg_unparseable_write"),
      textBlockStart(0),
      textDelta(0, "I should add the gem spec."),
      blockStop(0),
      toolUseBlockStart(1, "mcp__oc__write", "toolu_unparseable_write"),
      inputJsonDelta(1, raw),
      blockStop(1),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "text", text: "I should add the gem spec." },
        { type: "tool_use", id: "toolu_unparseable_write", name: "mcp__oc__write", input: { __unparsedToolInput: { raw, len: raw.length } } },
      ]), test_skip_pre_tool_hook: true },
      {
        ...unparsedInputMessage("toolu_unparseable_write", raw),
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_unparseable_write", is_error: true,
          content: "<tool_use_error>InputValidationError: mcp__oc__write was called with input that could not be parsed as JSON.\n" +
            `You sent (first ${raw.length} of ${raw.length} bytes): ${raw}\nCommon causes: unescaped backslashes. Retry with valid JSON.</tool_use_error>` }] },
      },
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error(
      "Claude Code returned an error result: Reached maximum number of turns (1)\nSubprocess stderr: Warning: Custom betas",
    )
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [writeTool],
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "write the file" },
      ],
    }, sessionHeader, pi)
    const events = parseSSE(await res.text())
    const errors = events.filter(e => e.event === "error")
    expect(errors).toHaveLength(1)
    const errPayload = errors[0]!.data as { error: { type: string; message: string } }
    expect(errPayload.error.type).toBe("api_error")
    expect(errPayload.error.message).toContain('"write"')
    expect(errPayload.error.message).not.toContain("Reached maximum number of turns")
    expect(errPayload.error.message).not.toContain("Custom betas")
    expect(stopReasons(events)).not.toContain("tool_use")
    expect(capturedQueryParamsAll[1]?.options.resume).toBe(sourceSessionId)
    expect(capturedQueryParamsAll[1]?.options.maxTurns).toBe(1)
    const rejectedForkId = capturedQueryParamsAll[1]?.options.sessionId
    expect(rejectedForkId).not.toBe(sourceSessionId)
    await waitForLifecycleState(rejectedForkId, "retired")
    // Source mapping stays intact so the client's retry resumes the clean turn.
    expect(lookupSharedSession(sessionHeader)?.claudeSessionId).toBe(sourceSessionId)
    const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
      .map(entry => entry.message).find(line => line.includes("reason=max_turns"))
    expect(failure).toContain("uncaptured_veto=incomplete_json cli_rejected=1")

    mockTerminalError = undefined
    mockMessages = [
      messageStart("msg_write_retry"),
      textBlockStart(0),
      textDelta(0, "retrying cleanly"),
      blockStop(0),
      messageDelta("end_turn"),
      messageStop(),
      assistantMessage([{ type: "text", text: "retrying cleanly" }]),
    ]
    const retry = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [writeTool],
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "write the file" },
      ],
    }, sessionHeader, pi)
    expect(retry.status).toBe(200)
    const retryEvents = parseSSE(await retry.text())
    expect(retryEvents.filter(e => e.event === "error")).toHaveLength(0)
    expect(capturedQueryParamsAll[2]?.options.resume).toBe(sourceSessionId)
  })

  it("stream: parallel turn with one unrejected call does not rewrite max_turns error", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const raw = '{"path":"/repo/a.ts","edits":[{"oldText":"a'
    mockMessages = [
      messageStart("msg_partial_reject"),
      toolUseBlockStart(0, "mcp__oc__edit", "toolu_bad_edit"),
      inputJsonDelta(0, raw),
      blockStop(0),
      toolUseBlockStart(1, "mcp__oc__edit", "toolu_other_edit"),
      inputJsonDelta(1, '{"path":"/repo/b.ts","edits":[]}'),
      blockStop(1),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_bad_edit", name: "mcp__oc__edit", input: { __unparsedToolInput: { raw, len: raw.length } } },
        { type: "tool_use", id: "toolu_other_edit", name: "mcp__oc__edit", input: { path: "/repo/b.ts", edits: [] } },
      ]), test_skip_pre_tool_hook: true },
      unparsedInputMessage("toolu_bad_edit", raw),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [EDIT_TOOL],
      messages: [{ role: "user", content: "edit two files" }],
    }, "es-partial-cli-reject", { "x-meridian-agent": "pi", "user-agent": "pi/1.1.0" })
    const errors = parseSSE(await res.text()).filter(e => e.event === "error")
    expect(errors).toHaveLength(1)
    const errPayload = errors[0]!.data as { error: { type: string; message: string } }
    expect(errPayload.error.message).toContain("Reached maximum number of turns (1)")
  })

  it("non-stream: resumed CLI-rejected unparseable JSON returns 502 without leaking max_turns and preserves session lineage", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-unparseable-nonstream-resume"
    const sessionKey = `${sessionHeader}-${TEST_RUN_ID}`
    const requestId = `unparseable-nonstream-${TEST_RUN_ID}`
    mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
    const seed = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: false,
      tools: [EDIT_TOOL], messages: [{ role: "user", content: "seed" }],
    }, sessionHeader)
    expect(seed.status).toBe(200)
    const sourceSessionId = lookupSharedSession(sessionKey)?.claudeSessionId
    expect(sourceSessionId).toBeDefined()
    diagnosticLog.clear()

    mockMessages = [
      ...rawTabEditTurn("toolu_ns_truncated", ['{"path": "/repo/lib/render.ts", "edits": [{"oldText":"\tlet']),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error(
      "Claude Code returned an error result: Reached maximum number of turns (1)\nSubprocess stderr: Warning: Custom betas",
    )
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "edit the file" },
      ],
    }, sessionHeader, { "x-request-id": requestId })
    expect(res.status).toBe(502)
    const body = await res.json() as { type: string; error: { type: string; message: string } }
    expect(body.type).toBe("error")
    expect(body.error.type).toBe("api_error")
    expect(body.error.message).toContain('"edit"')
    expect(body.error.message).not.toContain("Reached maximum number of turns")
    expect(body.error.message).not.toContain("Custom betas")
    const rejectedForkId = capturedQueryParamsAll[1]?.options.sessionId
    expect(capturedQueryParamsAll[1]?.options.resume).toBe(sourceSessionId)
    expect(rejectedForkId).not.toBe(sourceSessionId)
    await waitForLifecycleState(rejectedForkId, "retired")
    expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe(sourceSessionId)
    const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
      .map(entry => entry.message).find(line => line.includes(requestId))
    expect(failure).toContain("reason=max_turns")
    expect(failure).toContain("uncaptured_veto=incomplete_json cli_rejected=1")
  })

  it("non-stream: CLI-rejected unparseable JSON without stream_event deltas returns 502", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const raw = '{"path":"/repo/a.ts","edits":[{"oldText":"a'
    mockMessages = [
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_ns_no_stream", name: "mcp__oc__edit", input: { __unparsedToolInput: { raw, len: raw.length } } },
      ]), test_skip_pre_tool_hook: true },
      unparsedInputMessage("toolu_ns_no_stream", raw),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
      messages: [{ role: "user", content: "edit the file" }],
    }, "es-unparseable-nonstream-nodelta")
    expect(res.status).toBe(502)
    const body = await res.json() as { error: { type: string; message: string } }
    expect(body.error.type).toBe("api_error")
    expect(body.error.message).toContain('"edit"')
    expect(body.error.message).not.toContain("Reached maximum number of turns")
  })

  it("non-stream: kill switch and mismatched rejection id keep the original 500 error", async () => {
    const raw = '{"path":"/repo/a.ts","edits":[{"oldText":"a'
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "0"
    mockMessages = [
      ...rawTabEditTurn("toolu_ns_off", [raw]),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const off = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
      messages: [{ role: "user", content: "edit the file" }],
    }, "es-unparseable-nonstream-off")
    expect(off.status).toBe(500)
    expect(await off.text()).toContain("Reached maximum number of turns (1)")

    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    mockMessages = [
      ...rawTabEditTurn("toolu_ns_mismatch", [raw]).slice(0, -1),
      unparsedInputMessage("toolu_ns_other", raw),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    const mismatch = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
      messages: [{ role: "user", content: "edit the file" }],
    }, "es-unparseable-nonstream-mismatch")
    expect(mismatch.status).toBe(500)
    expect(await mismatch.text()).toContain("Reached maximum number of turns (1)")
  })

  for (const fallback of [
    {
      name: "resume replay",
      error: "No message found with message.uuid",
      keySuffix: "resume-replay",
    },
    {
      name: "model fallback",
      error: "You're out of extra usage",
      keySuffix: "model-fallback",
    },
  ] as const) {
    it(`stream: ${fallback.name} after lifting maxTurns resets maxTurns and CLI rejection state for unparseable tool JSON`, async () => {
      delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
      const sessionHeader = `es-unparseable-stream-${fallback.keySuffix}-${TEST_RUN_ID}`
      usedSessionKeys.add(sessionHeader)
      const requestId = `unparseable-stream-${fallback.keySuffix}-${TEST_RUN_ID}`
      const pi = { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader, "user-agent": "pi/1.1.0" }
      mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
      const seed = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
        messages: [{ role: "user", content: "seed" }],
      }, sessionHeader, pi)
      expect(seed.status).toBe(200)
      const sourceSessionId = lookupSharedSession(sessionHeader)?.claudeSessionId
      expect(sourceSessionId).toBeDefined()

      diagnosticLog.clear()
      telemetryStore.clear()
      const raw = '{"path": "/repo/lib/render.ts", "edits": [{"oldText":"\\tlet'
      mockAttemptScripts = [
        {
          messages: [{ type: "result", subtype: "error_max_turns", is_error: true }],
          terminalError: new Error("Claude Code returned an error result: Reached maximum number of turns (1)"),
        },
        {
          messages: [unparsedInputMessage("toolu_stale_stream_rejection", raw)],
          terminalError: new Error(fallback.error),
        },
        {
          messages: [
            ...rawTabEditTurn(`toolu_stream_${fallback.keySuffix}`, [raw]),
            { type: "result", subtype: "error_max_turns", is_error: true },
          ],
          terminalError: new Error("Claude Code returned an error result: Reached maximum number of turns (1)"),
        },
      ]

      const res = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: true, tools: [EDIT_TOOL],
        messages: [
          { role: "user", content: "seed" },
          { role: "assistant", content: "seed" },
          { role: "user", content: "edit the file" },
        ],
      }, sessionHeader, { ...pi, "x-request-id": requestId })
      const events = parseSSE(await res.text())
      const errors = events.filter(e => e.event === "error")
      expect(errors).toHaveLength(1)
      const errPayload = errors[0]!.data as { error: { type: string; message: string } }
      expect(errPayload.error.type).toBe("api_error")
      expect(errPayload.error.message).toContain('"edit"')
      expect(errPayload.error.message).not.toContain("Reached maximum number of turns")
      expect(stopReasons(events)).not.toContain("tool_use")
      expect(capturedQueryParamsAll).toHaveLength(4)
      expect(capturedQueryParamsAll[1]?.options.resume).toBe(sourceSessionId)
      expect(capturedQueryParamsAll[1]?.options.maxTurns).toBe(1)
      expect(capturedQueryParamsAll[2]?.options.resume).toBe(sourceSessionId)
      expect(capturedQueryParamsAll[2]?.options.maxTurns).toBe(3)
      expect(capturedQueryParamsAll[3]?.options.resume).toBeUndefined()
      expect(capturedQueryParamsAll[3]?.options.maxTurns).toBe(1)
      const row = telemetryStore.getRecent({ limit: 50 }).find(entry => entry.requestId === requestId)
      expect(row?.status).toBe(502)
      expect(row?.error).toBe("api_error")
      const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
        .map(entry => entry.message).find(line => line.includes(requestId))
      expect(failure).toContain("reason=max_turns")
      expect(failure).toContain("uncaptured_veto=incomplete_json cli_rejected=1")
    })

    it(`non-stream: ${fallback.name} after lifting maxTurns resets maxTurns and CLI rejection state for unparseable tool JSON`, async () => {
      delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
      const sessionHeader = `es-unparseable-nonstream-${fallback.keySuffix}`
      const sessionKey = `${sessionHeader}-${TEST_RUN_ID}`
      usedSessionKeys.add(sessionKey)
      const requestId = `unparseable-ns-${fallback.keySuffix}-${TEST_RUN_ID}`
      mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
      const seed = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
        messages: [{ role: "user", content: "seed" }],
      }, sessionHeader)
      expect(seed.status).toBe(200)
      const sourceSessionId = lookupSharedSession(sessionKey)?.claudeSessionId
      expect(sourceSessionId).toBeDefined()

      diagnosticLog.clear()
      const raw = '{"path": "/repo/lib/render.ts", "edits": [{"oldText":"\\tlet'
      mockAttemptScripts = [
        {
          messages: [{ type: "result", subtype: "error_max_turns", is_error: true }],
          terminalError: new Error("Claude Code returned an error result: Reached maximum number of turns (1)"),
        },
        {
          messages: [unparsedInputMessage("toolu_stale_ns_rejection", raw)],
          terminalError: new Error(fallback.error),
        },
        {
          messages: [
            ...rawTabEditTurn(`toolu_ns_${fallback.keySuffix}`, [raw]),
            { type: "result", subtype: "error_max_turns", is_error: true },
          ],
          terminalError: new Error("Claude Code returned an error result: Reached maximum number of turns (1)"),
        },
      ]

      const res = await post(app, {
        model: "claude-opus-4-5", max_tokens: 400, stream: false, tools: [EDIT_TOOL],
        messages: [
          { role: "user", content: "seed" },
          { role: "assistant", content: "seed" },
          { role: "user", content: "edit the file" },
        ],
      }, sessionHeader, { "x-request-id": requestId })
      expect(res.status).toBe(502)
      const body = await res.json() as { type: string; error: { type: string; message: string } }
      expect(body.type).toBe("error")
      expect(body.error.type).toBe("api_error")
      expect(body.error.message).toContain('"edit"')
      expect(body.error.message).not.toContain("Reached maximum number of turns")
      expect(capturedQueryParamsAll).toHaveLength(4)
      expect(capturedQueryParamsAll[1]?.options.resume).toBe(sourceSessionId)
      expect(capturedQueryParamsAll[1]?.options.maxTurns).toBe(1)
      expect(capturedQueryParamsAll[2]?.options.resume).toBe(sourceSessionId)
      expect(capturedQueryParamsAll[2]?.options.maxTurns).toBe(3)
      expect(capturedQueryParamsAll[3]?.options.resume).toBeUndefined()
      expect(capturedQueryParamsAll[3]?.options.maxTurns).toBe(1)
      const failure = diagnosticLog.getRecent({ limit: 50, category: "error" })
        .map(entry => entry.message).find(line => line.includes(requestId))
      expect(failure).toContain("reason=max_turns")
      expect(failure).toContain("uncaptured_veto=incomplete_json cli_rejected=1")
    })
  }

  // Deferred tools lift the cap to 4. After the rejection the model retries
  // with valid JSON under the registered name; the hook drops that retry as
  // the hidden digest, and the turn still ends at max_turns.
  it("stream: a CLI-rejected raw-tab edit recovers at the deferred-tools turn budget", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-raw-tab-deferred"
    const tools = [EDIT_TOOL,
      { name: "lsp_diagnostics", defer_loading: true, input_schema: { type: "object", properties: { file: { type: "string" } } } }]
    mockMessages = [
      ...rawTabEditTurn("toolu_raw_tab_deferred", RAW_TAB_EDIT_DELTAS),
      assistantMessage([{ type: "tool_use", id: "toolu_raw_tab_retry", name: "mcp__oc__edit", input: RAW_TAB_EDIT_INPUT }]),
      userDenyMessage("toolu_raw_tab_retry"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (4)")
    const res = await post(app, {
      model: "claude-opus-4-5", max_tokens: 400, stream: true, tools,
      messages: [{ role: "user", content: "fix the tab-indented file" }],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader, "user-agent": "pi/1.1.0" })
    expect(res.status).toBe(200)
    const events = parseSSE(await res.text())
    expect(capturedQueryParamsAll[0]?.options.maxTurns).toBe(4)
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(deliveredToolInputs(events).map(({ id, name }) => `${id}:${name}`)).toEqual(["toolu_raw_tab_deferred:edit"])
    expect(stopReasons(events)).toEqual(["tool_use"])
    expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
    expect(lookupSharedSession(sessionHeader)).toBeUndefined()
  })

  it("stream: explicit empty tools do not spend the recovered grant", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-pi-recovery-empty-tools"
    mockMessages = [
      messageStart("msg_empty_tools_refusal"),
      toolUseBlockStart(0, "read", "toolu_empty_tools"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_empty_tools", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_empty_tools", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const recovered = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [READ_TOOL], messages: [{ role: "user", content: "call read" }],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    expect(await recovered.text()).toContain('"stop_reason":"tool_use"')

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "no tools requested" }])]
    const continuation = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      tools: [],
      messages: [
        { role: "user", content: "call read" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_empty_tools", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "toolu_empty_tools", content: "file contents" },
        ] },
      ],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    expect((await continuation.json()).content).toContainEqual({ type: "text", text: "no tools requested" })
    expect(capturedQueryParamsAll[1]?.options.allowedTools ?? []).not.toContain("mcp__oc__read")
  })

  it("stream: headerless Pi continues an unavailable tool without inheriting another loop", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const pi = { "x-meridian-agent": "pi", "user-agent": "pi/0.85.0" }
    mockMessages = [
      messageStart("msg_headerless_refusal"),
      toolUseBlockStart(0, "read", "toolu_headerless"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_headerless", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_headerless", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const recovered = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [READ_TOOL], messages: [{ role: "user", content: "headerless call read" }],
    }, "unused-headerless", pi)
    expect(await recovered.text()).toContain('"stop_reason":"tool_use"')

    // Same fingerprint, different CLI tool-use ID: the second loop must not
    // replace the first loop's pending grant.
    const globTool = { name: "glob", input_schema: { type: "object",
      properties: { pattern: { type: "string" } }, required: ["pattern"] } }
    mockMessages = [
      messageStart("msg_headerless_glob"),
      toolUseBlockStart(0, "glob", "toolu_headerless_glob"),
      inputJsonDelta(0, '{"pattern":"*.ts"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_headerless_glob", name: "glob", input: { pattern: "*.ts" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_headerless_glob", "glob"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    const recoveredGlob = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [globTool], messages: [{ role: "user", content: "headerless call read" }],
    }, "unused-headerless", pi)
    expect(await recoveredGlob.text()).toContain('"stop_reason":"tool_use"')

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "different loop" }])]
    const unrelated = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "headerless call read" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_other_loop", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "toolu_other_loop", content: "not this call" },
        ] },
      ],
    }, "unused-headerless", pi)
    expect((await unrelated.json()).content).toContainEqual({ type: "text", text: "different loop" })
    expect(capturedQueryParamsAll[2]?.options.allowedTools ?? []).not.toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[2]?.options.allowedTools ?? []).not.toContain("mcp__oc__glob")

    mockMessages = [assistantMessage([{ type: "text", text: "new task" }])]
    const fresh = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "headerless call read" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_headerless", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_headerless", content: "file contents" }] },
        { role: "assistant", content: "Already processed" },
        { role: "user", content: "A new request" },
      ],
    }, "unused-headerless", pi)
    expect((await fresh.json()).content).toContainEqual({ type: "text", text: "new task" })
    expect(capturedQueryParamsAll[3]?.options.allowedTools ?? []).not.toContain("mcp__oc__read")

    mockMessages = [assistantMessage([{ type: "text", text: "continued" }])]
    const continuation = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "headerless call read" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_headerless", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "toolu_headerless", content: "file contents" },
        ] },
      ],
    }, "unused-headerless", pi)
    expect((await continuation.json()).content).toContainEqual({ type: "text", text: "continued" })
    expect(capturedQueryParamsAll[4]?.options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[4]?.options.allowedTools).toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[4]?.options.allowedTools).not.toContain("mcp__oc__glob")

    mockMessages = [assistantMessage([{ type: "text", text: "glob continued" }])]
    const globContinuation = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "headerless call read" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_headerless_glob", name: "glob", input: { pattern: "*.ts" } },
        ] },
        { role: "user", content: [
          { type: "tool_result", tool_use_id: "toolu_headerless_glob", content: "matched files" },
        ] },
      ],
    }, "unused-headerless", pi)
    expect((await globContinuation.json()).content).toContainEqual({ type: "text", text: "glob continued" })
    expect(capturedQueryParamsAll[5]?.options.allowedTools).toContain("mcp__oc__glob")
    expect(capturedQueryParamsAll[5]?.options.allowedTools).not.toContain("mcp__oc__read")
  })

  for (const earlyStopEnabled of [false, true]) for (const missingUuid of ["none", "first", "later", "both"]) {
    it(`JSON turn identity hides a new digest call (${JSON.stringify({ earlyStopEnabled, missingUuid })})`, async () => {
      if (!earlyStopEnabled) process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP = "0"
      const sessionKey = `json-turn-identity-${earlyStopEnabled}-${missingUuid}-${TEST_RUN_ID}`
      usedSessionKeys.add(sessionKey)
      const headers = { "x-meridian-agent": "pi", "user-agent": "pi/1.4.0", "x-session-affinity": sessionKey }
      const calls = [0, 1].map(index => ({ type: "tool_use", id: `turn1-${index}`, name: "read",
        input: { file_path: `/file-${index}` } }))
      const fragments = calls.map((call, index) => {
        const fragment = assistantMessage([call])
        fragment.message.id = "msg_visible_tools"
        return { ...fragment, ...((missingUuid === "both" || missingUuid === (index === 0 ? "first" : "later")) ? { uuid: undefined } : {}), test_skip_pre_tool_hook: true }
      })
      const hidden = assistantMessage([
        { type: "text", text: "TURN2_PRIVATE_TEXT" },
        { type: "thinking", thinking: "TURN2_PRIVATE_THINKING", signature: "hidden-signature" },
        { type: "tool_use", id: "turn2-new-call", name: "read", input: { file_path: "/hidden" } },
      ])
      hidden.message.id = "msg_hidden_retry"
      const tools = [READ_TOOL, { name: "lsp_diagnostics", defer_loading: true,
        input_schema: { type: "object", properties: { file: { type: "string" } } } }]
      // Bare-name refusals bypass the hook/held-deny release. All results arrive
      // before the first turn's wire boundary; no assistant/user follows it
      // until the hidden model turn is already generating.
      mockMessages = [messageStart("msg_visible_tools"),
        ...calls.flatMap((call, index) => [toolUseBlockStart(index, call.name, call.id),
          inputJsonDelta(index, JSON.stringify(call.input)), fragments[index]!, blockStop(index)]),
        ...calls.map(call => unavailableToolMessage(call.id, call.name)),
        messageDelta("tool_use"), messageStop(), messageStart("msg_hidden_retry"),
        { ...hidden, test_skip_pre_tool_hook: true },
        messageDelta("end_turn"), messageStop(), { type: "result", subtype: "success", is_error: false },
      ]
      const messages = [{ role: "user", content: "read both files" }]
      const response = await post(app, { model: "opus[1m]", max_tokens: 400, stream: false, tools, messages }, "unused", headers)
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.content).toEqual(calls)
      expect(body.stop_reason).toBe("tool_use")
      expect(JSON.stringify(body)).not.toContain("TURN2_PRIVATE")
      expect(JSON.stringify(body)).not.toContain("turn2-new-call")
      expect(capturedQueryParamsAll[0].options.maxTurns).toBeGreaterThan(1)
      expect(yieldedCount).toBe(mockMessages.length)
    })
  }

  for (const missingId of ["first", "later", "both", "empty", "different"]) {
    it(`JSON turn identity fails closed for unproven fragment membership (${missingId})`, async () => {
      const first = assistantMessage([{ type: "tool_use", id: "visible", name: "read", input: { file_path: "/visible" } }])
      const later = assistantMessage([
        { type: "text", text: "UNPROVEN_TEXT" },
        { type: "thinking", thinking: "UNPROVEN_THOUGHT", signature: "unproven" },
        { type: "tool_use", id: "unproven", name: "read", input: { file_path: "/unproven" } },
      ])
      first.message.id = "msg_tools"
      later.message.id = "msg_tools"
      // Omit IDs at runtime without weakening the SDK's declared message type.
      const firstMessage = { ...first.message, ...(["first", "both"].includes(missingId) ? { id: undefined } : {}) }
      const laterMessage = { ...later.message, id: missingId === "different" ? "msg_other"
        : missingId === "empty" ? "" : ["later", "both"].includes(missingId) ? undefined : "msg_tools" }
      mockMessages = [
        { ...first, message: firstMessage, test_skip_pre_tool_hook: true },
        { ...later, message: laterMessage, test_skip_pre_tool_hook: true },
        { type: "result", subtype: "success", is_error: false },
      ]
      const response = await post(app, { model: "opus[1m]", max_tokens: 400, stream: false,
        tools: [READ_TOOL], messages: [{ role: "user", content: "read visible file" }],
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.content).toEqual(first.message.content)
      expect(body.stop_reason).toBe("tool_use")
      expect(JSON.stringify(body)).not.toContain("UNPROVEN")
    })
  }

  for (const missingUuid of ["none", "first", "later", "both"]) {
    it(`JSON same-response UUID follows the final fragment after settlement (${missingUuid})`, async () => {
      const sessionKey = `json-fragment-uuid-${missingUuid}-${TEST_RUN_ID}`
      usedSessionKeys.add(sessionKey)
      const headers = { "x-meridian-agent": "pi", "user-agent": "pi/1.4.0", "x-session-affinity": sessionKey }
      const calls = [0, 1].map(index => ({ type: "tool_use", id: `uuid-call-${index}`, name: "read",
        input: { file_path: `/file-${index}` } }))
      const fragments = calls.map((call, index) => {
        const fragment = assistantMessage([call])
        fragment.message.id = "msg_uuid_fragments"
        return { ...fragment,
          ...((missingUuid === "both" || missingUuid === (index === 0 ? "first" : "later")) ? { uuid: undefined } : {}),
          test_skip_pre_tool_hook: true }
      })
      const hidden = assistantMessage([{ type: "text", text: "PRIVATE_UUID_DIGEST" }])
      // No partial events: settlement may precede the final assistant fragment.
      mockMessages = [fragments[0]!, userDenyMessage(calls[0]!.id), fragments[1]!,
        userDenyMessage(calls[1]!.id), hidden,
        { type: "result", subtype: "success", is_error: false }]
      const response = await post(app, { model: "opus[1m]", max_tokens: 400, stream: false,
        tools: [READ_TOOL], messages: [{ role: "user", content: "read both files" }],
      }, "unused", headers)
      expect(response.status).toBe(200)
      expect((await response.json()).content).toEqual(calls)
      const stored = lookupSharedSession(sessionKey)
      if (missingUuid === "both") {
        expect(stored).toBeUndefined()
      } else {
        expect(stored).toBeDefined()
        expect(stored?.sdkMessageUuids?.at(-1)).toBe(fragments[1]!.uuid ?? null)
        expect(stored?.sdkMessageUuids).not.toContain(hidden.uuid)
      }
    })
  }

  it("JSON structured-output retry records the successful internal attempt UUID", async () => {
    const sessionKey = `json-structured-retry-${TEST_RUN_ID}`
    usedSessionKeys.add(sessionKey)
    const headers = { "x-meridian-agent": "pi", "user-agent": "pi/1.4.0", "x-session-affinity": sessionKey }
    const rejectedUuid = "11111111-1111-4111-8111-111111111111"
    const acceptedUuid = "22222222-2222-4222-8222-222222222222"
    const rejected = assistantMessage([
      { type: "tool_use", id: "structured-rejected", name: "StructuredOutput", input: { answer: 1 } },
    ])
    rejected.message.id = "msg_A"
    rejected.uuid = rejectedUuid
    const accepted = assistantMessage([
      { type: "tool_use", id: "structured-accepted", name: "StructuredOutput", input: { answer: "ok" } },
    ])
    accepted.message.id = "msg_B"
    accepted.uuid = acceptedUuid
    const schema = {
      type: "object",
      properties: { answer: { type: "string" } },
      required: ["answer"],
      additionalProperties: false,
    }
    mockMessages = [
      { ...rejected, test_skip_pre_tool_hook: true },
      {
        type: "user",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "structured-rejected",
            content: "Output does not match the required schema", is_error: true }],
        },
        parent_tool_use_id: null,
        uuid: crypto.randomUUID(),
        session_id: "test-session",
      },
      { ...accepted, test_skip_pre_tool_hook: true },
      { type: "result", subtype: "success", is_error: false, structured_output: { answer: "ok" } },
    ]
    const response = await post(app, {
      model: "opus[1m]", max_tokens: 400, stream: false,
      messages: [{ role: "user", content: "Return an answer." }],
      output_config: { format: { type: "json_schema", schema } },
    }, "unused", headers)
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.content).toEqual([{ type: "text", text: '{"answer":"ok"}' }])
    expect(body.stop_reason).toBe("end_turn")
    expect(JSON.stringify(body)).not.toContain("structured-rejected")
    expect(JSON.stringify(body)).not.toContain("structured-accepted")
    const stored = lookupSharedSession(sessionKey)
    expect(stored?.sdkMessageUuids?.at(-1)).toBe(acceptedUuid)
    expect(stored?.sdkMessageUuids).not.toContain(rejectedUuid)
  })

  for (const stream of [false, true]) for (const count of [2, 3]) for (const lateMetadata of [false, true]) {
    it(`fragmented refused batch forwards every call (${JSON.stringify({ stream, count, lateMetadata })})`, async () => {
      const sessionKey = `fragmented-refused-${stream}-${count}-${lateMetadata}-${TEST_RUN_ID}`
      usedSessionKeys.add(sessionKey)
      const headers = { "x-meridian-agent": "pi", "user-agent": "pi/1.4.0", "x-session-affinity": sessionKey }
      const calls = Array.from({ length: count }, (_, index) => ({
        type: "tool_use", id: `refused-${index}`, name: "read", input: { file_path: `/file-${index}` },
      }))
      const fragments = calls.map(call => {
        const fragment = assistantMessage([call])
        fragment.message.id = "msg_fragmented_refused"
        return { ...fragment, test_skip_pre_tool_hook: true }
      })
      const digest = assistantMessage([{ type: "text", text: "hidden digest" }])
      digest.message.id = "msg_hidden_digest"
      const refusals = calls.map(call => unavailableToolMessage(call.id, call.name))
      const tools = [READ_TOOL, { name: "lsp_diagnostics", defer_loading: true,
        input_schema: { type: "object", properties: { file: { type: "string" } } } }]
      mockMessages = [
        messageStart("msg_fragmented_refused"),
        ...calls.flatMap((call, index) => [
          toolUseBlockStart(index, call.name, call.id), inputJsonDelta(index, JSON.stringify(call.input)),
          ...(lateMetadata ? [] : [fragments[index]!]), blockStop(index),
        ]),
        messageDelta("tool_use"), messageStop(),
        ...(lateMetadata ? [fragments[0]!, ...refusals, ...fragments.slice(1)] : refusals),
        messageStart("msg_hidden_digest"), textBlockStart(0), textDelta(0, "hidden digest"), blockStop(0),
        messageDelta("end_turn"), messageStop(), digest,
        { type: "result", subtype: "success", is_error: false },
      ]
      const messages = [{ role: "user", content: "read every file" }]
      const response = await post(app, {
        model: "opus[1m]", max_tokens: 400, stream, tools, messages,
      }, "unused", headers)
      const body = await response.text()
      expect(response.status).toBe(200)
      expect(body).not.toContain("hidden digest")
      expect(body).not.toContain("event: error")
      let delivered: unknown[]
      if (stream) {
        const events = parseSSE(body).map(row => ({ ...row, data: row.data as {
          index?: number
          content_block?: Record<string, unknown>
          delta?: { type?: string; partial_json?: string; stop_reason?: string }
        } }))
        delivered = events.filter(row => row.event === "content_block_start").map(row => ({
          ...row.data.content_block,
          input: JSON.parse(events.filter(delta => delta.event === "content_block_delta" &&
            delta.data.index === row.data.index && delta.data.delta?.type === "input_json_delta")
            .map(delta => delta.data.delta?.partial_json).join("")),
        }))
        expect(events.find(row => row.event === "message_delta")?.data.delta?.stop_reason).toBe("tool_use")
      } else {
        const json = JSON.parse(body)
        delivered = json.content
        expect(json.stop_reason).toBe("tool_use")
      }
      expect(delivered).toEqual(calls)
      expect(capturedQueryParamsAll[0].options.maxTurns).toBe(4)
      expect(yieldedCount).toBe(mockMessages.length)
    })
  }

  for (const scenario of [
    {
      name: "first-captured-second-refused",
      hookIndex: 0,
      toolChoice: { type: "tool", name: "read" },
      expectNormalizedFirstInput: true,
    },
    {
      name: "both-refused",
      hookIndex: -1,
      toolChoice: { type: "tool", name: "read", disable_parallel_tool_use: true },
      expectNormalizedFirstInput: false,
    },
    {
      name: "first-refused-second-captured",
      hookIndex: 1,
      toolChoice: { type: "auto", disable_parallel_tool_use: true },
      expectNormalizedFirstInput: false,
    },
  ] as const) {
    it(`JSON forceSingleToolUse caps CLI-refused parallel overflow and replays cleanly (${scenario.name})`, async () => {
      const sessionKey = `json-forced-single-refused-${scenario.name}-${TEST_RUN_ID}`
      const requestId = `req-${sessionKey}`
      usedSessionKeys.add(sessionKey)
      telemetryStore.clear()
      const dropReasons: Array<Record<string, unknown> | undefined> = []
      mockLogObserver = (event, fields) => {
        if (event === "passthrough.extra_tool_use_dropped") dropReasons.push(fields)
      }
      const headers = {
        "x-meridian-agent": "pi",
        "user-agent": "pi/1.4.0",
        "x-session-affinity": sessionKey,
        "x-request-id": requestId,
      }
      const calls = [
        {
          type: "tool_use",
          id: `forced-single-${scenario.name}-0`,
          name: "read",
          input: scenario.expectNormalizedFirstInput
            ? { filePath: "/file-0" }
            : { file_path: "/file-0" },
        },
        {
          type: "tool_use",
          id: `forced-single-${scenario.name}-1`,
          name: "read",
          input: { file_path: "/file-1" },
        },
      ]
      const expectedFirstCall = {
        type: "tool_use",
        id: calls[0]!.id,
        name: "read",
        input: { file_path: "/file-0" },
      }
      const fragments = calls.map(call => {
        const fragment = assistantMessage([call])
        fragment.message.id = "msg_forced_single_refused"
        return { ...fragment, test_skip_pre_tool_hook: true }
      })
      const digest = assistantMessage([{ type: "text", text: "HIDDEN_FORCED_SINGLE_DIGEST" }])
      digest.message.id = "msg_hidden_forced_single_digest"
      const tools = [READ_TOOL, { name: "lsp_diagnostics", defer_loading: true,
        input_schema: { type: "object", properties: { file: { type: "string" } } } }]
      const hookedCall = scenario.hookIndex >= 0 ? calls[scenario.hookIndex] : undefined
      mockMessages = [
        messageStart("msg_forced_single_refused"),
        ...calls.flatMap((call, index) => [
          toolUseBlockStart(index, call.name, call.id),
          inputJsonDelta(index, JSON.stringify(call.input)),
          fragments[index]!,
          blockStop(index),
        ]),
        messageDelta("tool_use"),
        messageStop(),
        ...(hookedCall
          ? [
              {
                type: "test_pre_tool_hook",
                tool_name: hookedCall.name,
                tool_use_id: hookedCall.id,
                tool_input: hookedCall.input,
              },
              userDenyMessage(hookedCall.id),
            ]
          : []),
        ...calls
          .filter((_, index) => index !== scenario.hookIndex)
          .map(call => unavailableToolMessage(call.id, call.name)),
        messageStart("msg_hidden_forced_single_digest"),
        textBlockStart(0),
        textDelta(0, "HIDDEN_FORCED_SINGLE_DIGEST"),
        blockStop(0),
        messageDelta("end_turn"),
        messageStop(),
        digest,
        { type: "result", subtype: "success", is_error: false },
      ]

      const firstMessages = [{ role: "user", content: "read only the first file" }]
      const firstResponse = await post(app, {
        model: "opus[1m]",
        max_tokens: 400,
        stream: false,
        tools,
        tool_choice: scenario.toolChoice,
        messages: firstMessages,
      }, "unused", headers)
      const firstBody = await firstResponse.json() as {
        content: unknown[]
        stop_reason: string
      }
      expect(firstResponse.status).toBe(200)
      expect(firstBody.stop_reason).toBe("tool_use")
      expect(firstBody.content).toEqual([expectedFirstCall])
      expect(JSON.stringify(firstBody)).not.toContain(calls[1]!.id)
      expect(JSON.stringify(firstBody)).not.toContain("HIDDEN_FORCED_SINGLE_DIGEST")
      expect(dropReasons).toEqual([{ name: "read", reason: "forced_single" }])
      // Diverging SDK transcript contains both calls, so it must not be stored for resume.
      expect(lookupSharedSession(sessionKey)).toBeUndefined()
      const telemetryRow = telemetryStore.getRecent({ limit: 50 }).find(entry => entry.requestId === requestId)
      expect(telemetryRow?.envelopeViolations ?? []).toEqual([])

      // Follow-up turn returns only the kept call's result and replays cleanly.
      mockMessages = [
        assistantMessage([{ type: "text", text: "handled single result" }]),
        { type: "result", subtype: "success", is_error: false },
      ]
      const secondResponse = await post(app, {
        model: "opus[1m]",
        max_tokens: 400,
        stream: false,
        tools,
        messages: [
          ...firstMessages,
          { role: "assistant", content: [expectedFirstCall] },
          {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: expectedFirstCall.id, content: "SINGLE_RESULT_OK" }],
          },
        ],
      }, "unused", headers)
      const secondBody = await secondResponse.json() as { content: unknown[]; stop_reason: string }
      expect(secondResponse.status).toBe(200)
      expect(secondBody.stop_reason).toBe("end_turn")
      expect(secondBody.content).toContainEqual({ type: "text", text: "handled single result" })
      expect(capturedQueryParamsAll[1]?.options.resume).toBeUndefined()
      expect(capturedQueryParamsAll[1]?.options.resumeSessionAt).toBeUndefined()
      const replayPrompt = String(capturedQueryParamsAll[1]?.prompt ?? "")
      expect(replayPrompt).toContain(expectedFirstCall.id)
      expect(replayPrompt).toContain("SINGLE_RESULT_OK")
      expect(replayPrompt).not.toContain(calls[1]!.id)
    })
  }

  for (const scenario of [
    {
      name: "first-captured-omitted-second-refused",
      hookIndex: 0,
      omitFragmentIndex: 0,
      withStreamEvents: true,
      earlyStopOff: false,
      toolChoice: { type: "tool", name: "read" },
      expectNormalizedFirstInput: true,
    },
    {
      name: "first-refused-second-captured-omitted",
      hookIndex: 1,
      omitFragmentIndex: 1,
      withStreamEvents: true,
      earlyStopOff: false,
      toolChoice: { type: "auto", disable_parallel_tool_use: true },
      expectNormalizedFirstInput: false,
    },
    {
      name: "first-captured-omitted-second-refused-no-stream-events",
      hookIndex: 0,
      omitFragmentIndex: 0,
      withStreamEvents: false,
      earlyStopOff: true,
      toolChoice: { type: "tool", name: "read" },
      expectNormalizedFirstInput: true,
    },
    {
      name: "first-refused-second-captured-omitted-no-stream-events",
      hookIndex: 1,
      omitFragmentIndex: 1,
      withStreamEvents: false,
      earlyStopOff: true,
      toolChoice: { type: "auto", disable_parallel_tool_use: true },
      expectNormalizedFirstInput: false,
    },
  ] as const) {
    it(`JSON forceSingleToolUse preserves causal order when a captured call is omitted from assistant content (${scenario.name})`, async () => {
      if (scenario.earlyStopOff) process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP = "0"
      const sessionKey = `json-forced-single-omitted-${scenario.name}-${TEST_RUN_ID}`
      const requestId = `req-${sessionKey}`
      usedSessionKeys.add(sessionKey)
      telemetryStore.clear()
      const dropReasons: Array<Record<string, unknown> | undefined> = []
      mockLogObserver = (event, fields) => {
        if (event === "passthrough.extra_tool_use_dropped") dropReasons.push(fields)
      }
      const headers = {
        "x-meridian-agent": "pi",
        "user-agent": "pi/1.4.0",
        "x-session-affinity": sessionKey,
        "x-request-id": requestId,
      }
      const calls = [
        {
          type: "tool_use",
          id: `forced-single-omitted-${scenario.name}-0`,
          name: "read",
          input: scenario.expectNormalizedFirstInput
            ? { filePath: "/file-0" }
            : { file_path: "/file-0" },
        },
        {
          type: "tool_use",
          id: `forced-single-omitted-${scenario.name}-1`,
          name: "read",
          input: { file_path: "/file-1" },
        },
      ]
      const expectedFirstCall = {
        type: "tool_use",
        id: calls[0]!.id,
        name: "read",
        input: { file_path: "/file-0" },
      }
      const fragments = calls.map(call => {
        const fragment = assistantMessage([call])
        fragment.message.id = "msg_forced_single_omitted"
        return { ...fragment, test_skip_pre_tool_hook: true }
      })
      const digest = assistantMessage([{ type: "text", text: "HIDDEN_OMITTED_ORDER_DIGEST" }])
      digest.message.id = "msg_hidden_omitted_order_digest"
      const tools = [READ_TOOL, { name: "lsp_diagnostics", defer_loading: true,
        input_schema: { type: "object", properties: { file: { type: "string" } } } }]
      const hookedCall = calls[scenario.hookIndex]!
      const hookEvent = {
        type: "test_pre_tool_hook",
        tool_name: hookedCall.name,
        tool_use_id: hookedCall.id,
        tool_input: hookedCall.input,
      }
      const nonOmittedIndex = scenario.omitFragmentIndex === 0 ? 1 : 0
      mockMessages = scenario.withStreamEvents
        ? [
            messageStart("msg_forced_single_omitted"),
            ...calls.flatMap((call, index) => [
              toolUseBlockStart(index, call.name, call.id),
              inputJsonDelta(index, JSON.stringify(call.input)),
              ...(index === scenario.omitFragmentIndex ? [] : [fragments[index]!]),
              blockStop(index),
            ]),
            messageDelta("tool_use"),
            messageStop(),
            hookEvent,
            userDenyMessage(hookedCall.id),
            ...calls
              .filter((_, index) => index !== scenario.hookIndex)
              .map(call => unavailableToolMessage(call.id, call.name)),
            messageStart("msg_hidden_omitted_order_digest"),
            textBlockStart(0),
            textDelta(0, "HIDDEN_OMITTED_ORDER_DIGEST"),
            blockStop(0),
            messageDelta("end_turn"),
            messageStop(),
            digest,
            { type: "result", subtype: "success", is_error: false },
          ]
        : [
            ...(scenario.hookIndex === 0
              ? [hookEvent, fragments[nonOmittedIndex]!]
              : [fragments[nonOmittedIndex]!, hookEvent]),
            userDenyMessage(hookedCall.id),
            ...calls
              .filter((_, index) => index !== scenario.hookIndex)
              .map(call => unavailableToolMessage(call.id, call.name)),
            digest,
            { type: "result", subtype: "success", is_error: false },
          ]

      const firstMessages = [{ role: "user", content: "read only the first file" }]
      const firstResponse = await post(app, {
        model: "opus[1m]",
        max_tokens: 400,
        stream: false,
        tools,
        tool_choice: scenario.toolChoice,
        messages: firstMessages,
      }, "unused", headers)
      const firstBody = await firstResponse.json() as {
        content: unknown[]
        stop_reason: string
      }
      expect(firstResponse.status).toBe(200)
      expect(firstBody.stop_reason).toBe("tool_use")
      expect(firstBody.content).toEqual([expectedFirstCall])
      expect(JSON.stringify(firstBody)).not.toContain(calls[1]!.id)
      expect(JSON.stringify(firstBody)).not.toContain("HIDDEN_OMITTED_ORDER_DIGEST")
      expect(dropReasons).toEqual([{ name: "read", reason: "forced_single" }])
      // Diverging SDK transcript must not be stored for resume.
      expect(lookupSharedSession(sessionKey)).toBeUndefined()
      const telemetryRow = telemetryStore.getRecent({ limit: 50 }).find(entry => entry.requestId === requestId)
      expect(telemetryRow?.envelopeViolations ?? []).toEqual([])
    })
  }

  it("JSON forceSingleToolUse resets causal order across retried SDK attempts", async () => {
    const sessionKey = `json-forced-single-retry-order-${TEST_RUN_ID}`
    const requestId = `req-${sessionKey}`
    usedSessionKeys.add(sessionKey)
    telemetryStore.clear()
    const dropReasons: Array<Record<string, unknown> | undefined> = []
    mockLogObserver = (event, fields) => {
      if (event === "passthrough.extra_tool_use_dropped") dropReasons.push(fields)
    }
    const headers = {
      "x-meridian-agent": "pi",
      "user-agent": "pi/1.4.0",
      "x-session-affinity": sessionKey,
      "x-request-id": requestId,
    }
    const callA = {
      type: "tool_use",
      id: "forced-single-retry-call-a",
      name: "read",
      input: { file_path: "/file-a" },
    }
    const callB = {
      type: "tool_use",
      id: "forced-single-retry-call-b",
      name: "read",
      input: { file_path: "/file-b" },
    }
    const callAFragment = {
      ...assistantMessage([callA]),
      test_skip_pre_tool_hook: true,
    }
    callAFragment.message.id = "msg_forced_single_retry_2"
    const digest = assistantMessage([{ type: "text", text: "HIDDEN_RETRY_ORDER_DIGEST" }])
    digest.message.id = "msg_hidden_retry_order_digest"
    const tools = [READ_TOOL, { name: "lsp_diagnostics", defer_loading: true,
      input_schema: { type: "object", properties: { file: { type: "string" } } } }]

    mockAttemptScripts = [
      {
        // Attempt 1 emits content_block_start for call_b with no assistant
        // message, then fails with a recoverable retryable rate limit.
        messages: [
          messageStart("msg_forced_single_retry_1"),
          toolUseBlockStart(0, callB.name, callB.id),
          inputJsonDelta(0, JSON.stringify(callB.input)),
          blockStop(0),
        ],
        terminalError: new Error("429 rate limit exceeded"),
      },
      {
        // Attempt 2 emits call_a (CLI-refused, present in contentBlocks)
        // followed by call_b (captured via PreToolUse hook, omitted from
        // assistant content). call_b must NOT inherit its stale rank from attempt 1.
        messages: [
          messageStart("msg_forced_single_retry_2"),
          toolUseBlockStart(0, callA.name, callA.id),
          inputJsonDelta(0, JSON.stringify(callA.input)),
          callAFragment,
          blockStop(0),
          toolUseBlockStart(1, callB.name, callB.id),
          inputJsonDelta(1, JSON.stringify(callB.input)),
          blockStop(1),
          messageDelta("tool_use"),
          messageStop(),
          {
            type: "test_pre_tool_hook",
            tool_name: callB.name,
            tool_use_id: callB.id,
            tool_input: callB.input,
          },
          userDenyMessage(callB.id),
          unavailableToolMessage(callA.id, callA.name),
          messageStart("msg_hidden_retry_order_digest"),
          textBlockStart(0),
          textDelta(0, "HIDDEN_RETRY_ORDER_DIGEST"),
          blockStop(0),
          messageDelta("end_turn"),
          messageStop(),
          digest,
          { type: "result", subtype: "success", is_error: false },
        ],
      },
    ]

    const res = await post(app, {
      model: "opus[1m]",
      max_tokens: 400,
      stream: false,
      tools,
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
      messages: [{ role: "user", content: "read only the first file" }],
    }, "unused", headers)
    const body = await res.json() as {
      content: unknown[]
      stop_reason: string
    }
    expect(res.status).toBe(200)
    expect(capturedQueryParamsAll.length).toBe(2)
    expect(body.stop_reason).toBe("tool_use")
    expect(body.content).toEqual([callA])
    expect(JSON.stringify(body)).not.toContain(callB.id)
    expect(JSON.stringify(body)).not.toContain("HIDDEN_RETRY_ORDER_DIGEST")
    expect(dropReasons).toEqual([{ name: "read", reason: "forced_single" }])
    expect(lookupSharedSession(sessionKey)).toBeUndefined()
    const telemetryRow = telemetryStore.getRecent({ limit: 50 }).find(entry => entry.requestId === requestId)
    expect(telemetryRow?.envelopeViolations ?? []).toEqual([])
  })

  it("JSON forceSingleToolUse deduplicates repeated identical IDs across refused fragments", async () => {
    const sessionKey = `json-forced-single-dup-id-${TEST_RUN_ID}`
    const requestId = `req-${sessionKey}`
    usedSessionKeys.add(sessionKey)
    telemetryStore.clear()
    const headers = {
      "x-meridian-agent": "pi",
      "user-agent": "pi/1.4.0",
      "x-session-affinity": sessionKey,
      "x-request-id": requestId,
    }
    const call = { type: "tool_use", id: "dup-single-0", name: "read", input: { file_path: "/file-0" } }
    const frag0 = assistantMessage([call])
    frag0.message.id = "msg_forced_single_dup"
    const frag1 = assistantMessage([{ ...call, input: { file_path: "/file-1" } }])
    frag1.message.id = "msg_forced_single_dup"
    mockMessages = [
      { ...frag0, test_skip_pre_tool_hook: true },
      { ...frag1, test_skip_pre_tool_hook: true },
      unavailableToolMessage(call.id, call.name),
      { type: "result", subtype: "success", is_error: false },
    ]
    const response = await post(app, {
      model: "opus[1m]",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      tool_choice: { type: "tool", name: "read", disable_parallel_tool_use: true },
      messages: [{ role: "user", content: "read one file" }],
    }, "unused", headers)
    const body = await response.json() as { content: unknown[]; stop_reason: string }
    expect(response.status).toBe(200)
    expect(body.stop_reason).toBe("tool_use")
    expect(body.content).toEqual([call])
    expect(lookupSharedSession(sessionKey)).toBeUndefined()
    const telemetryRow = telemetryStore.getRecent({ limit: 50 }).find(entry => entry.requestId === requestId)
    expect(telemetryRow?.envelopeViolations ?? []).toEqual([])
  })

  it("JSON forceSingleToolUse overflow preserves prior clean session without storing refused overflow or breaking #1596/#1597", async () => {
    const savedCompactionNote = process.env.MERIDIAN_COMPACTION_NOTE
    const savedMaxResultBytes = process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES
    process.env.MERIDIAN_COMPACTION_NOTE = "1"
    process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "500"
    try {
      const sessionKey = `json-forced-single-multiturn-${TEST_RUN_ID}`
      usedSessionKeys.add(sessionKey)
      const headers = { "x-meridian-agent": "pi", "user-agent": "pi/1.4.0", "x-session-affinity": sessionKey }
      const tools = [READ_TOOL, { name: "lsp_diagnostics", defer_loading: true,
        input_schema: { type: "object", properties: { file: { type: "string" } } } }]

      // Turn 1: clean tool turn establishes durable checkpoint for t1.
      const t1 = assistantMessage([{ type: "tool_use", id: "prior-t1", name: "read", input: { file_path: "/init" } }])
      mockMessages = [t1, userDenyMessage("prior-t1"), { type: "result", subtype: "success", is_error: false }]
      const turn1 = await post(app, {
        model: "opus[1m]", max_tokens: 400, stream: false, tools,
        messages: [{ role: "user", content: "init" }],
      }, "unused", headers)
      expect(turn1.status).toBe(200)
      const storedAfterTurn1 = lookupSharedSession(sessionKey)
      expect(storedAfterTurn1?.passthroughToolCallIds).toEqual(["prior-t1"])

      // Turn 2: forced-single turn with a compact_boundary and a refused parallel second call.
      const calls = [
        { type: "tool_use", id: "overflow-0", name: "read", input: { file_path: "/a" } },
        { type: "tool_use", id: "overflow-1", name: "read", input: { file_path: "/b" } },
      ]
      const frags = calls.map(call => {
        const frag = assistantMessage([call])
        frag.message.id = "msg_turn2_overflow"
        return { ...frag, test_skip_pre_tool_hook: true }
      })
      mockMessages = [
        {
          type: "system",
          subtype: "compact_boundary",
          compact_metadata: { trigger: "auto", pre_tokens: 12000, post_tokens: 4000, duration_ms: 500 },
          uuid: crypto.randomUUID(),
        },
        messageStart("msg_turn2_overflow"),
        toolUseBlockStart(0, "read", calls[0]!.id),
        inputJsonDelta(0, JSON.stringify(calls[0]!.input)),
        frags[0]!,
        blockStop(0),
        toolUseBlockStart(1, "read", calls[1]!.id),
        inputJsonDelta(1, JSON.stringify(calls[1]!.input)),
        frags[1]!,
        blockStop(1),
        messageDelta("tool_use"),
        messageStop(),
        {
          type: "test_pre_tool_hook",
          tool_name: calls[0]!.name,
          tool_use_id: calls[0]!.id,
          tool_input: calls[0]!.input,
        },
        userDenyMessage(calls[0]!.id),
        unavailableToolMessage(calls[1]!.id, calls[1]!.name),
        { type: "result", subtype: "success", is_error: false },
      ]
      const turn2Messages = [
        { role: "user", content: "init" },
        { role: "assistant", content: [{ type: "tool_use", id: "prior-t1", name: "read", input: { file_path: "/init" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "prior-t1", content: "init-ok" }] },
      ]
      const turn2 = await post(app, {
        model: "opus[1m]", max_tokens: 400, stream: false, tools,
        tool_choice: { type: "tool", name: "read", disable_parallel_tool_use: true },
        messages: turn2Messages,
      }, "unused", headers)
      const turn2Body = await turn2.json() as { content: unknown[]; stop_reason: string }
      expect(turn2.status).toBe(200)
      expect(turn2Body.stop_reason).toBe("tool_use")
      // Only overflow-0 is returned, and the tool-only turn does not gain a compaction-only text block.
      expect(turn2Body.content).toEqual([calls[0]])
      expect(turn2.headers.get("x-meridian-context-compacted")).toBe("1")
      // Turn 2 must not replace Turn 1's checkpoint with [overflow-0, overflow-1].
      expect(lookupSharedSession(sessionKey)).toEqual(storedAfterTurn1)

      // Turn 3: follow-up sends only overflow-0's result; checkpoint mismatch replays cleanly.
      mockMessages = [
        assistantMessage([{ type: "text", text: "after overflow replay" }]),
        { type: "result", subtype: "success", is_error: false },
      ]
      const turn3 = await post(app, {
        model: "opus[1m]", max_tokens: 400, stream: false, tools,
        messages: [
          ...turn2Messages,
          { role: "assistant", content: [calls[0]] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: calls[0]!.id, content: "x".repeat(900) }] },
        ],
      }, "unused", headers)
      const turn3Body = await turn3.json() as { content: unknown[]; stop_reason: string }
      expect(turn3.status).toBe(200)
      expect(turn3Body.stop_reason).toBe("end_turn")
      expect(turn3Body.content).toContainEqual({ type: "text", text: "after overflow replay" })
      expect(turn3.headers.get("x-meridian-tool-results-withheld")).toBe("1")
      expect(capturedQueryParamsAll[2]?.options.resume).toBeUndefined()
      const turn3Prompt = String(capturedQueryParamsAll[2]?.prompt ?? "")
      expect(turn3Prompt).toContain(calls[0]!.id)
      expect(turn3Prompt).not.toContain(calls[1]!.id)
    } finally {
      if (savedCompactionNote !== undefined) process.env.MERIDIAN_COMPACTION_NOTE = savedCompactionNote
      else delete process.env.MERIDIAN_COMPACTION_NOTE
      if (savedMaxResultBytes !== undefined) process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = savedMaxResultBytes
      else delete process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES
    }
  })

  it("stream: a second headerless CLI refusal grants the next result turn its tools", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const pi = { "x-meridian-agent": "pi", "user-agent": "pi/0.85.0" }
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    mockMessages = [
      messageStart("msg_first"),
      toolUseBlockStart(0, "read", "toolu_first"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_first", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_first", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    const first = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [READ_TOOL], messages: [{ role: "user", content: "two refused reads" }],
    }, "unused-headerless", pi)
    expect(await first.text()).toContain('"stop_reason":"tool_use"')

    mockMessages = [
      messageStart("msg_second"),
      toolUseBlockStart(0, "read", "toolu_second"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_second", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_second", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    const second = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      messages: [
        { role: "user", content: "two refused reads" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_first", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_first", content: "first result" }] },
      ],
    }, "unused-headerless", pi)
    expect(await second.text()).toContain('"stop_reason":"tool_use"')
    expect(capturedQueryParamsAll[1]?.options.allowedTools).toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[1]?.options.resume).toBeUndefined()

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "both results received" }])]
    const third = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "two refused reads" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_first", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_first", content: "first result" }] },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_second", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_second", content: "second result" }] },
      ],
    }, "unused-headerless", pi)
    expect((await third.json()).content).toContainEqual({ type: "text", text: "both results received" })
    expect(capturedQueryParamsAll[2]?.options.allowedTools).toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[2]?.options.resume).toBeUndefined()
  })

  it.each([
    ["a trailing system reminder", [{ role: "system", content: "Check the result" }]],
    ["a queued user turn", [{ role: "user", content: "Also summarize it" }]],
  ])("stream: headerless Pi retains recovered tools with %s", async (_label, suffix) => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const pi = { "x-meridian-agent": "pi", "user-agent": "pi/0.85.0" }
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    mockMessages = [
      messageStart("msg_suffix_refusal"),
      toolUseBlockStart(0, "read", "toolu_suffix_refusal"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_suffix_refusal", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_suffix_refusal", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    const first = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [READ_TOOL], messages: [{ role: "user", content: "read with suffix" }],
    }, "unused-headerless", pi)
    expect(await first.text()).toContain('"stop_reason":"tool_use"')

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "result processed" }])]
    const continuation = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [
        { role: "user", content: "read with suffix" },
        { role: "assistant", content: [
          { type: "tool_use", id: "toolu_suffix_refusal", name: "read", input: { file_path: "/x" } },
        ] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_suffix_refusal", content: "file contents" }] },
        ...suffix,
      ],
    }, "unused-headerless", pi)
    expect((await continuation.json()).content).toContainEqual({ type: "text", text: "result processed" })
    expect(capturedQueryParamsAll[1]?.options.allowedTools).toContain("mcp__oc__read")
    expect(capturedQueryParamsAll[1]?.options.resume).toBeUndefined()
  })

  it("stream: an unrelated fresh Pi turn cannot spend a pending recovered tool grant", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-pi-recovery-unrelated"
    mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
    await (await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      tools: [READ_TOOL], messages: [{ role: "user", content: "seed" }],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })).text()

    mockMessages = [
      messageStart("msg_unrelated_refusal"),
      toolUseBlockStart(0, "read", "toolu_unrelated_refusal"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_unrelated_refusal", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_unrelated_refusal", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const recovered = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "call read" },
      ],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    expect(await recovered.text()).toContain('"stop_reason":"tool_use"')
    expect(lookupSharedSession(sessionHeader)).toBeUndefined()

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "unrelated" }])]
    const unrelated = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
      messages: [{ role: "user", content: "other branch" }],
    }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": sessionHeader })
    await unrelated.text()
    expect(capturedQueryParamsAll[2]?.options.resume).toBeUndefined()
    expect(capturedQueryParamsAll[2]?.options.allowedTools ?? []).not.toContain("mcp__oc__read")
  })

  it("stream: a refused SDK alias resolves to its declared client name", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    mockMessages = [
      messageStart("msg_capped_alias"),
      toolUseBlockStart(0, "read", "toolu_alias"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_alias", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_alias", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [{ ...READ_TOOL, name: "mcp__oc__read" }],
      messages: [{ role: "user", content: "call read" }],
    }, "es-capped-alias", { "x-meridian-agent": "pi" })
    const body = await res.text()
    expect(body).not.toContain("event: error")
    expect(body).toContain('"name":"mcp__oc__read"')
    expect(body).toContain('"stop_reason":"tool_use"')
  })

  it("stream: malformed buffered arguments cannot be recovered", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const tool = { name: "numbers", input_schema: { type: "object",
      properties: { count: { type: "integer" } }, required: ["count"] } }
    mockMessages = [
      messageStart("msg_capped_buffered"),
      toolUseBlockStart(0, "numbers", "toolu_buffered"),
      inputJsonDelta(0, '{"count":'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_buffered", name: "numbers", input: {} },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_buffered", "numbers"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [tool],
      messages: [{ role: "user", content: "call numbers" }],
    }, "es-capped-buffered", { "x-meridian-agent": "pi" })
    expect(await res.text()).toContain("event: error")
  })

  it("stream: an unrelated SDK tool error does not authorize execution", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    mockMessages = [
      messageStart("msg_capped_other_error"),
      toolUseBlockStart(0, "read", "toolu_other_error"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_other_error", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      userDenyMessage("toolu_other_error"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "call read" }],
    }, "es-capped-other-error", { "x-meridian-agent": "pi" })
    expect(await res.text()).toContain("event: error")
  })

  // #1364: the model can emit a name the client never declared. The CLI
  // rejects it like any other unregistered name, so nothing ran, and the
  // client must get the call back to answer with its own invalid-tool result.
  const BASH_TOOL = { name: "bash", input_schema: { type: "object",
    properties: { command: { type: "string" } }, required: ["command"] } }
  const rejectedTurn = (calls: Array<{ id: string; name: string; rejected?: boolean }>, maxTurns = 1) => {
    mockMessages = [
      messageStart("msg_undeclared"),
      ...calls.flatMap(({ id, name }, index) => [
        toolUseBlockStart(index, name, id), inputJsonDelta(index, '{"command":"ls"}'), blockStop(index),
      ]),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage(calls.map(({ id, name }) => ({ type: "tool_use", id, name, input: { command: "ls" } }))),
        test_skip_pre_tool_hook: true },
      ...calls.filter(call => call.rejected !== false).map(({ id, name }) => unavailableToolMessage(id, name)),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error(`Claude Code returned an error result: Reached maximum number of turns (${maxTurns})`)
  }
  const streamedToolCalls = (events: ReturnType<typeof parseSSE>) => events.flatMap(({ event, data }) => {
    const block = data.content_block as { type?: string; id?: string; name?: string } | undefined
    return event === "content_block_start" && block?.type === "tool_use" ? [`${block.id}:${block.name}`] : []
  })
  const stopReasons = (events: ReturnType<typeof parseSSE>) => events.flatMap(({ event, data }) => {
    const delta = data.delta as { stop_reason?: string } | undefined
    return event === "message_delta" && typeof delta?.stop_reason === "string" ? [delta.stop_reason] : []
  })

  for (const name of ["bash_placeholder", "mcp:oc__bash"]) {
    it(`stream: a CLI-rejected undeclared call (${name}) is handed to the client`, async () => {
      delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
      const sessionHeader = `es-undeclared-${name.replace(/\W/g, "-")}`
      mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
      await (await post(app, {
        model: "claude-sonnet-4-5", max_tokens: 400, stream: false,
        tools: [BASH_TOOL], messages: [{ role: "user", content: "seed" }],
      }, sessionHeader)).text()
      expect(lookupSharedSession(`${sessionHeader}-${TEST_RUN_ID}`)).toBeDefined()
      rejectedTurn([{ id: "toolu_undeclared", name }])

      const res = await post(app, {
        model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
        messages: [
          { role: "user", content: "seed" },
          { role: "assistant", content: "seed" },
          { role: "user", content: "list the files" },
        ],
      }, sessionHeader)
      expect(res.status).toBe(200)
      const events = parseSSE(await res.text())
      expect(events.filter(e => e.event === "error")).toHaveLength(0)
      expect(streamedToolCalls(events)).toEqual([`toolu_undeclared:${name}`])
      expect(stopReasons(events)).toEqual(["tool_use"])
      expect(events.filter(e => e.event === "message_stop")).toHaveLength(1)
      // The SDK session holds the rejection, not the client's result.
      expect(lookupSharedSession(`${sessionHeader}-${TEST_RUN_ID}`)).toBeUndefined()
    })
  }

  it("stream: a rejected batch mixing declared and undeclared names is handed over whole", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    rejectedTurn([{ id: "toolu_bare", name: "bash" }, { id: "toolu_invented", name: "bash_placeholder" }])
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-batch")
    const events = parseSSE(await res.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(streamedToolCalls(events)).toEqual(["toolu_bare:bash", "toolu_invented:bash_placeholder"])
    expect(stopReasons(events)).toEqual(["tool_use"])
  })

  it("stream: a rejected undeclared call recovers at the deferred-tools turn budget", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    rejectedTurn([{ id: "toolu_invented", name: "bash_placeholder" }], 4)
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true,
      tools: [BASH_TOOL, { name: "lsp_diagnostics", defer_loading: true, input_schema: { type: "object", properties: {} } }],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-deferred")
    const events = parseSSE(await res.text())
    expect(capturedQueryParamsAll[0]?.options.maxTurns).toBe(4)
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(streamedToolCalls(events)).toEqual(["toolu_invented:bash_placeholder"])
    expect(stopReasons(events)).toEqual(["tool_use"])
  })

  // Controls: the rejection is the only thing that excuses an undeclared name.
  it("stream: an undeclared call without a CLI rejection still errors under the opt-in", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "1"
    rejectedTurn([{ id: "toolu_invented", name: "bash_placeholder", rejected: false }])
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-unproven")
    const events = parseSSE(await res.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(1)
    expect(stopReasons(events)).not.toContain("tool_use")
  })

  it("stream: one unrejected call keeps an undeclared rejected call an error", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "1"
    rejectedTurn([
      { id: "toolu_unproven", name: "bash", rejected: false },
      { id: "toolu_invented", name: "bash_placeholder" },
    ])
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-partial-proof")
    const events = parseSSE(await res.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(1)
    expect(stopReasons(events)).not.toContain("tool_use")
  })

  it("stream: a rejection naming another tool does not cover an undeclared call", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    rejectedTurn([{ id: "toolu_invented", name: "bash_placeholder", rejected: false }])
    mockMessages.splice(-1, 0, unavailableToolMessage("toolu_invented", "bash"))
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-name-mismatch")
    expect(parseSSE(await res.text()).filter(e => e.event === "error")).toHaveLength(1)
  })

  // A batch where the hook captured one call is the captured recovery's, with
  // or without #1364: both blocks already streamed, so the client gets both
  // and answers the invented one itself.
  it("stream: a captured call beside a rejected undeclared call hands over both", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    const sessionHeader = "es-undeclared-beside-captured"
    mockMessages = [
      messageStart("msg_mixed"),
      toolUseBlockStart(0, "mcp__oc__bash", "toolu_real"), inputJsonDelta(0, '{"command":"ls"}'), blockStop(0),
      toolUseBlockStart(1, "bash_placeholder", "toolu_invented"), inputJsonDelta(1, '{"command":"ls"}'), blockStop(1),
      messageDelta("tool_use"),
      messageStop(),
      { type: "test_pre_tool_hook", tool_name: "mcp__oc__bash", tool_use_id: "toolu_real", tool_input: { command: "ls" } },
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_real", name: "mcp__oc__bash", input: { command: "ls" } },
        { type: "tool_use", id: "toolu_invented", name: "bash_placeholder", input: { command: "ls" } },
      ]), test_skip_pre_tool_hook: true },
      userDenyMessage("toolu_real"),
      unavailableToolMessage("toolu_invented", "bash_placeholder"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, sessionHeader)
    const events = parseSSE(await res.text())
    expect(events.filter(e => e.event === "error")).toHaveLength(0)
    expect(streamedToolCalls(events)).toEqual(["toolu_real:bash", "toolu_invented:bash_placeholder"])
    expect(stopReasons(events)).toEqual(["tool_use"])
    expect(lookupSharedSession(`${sessionHeader}-${TEST_RUN_ID}`)?.passthroughToolCallIds)
      .toEqual(["toolu_real", "toolu_invented"])
  })

  // A name under another MCP server's prefix is hidden from the client as an
  // SDK-internal tool, so there is no streamed call to hand over.
  it("stream: a rejected call under a foreign MCP prefix was never forwarded and still errors", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    rejectedTurn([{ id: "toolu_invented", name: "mcp__other__bash" }])
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-foreign-prefix")
    const events = parseSSE(await res.text())
    expect(streamedToolCalls(events)).toEqual([])
    expect(events.filter(e => e.event === "error")).toHaveLength(1)
  })

  // Rejection recovery is streaming-only (docs/configuration.md); a declared
  // and an undeclared name fail alike without it.
  for (const name of ["bash", "bash_placeholder"]) {
    it(`non-stream: a CLI-rejected call (${name}) is not recovered`, async () => {
      delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
      rejectedTurn([{ id: "toolu_rejected", name }])
      const res = await post(app, {
        model: "claude-sonnet-4-5", max_tokens: 400, stream: false, tools: [BASH_TOOL],
        messages: [{ role: "user", content: "list the files" }],
      }, `es-rejected-nonstream-${name}`)
      expect(res.status).toBe(500)
      expect((await res.json()).error.message).toContain("Reached maximum number of turns (1)")
    })
  }

  // Claude Code 2.1.296 explains the refusal of a disabled built-in after the
  // name. Only the bare form is recognized as proof today, so the model
  // writing `Bash` for a declared `bash` still ends the turn in an error.
  it("stream: a built-in name refused with an explanation is not yet recognized as rejected", async () => {
    delete process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY
    rejectedTurn([{ id: "toolu_builtin", name: "Bash", rejected: false }])
    mockMessages.splice(-1, 0, unavailableToolMessage("toolu_builtin",
      "Bash. Bash is disabled for this session, in subagents as well as here."))
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-builtin")
    expect(parseSSE(await res.text()).filter(e => e.event === "error")).toHaveLength(1)
  })

  it("stream: disabling uncaptured recovery also keeps an undeclared rejected call an error", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "0"
    rejectedTurn([{ id: "toolu_invented", name: "bash_placeholder" }])
    const res = await post(app, {
      model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [BASH_TOOL],
      messages: [{ role: "user", content: "list the files" }],
    }, "es-undeclared-disabled")
    expect(parseSSE(await res.text()).filter(e => e.event === "error")).toHaveLength(1)
  })



  it("stream: uncaptured recovery can be disabled", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "0"
    mockMessages = [
      messageStart("msg_capped_opt_out"),
      toolUseBlockStart(0, "read", "toolu_opt_out"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      { ...assistantMessage([
        { type: "tool_use", id: "toolu_opt_out", name: "read", input: { file_path: "/x" } },
      ]), test_skip_pre_tool_hook: true },
      unavailableToolMessage("toolu_opt_out", "read"),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "call read" }],
    }, "es-capped-opt-out", { "x-meridian-agent": "pi" })
    expect(await res.text()).toContain("event: error")
  })

  it("stream: uncaptured streamed tool call recovers as tool_use when the flag is on", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "1"
    mockMessages = [
      messageStart("msg_capped_uncaptured"),
      toolUseBlockStart(0, "read", "toolu_uncaptured_recovered"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      blockStop(0),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "call read" }],
    }, "es-capped-uncaptured-recovered")
    expect(res.status).toBe(200)
    const body = await res.text()
    // No error frame: the failure became a clean handoff.
    expect(body).not.toContain("event: error")
    const events = parseSSE(body)
    const nested = (data: Record<string, unknown>, key: string): Record<string, unknown> => {
      const value = data[key]
      return typeof value === "object" && value !== null ? value as Record<string, unknown> : {}
    }
    // The original streamed call appears exactly once, complete.
    const toolStarts = events.filter(e =>
      e.event === "content_block_start" && nested(e.data, "content_block").type === "tool_use")
    expect(toolStarts).toHaveLength(1)
    const toolStart = nested(toolStarts[0]!.data, "content_block")
    expect(toolStart.name).toBe("read")
    expect(toolStart.id).toBe("toolu_uncaptured_recovered")
    // Terminal pair authorizes the client to run the call.
    const terminalDelta = events.filter(e => e.event === "message_delta")
    expect(terminalDelta).toHaveLength(1)
    expect(nested(terminalDelta[0]!.data, "delta").stop_reason).toBe("tool_use")
    const stops = events.filter(e => e.event === "message_stop")
    expect(stops).toHaveLength(1)
    // Envelope stays balanced: one message_start, closed with message_stop.
    expect(events.filter(e => e.event === "message_start")).toHaveLength(1)
  })

  for (const outcome of ["captured", "uncaptured", "truncated", "empty", "process_exit", "refusal", "publication_conflict"] as const) {
    it(`stream termination logging: ${outcome}`, async () => {
      const capError = "Claude Code returned an error result: Reached maximum number of turns (1)"
      const errorText = outcome === "process_exit" ? "Claude Code process exited with code 2"
        : outcome === "refusal" ? "You've hit your limit · resets 5pm (UTC)" : capError
      const tool = { type: "tool_use", id: "logging-tool", name: "read", input: { file_path: "/x" } }
      const captured = outcome === "captured" || outcome === "publication_conflict"
      const text = outcome === "truncated" || outcome === "process_exit"
      mockMessages = [
        messageStart("msg_logging"),
        ...(captured || outcome === "uncaptured" ? [
          toolUseBlockStart(0, "read", tool.id), inputJsonDelta(0, JSON.stringify(tool.input)), blockStop(0),
          { ...assistantMessage([tool]), test_skip_pre_tool_hook: !captured },
          ...(captured ? [userDenyMessage(tool.id)] : [unavailableToolMessage(tool.id, "read")]),
        ] : text ? [textBlockStart(0), textDelta(0, "half an answer"), blockStop(0)] : []),
        ...(outcome === "process_exit" || outcome === "refusal" ? [] : [
          { type: "result", subtype: "error_max_turns", is_error: true },
        ]),
      ]
      mockTerminalError = new Error(errorText)
      const sessionHeader = `es-termination-logging-${outcome}`
      if (outcome === "publication_conflict") {
        mockBeforeTerminalError = async () => {
          expect(await storeSharedSession(`${sessionHeader}-${TEST_RUN_ID}`, "logging-concurrent-winner")).toBeTruthy()
        }
      }
      // Exercise the existing SDK stderr callback as well as the thrown text.
      if (outcome === "process_exit") {
        mockBeforeTerminalError = () => { capturedQueryParams.options.stderr("logging stderr witness") }
      }
      const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
      mockLogObserver = (event, fields) => { logs.push({ event, fields }) }
      const response = await post(app, {
        model: "claude-sonnet-4-5", max_tokens: 400, stream: true, tools: [READ_TOOL],
        messages: [{ role: "user", content: "read x for logging" }],
      }, sessionHeader, { "x-meridian-agent": "pi", "x-session-affinity": `${sessionHeader}-${TEST_RUN_ID}` })
      const events = parseSSE(await readNaturallyClosedStream(response))
      const recovery = captured && outcome !== "publication_conflict" ? "tool_use"
        : outcome === "uncaptured" ? "tool_use_uncaptured" : outcome === "truncated" ? "max_tokens" : undefined
      const failures = logs.filter(log => log.event === "upstream.failed")
      const errors = logs.filter(log => log.event === "proxy.anthropic.error")
      const completions = logs.filter(log => log.event === "upstream.completed")
      if (recovery) {
        expect(events.filter(e => e.event === "error")).toHaveLength(0)
        expect(events.filter(e => e.event === "message_delta").map(e => e.data.delta))
          .toEqual([{ stop_reason: outcome === "truncated" ? "max_tokens" : "tool_use", stop_sequence: null }])
        expect(failures).toHaveLength(0)
        expect(errors).toHaveLength(0)
        expect(completions).toHaveLength(1)
        expect(completions[0]!.fields).toMatchObject({
          mode: "stream", model: "sonnet", sdkTermination: "max_turns", recovery,
          durationMs: expect.any(Number), streamEventsSeen: expect.any(Number),
          eventsForwarded: expect.any(Number), textEventsForwarded: expect.any(Number),
        })
      } else {
        expect(events.filter(e => e.event === "error")).toHaveLength(1)
        expect(completions).toHaveLength(0)
        expect(failures).toHaveLength(1)
        expect(errors).toHaveLength(1)
        if (outcome === "process_exit") {
          expect(failures[0]!.fields?.stderr).toBe("logging stderr witness")
          expect(String(errors[0]!.fields?.error)).toContain("Subprocess stderr: logging stderr witness")
        }
        expect(failures[0]!.fields).toMatchObject({ mode: "stream", error: expect.stringContaining(errorText) })
        expect(errors[0]!.fields).toMatchObject({
          error: expect.stringContaining(errorText), classified: outcome === "refusal" ? "rate_limit_error" : "api_error",
        })
      }
    })
  }

  it("stream: uncaptured recovery is refused when the block never completed", async () => {
    process.env.MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY = "1"
    mockMessages = [
      messageStart("msg_capped_partial"),
      toolUseBlockStart(0, "read", "toolu_partial"),
      inputJsonDelta(0, '{"file_path":"/x"}'),
      // No blockStop — the tool arguments never completed.
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "call read" }],
    }, "es-capped-uncaptured-partial")
    expect(res.status).toBe(200)
    const body = await res.text()
    // Incomplete arguments stay on the error path even with the flag on.
    expect(body).toContain("event: error")
  })

  // The production failure this branch missed: a resumed passthrough turn that
  // ran for two minutes, yielded no wire event at all, and terminated
  // `max_turns turns=1` — telemetry recorded 0 content blocks, 0 text events
  // and a null TTFB, so nothing had reached the client. The cap is the
  // proxy's own and that turn never reached the tool boundary the cap exists
  // to stop at, so the single turn bought nothing and cost the whole request
  // (the user's own identical retry then answered normally). With nothing
  // yielded there is no envelope to corrupt: reissue the turn with the cap
  // lifted instead of dressing an empty turn as truncation.
  const CAPPED_TURN_ERROR = "Claude Code returned an error result: Reached maximum number of turns (1)"
  const cappedEmptyAttempt = () => ({
    messages: [{ type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" }],
    terminalError: new Error(CAPPED_TURN_ERROR),
  })

  it("stream: reissues a capped turn that produced nothing, with the turn cap lifted", async () => {
    mockAttemptScripts = [
      cappedEmptyAttempt(),
      {
        messages: [
          messageStart("msg_cap_lifted"),
          textBlockStart(0),
          textDelta(0, "answered after the lift"),
          blockStop(0),
          messageDelta("end_turn"),
          { type: "result", subtype: "success", is_error: false, session_id: "test-session" },
        ],
      },
    ]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "answer me" }],
    }, "es-capped-lift")
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain("answered after the lift")
    expect(body).not.toContain("event: error")
    expect(capturedQueryParamsAll.length).toBe(2)
    expect(capturedQueryParamsAll[0].options.maxTurns).toBe(1)
    expect(capturedQueryParamsAll[1].options.maxTurns).toBe(3)
  })

  // Once. A turn that comes back empty with the budget already lifted is not a
  // cap artifact, and reissuing it again would spend turns on a shape that has
  // already refused to answer twice.
  it("stream: lifts the turn cap once, then reports the failure", async () => {
    mockAttemptScripts = [cappedEmptyAttempt(), cappedEmptyAttempt()]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "answer me" }],
    }, "es-capped-lift-once")
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain("event: error")
    expect(capturedQueryParamsAll.length).toBe(2)
    expect(capturedQueryParamsAll[1].options.maxTurns).toBe(3)
  })

  it("non-stream: reissues a capped turn that produced nothing, with the turn cap lifted", async () => {
    mockAttemptScripts = [
      cappedEmptyAttempt(),
      {
        messages: [
          assistantMessage([{ type: "text", text: "answered after the lift" }]),
          { type: "result", subtype: "success", is_error: false, session_id: "test-session" },
        ],
      },
    ]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "answer me" }],
    }, "es-capped-lift-ns")
    expect(res.status).toBe(200)
    const json = await res.json() as { stop_reason: string; content: Array<{ text?: string }> }
    expect(json.stop_reason).toBe("end_turn")
    expect(json.content[0]?.text).toBe("answered after the lift")
    expect(capturedQueryParamsAll[0].options.maxTurns).toBe(1)
    expect(capturedQueryParamsAll[1].options.maxTurns).toBe(3)
  })

  // The production shape was `resume=true`. The reissue has to keep resuming
  // the same SDK session — a lift that fell back to a cold fresh session would
  // answer from an empty transcript — while still taking a fork target of its
  // own, so it cannot publish into the transcript the refused attempt claimed.
  it("stream: keeps the resume target when it lifts the cap on a resumed turn", async () => {
    mockMessages = [assistantMessage([{ type: "text", text: "first answer" }])]
    const first = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "just talk" }],
    }, "es-capped-lift-resume")
    expect(first.status).toBe(200)

    mockAttemptScripts = [
      cappedEmptyAttempt(),
      {
        messages: [
          messageStart("msg_cap_lifted_resume"),
          textBlockStart(0),
          textDelta(0, "answered after the lift"),
          blockStop(0),
          messageDelta("end_turn"),
          { type: "result", subtype: "success", is_error: false, session_id: "test-session" },
        ],
      },
    ]
    const second = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "just talk" },
        { role: "assistant", content: [{ type: "text", text: "first answer" }] },
        { role: "user", content: "and again" },
      ],
    }, "es-capped-lift-resume")
    expect(second.status).toBe(200)
    expect(await second.text()).toContain("answered after the lift")

    expect(capturedQueryParamsAll.length).toBe(3)
    const capped = capturedQueryParamsAll[1]
    const lifted = capturedQueryParamsAll[2]
    expect(capped.options.resume).toBe(initialManagedSessionId())
    expect(capped.options.maxTurns).toBe(1)
    expect(lifted.options.resume).toBe(initialManagedSessionId())
    expect(lifted.options.maxTurns).toBe(3)
    expect(lifted.options.sessionId).not.toBe(capped.options.sessionId)
  })

  // The gate is the budget the attempt asked for, not the number the SDK
  // happens to print. With a pinned budget there is no proxy cap to lift, so
  // the failure is reported as-is instead of buying a second identical turn.
  it("stream: does not reissue when the turn budget was not the proxy's own cap", async () => {
    process.env.MERIDIAN_PASSTHROUGH_MAX_TURNS = "3"
    try {
      mockAttemptScripts = [cappedEmptyAttempt()]
      const res = await post(app, {
        model: "claude-sonnet-4-5",
        max_tokens: 400,
        stream: true,
        tools: [READ_TOOL],
        messages: [{ role: "user", content: "answer me" }],
      }, "es-capped-lift-pinned")
      expect(res.status).toBe(200)
      expect(await res.text()).toContain("event: error")
      expect(capturedQueryParamsAll.length).toBe(1)
      expect(capturedQueryParamsAll[0].options.maxTurns).toBe(3)
    } finally {
      delete process.env.MERIDIAN_PASSTHROUGH_MAX_TURNS
    }
  })

  it("non-stream: a capped turn with prose and no tool call reports truncation", async () => {
    mockMessages = [
      assistantMessage([{ type: "thinking", thinking: "pondering", signature: "sig" }, { type: "text", text: "A partial answer" }]),
      { type: "result", subtype: "error_max_turns", is_error: true, session_id: "test-session" },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "answer" }],
    }, "es-capped-nothing-ns")
    // Was a 500 before: a turn with content but no forwardable tool call is
    // answerable, so it must report truncation rather than dead-ending.
    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.stop_reason).toBe("max_tokens")
    expect(json.stop_reason).not.toBe("end_turn")
    expect(json.content).toContainEqual({ type: "text", text: "A partial answer" })
  })

  it.each([
    ["empty text", [{ type: "text", text: "" }]],
    ["thinking only", [{ type: "thinking", thinking: "internal reasoning", signature: "sig" }]],
  ])("non-stream: a capped turn with %s still reports failure", async (_label, content) => {
    mockMessages = [
      assistantMessage(content),
      { type: "result", subtype: "error_max_turns", is_error: true },
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")
    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "produce an answer" }],
    }, "es-capped-no-text-ns")
    expect(res.status).toBe(500)
    expect(capturedQueryParamsAll).toHaveLength(1)
  })

  // A turn that ends on its own never asks the SDK for a second turn, so the
  // cap is invisible to it. Verified against the live SDK: text-only at
  // maxTurns=1 returns subtype "success", not error_max_turns.
  it("passthrough: a text-only turn completes normally under the cap", async () => {
    mockMessages = [
      assistantMessage([{ type: "text", text: "no tools needed" }]),
      { type: "result", subtype: "success", is_error: false, session_id: "test-session" },
    ]

    const res = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "just answer" }],
    }, "es-capped-text-only")
    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.stop_reason).toBe("end_turn")
    expect(json.content[0].text).toBe("no tools needed")
    expect(capturedQueryParamsAll[0].options.maxTurns).toBe(1)
  })

  it("stream: withholds the terminal tool checkpoint until the canonical drain is published", async () => {
    mockMessages = [
      messageStart("msg_es"),
      toolUseBlockStart(0, "read", "tu1"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      assistantMessage([{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }]),
      userDenyMessage("tu1"),
      // Hidden digest wire events are consumed but never enqueued. The terminal
      // pair is withheld until the exact managed target is durable.
      messageStart("msg_turn2"),
      textBlockStart(0),
      textDelta(0, "TURN2_GARBAGE_DIGEST"),
      blockStop(0),
      messageDelta("end_turn"),
      messageStop(),
      assistantMessage([{ type: "text", text: "TURN2_GARBAGE_DIGEST" }]),
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "read x" }],
    })

    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('"type":"tool_use"')
    expect(text).toContain("message_stop")
    expect(text).not.toContain("TURN2_GARBAGE_DIGEST")

    const durable = lookupSharedSession(`es-session-${TEST_RUN_ID}`)
    expect(durable?.claudeSessionId).toBe(capturedQueryParams.options.sessionId)
    expect(durable?.passthroughToolCallIds).toEqual(["tu1"])

    // Receiving message_stop proves digest/result draining and target
    // publication already completed.
    const deadline = Date.now() + 2000
    while (yieldedCount < 15 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(capturedQueryParams.options.abortController?.signal?.aborted ?? false).toBe(false)
    expect(yieldedCount).toBe(15)
  })

  it("stream: alternate second-message_start invalidates the source before terminal", async () => {
    const sessionHeader = "es-alt-boundary"
    mockMessages = [assistantMessage([{ type: "text", text: "seed" }])]
    const seed = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: false,
      tools: [READ_TOOL],
      messages: [{ role: "user", content: "seed" }],
    }, sessionHeader)
    await seed.text()
    const sourceSessionId = lookupSharedSession(`${sessionHeader}-${TEST_RUN_ID}`)?.claudeSessionId
    expect(sourceSessionId).toBeDefined()

    mockMessages = [
      messageStart("msg_alt_1"),
      toolUseBlockStart(0, "read", "tu-alt"),
      inputJsonDelta(0, '{"file_path":"alt"}'),
      blockStop(0),
      // Some SDK versions surface assistant + deny before the first tool-use
      // message_delta. The second message_start is then the drain boundary.
      assistantMessage([{ type: "tool_use", id: "tu-alt", name: "read", input: { file_path: "alt" } }]),
      userDenyMessage("tu-alt"),
      messageStart("msg_alt_2"),
      textBlockStart(0),
      textDelta(0, "HIDDEN_ALT_DIGEST"),
      blockStop(0),
      messageDelta("end_turn"),
      messageStop(),
      assistantMessage([{ type: "text", text: "HIDDEN_ALT_DIGEST" }]),
    ]

    const response = await post(app, {
      model: "claude-sonnet-4-5",
      max_tokens: 400,
      stream: true,
      tools: [READ_TOOL],
      messages: [
        { role: "user", content: "seed" },
        { role: "assistant", content: "seed" },
        { role: "user", content: "read alt" },
      ],
    }, sessionHeader)
    const text = await response.text()
    expect(capturedQueryParams.options.resume).toBe(sourceSessionId)
    expect(text).toContain('"id":"tu-alt"')
    expect(text).toContain('"stop_reason":"tool_use"')
    expect(text).toContain("message_stop")
    expect(text).not.toContain("HIDDEN_ALT_DIGEST")

    // No durable checkpoint UUID was observed in this alternate ordering.
    // The old source must therefore be absent before message_stop is received,
    // forcing the client's next tool-result request to replay in full.
    expect(lookupSharedSession(`${sessionHeader}-${TEST_RUN_ID}`)).toBeUndefined()
  })

  it("stream: concurrent unkeyed packed chat completions recover their own capped tool calls", async () => {
    const toolIds = ["unkeyed-chat-a", "unkeyed-chat-b", "unkeyed-chat-c"]
    const allAtCap = Promise.withResolvers<void>()
    let arrivals = 0
    mockBeforeTerminalError = () => {
      if (++arrivals === toolIds.length) allAtCap.resolve()
      return allAtCap.promise
    }
    mockAttemptScripts = toolIds.map(id => ({
      messages: [
        assistantMessage([{ type: "tool_use", id, name: "read", input: { file_path: "x" } }]),
        userDenyMessage(id),
        { type: "result", subtype: "error_max_turns", is_error: true },
      ],
      terminalError: new Error("Claude Code returned an error result: Reached maximum number of turns (1)"),
    }))

    const mappingsBefore = readSessionStoreSnapshot()
    const outputs = await Promise.all(toolIds.map(async (_, index) => {
      const response = await app.fetch(new Request("http://localhost/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": "dummy" },
        body: JSON.stringify({
          model: "fable[1m]", max_tokens: 400, stream: true,
          tools: [{ type: "function", function: { name: READ_TOOL.name, description: READ_TOOL.description, parameters: READ_TOOL.input_schema } }],
          messages: [
            { role: "user", content: "Conversation " + index + " is independent." },
            { role: "assistant", content: "Understood." },
            { role: "user", content: "Read x with the read tool." },
          ],
        }),
      }))
      expect(response.status).toBe(200)
      return readNaturallyClosedStream(response)
    }))
    const frames = outputs.map(output => output.split("\n").filter(line => line.startsWith("data: {"))
      .map(line => JSON.parse(line.slice(6))))
    expect(frames.map(chunks => chunks.flatMap(chunk => chunk.error ? [chunk.error] : [])))
      .toEqual([[], [], []])
    expect(arrivals).toBe(3)
    expect(capturedQueryParamsAll.map(params => params.options.maxTurns)).toEqual([1, 1, 1])
    for (const output of outputs) {
      expect(output).toContain('"finish_reason":"tool_calls"')
      expect(output).toContain("data: [DONE]")
    }
    const returnedIds = frames.map(chunks => chunks.flatMap(chunk =>
      chunk.choices?.[0]?.delta?.tool_calls?.flatMap((call: { id?: string }) => call.id ? [call.id] : []) ?? [],
    ))
    expect(returnedIds.map(ids => ids.length)).toEqual([1, 1, 1])
    expect(returnedIds.flat().sort()).toEqual(toolIds)
    expect(readSessionStoreSnapshot()).toEqual(mappingsBefore)
  })

  it("does not trust a public Messages request's packed-chat marker", async () => {
    mockMessages = [assistantMessage([{ type: "text", text: "first answer" }])]
    const messages = [{ role: "user", content: "A fingerprint-keyed Messages conversation." }]
    const postMessages = (history: typeof messages) => app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "x-api-key": "dummy", "x-meridian-agent": "openai",
        "x-meridian-packed-chat": "1", "x-meridian-internal-hop": "public-forgery",
      },
      body: JSON.stringify({ model: "fable[1m]", max_tokens: 400, stream: false, messages: history }),
    }))
    const first = await postMessages(messages)
    expect(first.status).toBe(200)
    await first.json()
    mockMessages = [assistantMessage([{ type: "text", text: "second answer" }])]
    const second = await postMessages([...messages,
      { role: "assistant", content: "first answer" }, { role: "user", content: "A follow-up question." },
    ])
    expect(second.status).toBe(200)
    await second.json()
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
  })

  it("non-stream: a session-keyed chat completions tool loop stores the checkpoint and resumes it", async () => {
    const sessionKey = `es-openai-keyed-tools-${TEST_RUN_ID}`
    usedSessionKeys.add(sessionKey)
    const headers = {
      "Content-Type": "application/json",
      "x-api-key": "dummy",
      "x-session-affinity": sessionKey,
    }
    const readFunction = {
      type: "function",
      function: { name: READ_TOOL.name, description: READ_TOOL.description, parameters: READ_TOOL.input_schema },
    }
    const postChat = (body: Record<string, unknown>) => app.fetch(new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "claude-sonnet-4-5", max_tokens: 400, stream: false, tools: [readFunction], ...body }),
    }))

    const assistantToolTurn = assistantMessage([{ type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } }])
    mockMessages = [assistantToolTurn, userDenyMessage("tu1")]
    const first = await postChat({ messages: [{ role: "user", content: "read x" }] })
    expect(first.status).toBe(200)
    const firstBody = await first.json() as any
    expect(firstBody.choices[0].finish_reason).toBe("tool_calls")
    expect(firstBody.choices[0].message.tool_calls[0].function.name).toBe("read")
    // The checkpoint was stored: the turn drained to its canonical result.
    expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe(initialManagedSessionId())

    // Client executed the tool; the OpenAI-shaped extended conversation comes back.
    mockMessages = [assistantMessage([{ type: "text", text: "the file says hi" }])]
    const second = await postChat({
      messages: [
        { role: "user", content: "read x" },
        { role: "assistant", content: "", tool_calls: [{ id: "tu1", type: "function", function: { name: "read", arguments: "{\"file_path\":\"x\"}" } }] },
        { role: "tool", tool_call_id: "tu1", content: "hi" },
      ],
    })
    expect(second.status).toBe(200)
    // Resume proof: the SDK was invoked with the stored session id.
    expect(capturedQueryParams.options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParams.options.resumeSessionAt).toBe(assistantToolTurn.uuid)
    const promptMessages: any[] = []
    for await (const message of capturedQueryParams.prompt) promptMessages.push(message)
    expect(promptMessages).toHaveLength(1)
    expect(promptMessages[0].type).toBe("user")
    expect(promptMessages[0].message.content.map((b: any) => [b.type, b.tool_use_id])).toEqual([["tool_result", "tu1"]])
  })

  it("non-stream: a session-keyed chat completions turn answering two parallel tool calls resumes at the checkpoint", async () => {
    const sessionKey = `es-openai-keyed-parallel-${TEST_RUN_ID}`
    usedSessionKeys.add(sessionKey)
    const headers = {
      "Content-Type": "application/json",
      "x-api-key": "dummy",
      "x-session-affinity": sessionKey,
    }
    const readFunction = {
      type: "function",
      function: { name: READ_TOOL.name, description: READ_TOOL.description, parameters: READ_TOOL.input_schema },
    }
    const postChat = (body: Record<string, unknown>) => app.fetch(new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "claude-sonnet-4-5", max_tokens: 400, stream: false, tools: [readFunction], ...body }),
    }))

    const assistantToolTurn = assistantMessage([
      { type: "tool_use", id: "tu1", name: "read", input: { file_path: "x" } },
      { type: "tool_use", id: "tu2", name: "read", input: { file_path: "y" } },
    ])
    mockMessages = [assistantToolTurn, userDenyMessage("tu1"), userDenyMessage("tu2")]
    const first = await postChat({ messages: [{ role: "user", content: "read x and y" }] })
    expect(first.status).toBe(200)
    const firstBody = await first.json() as any
    expect(firstBody.choices[0].finish_reason).toBe("tool_calls")
    expect(firstBody.choices[0].message.tool_calls).toHaveLength(2)
    expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe(initialManagedSessionId())

    // OpenAI carries one `tool` message per call; both must land in one
    // user turn or the checkpoint continuation refuses the split batch.
    mockMessages = [assistantMessage([{ type: "text", text: "x says hi, y says ho" }])]
    const second = await postChat({
      messages: [
        { role: "user", content: "read x and y" },
        { role: "assistant", content: "", tool_calls: [
          { id: "tu1", type: "function", function: { name: "read", arguments: "{\"file_path\":\"x\"}" } },
          { id: "tu2", type: "function", function: { name: "read", arguments: "{\"file_path\":\"y\"}" } },
        ] },
        { role: "tool", tool_call_id: "tu1", content: "hi" },
        { role: "tool", tool_call_id: "tu2", content: "ho" },
      ],
    })
    expect(second.status).toBe(200)
    expect(capturedQueryParams.options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParams.options.resumeSessionAt).toBe(assistantToolTurn.uuid)
    const promptMessages: any[] = []
    for await (const message of capturedQueryParams.prompt) promptMessages.push(message)
    expect(promptMessages).toHaveLength(1)
    expect(promptMessages[0].type).toBe("user")
    expect(promptMessages[0].message.content.map((b: any) => [b.type, b.tool_use_id]))
      .toEqual([["tool_result", "tu1"], ["tool_result", "tu2"]])
  })

  it("stream: a session-keyed chat completions tool turn stores the checkpoint and the next turn resumes it", async () => {
    const sessionKey = `es-openai-keyed-stream-${TEST_RUN_ID}`
    usedSessionKeys.add(sessionKey)
    const headers = {
      "Content-Type": "application/json",
      "x-api-key": "dummy",
      "x-session-affinity": sessionKey,
    }
    const readFunction = {
      type: "function",
      function: { name: READ_TOOL.name, description: READ_TOOL.description, parameters: READ_TOOL.input_schema },
    }
    const postChat = (body: Record<string, unknown>) => app.fetch(new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "claude-sonnet-4-5", max_tokens: 400, tools: [readFunction], ...body }),
    }))

    const toolTurn = assistantMessage([
      { type: "tool_use", id: "stream-keyed-tool", name: "read", input: { file_path: "x" } },
    ])
    mockMessages = [
      messageStart("msg_openai_keyed_stream"),
      toolUseBlockStart(0, "read", "stream-keyed-tool"),
      inputJsonDelta(0, '{"file_path":"x"}'),
      blockStop(0),
      messageDelta("tool_use"),
      toolTurn,
      userDenyMessage("stream-keyed-tool"),
    ]
    mockTerminalError = new Error("Claude Code returned an error result: Reached maximum number of turns (1)")

    const first = await postChat({ stream: true, messages: [{ role: "user", content: "read x once" }] })
    expect(first.status).toBe(200)
    const firstBody = await first.text()
    expect(firstBody).toContain("tool_calls")
    expect(firstBody).toContain("read")
    expect(lookupSharedSession(sessionKey)?.claudeSessionId).toBe(initialManagedSessionId())

    mockTerminalError = undefined
    mockMessages = [assistantMessage([{ type: "text", text: "the file says X" }])]
    const second = await postChat({
      stream: false,
      messages: [
        { role: "user", content: "read x once" },
        { role: "assistant", content: "", tool_calls: [{ id: "stream-keyed-tool", type: "function", function: { name: "read", arguments: "{\"file_path\":\"x\"}" } }] },
        { role: "tool", tool_call_id: "stream-keyed-tool", content: "X" },
      ],
    })
    expect(second.status).toBe(200)
    expect(capturedQueryParamsAll[1].options.resume).toBe(initialManagedSessionId())
    expect(capturedQueryParamsAll[1].options.resumeSessionAt).toBe(toolTurn.uuid)
  })
})

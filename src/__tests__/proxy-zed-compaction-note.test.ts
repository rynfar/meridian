/**
 * Compaction observability and opt-in inline notes — full HTTP layer, mocked SDK.
 *
 * Compactions (`system/compact_boundary`) are always logged (`context_compacted` /
 * `session.context_compacted`) and exposed via non-stream
 * `x-meridian-context-compacted*` headers on `/v1/messages`, `/v1/chat/completions`,
 * and `/v1/responses`. Inline `[meridian] Claude Code compacted …` notes are
 * opt-in (`MERIDIAN_COMPACTION_NOTE=1`), overridden off by
 * `MERIDIAN_NO_COMPACTION_NOTE=1`, and suppressed on tool-only turns,
 * auxiliary/keyless requests, and structured outputs.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import {
  assistantMessage,
  blockStop,
  inputJsonDelta,
  messageDelta,
  messageStart,
  messageStop,
  resolveMockSdkSessionId,
  textBlockStart,
  textDelta,
  toolUseBlockStart,
} from "./helpers"

let mockMessages: any[] = []
let mockAttemptFactory: ((params: any) => AsyncGenerator<any>) | null = null

installSdkMock(() => ({
  query: (params: any) => {
    if (mockAttemptFactory) return mockAttemptFactory(params)
    const preHook = params?.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
    const sessionId = resolveMockSdkSessionId(params?.options, "zed-compaction-session")
    return (async function* () {
      let sawDeny = false
      let sawResult = false
      for (const msg of mockMessages) {
        const delivered = { ...msg, session_id: sessionId }
        if (delivered.type === "user" && delivered.message?.content?.some((b: any) => b?.type === "tool_result")) sawDeny = true
        if (delivered.type === "result") sawResult = true
        yield delivered
        if (preHook && delivered.type === "assistant" && Array.isArray(delivered.message?.content)) {
          for (const block of delivered.message.content) {
            if (block?.type !== "tool_use") continue
            void Promise.resolve(preHook({
              tool_name: block.name,
              tool_use_id: block.id,
              tool_input: block.input,
            }, undefined, { signal: new AbortController().signal }))
          }
        }
      }
      if (sawDeny && !sawResult) yield { type: "result", subtype: "success", is_error: false, session_id: sessionId }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: { tool: () => {}, registerTool: () => ({}) } }),
  tool: () => ({}),
}), "proxy-zed-compaction-note.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: { tool: () => {}, registerTool: () => ({}) } }),
}))

const { createProxyServer } = await import("../proxy/server")
const { clearSessionCache } = await import("../proxy/session/cache")
const { setSessionStoreDir } = await import("../proxy/sessionStore")
const { diagnosticLog } = await import("../telemetry")
const { COMPACTION_HEADER, COMPACTION_TRIGGER_HEADER } = await import("../proxy/compactionNote")

const TEST_SESSION_DIR = mkdtempSync(join(tmpdir(), "meridian-zed-compaction-"))
const ZED_HEADERS = { "Content-Type": "application/json", "User-Agent": "Zed/1.25.3 (windows; x86_64)" }
const AGENT_SYSTEM = "You are the Zed agent.\n\nThe current project contains the following root directories:\n\n- `C:\\proj`"
const GREP_FUNCTION = {
  type: "function",
  function: {
    name: "grep",
    description: "Search file contents",
    parameters: { type: "object", properties: { regex: { type: "string" } }, required: ["regex"] },
  },
}
const CONVERSATION = [
  { role: "user", content: "tell me about the duplicates" },
  { role: "assistant", content: "There are three." },
  { role: "user", content: "and now?" },
]
const COMPACTION_NOTE =
  "[meridian] Claude Code compacted this conversation's context automatically: 180,000 tokens before, 42,000 tokens after. " +
  "The model now sees the earlier turns as a summary.\n\n"
const MANUAL_NOTE =
  "[meridian] Claude Code compacted this conversation's context on request: 1,757 tokens before, 903 tokens after. " +
  "The model now sees the earlier turns as a summary.\n\n"

const ENV_KEYS = [
  "MERIDIAN_COMPACTION_NOTE",
  "MERIDIAN_NO_COMPACTION_NOTE",
  "MERIDIAN_MAX_TOOL_RESULT_BYTES",
  "MERIDIAN_TOOL_RESULT_NOTE",
  "RATE_LIMIT_BASE_DELAY_MS",
] as const

function compactBoundary(preTokens: number, postTokens?: number, trigger: "auto" | "manual" = "auto") {
  return {
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger, pre_tokens: preTokens, post_tokens: postTokens },
    uuid: randomUUID(),
  }
}

function resultMessage(extra: Record<string, unknown> = {}) {
  return { type: "result", subtype: "success", is_error: false, uuid: randomUUID(), ...extra }
}

function zedRequest(
  app: any,
  messages: Array<Record<string, unknown>>,
  stream: boolean,
  overrides: Record<string, unknown> = {},
): Promise<Response> {
  return app.fetch(new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: ZED_HEADERS,
    body: JSON.stringify({
      model: "claude-opus-5-5",
      stream,
      prompt_cache_key: `thread-${randomUUID()}`,
      messages: [{ role: "system", content: AGENT_SYSTEM }, ...messages],
      tools: [GREP_FUNCTION],
      ...overrides,
    }),
  }))
}

async function readAll(res: Response): Promise<string> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  return text
}

function streamChunks(sse: string): Array<{
  choices?: Array<{ delta?: { content?: string; tool_calls?: unknown[] }; finish_reason?: string | null }>
}> {
  return sse.split("\n")
    .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice(6)))
}

function streamedText(sse: string): string {
  return streamChunks(sse).map((chunk) => chunk.choices?.[0]?.delta?.content ?? "").join("")
}

function finishReason(sse: string): string | undefined {
  return streamChunks(sse).map((chunk) => chunk.choices?.[0]?.finish_reason).find((reason) => Boolean(reason)) ?? undefined
}

function parseAnthropicSse(sse: string): Array<{ event: string; data: Record<string, unknown> }> {
  const out: Array<{ event: string; data: Record<string, unknown> }> = []
  for (const frame of sse.split("\n\n")) {
    let eventName = ""
    let dataLine = ""
    for (const line of frame.split("\n")) {
      if (line.startsWith("event: ")) eventName = line.slice(7).trim()
      else if (line.startsWith("data: ")) dataLine = line.slice(6).trim()
    }
    if (!eventName || !dataLine) continue
    out.push({ event: eventName, data: JSON.parse(dataLine) as Record<string, unknown> })
  }
  return out
}

function assertValidAnthropicBlockFraming(events: ReadonlyArray<{ event: string; data: Record<string, unknown> }>): void {
  const openIndices = new Set<number>()
  for (const { event, data } of events) {
    if (event === "content_block_start") {
      const idx = data.index as number
      expect(openIndices.size).toBe(0)
      expect(openIndices.has(idx)).toBe(false)
      openIndices.add(idx)
    } else if (event === "content_block_delta") {
      expect(openIndices.has(data.index as number)).toBe(true)
    } else if (event === "content_block_stop") {
      const idx = data.index as number
      expect(openIndices.has(idx)).toBe(true)
      openIndices.delete(idx)
    }
  }
  expect(openIndices.size).toBe(0)
}

describe("compaction observability & opt-in notice", () => {
  let app: any
  const savedEnv = new Map<string, string | undefined>()

  beforeAll(() => {
    setSessionStoreDir(TEST_SESSION_DIR)
    app = createProxyServer({ port: 0, host: "127.0.0.1" }).app
  })

  afterAll(() => {
    setSessionStoreDir(null)
    rmSync(TEST_SESSION_DIR, { recursive: true, force: true })
  })

  beforeEach(() => {
    diagnosticLog.clear()
    for (const key of ENV_KEYS) {
      savedEnv.set(key, process.env[key])
      delete process.env[key]
    }
    mockMessages = []
    mockAttemptFactory = null
  })

  afterEach(async () => {
    await clearSessionCache()
    for (const key of ENV_KEYS) {
      const prev = savedEnv.get(key)
      if (prev !== undefined) process.env[key] = prev
      else delete process.env[key]
    }
  })

  describe("default-off behavior and out-of-band headers", () => {
    it("is disabled by default (including '0'/'false') while logging and setting non-stream headers across endpoints", async () => {
      for (const setting of [undefined, "0", "false"]) {
        if (setting === undefined) delete process.env.MERIDIAN_COMPACTION_NOTE
        else process.env.MERIDIAN_COMPACTION_NOTE = setting

        // Streamed Chat Completions: no inline note
        mockMessages = [
          compactBoundary(180_000, 42_000),
          messageStart(), textBlockStart(0), textDelta(0, "quiet"), blockStop(0), messageDelta("end_turn"), messageStop(),
        ]
        const streamRes = await zedRequest(app, CONVERSATION, true)
        expect(streamRes.status).toBe(200)
        expect(streamedText(await readAll(streamRes))).toBe("quiet")
      }

      delete process.env.MERIDIAN_COMPACTION_NOTE

      // Non-stream /v1/chat/completions
      mockMessages = [compactBoundary(1_757, 903, "manual"), resultMessage()]
      const chatRes = await zedRequest(app, [...CONVERSATION.slice(0, 2), { role: "user", content: "/compact" }], false)
      expect(chatRes.status).toBe(200)
      expect(chatRes.headers.get(COMPACTION_HEADER)).toBe("1")
      expect(chatRes.headers.get(COMPACTION_TRIGGER_HEADER)).toBe("manual")
      const chatBody = await chatRes.json() as { choices: Array<{ message: { content: string } }> }
      expect(chatBody.choices[0]!.message.content).not.toContain("[meridian]")

      // Non-stream /v1/messages
      mockMessages = [
        compactBoundary(180_000, 42_000, "auto"),
        assistantMessage([{ type: "text", text: "plain" }]),
        resultMessage(),
      ]
      const msgRes = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          max_tokens: 64,
          messages: [{ role: "user", content: "hi" }],
        }),
      }))
      expect(msgRes.status).toBe(200)
      expect(msgRes.headers.get(COMPACTION_HEADER)).toBe("1")
      expect(msgRes.headers.get(COMPACTION_TRIGGER_HEADER)).toBe("auto")
      const msgBody = await msgRes.json() as { content: Array<{ text?: string }> }
      expect(msgBody.content[0]!.text).toBe("plain")

      // Non-stream /v1/responses
      const respRes = await app.fetch(new Request("http://localhost/v1/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          stream: false,
          input: "hi",
        }),
      }))
      expect(respRes.status).toBe(200)
      expect(respRes.headers.get(COMPACTION_HEADER)).toBe("1")
      expect(respRes.headers.get(COMPACTION_TRIGGER_HEADER)).toBe("auto")
      const respJson = await respRes.json() as { output?: Array<{ content?: Array<{ text?: string }> }> }
      expect(respJson.output?.[0]?.content?.[0]?.text).toBe("plain")

      const logged = diagnosticLog.getRecent({ category: "token", limit: 50 })
        .some((entry) => entry.message.includes("context_compacted: auto compaction, 180,000 tokens before, 42,000 tokens after"))
      expect(logged).toBe(true)
    })

    it("lets MERIDIAN_NO_COMPACTION_NOTE=1 override MERIDIAN_COMPACTION_NOTE=1 while preserving headers and logs", async () => {
      process.env.MERIDIAN_COMPACTION_NOTE = "1"
      process.env.MERIDIAN_NO_COMPACTION_NOTE = "1"
      mockMessages = [
        compactBoundary(180_000, 42_000),
        assistantMessage([{ type: "text", text: "quiet" }]),
        resultMessage(),
      ]
      const res = await zedRequest(app, CONVERSATION, false)
      expect(res.status).toBe(200)
      expect(res.headers.get(COMPACTION_HEADER)).toBe("1")
      expect(res.headers.get(COMPACTION_TRIGGER_HEADER)).toBe("auto")
      const body = await res.json() as { choices: Array<{ message: { content: string } }> }
      expect(body.choices[0]!.message.content).toBe("quiet")
      expect(
        diagnosticLog.getRecent({ category: "token", limit: 50 })
          .some((entry) => entry.message.includes("context_compacted: auto compaction, 180,000 tokens before, 42,000 tokens after")),
      ).toBe(true)

      // MERIDIAN_NO_COMPACTION_NOTE=0 does NOT disable opt-in
      process.env.MERIDIAN_NO_COMPACTION_NOTE = "0"
      const res2 = await zedRequest(app, CONVERSATION, false)
      expect(res2.status).toBe(200)
      const body2 = await res2.json() as { choices: Array<{ message: { content: string } }> }
      expect(body2.choices[0]!.message.content).toBe(`${COMPACTION_NOTE}quiet`)
    })
  })

  describe("opt-in inline notes (MERIDIAN_COMPACTION_NOTE=1)", () => {
    beforeEach(() => {
      process.env.MERIDIAN_COMPACTION_NOTE = "1"
    })

    it("prepends before first text_delta on leading compaction (stream) and unstreamed fallback", async () => {
      mockMessages = [
        compactBoundary(180_000, 42_000),
        messageStart(), textBlockStart(0), textDelta(0, "ok"), blockStop(0), messageDelta("end_turn"), messageStop(),
      ]
      const res = await zedRequest(app, CONVERSATION, true)
      expect(res.status).toBe(200)
      expect(streamedText(await readAll(res))).toBe(`${COMPACTION_NOTE}ok`)

      // Unstreamed assistant envelope fallback inside stream mode
      mockMessages = [
        compactBoundary(180_000, 42_000),
        assistantMessage([{ type: "text", text: "unstreamed" }]),
        resultMessage(),
      ]
      const resUnstreamed = await zedRequest(app, CONVERSATION, true)
      expect(resUnstreamed.status).toBe(200)
      expect(streamedText(await readAll(resUnstreamed))).toBe(`${COMPACTION_NOTE}unstreamed`)
    })

    it("places mid-turn compaction between text turns without breaking SSE block framing even if emitted while a block is open", async () => {
      mockMessages = [
        messageStart(), textBlockStart(0), textDelta(0, "before"),
        compactBoundary(180_000, 42_000),
        blockStop(0),
        messageStart("msg_2"), textBlockStart(0), textDelta(0, "after"), blockStop(0), messageDelta("end_turn"), messageStop(),
      ]
      const res = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          max_tokens: 128,
          stream: true,
          messages: [{ role: "user", content: "hi" }],
        }),
      }))
      expect(res.status).toBe(200)
      const events = parseAnthropicSse(await readAll(res))
      assertValidAnthropicBlockFraming(events)
      const text = events
        .filter((e) => e.event === "content_block_delta" && (e.data.delta as { type?: string })?.type === "text_delta")
        .map((e) => (e.data.delta as { text: string }).text)
        .join("")
      expect(text).toBe(`before${COMPACTION_NOTE}after`)
    })

    it("emits a clean closed trailing block after pure-prose turns when no follow-up text arrives", async () => {
      mockMessages = [
        messageStart(), textBlockStart(0), textDelta(0, "prose."), blockStop(0),
        compactBoundary(180_000, 42_000),
        messageDelta("end_turn"), messageStop(),
      ]
      const res = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          max_tokens: 128,
          stream: true,
          messages: [{ role: "user", content: "hi" }],
        }),
      }))
      expect(res.status).toBe(200)
      const events = parseAnthropicSse(await readAll(res))
      assertValidAnthropicBlockFraming(events)
      const text = events
        .filter((e) => e.event === "content_block_delta" && (e.data.delta as { type?: string })?.type === "text_delta")
        .map((e) => (e.data.delta as { text: string }).text)
        .join("")
      expect(text).toBe(`prose.${COMPACTION_NOTE}`)
    })

    it("answers with the note alone on manual /compact (streamed without silent_turn & non-streamed without generic fallback)", async () => {
      mockMessages = [compactBoundary(1_757, 903, "manual"), resultMessage()]
      const resStream = await zedRequest(app, [...CONVERSATION.slice(0, 2), { role: "user", content: "/compact" }], true)
      expect(resStream.status).toBe(200)
      const sse = await readAll(resStream)
      expect(streamedText(sse)).toBe(MANUAL_NOTE)
      expect(finishReason(sse)).toBe("stop")
      expect(
        diagnosticLog.getRecent({ category: "session", limit: 50 })
          .some((entry) => entry.message.includes("silent_turn")),
      ).toBe(false)

      const resJson = await zedRequest(app, [...CONVERSATION.slice(0, 2), { role: "user", content: "/compact" }], false)
      expect(resJson.status).toBe(200)
      expect(resJson.headers.get(COMPACTION_HEADER)).toBe("1")
      expect(resJson.headers.get(COMPACTION_TRIGGER_HEADER)).toBe("manual")
      const body = await resJson.json() as { choices: Array<{ message: { content: string } }> }
      expect(body.choices[0]!.message.content).toBe(MANUAL_NOTE)
    })

    it("orders withheld-tool note before compaction note when both are opted in", async () => {
      process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "100"
      process.env.MERIDIAN_TOOL_RESULT_NOTE = "1"
      mockMessages = [
        compactBoundary(180_000, 42_000),
        messageStart(), textBlockStart(0), textDelta(0, "done"), blockStop(0), messageDelta("end_turn"), messageStop(),
      ]
      const callId = "call_1"
      const hugeMsgs = [
        { role: "user", content: "run grep" },
        { role: "assistant", content: null, tool_calls: [{ id: callId, type: "function", function: { name: "grep", arguments: "{\"regex\":\"a\"}" } }] },
        { role: "tool", tool_call_id: callId, content: "x".repeat(500) },
      ]
      const resStream = await zedRequest(app, hugeMsgs, true)
      expect(resStream.status).toBe(200)
      const text = streamedText(await readAll(resStream))
      expect(text.startsWith("[meridian] Withheld 1 tool result")).toBe(true)
      expect(text).toContain(`${COMPACTION_NOTE}done`)
    })

    it("discards compactions from an abandoned retry attempt before yielding content", async () => {
      process.env.RATE_LIMIT_BASE_DELAY_MS = "1"
      let attempt = 0
      mockAttemptFactory = (params: any) => {
        attempt += 1
        const sessionId = resolveMockSdkSessionId(params?.options, "zed-compaction-retry")
        if (attempt === 1) {
          return (async function* () {
            yield { ...compactBoundary(99_000, 10_000, "auto"), session_id: sessionId }
            throw new Error("Rate limit reached (429)")
          })()
        }
        return (async function* () {
          yield { ...assistantMessage([{ type: "text", text: "clean-after-retry" }]), session_id: sessionId }
          yield { ...resultMessage(), session_id: sessionId }
        })()
      }

      // Non-stream retry reset
      const jsonRes = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-5", max_tokens: 64, stream: false, messages: [{ role: "user", content: "hi" }] }),
      }))
      expect(jsonRes.status).toBe(200)
      expect(jsonRes.headers.get(COMPACTION_HEADER)).toBeNull()
      const jsonBody = await jsonRes.json() as { content: Array<{ text?: string }> }
      expect(jsonBody.content[0]!.text).toBe("clean-after-retry")

      // Stream retry reset
      attempt = 0
      const streamRes = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-5", max_tokens: 64, stream: true, messages: [{ role: "user", content: "hi" }] }),
      }))
      expect(streamRes.status).toBe(200)
      const events = parseAnthropicSse(await readAll(streamRes))
      const text = events
        .filter((e) => e.event === "content_block_delta" && (e.data.delta as { type?: string })?.type === "text_delta")
        .map((e) => (e.data.delta as { text: string }).text)
        .join("")
      expect(text).toBe("clean-after-retry")
    })
  })

  describe("suppression boundaries (even with MERIDIAN_COMPACTION_NOTE=1)", () => {
    beforeEach(() => {
      process.env.MERIDIAN_COMPACTION_NOTE = "1"
    })

    it("never injects prose into tool-only turns (streamed or non-streamed)", async () => {
      const denyUser = (id: string) => ({
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "forwarded" }] },
      })

      // Streamed tool-only turn with leading and trailing compaction boundaries
      mockMessages = [
        compactBoundary(180_000, 42_000),
        messageStart(),
        toolUseBlockStart(0, "mcp__oc__grep", "toolu_1"),
        inputJsonDelta(0, "{\"regex\":\"foo\"}"),
        blockStop(0),
        messageDelta("tool_use"),
        messageStop(),
        assistantMessage([{ type: "tool_use", id: "toolu_1", name: "grep", input: { regex: "foo" } }]),
        denyUser("toolu_1"),
        compactBoundary(190_000, 40_000),
      ]
      const streamRes = await zedRequest(app, CONVERSATION, true)
      expect(streamRes.status).toBe(200)
      const sse = await readAll(streamRes)
      expect(streamedText(sse)).toBe("")
      expect(finishReason(sse)).toBe("tool_calls")

      // Non-stream tool-only turn
      const toolOnlyAssistant = assistantMessage([{ type: "tool_use", id: "toolu_2", name: "grep", input: { regex: "foo" } }])
      mockMessages = [
        compactBoundary(180_000, 42_000),
        { ...toolOnlyAssistant, message: { ...toolOnlyAssistant.message, stop_reason: "tool_use" } },
        denyUser("toolu_2"),
      ]
      const jsonRes = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          max_tokens: 64,
          messages: [{ role: "user", content: "search" }],
        }),
      }))
      expect(jsonRes.status).toBe(200)
      expect(jsonRes.headers.get(COMPACTION_HEADER)).toBe("1")
      const msgBody = await jsonRes.json() as { content: Array<{ type: string; text?: string }> }
      expect(msgBody.content.every((b) => b.type === "tool_use")).toBe(true)
    })

    it("suppresses notes on keyless Zed title one-shots while keeping logs and headers", async () => {
      mockMessages = [
        compactBoundary(180_000, 42_000),
        messageStart(), textBlockStart(0), textDelta(0, "Short Thread Title"), blockStop(0), messageDelta("end_turn"), messageStop(),
      ]
      const res = await app.fetch(new Request("http://localhost/v1/chat/completions", {
        method: "POST",
        headers: ZED_HEADERS,
        body: JSON.stringify({
          model: "claude-opus-5-5",
          stream: true,
          messages: [
            { role: "user", content: "tell me about the duplicates" },
            { role: "user", content: "Generate a concise 3-7 word title for this conversation, omitting punctuation. Go straight to the title." },
          ],
        }),
      }))
      expect(res.status).toBe(200)
      expect(streamedText(await readAll(res))).toBe("Short Thread Title")
    })

    it("suppresses notes on structured outputs across /v1/chat/completions (+ tools), /v1/responses, and /v1/messages", async () => {
      const jsonAnswer = "{\"ok\":true}"

      // /v1/chat/completions with response_format + tools (stream & non-stream)
      mockMessages = [
        compactBoundary(180_000, 42_000),
        messageStart(), textBlockStart(0), textDelta(0, jsonAnswer), blockStop(0), messageDelta("end_turn"), messageStop(),
      ]
      const ccStream = await zedRequest(app, CONVERSATION, true, {
        response_format: { type: "json_object" },
        tools: [GREP_FUNCTION],
      })
      expect(ccStream.status).toBe(200)
      expect(streamedText(await readAll(ccStream))).toBe(jsonAnswer)

      mockMessages = [compactBoundary(180_000, 42_000), assistantMessage([{ type: "text", text: jsonAnswer }]), resultMessage()]
      const ccJson = await zedRequest(app, CONVERSATION, false, {
        response_format: { type: "json_object" },
        tools: [GREP_FUNCTION],
      })
      expect(ccJson.status).toBe(200)
      expect(ccJson.headers.get(COMPACTION_HEADER)).toBe("1")
      const ccBody = await ccJson.json() as { choices: Array<{ message: { content: string } }> }
      expect(ccBody.choices[0]!.message.content).toBe(jsonAnswer)

      // /v1/responses with text.format (non-stream & stream)
      mockMessages = [compactBoundary(180_000, 42_000), assistantMessage([{ type: "text", text: jsonAnswer }]), resultMessage()]
      const respFormat = {
        type: "json_schema",
        name: "out",
        schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
      }
      const respJson = await app.fetch(new Request("http://localhost/v1/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-5", stream: false, input: "hi", text: { format: respFormat } }),
      }))
      expect(respJson.status).toBe(200)
      expect(respJson.headers.get(COMPACTION_HEADER)).toBe("1")
      const respBody = await respJson.json() as { output?: Array<{ content?: Array<{ text?: string }> }> }
      expect(respBody.output?.[0]?.content?.[0]?.text).toBe(jsonAnswer)

      mockMessages = [
        compactBoundary(180_000, 42_000),
        messageStart(), textBlockStart(0), textDelta(0, jsonAnswer), blockStop(0), messageDelta("end_turn"), messageStop(),
      ]
      const respStream = await app.fetch(new Request("http://localhost/v1/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-5", stream: true, input: "hi", text: { format: respFormat } }),
      }))
      expect(respStream.status).toBe(200)
      const respSse = await readAll(respStream)
      expect(respSse).toContain(JSON.stringify(jsonAnswer))
      expect(respSse).not.toContain("[meridian]")

      // /v1/messages with output_config.format
      mockMessages = [
        compactBoundary(180_000, 42_000),
        assistantMessage([{ type: "text", text: jsonAnswer }]),
        resultMessage({ structured_output: { ok: true } }),
      ]
      const msgJson = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          max_tokens: 64,
          stream: false,
          messages: [{ role: "user", content: "hi" }],
          output_config: { format: { type: "json_schema", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false } } },
        }),
      }))
      expect(msgJson.status).toBe(200)
      expect(msgJson.headers.get(COMPACTION_HEADER)).toBe("1")
      const msgBody = await msgJson.json() as { content: Array<{ text?: string }> }
      expect(JSON.parse(msgBody.content[0]!.text!)).toEqual({ ok: true })
    })

    it("never fabricates or prepends compaction notes when result.is_error is true or assistant stop_reason is refusal", async () => {
      // 1) Compaction-only failed result (no assistant text)
      mockMessages = [compactBoundary(1_757, 903, "manual"), resultMessage({ is_error: true })]
      const streamErr = await zedRequest(app, [...CONVERSATION.slice(0, 2), { role: "user", content: "/compact" }], true)
      expect(streamErr.status).toBe(200)
      expect(streamedText(await readAll(streamErr))).toBe("")

      const jsonErr = await zedRequest(app, [...CONVERSATION.slice(0, 2), { role: "user", content: "/compact" }], false)
      expect(jsonErr.status).toBe(200)
      const jsonErrBody = await jsonErr.json() as { choices: Array<{ message: { content: string } }> }
      expect(jsonErrBody.choices[0]!.message.content).not.toContain("[meridian]")

      // 2) Failed result WITH assistant text: non-stream and unstreamed SSE fallback must suppress note
      mockMessages = [
        compactBoundary(180_000, 42_000),
        assistantMessage([{ type: "text", text: "partial answer" }]),
        resultMessage({ is_error: true }),
      ]
      const jsonTextErr = await zedRequest(app, CONVERSATION, false)
      expect(jsonTextErr.status).toBe(200)
      const jsonTextErrBody = await jsonTextErr.json() as { choices: Array<{ message: { content: string } }> }
      expect(jsonTextErrBody.choices[0]!.message.content).toBe("partial answer")

      const unstreamedTextErr = await zedRequest(app, CONVERSATION, true)
      expect(unstreamedTextErr.status).toBe(200)
      expect(streamedText(await readAll(unstreamedTextErr))).toBe("partial answer")

      // 3) Refusal assistant turn (stop_reason === "refusal") WITH assistant text: non-stream and unstreamed SSE fallback
      const refusedAssistant = assistantMessage([{ type: "text", text: "refused" }])
      mockMessages = [
        compactBoundary(180_000, 42_000),
        { ...refusedAssistant, message: { ...refusedAssistant.message, stop_reason: "refusal" } },
        resultMessage(),
      ]
      const jsonRefusal = await zedRequest(app, CONVERSATION, false)
      expect(jsonRefusal.status).toBe(200)
      const jsonRefusalBody = await jsonRefusal.json() as { choices: Array<{ message: { content: string } }> }
      expect(jsonRefusalBody.choices[0]!.message.content).toBe("refused")

      const unstreamedRefusal = await zedRequest(app, CONVERSATION, true)
      expect(unstreamedRefusal.status).toBe(200)
      expect(streamedText(await readAll(unstreamedRefusal))).toBe("refused")
    })
  })
})

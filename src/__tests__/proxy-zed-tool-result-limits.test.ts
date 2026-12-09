/**
 * Opt-in oversized client tool result limits — full HTTP layer, mocked SDK.
 *
 * Verifies:
 * - Default OFF (unset env): oversized results pass verbatim, zero headers, zero prose note.
 * - Opt-in limits with default silent prose: `is_error` notice reaches model, out-of-band
 *   `x-meridian-tool-results-withheld*` headers emit on `/v1/messages`, `/v1/chat/completions`,
 *   and `/v1/responses` (JSON and SSE), and assistant prose is untouched.
 * - Fresh replay consistency after an aggregate per-turn cut: a result withheld live under
 *   `MERIDIAN_MAX_TURN_RESULTS_PCT` stays withheld on a later turn's fresh replay.
 * - Opt-in `MERIDIAN_TOOL_RESULT_NOTE=1`: prepends `[meridian] Withheld …` into the first
 *   real assistant text block (single block) and suppresses on keyless Zed titles, tool-only
 *   turns (non-stream and stream), `/v1/responses` `text.format`, `/v1/chat/completions`
 *   `response_format` + `tools`, and `MERIDIAN_NO_TOOL_RESULT_NOTE=1`.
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
let capturedQueryParamsAll: any[] = []
let mockOnQuery: ((params: any) => Error | undefined) | null = null

installSdkMock(() => ({
  query: (params: any) => {
    capturedQueryParamsAll.push(params)
    const preHook = params?.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
    const sessionId = resolveMockSdkSessionId(params?.options, "zed-limits-session")
    const err = mockOnQuery?.(params)
    return (async function* () {
      if (err) throw err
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
}), "proxy-zed-tool-result-limits.test.ts")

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

const TEST_SESSION_DIR = mkdtempSync(join(tmpdir(), "meridian-zed-limits-"))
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
const ANTHROPIC_GREP_TOOL = {
  name: "grep",
  description: "Search file contents",
  input_schema: { type: "object", properties: { regex: { type: "string" } }, required: ["regex"] },
}
const RESPONSES_GREP_TOOL = {
  type: "function",
  name: "grep",
  description: "Search file contents",
  parameters: { type: "object", properties: { regex: { type: "string" } }, required: ["regex"] },
}

const PAYLOAD = "PAYLOAD-START " + "0123456789abcdef".repeat(400) + " PAYLOAD-END" // ~6.4 KB
const NOTE_PREFIX = "[meridian] Withheld 1 tool result before they reached the model: grep 6 KB. Limit: 1 KB per result ("

const ENV_KEYS = [
  "MERIDIAN_MAX_TOOL_RESULT_PCT",
  "MERIDIAN_MAX_TURN_RESULTS_PCT",
  "MERIDIAN_MAX_TOOL_RESULT_BYTES",
  "MERIDIAN_TOOL_RESULT_NOTE",
  "MERIDIAN_NO_TOOL_RESULT_NOTE",
] as const

function userDenyMessage(toolUseId: string) {
  return {
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: "forwarded to client", is_error: true }] },
    parent_tool_use_id: null,
    uuid: randomUUID(),
  }
}

const QUESTION = { role: "user", content: "find the duplicate ids" }
const TOOL_CALL = { role: "assistant", content: "", tool_calls: [{ id: "toolu_1", type: "function", function: { name: "grep", arguments: "{\"regex\":\"dup\"}" } }] }
const TOOL_RESULT = { role: "tool", tool_call_id: "toolu_1", content: PAYLOAD }

function zedRequest(
  app: any,
  threadId: string,
  messages: Array<Record<string, unknown>>,
  stream = false,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  return app.fetch(new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: ZED_HEADERS,
    body: JSON.stringify({
      model: "claude-opus-5-5",
      stream,
      prompt_cache_key: threadId,
      messages: [{ role: "system", content: AGENT_SYSTEM }, ...messages],
      tools: [GREP_FUNCTION],
      ...extra,
    }),
  }))
}

const TITLE_PROMPT = { role: "user", content: "Generate a concise 3-7 word title for this conversation, omitting punctuation." }

/** Keyless Zed title one-shot: no prompt_cache_key, no agent system prompt, no tools. */
function keylessZedTitleRequest(app: any, messages: Array<Record<string, unknown>>, stream = true): Promise<Response> {
  return app.fetch(new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: ZED_HEADERS,
    body: JSON.stringify({
      model: "claude-opus-5-5",
      stream,
      messages: [...messages, TITLE_PROMPT],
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

function streamedText(sse: string): string {
  return sse.split("\n")
    .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> })
    .map((chunk) => chunk.choices?.[0]?.delta?.content ?? "")
    .join("")
}

function resultText(block: { content: unknown }): string {
  if (typeof block.content === "string") return block.content
  return (block.content as Array<{ type?: string; text?: string }>)
    .map((part) => (part.type === "text" ? part.text ?? "" : "")).join("\n")
}

async function promptMessagesOf(params: any): Promise<any[]> {
  const prompt = params.prompt
  if (typeof prompt === "string") return [prompt]
  const messages: any[] = []
  for await (const message of prompt) messages.push(message)
  return messages
}

async function toolCallTurn(app: any, threadId: string): Promise<void> {
  mockMessages = [
    assistantMessage([{ type: "tool_use", id: "toolu_1", name: "grep", input: { regex: "dup" } }]),
    userDenyMessage("toolu_1"),
  ]
  const first = await zedRequest(app, threadId, [QUESTION])
  expect(first.status).toBe(200)
  const body = await first.json() as any
  expect(body.choices[0].finish_reason).toBe("tool_calls")
  expect(body.choices[0].message.tool_calls[0].function.name).toBe("grep")
}

describe("Client tool result limits (HTTP integration, mocked SDK)", () => {
  let app: any
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

  beforeAll(() => {
    setSessionStoreDir(TEST_SESSION_DIR)
    app = createProxyServer({ port: 0, host: "127.0.0.1" }).app
  })

  afterAll(() => {
    setSessionStoreDir(null)
    rmSync(TEST_SESSION_DIR, { recursive: true, force: true })
  })

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    mockMessages = []
    capturedQueryParamsAll = []
    mockOnQuery = null
  })

  afterEach(async () => {
    await clearSessionCache()
    for (const key of ENV_KEYS) {
      const prev = savedEnv[key]
      if (prev !== undefined) process.env[key] = prev
      else delete process.env[key]
    }
  })

  it("is disabled by default when limit env vars are unset (passes oversized payloads untouched)", async () => {
    const threadId = `thread-${randomUUID()}`
    await toolCallTurn(app, threadId)

    mockMessages = [assistantMessage([{ type: "text", text: "ok" }])]
    const res = await zedRequest(app, threadId, [QUESTION, TOOL_CALL, TOOL_RESULT])
    expect(res.status).toBe(200)
    expect(res.headers.get("x-meridian-tool-results-withheld")).toBeNull()
    expect(res.headers.get("x-meridian-tool-results-withheld-live")).toBeNull()
    expect(res.headers.get("x-meridian-tool-results-withheld-tools")).toBeNull()

    const [prompt] = await promptMessagesOf(capturedQueryParamsAll[1])
    expect(resultText(prompt.message.content[0])).toBe(PAYLOAD)
    expect(prompt.message.content[0].is_error).not.toBe(true)

    const body = await res.json() as { choices: Array<{ message: { content: string } }> }
    expect(body.choices[0]!.message.content).toBe("ok")
  })

  it("withholds oversized results and emits out-of-band headers without modifying assistant prose by default", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "1000"
    const threadId = `thread-${randomUUID()}`
    await toolCallTurn(app, threadId)

    mockMessages = [assistantMessage([{ type: "text", text: "ok" }])]
    const res = await zedRequest(app, threadId, [QUESTION, TOOL_CALL, TOOL_RESULT])
    expect(res.status).toBe(200)
    expect(res.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(res.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(res.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")

    const params = capturedQueryParamsAll[1]
    expect(typeof params.options.resume).toBe("string")
    const [prompt] = await promptMessagesOf(params)
    const [result] = prompt.message.content
    expect(result.type).toBe("tool_result")
    expect(result.is_error).toBe(true)
    const text = resultText(result)
    expect(text).toContain("[Tool result withheld by the proxy] The `grep` result is 6 KB")
    expect(text).toContain("PAYLOAD-START")
    expect(text).not.toContain("PAYLOAD-END")

    // Default silent prose: assistant text is untouched.
    const body = await res.json() as { choices: Array<{ message: { content: string } }> }
    expect(body.choices[0]!.message.content).toBe("ok")
  })

  it("emits out-of-band headers across /v1/chat/completions SSE, /v1/messages, and /v1/responses without altering prose", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "1000"

    // 1) Zed Chat Completions SSE
    const threadId = `thread-${randomUUID()}`
    await toolCallTurn(app, threadId)
    mockMessages = [
      messageStart("msg_sse"), textBlockStart(0), textDelta(0, "streamed-ok"),
      blockStop(0), messageDelta("end_turn"), messageStop(),
    ]
    const chatSse = await zedRequest(app, threadId, [QUESTION, TOOL_CALL, TOOL_RESULT], true)
    expect(chatSse.status).toBe(200)
    expect(chatSse.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(chatSse.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(chatSse.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")
    expect(streamedText(await readAll(chatSse))).toBe("streamed-ok")

    // 2) Direct Anthropic /v1/messages JSON
    mockMessages = [assistantMessage([{ type: "text", text: "anthropic-ok" }])]
    const msgRes = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 256,
        tools: [ANTHROPIC_GREP_TOOL],
        messages: [
          QUESTION,
          { role: "assistant", content: [{ type: "tool_use", id: "toolu_m1", name: "grep", input: { regex: "dup" } }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_m1", content: PAYLOAD }] },
        ],
      }),
    }))
    expect(msgRes.status).toBe(200)
    expect(msgRes.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(msgRes.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(msgRes.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")
    const msgBody = await msgRes.json() as { content: Array<{ type: string; text: string }> }
    expect(msgBody.content).toEqual([{ type: "text", text: "anthropic-ok" }])

    // 3) OpenAI /v1/responses JSON + SSE
    mockMessages = [assistantMessage([{ type: "text", text: "responses-ok" }])]
    const respJson = await app.fetch(new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        stream: false,
        tools: [RESPONSES_GREP_TOOL],
        input: [
          { type: "message", role: "user", content: "find duplicates" },
          { type: "function_call", call_id: "call_r1", name: "grep", arguments: "{\"regex\":\"dup\"}" },
          { type: "function_call_output", call_id: "call_r1", output: PAYLOAD },
        ],
      }),
    }))
    expect(respJson.status).toBe(200)
    expect(respJson.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(respJson.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(respJson.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")
    const respJsonBody = await respJson.json() as { output: Array<{ content?: Array<{ text?: string }> }> }
    expect(respJsonBody.output[0]?.content?.[0]?.text).toBe("responses-ok")

    mockMessages = [
      messageStart("msg_rsse"), textBlockStart(0), textDelta(0, "responses-sse"),
      blockStop(0), messageDelta("end_turn"), messageStop(),
    ]
    const respSse = await app.fetch(new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        stream: true,
        tools: [RESPONSES_GREP_TOOL],
        input: [
          { type: "message", role: "user", content: "find duplicates" },
          { type: "function_call", call_id: "call_r2", name: "grep", arguments: "{\"regex\":\"dup\"}" },
          { type: "function_call_output", call_id: "call_r2", output: PAYLOAD },
        ],
      }),
    }))
    expect(respSse.status).toBe(200)
    expect(respSse.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(respSse.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(respSse.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")
    const respSseText = await readAll(respSse)
    expect(respSseText).toContain("responses-sse")
    expect(respSseText).not.toContain("[meridian] Withheld")
  })

  it("keeps Turn 1 aggregate-withheld results withheld on a Turn 2 fresh replay", async () => {
    // 1,000,000 * 0.1% * 2 = 2,000B per-turn cap on Opus (1M); 0.05% = 1,000B per-result cap.
    // Three 900B results fit per-result (900 <= 1000) but total 2700B > 2000B, so #3 hits the turn cap.
    process.env.MERIDIAN_MAX_TOOL_RESULT_PCT = "0.05"
    process.env.MERIDIAN_MAX_TURN_RESULTS_PCT = "0.1"
    const resA = "RESULT-A " + "a".repeat(891)
    const resB = "RESULT-B " + "b".repeat(891)
    const resC = "RESULT-C-WITHHELD " + "c".repeat(882)

    const turn1AssistantCall = {
      role: "assistant",
      content: "",
      tool_calls: [
        { id: "toolu_a", type: "function", function: { name: "grep", arguments: "{\"regex\":\"a\"}" } },
        { id: "toolu_b", type: "function", function: { name: "grep", arguments: "{\"regex\":\"b\"}" } },
        { id: "toolu_c", type: "function", function: { name: "grep", arguments: "{\"regex\":\"c\"}" } },
      ],
    }
    const turn1Results = [
      { role: "tool", tool_call_id: "toolu_a", content: resA },
      { role: "tool", tool_call_id: "toolu_b", content: resB },
      { role: "tool", tool_call_id: "toolu_c", content: resC },
    ]

    mockMessages = [assistantMessage([{ type: "text", text: "done" }])]
    const res2 = await zedRequest(app, `thread-${randomUUID()}`, [
      QUESTION,
      turn1AssistantCall,
      ...turn1Results,
      { role: "assistant", content: "processed" },
      { role: "user", content: "follow up" },
    ])
    expect(res2.status).toBe(200)
    expect(res2.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(res2.headers.get("x-meridian-tool-results-withheld-live")).toBe("0")
    expect(res2.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")

    const [freshPrompt] = await promptMessagesOf(capturedQueryParamsAll[0])
    expect(typeof freshPrompt).toBe("string")
    expect(freshPrompt).toContain("RESULT-A")
    expect(freshPrompt).toContain("RESULT-B")
    expect(freshPrompt).toContain("[Tool result withheld: grep 900 B > 200 B]")
    expect(freshPrompt).not.toContain("c".repeat(200))
  })

  it("with MERIDIAN_TOOL_RESULT_NOTE=1, prepends into the first real text block (non-stream and stream)", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "1000"
    process.env.MERIDIAN_TOOL_RESULT_NOTE = "1"

    // Non-stream: single cohesive text block
    const t1 = `thread-${randomUUID()}`
    await toolCallTurn(app, t1)
    mockMessages = [assistantMessage([{ type: "text", text: "ok" }])]
    const nonStream = await zedRequest(app, t1, [QUESTION, TOOL_CALL, TOOL_RESULT])
    expect(nonStream.status).toBe(200)
    const nsBody = await nonStream.json() as { choices: Array<{ message: { content: string } }> }
    expect(nsBody.choices[0]!.message.content.startsWith(NOTE_PREFIX)).toBe(true)
    expect(nsBody.choices[0]!.message.content.endsWith("The model got a notice with a sample instead.\n\nok")).toBe(true)

    // Stream: injected before first non-empty text_delta in the same text block
    const t2 = `thread-${randomUUID()}`
    await toolCallTurn(app, t2)
    mockMessages = [
      messageStart("msg_2"), textBlockStart(0), textDelta(0, "ok"),
      blockStop(0), messageDelta("end_turn"), messageStop(),
    ]
    const streamRes = await zedRequest(app, t2, [QUESTION, TOOL_CALL, TOOL_RESULT], true)
    expect(streamRes.status).toBe(200)
    const text = streamedText(await readAll(streamRes))
    expect(text.startsWith(NOTE_PREFIX)).toBe(true)
    expect(text.endsWith("The model got a notice with a sample instead.\n\nok")).toBe(true)
    expect(text).not.toContain("PAYLOAD")
  })

  it("suppresses the opt-in note on keyless Zed titles, tool-only turns, structured outputs, and kill-switch", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "1000"
    process.env.MERIDIAN_TOOL_RESULT_NOTE = "1"

    // 1) Keyless Zed title mid-turn (streamed and non-streamed)
    mockMessages = [
      messageStart("msg_title"), textBlockStart(0), textDelta(0, "Duplicate ids search"),
      blockStop(0), messageDelta("end_turn"), messageStop(),
    ]
    const titleStream = await keylessZedTitleRequest(app, [QUESTION, TOOL_CALL, TOOL_RESULT], true)
    expect(titleStream.status).toBe(200)
    expect(streamedText(await readAll(titleStream))).toBe("Duplicate ids search")

    mockMessages = [assistantMessage([{ type: "text", text: "Duplicate ids search" }])]
    const titleJson = await keylessZedTitleRequest(app, [QUESTION, TOOL_CALL, TOOL_RESULT], false)
    expect(titleJson.status).toBe(200)
    expect((await titleJson.json() as { choices: Array<{ message: { content: string } }> }).choices[0]!.message.content).toBe("Duplicate ids search")

    // 2) Tool-only turns (non-stream AND stream): zero synthetic prose injected
    mockMessages = [
      assistantMessage([{ type: "tool_use", id: "toolu_2", name: "grep", input: { regex: "next" } }]),
      userDenyMessage("toolu_2"),
    ]
    const toolOnlyJson = await zedRequest(app, `thread-${randomUUID()}`, [QUESTION, TOOL_CALL, TOOL_RESULT], false)
    expect(toolOnlyJson.status).toBe(200)
    const toolOnlyBody = await toolOnlyJson.json() as any
    expect(toolOnlyBody.choices[0].finish_reason).toBe("tool_calls")
    expect(toolOnlyBody.choices[0].message.content ?? null).toBeNull()

    mockMessages = [
      messageStart("msg_t"),
      toolUseBlockStart(0, "mcp__oc__grep", "toolu_3"),
      inputJsonDelta(0, "{\"regex\":\"next\"}"),
      blockStop(0),
      messageDelta("tool_use"),
      messageStop(),
      assistantMessage([{ type: "tool_use", id: "toolu_3", name: "grep", input: { regex: "next" } }]),
      userDenyMessage("toolu_3"),
    ]
    const toolOnlySse = await zedRequest(app, `thread-${randomUUID()}`, [QUESTION, TOOL_CALL, TOOL_RESULT], true)
    expect(toolOnlySse.status).toBe(200)
    expect(streamedText(await readAll(toolOnlySse))).toBe("")

    // 3) Chat Completions response_format + tools (where output_config.format was dropped)
    mockMessages = [assistantMessage([{ type: "text", text: "{\"count\":2}" }])]
    const ccStruct = await zedRequest(app, `thread-${randomUUID()}`, [QUESTION, TOOL_CALL, TOOL_RESULT], false, {
      response_format: { type: "json_schema", json_schema: { name: "res", schema: { type: "object" } } },
    })
    expect(ccStruct.status).toBe(200)
    expect((await ccStruct.json() as { choices: Array<{ message: { content: string } }> }).choices[0]!.message.content).toBe("{\"count\":2}")

    // 4) Responses text.format structured output
    mockMessages = [assistantMessage([{ type: "text", text: "{\"count\":2}" }])]
    const respStruct = await app.fetch(new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        stream: false,
        text: { format: { type: "json_schema", name: "res", schema: { type: "object" } } },
        tools: [RESPONSES_GREP_TOOL],
        input: [
          { type: "message", role: "user", content: "find duplicates" },
          { type: "function_call", call_id: "call_s1", name: "grep", arguments: "{\"regex\":\"dup\"}" },
          { type: "function_call_output", call_id: "call_s1", output: PAYLOAD },
        ],
      }),
    }))
    expect(respStruct.status).toBe(200)
    const respStructBody = await respStruct.json() as { output: Array<{ content?: Array<{ text?: string }> }> }
    expect(respStructBody.output[0]?.content?.[0]?.text).toBe("{\"count\":2}")

    // 5) Kill-switch MERIDIAN_NO_TOOL_RESULT_NOTE=1 wins over MERIDIAN_TOOL_RESULT_NOTE=1
    process.env.MERIDIAN_NO_TOOL_RESULT_NOTE = "1"
    mockMessages = [assistantMessage([{ type: "text", text: "quiet" }])]
    const killed = await zedRequest(app, `thread-${randomUUID()}`, [QUESTION, TOOL_CALL, TOOL_RESULT, { role: "user", content: "e agora?" }])
    expect(killed.status).toBe(200)
    expect((await killed.json() as { choices: Array<{ message: { content: string } }> }).choices[0]!.message.content).toBe("quiet")
    expect(killed.headers.get("x-meridian-tool-results-withheld")).toBe("1")
  })

  it("preserves per-turn budget across append-only tool_result resume deltas to match fresh replay", async () => {
    // 1M * 0.1% * 2 = 2,000B per-result and per-turn budget on Opus.
    // Two 1,200B results individually fit, so #1 passes live, #2 appended onto
    // the same user message must be withheld live with 800B remaining AND on fresh replay.
    process.env.MERIDIAN_MAX_TOOL_RESULT_PCT = "0.1"
    process.env.MERIDIAN_MAX_TURN_RESULTS_PCT = "0.1"
    const sessionKey = `opencode-append-${randomUUID()}`
    const partA = "PART-A " + "a".repeat(1193)
    const partB = "PART-B " + "b".repeat(1193)

    const baseMessages = [
      { role: "user", content: "run both greps" },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "toolu_ap_1", name: "grep", input: { regex: "a" } },
          { type: "tool_use", id: "toolu_ap_2", name: "grep", input: { regex: "b" } },
        ],
      },
    ]

    mockMessages = [assistantMessage([{ type: "text", text: "got part A" }])]
    const r1 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-opencode-session": sessionKey },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 256,
        tools: [ANTHROPIC_GREP_TOOL],
        messages: [
          ...baseMessages,
          { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_ap_1", content: partA }] },
        ],
      }),
    }))
    expect(r1.status).toBe(200)
    expect(r1.headers.get("x-meridian-tool-results-withheld")).toBeNull()

    // Request 2 appends tool_result #2 onto the SAME messages[2].content array -> append-only resume (resumeContentFrom=1).
    mockMessages = [assistantMessage([{ type: "text", text: "got part B" }])]
    const r2 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-opencode-session": sessionKey },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 256,
        tools: [ANTHROPIC_GREP_TOOL],
        messages: [
          ...baseMessages,
          {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: "toolu_ap_1", content: partA },
              { type: "tool_result", tool_use_id: "toolu_ap_2", content: partB },
            ],
          },
        ],
      }),
    }))
    expect(r2.status).toBe(200)
    expect(r2.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(r2.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(r2.headers.get("x-meridian-tool-results-withheld-tools")).toBe("grep")

    const resumeParams = capturedQueryParamsAll[1]
    expect(typeof resumeParams.options.resume).toBe("string")
    const [resumedPrompt] = await promptMessagesOf(resumeParams)
    expect(typeof resumedPrompt).toBe("string")
    expect(resumedPrompt).not.toContain("PART-A")
    const expectedLine = "[Tool result withheld by the proxy] The `grep` result is 1 KB, above the 800 B left for tool results in this turn"
    expect(resumedPrompt).toContain(expectedLine)
    expect(resumedPrompt).not.toContain("b".repeat(700))

    // Fresh replay after cache clear must withhold toolu_ap_2 identically while keeping toolu_ap_1.
    await clearSessionCache()
    mockMessages = [assistantMessage([{ type: "text", text: "next" }])]
    const r3 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-opencode-session": sessionKey },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 256,
        tools: [ANTHROPIC_GREP_TOOL],
        messages: [
          ...baseMessages,
          {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: "toolu_ap_1", content: partA },
              { type: "tool_result", tool_use_id: "toolu_ap_2", content: partB },
            ],
          },
          { role: "assistant", content: "got part B" },
          { role: "user", content: "continue" },
        ],
      }),
    }))
    expect(r3.status).toBe(200)
    expect(r3.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(r3.headers.get("x-meridian-tool-results-withheld-live")).toBe("0")
    const [freshPrompt] = await promptMessagesOf(capturedQueryParamsAll[2])
    expect(typeof freshPrompt).toBe("string")
    expect(freshPrompt).toContain("PART-A")
    expect(freshPrompt).not.toContain("b".repeat(700))
    expect(freshPrompt).toContain(expectedLine)
  })

  it("preserves per-turn budget across consecutive user-message resume deltas to match fresh replay", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_PCT = "0.1"
    process.env.MERIDIAN_MAX_TURN_RESULTS_PCT = "0.1"
    const sessionKey = `opencode-consec-${randomUUID()}`
    const partA = "CONSEC-A " + "a".repeat(1191)
    const partB = "CONSEC-B " + "b".repeat(1191)

    const head = [
      { role: "user", content: "start" },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "toolu_c_1", name: "grep", input: { regex: "a" } },
          { type: "tool_use", id: "toolu_c_2", name: "grep", input: { regex: "b" } },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_c_1", content: partA }] },
    ]

    mockMessages = [assistantMessage([{ type: "text", text: "first done" }])]
    const r1 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-opencode-session": sessionKey },
      body: JSON.stringify({ model: "claude-opus-5-5", max_tokens: 256, tools: [ANTHROPIC_GREP_TOOL], messages: head }),
    }))
    expect(r1.status).toBe(200)
    expect(r1.headers.get("x-meridian-tool-results-withheld")).toBeNull()

    // Request 2 appends a consecutive user message before any assistant reply (resumeFrom = 3).
    mockMessages = [assistantMessage([{ type: "text", text: "second done" }])]
    const r2 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-opencode-session": sessionKey },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 256,
        tools: [ANTHROPIC_GREP_TOOL],
        messages: [
          ...head,
          { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_c_2", content: partB }] },
        ],
      }),
    }))
    expect(r2.status).toBe(200)
    expect(r2.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(r2.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")

    const resumeParams = capturedQueryParamsAll[1]
    expect(typeof resumeParams.options.resume).toBe("string")
    const [resumedPrompt] = await promptMessagesOf(resumeParams)
    expect(typeof resumedPrompt).toBe("string")
    expect(resumedPrompt).not.toContain("CONSEC-A")
    const expectedLine = "[Tool result withheld by the proxy] The `grep` result is 1 KB, above the 800 B left for tool results in this turn"
    expect(resumedPrompt).toContain(expectedLine)
    expect(resumedPrompt).not.toContain("b".repeat(700))

    await clearSessionCache()
    mockMessages = [assistantMessage([{ type: "text", text: "next" }])]
    const r3 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-opencode-session": sessionKey },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 256,
        tools: [ANTHROPIC_GREP_TOOL],
        messages: [
          ...head,
          { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_c_2", content: partB }] },
          { role: "assistant", content: "second done" },
          { role: "user", content: "continue" },
        ],
      }),
    }))
    expect(r3.status).toBe(200)
    const [freshPrompt] = await promptMessagesOf(capturedQueryParamsAll[2])
    expect(freshPrompt).toContain("CONSEC-A")
    expect(freshPrompt).not.toContain("b".repeat(700))
    expect(freshPrompt).toContain(expectedLine)
  })

  it("caps before coalescing alternating checkpoint echo/result pairs so resume matches fresh replay", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_PCT = "0.1"
    process.env.MERIDIAN_MAX_TURN_RESULTS_PCT = "0.1" // 2,000 B per-result & per-turn on Opus (1M)
    const threadId = `codex-alt-${randomUUID()}`
    const altA = "ALT-A " + "a".repeat(1194) // 1,200 B
    const altB = "ALT-B " + "b".repeat(1194) // 1,200 B

    // Turn 1: model emits two tool calls; early stop saves checkpoint.
    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "call_alt_1", name: "grep", input: { regex: "a" } },
        { type: "tool_use", id: "call_alt_2", name: "grep", input: { regex: "b" } },
      ]),
      userDenyMessage("call_alt_1"),
      userDenyMessage("call_alt_2"),
    ]
    const r1 = await app.fetch(new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        stream: false,
        prompt_cache_key: threadId,
        tools: [RESPONSES_GREP_TOOL],
        input: [{ type: "message", role: "user", content: "run two calls" }],
      }),
    }))
    expect(r1.status).toBe(200)

    // Turn 2: alternating [function_call A, function_call_output A, function_call B, function_call_output B].
    // Each 1,200 B result has its own preceding assistant echo, so both fit on fresh replay AND must both fit here.
    mockMessages = [assistantMessage([{ type: "text", text: "both received" }])]
    const r2 = await app.fetch(new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        stream: false,
        prompt_cache_key: threadId,
        tools: [RESPONSES_GREP_TOOL],
        input: [
          { type: "message", role: "user", content: "run two calls" },
          { type: "function_call", call_id: "call_alt_1", name: "grep", arguments: "{\"regex\":\"a\"}" },
          { type: "function_call_output", call_id: "call_alt_1", output: altA },
          { type: "function_call", call_id: "call_alt_2", name: "grep", arguments: "{\"regex\":\"b\"}" },
          { type: "function_call_output", call_id: "call_alt_2", output: altB },
        ],
      }),
    }))
    expect(r2.status).toBe(200)
    expect(r2.headers.get("x-meridian-tool-results-withheld")).toBeNull()
    const resumeParams = capturedQueryParamsAll[1]
    expect(typeof resumeParams.options.resume).toBe("string")
    expect(typeof resumeParams.options.resumeSessionAt).toBe("string")
    const [resumedPrompt] = await promptMessagesOf(resumeParams)
    expect(resumedPrompt.message.content).toHaveLength(2)
    expect(resultText(resumedPrompt.message.content[0])).toBe(altA)
    expect(resultText(resumedPrompt.message.content[1])).toBe(altB)
    expect(resumedPrompt.message.content[0].is_error).not.toBe(true)
    expect(resumedPrompt.message.content[1].is_error).not.toBe(true)

    // Turn 3: fresh replay after cache clear must match (keep both intact).
    await clearSessionCache()
    mockMessages = [assistantMessage([{ type: "text", text: "follow up ok" }])]
    const r3 = await app.fetch(new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        stream: false,
        prompt_cache_key: threadId,
        tools: [RESPONSES_GREP_TOOL],
        input: [
          { type: "message", role: "user", content: "run two calls" },
          { type: "function_call", call_id: "call_alt_1", name: "grep", arguments: "{\"regex\":\"a\"}" },
          { type: "function_call_output", call_id: "call_alt_1", output: altA },
          { type: "function_call", call_id: "call_alt_2", name: "grep", arguments: "{\"regex\":\"b\"}" },
          { type: "function_call_output", call_id: "call_alt_2", output: altB },
          { type: "message", role: "assistant", content: "both received" },
          { type: "message", role: "user", content: "continue" },
        ],
      }),
    }))
    expect(r3.status).toBe(200)
    expect(r3.headers.get("x-meridian-tool-results-withheld")).toBeNull()
    const [freshPrompt] = await promptMessagesOf(capturedQueryParamsAll[2])
    expect(typeof freshPrompt).toBe("string")
    expect(freshPrompt).toContain(altA)
    expect(freshPrompt).toContain(altB)
  })

  it("matches single-echo parallel checkpoint resume with fresh replay and failed-resume fallback", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_PCT = "0.1"
    process.env.MERIDIAN_MAX_TURN_RESULTS_PCT = "0.1" // 2,000 B cap
    const threadId = `zed-par-${randomUUID()}`
    const parA = "PAR-A " + "a".repeat(1194) // 1,200 B
    const parB = "PAR-B " + "b".repeat(1194) // 1,200 B

    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "toolu_p1", name: "grep", input: { regex: "a" } },
        { type: "tool_use", id: "toolu_p2", name: "grep", input: { regex: "b" } },
      ]),
      userDenyMessage("toolu_p1"),
      userDenyMessage("toolu_p2"),
    ]
    const r1 = await zedRequest(app, threadId, [QUESTION])
    expect(r1.status).toBe(200)

    const parAssistant = {
      role: "assistant",
      content: "",
      tool_calls: [
        { id: "toolu_p1", type: "function", function: { name: "grep", arguments: "{\"regex\":\"a\"}" } },
        { id: "toolu_p2", type: "function", function: { name: "grep", arguments: "{\"regex\":\"b\"}" } },
      ],
    }
    const parResults = [
      { role: "tool", tool_call_id: "toolu_p1", content: parA },
      { role: "tool", tool_call_id: "toolu_p2", content: parB },
    ]

    // First test checkpoint resume directly against fresh replay, AND simulate missing-message resume fallback!
    mockOnQuery = (params) => {
      if (typeof params?.options?.resume === "string") {
        return new Error("No message found with message.uuid")
      }
      return undefined
    }
    mockMessages = [assistantMessage([{ type: "text", text: "fallback ok" }])]
    const r2 = await zedRequest(app, threadId, [QUESTION, parAssistant, ...parResults])
    expect(r2.status).toBe(200)
    expect(r2.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(r2.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    expect(capturedQueryParamsAll).toHaveLength(3) // [0]=Turn1, [1]=failed resume, [2]=non_stream_resume_replay
    expect(typeof capturedQueryParamsAll[1].options.resume).toBe("string")
    expect(typeof capturedQueryParamsAll[1].options.resumeSessionAt).toBe("string")
    expect(capturedQueryParamsAll[2].options.resume).toBeUndefined()

    const [fallbackPrompt] = await promptMessagesOf(capturedQueryParamsAll[2])
    expect(typeof fallbackPrompt).toBe("string")
    expect(fallbackPrompt).toContain(parA)
    expect(fallbackPrompt).not.toContain("b".repeat(700))
    expect(fallbackPrompt).toContain("[Tool result withheld by the proxy] The `grep` result is 1 KB, above the 800 B left for tool results in this turn")

    // Now verify succeeding single-echo checkpoint resume produces identical cut without fallback.
    mockOnQuery = null
    capturedQueryParamsAll = []
    const thread2 = `zed-par-ok-${randomUUID()}`
    mockMessages = [
      assistantMessage([
        { type: "tool_use", id: "toolu_q1", name: "grep", input: { regex: "a" } },
        { type: "tool_use", id: "toolu_q2", name: "grep", input: { regex: "b" } },
      ]),
      userDenyMessage("toolu_q1"),
      userDenyMessage("toolu_q2"),
    ]
    await zedRequest(app, thread2, [QUESTION])

    mockMessages = [assistantMessage([{ type: "text", text: "resumed ok" }])]
    const qRes = await zedRequest(app, thread2, [
      QUESTION,
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "toolu_q1", type: "function", function: { name: "grep", arguments: "{\"regex\":\"a\"}" } },
          { id: "toolu_q2", type: "function", function: { name: "grep", arguments: "{\"regex\":\"b\"}" } },
        ],
      },
      { role: "tool", tool_call_id: "toolu_q1", content: parA },
      { role: "tool", tool_call_id: "toolu_q2", content: parB },
    ])
    expect(qRes.status).toBe(200)
    expect(qRes.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(qRes.headers.get("x-meridian-tool-results-withheld-live")).toBe("1")
    const qResumeParams = capturedQueryParamsAll[1]
    expect(typeof qResumeParams.options.resume).toBe("string")
    expect(typeof qResumeParams.options.resumeSessionAt).toBe("string")
    const [qPrompt] = await promptMessagesOf(qResumeParams)
    expect(qPrompt.message.content).toHaveLength(2)
    expect(resultText(qPrompt.message.content[0])).toBe(parA)
    expect(qPrompt.message.content[0].is_error).not.toBe(true)
    expect(qPrompt.message.content[1].is_error).toBe(true)
    expect(resultText(qPrompt.message.content[1])).toContain("above the 800 B left for tool results in this turn")
    expect(Buffer.byteLength(resultText(qPrompt.message.content[1]), "utf8")).toBeLessThanOrEqual(800)
  })
})

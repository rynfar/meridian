/**
 * /v1/responses endpoint integration — #475.
 *
 * Through the HTTP layer with a mocked SDK: asserts the route forwards to
 * /v1/messages, forces passthrough (codex adapter), and returns Responses
 * shapes for both non-stream and stream.
 */

import { describe, it, expect, mock, beforeEach, spyOn } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import {
  messageStart,
  textBlockStart,
  textDelta,
  blockStop,
  messageDelta,
  messageStop,
  resolveMockSdkSessionId,
} from "./helpers"

let capturedOptions: any[] = []

installSdkMock(() => ({
  query: (opts: any) => {
    capturedOptions.push(opts.options || {})
    const isStreaming = opts.options?.includePartialMessages === true
    const sessionId = resolveMockSdkSessionId(opts.options)
    const withReturnedSessionId = (message: any) => sessionId
      ? { ...message, session_id: sessionId }
      : message
    return (async function* () {
      // Fire the PreToolUse deny hook if present (passthrough capture path)
      const preHook = opts?.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
      if (isStreaming) {
        yield withReturnedSessionId(messageStart("msg-1"))
        yield withReturnedSessionId(textBlockStart(0))
        yield withReturnedSessionId(textDelta(0, "Hello from Codex"))
        yield withReturnedSessionId(blockStop(0))
        yield withReturnedSessionId(messageDelta("end_turn"))
        yield withReturnedSessionId(messageStop())
      }
      void preHook
      yield {
        type: "assistant",
        uuid: "uuid-1",
        message: {
          id: "msg-1",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: "Hello from Codex" }],
          model: "claude-sonnet-5",
          stop_reason: "end_turn",
          usage: { input_tokens: 11, output_tokens: 4 },
        },
        session_id: sessionId,
      }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: { tool: () => {}, registerTool: () => ({}) } }),
  tool: () => ({}),
}), "proxy-responses-endpoint.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: any, fn: any) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const { telemetryStore } = await import("../telemetry")
const { computeCostEstimate } = await import("../telemetry/pricing")

function createTestApp() {
  // Force internal mode globally — the codex adapter must override it to
  // passthrough regardless.
  const prev = process.env.MERIDIAN_PASSTHROUGH
  process.env.MERIDIAN_PASSTHROUGH = "0"
  const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
  process.env.MERIDIAN_PASSTHROUGH = prev
  return app
}

function postResponses(app: any, body: any, headers: Record<string, string> = {}) {
  return app.fetch(
    new Request("http://localhost/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  )
}

describe("/v1/responses (#475)", () => {
  beforeEach(async () => {
    await clearSessionCache()
    capturedOptions = []
  })

  it.each(["off", "follow-external"])(
    "returns an OpenAI-shaped 400 for malformed JSON with ChatGPT mode %s",
    async (mode) => {
      const previousMode = process.env.MERIDIAN_CHATGPT_CREDENTIALS
      const previousPool = process.env.MERIDIAN_CODEX_POOL_PATH
      const httpFetch = fetch
      const upstreamFetch = spyOn(globalThis, "fetch").mockImplementation(Object.assign(
        async () => new Response(null, { status: 503 }), { preconnect: httpFetch.preconnect },
      ))
      process.env.MERIDIAN_CHATGPT_CREDENTIALS = mode
      process.env.MERIDIAN_CODEX_POOL_PATH = join(tmpdir(), "absent-responses-test-pool.json")
      try {
        const proxy = createProxyServer({ port: 0, host: "127.0.0.1" })
        const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => proxy.app.fetch(request) })
        try {
          const res = await httpFetch(new URL("/v1/responses", listener.url), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: '{"model":"gpt-5.5","input":',
          })

          expect(res.status).toBe(400)
          expect(res.headers.get("content-type")).toContain("application/json")
          expect(await res.json()).toEqual({
            error: { type: "invalid_request_error", message: "Request body must be valid JSON", code: null },
          })
        } finally {
          await listener.stop(true)
          await proxy.closeBackend?.()
        }
      } finally {
        upstreamFetch.mockRestore()
        if (previousMode === undefined) delete process.env.MERIDIAN_CHATGPT_CREDENTIALS
        else process.env.MERIDIAN_CHATGPT_CREDENTIALS = previousMode
        if (previousPool === undefined) delete process.env.MERIDIAN_CODEX_POOL_PATH
        else process.env.MERIDIAN_CODEX_POOL_PATH = previousPool
      }
    },
  )

  it.each([
    { label: "null body", body: null, message: "Request body must be a JSON object" },
    { label: "array body", body: [], message: "Request body must be a JSON object" },
    { label: "object input", body: { model: "claude-sonnet-5", input: {} }, message: "input: Expected a string or an array" },
    { label: "object tools", body: { model: "claude-sonnet-5", input: "Hello", tools: {} }, message: "tools: Expected an array" },
  ])("rejects $label before calling the SDK", async ({ body, message }) => {
    const res = await postResponses(createTestApp(), body)
    expect(capturedOptions).toHaveLength(0)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: { type: "invalid_request_error", message, code: null } })
  })

  it("400s when input is missing", async () => {
    const app = createTestApp()
    const res = await postResponses(app, { model: "claude-sonnet-5" })
    expect(res.status).toBe(400)
    const body = await res.json() as any
    expect(body.error.type).toBe("invalid_request_error")
  })

  it("non-stream: returns a completed response object", async () => {
    const app = createTestApp()
    const res = await postResponses(app, { model: "claude-sonnet-5", input: "hi", stream: false })
    expect(res.status).toBe(200)
    const body = await res.json() as any
    expect(body.object).toBe("response")
    expect(body.status).toBe("completed")
    expect(body.id).toStartWith("resp_")
    const msg = body.output.find((o: any) => o.type === "message")
    expect(msg.content[0].text).toBe("Hello from Codex")
    expect(body.usage.total_tokens).toBe(15)
  })

  it("forces passthrough even when the global default is internal", async () => {
    const app = createTestApp()
    await postResponses(app, {
      model: "claude-sonnet-5",
      input: "list files",
      tools: [{ type: "function", name: "shell", description: "run", parameters: { type: "object", properties: {} } }],
      stream: false,
    })
    // Passthrough forwards tools as MCP + registers the deny hook — the SDK
    // options reflect passthrough mode (disallowedTools present, mcpServers set).
    expect(capturedOptions.length).toBeGreaterThan(0)
    const opts = capturedOptions[0]!
    expect(opts.mcpServers).toBeDefined()
    // codeSystemPrompt OFF: no claude_code preset appended to the system prompt
    const sp = opts.systemPrompt
    const spStr = typeof sp === "string" ? sp : JSON.stringify(sp ?? "")
    expect(spStr).not.toContain("claude_code")
  })

  it("stream: emits the Responses SSE sequence terminating in response.completed", async () => {
    const app = createTestApp()
    const res = await postResponses(app, { model: "claude-sonnet-5", input: "hi", stream: true })
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toContain("text/event-stream")
    const text = await res.text()
    expect(text).toContain("event: response.created")
    expect(text).toContain("event: response.output_text.delta")
    expect(text).toContain("event: response.completed")
    expect(text).not.toContain("Human:")
    // Accumulated text present in the terminal event
    const lastCompleted = text.split("event: response.completed")[1] || ""
    expect(lastCompleted).toContain("Hello from Codex")
  })

  it("stream: forwards internal SSE keepalive comments to the client", async () => {
    const app = createTestApp()
    const originalFetch = app.fetch.bind(app)
    const internalFrames = [
      `data: ${JSON.stringify({ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "claude-sonnet-5", stop_reason: null, usage: { input_tokens: 11, output_tokens: 0 } } })}`,
      ": ping",
      `data: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })}`,
      `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello from Codex" } })}`,
      ": ping",
      `data: ${JSON.stringify({ type: "content_block_stop", index: 0 })}`,
      `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } })}`,
      `data: ${JSON.stringify({ type: "message_stop" })}`,
    ]
    app.fetch = (req, env, executionCtx) => {
      if (req.url === "http://internal/v1/messages") {
        return Promise.resolve(new Response(`${internalFrames.join("\n\n")}\n\n`, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }))
      }
      return originalFetch(req, env, executionCtx)
    }

    const res = await postResponses(app, { model: "claude-sonnet-5", input: "hi", stream: true })
    expect(res.status).toBe(200)
    const text = await res.text()
    const pingLines = text.split("\n").filter((l: string) => l === ": ping")
    expect(pingLines).toHaveLength(2)
    expect(text).toContain("event: response.output_text.delta")
    expect(text).toContain("event: response.completed")
    const lastCompleted = text.split("event: response.completed")[1] || ""
    expect(lastCompleted).toContain("Hello from Codex")
  })

  it("is advertised in the root endpoint list", async () => {
    const app = createTestApp()
    const res = await app.fetch(new Request("http://localhost/", { headers: { accept: "application/json" } }))
    const body = await res.json() as any
    expect(body.endpoints).toContain("/v1/responses")
  })
})

describe("/v1/responses session continuity via prompt_cache_key (#655)", () => {
  beforeEach(async () => {
    await clearSessionCache()
    capturedOptions = []
  })

  const userItem = {
    type: "message",
    role: "user",
    content: [{ type: "input_text", text: "Read data.txt and count the lines." }],
  }
  // A mid-loop turn: same user item plus the echoed tool call and its output.
  // The last translated message is a tool_result — exactly the shape the
  // headerless client-driven-loop guard excludes from fingerprint resume.
  const loopTurnInput = [
    userItem,
    { type: "function_call", name: "exec_command", arguments: '{"cmd":"wc -l data.txt"}', call_id: "toolu_test_1" },
    { type: "function_call_output", call_id: "toolu_test_1", output: "3 data.txt" },
  ]

  it("resumes the prior SDK session when prompt_cache_key is stable", async () => {
    const app = createTestApp()
    const key = "019f7945-b6ff-77a2-85a7-8875ef953a68"
    const r1 = await postResponses(app, { model: "claude-sonnet-5", input: [userItem], stream: false, prompt_cache_key: key })
    expect(r1.status).toBe(200)
    const r2 = await postResponses(app, { model: "claude-sonnet-5", input: loopTurnInput, stream: false, prompt_cache_key: key })
    expect(r2.status).toBe(200)
    expect(capturedOptions).toHaveLength(2)
    expect(capturedOptions[0].resume).toBeUndefined()
    expect(capturedOptions[0].sessionId).toMatch(/^[0-9a-f-]{36}$/)
    expect(capturedOptions[1].resume).toBe(capturedOptions[0].sessionId)
  })

  it("does not resume across different prompt_cache_keys", async () => {
    const app = createTestApp()
    await postResponses(app, { model: "claude-sonnet-5", input: [userItem], stream: false, prompt_cache_key: "conv-a" })
    await postResponses(app, { model: "claude-sonnet-5", input: loopTurnInput, stream: false, prompt_cache_key: "conv-b" })
    expect(capturedOptions[1].resume).toBeUndefined()
  })

  it("without prompt_cache_key, tool-loop turns stay independent (pre-#655 behavior)", async () => {
    const app = createTestApp()
    await postResponses(app, { model: "claude-sonnet-5", input: [userItem], stream: false })
    await postResponses(app, { model: "claude-sonnet-5", input: loopTurnInput, stream: false })
    expect(capturedOptions[1].resume).toBeUndefined()
  })
})

describe("/v1/responses keeps a spawned Codex thread out of its parent's session", () => {
  beforeEach(async () => {
    await clearSessionCache()
    capturedOptions = []
  })

  const parentKey = "01a077c4-9c1c-73d1-bddb-7887bef18554"
  const childThread = "01a07806-a29d-79b3-af96-876d8fa1be83"

  const userItem = {
    type: "message",
    role: "user",
    content: [{ type: "input_text", text: "Read data.txt and count the lines." }],
  }
  const loopTurnInput = [
    userItem,
    { type: "function_call", name: "exec_command", arguments: '{"cmd":"wc -l data.txt"}', call_id: "toolu_test_1" },
    { type: "function_call_output", call_id: "toolu_test_1", output: "3 data.txt" },
  ]

  // Codex Desktop hands a spawned subagent the parent's prompt_cache_key, so
  // the key alone cannot tell two live conversations apart. Its turn metadata
  // can: the thread id is the subagent's own.
  const clientMetadata = (thread: string, source: string) => ({
    "x-codex-turn-metadata": JSON.stringify({
      session_id: parentKey,
      thread_id: thread,
      turn_id: "01a07829-00f7-7a71-82d6-6b3a2626ebc8",
      request_kind: "turn",
      thread_source: source,
    }),
  })

  it("gives the subagent its own SDK session and leaves the parent's resumable", async () => {
    const app = createTestApp()
    const parentTurn = (input: unknown) => postResponses(app, {
      model: "claude-sonnet-5",
      input,
      stream: false,
      prompt_cache_key: parentKey,
      client_metadata: clientMetadata(parentKey, "user"),
    })

    expect((await parentTurn([userItem])).status).toBe(200)
    const subagent = await postResponses(app, {
      model: "claude-sonnet-5",
      input: [userItem],
      stream: false,
      prompt_cache_key: parentKey,
      client_metadata: clientMetadata(childThread, "subagent"),
    })
    expect(subagent.status).toBe(200)
    expect((await parentTurn(loopTurnInput)).status).toBe(200)

    expect(capturedOptions).toHaveLength(3)
    // The subagent starts its own conversation rather than rebinding the key…
    expect(capturedOptions[1].resume).toBeUndefined()
    expect(capturedOptions[1].sessionId).not.toBe(capturedOptions[0].sessionId)
    // …so the parent's next turn still resumes the session it left.
    expect(capturedOptions[2].resume).toBe(capturedOptions[0].sessionId)
  })

  it("keeps resuming a user thread that sends turn metadata", async () => {
    const app = createTestApp()
    const body = (input: unknown) => ({
      model: "claude-sonnet-5",
      input,
      stream: false,
      prompt_cache_key: parentKey,
      client_metadata: clientMetadata(parentKey, "user"),
    })
    await postResponses(app, body([userItem]))
    await postResponses(app, body(loopTurnInput))
    expect(capturedOptions[1].resume).toBe(capturedOptions[0].sessionId)
  })
})

describe("/v1/responses cost estimate for GPT model ids", () => {
  beforeEach(async () => {
    await clearSessionCache()
    telemetryStore.clear()
  })

  it("leaves a GPT id that Claude answered unpriced", async () => {
    const app = createTestApp()
    const res = await postResponses(app, { model: "gpt-5.5", input: "hi", stream: false })
    expect(res.status).toBe(200)
    const metric = telemetryStore.getRecent({ limit: 10 }).find(m => m.requestModel === "gpt-5.5")
    expect(metric).toBeDefined()
    expect(metric!.model.startsWith("gpt-")).toBe(false)
    const estimate = computeCostEstimate([metric!])
    expect(estimate.byModel["gpt-5.5"]!.estimatedUsd).toBeNull()
    expect(estimate.unpricedRequestCount).toBe(1)
  })
})

describe("Claude Responses telemetry attribution", () => {
  it.each([
    { label: "prefers the original OpenCode conversation", openCodeId: "oc-on-responses", threadId: "other-thread", expected: "oc-on-responses" },
    { label: "uses the Codex thread without the side-call scope", openCodeId: undefined, threadId: "actual-thread", expected: "actual-thread" },
    { label: "omits the ID for a prompt cache key alone", openCodeId: undefined, threadId: undefined, expected: undefined },
  ])("$label", async ({ openCodeId, threadId, expected }) => {
    const app = createTestApp()
    const requestId = crypto.randomUUID()
    const response = await postResponses(app, {
      model: "claude-sonnet-5", input: "Continue", stream: false, prompt_cache_key: "different-routing-key",
    }, {
      "x-request-id": requestId,
      ...(openCodeId ? { "x-opencode-session": openCodeId } : {}),
      ...(threadId ? { "x-codex-turn-metadata": JSON.stringify({ thread_id: threadId, request_kind: "compact" }) } : {}),
    })
    expect(response.status).toBe(200)

    const history = await app.fetch(new Request("http://localhost/telemetry/requests?limit=20"))
    const rows: unknown = await history.json()
    if (!Array.isArray(rows)) throw new TypeError("Expected telemetry request rows")
    const row = rows.find(metric => metric?.requestId === requestId)
    expect(row).toMatchObject({ adapter: "codex" })
    if (expected === undefined) expect(row).not.toHaveProperty("clientSessionId")
    else expect(row).toMatchObject({ clientSessionId: expected })
  })
})

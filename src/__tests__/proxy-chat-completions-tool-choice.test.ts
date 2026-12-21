/**
 * Integration tests for /v1/chat/completions `tool_choice` forwarding (#1666).
 *
 * Drives a hook-aware mocked SDK that fires PreToolUse between tool calls so
 * forced-single-tool handling (`forceSingleToolUse` in server.ts) is exercised
 * end-to-end through the HTTP layer.
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { withMockSdkSessionId } from "./helpers"

const PASSTHROUGH_PREFIX = "mcp__oc__"

type MockAssistantBlock = {
  type: "tool_use"
  id: string
  name: string
  input: Record<string, unknown>
}

interface MockTurn {
  type: "assistant"
  message: {
    id: string
    type: "message"
    role: "assistant"
    content: MockAssistantBlock[]
    model: string
    stop_reason: "tool_use"
    usage: { input_tokens: number; output_tokens: number }
  }
  parent_tool_use_id: null
  uuid: string
  session_id: string
}

let mockTurns: MockTurn[] = []
let loggedEvents: Array<{ event: string; fields?: Record<string, unknown> }> = []

function toolTurn(blocks: Array<{ id: string; name: string; input: Record<string, unknown> }>): MockTurn {
  return {
    type: "assistant",
    message: {
      id: `msg_${blocks[0]?.id ?? "turn"}`,
      type: "message",
      role: "assistant",
      content: blocks.map((b) => ({
        type: "tool_use",
        id: b.id,
        name: `${PASSTHROUGH_PREFIX}${b.name}`,
        input: b.input,
      })),
      model: "claude-sonnet-4-5-20250929",
      stop_reason: "tool_use",
      usage: { input_tokens: 10, output_tokens: 20 },
    },
    parent_tool_use_id: null,
    uuid: crypto.randomUUID(),
    session_id: "test-session",
  }
}

interface MockPreToolUseHook {
  (input: { tool_name: string; tool_use_id: string; tool_input: Record<string, unknown> }): Promise<unknown>
}

interface MockQueryParams {
  options?: {
    hooks?: {
      PreToolUse?: Array<{ hooks?: MockPreToolUseHook[] }>
    }
    [key: string]: unknown
  }
}

installSdkMock(() => ({
  query: (opts: MockQueryParams) =>
    (async function* () {
      const preHook = opts.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
      for (const turn of mockTurns) {
        yield withMockSdkSessionId(turn, opts.options)
        if (preHook) {
          for (const block of turn.message.content) {
            await preHook({
              tool_name: block.name,
              tool_use_id: block.id,
              tool_input: block.input,
            })
          }
        }
      }
    })(),
  createSdkMcpServer: () => ({
    type: "sdk",
    name: "test",
    instance: { tool: () => {}, registerTool: () => ({}) },
  }),
}), "proxy-chat-completions-tool-choice.test.ts")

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

const testProxies: ReturnType<typeof createProxyServer>[] = []

function createTestApp() {
  const proxy = createProxyServer({ port: 0, host: "127.0.0.1" })
  testProxies.push(proxy)
  return proxy.app
}

const sampleTools = [
  {
    type: "function",
    function: {
      name: "json",
      description: "Emit structured output",
      parameters: {
        type: "object",
        properties: { answer: { type: "string" } },
        required: ["answer"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "lookup",
      description: "Lookup helper",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
      },
    },
  },
]

interface ChatCompletionResponseBody {
  choices: Array<{
    finish_reason: string
    message: {
      role: string
      content: string | null
      tool_calls?: Array<{
        id: string
        type: string
        function: { name: string; arguments: string }
      }>
    }
  }>
}

async function postChat(app: ReturnType<typeof createTestApp>, overrides: Record<string, unknown>) {
  return app.fetch(new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-5-20250929",
      stream: false,
      messages: [{ role: "user", content: "Produce the structured output." }],
      tools: sampleTools,
      ...overrides,
    }),
  }))
}

describe("POST /v1/chat/completions — tool_choice forced single tool (#1666)", () => {
  beforeEach(async () => {
    mockTurns = []
    loggedEvents = []
    await clearSessionCache()
  })

  afterEach(async () => {
    for (const proxy of testProxies.splice(0)) {
      if (!proxy.closeBackend) throw new Error("HTTP fixture must expose joined backend cleanup")
      await proxy.closeBackend()
    }
  })

  it("keeps only the first tool call when tool_choice forces a function", async () => {
    // Two DISTINCT tool names in a single assistant turn: without
    // forceSingleToolUse both calls are kept as genuine parallelism.
    mockTurns = [
      toolTurn([
        { id: "toolu_a", name: "json", input: { answer: "first" } },
        { id: "toolu_b", name: "lookup", input: { query: "extra" } },
      ]),
    ]
    const app = createTestApp()

    const res = await postChat(app, {
      tool_choice: { type: "function", function: { name: "json" } },
    })

    expect(res.status).toBe(200)
    const body = await res.json() as ChatCompletionResponseBody
    expect(body.choices[0]!.finish_reason).toBe("tool_calls")
    const toolCalls = body.choices[0]!.message.tool_calls
    expect(toolCalls).toHaveLength(1)
    expect(toolCalls![0]).toEqual({
      type: "function",
      id: "toolu_a",
      function: { name: "json", arguments: JSON.stringify({ answer: "first" }) },
    })
    expect(loggedEvents).toContainEqual({
      event: "passthrough.extra_tool_use_dropped",
      fields: { name: "lookup", reason: "forced_single" },
    })
  })

  it("keeps both distinct tool calls when tool_choice is auto", async () => {
    mockTurns = [
      toolTurn([
        { id: "toolu_a", name: "json", input: { answer: "first" } },
        { id: "toolu_b", name: "lookup", input: { query: "extra" } },
      ]),
    ]
    const app = createTestApp()

    const res = await postChat(app, { tool_choice: "auto" })

    expect(res.status).toBe(200)
    const body = await res.json() as ChatCompletionResponseBody
    expect(body.choices[0]!.finish_reason).toBe("tool_calls")
    const toolCalls = body.choices[0]!.message.tool_calls
    expect(toolCalls).toHaveLength(2)
    expect(toolCalls!.map((tc) => tc.id)).toEqual(["toolu_a", "toolu_b"])
    expect(
      loggedEvents.some(
        (e) => e.event === "passthrough.extra_tool_use_dropped" && e.fields?.reason === "forced_single",
      ),
    ).toBe(false)
  })
})

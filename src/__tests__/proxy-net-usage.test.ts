/**
 * MERIDIAN_NET_USAGE: the usage a client is told leaves out the prompt that
 * Meridian and the Agent SDK add, on every response shape, while the default
 * stays byte-for-byte what upstream reported.
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import {
  assistantMessage, blockStop, messageStop, parseSSE, streamEvent, textBlockStart, textDelta, withMockSdkSessionId,
} from "./helpers"
import { NET_USAGE_CALIBRATION_SOURCE, NET_USAGE_PROBE_ALLOWANCE, NET_USAGE_PROBE_PROMPT } from "../proxy/netUsage"

/** What upstream counted for an ordinary turn: 883 of it is a cached prefix. */
const RAW = {
  input_tokens: 2,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 883,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 },
  output_tokens: 4,
}
/** What upstream counted for a calibration request. */
const PROBE_RAW = { input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 880, output_tokens: 1 }

let sdkPrompts: string[] = []

function promptText(prompt: unknown): string {
  return typeof prompt === "string" ? prompt : JSON.stringify(prompt) ?? ""
}

function turn(usage: Record<string, unknown>, stream: boolean): unknown[] {
  const result = { type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "test-session", usage }
  if (!stream) return [assistantMessage([{ type: "text", text: "ok" }]), result]
  return [
    streamEvent({
      type: "message_start",
      message: { id: "msg_test", type: "message", role: "assistant", content: [], model: "claude-sonnet-4-5", stop_reason: null, usage },
    }),
    textBlockStart(0),
    textDelta(0, "ok"),
    blockStop(0),
    streamEvent({
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: {
        input_tokens: usage.input_tokens,
        cache_creation_input_tokens: usage.cache_creation_input_tokens,
        cache_read_input_tokens: usage.cache_read_input_tokens,
        output_tokens: usage.output_tokens,
      },
    }),
    messageStop(),
    result,
  ]
}

installSdkMock(() => ({
  query: (params: any) => (async function* () {
    const text = promptText(params.prompt)
    sdkPrompts.push(text)
    const isProbe = text === NET_USAGE_PROBE_PROMPT
    for (const m of turn(isProbe ? PROBE_RAW : RAW, params.options?.includePartialMessages === true)) {
      yield withMockSdkSessionId(m, params.options)
    }
  })(),
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: { tool: () => {}, registerTool: () => ({}) } }),
  tool: () => ({}),
}), "proxy-net-usage.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")

type App = ReturnType<typeof createProxyServer>["app"]

function createTestApp(): App {
  return createProxyServer({ port: 0, host: "127.0.0.1" }).app
}

function post(app: App, path: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return app.fetch(new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  }))
}

const anthropicBody = (stream: boolean, text = "Write one word.") => ({
  model: "claude-sonnet-4-5", max_tokens: 16, stream, messages: [{ role: "user", content: text }],
})

async function messagesUsage(app: App, text?: string): Promise<Record<string, unknown>> {
  const res = await post(app, "/v1/messages", anthropicBody(false, text))
  expect(res.status).toBe(200)
  return (await res.json() as { usage: Record<string, unknown> }).usage
}

/** Wait until the background calibration request has been answered. */
async function calibrated(app: App): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if ((await messagesUsage(app, `after calibration ${attempt}`)).cache_read_input_tokens !== RAW.cache_read_input_tokens) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error("calibration never landed")
}

describe("MERIDIAN_NET_USAGE", () => {
  let saved: string | undefined

  beforeEach(async () => {
    saved = process.env.MERIDIAN_NET_USAGE
    delete process.env.MERIDIAN_NET_USAGE
    sdkPrompts = []
    await clearSessionCache()
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.MERIDIAN_NET_USAGE
    else process.env.MERIDIAN_NET_USAGE = saved
  })

  describe("unset", () => {
    it("reports upstream usage unchanged, non-stream and stream", async () => {
      const app = createTestApp()
      expect(await messagesUsage(app)).toEqual({
        input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 883, cache_creation_input_tokens: 0,
      })

      const events = parseSSE(await (await post(app, "/v1/messages", anthropicBody(true))).text())
      const start = events.find(e => e.event === "message_start")!.data as { message: { usage: unknown } }
      const delta = events.find(e => e.event === "message_delta")!.data as { usage: Record<string, unknown> }
      expect(start.message.usage).toEqual(RAW)
      expect(delta.usage.cache_read_input_tokens).toBe(883)
      expect(sdkPrompts).toHaveLength(2)
    })
  })

  describe("per-model list", () => {
    it("subtracts the figure of the requested model", async () => {
      process.env.MERIDIAN_NET_USAGE = "claude-sonnet-4-5=877,claude-haiku-4-5=1"
      expect(await messagesUsage(createTestApp())).toEqual({
        input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 6, cache_creation_input_tokens: 0,
      })
    })

    it("uses * for an unlisted model and reports raw usage without it", async () => {
      process.env.MERIDIAN_NET_USAGE = "claude-haiku-4-5=1,*=880"
      expect((await messagesUsage(createTestApp())).cache_read_input_tokens).toBe(3)
      process.env.MERIDIAN_NET_USAGE = "claude-haiku-4-5=1"
      expect((await messagesUsage(createTestApp())).cache_read_input_tokens).toBe(883)
    })
  })

  describe("fixed", () => {
    beforeEach(() => { process.env.MERIDIAN_NET_USAGE = "877" })

    it("subtracts the overhead from a non-stream /v1/messages response", async () => {
      expect(await messagesUsage(createTestApp())).toEqual({
        input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 6, cache_creation_input_tokens: 0,
      })
    })

    it("subtracts it once from message_start and once from message_delta", async () => {
      const res = await post(createTestApp(), "/v1/messages", anthropicBody(true))
      expect(res.headers.get("content-type")).toContain("text/event-stream")
      const events = parseSSE(await res.text())
      expect(events.map(e => e.event)).toEqual([
        "message_start", "content_block_start", "content_block_delta", "content_block_stop", "message_delta", "message_stop",
      ])
      const start = events[0]!.data as { message: { usage: unknown } }
      const delta = events[4]!.data as { usage: Record<string, unknown> }
      expect(start.message.usage).toEqual({ ...RAW, cache_read_input_tokens: 6 })
      expect(delta.usage.input_tokens).toBe(2)
      expect(delta.usage.cache_read_input_tokens).toBe(6)
      expect(delta.usage.cache_creation_input_tokens).toBe(0)
      expect(delta.usage.output_tokens).toBe(4)
    })

    it("carries through to a non-stream /v1/chat/completions response", async () => {
      const res = await post(createTestApp(), "/v1/chat/completions", {
        model: "claude-sonnet-4-5", max_tokens: 16, messages: [{ role: "user", content: "Write one word." }],
      })
      expect(res.status).toBe(200)
      const body = await res.json() as { usage: Record<string, unknown> }
      expect(body.usage).toEqual({
        prompt_tokens: 8,
        completion_tokens: 4,
        total_tokens: 12,
        prompt_tokens_details: { cached_tokens: 6, cache_write_tokens: 0 },
      })
    })

    it("carries through to the usage chunk of a /v1/chat/completions stream", async () => {
      const res = await post(createTestApp(), "/v1/chat/completions", {
        model: "claude-sonnet-4-5", max_tokens: 16, stream: true, stream_options: { include_usage: true },
        messages: [{ role: "user", content: "Write one word." }],
      })
      const chunks = (await res.text()).split("\n")
        .filter(line => line.startsWith("data: {"))
        .map(line => JSON.parse(line.slice(6)) as { usage?: Record<string, unknown> })
      const usage = chunks.findLast(chunk => chunk.usage)?.usage
      expect(usage).toEqual({
        prompt_tokens: 8,
        completion_tokens: 4,
        total_tokens: 12,
        prompt_tokens_details: { cached_tokens: 6, cache_write_tokens: 0 },
      })
    })

    it("carries through to a non-stream /v1/responses response", async () => {
      const res = await post(createTestApp(), "/v1/responses", {
        model: "claude-sonnet-4-5", input: "Write one word.", stream: false,
      })
      expect(res.status).toBe(200)
      const body = await res.json() as { usage: { input_tokens: number; input_tokens_details?: { cached_tokens?: number } } }
      expect(body.usage.input_tokens).toBe(8)
      expect(body.usage.input_tokens_details?.cached_tokens).toBe(6)
    })

    it("sends no calibration request", async () => {
      await messagesUsage(createTestApp())
      expect(sdkPrompts).toHaveLength(1)
      expect(sdkPrompts).not.toContain(NET_USAGE_PROBE_PROMPT)
    })
  })

  describe("auto", () => {
    beforeEach(() => { process.env.MERIDIAN_NET_USAGE = "auto" })

    it("answers the first request raw, measures in the background, then subtracts the measurement", async () => {
      const app = createTestApp()
      expect((await messagesUsage(app)).cache_read_input_tokens).toBe(883)

      await calibrated(app)
      const overhead = 882 - NET_USAGE_PROBE_ALLOWANCE
      expect(await messagesUsage(app, "Another word.")).toEqual({
        input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 883 - overhead, cache_creation_input_tokens: 0,
      })
      expect(sdkPrompts.filter(prompt => prompt === NET_USAGE_PROBE_PROMPT)).toHaveLength(1)
    })

    it("reports a calibration request's own usage raw and does not calibrate for it", async () => {
      const res = await post(createTestApp(), "/v1/messages", anthropicBody(false, NET_USAGE_PROBE_PROMPT), {
        "x-meridian-source": NET_USAGE_CALIBRATION_SOURCE,
      })
      const body = await res.json() as { usage: Record<string, unknown> }
      expect(body.usage.cache_creation_input_tokens).toBe(880)
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(sdkPrompts).toEqual([NET_USAGE_PROBE_PROMPT])
    })
  })
})

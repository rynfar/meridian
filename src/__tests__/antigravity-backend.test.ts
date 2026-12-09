import { z } from "zod"
import { afterEach, describe, expect, it } from "bun:test"
import { fileURLToPath } from "node:url"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { agStreamHoldMs, createAntigravityServer } from "../proxy/backends/antigravity"
import { AntigravityRuntime } from "../proxy/backends/antigravityRuntime"
import { AG_CONTRACT_PREFIX } from "../proxy/backends/antigravityHistory"
import { DEFAULT_PROXY_CONFIG } from "../proxy/types"
import { parseAgRequest, renderAgPrompt, historyKey, contractKey, type AgMessage } from "../proxy/backends/antigravityProtocol"

interface TestReply {
  id: string
  backend?: string
  stop_reason: string
  stop_sequence?: string
  content: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }
}
async function decode(response: Response): Promise<TestReply> { return await response.json() as TestReply }

const executable = fileURLToPath(new URL("./fixtures/agy-cli.cjs", import.meta.url))
const closing: Array<() => Promise<void>> = []
function fixture(options = {}) {
  const runtime = new AntigravityRuntime({ executable, reuseConversations: false, allowToolBridge: true, turnTimeoutMs: 10000, ...options })
  const server = createAntigravityServer({ ...DEFAULT_PROXY_CONFIG, backend: "antigravity" }, runtime)
  closing.push(server.closeBackend)
  const send = (body: unknown, signal?: AbortSignal) => server.app.fetch(new Request("http://local/v1/messages", { method: "POST", body: JSON.stringify(body), signal }))
  return { runtime, server, send }
}
const tool = { name: "lookup", input_schema: { type: "object", properties: { key: { type: "string" } } } }
const initial = (content = "Get receipt") => ({ model: "fixture-model", max_tokens: 100, messages: [{ role: "user", content }], tools: [tool] })
afterEach(async () => { for (const close of closing.splice(0)) await close() })
/** Records every input step the fixture CLI reads from stdin. */
async function stepLog(runtime: AntigravityRuntime) {
  const directory = await mkdtemp(join(tmpdir(), "agy-backend-steps-"))
  closing.push(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, "steps.jsonl")
  runtime.childEnv.AGY_FIXTURE_CONTEXT_LOG = path
  return async () => (await readFile(path, "utf8")).trim().split("\n").map(line => JSON.parse(line) as { pid: number; prompt: string })
}
/** Records every MCP tools/call resolution observed by the fixture CLI. */
async function mcpLog(runtime: AntigravityRuntime) {
  const directory = await mkdtemp(join(tmpdir(), "agy-backend-mcp-"))
  closing.push(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, "mcp.jsonl")
  runtime.childEnv.AGY_FIXTURE_MCP_LOG = path
  return async () => {
    try { return (await readFile(path, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as { result?: boolean; error?: string }) }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return []
      throw error
    }
  }
}
// About 21 KB per result: ten of them exceed agy's 190,000-byte input step.
const largeResult = (id: string) => `HEAD_${id}\n` + "result line\n".repeat(1750) + `TAIL_${id}`
function usageObserver() {
  const metrics: Array<{ inputTokens: number; outputTokens: number; cacheReadTokens: number }> = []
  const observed: unknown[] = []
  const plugin = {
    name: "usage-capture",
    onResponse: ({ response }: { response: unknown }) => { observed.push((response as TestReply).usage) },
    onTelemetry: ({ metric }: { metric: unknown }) => { metrics.push(metric as typeof metrics[number]) },
  }
  return { metrics, observed, plugin }
}

describe("Antigravity request contract", () => {
  for (const count of [129, 256]) it(`preserves all ${count} client tool definitions`, () => {
    const tools = Array.from({ length: count }, (_, index) => ({ ...tool, name: `lookup_${index + 1}` }))
    const request = parseAgRequest({ ...initial(), tools, tool_choice: { type: "tool", name: `lookup_${count}` } })
    expect(request.tools).toEqual(tools)
    expect(renderAgPrompt(request)).toContain(JSON.stringify(tools.at(-1)))
    expect(() => parseAgRequest({ ...initial(), tools: [...tools, tools[0]] })).toThrow("Duplicate tool names")
    expect(() => parseAgRequest({ ...initial(), tools: [...tools, { ...tool, name: "invalid.name" }] })).toThrow("tools")
    expect(() => parseAgRequest({ ...initial(), tools: [...tools, { name: "malformed", input_schema: [] }] })).toThrow("tools")
  })

  it("rejects images and unsupported controls before creating a process", () => {
    expect(() => parseAgRequest({ ...initial(), messages: [{ role: "user", content: [{ type: "image", source: {} }] }] })).toThrow("text")
    expect(() => parseAgRequest({ ...initial(), betas: ["interleaved-thinking-2025-05-14"] })).toThrow("betas")
    expect(() => parseAgRequest({ ...initial(), thinking: { type: "enabled", budget_tokens: 100 } })).toThrow()
    expect(() => parseAgRequest({ ...initial(), tool_choice: { type: "tool", name: "unknown" } })).toThrow()
  })
  it("supports native effort and binds it to a pending tool contract", () => {
    const base = parseAgRequest({ ...initial(), model: "fixture-model-high", thinking: { type: "adaptive" }, output_config: { effort: "high" } })
    expect(() => parseAgRequest({ ...initial(), model: "claude-sonnet-4-6", output_config: { effort: "high" } })).toThrow("model slug")
    expect(base.output_config?.effort).toBe("high")
    expect(contractKey(base)).not.toBe(contractKey({ ...base, output_config: { effort: "low" } }))
    expect(parseAgRequest({ ...initial(), model: "fixture-model-high", output_config: { effort: "max" } }).output_config?.effort).toBe("high")
    expect(() => parseAgRequest({ ...initial(), model: "fixture-model-high", output_config: { effort: "low" } })).toThrow("model slug")
    expect(parseAgRequest({ ...initial(), output_config: { format: { type: "json_schema", schema: {} } } }).output_config?.format?.type).toBe("json_schema")
  })
  it("adapts numeric budgets only when opted in, without mutating client input", () => {
    const original = { ...initial(), model: "gemini-fixture-low", thinking: { type: "enabled", budget_tokens: 8192 } }
    expect(() => parseAgRequest(original)).toThrow("MERIDIAN_AGY_ADAPT_THINKING_BUDGETS=1")
    expect(() => parseAgRequest(original, false)).toThrow("MERIDIAN_AGY_ADAPT_THINKING_BUDGETS=1")
    expect(parseAgRequest(original, true).model).toBe("gemini-fixture-medium")
    for (const [budget, effort] of [[1, "low"], [2048, "low"], [2049, "medium"], [8192, "medium"], [8193, "high"], [32768, "high"]] as const) {
      const adapted = parseAgRequest({ ...original, thinking: { type: "enabled", budget_tokens: budget } }, true)
      expect(adapted.model).toBe(`gemini-fixture-${effort}`)
      expect(adapted.output_config?.effort).toBe(effort)
      expect(adapted.thinking).toEqual({ type: "adaptive" })
    }
    expect(parseAgRequest({ ...original, thinking: { ...original.thinking, display: "omitted" } }, true).thinking).toEqual({ type: "adaptive", display: "omitted" })
    expect(original.model).toBe("gemini-fixture-low")
    expect(original.thinking.budget_tokens).toBe(8192)
    for (const budget of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => parseAgRequest({ ...original, thinking: { type: "enabled", budget_tokens: budget } }, true)).toThrow()
    expect(() => parseAgRequest({ ...original, model: "claude-sonnet-4-6" }, true)).toThrow("Gemini")
    expect(() => parseAgRequest({ ...original, output_config: { effort: "high" } }, true)).toThrow("conflicts")
    expect(parseAgRequest({ ...original, thinking: { type: "disabled" } }, true).model).toBe(original.model)
    expect(parseAgRequest({ ...original, thinking: { type: "adaptive" } }, true).model).toBe(original.model)
  })
  it("includes exact client schemas without requiring private CLI metadata reads", () => {
    const prompt = renderAgPrompt(parseAgRequest({ ...initial(), tool_choice: { type: "tool", name: "lookup" } }))
    expect(prompt).toContain(JSON.stringify([tool]))
    const disabled = renderAgPrompt(parseAgRequest({ ...initial(), tool_choice: { type: "none" } }))
    expect(disabled).not.toContain(JSON.stringify(tool))
  })
  it("normalizes legacy structured output without ambiguous precedence", () => {
    const format = { type: "json_schema" as const, schema: { type: "object" } }
    const legacy = parseAgRequest({ ...initial(), output_format: format })
    expect(legacy.output_config?.format).toEqual(format)
    expect(contractKey(legacy)).toBe(contractKey(parseAgRequest({ ...initial(), output_config: { format } })))
    expect(() => parseAgRequest({ ...initial(), output_format: format, output_config: { format } })).toThrow("only one")
  })
  it("normalizes string/text messages and JSON key order for continuation", () => {
    expect(historyKey([{ role: "user", content: "hello" }])).toBe(historyKey([{ role: "user", content: [{ type: "text", text: "hello" }] }]))
  })
  it("ignores boundary whitespace in assistant text for continuation, and nothing else", () => {
    const call = { type: "tool_use" as const, id: "toolu_fixture", name: "lookup", input: { key: "fixture" } }
    const narrated = (text: string) => [{ role: "assistant" as const, content: [{ type: "text" as const, text }, call] }]
    expect(historyKey(narrated("Reading the receipt.\n"))).toBe(historyKey(narrated("Reading the receipt.")))
    expect(historyKey(narrated("\nReading the receipt.\n\n"))).toBe(historyKey(narrated("Reading the receipt.")))
    expect(historyKey([{ role: "assistant", content: "Done.\n" }])).toBe(historyKey([{ role: "assistant", content: "Done." }]))
    // Edits, inner whitespace, user text, tool results and tool calls stay exact.
    expect(historyKey(narrated("Reading the receipt."))).not.toBe(historyKey(narrated("Deleting the receipt.")))
    expect(historyKey(narrated("Reading  the receipt."))).not.toBe(historyKey(narrated("Reading the receipt.")))
    expect(historyKey([{ role: "user", content: "hello\n" }])).not.toBe(historyKey([{ role: "user", content: "hello" }]))
    const result = (content: string) => [{ role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: call.id, content }] }]
    expect(historyKey(result("receipt\n"))).not.toBe(historyKey(result("receipt")))
    for (const changed of [{ ...call, id: "toolu_other" }, { ...call, name: "other" }, { ...call, input: { key: "other" } }]) {
      expect(historyKey([{ role: "assistant", content: [{ type: "text", text: "Reading the receipt." }, changed] }])).not.toBe(historyKey(narrated("Reading the receipt.")))
    }
    // The comparison never rewrites the history it is given.
    const original = narrated("\nReading the receipt.\n")
    const snapshot = structuredClone(original)
    historyKey(original)
    expect(original).toEqual(snapshot)
  })
})

describe.skipIf(process.platform === "win32")("Antigravity HTTP/CLI integration", () => {
  it("rejects a malformed schema beyond the former catalog limit", async () => {
    const { runtime, send } = fixture()
    const tools = Array.from({ length: 256 }, (_, index) => ({ ...tool, name: `lookup_${index + 1}` }))
    const response = await send({ ...initial(), tools: [...tools, { name: "invalid_schema", input_schema: { type: "not-a-json-schema-type" } }] })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("Tool invalid_schema: Invalid or unsupported JSON Schema")
    expect(runtime.runs.size).toBe(0)
  })

  it("returns model discovery, health, text and per-invocation usage", async () => {
    const { server, send } = fixture()
    const health = await server.app.fetch(new Request("http://local/health"))
    expect((await decode(health)).backend).toBe("antigravity")
    const response = await send({ ...initial("Hello"), tools: [] })
    expect(response.status).toBe(200)
    const body = await decode(response)
    expect(body.content).toEqual([{ type: "text", text: "READY" }])
    expect(body.usage.input_tokens).toBe(120) // CLI reports uncached input separately from cache reads.
    expect(body.usage.cache_read_input_tokens).toBe(20)
  })
  it("reuses an exact native conversation and replays edits without corrupting the original", async () => {
    const { send, runtime } = fixture({ reuseConversations: true })
    const request = { ...initial("NATIVE_FIRST"), tools: [] }
    const first = await decode(await send(request))
    const next = { ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: "NATIVE_SECOND" }] }
    const second = await decode(await send(next))
    expect(second.content[0]!.text).toBe("NATIVE_REUSED")
    expect(runtime.reused).toBe(1)
    expect(runtime.runs.size).toBe(1)
    const edited = await send({ ...request, messages: [{ role: "user", content: "edited" }] })
    expect(edited.status).toBe(200)
    expect(runtime.reused).toBe(1)
    expect(runtime.runs.size).toBe(2)
  })
  it("reuses the native conversation when the client trims earlier assistant text", async () => {
    const { send, runtime } = fixture({ reuseConversations: true })
    const prior = (text: string) => [{ role: "user", content: "Hello" }, { role: "assistant", content: text }]
    const request = { ...initial(), tools: [], messages: [...prior("Earlier answer.\n"), { role: "user", content: "NATIVE_FIRST" }] }
    const first = await decode(await send(request))
    const next = { ...request, messages: [...prior("Earlier answer."), { role: "user", content: "NATIVE_FIRST" },
      { role: "assistant", content: first.content }, { role: "user", content: "NATIVE_SECOND" }] }
    const second = await send(next)
    expect(second.status).toBe(200)
    expect((await decode(second)).content[0]!.text).toBe("NATIVE_REUSED")
    expect(runtime.reused).toBe(1)
    expect(runtime.runs.size).toBe(1)
  })
  describe("client contract on continuations", () => {
    const archive = { ...tool, name: "archive", description: "ARCHIVE_SCHEMA_MARK" }
    const contract = { model: "fixture-model", max_tokens: 100, system: "SYSTEM_MARK", tools: [tool, archive] }
    const user = (content: string) => ({ role: "user", content })
    const toolsJson = JSON.stringify(parseAgRequest({ ...contract, messages: [user("x")] }).tools)
    const answered = (reply: TestReply) => ({ role: "assistant", content: reply.content })
    const conversationJson = (prompt: string) => JSON.parse(prompt.split("Client conversation:\n").at(-1)!) as unknown[]
    /** A reusing runtime with persistent state; its directory is removed after the runtime closes. */
    async function persistent(path?: string) {
      const statePath = path ?? join(await mkdtemp(join(tmpdir(), "agy-contract-state-")), "state.sqlite")
      const created = fixture({ reuseConversations: true, statePath })
      closing.push(() => rm(dirname(statePath), { recursive: true, force: true }))
      return { ...created, statePath }
    }
    /** One input with only the new messages; the system text and tool definitions are referenced, not resent. */
    function expectReferenced(prompt: string, newMessages = 1) {
      expect(conversationJson(prompt)).toHaveLength(newMessages)
      expect(prompt).toContain("The client system instructions given earlier in this Antigravity conversation still apply unchanged.")
      expect(prompt).toContain("The client tool definitions given earlier in this Antigravity conversation still apply unchanged.")
      expect(prompt).not.toContain("SYSTEM_MARK")
      expect(prompt).not.toContain("ARCHIVE_SCHEMA_MARK")
      expect(prompt).not.toContain(JSON.stringify(tool))
      expect(prompt).not.toContain("loading step")
    }

    it("references it on warm and restored continuations instead of resending it", async () => {
      const first = await persistent()
      const firstSteps = await stepLog(first.runtime)
      let messages: unknown[] = [user("SKIP_TOOLS first")]
      const one = await decode(await first.send({ ...contract, messages }))
      messages = [...messages, answered(one), user("SKIP_TOOLS second")]
      const two = await decode(await first.send({ ...contract, messages }))
      const frames = await firstSteps()
      expect(frames).toHaveLength(2)
      expect(frames[1]!.pid).toBe(frames[0]!.pid)
      expect(frames[0]!.prompt).toContain("Client system instructions:\nSYSTEM_MARK")
      expect(frames[0]!.prompt).toContain("ARCHIVE_SCHEMA_MARK")
      expectReferenced(frames[1]!.prompt)
      // Retire the idle process into a native snapshot, then restore it in a new runtime.
      ;[...first.runtime.runs.values()][0]!.conversationId = "11111111-1111-4111-8111-111111111111"
      await first.server.closeBackend()
      const second = await persistent(first.statePath)
      const secondSteps = await stepLog(second.runtime)
      messages = [...messages, answered(two), user("SKIP_TOOLS third")]
      const three = await decode(await second.send({ ...contract, messages }))
      expect(second.runtime.restored).toBe(1)
      messages = [...messages, answered(three), user("SKIP_TOOLS fourth")]
      expect((await second.send({ ...contract, messages })).status).toBe(200)
      const restored = await secondSteps()
      expect(restored).toHaveLength(2)
      expect(restored[1]!.pid).toBe(restored[0]!.pid)
      expectReferenced(restored[0]!.prompt)
      expectReferenced(restored[1]!.prompt)
      await second.server.closeBackend()
    })

    it("delivers the permitted tool definitions once when agy has not seen them", async () => {
      const { runtime, send } = fixture({ reuseConversations: true })
      const steps = await stepLog(runtime)
      let messages: unknown[] = [user("SKIP_TOOLS first")]
      const one = await decode(await send({ ...contract, tool_choice: { type: "none" }, messages }))
      messages = [...messages, answered(one), user("SKIP_TOOLS second")]
      const two = await decode(await send({ ...contract, tool_choice: { type: "auto" }, messages }))
      messages = [...messages, answered(two), user("SKIP_TOOLS third")]
      expect((await send({ ...contract, tool_choice: { type: "auto", disable_parallel_tool_use: true }, messages })).status).toBe(200)
      const frames = await steps()
      expect(frames).toHaveLength(3)
      expect(new Set(frames.map(frame => frame.pid)).size).toBe(1)
      expect(frames[0]!.prompt).not.toContain("ARCHIVE_SCHEMA_MARK")
      // none -> auto: the current definitions once, the system text still referenced.
      expect(frames[1]!.prompt).toContain("The complete client tool definitions for this response follow.")
      expect(frames[1]!.prompt).toContain(toolsJson)
      expect(frames[1]!.prompt).not.toContain("SYSTEM_MARK")
      expect(frames[1]!.prompt).toContain('{"name":"meridian_parallel"')
      expectReferenced(frames[2]!.prompt)
      expect(frames[2]!.prompt).not.toContain("meridian_parallel")
    })

    it("resends definitions a pending turn's tool-choice follow-up delivered only through a spilled file", async () => {
      const { runtime, send } = fixture({ reuseConversations: true })
      const steps = await stepLog(runtime)
      // A large definition keeps the follow-up above the 8,000-byte MCP inline limit, so it reaches agy as a file.
      const large = { ...contract, tools: [tool, { ...archive, description: "ARCHIVE_SCHEMA_MARK " + "a".repeat(9000) }] }
      const messages: unknown[] = [user("FOLLOWUP_FILE")]
      const call = await decode(await send({ ...large, tool_choice: { type: "tool", name: "lookup" }, messages }))
      const id = call.content.find(block => block.type === "tool_use")!.id
      messages.push(answered(call), { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "receipt" }] })
      const followup = await decode(await send({ ...large, tool_choice: { type: "auto" }, messages }))
      expect(followup.content[0]!.text).toContain("ARCHIVE_SCHEMA_MARK")
      expect(followup.content[0]!.text).not.toContain("INLINE")
      messages.push(answered(followup), user("SKIP_TOOLS next"))
      expect((await send({ ...large, messages })).status).toBe(200)
      const frames = await steps()
      expect(frames).toHaveLength(2)
      expect(frames[1]!.pid).toBe(frames[0]!.pid)
      expect(frames[0]!.prompt).not.toContain("ARCHIVE_SCHEMA_MARK")
      expect(frames[1]!.prompt).toContain(JSON.stringify(parseAgRequest({ ...large, messages: [user("x")] }).tools))
      expect(frames[1]!.prompt).not.toContain("SYSTEM_MARK")
    })

    for (const [name, usage, inlined] of [
      ["inlines them after a compaction", "USAGE_100_1000_5", true],
      ["references them without one", "USAGE_100_50000_5", false],
    ] as const) it(`on a pending turn's tool-choice change, ${name}`, async () => {
      const { send } = fixture({ reuseConversations: true })
      let messages: unknown[] = [user("SKIP_TOOLS USAGE_100_50000_5")]
      const one = await decode(await send({ ...contract, messages }))
      // The warm turn's requesting call reports before its tool call, so a drop marks the run compacted first.
      messages = [...messages, answered(one), user(`STEERING ${usage}`)]
      const call = await decode(await send({ ...contract, messages }))
      const id = call.content.find(block => block.type === "tool_use")!.id
      messages = [...messages, answered(call), { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "receipt" }] }]
      const followup = (await decode(await send({ ...contract, tool_choice: { type: "auto", disable_parallel_tool_use: true }, messages }))).content[0]!.text!
      if (inlined) {
        expect(followup).toContain("The complete client tool definitions for this response follow.")
        expect(followup).toContain("ARCHIVE_SCHEMA_MARK")
      } else {
        expect(followup).toContain("The client tool definitions given earlier in this Antigravity conversation still apply unchanged.")
        expect(followup).not.toContain("ARCHIVE_SCHEMA_MARK")
      }
    })

    it("restores an older snapshot without delivered tools by sending the definitions once", async () => {
      const { runtime, send } = await persistent()
      const steps = await stepLog(runtime)
      const history: AgMessage[] = [{ role: "user", content: "SKIP_TOOLS completed" }, { role: "assistant", content: "READY" }]
      const native = runtime.nativeSessions!
      const workspace = await mkdtemp(join(native.directory, "conversation-"))
      native.save(parseAgRequest({ ...contract, messages: [...history, user("next")] }), history, {
        conversationId: "11111111-1111-4111-8111-111111111111", workspace, count: history.length,
      })
      const messages = [...history, user("SKIP_TOOLS restored")]
      const restoredTurn = await decode(await send({ ...contract, messages }))
      expect(runtime.restored).toBe(1)
      expect((await send({ ...contract, messages: [...messages, answered(restoredTurn), user("SKIP_TOOLS warm")] })).status).toBe(200)
      const frames = await steps()
      expect(frames).toHaveLength(2)
      expect(frames[0]!.prompt).not.toContain("SYSTEM_MARK")
      expect(frames[0]!.prompt).toContain(toolsJson)
      expectReferenced(frames[1]!.prompt)
    })

    it("splits definitions a restored continuation must resend when they exceed one input step", async () => {
      const { runtime, send } = await persistent()
      const steps = await stepLog(runtime)
      const huge = { ...contract, tools: [tool, { ...archive, description: "ARCHIVE_SCHEMA_MARK " + "a".repeat(200_000) }] }
      const history: AgMessage[] = [{ role: "user", content: "SKIP_TOOLS completed" }, { role: "assistant", content: "READY" }]
      const workspace = await mkdtemp(join(runtime.nativeSessions!.directory, "conversation-"))
      runtime.nativeSessions!.save(parseAgRequest({ ...huge, messages: [...history, user("next")] }), history, {
        conversationId: "11111111-1111-4111-8111-111111111111", workspace, count: history.length, deliveredTools: [],
      })
      const response = await send({ ...huge, messages: [...history, user("SKIP_TOOLS restored")] })
      expect(response.status).toBe(200)
      expect(runtime.restored).toBe(1)
      const frames = await steps()
      expect(frames.length).toBeGreaterThan(2)
      expect(new Set(frames.map(frame => frame.pid)).size).toBe(1)
      const loading = frames.slice(0, -1).map(frame => frame.prompt)
      expect(loading.every(prompt => prompt.startsWith(AG_CONTRACT_PREFIX) && prompt.includes("Client tool definitions, part "))).toBe(true)
      expect(frames.map(frame => frame.prompt).join("")).not.toContain("SYSTEM_MARK")
      expect(frames.at(-1)!.prompt).toContain("The JSON below contains new messages for this ongoing client conversation.")
      expect(frames.at(-1)!.prompt).toContain("were delivered verbatim in the earlier contract loading steps")
    })

    it("starts a fresh conversation with the full contract when the system text or tools change", async () => {
      const { runtime, send } = fixture({ reuseConversations: true })
      const steps = await stepLog(runtime)
      const messages: unknown[] = [user("SKIP_TOOLS first")]
      const one = await decode(await send({ ...contract, messages }))
      const next = [...messages, answered(one), user("SKIP_TOOLS second")]
      expect((await send({ ...contract, system: "SYSTEM_MARK changed", messages: next })).status).toBe(200)
      expect((await send({ ...contract, tools: [tool, { ...archive, description: "ARCHIVE_SCHEMA_MARK v2" }], messages: next })).status).toBe(200)
      const frames = await steps()
      expect(runtime.reused).toBe(0)
      expect(new Set(frames.map(frame => frame.pid)).size).toBe(3)
      expect(frames[1]!.prompt).toContain("Client system instructions:\nSYSTEM_MARK changed")
      expect(frames[1]!.prompt).toContain("ARCHIVE_SCHEMA_MARK")
      expect(frames[2]!.prompt).toContain("Client system instructions:\nSYSTEM_MARK")
      expect(frames[2]!.prompt).toContain("ARCHIVE_SCHEMA_MARK v2")
    })

    for (const [name, firstUsage, secondUsage, compacted] of [
      ["a clear drop retires", "USAGE_100_50000_5", "USAGE_100_1000_5", true],
      // A 12,000-token drop is over the 10,000-token floor but below 10% of the 150,100-token read.
      ["a drop below 10% keeps", "USAGE_100_150000_5", "USAGE_100_138000_5", false],
      // A 6,000-token drop is over 10% of the 50,100-token read but below the 10,000-token floor.
      ["a small drop keeps", "USAGE_100_50000_5", "USAGE_100_44000_5", false],
    ] as const) it(`treats a parent usage drop as agy compaction: ${name} the conversation`, async () => {
      const first = fixture({ reuseConversations: true })
      const steps = await stepLog(first.runtime)
      let messages: unknown[] = [user(`SKIP_TOOLS ${firstUsage}`)]
      const one = await decode(await first.send({ ...contract, messages }))
      messages = [...messages, answered(one), user(`SKIP_TOOLS ${secondUsage}`)]
      const two = await decode(await first.send({ ...contract, messages }))
      messages = [...messages, answered(two), user("SKIP_TOOLS third")]
      expect((await first.send({ ...contract, messages })).status).toBe(200)
      const frames = await steps()
      expect(frames).toHaveLength(3)
      expect(frames[1]!.pid).toBe(frames[0]!.pid)
      if (compacted) {
        expect(frames[2]!.pid).not.toBe(frames[0]!.pid)
        expect(frames[2]!.prompt).toContain("Client system instructions:\nSYSTEM_MARK")
        expect(frames[2]!.prompt).toContain("ARCHIVE_SCHEMA_MARK")
      } else {
        expect(frames[2]!.pid).toBe(frames[0]!.pid)
        expectReferenced(frames[2]!.prompt)
      }
    })

    it("does not save a native snapshot of a compacted conversation", async () => {
      const first = await persistent()
      let messages: unknown[] = [user("SKIP_TOOLS USAGE_100_50000_5")]
      const one = await decode(await first.send({ ...contract, messages }))
      messages = [...messages, answered(one), user("SKIP_TOOLS USAGE_100_1000_5")]
      const two = await decode(await first.send({ ...contract, messages }))
      ;[...first.runtime.runs.values()][0]!.conversationId = "11111111-1111-4111-8111-111111111111"
      await first.server.closeBackend()
      const second = await persistent(first.statePath)
      const steps = await stepLog(second.runtime)
      expect((await second.send({ ...contract, messages: [...messages, answered(two), user("SKIP_TOOLS third")] })).status).toBe(200)
      expect(second.runtime.restored).toBe(0)
      expect((await steps())[0]!.prompt).toContain("Client system instructions:\nSYSTEM_MARK")
      await second.server.closeBackend()
    })

    for (const [name, restoredUsage, compacted] of [
      ["a clear drop below the snapshot's read retires", "USAGE_100_1000_5", true],
      ["the same read keeps", "USAGE_100_50000_5", false],
    ] as const) it(`compares the first report after a restore with the snapshot: ${name} the conversation`, async () => {
      const first = await persistent()
      let messages: unknown[] = [user("SKIP_TOOLS USAGE_100_50000_5")]
      const one = await decode(await first.send({ ...contract, messages }))
      ;[...first.runtime.runs.values()][0]!.conversationId = "11111111-1111-4111-8111-111111111111"
      await first.server.closeBackend()
      const second = await persistent(first.statePath)
      const steps = await stepLog(second.runtime)
      messages = [...messages, answered(one), user(`SKIP_TOOLS ${restoredUsage}`)]
      const two = await decode(await second.send({ ...contract, messages }))
      expect(second.runtime.restored).toBe(1)
      // The fixture's default report is tiny, so the warm turn repeats the read to stay clear of the compaction check.
      messages = [...messages, answered(two), user("SKIP_TOOLS third USAGE_100_50000_5")]
      expect((await second.send({ ...contract, messages })).status).toBe(200)
      const frames = await steps()
      expect(frames).toHaveLength(2)
      expect(frames[1]!.pid === frames[0]!.pid).toBe(!compacted)
      if (compacted) expect(frames[1]!.prompt).toContain("Client system instructions:\nSYSTEM_MARK")
      else expectReferenced(frames[1]!.prompt)
      await second.server.closeBackend()
    })
  })
  for (const path of ["/v1/chat/completions", "/v1/responses"]) {
    it(`translates JSON and incremental SSE on ${path}`, async () => {
      const { server } = fixture()
      const input = path.endsWith("responses") ? { input: "Hello" } : { messages: [{ role: "user", content: "Hello" }] }
      for (const stream of [false, true]) {
        const response = await server.app.fetch(new Request("http://local" + path, { method: "POST", body: JSON.stringify({ model: "fixture-model", ...input, stream }) }))
        expect(response.status).toBe(200)
        const text = await response.text()
        expect(text).toContain("READY")
        expect(text).toContain(stream ? path.endsWith("responses") ? "response.completed" : "[DONE]" : path.endsWith("responses") ? '"object":"response"' : '"object":"chat.completion"')
      }
    })
  }
  it('preserves literal thinking markup in OpenAI assistant history', async () => {
    const { server } = fixture()
    const response = await server.app.fetch(new Request('http://local/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'fixture-model', messages: [{ role: 'user', content: 'First' }, { role: 'assistant', content: '<think>literal client text</think>Answer' }, { role: 'user', content: 'Next' }] }) }))
    expect(response.status).toBe(200)
  })
  it("preserves forced tool calls and results through both OpenAI formats", async () => {
    const { server } = fixture()
    const post = async (path: string, body: unknown) => { const response = await server.app.fetch(new Request("http://local" + path, { method: "POST", body: JSON.stringify(body) })); expect(response.status, await response.clone().text()).toBe(200); return response }
    const chat = { model: "fixture-model", messages: [{ role: "user", content: "receipt" }], tools: [{ type: "function", function: { name: "lookup", parameters: tool.input_schema } }], tool_choice: "required" }
    const chatReply = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().nullable(), tool_calls: z.array(z.object({ id: z.string() }).passthrough()).optional() }).passthrough() })) })
    const responsesReply = z.object({ output: z.array(z.object({ type: z.string(), call_id: z.string().optional() }).passthrough()) })
    const first = chatReply.parse(await (await post("/v1/chat/completions", chat)).json())
    const message = first.choices[0]!.message
    const answer = chatReply.parse(await (await post("/v1/chat/completions", { ...chat, tool_choice: "none", messages: [...chat.messages, message, { role: "tool", tool_call_id: message.tool_calls![0]!.id, content: "CHAT_RECEIPT" }] })).json())
    expect(answer.choices[0]!.message.content).toBe("CHAT_RECEIPT")
    const responses = { model: "fixture-model", input: [{ role: "user", content: "receipt" }], tools: [{ type: "function", name: "lookup", parameters: tool.input_schema }], tool_choice: "required" }
    const initialResponse = responsesReply.parse(await (await post("/v1/responses", responses)).json())
    const call = initialResponse.output.find((item: { type: string }) => item.type === "function_call")
    const result = responsesReply.parse(await (await post("/v1/responses", { ...responses, tool_choice: "none", input: [...responses.input, ...initialResponse.output, { type: "function_call_output", call_id: call!.call_id, output: "RESPONSES_RECEIPT" }] })).json())
    expect(JSON.stringify(result.output)).toContain("RESPONSES_RECEIPT")
  })
  it("counts tokens without starting a CLI and labels the estimate", async () => {
    const { server, runtime } = fixture()
    const response = await server.app.fetch(new Request("http://local/v1/messages/count_tokens", { method: "POST", body: JSON.stringify(initial()) }))
    expect(response.headers.get("x-meridian-token-count")).toBe("estimate")
    expect(z.object({ estimated: z.boolean() }).parse(await response.json()).estimated).toBe(true)
    expect(runtime.cliVersion).toBe("")
  })
  it("combines stops with forced tools and refuses to truncate valid schema output", async () => {
    const { send } = fixture()
    const request = { ...initial(), stop_sequences: ["READY"], tool_choice: { type: "any" } }
    expect((await decode(await send(request))).stop_reason).toBe("tool_use")
    const structured = { ...initial(), tools: [], stop_sequences: ["READY"], output_config: { format: { type: "json_schema", schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] } } } }
    expect((await send(structured)).status).toBe(422)
    expect((await send({ ...structured, stop_sequences: ["NEVER_MATCH"] })).status).toBe(200)
  })
  it("passes reasoning effort to the official CLI flag", async () => {
    const { send } = fixture()
    const response = await send({ ...initial("EFFORT_PROBE"), model: "fixture-model-high", tools: [], thinking: { type: "adaptive" }, output_config: { effort: "high" } })
    expect(response.status).toBe(200)
  })
  it("materializes only valid supplied image bytes and restricts the read hook", async () => {
    const { send } = fixture()
    const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1sAAAAASUVORK5CYII=" } }
    const request = { ...initial(), tools: [], messages: [{ role: "user", content: [{ type: "text", text: "IMAGE_PROBE" }, image] }] }
    expect((await send(request)).status).toBe(200)
    expect((await send({ ...request, messages: [{ role: "user", content: [{ ...image, source: { ...image.source, data: "ZmFrZQ==" } }] }] })).status).toBe(400)
    const disabled = fixture({ allowToolBridge: false })
    expect((await disabled.send(request)).status).toBe(400)
  })
  it("stops text output, terminates the owned process, and reports the exact sequence", async () => {
    const { send, runtime } = fixture()
    const response = await send({ ...initial("LINGER"), tools: [], stop_sequences: ["AD"] })
    expect(response.status).toBe(200)
    const body = await decode(response)
    expect(body.content).toEqual([{ type: "text", text: "RE" }])
    expect(body.stop_reason).toBe("stop_sequence")
    expect(body.stop_sequence).toBe("AD")
    expect(runtime.runs.size).toBe(0)
    expect(runtime.completed).toBe(1)
    expect(runtime.failed).toBe(0)
  })
  it("uses native structured output and never leaks intermediate prose", async () => {
    const { send } = fixture()
    const format = { type: "json_schema", schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] } }
    const response = await send({ ...initial("Hello"), tools: [], output_config: { format } })
    expect(response.status).toBe(200)
    expect((await decode(response)).content).toEqual([{ type: "text", text: '{"answer":"READY"}' }])
    expect((await send({ ...initial("BAD_STRUCTURED"), tools: [], output_config: { format } })).status).toBe(502)
    expect((await send({ ...initial("MISSING_STRUCTURED"), tools: [], output_config: { format } })).status).toBe(502)
    expect((await send({ ...initial("BAD_EXIT"), tools: [], output_config: { format } })).status).toBe(502)
  })
  it("enforces forced tools, then accepts automatic selection on continuation", async () => {
    const { send } = fixture()
    const request = { ...initial(), tools: [{ ...tool, name: "excluded" }, tool], tool_choice: { type: "tool", name: "lookup" } }
    const first = await decode(await send(request))
    expect(first.content).toHaveLength(1)
    const call = first.content[0]!
    expect(call.name).toBe("lookup")
    const response = await send({ ...request, tool_choice: { type: "auto" }, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "receipt" }] }] })
    expect(response.status).toBe(200)
    expect((await decode(response)).stop_reason).toBe("end_turn")
    expect((await send({ ...initial("SKIP_TOOLS"), tool_choice: { type: "any" } })).status).toBe(502)
  })
  it("rejects invalid tool arguments before delivery and permits a corrected call", async () => {
    const { send } = fixture()
    const request = initial("INVALID_TOOL_ARGS")
    const first = await decode(await send(request))
    expect(first.content[0]?.input).toEqual({ key: "probe0" })
    const response = await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0]?.id, content: "corrected" }] }] })
    expect((await decode(response)).content[0]?.text).toBe("corrected")
  })
  it("delivers tool results above agy's inline MCP limit through an allow-listed file", async () => {
    {
      const { send, runtime } = fixture()
      runtime.childEnv.AGY_FIXTURE_MCP_INLINE_LIMIT = "10000"
      for (const content of ["small result", "large result line\n".repeat(4000) + "END-\u00e9-\u4e2d"]) {
        const request = initial()
        const first = await decode(await send(request))
        const call = first.content.find((b: { type: string }) => b.type === "tool_use")!
        const answer = await decode(await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content }] }] }))
        expect(answer.content[0]!.text).toBe(content)
      }
      const blocksRequest = initial()
      const first = await decode(await send(blocksRequest))
      const call = first.content.find((b: { type: string }) => b.type === "tool_use")!
      const parts = [{ type: "text", text: "a\n".repeat(4500) }, { type: "text", text: "b\u4e2d".repeat(4500) }]
      const answer = await decode(await send({ ...blocksRequest, messages: [...blocksRequest.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: parts, is_error: true }] }] }))
      expect(answer.content[0]!.text).toBe("FAILED:" + JSON.stringify(parts))
    }
  })
  it("holds MCP until the matching HTTP tool result and preserves is_error", async () => {
    const { send, runtime } = fixture()
    const request = initial()
    const first = await decode(await send(request))
    expect(first.stop_reason).toBe("tool_use")
    expect(runtime.runs.size).toBe(1)
    const call = first.content.find((b: { type: string }) => b.type === "tool_use")!
    const followup = { ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "client-secret", is_error: true }] }] }
    const changed = { ...followup, model: "other-model" }
    expect((await send(changed)).status).toBe(409)
    const answer = await decode(await send(followup))
    expect(answer.content[0]!.text).toBe("FAILED:client-secret")
    expect(answer.usage.input_tokens).toBe(120) // Not the earlier 100-token tool request.
    expect(await decode(await send(followup))).toEqual(answer) // Saved answer, no duplicate execution.
    expect((await send({ ...followup, tool_choice: { type: "none" }, messages: [...followup.messages, { role: "user", content: "A new user turn with completed context" }] })).status).toBe(200)
  })
  it("preserves UTF-8 tool arguments split across MCP network chunks", async () => {
    const { send } = fixture()
    const request = initial("UNICODE_CHUNKS")
    const first = await decode(await send(request))
    const call = first.content.find(b => b.type === "tool_use")!
    expect(call.input).toEqual({ key: "café/你好/🧪.txt" })
    const response = await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "done" }] }] })
    expect((await decode(response)).content[0]?.text).toBe("UNICODE_OK")
  })
  for (const separateMessage of [false, true]) it(`preserves pending tools when steering arrives in ${separateMessage ? "a separate user message" : "the result message"}`, async () => {
    const { send, runtime } = fixture()
    const request = initial("STEERING")
    const first = await decode(await send(request))
    const call = first.content.find(b => b.type === "tool_use")!
    const result = { type: "tool_result", tool_use_id: call.id, content: "receipt" }
    const text = { type: "text", text: "Do not write a file; explain the receipt instead." }
    const suffix = separateMessage ? [{ role: "user", content: [result] }, { role: "user", content: [text] }] : [{ role: "user", content: [result, text] }]
    const followup = { ...request, messages: [...request.messages, { role: "assistant", content: first.content }, ...suffix] }
    const retargeted = { ...followup, model: "fixture-model-high" }
    expect((await send(retargeted)).status).toBe(409)
    expect(runtime.runs.size).toBe(1)
    const answer = await decode(await send(followup))
    expect(answer.stop_reason).toBe("end_turn")
    expect(JSON.parse(answer.content[0]!.text!)).toEqual([{ role: "user", content: [text] }])
    expect(runtime.completed).toBe(1)
  })
  it("reports the latest model call as response usage and the summed spend as telemetry", async () => {
    const { metrics, observed, plugin } = usageObserver()
    const { send } = fixture({ plugins: [plugin] })
    const latest = { input_tokens: 120, output_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 }
    const spend = { inputTokens: 4120, outputTokens: 17, cacheReadTokens: 520 }
    const answer = await decode(await send({ ...initial("TWO_MODEL_CALLS"), tools: [] }))
    expect(answer.usage).toEqual(latest) // Not the 4000-token earlier call, nor the sum.
    expect(observed).toEqual([latest])
    expect(metrics).toHaveLength(1)
    expect(metrics[0]).toMatchObject(spend)
  })
  for (const prompt of ["INIT_CID SUBAGENT_SMALL_USAGE", "SUBAGENT_SMALL_USAGE"]) it(`ignores non-parent tool, subagent, foreign-conversation, or empty-id usage frames (${prompt.includes("INIT_CID") ? "established parent id" : "unknown parent id"})`, async () => {
    const { metrics, observed, plugin } = usageObserver()
    const { send } = fixture({ plugins: [plugin] })
    const latest = { input_tokens: 120, output_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 }
    const answer = await decode(await send({ ...initial(prompt), tools: [] }))
    expect(answer.usage).toEqual(latest)
    expect(observed).toEqual([latest])
    expect(metrics).toHaveLength(1)
    expect(metrics[0]).toMatchObject({ inputTokens: 175, outputTokens: 20, cacheReadTokens: 42 })
  })
  it("resets response usage on a new warm turn and reports zeros when a turn or stop_sequence finishes unreported", async () => {
    const { metrics, plugin } = usageObserver()
    const { send, runtime } = fixture({ plugins: [plugin], reuseConversations: true })
    const first = await decode(await send({ ...initial("SKIP_TOOLS"), tools: [] }))
    expect(first.usage).toEqual({ input_tokens: 120, output_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 })
    const second = await decode(await send({
      ...initial(),
      tools: [],
      messages: [
        { role: "user", content: "SKIP_TOOLS" },
        { role: "assistant", content: first.content },
        { role: "user", content: "SKIP_TOOLS NO_FINAL_USAGE" },
      ],
    }))
    expect(runtime.reused).toBe(1)
    expect(second.usage).toEqual({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
    expect(metrics[1]).toMatchObject({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 })
    const stopped = await decode(await send({ ...initial("LINGER"), tools: [], stop_sequences: ["AD"] }))
    expect(stopped.stop_reason).toBe("stop_sequence")
    expect(stopped.usage).toEqual({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
  })
  it("serializes a parallel upstream batch into individually correlated client calls", async () => {
    const { metrics, plugin } = usageObserver()
    const { send } = fixture({ plugins: [plugin] })
    const request = { ...initial("PARALLEL2"), tool_choice: { type: "auto", disable_parallel_tool_use: true } }
    let messages: unknown[] = request.messages
    for (let i = 0; i < 2; i++) {
      const response = await decode(await send({ ...request, messages }))
      expect(response.stop_reason).toBe("tool_use")
      // The second queued call arrives without a new model call: it repeats the
      // latest observed call as context size and charges nothing to telemetry.
      expect(response.usage).toEqual({ input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
      expect(metrics).toHaveLength(i + 1)
      expect(metrics[i]).toMatchObject(i === 0 ? { inputTokens: 100, outputTokens: 5 } : { inputTokens: 0, outputTokens: 0 })
      const call = response.content.find((b: { type: string }) => b.type === "tool_use")!
      messages = [...messages, { role: "assistant", content: response.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: `value${i}` }] }]
    }
    const answer = await decode(await send({ ...request, messages }))
    expect(answer.content[0]!.text).toBe("value0|value1")
  })
  it("delivers parallel calls together and accepts reverse-order results atomically", async () => {
    const { send, runtime } = fixture()
    runtime.childEnv.AGY_FIXTURE_MCP_INLINE_LIMIT = "8000"
    const steps = await stepLog(runtime)
    const request = initial("PARALLEL10 FOLLOWUP_FILE")
    const first = await decode(await send(request))
    const calls = first.content.filter(block => block.type === "tool_use")
    expect(calls).toHaveLength(10)
    const results = calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: largeResult(call.id!) }))
    expect(Buffer.byteLength(JSON.stringify(results))).toBeGreaterThan(190000)
    // Client instructions of the size OpenCode attached in the reported incident.
    const instructions = { type: "text", text: "INSTRUCTIONS_HEAD\n" + "Follow the repository rules.\n".repeat(1800) + "INSTRUCTIONS_TAIL" }
    const next = { ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [...results.reverse(), instructions] }] }
    const answer = await decode(await send(next))
    // Each reply fits the 8000-byte inline limit (the fixture spills larger ones) and its files pass the allow-list.
    const text = answer.content[0]!.text!
    const byKey = [...calls].sort((a, b) => String(a.input?.key).localeCompare(String(b.input?.key), undefined, { numeric: true }))
    expect(text.slice(0, text.lastIndexOf("\n"))).toBe(byKey.map(call => largeResult(call.id!)).join("|"))
    const followups = JSON.parse(text.slice(text.lastIndexOf("\n") + 1)) as unknown[]
    expect(followups.filter(followup => followup !== null)).toEqual([[{ role: "user", content: [instructions] }]])
    expect(runtime.completed).toBe(1)
    expect(await steps()).toHaveLength(1) // The batch never became a stdin input step.
    expect(await decode(await send(next))).toEqual(answer)
  })
  for (const mode of ['MCP_BATCH', 'MCP_SESSIONS']) it(`${mode}: atomically validates and independently correlates two actions`, async () => {
    const { send } = fixture()
    const request = initial(mode)
    const first = await decode(await send(request))
    const calls = first.content.filter(block => block.type === 'tool_use')
    expect(calls.map(call => call.input?.key).sort()).toEqual(['a', 'b'])
    const results = calls.map(call => ({ type: 'tool_result', tool_use_id: call.id, content: 'RESULT_' + call.input?.key })).reverse()
    const response = await send({ ...request, messages: [...request.messages, { role: 'assistant', content: first.content }, { role: 'user', content: results }] })
    expect(response.status).toBe(200)
    const answer = await decode(response)
    expect(answer.stop_reason).toBe('end_turn')
    expect(answer.content[0]?.text).toContain('RESULT_a')
    expect(answer.content[0]?.text).toContain('RESULT_b')
  })
  it("delivers a large meridian_parallel batch as one ordered aggregate file", async () => {
    const { send, runtime } = fixture()
    runtime.childEnv.AGY_FIXTURE_MCP_INLINE_LIMIT = "8000"
    const steps = await stepLog(runtime)
    const request = initial("BATCH_TOOL10")
    const first = await decode(await send(request))
    const calls = first.content.filter(block => block.type === "tool_use")
    expect(calls.map(call => call.input?.key)).toEqual(Array.from({ length: 10 }, (_, n) => `probe${n}`))
    const results = calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: largeResult(call.id!) }))
    expect(Buffer.byteLength(JSON.stringify(results))).toBeGreaterThan(190000)
    const response = await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [...results].reverse() }] })
    expect(response.status).toBe(200)
    const aggregate = JSON.parse((await decode(response)).content[0]!.text!) as { input: { key: string }; result: string }[]
    expect(aggregate.map(entry => entry.input.key)).toEqual(calls.map(call => String(call.input?.key)))
    expect(aggregate.map(entry => entry.result)).toEqual(calls.map(call => largeResult(call.id!)))
    expect(await steps()).toHaveLength(1)
  })
  for (const mode of ["PARALLEL10 FOLLOWUP_FILE", "BATCH_TOOL10"] as const) it(`rejects an over-attachment-cap live batch before staging or consuming any call (${mode})`, async () => {
    const { send, runtime } = fixture()
    runtime.maxAttachmentBytes = 120_000
    runtime.childEnv.AGY_FIXTURE_MCP_INLINE_LIMIT = "8000"
    const mcp = await mcpLog(runtime)
    const request = initial(mode)
    const first = await decode(await send(request))
    const calls = first.content.filter(block => block.type === "tool_use")
    expect(calls).toHaveLength(10)
    const run = [...runtime.runs.values()][0]!
    const results = calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: largeResult(call.id!) }))
    const extra = mode.startsWith("PARALLEL10") ? [{ type: "text", text: "FOLLOWUP_CAP\n" + "rule\n".repeat(4000) }] : []
    const refused = await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [...results, ...extra] }] })
    expect(refused.status).toBe(413)
    expect(await refused.text()).toContain("Conversation attachments exceed")
    await run.settled
    expect((await mcp()).filter(entry => entry.result)).toEqual([])
    for (const call of calls) expect(runtime.hasConsumedTool(call.id!)).toBe(false)
    expect(runtime.toolOwners.size).toBe(0)
  })
  it("continues a large live-accepted batch across warm reuse, default cold replay, split replay, and chunked history", async () => {
    const warm = fixture({ reuseConversations: true })
    warm.runtime.childEnv.AGY_FIXTURE_MCP_INLINE_LIMIT = "8000"
    const warmSteps = await stepLog(warm.runtime)
    const request = initial("PARALLEL10")
    const first = await decode(await warm.send(request))
    const calls = first.content.filter(block => block.type === "tool_use")
    expect(calls).toHaveLength(10)
    const results = calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: largeResult(call.id!) }))
    expect(Buffer.byteLength(JSON.stringify(results))).toBeGreaterThan(190000)
    const turn1Messages = [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: results }]
    const answer1 = await decode(await warm.send({ ...request, messages: turn1Messages }))
    expect(answer1.stop_reason).toBe("end_turn")
    const completed = [...turn1Messages, { role: "assistant", content: answer1.content }]

    // Warm next turn on the same live process sends only the tiny delta on stdin.
    const warmTurn2 = await warm.send({ ...request, messages: [...completed, { role: "user", content: "SKIP_TOOLS WARM_NEXT" }] })
    expect(warmTurn2.status).toBe(200)
    expect(warm.runtime.reused).toBe(1)
    const warmFrames = await warmSteps()
    expect(warmFrames).toHaveLength(2)
    expect(warmFrames[1]!.pid).toBe(warmFrames[0]!.pid)
    expect(warmFrames[1]!.prompt).toContain("WARM_NEXT")
    expect(Buffer.byteLength(warmFrames[1]!.prompt)).toBeLessThan(20_000)

    const balancedPairs = (messages: Array<{ role: string; content: unknown }>) => {
      const open = new Set<string>()
      for (const message of messages) if (Array.isArray(message.content)) for (const block of message.content as Array<{ type: string; id?: string; tool_use_id?: string }>) {
        if (block.type === "tool_use") open.add(block.id!)
        if (block.type === "tool_result") expect(open.delete(block.tool_use_id!)).toBe(true)
      }
      expect(open.size).toBe(0)
    }

    // Default cold replay after the warm process is gone fits in one bounded step with intact pairs.
    const cold = fixture()
    const coldSteps = await stepLog(cold.runtime)
    const coldTurn2 = await cold.send({ ...request, messages: [...completed, { role: "user", content: "SKIP_TOOLS COLD_NEXT" }] })
    expect(coldTurn2.status).toBe(200)
    const coldFrames = await coldSteps()
    expect(coldFrames).toHaveLength(1)
    expect(Buffer.byteLength(coldFrames[0]!.prompt)).toBeLessThanOrEqual(190000)
    expect(coldFrames[0]!.prompt).toContain("COLD_NEXT")
    balancedPairs(JSON.parse(coldFrames[0]!.prompt.split("Client conversation:\n").at(-1)!))

    // Opt-in chunked cold replay shortens the oversized completed historical unit instead of rejecting it.
    const previousChunked = process.env.MERIDIAN_AGY_CHUNKED_HISTORY
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    try {
      const chunked = fixture()
      const chunkedSteps = await stepLog(chunked.runtime)
      const chunkedTurn2 = await chunked.send({ ...request, messages: [...completed, { role: "user", content: "SKIP_TOOLS CHUNKED_NEXT" }] })
      expect(chunkedTurn2.status).toBe(200)
      const frames = await chunkedSteps()
      expect(frames.length).toBeGreaterThanOrEqual(2)
      for (const loading of frames.slice(0, -1)) {
        expect(loading.prompt).toStartWith("History loading step.")
        expect(Buffer.byteLength(loading.prompt)).toBeLessThanOrEqual(180000)
        balancedPairs(JSON.parse(loading.prompt.split("Client conversation:\n").at(-1)!))
      }
      expect(frames[0]!.prompt).toContain(`HEAD_${calls[0]!.id}`)
      expect(frames[0]!.prompt).toContain(`TAIL_${calls[0]!.id}`)
      expect(frames.at(-1)!.prompt).toContain("CHUNKED_NEXT")
    } finally {
      if (previousChunked === undefined) delete process.env.MERIDIAN_AGY_CHUNKED_HISTORY
      else process.env.MERIDIAN_AGY_CHUNKED_HISTORY = previousChunked
    }

    // Default lossless split when Turn 2 itself is oversized after the large historical batch.
    const split = fixture()
    const splitSteps = await stepLog(split.runtime)
    const oversizedNext = "SKIP_TOOLS SPLIT_HEAD " + "x".repeat(400_000) + " SPLIT_TAIL"
    const splitTurn2 = await split.send({ ...request, messages: [...completed, { role: "user", content: oversizedNext }] })
    expect(splitTurn2.status).toBe(200)
    const splitFrames = await splitSteps()
    expect(splitFrames.length).toBeGreaterThanOrEqual(3)
    expect(splitFrames[0]!.prompt).toStartWith("History loading step.")
    balancedPairs(JSON.parse(splitFrames[0]!.prompt.split("Client conversation:\n").at(-1)!))
    expect(splitFrames.at(-1)!.prompt).toContain("SPLIT_TAIL")
  })
  it("emits complete SSE blocks, usage, and stop events", async () => {
    const { send } = fixture()
    const response = await send({ ...initial("TWO_MODEL_CALLS"), tools: [], stream: true })
    const events = (await response.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
    expect(events.map(e => e.type)).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_stop", "message_delta", "message_stop"])
    expect(events[2].delta.text).toBe("READY")
    // The latest of two model calls, not their sum.
    expect(events[4].usage).toEqual({ input_tokens: 120, output_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 })
  })
  it("does not report denied actions as a successful response", async () => {
    const { send } = fixture()
    expect((await send({ ...initial("DENIED"), tools: [] })).status).toBe(502)
    const response = await send({ ...initial("DENIED"), tools: [], stream: true })
    expect(response.status).toBe(502)
    expect(response.headers.get("content-type")).not.toContain("text/event-stream")
    expect(await response.text()).not.toContain("event: message_stop")
  })
  it("bounds pending tool lifetime and recovers completed history without repeating a call", async () => {
    const { send, runtime } = fixture({ pendingToolTimeoutMs: 40, idleConversationMs: 3000 })
    const request = initial()
    const first = await decode(await send(request))
    const run = [...runtime.runs.values()][0]!
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([run.settled, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Completed-conversation retention extended the pending-tool deadline")), 1000)
      })])
    } finally { clearTimeout(timer) }
    expect(runtime.runs.size).toBe(0)
    const response = await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0]!.id, content: "late" }] }] })
    expect(response.status).toBe(200)
    expect((await decode(response)).content).toEqual([{ type: "text", text: "late" }])
  })
  it("reclaims idle tools under pressure and replays their completed result", async () => {
    const { send, server, runtime } = fixture({ maxConcurrent: 1 })
    const request = initial()
    const first = await decode(await send(request))
    const idle = [...runtime.runs.values()][0]!
    expect((await send({ ...initial(), tools: [] })).status).toBe(200)
    await idle.settled
    expect(runtime.reclaimed).toBe(1)
    expect(runtime.failed).toBe(0)
    expect(runtime.toolOwners.size).toBe(0)
    const response = await send({ ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0]!.id, content: "reclaimed" }] }] })
    expect((await decode(response)).content).toEqual([{ type: "text", text: "reclaimed" }])
    server.beginDrain?.()
    expect((await send(initial())).status).toBe(503)
    await runtime.close()
    expect(runtime.runs.size).toBe(0)
  })
  it("recovers a completed client tool after the original backend shuts down", async () => {
    const original = fixture()
    const request = initial()
    const first = await decode(await original.send(request))
    await original.server.closeBackend()
    const replacement = fixture()
    const continuation = { ...request, messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0]!.id, content: "after-restart", is_error: true }] }] }
    const response = await replacement.send(continuation)
    expect(response.status).toBe(200)
    expect((await decode(response)).content).toEqual([{ type: "text", text: "FAILED:after-restart" }])
    expect((await replacement.send(continuation)).headers.get("x-meridian-response-replayed")).toBe("true")
    expect((await replacement.send({ ...request, messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "unknown", content: "orphan" }] }] })).status).toBe(400)
  })
  it("replays a large completed result batch without its live owner", async () => {
    const { send, runtime } = fixture()
    const steps = await stepLog(runtime)
    const request = initial("PARALLEL10")
    const calls = Array.from({ length: 10 }, (_, n) => ({ type: "tool_use", id: `toolu_lost_${n}`, name: "lookup", input: { key: `probe${n}` } }))
    const results = calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: largeResult(call.id) }))
    const response = await send({ ...request, messages: [...request.messages, { role: "assistant", content: calls }, { role: "user", content: results }] })
    expect(response.status).toBe(200)
    const answer = await decode(response)
    expect(answer.stop_reason).toBe("end_turn")
    expect(answer.content.some(block => block.type === "tool_use")).toBe(false)
    const frames = await steps()
    expect(frames).toHaveLength(1)
    const prompt = frames[0]!.prompt
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(190000)
    expect(prompt).toContain("PARALLEL10")
    const history = JSON.parse(prompt.split("Client conversation:\n").at(-1)!) as { role: string; content: { type: string; id?: string; tool_use_id?: string }[] }[]
    const replayed = (type: string, key: "id" | "tool_use_id") => history.flatMap(message => Array.isArray(message.content) ? message.content.filter(block => block.type === type).map(block => block[key]) : [])
    expect(replayed("tool_use", "id")).toEqual(calls.map(call => call.id))
    expect(replayed("tool_result", "tool_use_id")).toEqual(calls.map(call => call.id))
    for (const call of calls) {
      expect(prompt).toContain(`HEAD_${call.id}`)
      expect(prompt).toContain(`TAIL_${call.id}`)
    }
  })
  it("claims a recovered result before preflight and releases the claim on refusal", async () => {
    const { send, runtime } = fixture()
    const request = { ...initial(), messages: [
      { role: "user", content: "Use the completed lookup" },
      { role: "assistant", content: [{ type: "tool_use", id: "previous-process", name: "lookup", input: { key: "probe" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "previous-process", content: "recovered" }] },
    ] }
    const first = send(request)
    await new Promise(resolve => setTimeout(resolve, 5))
    expect((await send(request)).status).toBe(409)
    expect((await decode(await first)).content).toEqual([{ type: "text", text: "recovered" }])
    expect(runtime.recoveringTools.size).toBe(0)
    const failed = { ...request, model: "unknown", messages: request.messages.map(m => ({ ...m, content: typeof m.content === "string" ? m.content : m.content.map(b => ({ ...b, ...("id" in b ? { id: "unconsumed" } : { tool_use_id: "unconsumed" }) })) })) }
    expect((await send(failed)).status).toBe(400)
    expect(runtime.recoveringTools.size).toBe(0)
    expect(runtime.hasConsumedTool("unconsumed")).toBe(false)
    expect((await send({ ...failed, model: request.model })).status).toBe(200)
  })
  it("reserves reclaimed capacity before concurrent admission and never evicts active responses", async () => {
    const { send, runtime } = fixture({ maxConcurrent: 1 })
    await send(initial())
    const active = send({ ...initial("HANG"), tools: [] })
    await new Promise(resolve => setTimeout(resolve, 5))
    const refused = await send({ ...initial(), tools: [] })
    expect(refused.status).toBe(429)
    expect(refused.headers.get("retry-after")).toBe("5")
    const deadline = Date.now() + 3000
    while (![...runtime.runs.values()].some(run => run.child?.pid)) {
      if (Date.now() > deadline) throw new Error("Active fixture process did not start")
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect((await send({ ...initial(), tools: [] })).status).toBe(429)
    expect(runtime.reclaimed).toBe(1)
    await runtime.close()
    expect([502, 503]).toContain((await active).status)
    expect(runtime.runs.size).toBe(0)
    expect(runtime.preparing).toBe(0)
  })
  it("times out a stalled CLI and releases its process", async () => {
    const { send, runtime } = fixture({ turnTimeoutMs: 100 })
    const response = await send({ ...initial("HANG"), tools: [] })
    expect(response.status).toBe(504)
    await Promise.all([...runtime.runs.values()].map(run => run.settled))
    expect(runtime.runs.size).toBe(0)
  })
  it("rejects malformed CLI output instead of emitting success", async () => {
    const { send } = fixture()
    expect((await send({ ...initial("MALFORMED"), tools: [] })).status).toBe(502)
  })
  it("requires the explicit tool-bridge opt-in", async () => {
    const { send, runtime } = fixture({ allowToolBridge: false })
    expect((await send(initial())).status).toBe(400)
    expect(runtime.runs.size).toBe(0)
  })
  it("refuses an API-key provider instead of silently bypassing the account", async () => {
    const { server, runtime } = fixture()
    runtime.childEnv.AGY_FIXTURE_API = "1"
    const response = await server.app.fetch(new Request("http://local/health"))
    expect(response.status).toBe(503)
    expect(await response.text()).toContain("default account authentication")
    expect(runtime.runs.size).toBe(0)
  })
  it("recovers an embedded server after account configuration is corrected", async () => {
    const { send, runtime } = fixture()
    runtime.childEnv.AGY_FIXTURE_API = "1"
    expect((await send({ ...initial(), tools: [] })).status).toBe(503)
    delete runtime.childEnv.AGY_FIXTURE_API
    expect((await send({ ...initial(), tools: [] })).status).toBe(200)
  })
  it("cancels the subprocess when a streaming reader disconnects", async () => {
    const { send, runtime } = fixture()
    const previousHold = process.env.MERIDIAN_AGY_STREAM_HOLD_MS
    process.env.MERIDIAN_AGY_STREAM_HOLD_MS = "0" // HANG never produces an event; test the committed stream
    let response: Response
    try { response = await send({ ...initial("HANG"), tools: [], stream: true }) } finally {
      if (previousHold === undefined) delete process.env.MERIDIAN_AGY_STREAM_HOLD_MS
      else process.env.MERIDIAN_AGY_STREAM_HOLD_MS = previousHold
    }
    const run = [...runtime.runs.values()][0]!
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    await run.settled
    expect(runtime.runs.size).toBe(0)
  })
  it("sends long conversation history on stdin instead of exceeding argv limits", async () => {
    const { send } = fixture()
    // Above Linux's 128 KiB single-argument limit, below the byte limit past which agy drops the end of a prompt.
    expect((await send({ ...initial("a".repeat(150000)), tools: [] })).status).toBe(200)
  })
  it("rejects an unsplittable current request agy would silently cut short with a 400 instead of answering from part of it", async () => {
    const { send } = fixture()
    // Structured output keeps the single-input policy, so the default split does not apply.
    const response = await send({ ...initial("a".repeat(200000)), tools: [], output_config: { format: { type: "json_schema", schema: { type: "object" } } } })
    expect(response.status).toBe(400)
    expect(JSON.stringify(await response.json())).toMatch(/prompt is too long/)
  })
  it("shrinks an old tool result of a replayed history to fit agy's input limit and keeps the newest result intact", async () => {
    const { send } = fixture()
    const newest = "NEWEST_RESULT_" + "n".repeat(60000)
    const use = (id: string) => ({ role: "assistant", content: [{ type: "tool_use", id, name: "lookup", input: { key: id } }] })
    const result = (id: string, content: string) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] })
    const messages = [{ role: "user", content: "Get receipt" }, use("call_old"), result("call_old", "OLD_RESULT_" + "o".repeat(150000)), { role: "assistant", content: "Done." }, { role: "user", content: "Now read the new file" }, use("call_new"), result("call_new", newest)]
    const response = await send({ ...initial(), messages })
    expect(response.status).toBe(200)
    expect((await decode(response)).content[0]!.text).toBe(newest)
  })
  it("honors Meridian API keys while keeping health probes public", async () => {
    const previous = process.env.MERIDIAN_API_KEY
    process.env.MERIDIAN_API_KEY = "fixture-access"
    try {
      const { server, send } = fixture()
      expect((await send(initial())).status).toBe(401)
      expect((await server.app.fetch(new Request("http://local/health"))).status).toBe(200)
      expect((await server.app.fetch(new Request("http://local/v1/models", { headers: { authorization: "Bearer fixture-access" } }))).status).toBe(200)
    } finally {
      if (previous === undefined) delete process.env.MERIDIAN_API_KEY
      else process.env.MERIDIAN_API_KEY = previous
    }
  })
  it("refuses unverified CLI upgrades and changed provider settings before a fresh process", async () => {
    const { send, runtime } = fixture()
    expect((await send({ ...initial(), tools: [] })).status).toBe(200)
    runtime.childEnv.AGY_FIXTURE_API = "1"
    expect((await send({ ...initial(), tools: [] })).status).toBe(503)
    delete runtime.childEnv.AGY_FIXTURE_API
    runtime.childEnv.AGY_FIXTURE_VERSION = "2.0.0"
    const response = await send({ ...initial(), tools: [] })
    expect(response.status).toBe(503)
    expect(await response.text()).toContain("Unsupported agy version")
  })
  it("classifies quota refusals consistently for JSON and SSE", async () => {
    const { send } = fixture()
    const response = await send({ ...initial("RATE_LIMIT"), tools: [] })
    expect(response.status).toBe(429)
    expect(response.headers.get("retry-after")).toBe("45")
    // A refusal before any content returns the real status, so gateways can fail over.
    const held = await send({ ...initial("RATE_LIMIT"), tools: [], stream: true })
    expect(held.status).toBe(429)
    expect(held.headers.get("retry-after")).toBe("45")
    expect(await held.text()).not.toContain("event: message_stop")
    // With the hold disabled the refusal stays inside the committed stream, as before.
    const previousHold = process.env.MERIDIAN_AGY_STREAM_HOLD_MS
    process.env.MERIDIAN_AGY_STREAM_HOLD_MS = "0"
    try {
      const committed = await send({ ...initial("RATE_LIMIT"), tools: [], stream: true })
      expect(committed.status).toBe(200)
      const stream = await committed.text()
      expect(stream).toContain('"retry_after":45')
      expect(stream).not.toContain("event: message_stop")
    } finally {
      if (previousHold === undefined) delete process.env.MERIDIAN_AGY_STREAM_HOLD_MS
      else process.env.MERIDIAN_AGY_STREAM_HOLD_MS = previousHold
    }
  })
  it("commits the stream at agy's first event and still reports later failures in-stream", async () => {
    const { send } = fixture()
    const ok = await send({ ...initial(), tools: [], stream: true })
    expect(ok.status).toBe(200)
    expect(ok.headers.get("content-type")).toContain("text/event-stream")
    expect(await ok.text()).toContain("event: message_stop")
    const late = await send({ ...initial("BAD_EXIT"), tools: [], stream: true })
    expect(late.status).toBe(200)
    const sse = await late.text()
    expect(sse).toContain("event: content_block_start")
    expect(sse).toContain("event: error")
    expect(sse).not.toContain("event: message_stop")
  })
  it("does not commit success before a clean CLI exit", async () => {
    // Observe a bad exit independently of the short deadline used for a
    // deliberately lingering process; process startup can exceed 200 ms on CI.
    const badExit = fixture({ turnTimeoutMs: 2_000 })
    expect((await badExit.send({ ...initial("BAD_EXIT"), tools: [] })).status).toBe(502)
    const linger = fixture({ turnTimeoutMs: 200 })
    expect((await linger.send({ ...initial("LINGER"), tools: [] })).status).toBe(504)
  })
  it("bounds simultaneous preflight admission and cancels initialization on shutdown", async () => {
    const { send, runtime } = fixture({ maxConcurrent: 1 })
    const first = send({ ...initial("HANG"), tools: [] })
    await new Promise(resolve => setTimeout(resolve, 5))
    expect((await send(initial())).status).toBe(429)
    await runtime.close()
    expect((await first).status).toBe(503)
    expect(runtime.preparing).toBe(0)
    expect(runtime.runs.size).toBe(0)
  })
  it("exposes real CLI quota groups separately from observed tokens", async () => {
    const { server, send, runtime } = fixture()
    await send({ ...initial(), tools: [] })
    await runtime.accountQuota()
    const response = await server.app.fetch(new Request("http://local/providers/status"))
    const body = await response.json() as { providers: Array<{ id: string; activity?: { requests: number }; accounts: Array<{ windows: Array<{ utilization: number; group: string }> }> }> }
    const provider = body.providers.find(p => p.id === "antigravity")!
    expect(provider.activity?.requests).toBe(1)
    expect(provider.accounts[0]!.windows[0]).toMatchObject({ group: "Gemini Models", utilization: 0.25 })
    const page = await server.app.fetch(new Request("http://local/providers/view?provider=antigravity"))
    expect(await page.text()).toContain('data-provider-card="antigravity"')
  })

  it("serves the favicon its provider page links", async () => {
    const { server } = fixture()
    const response = await server.app.fetch(new Request("http://local/telemetry/icon.svg"))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/svg+xml")
    expect(await response.text()).toContain("<svg")
  })

  it("runs the generated policy and permits only declared client MCP calls", async () => {
    const { send } = fixture()
    const response = await send(initial("POLICY_PROBE"))
    expect(response.status).toBe(200)
    expect((await decode(response)).stop_reason).toBe("tool_use")
  })

  it("bounds activity to the past hour independently of the request-history ring", () => {
    const { runtime } = fixture()
    const base = { requestId: "activity", durationMs: 1, model: "fixture", status: 200, inputTokens: 2, outputTokens: 3, cacheReadTokens: 0 }
    runtime.record({ ...base, timestamp: Date.now() - 7200000 })
    for (let n = 0; n < 600; n++) runtime.record({ ...base, timestamp: Date.now() })
    expect(runtime.requests.length).toBe(500)
    expect(runtime.activity()).toMatchObject({requests:600,inputTokens:1200,outputTokens:1800})
    expect(runtime.totals.requests).toBe(601)
  })

  it("does not deliver a second client tool when the CLI retries its MCP request", async () => {
    const { send } = fixture()
    const request = initial("RPC_RETRY")
    const first = await decode(await send(request))
    const call = first.content.find(b => b.type === 'tool_use')!
    const answer = await decode(await send({...request,messages:[...request.messages,{role:'assistant',content:first.content},{role:'user',content:[{type:'tool_result',tool_use_id:call.id,content:'once'}]}]}))
    expect(answer.stop_reason).toBe('end_turn')
    expect(answer.content[0]?.text).toBe('once|once')
  })

  it("returns provider navigation without waiting for CLI quota and joins its probes on close", async () => {
    const { server, runtime } = fixture()
    const before = Date.now()
    const response = await server.app.fetch(new Request('http://local/providers/status'))
    expect(response.status).toBe(200)
    expect(Date.now() - before).toBeLessThan(500)
    await runtime.close()
    expect(runtime.runs.size).toBe(0)
  })

})


describe("Antigravity thinking-budget client compatibility", () => {
  it("uses official effort in JSON/SSE and preserves tool continuation", async () => {
    const { send, runtime } = fixture({ adaptThinkingBudgets: true, reuseConversations: true })
    const request = { ...initial("EFFORT_PROBE"), model: "gemini-fixture-low", thinking: { type: "enabled", budget_tokens: 16384 } }
    const first = await send(request)
    expect(first.status).toBe(200)
    expect(first.headers.get("x-meridian-thinking-budgets")).toBe("approximate-effort")
    expect(first.headers.get("x-meridian-effective-model")).toBe("gemini-fixture-high")
    expect(first.headers.get("x-meridian-effective-effort")).toBe("high")
    const answer = await decode(first)
    expect(answer.stop_reason).toBe("tool_use")
    const call = answer.content.find(block => block.type === "tool_use")!
    const continuation = await send({ ...request, stream: true, messages: [...request.messages,
      { role: "assistant", content: answer.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "BUDGET_RECEIPT" }] },
    ] })
    expect(continuation.status).toBe(200)
    expect(continuation.headers.get("x-meridian-effective-model")).toBe("gemini-fixture-high")
    expect(await continuation.text()).toContain("BUDGET_RECEIPT")
    expect(runtime.requests.every(exchange => exchange.model === "gemini-fixture-high")).toBe(true)
    expect(runtime.runs.size).toBe(1)
  })
  it("does not spawn a model for disabled adaptation or missing account variants", async () => {
    const request = { ...initial(), model: "gemini-missing-low", thinking: { type: "enabled", budget_tokens: 8192 } }
    const strict = fixture({ adaptThinkingBudgets: false })
    expect((await strict.send(request)).status).toBe(400)
    expect(strict.runtime.runs.size).toBe(0)
    const enabled = fixture({ adaptThinkingBudgets: true })
    expect((await enabled.send(request)).status).toBe(400)
    expect(enabled.runtime.runs.size).toBe(0)
    const count = await enabled.server.app.fetch(new Request("http://local/v1/messages/count_tokens", { method: "POST", body: JSON.stringify(request) }))
    expect(count.status).toBe(200)
    expect(count.headers.get("x-meridian-token-count")).toBe("estimate")
  })
})


describe("Antigravity client plugin context changes", () => {
  for (const change of ["instructions", "catalog"] as const) it(`replays completed results with changed ${change} after joining the old owner`, async () => {
    const { send, runtime } = fixture({ reuseConversations: true })
    const request = initial()
    const first = await decode(await send(request))
    const old = [...runtime.runs.values()][0]!
    const id = first.content.find(block => block.type === "tool_use")!.id!
    const updated = { ...request, ...(change === "instructions" ? { system: "Updated by a client extension" } : { tools: [] }), messages: [...request.messages,
      { role: "assistant", content: first.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "PLUGIN_RECEIPT", is_error: true }] },
    ] }
    const response = await send(updated)
    expect(response.status).toBe(200)
    expect((await decode(response)).content[0]?.text).toBe("FAILED:PLUGIN_RECEIPT")
    expect(runtime.runs.has(old.id)).toBe(false)
    expect(old.child?.exitCode !== null || old.child?.signalCode !== null).toBe(true)
    expect(runtime.requests.at(0)?.continuation).toBe("client-context-replay")
    expect(runtime.hasConsumedTool(id)).toBe(true)
    expect((await send(updated)).headers.get("x-meridian-response-replayed")).toBe("true")
  })
  it("claims a plugin replay before asynchronous teardown and releases the claim on preflight failure", async () => {
    const { send, runtime } = fixture({ reuseConversations: true })
    const request = initial()
    const first = await decode(await send(request))
    const id = first.content.find(block => block.type === "tool_use")!.id!
    const updated = { ...request, system: "New context", messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ONCE" }] }] }
    const original = runtime.verifyAccount.bind(runtime)
    let release!: () => void
    let entered!: () => void
    const barrier = new Promise<void>(resolve => { release = resolve })
    const ready = new Promise<void>(resolve => { entered = resolve })
    runtime.verifyAccount = async () => { entered(); await barrier; throw new Error("fixture preflight unavailable") }
    const pending = send(updated)
    try {
      await ready
      expect(runtime.recoveringTools.has(id)).toBe(true)
      expect((await send(updated)).status).toBe(409)
    } finally { release() }
    expect((await pending).status).toBe(503)
    expect(runtime.recoveringTools.has(id)).toBe(false)
    expect(runtime.hasConsumedTool(id)).toBe(false)
    runtime.verifyAccount = original
    expect((await decode(await send(updated))).content[0]?.text).toBe("ONCE")
    expect((await send(updated)).headers.get("x-meridian-response-replayed")).toBe("true")
  })
  it("rejects retargeted execution controls but replays complete edited history with refreshed plugin context", async () => {
    const { send, runtime } = fixture()
    const request = initial()
    const first = await decode(await send(request))
    const updated = { ...request, system: "New context", messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0]!.id, content: "receipt" }] }] }
    expect((await send({ ...updated, model: "fixture-model-high" })).status).toBe(409)
    expect((await send({ ...updated, max_tokens: 200 })).status).toBe(409)
    expect((await send({ ...updated, meridian_session_key: "other-session" })).status).toBe(409)
    expect(runtime.runs.size).toBe(1)
    const old = [...runtime.runs.values()][0]!
    const edited = { ...updated, messages: [{ role: "user", content: "Edited history" }, ...updated.messages.slice(1)] }
    expect((await send(edited)).status).toBe(200)
    await old.settled
    expect(runtime.runs.has(old.id)).toBe(false)
    expect(runtime.requests[0]?.continuation).toBe("history-replay")
  })
})


describe("Antigravity interrupted tool-result continuations", () => {
  it("replays an exact cancelled continuation after join without relaxing identity or successful duplicate protection", async () => {
    const { send, runtime } = fixture()
    const request = initial()
    const first = await decode(await send(request))
    const id = first.content.find(block => block.type === "tool_use")!.id!
    const continuation = { ...request, stream: true, messages: [...request.messages,
      { role: "assistant", content: first.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "COMPLETED_ONCE" }] },
    ] }
    const response = await send(continuation)
    const reader = response.body!.getReader()
    expect((await reader.read()).done).toBe(false)
    await reader.cancel()
    const parsed = parseAgRequest(continuation)
    for (let attempt = 0; attempt < 100 && !runtime.canRetryContinuation(parsed); attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    expect(runtime.canRetryContinuation(parsed)).toBe(true)
    expect(runtime.runs.size).toBe(0)
    expect(runtime.hasConsumedTool(id)).toBe(true)
    for (const changed of [{ system: "Changed" }, { max_tokens: 200 }, { model: "fixture-model-high" }, { meridian_session_key: "other" }, { tool_choice: { type: "none" } }]) {
      expect((await send({ ...continuation, ...changed })).status).toBe(409)
    }
    const verify = runtime.verifyAccount.bind(runtime)
    runtime.verifyAccount = async () => { throw new Error("temporary preflight failure") }
    expect((await send(continuation)).status).toBe(503)
    expect(runtime.canRetryContinuation(parsed)).toBe(true)
    runtime.verifyAccount = verify
    const retry = await send({ ...continuation, stream: false })
    expect(retry.status).toBe(200)
    expect((await decode(retry)).content[0]?.text).toBe("COMPLETED_ONCE")
    expect(runtime.canRetryContinuation(parsed)).toBe(false)
    const saved = await send({ ...continuation, stream: false })
    expect(saved.headers.get("x-meridian-response-replayed")).toBe("true")
    expect((await decode(saved)).content[0]?.text).toBe("COMPLETED_ONCE")
  })
  it("waits for cancellation cleanup and admits only one simultaneous exact retry", async () => {
    const { send, runtime } = fixture()
    const request = { ...initial(), messages: [
      { role: "user", content: "lookup" },
      { role: "assistant", content: [{ type: "tool_use", id: "completed", name: "lookup", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "completed", content: "once" }] },
    ] }
    runtime.rememberConsumedTool("completed")
    let release!: () => void
    const cleanup = new Promise<void>(resolve => { release = resolve })
    const joining = runtime.recordInterruptedAfterJoin(parseAgRequest(request), cleanup)
    const first = send(request), second = send(request)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(runtime.preparing).toBe(0)
    expect(runtime.runs.size).toBe(0)
    release()
    await joining
    const responses = await Promise.all([first, second])
    expect(responses.map(response => response.status).sort()).toEqual([200, 409])
    const success = responses.find(response => response.status === 200)!
    expect((await decode(success)).content[0]?.text).toBe("once")
  })
  it("does not replay an interrupted response once another client tool was emitted", async () => {
    const { send, runtime } = fixture()
    const request = initial("NEXT_TOOL")
    const first = await decode(await send(request))
    const continuation = { ...request, stream: true, messages: [...request.messages,
      { role: "assistant", content: first.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: first.content.find(block => block.type === "tool_use")!.id, content: "once" }] },
    ] }
    const response = await send(continuation)
    const reader = response.body!.getReader()
    let wire = ""
    while (!wire.includes('"type":"tool_use"')) {
      const next = await reader.read()
      expect(next.done).toBe(false)
      wire += new TextDecoder().decode(next.value)
    }
    await reader.cancel()
    await Promise.all([...runtime.runs.values()].map(async run => { run.abort(new Error("fixture cleanup")); await run.settled }))
    expect(runtime.canRetryContinuation(parseAgRequest(continuation))).toBe(false)
    expect((await send(continuation)).status).toBe(409)
  })
  it("does not make cancelled native-capability requests replayable", () => {
    for (const options of [{ allowNativeBrowser: true }, { allowNativeSubagents: true }]) {
      const { runtime } = fixture(options)
      const request = parseAgRequest(initial())
      runtime.rememberInterruptedContinuation(request)
      expect(runtime.canRetryContinuation(request)).toBe(false)
    }
  })
})


describe.skipIf(process.platform === "win32")("Antigravity identified tool delivery", () => {
  it("replays the same tool batch without generation, then rejects replay after its results arrive", async () => {
    const { send, runtime } = fixture()
    const request = { ...initial("PARALLEL2"), meridian_request_id: "tool-delivery" }
    const first = await decode(await send(request))
    const metrics = runtime.requests.length
    const second = await send(request)
    expect(second.headers.get("x-meridian-response-replayed")).toBe("true")
    expect(await decode(second)).toEqual(first)
    expect(runtime.requests.length).toBe(metrics)
    expect((await send({ ...request, max_tokens: 200 })).status).toBe(409)
    const calls = first.content.filter(block => block.type === "tool_use")
    expect(calls).toHaveLength(2)
    const followup = { ...request, meridian_request_id: "after-tools", messages: [...request.messages, { role: "assistant", content: first.content }, { role: "user", content: calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: "ONCE" })) }] }
    expect((await decode(await send(followup))).content[0]?.text).toBe("ONCE|ONCE")
    expect((await send(request)).status).toBe(409)
    expect((await send(followup)).headers.get("x-meridian-response-replayed")).toBe("true")
  })
  it("cache-only recovery never generates on a miss and preserves normal identity checks", async () => {
    const { send, runtime, server } = fixture()
    const request = { ...initial(), meridian_request_id: "cache-only" }
    const recover = (body: object, headers = { "x-meridian-replay-only": "true" }) => server.app.fetch(new Request("http://local/v1/messages", { method: "POST", headers, body: JSON.stringify(body) }))
    expect((await recover(request)).status).toBe(404)
    expect(runtime.requests).toHaveLength(0)
    expect((await recover(initial())).status).toBe(400)
    expect((await recover(request, { "x-meridian-replay-only": "false" })).status).toBe(400)
    const original = await decode(await send(request))
    const count = runtime.requests.length
    const saved = await recover(request)
    expect(saved.headers.get("x-meridian-response-replayed")).toBe("true")
    expect(await decode(saved)).toEqual(original)
    expect((await recover({ ...request, max_tokens: 200 })).status).toBe(409)
    expect(runtime.requests).toHaveLength(count)
  })
  it("coalesces concurrent identified requests and does not cancel the owner when a waiter disconnects", async () => {
    const { send, runtime } = fixture()
    const request = { ...initial(), meridian_request_id: "concurrent" }
    const verify = runtime.verifyAccount.bind(runtime)
    let entered!: () => void, release!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    const barrier = new Promise<void>(resolve => { release = resolve })
    runtime.verifyAccount = async () => { entered(); await barrier; return verify() }
    const first = send(request)
    await ready
    const controller = new AbortController()
    const cancelled = send(request, controller.signal)
    controller.abort()
    expect((await cancelled).status).toBe(499)
    expect((await send({ ...request, system: "different" })).status).toBe(409)
    const second = send(request)
    release()
    const [a, b] = await Promise.all([first, second])
    expect(a.status).toBe(200); expect(b.status).toBe(200)
    expect(await decode(a)).toEqual(await decode(b))
    expect(runtime.requests).toHaveLength(1)
  })
  it("saves the batch before partial SSE delivery and recovers after the original owner dies", async () => {
    const { send, runtime } = fixture()
    const request = { ...initial(), meridian_request_id: "partial", stream: true }
    const response = await send(request), reader = response.body!.getReader()
    let wire = ""
    while (!wire.includes('"type":"tool_use"')) {
      const next = await reader.read(); expect(next.done).toBe(false)
      wire += new TextDecoder().decode(next.value)
    }
    await reader.cancel()
    const original = [...runtime.runs.values()]
    for (const run of original) run.abort(new Error("fixture loss"))
    await Promise.all(original.map(run => run.settled))
    const replay = await send({ ...request, stream: false })
    expect(replay.headers.get("x-meridian-response-replayed")).toBe("true")
    const answer = await decode(replay)
    expect(wire).toContain(answer.id)
    const call = answer.content.find(block => block.type === "tool_use")!
    expect(wire).toContain(call.id!)
    const result = await send({ ...request, meridian_request_id: "after-partial", stream: false, messages: [...request.messages, { role: "assistant", content: answer.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "RECOVERED" }] }] })
    expect((await decode(result)).content[0]?.text).toBe("RECOVERED")
  })
  it("joins cancellation during telemetry before returning an identified tool retry", async () => {
    let entered!: () => void, release!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    const barrier = new Promise<void>(resolve => { release = resolve })
    const { send, runtime } = fixture({ maxConcurrent: 1, plugins: [{ name: "telemetry-barrier", onTelemetry: async () => { entered(); await barrier } }] })
    const request = { ...initial(), meridian_request_id: "cancel-during-observer", stream: true }
    const response = await send(request)
    await ready
    const run = [...runtime.runs.values()][0]!
    const stop = run.abort.bind(run)
    let cancellation: Error | undefined
    run.abort = error => { cancellation = error }
    await response.body!.cancel()
    let returned = false
    const retry = Promise.resolve(send({ ...request, stream: false })).then(result => { returned = true; return result })
    try {
      release()
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(cancellation).toBeInstanceOf(Error)
      expect(returned).toBe(false)
    } finally {
      release()
      stop(cancellation ?? new Error("fixture cleanup"))
      await run.settled
    }
    expect((await retry).headers.get("x-meridian-response-replayed")).toBe("true")
    expect(runtime.requests).toHaveLength(1)
  })
  it("rejects invalid identities and native grants before starting a CLI", async () => {
    const { send, runtime, server } = fixture()
    for (const id of ["", "bad id", "x".repeat(129), 123]) expect((await send({ ...initial(), meridian_request_id: id })).status).toBe(400)
    const conflict = await server.app.fetch(new Request("http://local/v1/messages", { method: "POST", headers: { "idempotency-key": "header" }, body: JSON.stringify({ ...initial(), meridian_request_id: "body" }) }))
    expect(conflict.status).toBe(400)
    expect(runtime.runs.size).toBe(0)
    const native = fixture({ allowNativeSubagents: true })
    expect((await native.send({ ...initial(), meridian_request_id: "native" })).status).toBe(400)
  })
  it("parses MERIDIAN_AGY_STREAM_HOLD_MS strictly and caps it at 90 seconds", () => {
    const previous = process.env.MERIDIAN_AGY_STREAM_HOLD_MS
    try {
      const cases: Array<[string | undefined, number]> = [
        [undefined, 45_000],
        ["", 45_000],
        ["   ", 45_000],
        ["0", 0],
        [" 0 ", 0],
        ["500", 500],
        [" 500 ", 500],
        ["90000", 90_000],
        ["120000", 90_000],
        ["-1", 45_000],
        ["1.5", 45_000],
        ["abc", 45_000],
        ["1e3", 45_000],
        ["999999999999999999999", 45_000],
      ]
      for (const [raw, expected] of cases) {
        if (raw === undefined) delete process.env.MERIDIAN_AGY_STREAM_HOLD_MS
        else process.env.MERIDIAN_AGY_STREAM_HOLD_MS = raw
        expect(agStreamHoldMs()).toBe(expected)
      }
    } finally {
      if (previous === undefined) delete process.env.MERIDIAN_AGY_STREAM_HOLD_MS
      else process.env.MERIDIAN_AGY_STREAM_HOLD_MS = previous
    }
  })
  it("holds streaming HTTP 200 across usage-only, discarded-prose, and pre-output validation failures", async () => {
    const { send } = fixture()
    const usageThen429 = await send({ ...initial("USAGE_THEN_RATE_LIMIT"), tools: [], stream: true })
    expect(usageThen429.status).toBe(429)
    expect(usageThen429.headers.get("retry-after")).toBe("45")
    expect(usageThen429.headers.get("content-type")).toContain("application/json")
    expect(await usageThen429.text()).not.toContain("event: message_stop")

    const forcedMissing = await send({ ...initial("SKIP_TOOLS"), tool_choice: { type: "any" }, stream: true })
    expect(forcedMissing.status).toBe(502)
    expect(forcedMissing.headers.get("content-type")).toContain("application/json")
    expect(await forcedMissing.text()).toContain("required tool call")

    const structuredStop = await send({
      ...initial(),
      tools: [],
      stream: true,
      stop_sequences: ["READY"],
      output_config: { format: { type: "json_schema", schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] } } },
    })
    expect(structuredStop.status).toBe(422)
    expect(structuredStop.headers.get("content-type")).toContain("application/json")

    const req1 = { ...initial("PARALLEL2"), tool_choice: { type: "auto", disable_parallel_tool_use: true } }
    const first = await decode(await send(req1))
    // Let the second concurrent MCP call enqueue before narrowing tool_choice on continuation.
    await new Promise(resolve => setTimeout(resolve, 100))
    const excludedTool = await send({
      ...req1,
      tool_choice: { type: "none" },
      stream: true,
      messages: [
        ...req1.messages,
        { role: "assistant", content: first.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0]!.id, content: "ok" }] },
      ],
    })
    expect(excludedTool.status).toBe(502)
    expect(excludedTool.headers.get("content-type")).toContain("application/json")
    expect(await excludedTool.text()).toContain("excluded by tool_choice")

    const req2 = { ...initial("PARALLEL2"), tools: [tool, { ...tool, name: "other" }], tool_choice: { type: "auto", disable_parallel_tool_use: true } }
    const firstNamed = await decode(await send(req2))
    await new Promise(resolve => setTimeout(resolve, 100))
    const mismatchedTool = await send({
      ...req2,
      tool_choice: { type: "tool", name: "other" },
      stream: true,
      messages: [
        ...req2.messages,
        { role: "assistant", content: firstNamed.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: firstNamed.content[0]!.id, content: "ok" }] },
      ],
    })
    expect(mismatchedTool.status).toBe(502)
    expect(mismatchedTool.headers.get("content-type")).toContain("application/json")
    expect(await mismatchedTool.text()).toContain("excluded by tool_choice")
  })
  it("commits valid empty streaming completions and enforces hold-timeout and abort lifecycles", async () => {
    const { send, runtime } = fixture()
    const empty = await send({ ...initial("EMPTY_SUCCESS"), tools: [], stream: true })
    expect(empty.status).toBe(200)
    expect(empty.headers.get("content-type")).toContain("text/event-stream")
    const emptySse = await empty.text()
    expect(emptySse).toContain("event: message_start")
    expect(emptySse).toContain("event: message_delta")
    expect(emptySse).toContain("event: message_stop")
    expect(emptySse).not.toContain("event: error")

    const previous = process.env.MERIDIAN_AGY_STREAM_HOLD_MS
    process.env.MERIDIAN_AGY_STREAM_HOLD_MS = "40"
    try {
      const slow = await send({ ...initial("SLOW_RATE_LIMIT"), tools: [], stream: true })
      expect(slow.status).toBe(200)
      expect(slow.headers.get("content-type")).toContain("text/event-stream")
      const slowSse = await slow.text()
      expect(slowSse).toContain("event: message_start")
      expect(slowSse).toContain("event: error")
      expect(slowSse).toContain('"retry_after":45')
      expect(slowSse).not.toContain("event: message_stop")

      const recordedBefore = runtime.requests.length
      const timedOut = await send({ ...initial("HANG"), tools: [], stream: true, meridian_request_id: "hold-timeout-cancel" })
      expect(timedOut.status).toBe(200)
      const timedOutRun = [...runtime.runs.values()][0]!
      const reader = timedOut.body!.getReader()
      const firstChunk = new TextDecoder().decode((await reader.read()).value)
      expect(firstChunk).toContain("event: message_start")
      await reader.cancel()
      await timedOutRun.settled
      for (let i = 0; i < 40 && runtime.requests.length === recordedBefore; i++) await new Promise(resolve => setTimeout(resolve, 10))
      await new Promise(resolve => setTimeout(resolve, 15))
      expect(runtime.runs.size).toBe(0)
      const retry = await send({ ...initial(), tools: [], meridian_request_id: "hold-timeout-cancel" })
      expect(retry.status).toBe(200)
    } finally {
      if (previous === undefined) delete process.env.MERIDIAN_AGY_STREAM_HOLD_MS
      else process.env.MERIDIAN_AGY_STREAM_HOLD_MS = previous
    }

    const abortRecordedBefore = runtime.requests.length
    const controller = new AbortController()
    const abortedPromise = send({ ...initial("HANG"), tools: [], stream: true, meridian_request_id: "abort-during-hold" }, controller.signal)
    for (let i = 0; i < 40 && runtime.runs.size === 0; i++) await new Promise(resolve => setTimeout(resolve, 10))
    const abortRun = [...runtime.runs.values()][0]!
    controller.abort()
    const aborted = await abortedPromise
    expect(aborted.status).toBe(499)
    await abortRun.settled
    for (let i = 0; i < 40 && runtime.requests.length === abortRecordedBefore; i++) await new Promise(resolve => setTimeout(resolve, 10))
    await new Promise(resolve => setTimeout(resolve, 15))
    expect(runtime.runs.size).toBe(0)
    const afterAbort = await send({ ...initial(), tools: [], meridian_request_id: "abort-during-hold" })
    expect(afterAbort.status).toBe(200)
  })
  it("preserves non-200 status and retry-after on streaming OpenAI endpoints", async () => {
    const { server } = fixture()
    const chatRes = await server.app.fetch(new Request("http://local/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "fixture-model", stream: true, messages: [{ role: "user", content: "RATE_LIMIT" }] }),
    }))
    expect(chatRes.status).toBe(429)
    expect(chatRes.headers.get("retry-after")).toBe("45")
    expect(chatRes.headers.get("content-type")).toContain("application/json")

    const respRes = await server.app.fetch(new Request("http://local/v1/responses", {
      method: "POST",
      body: JSON.stringify({ model: "fixture-model", stream: true, input: "RATE_LIMIT" }),
    }))
    expect(respRes.status).toBe(429)
    expect(respRes.headers.get("retry-after")).toBe("45")
    expect(respRes.headers.get("content-type")).toContain("application/json")
  })
})

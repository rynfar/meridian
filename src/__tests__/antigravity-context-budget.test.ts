import { afterEach, describe, expect, it } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { AntigravityRuntime } from "../proxy/backends/antigravityRuntime"
import { createAntigravityServer } from "../proxy/backends/antigravity"
import { blocks, parseAgRequest, type AgMessage } from "../proxy/backends/antigravityProtocol"
import { agTextTokenWeight, estimateAgTextTokens, estimateAgTokens } from "../proxy/backends/antigravityTokens"
import { AG_PART_END, AG_REQUEST_PREFIX, planAgSplit } from "../proxy/backends/antigravityHistory"
import { DEFAULT_PROXY_CONFIG } from "../proxy/types"
import { agNativeTools } from "../proxy/backends/antigravityNative"

const executable = fileURLToPath(new URL("./fixtures/agy-cli.cjs", import.meta.url))
const cleanup: (() => Promise<void>)[] = []
const saved = { ...process.env }
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
  for (const key of Object.keys(process.env)) if (key.startsWith("MERIDIAN_AGY_")) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})
const budgetImage = { type: "image", source: { type: "base64", media_type: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1sAAAAASUVORK5CYII=" } } as const
const tools = [{ name: "lookup", input_schema: { type: "object", properties: { key: { type: "string" } } } }]
const text = (content: string): AgMessage => ({ role: "user", content })
const assistant = (content: string): AgMessage => ({ role: "assistant", content })
const historicalPairs = (count: number, payload: string): AgMessage[] =>
  Array.from({ length: count }, (_, i): AgMessage[] => [
    { role: "assistant", content: [{ type: "tool_use", id: `tool_${i}`, name: "lookup", input: { key: String(i) } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `tool_${i}`, content: payload }] },
  ]).flat()
const unpack = (prompt: string): AgMessage[] => JSON.parse(prompt.split("Client conversation:\n").at(-1)!)
function expectPairs(messages: AgMessage[]) {
  const pending = new Set<string>()
  for (const message of messages) for (const block of blocks(message)) {
    if (block.type === "tool_use") pending.add(block.id)
    if (block.type === "tool_result") expect(pending.delete(block.tool_use_id)).toBe(true)
  }
  expect(pending.size).toBe(0)
}

async function fixture(priming?: string, persist = false, options: { allowNativeSubagents?: boolean } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "agy-context-budget-"))
  const path = join(directory, "steps.jsonl")
  const runtime = new AntigravityRuntime({ executable, allowToolBridge: true, turnTimeoutMs: 5000, statePath: persist ? join(directory, "state.sqlite") : undefined, ...options })
  runtime.childEnv.AGY_FIXTURE_CONTEXT_LOG = path
  if (priming) runtime.childEnv.AGY_FIXTURE_CONTEXT_PRIMING = priming
  const backend = createAntigravityServer({ ...DEFAULT_PROXY_CONFIG, backend: "antigravity" }, runtime)
  cleanup.push(backend.closeBackend, () => rm(directory, { recursive: true, force: true }))
  const send = (messages: unknown[]) => backend.app.fetch(new Request("http://local/v1/messages", {
    method: "POST", body: JSON.stringify({ model: "fixture-model", tools, max_tokens: 128, messages }),
  }))
  const steps = async (): Promise<{ pid: number; prompt: string }[]> =>
    (await readFile(path, "utf8")).trim().split("\n").map(line => JSON.parse(line))
  return { send, steps, runtime }
}

describe("Antigravity context budgeting", () => {
  it("defaults to one bounded cold input with the newest request and intact tool pairs", async () => {
    const { send, steps } = await fixture()
    const result = await send([text("EARLIEST"), ...historicalPairs(48, "\u6f22".repeat(1700)), assistant("Done"), text("SKIP_TOOLS CURRENT_TAIL")])
    expect(result.status).toBe(200)
    const prompts = await steps()
    expect(prompts).toHaveLength(1)
    expect(prompts[0]!.prompt).toContain("CURRENT_TAIL")
    expect(prompts[0]!.prompt).toContain("omitted")
    expect(Buffer.byteLength(prompts[0]!.prompt)).toBeLessThanOrEqual(190000)
    expect(estimateAgTextTokens(prompts[0]!.prompt)).toBeLessThanOrEqual(52000)
    expectPairs(unpack(prompts[0]!.prompt))
  })

  it("keeps the user's goal when a long run of short tool pairs has no newer typed request", async () => {
    process.env.MERIDIAN_AGY_MAX_PROMPT_BYTES = "5000"
    const { send, steps } = await fixture()
    const result = await send([text("ORIGINAL_GOAL"), ...historicalPairs(64, "short result")])
    expect(result.status).toBe(200)
    const frames = await steps()
    const messages = unpack(frames[0]!.prompt)
    expect(frames).toHaveLength(1)
    expect(Buffer.byteLength(frames[0]!.prompt)).toBeLessThanOrEqual(5000)
    expect(frames[0]!.prompt).toContain("ORIGINAL_GOAL")
    expect(frames[0]!.prompt).toContain("tool_63")
    expect(frames[0]!.prompt).not.toContain("tool_0")
    expectPairs(messages)
  })

  it("restarts at the estimated warm context cap, then resumes with only new input", async () => {
    process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS = "16000"
    const { send, steps } = await fixture()
    const messages: AgMessage[] = []
    for (let i = 0; i < 7; i++) {
      messages.push(text(i === 6 ? "SKIP_TOOLS tiny continuation" : `SKIP_TOOLS turn-${i} ` + "a".repeat(10000)))
      const response = await send(messages)
      expect(response.status).toBe(200)
      const answer = await response.json() as { content: { text: string }[] }
      messages.push(assistant(answer.content[0]!.text))
    }
    const frames = await steps()
    expect(frames).toHaveLength(7)
    expect(frames[0]!.pid).toBe(frames[1]!.pid)
    expect(frames[0]!.prompt).toContain("The JSON below is the client's conversation history.")
    expect(unpack(frames[1]!.prompt)).toHaveLength(1)
    expect(frames[1]!.prompt).toContain("The JSON below contains new messages for this ongoing client conversation.")
    expect(frames[1]!.prompt).toContain("completed tool calls in the same Antigravity conversation are part of the client's history")
    expect(frames[5]!.pid).not.toBe(frames[0]!.pid)
    expect(frames[6]!.pid).toBe(frames[5]!.pid)
    expect(unpack(frames[6]!.prompt)).toEqual([{ role: "user", content: [{ type: "text", text: "SKIP_TOOLS tiny continuation" }] }])
  })

  it("only loads cold history in multiple steps when explicitly enabled", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    const { send, steps, runtime } = await fixture()
    const result = await send([text("EARLIEST"), ...historicalPairs(12, "x".repeat(24000)), assistant("Done"), text("SKIP_TOOLS CURRENT_TAIL")])
    expect(result.status).toBe(200)
    const reply = await result.json() as { content: { type: string; text: string }[]; usage: { input_tokens: number } }
    expect(reply.content).toEqual([{ type: "text", text: "READY" }])
    expect(reply.usage.input_tokens).toBe(120)
    const frames = await steps()
    expect(frames.length).toBeGreaterThan(1)
    expect(new Set(frames.map(frame => frame.pid)).size).toBe(1)
    for (const frame of frames.slice(0, -1)) {
      expect(frame.prompt).toStartWith("History loading step.")
      expect(Buffer.byteLength(frame.prompt)).toBeLessThanOrEqual(180000)
      expectPairs(unpack(frame.prompt))
    }
    expect(frames.at(-1)!.prompt).toContain("CURRENT_TAIL")
    expect(runtime.requests[0]!.inputTokens).toBe(120 + 100 * (frames.length - 1))
  })

  it("carries the current goal and the latest tool batch into the final input", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    const { send, steps } = await fixture("silent")
    const result = await send([text("CURRENT_GOAL"), ...historicalPairs(12, "x".repeat(24000))])
    expect(result.status).toBe(200)
    const frames = await steps()
    expect(frames.length).toBeGreaterThan(1)
    expect(frames.slice(0, -1).every(frame => !frame.prompt.includes("CURRENT_GOAL"))).toBe(true)
    const final = unpack(frames.at(-1)!.prompt)
    expect(final[0]).toEqual({ role: "user", content: [{ type: "text", text: "CURRENT_GOAL" }] })
    expect(frames.at(-1)!.prompt).toContain("tool_11")
    expectPairs(final)
  })

  it("keeps the chunked-history error instead of trimming when neither chunking nor the split fits", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    process.env.MERIDIAN_AGY_HISTORY_MAX_STEPS = "2"
    const { send, steps } = await fixture()
    const result = await send([text("EARLIEST"), ...historicalPairs(12, "x".repeat(24000)), assistant("Done"), text("SKIP_TOOLS CURRENT_TAIL")])
    expect(result.status).toBe(400)
    expect(await result.text()).toContain("cold history replay exceeds 2 input steps")
    await expect(steps()).rejects.toThrow("ENOENT")
  })

  it("counts client images against the context budget before loading chunked history", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS = "40000"
    process.env.MERIDIAN_AGY_MAX_STEP_TOKENS = "10000"
    const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1sAAAAASUVORK5CYII=" } }
    const conversation = (images: number) => [text("EARLIEST"), ...historicalPairs(4, "x".repeat(30000)), assistant("Done"),
      { role: "user", content: [{ type: "text", text: "see these" }, ...Array.from({ length: images }, () => image)] }, assistant("Seen"), text("SKIP_TOOLS CURRENT_TAIL")]
    // Text alone fits the 40,000-token budget as chunked history; eight images (8 x 1,568 tokens) do not.
    const control = await fixture()
    expect((await control.send(conversation(0))).status).toBe(200)
    expect((await control.steps()).length).toBeGreaterThan(1)
    const { send, steps } = await fixture()
    expect((await send(conversation(8))).status).toBe(200)
    const frames = await steps()
    expect(frames).toHaveLength(1)
    expect(frames[0]!.prompt).not.toStartWith("History loading step.")
    expect(frames[0]!.prompt).toContain("CURRENT_TAIL")
  })

  it("keeps synthetic steering from a historical unit out of every chunked history step", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    const { send, steps } = await fixture()
    const result = await send([text("EARLIEST"), { role: "system", content: "STEERING_MID keep answers short" }, ...historicalPairs(12, "x".repeat(24000)), assistant("Done"), text("SKIP_TOOLS CURRENT_TAIL")])
    expect(result.status).toBe(200)
    const frames = await steps()
    const loading = frames.slice(0, -1)
    expect(loading.length).toBeGreaterThan(0)
    for (const frame of loading) {
      expect(frame.prompt).toStartWith("History loading step.")
      expect(frame.prompt).not.toContain("STEERING_MID")
    }
    expect(frames.at(-1)!.prompt).toContain("STEERING_MID")
    expect(frames.at(-1)!.prompt).toContain("CURRENT_TAIL")
  })

  it("splits the current request when the chunked final step alone is too large", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    const { send, steps } = await fixture()
    const message = "SKIP_TOOLS CHUNKED_HEAD " + "x".repeat(400000) + " CHUNKED_TAIL"
    const result = await send([text("EARLIEST"), ...historicalPairs(2, "x".repeat(24000)), assistant("Done"), text(message)])
    expect(result.status).toBe(200)
    const prompts = (await steps()).map(frame => frame.prompt)
    const loaded = prompts.filter(prompt => prompt.startsWith(AG_REQUEST_PREFIX))
    expect(loaded.map(prompt => prompt.slice(prompt.indexOf("\n", AG_REQUEST_PREFIX.length) + 1, -AG_PART_END.length)).join("")).toBe(message)
    expect(prompts.at(-1)!).toContain("Meridian abbreviated text")
  })

  it("reserves image tokens in the cold-trim budget", async () => {
    process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS = "16000"
    process.env.MERIDIAN_AGY_MAX_STEP_TOKENS = "10000"
    const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1sAAAAASUVORK5CYII=" } }
    const { send, steps } = await fixture()
    // The text alone fits one 10,000-token step; with six images (6 x 1,568 tokens) it no longer fits the 16,000-token context.
    const result = await send([text("EARLIEST"), ...historicalPairs(4, "x".repeat(6000)), assistant("Done"),
      { role: "user", content: [{ type: "text", text: "see these" }, ...Array.from({ length: 6 }, () => image)] }, assistant("Seen"), text("SKIP_TOOLS CURRENT_TAIL")])
    expect(result.status).toBe(200)
    const frames = await steps()
    expect(frames).toHaveLength(1)
    expect(frames[0]!.prompt).toContain("omitted")
    expect(frames[0]!.prompt).toContain("CURRENT_TAIL")
    expect(estimateAgTextTokens(frames[0]!.prompt) + 6 * 1568 + 128 + 32).toBeLessThanOrEqual(16000)
  })

  it("checks warmed image attachments as rendered and replays fresh when they exceed the estimate", async () => {
    const { send, steps, runtime } = await fixture()
    const first = text("SKIP_TOOLS FIRST")
    const response = await send([first])
    expect(response.status).toBe(200)
    const answer = await response.json() as { content: { text: string }[] }
    const next: AgMessage = { role: "user", content: [{ type: "text", text: "SKIP_TOOLS NEXT" }, budgetImage, budgetImage] }
    const raw = parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] })
    const firstPrompt = (await steps())[0]!.prompt
    const priorInput = Math.max(120, estimateAgTextTokens(firstPrompt) + 32)
    const roughDelta = estimateAgTokens(raw, "earlier").input_tokens
    runtime.historyLimits.contextBudget = () => priorInput + 10 + roughDelta + 128 + 32

    // The placeholder estimate fits; the rendered attachment paths do not.
    expect((await send([first, assistant(answer.content[0]!.text), next])).status).toBe(200)
    const frames = await steps()
    expect(frames).toHaveLength(2) // The refused continuation never reached the warm process.
    expect(frames[1]!.pid).not.toBe(frames[0]!.pid)
    expect(runtime.reused).toBe(0)
    expect(runtime.failed).toBe(0)
  })

  it("retains previously written image costs when checking warm context", async () => {
    const { send, steps, runtime } = await fixture()
    const first: AgMessage = { role: "user", content: [{ type: "text", text: "SKIP_TOOLS FIRST" }, budgetImage, budgetImage] }
    const response = await send([first])
    expect(response.status).toBe(200)
    const answer = await response.json() as { content: { text: string }[] }
    const firstPrompt = (await steps())[0]!.prompt
    const priorText = Math.max(120, estimateAgTextTokens(firstPrompt) + 32)
    runtime.historyLimits.contextBudget = () => priorText + 2000

    const overBudget = await send([first, assistant(answer.content[0]!.text), text("SKIP_TOOLS NEXT")])
    expect(overBudget.status).toBe(400)
    expect(runtime.reused).toBe(0)
    expect(await steps()).toHaveLength(1)
  })

  it("charges images in a live tool result before sending the batch", async () => {
    const { send, steps, runtime } = await fixture()
    const first = text("Look up the value")
    const response = await send([first])
    expect(response.status).toBe(200)
    const answer = await response.json() as { content: ReturnType<typeof blocks> }
    const call = answer.content.find(block => block.type === "tool_use")
    expect(call?.type).toBe("tool_use")
    if (call?.type !== "tool_use") throw new Error("Fixture did not return its lookup call")
    const firstPrompt = (await steps())[0]!.prompt
    const priorText = Math.max(120, estimateAgTextTokens(firstPrompt) + 32)
    runtime.historyLimits.contextBudget = () => priorText + 1500

    const overBudget = await send([first, { role: "assistant", content: answer.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: [budgetImage] }] }])
    expect(overBudget.status).toBe(400)
    expect(await overBudget.text()).toContain("new input exceeds the estimated Antigravity context budget")
  })

  for (const mode of ["rpc", "tool-frame", "no-marker"] as const) {
    it(`enforces the priming boundary for ${mode}`, async () => {
      process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
      const { send, steps } = await fixture(mode)
      const result = await send([text("EARLIEST"), ...historicalPairs(12, "x".repeat(24000)), text("SKIP_TOOLS CURRENT_TAIL")])
      if (mode === "rpc") {
        expect(result.status).toBe(200)
        const reply = await result.json() as { content: { type: string; text: string }[] }
        expect(reply.content).toEqual([{ type: "text", text: "READY" }])
      } else {
        expect(result.status).toBe(502)
        expect(await steps()).toHaveLength(1)
      }
    })
  }

  it("splits a fresh oversized user message into labeled parts without the chunked-history flag", async () => {
    const { send, steps, runtime } = await fixture()
    const message = "SKIP_TOOLS FRESH_HEAD\n" + "x".repeat(400000) + "\nFRESH_TAIL"
    const result = await send([text(message)])
    expect(result.status).toBe(200)
    const reply = await result.json() as { content: { type: string; text: string }[] }
    expect(reply.content).toEqual([{ type: "text", text: "READY" }])
    const frames = await steps()
    expect(frames.length).toBeGreaterThan(1)
    expect(new Set(frames.map(frame => frame.pid)).size).toBe(1)
    expectSplitFrames(frames.map(frame => frame.prompt), message)
    expect(runtime.requests[0]!.inputTokens).toBe(120 + 100 * (frames.length - 1))
  })

  it("tolerates a denied tool attempt on a request loading step and calls the tool only from the final step", async () => {
    const { send, steps } = await fixture("live-input-tool")
    const message = "LIVE_HEAD\n" + "x".repeat(400000) + "\nNow call the lookup tool with the key from LIVE_HEAD."
    const result = await send([text(message)])
    expect(result.status).toBe(200)
    const reply = await result.json() as { stop_reason: string; content: { type: string; name?: string; input?: unknown }[]; usage: unknown }
    expect(reply.stop_reason).toBe("tool_use")
    // The final step reports no usage of its own; the loading steps' usage is not the response's.
    expect(reply.usage).toEqual({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
    expect(reply.content.filter(block => block.type === "tool_use")).toEqual([expect.objectContaining({ name: "lookup", input: { key: "probe0" } })])
    const prompts = (await steps()).map(frame => frame.prompt)
    expect(prompts.length).toBeGreaterThan(1)
    // Each loading step ran its hook check (the fixture throws if the client tool was allowed) and reported a denial.
    for (const prompt of prompts.slice(0, -1)) {
      expect(prompt).toStartWith(AG_REQUEST_PREFIX)
      expect(prompt).toEndWith(AG_PART_END)
    }
  })

  it("aborts when a request loading step reports a denial without its input marker", async () => {
    const { send, steps } = await fixture("live-input-tool-no-marker")
    const result = await send([text("LIVE_HEAD\n" + "x".repeat(400000) + "\nNow call the lookup tool.")])
    expect(result.status).toBe(502)
    expect(await steps()).toHaveLength(1)
  })

  it("keeps an oversized typed request as the current request when client steering follows it", async () => {
    process.env.MERIDIAN_AGY_MAX_PROMPT_BYTES = "10000"
    const { send, steps } = await fixture()
    const typed = "SKIP_TOOLS TYPED_HEAD " + "x".repeat(30000) + " TYPED_TAIL"
    const result = await send([text(typed), { role: "system", content: "STEERING_NOTE answer briefly" }])
    expect(result.status).toBe(200)
    const prompts = (await steps()).map(frame => frame.prompt)
    for (const prompt of prompts) expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(10000)
    // The typed request is never primed as completed history: it arrives as labeled current-request parts.
    expect(prompts.some(prompt => prompt.startsWith("History loading step."))).toBe(false)
    const loaded = prompts.slice(0, -1).map(prompt => {
      expect(prompt).toStartWith(AG_REQUEST_PREFIX)
      expect(prompt).toEndWith(AG_PART_END)
      return prompt.slice(prompt.indexOf("\n", AG_REQUEST_PREFIX.length) + 1, -AG_PART_END.length)
    })
    expect(loaded.join("")).toBe(typed)
    const final = unpack(prompts.at(-1)!)
    expect(final).toHaveLength(2)
    expect(JSON.stringify(final[0]!.content)).toContain("Meridian abbreviated text T1.1 here.")
    expect(final[1]).toEqual({ role: "user", content: [{ type: "text", text: "[system]\nSTEERING_NOTE answer briefly" }] })
  })

  it("splits a dense warm input over the step estimate within the same process", async () => {
    const { send, steps } = await fixture()
    expect((await send([text("SKIP_TOOLS first")])).status).toBe(200)
    const message = "SKIP_TOOLS WARM_HEAD " + "\u6f22".repeat(20000) + " WARM_TAIL"
    const result = await send([text("SKIP_TOOLS first"), assistant("READY"), text(message)])
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ content: [{ type: "text", text: "READY" }] })
    const frames = await steps()
    expect(frames.length).toBeGreaterThan(2)
    expect(new Set(frames.map(frame => frame.pid)).size).toBe(1)
    expectSplitFrames(frames.slice(1).map(frame => frame.prompt), message)
    expect(frames.at(-1)!.prompt).toContain("The JSON below contains new messages for this ongoing client conversation.")
  })

  it("delivers a client tool result over the input-step token estimate through its MCP reply", async () => {
    const { send, steps } = await fixture()
    const messages = [text("Run lookup")]
    const first = await send(messages)
    expect(first.status).toBe(200)
    const reply = await first.json() as { content: { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }[] }
    const call = reply.content.find(block => block.type === "tool_use")!
    const content = "DENSE_HEAD " + "\u6f22".repeat(60000) + " DENSE_TAIL"
    expect(estimateAgTextTokens(content)).toBeGreaterThan(52000)
    const result = await send([...messages, { role: "assistant", content: reply.content }, {
      role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content }],
    }])
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ content: [{ type: "text", text: content }] })
    expect(await steps()).toHaveLength(1)
  })

  it("refuses an over-context-budget large live tool-result batch before delivering or consuming any call", async () => {
    const { send, steps, runtime } = await fixture()
    const mcpPath = join(tmpdir(), `agy-context-mcp-${Date.now()}-${Math.random().toString(16).slice(2)}.jsonl`)
    cleanup.push(() => rm(mcpPath, { force: true }))
    runtime.childEnv.AGY_FIXTURE_MCP_LOG = mcpPath
    runtime.childEnv.AGY_FIXTURE_MCP_INLINE_LIMIT = "8000"
    const messages = [text("PARALLEL10")]
    const first = await send(messages)
    expect(first.status).toBe(200)
    const reply = await first.json() as { content: { type: "tool_use"; id: string }[] }
    const calls = reply.content.filter(block => block.type === "tool_use")
    expect(calls).toHaveLength(10)
    const run = [...runtime.runs.values()][0]!
    const payload = (id: string) => `HEAD_${id}\n` + "result line\n".repeat(1750) + `TAIL_${id}`
    const results = calls.map(call => ({ type: "tool_result", tool_use_id: call.id, content: payload(call.id) }))
    expect(Buffer.byteLength(JSON.stringify(results))).toBeGreaterThan(190000)
    runtime.historyLimits.contextBudget = () => 30_000
    const refused = await send([...messages, { role: "assistant", content: reply.content }, { role: "user", content: results }])
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain("new input exceeds the estimated Antigravity context budget")
    await run.settled
    let resolvedMcp = 0
    try {
      resolvedMcp = (await readFile(mcpPath, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as { result?: boolean }).filter(entry => entry.result).length
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error
    }
    expect(resolvedMcp).toBe(0)
    for (const call of calls) expect(runtime.hasConsumedTool(call.id)).toBe(false)
    expect(await steps()).toHaveLength(1)
  })

  it("splits an oversized delta for a restored CLI process", async () => {
    const { send, steps, runtime } = await fixture(undefined, true)
    const history = [text("SKIP_TOOLS completed"), assistant("READY")]
    const native = runtime.nativeSessions!
    const workspace = await mkdtemp(join(native.directory, "conversation-"))
    native.save(parseAgRequest({ model: "fixture-model", tools, max_tokens: 128, messages: [...history, text("Next")] }), history, {
      conversationId: "11111111-1111-4111-8111-111111111111", workspace, count: history.length,
    })
    const message = "SKIP_TOOLS RESTORED_HEAD " + "\u6f22".repeat(20000) + " RESTORED_TAIL"
    const response = await send([...history, text(message)])
    expect(response.status).toBe(200)
    expect(runtime.restored).toBe(1)
    const frames = await steps()
    expect(new Set(frames.map(frame => frame.pid)).size).toBe(1)
    expectSplitFrames(frames.map(frame => frame.prompt), message)
    expect(frames.at(-1)!.prompt).toContain("The JSON below contains new messages for this ongoing client conversation.")
  })

  for (const [name, usages, extraCache] of [
    ["exact fit", ["USAGE_100_30000_500", "USAGE_100_40000_500"], 0],
    ["one token over", ["USAGE_100_30000_500", "USAGE_100_40001_500"], 1],
    // An indexed report from the previous turn does not keep this turn's unindexed report from applying.
    ["unindexed after an indexed turn", ["USAGE_100_1000_500", "NO_STEP_INDEX USAGE_100_40001_500"], 1],
  ] as const) it(`bases warm admission on the latest reported call (${name})`, async () => {
    const { send, steps, runtime } = await fixture()
    const messages: AgMessage[] = []
    // Noncumulative, cache-heavy calls: the latest call already contains every earlier output.
    for (const usage of usages) {
      messages.push(text(`SKIP_TOOLS ${usage}`))
      const response = await send(messages)
      expect(response.status).toBe(200)
      messages.push(assistant((await response.json() as { content: { text: string }[] }).content[0]!.text))
    }
    const next = text("SKIP_TOOLS NEXT")
    const delta = estimateAgTokens(parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] }), "earlier").input_tokens
    runtime.historyLimits.contextBudget = () => 40600 + delta + 32 + 128
    expect((await send([...messages, next])).status).toBe(200)
    const frames = await steps()
    expect(frames).toHaveLength(3)
    if (extraCache) {
      expect(runtime.reused).toBe(1)
      expect(frames[2]!.pid).not.toBe(frames[0]!.pid) // Bounded fresh replay.
    } else {
      expect(runtime.reused).toBe(2)
      expect(frames[2]!.pid).toBe(frames[0]!.pid)
    }
  })

  it("keeps a tool result charged when the requesting call's usage arrives after it", async () => {
    const { send, steps, runtime } = await fixture()
    const messages: unknown[] = [text("DELAYED_DONE")]
    const reply = async (response: Response) => {
      expect(response.status).toBe(200)
      return await response.json() as { content: { type: string; id: string }[] }
    }
    const first = await reply(await send(messages))
    const call = first.content.find(block => block.type === "tool_use")!
    // About 10,000 tokens: above the inline MCP limit, so agy receives a file pointer, but the full text is charged.
    messages.push({ role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "x".repeat(40000) }] })
    const second = await reply(await send(messages))
    const batch = second.content.filter(block => block.type === "tool_use")
    expect(batch).toHaveLength(2)
    // The delayed call reported 30,105 tokens. Crediting the result to that call would leave ample room;
    // keeping its ~10,000-token charge does not fit.
    runtime.historyLimits.contextBudget = () => 30105 + 5000
    messages.push({ role: "assistant", content: second.content }, { role: "user", content: batch.map(block => ({ type: "tool_result", tool_use_id: block.id, content: "small" })) })
    const refused = await send(messages)
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain("new input exceeds the estimated Antigravity context budget")
    const delivered = (await steps()).filter(line => "result" in line)
    expect(delivered).toHaveLength(1) // Only the first result; neither member of the refused batch.
  })

  /** Answers each client tool call of a fixture tool loop with a ~10,000-token result; returns every status. */
  async function toolLoop(send: (messages: unknown[]) => Response | Promise<Response>, prompt: string, rounds: number) {
    const messages: unknown[] = [text(prompt)]
    const statuses: number[] = []
    for (let round = 0; round <= rounds; round++) {
      const response = await send(messages)
      statuses.push(response.status)
      if (response.status !== 200) return { statuses, error: await response.text() }
      const reply = await response.json() as { content: { type: string; id: string }[] }
      const call = reply.content.find(block => block.type === "tool_use")
      if (!call) break
      messages.push({ role: "assistant", content: reply.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "x".repeat(40000) }] })
    }
    return { statuses, error: "" }
  }

  for (const [name, prompt] of [
    ["timely reports", "INTURN_LOOP_6"],
    ["late reports", "INTURN_LOOP_6 LATE_REPORTS"],
    ["no step indexes", "INTURN_LOOP_6 NO_STEP_INDEX"],
    // Each result is also read natively by the next call.
    ["native reads, timely reports", "INTURN_LOOP_6 NATIVE_READS"],
    ["native reads, late requester reports", "INTURN_LOOP_6 NATIVE_READS LATE_REPORTS"],
  ] as const) it(`admits a long spilled tool loop whose reported context plus the next batch fits (${name})`, async () => {
    const { send, steps, runtime } = await fixture()
    // Calls report 20,150 tokens plus 10,000 per round. Charging every batch on top of those reports
    // refuses by the fifth result; holding only the newest round leaves room for all six.
    runtime.historyLimits.contextBudget = () => 100_000
    const { statuses, error } = await toolLoop(send, prompt, 6)
    expect(error).toBe("")
    expect(statuses).toEqual(Array(7).fill(200))
    expect(new Set((await steps()).map(frame => frame.pid)).size).toBe(1)
  })

  // In each fixture mode the latest applied parent report before the next batch is 30,105 tokens. Crediting the
  // first ~10,000-token result to it would fit the budget; keeping that result charged does not.
  for (const [name, prompt, splitRounds] of [
    // The call after the MCP step reads only the spill pointer, reads the file, and reports after that read.
    ["only the call that read its pointer has reported", "LATE_SPILL", 0],
    // agy reads the spilled file over two calls; the second reports no new writes.
    ["the spill is read over two calls", "CHUNKED_SPILL", 0],
    // A smaller report without step_index follows the applied indexed report.
    ["an unindexed report follows an indexed one", "MIXED_UNINDEXED", 0],
    // One call's two tool calls reach the client in separate round trips, the large result first.
    ["a later batch of the same round follows it", "SPLIT_ROUND", 1],
  ] as const) it(`keeps an in-turn result charged when ${name}`, async () => {
    const { send, runtime } = await fixture()
    const messages: unknown[] = [text(prompt)]
    let response = await send(messages)
    for (const content of ["x".repeat(40000), ...Array<string>(splitRounds).fill("small")]) {
      expect(response.status).toBe(200)
      const reply = await response.json() as { content: { type: string; id: string }[] }
      const call = reply.content.find(block => block.type === "tool_use")!
      messages.push({ role: "assistant", content: reply.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content }] })
      response = await send(messages)
    }
    expect(response.status).toBe(200)
    const next = (await response.json() as { content: { type: string; id: string }[] }).content
    runtime.historyLimits.contextBudget = () => 30105 + 5000
    messages.push({ role: "assistant", content: next }, { role: "user", content: [{ type: "tool_result", tool_use_id: next.find(block => block.type === "tool_use")!.id, content: "small" }] })
    const refused = await send(messages)
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain("new input exceeds the estimated Antigravity context budget")
  })

  for (const extraTokens of [0, 1]) it(`ignores a late usage report from an older call (${extraTokens ? "one token over" : "exact fit"})`, async () => {
    const { send, steps, runtime } = await fixture()
    const messages: AgMessage[] = [text("SKIP_TOOLS USAGE_100_40000_500 STALE_AFTER_FINAL")]
    const first = await send(messages)
    expect(first.status).toBe(200)
    messages.push(assistant((await first.json() as { content: { text: string }[] }).content[0]!.text))
    const next = text("SKIP_TOOLS NEXT")
    const delta = estimateAgTokens(parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] }), "earlier").input_tokens
    // The newest call reported 40,600 tokens; the older call's 1,105-token report arrives after it.
    runtime.historyLimits.contextBudget = () => 40600 + delta + 32 + 128 - extraTokens
    expect((await send([...messages, next])).status).toBe(200)
    expect(runtime.reused).toBe(extraTokens ? 0 : 1)
    expect(new Set((await steps()).map(frame => frame.pid)).size).toBe(extraTokens ? 2 : 1)
  })

  it("refuses the next history part when a priming call reports a full context", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "1"
    const { send, steps, runtime } = await fixture()
    runtime.childEnv.AGY_FIXTURE_PRIMING_CACHE = "500000"
    const result = await send([text("EARLIEST"), ...historicalPairs(12, "x".repeat(24000)), assistant("Done"), text("SKIP_TOOLS CURRENT_TAIL")])
    expect(result.status).toBe(400)
    expect(await result.text()).toContain("prompt is too long: new input exceeds the estimated Antigravity context budget")
    expect(await steps()).toHaveLength(1)
  })

  for (const [name, prompt, credited, emptyTurn] of [
    ["reported", "Call lookup USAGE_100_40000_500", true],
    ["unreported", "Call lookup USAGE_100_40000_500 NO_FINAL_USAGE", false],
    // Without step indexes only the arrival order of the final call's activity keeps the result charged.
    ["only the requesting call reports, late; the final call streams no text", "LATE_DONE_THINKING NO_STEP_INDEX", false],
    // The late report arrives last, so only the step indexes keep the result charged.
    ["only the requesting call reports, after the final call's text", "LATE_DONE_AFTER_FINAL", false],
    ["reported, then an older call reports late", "Call lookup USAGE_100_40000_500 STALE_AFTER_FINAL", true],
    // A warm input that reports nothing must not release the round the previous input left held.
    ["only the requesting call reports, after the final call's text; an unreported empty turn follows", "LATE_DONE_AFTER_FINAL", false, "EMPTY_SUCCESS"],
  ] as const) it(`keeps tool results charged by a finished turn until a later call reports them (${name})`, async () => {
    const { send, steps, runtime } = await fixture()
    const messages: unknown[] = [text(prompt)]
    const first = await send(messages)
    const reply = await first.json() as { stop_reason: string; content: { type: string; id: string }[] }
    expect(reply.stop_reason).toBe("tool_use")
    const call = reply.content.find(block => block.type === "tool_use")!
    messages.push({ role: "assistant", content: reply.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "x".repeat(40000) }] })
    const second = await send(messages)
    expect(second.status).toBe(200)
    messages.push({ role: "assistant", content: (await second.json() as { content: unknown }).content })
    let slack = 0
    if (emptyTurn) {
      const empty = text(emptyTurn)
      const response = await send([...messages, empty])
      expect(response.status).toBe(200)
      messages.push(empty, { role: "assistant", content: (await response.json() as { content: unknown }).content })
      // Room for the empty turn's own input, far below the ~10,000-token result.
      slack = 2000
    }
    const next = text("SKIP_TOOLS NEXT")
    const delta = estimateAgTokens(parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] }), "earlier").input_tokens
    // Calls report 40,600 tokens. Only a call after the ~10,000-token result has read it; otherwise it stays charged.
    runtime.historyLimits.contextBudget = () => 40600 + delta + 32 + 128 + slack
    expect((await send([...messages, next])).status).toBe(200)
    expect(runtime.reused).toBe(credited ? 1 : emptyTurn ? 1 : 0)
    expect(new Set((await steps()).map(frame => frame.pid)).size).toBe(credited ? 1 : 2)
  })

  it("estimates warm reuse with the native tools the continuation renders", async () => {
    const { send, steps, runtime } = await fixture(undefined, false, { allowNativeSubagents: true })
    const messages: AgMessage[] = [text("SKIP_TOOLS USAGE_100_40000_500")]
    const first = await send(messages)
    expect(first.status).toBe(200)
    messages.push(assistant((await first.json() as { content: { text: string }[] }).content[0]!.text))
    const next = text("SKIP_TOOLS NEXT")
    const request = parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] })
    const rendered = estimateAgTokens(request, "earlier", agNativeTools(runtime.options)).input_tokens
    expect(rendered).toBeGreaterThan(estimateAgTokens(request, "earlier").input_tokens)
    // One token short for the continuation as rendered with native tools.
    runtime.historyLimits.contextBudget = () => 40600 + rendered + 32 + 128 - 1
    expect((await send([...messages, next])).status).toBe(200)
    const frames = await steps()
    expect(runtime.reused).toBe(0)
    expect(frames).toHaveLength(2)
    expect(frames[1]!.pid).not.toBe(frames[0]!.pid) // Bounded fresh replay.
  })

  for (const cidFlag of ["INIT_CID ", ""]) it(`does not let a smaller tool, subagent, or child-conversation usage overwrite the parent context admission baseline (${cidFlag ? "established parent id" : "unknown parent id"})`, async () => {
    const { send, steps, runtime } = await fixture()
    const messages: AgMessage[] = [text(`SKIP_TOOLS ${cidFlag}USAGE_100_40000_500 SUBAGENT_SMALL_USAGE`)]
    const first = await send(messages)
    expect(first.status).toBe(200)
    messages.push(assistant((await first.json() as { content: { text: string }[] }).content[0]!.text))
    const next = text("SKIP_TOOLS NEXT")
    const delta = estimateAgTokens(parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] }), "earlier").input_tokens
    // Parent baseline is 40,600 tokens; smaller tool/subagent/child usage must not relax admission below it.
    runtime.historyLimits.contextBudget = () => 40600 + delta + 32 + 128 - 1
    expect((await send([...messages, next])).status).toBe(200)
    const frames = await steps()
    expect(runtime.reused).toBe(0)
    expect(frames).toHaveLength(2)
    expect(frames[1]!.pid).not.toBe(frames[0]!.pid)
  })

  for (const cidFlag of ["INIT_CID ", ""]) it(`keeps terminal write credit and local output baseline untouched by foreign-conversation frames (${cidFlag ? "established parent id" : "unknown parent id"})`, async () => {
    const { send, steps, runtime } = await fixture()
    const messages: unknown[] = [text(`Call lookup ${cidFlag}USAGE_100_40000_500`)]
    const first = await send(messages)
    const reply = await first.json() as { stop_reason: string; content: { type: string; id: string }[] }
    expect(reply.stop_reason).toBe("tool_use")
    const call = reply.content.find(block => block.type === "tool_use")!
    messages.push(
      { role: "assistant", content: reply.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: "x".repeat(40000) + " FOREIGN_CHILD_AFTER_PARENT" }] },
    )
    const second = await send(messages)
    expect(second.status).toBe(200)
    messages.push({ role: "assistant", content: (await second.json() as { content: unknown }).content })
    const next = text("SKIP_TOOLS NEXT")
    const delta = estimateAgTokens(parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] }), "earlier").input_tokens
    // Foreign child reports 50,000 output tokens after parent report: must neither block terminal credit nor inflate local outputTokens.
    runtime.historyLimits.contextBudget = () => 40600 + delta + 32 + 128
    expect((await send([...messages, next])).status).toBe(200)
    expect(runtime.reused).toBe(1)
    expect(new Set((await steps()).map(frame => frame.pid)).size).toBe(1)
  })

  it("accepts a restored session's matching conversation_id without init while rejecting foreign or empty IDs", async () => {
    const { send, steps, runtime } = await fixture(undefined, true)
    const history = [text("SKIP_TOOLS completed"), assistant("READY")]
    const native = runtime.nativeSessions!
    const workspace = await mkdtemp(join(native.directory, "conversation-"))
    native.save(parseAgRequest({ model: "fixture-model", tools, max_tokens: 128, messages: [...history, text("Next")] }), history, {
      conversationId: "11111111-1111-4111-8111-111111111111", workspace, count: history.length,
    })
    const restoredTurn = text("SKIP_TOOLS MATCH_ARG_CID USAGE_100_40000_500 SUBAGENT_SMALL_USAGE")
    const first = await send([...history, restoredTurn])
    expect(first.status).toBe(200)
    expect(runtime.restored).toBe(1)
    const body = await first.json() as { content: { text: string }[]; usage: Record<string, number> }
    expect(body.usage).toEqual({ input_tokens: 100, output_tokens: 500, cache_read_input_tokens: 40000, cache_creation_input_tokens: 0 })
    const messages = [...history, restoredTurn, assistant(body.content[0]!.text)]
    const next = text("SKIP_TOOLS NEXT")
    const delta = estimateAgTokens(parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, messages: [next] }), "earlier").input_tokens
    runtime.historyLimits.contextBudget = () => 40600 + delta + 32 + 128 - 1
    expect((await send([...messages, next])).status).toBe(200)
    const frames = await steps()
    expect(runtime.reused).toBe(0)
    expect(frames).toHaveLength(2)
    expect(frames[1]!.pid).not.toBe(frames[0]!.pid)
  })

  it("weights 2-byte UTF-8 scripts at 0.75 tokens/char while preserving ASCII and 3+/4-byte bounds", () => {
    // Boundary code points: U+007F (1B -> 0.25), U+0080/U+07FF (2B -> 0.75), U+0800 (3B -> 3.0).
    expect(agTextTokenWeight("\u007f")).toBe(0.25)
    expect(agTextTokenWeight("\u0080")).toBe(0.75)
    expect(agTextTokenWeight("\u07ff")).toBe(0.75)
    expect(agTextTokenWeight("\u0800")).toBe(3)
    expect(agTextTokenWeight("abcd")).toBe(1)

    // 2-byte alphabetic scripts drop from 2.0 tokens/char to 0.75 tokens/char.
    for (const sample of ["Кириллица", "Ελληνικά", "العربية", "עברית", "éŁßğ"]) {
      expect(agTextTokenWeight(sample)).toBe(sample.length * 0.75)
    }

    // 3-byte (CJK, Vietnamese Latin Extended Additional) and 4-byte (emoji) keep 1 token per UTF-8 byte.
    expect(agTextTokenWeight("\u6f22\u4e2d")).toBe(6)
    expect(agTextTokenWeight("\u1ec7")).toBe(3)
    expect(agTextTokenWeight("\u{1F600}")).toBe(4)

    // Mixed ASCII + Cyrillic + CJK + emoji sums each class accurately.
    expect(agTextTokenWeight("abЯ\u6f22\u{1F600}")).toBe(0.5 + 0.75 + 3 + 4)

    const count = estimateAgTokens(parseAgRequest({ model: "fixture-model", messages: [{ role: "user", content: "Привет мир" }] }))
    expect(count.estimation.method).toBe("ascii/4-plus-2byte*0.75-plus-3plus-utf8-bytes")
  })

  it("plans long Russian chats within the default step cap and model context budget", () => {
    const ruSentence = "Разработка распределённых систем требует внимательного отношения к согласованности данных, обработке сетевых задержек и отказоустойчивости сервисов. "
    const ru15k = ruSentence.repeat(Math.ceil(15_000 / ruSentence.length))
    const ru30k = ruSentence.repeat(Math.ceil(30_000 / ruSentence.length))

    // ~510k chars / ~960 KB UTF-8 (~200k real Claude tokens): previously ~19 steps and ~922k estimated tokens.
    const claude200k = parseAgRequest({
      model: "claude-sonnet-5-5-low",
      max_tokens: 8192,
      messages: [
        ...Array.from({ length: 16 }, (_, i): AgMessage[] => [
          text(`Вопрос ${i}: ${ru15k}`),
          assistant(`Ответ ${i}: ${ru15k}`),
        ]).flat(),
        text(ru30k),
      ],
    })
    const claudeSteps = planAgSplit(claude200k, [], "", 180_000, 12, 52_000)
    expect(claudeSteps.length).toBeLessThanOrEqual(12)
    const claudeEst = claudeSteps.reduce((sum, step) => sum + estimateAgTextTokens(step) + 32, 0)
    expect(claudeEst).toBeLessThan(480_000)

    // ~750k chars / ~1.42 MB UTF-8 (previously 51 steps and 1,366,265 estimated tokens on origin/main).
    const geminiLong = parseAgRequest({
      model: "gemini-4-neon-low",
      max_tokens: 8192,
      messages: [
        ...Array.from({ length: 24 }, (_, i): AgMessage[] => [
          text(`Вопрос ${i}: ${ru15k}`),
          assistant(`Ответ ${i}: ${ru15k}`),
        ]).flat(),
        text(ru30k),
      ],
    })
    const geminiSteps = planAgSplit(geminiLong, [], "", 180_000, 64, 52_000)
    expect(geminiSteps.length).toBeLessThanOrEqual(16)
    const geminiEst = geminiSteps.reduce((sum, step) => sum + estimateAgTextTokens(step) + 32, 0)
    expect(geminiEst).toBeLessThan(1_000_000)

    // ~690k chars / ~1.31 MB UTF-8 fits within the default 12-step limit.
    const fitsDefaultCap = parseAgRequest({
      model: "gemini-4-neon-low",
      max_tokens: 8192,
      messages: [
        ...Array.from({ length: 22 }, (_, i): AgMessage[] => [
          text(`Вопрос ${i}: ${ru15k}`),
          assistant(`Ответ ${i}: ${ru15k}`),
        ]).flat(),
        text(ru30k),
      ],
    })
    expect(planAgSplit(fitsDefaultCap, [], "", 180_000, 12, 52_000).length).toBeLessThanOrEqual(12)
  })

  it("disables multi-step splitting when MERIDIAN_AGY_CHUNKED_HISTORY=0 across fresh, warm-overflow, and restored paths", async () => {
    process.env.MERIDIAN_AGY_CHUNKED_HISTORY = "0"

    // 1. Fresh oversized newest message returns 400 without spawning agy.
    const fresh = await fixture()
    const oversized = await fresh.send([text("SKIP_TOOLS FRESH_HEAD\n" + "x".repeat(400_000) + "\nFRESH_TAIL")])
    expect(oversized.status).toBe(400)
    expect(await oversized.text()).toContain("prompt is too long:")
    await expect(fresh.steps()).rejects.toThrow("ENOENT")

    // 2. Oversized Russian newest message with trailing steering returns 400 instead of splitting.
    const steering = await fixture()
    const ruLong = "Разработка распределённых систем требует внимательного отношения к согласованности данных. ".repeat(1_000)
    const steered = await steering.send([text(ruLong), { role: "system", content: "Отвечай кратко" }])
    expect(steered.status).toBe(400)
    expect(await steered.text()).toContain("prompt is too long:")
    await expect(steering.steps()).rejects.toThrow("ENOENT")

    // 3. Long Russian history with a short newest turn uses one trimmed cold step (no History loading steps).
    const ruSentence = "Разработка распределённых систем требует внимательного отношения к согласованности данных. "
    const ruTurn = ruSentence.repeat(300)
    const cold = await fixture()
    const trimmed = await cold.send([
      ...Array.from({ length: 12 }, (_, i): AgMessage[] => [text(`Вопрос ${i}: ${ruTurn}`), assistant(`Ответ ${i}: ${ruTurn}`)]).flat(),
      text("SKIP_TOOLS КОРОТКИЙ_ВОПРОС"),
    ])
    expect(trimmed.status).toBe(200)
    const coldFrames = await cold.steps()
    expect(coldFrames).toHaveLength(1)
    expect(coldFrames[0]!.prompt).not.toStartWith("History loading step.")
    expect(coldFrames[0]!.prompt).toContain("КОРОТКИЙ_ВОПРОС")

    // 4. Warm continuation overflow retires the warm process and returns 400 instead of splitting.
    const warm = await fixture()
    expect((await warm.send([text("SKIP_TOOLS first")])).status).toBe(200)
    const warmOverflow = await warm.send([text("SKIP_TOOLS first"), assistant("READY"), text("SKIP_TOOLS " + "x".repeat(220_000))])
    expect(warmOverflow.status).toBe(400)
    expect(await warmOverflow.text()).toContain("prompt is too long:")
    expect(warm.runtime.reclaimed).toBe(1)
    expect(await warm.steps()).toHaveLength(1)

    // 5. Restored CLI delta overflow returns 400 instead of splitting.
    const restored = await fixture(undefined, true)
    const history = [text("SKIP_TOOLS completed"), assistant("READY")]
    const native = restored.runtime.nativeSessions!
    const workspace = await mkdtemp(join(native.directory, "conversation-"))
    native.save(parseAgRequest({ model: "fixture-model", tools, max_tokens: 128, messages: [...history, text("Next")] }), history, {
      conversationId: "22222222-2222-4222-8222-222222222222", workspace, count: history.length,
    })
    const restoredOverflow = await restored.send([...history, text("SKIP_TOOLS RESTORED_HEAD " + "\u6f22".repeat(20_000))])
    expect(restoredOverflow.status).toBe(400)
    expect(await restoredOverflow.text()).toContain("prompt is too long:")
    await expect(restored.steps()).rejects.toThrow("ENOENT")
  })
})

/** Request loading frames, then one final frame that anchors the same verbatim text, each within the default step limits. */
function expectSplitFrames(prompts: string[], message: string) {
  for (const prompt of prompts) {
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(180000)
    expect(estimateAgTextTokens(prompt)).toBeLessThanOrEqual(52000)
  }
  const parts = prompts.slice(0, -1).map(prompt => {
    expect(prompt).toStartWith(AG_REQUEST_PREFIX)
    expect(prompt).toEndWith(AG_PART_END)
    const rest = prompt.slice(AG_REQUEST_PREFIX.length, -AG_PART_END.length), newline = rest.indexOf("\n")
    return { label: rest.slice(0, newline), body: rest.slice(newline + 1) }
  })
  expect(parts.map(part => part.label)).toEqual(parts.map((_, at) => `Text T1.1 of the current request, part ${at + 1}/${parts.length}:`))
  expect(parts.map(part => part.body).join("")).toBe(message)
  const final = prompts.at(-1)!
  expect(final).toStartWith("The earlier input steps contain verbatim parts of the current user message (text T1.1 in")
  const [anchored] = unpack(final)
  const content = typeof anchored!.content === "string" ? anchored!.content : (anchored!.content[0] as { text: string }).text
  expect(content).toStartWith(message.slice(0, 20))
  expect(content).toEndWith(message.slice(-10))
  expect(content).toContain("Meridian abbreviated text T1.1 here.")
  expect(content.length).toBeLessThan(3000)
}

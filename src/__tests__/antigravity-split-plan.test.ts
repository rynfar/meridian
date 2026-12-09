import { describe, expect, it } from "bun:test"
import { AG_CONTRACT_PREFIX, AG_HISTORY_PREFIX, AG_PART_END, AG_REQUEST_PREFIX, planAgSplit } from "../proxy/backends/antigravityHistory"
import { blocks, markAgAttachmentText, parallelAgTool, parseAgRequest, renderAgPrompt, type AgMessage } from "../proxy/backends/antigravityProtocol"
import { estimateAgTextTokens } from "../proxy/backends/antigravityTokens"

const LIMIT = 20_000, TOKENS = 6_000
const tools = [{ name: "lookup", input_schema: { type: "object", properties: { key: { type: "string" } } } }]
const request = (body: Record<string, unknown>) => parseAgRequest({ model: "fixture-model", max_tokens: 128, tools, ...body })
const plan = (body: Record<string, unknown>, maxSteps = 12) => planAgSplit(request(body), [], "", LIMIT, maxSteps, TOKENS)
const conversation = (step: string): AgMessage[] => JSON.parse(step.split("Client conversation:\n").at(-1)!)

function expectWithinLimits(steps: string[]) {
  for (const step of steps) {
    expect(Buffer.byteLength(step)).toBeLessThanOrEqual(LIMIT)
    expect(estimateAgTextTokens(step)).toBeLessThanOrEqual(TOKENS)
  }
}
/** Body of each labeled part between its prefix and one label line, and the closing end-of-part reminder. */
function parts(steps: string[], prefix: string, label: RegExp): { label: string; body: string }[] {
  return steps.filter(step => step.startsWith(prefix)).map(step => {
    expect(step).toEndWith(AG_PART_END)
    const rest = step.slice(prefix.length, -AG_PART_END.length), newline = rest.indexOf("\n")
    expect(rest.slice(0, newline + 1)).toMatch(label)
    return { label: rest.slice(0, newline), body: rest.slice(newline + 1) }
  })
}

describe("planAgSplit", () => {
  it("splits current typed text into ordered verbatim parts and anchors it in the final step", () => {
    const text = "SKIP_TOOLS HEAD_MARK\n" + Array.from({ length: 2000 }, (_, i) => `line ${i} ` + "y".repeat(30)).join("\n") + "\nTAIL_MARK"
    const steps = plan({ messages: [{ role: "user", content: text }] })
    expectWithinLimits(steps)
    const loaded = parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 of the current request, part \d+\/\d+:\n$/)
    expect(loaded.length).toBeGreaterThan(1)
    expect(steps.slice(0, loaded.length).every(step => step.startsWith(AG_REQUEST_PREFIX))).toBe(true)
    expect(loaded.map(part => part.label)).toEqual(loaded.map((_, at) => `Text T1.1 of the current request, part ${at + 1}/${loaded.length}:`))
    expect(loaded.map(part => part.body).join("")).toBe(text)
    const final = steps.at(-1)!
    expect(final).toStartWith("The earlier input steps contain verbatim parts of the current user message")
    expect(final).toContain("Loading is complete; any tool use denied in an earlier step was denied only because the request was still loading. Follow the tool permissions and tool choice for this response.")
    const anchored = conversation(final)[0]!.content
    if (typeof anchored !== "string") throw new Error("string content must stay a string")
    expect(anchored).toStartWith("SKIP_TOOLS HEAD_MARK")
    expect(anchored).toEndWith("TAIL_MARK")
    expect(anchored).toContain(`Meridian abbreviated text T1.1 here. Its full verbatim text is the concatenation, in order, of "Text T1.1 of the current request, part 1/${loaded.length}"`)
    expect(anchored.length).toBeLessThan(3000)
  })

  it("never cuts a surrogate pair and keeps dense CJK parts within the token estimate", () => {
    for (const unit of ["\u{1F600}", "\u6f22", "a\u{1F600}"]) {
      const text = unit.repeat(Math.ceil(15_000 / unit.length))
      // A 2,000-character dense anchor needs ~6,000 estimated tokens; a smaller anchor tier keeps the final step within budget.
      const steps = planAgSplit(request({ messages: [{ role: "user", content: [{ type: "text", text }] }] }), [], "", LIMIT, 12, TOKENS)
      expectWithinLimits(steps)
      const loaded = parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 /)
      expect(loaded.length).toBeGreaterThan(1)
      for (const { body } of loaded) {
        expect(body.charCodeAt(0) & 0xFC00).not.toBe(0xDC00)
        expect(body.charCodeAt(body.length - 1) & 0xFC00).not.toBe(0xD800)
      }
      expect(loaded.map(part => part.body).join("")).toBe(text)
      expect(JSON.stringify(conversation(steps.at(-1)!))).not.toMatch(/\\ud[89a-f]/i)
    }
  })

  it("primes oversized system text as contract steps and references it in the final step", () => {
    const system = "SYSTEM_HEAD " + "rule ".repeat(12_000) + "SYSTEM_TAIL"
    const steps = plan({ system, messages: [{ role: "user", content: "SKIP_TOOLS hi" }] })
    expectWithinLimits(steps)
    const loaded = parts(steps, AG_CONTRACT_PREFIX, /^Client system instructions, part \d+\/\d+; /)
    expect(loaded.length).toBeGreaterThan(1)
    expect(loaded.map(part => part.body).join("")).toBe(system)
    const final = steps.at(-1)!
    expect(steps).toHaveLength(loaded.length + 1)
    expect(final).toStartWith("The earlier input steps contain the client's operating contract (client system instructions in")
    expect(final).not.toContain("SYSTEM_HEAD")
    expect(final).toContain(`The client system instructions were delivered verbatim in the earlier contract loading steps ("Client system instructions, part 1/${loaded.length}"`)
    expect(final).toContain(JSON.stringify(tools))
  })

  it("packs many tool definitions at whole-tool boundaries and references them in the final step", () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ name: `tool_${i}`, description: "d".repeat(500), input_schema: { type: "object" } }))
    const steps = plan({ tools: many, messages: [{ role: "user", content: "SKIP_TOOLS hi" }] })
    expectWithinLimits(steps)
    const loaded = parts(steps, AG_CONTRACT_PREFIX, /^Client tool definitions, part \d+\/\d+: a JSON array of complete tool definitions/)
    expect(loaded.length).toBeGreaterThan(1)
    expect(loaded.flatMap(part => JSON.parse(part.body))).toEqual([...many, parallelAgTool(request({ tools: many, messages: [{ role: "user", content: "hi" }] }))])
    const final = steps.at(-1)!
    expect(final).not.toContain("d".repeat(500))
    expect(final).toContain("The complete client tool definitions for this response were delivered verbatim in the earlier contract loading steps.")
    expect(final).toContain("Choose whether to call a client tool or answer the user.")
    expect(final).toContain("meridian_parallel")
  })

  it("splits one tool definition larger than a step into labeled fragments", () => {
    const giant = { name: "giant", description: "g".repeat(50_000), input_schema: { type: "object" } }
    const small = { name: "small", description: "s".repeat(1500), input_schema: { type: "object" } }
    const steps = plan({ tools: [small, giant], messages: [{ role: "user", content: "SKIP_TOOLS hi" }] })
    expectWithinLimits(steps)
    const loaded = parts(steps, AG_CONTRACT_PREFIX, /^Client tool definitions, part \d+\/\d+: /)
    expect(JSON.parse(loaded[0]!.body)).toEqual([small])
    // The parallel batch tool follows the client's definitions in its own whole-definition part.
    expect(JSON.parse(loaded.at(-1)!.body)).toEqual([parallelAgTool(request({ tools: [small, giant], messages: [{ role: "user", content: "hi" }] }))])
    const fragments = loaded.slice(1, -1)
    expect(fragments.length).toBeGreaterThan(1)
    fragments.forEach((part, at) => expect(part.label).toContain(`fragment ${at + 1}/${fragments.length} of the JSON definition of tool giant`))
    expect(JSON.parse(fragments.map(part => part.body).join(""))).toEqual(giant)
  })

  it("orders contract, history, request parts and final, keeping history units intact", () => {
    const pairs: AgMessage[] = Array.from({ length: 6 }, (_, i): AgMessage[] => [
      { role: "assistant", content: [{ type: "tool_use", id: `tool_${i}`, name: "lookup", input: { key: String(i) } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: `tool_${i}`, content: "r".repeat(6000) }] },
    ]).flat()
    const steps = plan({
      system: "s".repeat(30_000),
      messages: [{ role: "user", content: "old goal" }, ...pairs, { role: "assistant", content: "done" }, { role: "user", content: "SKIP_TOOLS " + "q".repeat(30_000) }],
    })
    expectWithinLimits(steps)
    const kinds = steps.map(step => step.startsWith(AG_CONTRACT_PREFIX) ? "contract" : step.startsWith(AG_HISTORY_PREFIX) ? "history" : step.startsWith(AG_REQUEST_PREFIX) ? "request" : "final")
    expect(kinds.at(-1)).toBe("final")
    expect(kinds).toEqual([...kinds].sort((a, b) => ["contract", "history", "request", "final"].indexOf(a) - ["contract", "history", "request", "final"].indexOf(b)))
    expect(new Set(kinds)).toEqual(new Set(["contract", "history", "request", "final"]))
    expect(steps.at(-1)).toStartWith("The earlier input steps contain the client's operating contract (client system instructions in 2 part(s)), completed conversation history, verbatim parts of the current user message (text T1.1 in")
  })

  it("moves only current request text on a continuation, whose conversation already holds the contract", () => {
    const system = "SYSTEM_MARK " + "s".repeat(30_000)
    const big = Array.from({ length: 20 }, (_, i) => ({ name: `tool_${i}`, description: "d".repeat(1000), input_schema: { type: "object" } }))
    const message = "SKIP_TOOLS " + "c".repeat(40_000)
    const steps = planAgSplit(request({ system, tools: big, messages: [{ role: "user", content: message }] }), [], "", LIMIT, 12, TOKENS, "earlier")
    expectWithinLimits(steps)
    expect(steps.some(step => step.startsWith(AG_CONTRACT_PREFIX))).toBe(false)
    expect(parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 /).map(part => part.body).join("")).toBe(message)
    const final = steps.at(-1)!
    expect(final).toContain("The JSON below contains new messages for this ongoing client conversation.")
    expect(final).toContain("The client system instructions given earlier in this Antigravity conversation still apply unchanged.")
    expect(final).not.toContain("SYSTEM_MARK")
    expect(final).not.toContain('"description":"ddd')
  })

  it("moves definitions a continuation must resend, never the system text", () => {
    const system = "SYSTEM_MARK " + "s".repeat(180_000)
    // About 190 KB of definitions: more than the final step can hold beside the request.
    const many = Array.from({ length: 53 }, (_, i) => ({ name: `tool_${i}`, description: "d".repeat(3500), input_schema: { type: "object" } }))
    const message = "SKIP_TOOLS " + "c".repeat(200_000)
    const parsed = request({ system, tools: many, messages: [{ role: "user", content: message }] })
    const steps = planAgSplit(parsed, [], "", 180_000, 12, 52_000, "inline")
    expect(steps.join("")).not.toContain("SYSTEM_MARK")
    expect(steps.some(step => step.startsWith(AG_CONTRACT_PREFIX + "Client system instructions"))).toBe(false)
    const loaded = parts(steps, AG_CONTRACT_PREFIX, /^Client tool definitions, part \d+\/\d+: /)
    expect(loaded.flatMap(part => JSON.parse(part.body))).toEqual([...many, parallelAgTool(parsed)])
    expect(parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 /).map(part => part.body).join("")).toBe(message)
    const final = steps.at(-1)!
    expect(final).toContain("The JSON below contains new messages for this ongoing client conversation.")
    expect(final).toContain("were delivered verbatim in the earlier contract loading steps")
    expect(final).not.toContain('"description":"ddd')
  })

  it("names only what a continuation sends when its final step cannot fit", () => {
    const messages: AgMessage[] = [
      { role: "user", content: "Run lookup" },
      { role: "assistant", content: [{ type: "tool_use", id: "tool_1", name: "lookup", input: { key: "a" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_1", content: "R".repeat(40_000) }] },
    ]
    const parsed = request({ system: "S".repeat(5000), messages })
    expect(() => planAgSplit(parsed, [], "", LIMIT, 12, TOKENS, "earlier"))
      .toThrow(/after moving current request text into earlier input steps; .* \(tools \d+ bytes ~\d+ tokens; messages \d+ bytes ~\d+ tokens\)$/)
    expect(() => planAgSplit(parsed, [], "", LIMIT, 12, TOKENS, "inline"))
      .toThrow(/after moving the permitted tool definitions and current request text into earlier input steps; .* \(tools \d+ bytes ~\d+ tokens; messages \d+ bytes ~\d+ tokens\)$/)
  })

  it("names the step cap and a size breakdown when the split needs too many steps", () => {
    expect(() => plan({ system: "x".repeat(2000), messages: [{ role: "user", content: "z".repeat(100_000) }] }, 3))
      .toThrow(/^prompt is too long: split input needs more than 3 input steps \(tools \d+ bytes ~\d+ tokens; system 2000 bytes ~500 tokens; messages \d+ bytes ~\d+ tokens\); compact the conversation or raise MERIDIAN_AGY_HISTORY_MAX_STEPS$/)
  })

  it("does not split tool results and reports the size breakdown", () => {
    const messages: AgMessage[] = [
      { role: "user", content: "Run lookup" },
      { role: "assistant", content: [{ type: "tool_use", id: "tool_1", name: "lookup", input: { key: "a" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_1", content: "R".repeat(40_000) }] },
    ]
    expect(() => plan({ messages })).toThrow(/^prompt is too long: the final input step is \d+ bytes ~\d+ tokens \(limits 20000 bytes, 6000 tokens\) .*tool calls, tool results and system steering cannot be split \(tools \d+ bytes ~\d+ tokens; system 0 bytes ~0 tokens; messages \d+ bytes ~\d+ tokens\)$/)
  })

  it("inlines tool definitions by default and references them when the contract is primed", () => {
    const parsed = request({ messages: [{ role: "user", content: "hi" }] })
    const parallel = JSON.stringify(parallelAgTool(parsed))
    expect(renderAgPrompt(parsed)).toContain("The complete client tool definitions for this response follow.")
    expect(renderAgPrompt(parsed)).toContain(JSON.stringify(tools))
    expect(renderAgPrompt(parsed)).toContain(parallel)
    const primed = renderAgPrompt(parsed, [], { contractPrimed: true })
    expect(primed).not.toContain(JSON.stringify(tools))
    expect(primed).not.toContain(parallel)
    expect(primed).toContain("call the meridian_client MCP tool meridian_parallel with {calls:[{name,arguments},...]}")
  })

  it("references the unchanged contract on a continuation and keeps per-turn tool controls inline", () => {
    const parsed = request({ system: "SYSTEM_MARK", messages: [{ role: "user", content: "hi" }] })
    const reference = "The client system instructions given earlier in this Antigravity conversation still apply unchanged."
    expect(renderAgPrompt(parsed)).toContain("Client system instructions:\nSYSTEM_MARK")
    const warm = renderAgPrompt(parsed, [], { continuation: "earlier" })
    expect(warm).toContain(reference)
    expect(warm).not.toContain("SYSTEM_MARK")
    expect(warm).not.toContain(JSON.stringify(tools))
    expect(warm).toContain("The client tool definitions given earlier in this Antigravity conversation still apply unchanged.")
    // Parallel enablement and its enum follow tool_choice, which a continuation may change.
    expect(warm).toContain(JSON.stringify(parallelAgTool(parsed)))
    const serial = request({ system: "SYSTEM_MARK", tool_choice: { type: "auto", disable_parallel_tool_use: true }, messages: [{ role: "user", content: "hi" }] })
    expect(renderAgPrompt(serial, [], { continuation: "earlier" })).not.toContain("meridian_parallel")
    // A permitted tool agy has not seen yet is delivered with the current permitted definitions; the system text is not.
    const unseen = renderAgPrompt(parsed, [], { continuation: "inline" })
    expect(unseen).toContain(reference)
    expect(unseen).not.toContain("SYSTEM_MARK")
    expect(unseen).toContain("The complete client tool definitions for this response follow.")
    expect(unseen).toContain(JSON.stringify(tools))
  })

  it("primes the parallel batch tool with the client tools so the final step carries no tool-name enum", () => {
    const named = Array.from({ length: 40 }, (_, i) => ({ name: `tool_with_a_long_descriptive_name_${i}`, description: "d".repeat(300), input_schema: { type: "object" } }))
    const steps = plan({ tools: named, messages: [{ role: "user", content: "SKIP_TOOLS hi" }] })
    expectWithinLimits(steps)
    const final = steps.at(-1)!
    expect(final).toStartWith("The earlier input steps contain the client's operating contract (client tool definitions in")
    expect(final).not.toContain('"enum":[')
    expect(final).not.toContain("tool_with_a_long_descriptive_name_")
    const loaded = parts(steps, AG_CONTRACT_PREFIX, /^Client tool definitions, part \d+\/\d+: /)
    expect(loaded.flatMap(part => JSON.parse(part.body)).at(-1)).toEqual(parallelAgTool(request({ tools: named, messages: [{ role: "user", content: "hi" }] })))
  })

  it("plans nine dense mid-sized text blocks at the default token limit by shrinking anchors", () => {
    const content = Array.from({ length: 9 }, (_, i) => ({ type: "text", text: `BLOCK_${i} ` + "\u6f22".repeat(2100) }))
    const steps = planAgSplit(request({ messages: [{ role: "user", content }] }), [], "", 180_000, 12, 52_000)
    for (const step of steps) {
      expect(Buffer.byteLength(step)).toBeLessThanOrEqual(180_000)
      expect(estimateAgTextTokens(step)).toBeLessThanOrEqual(52_000)
    }
    const anchored = conversation(steps.at(-1)!)[0]!.content
    if (typeof anchored === "string") throw new Error("block content must stay blocks")
    const loaded = parts(steps, AG_REQUEST_PREFIX, /^Text T1\.\d+ of the current request, part \d+\/\d+:\n$/)
    expect(loaded.length).toBeGreaterThan(0)
    for (const [index, block] of content.entries()) {
      const label = `T1.${index + 1}`
      const own = loaded.filter(part => part.label.startsWith(`Text ${label} `))
      const text = (anchored[index] as { text: string }).text
      if (own.length) {
        expect(own.map(part => part.body).join("")).toBe(block.text)
        expect(text).toContain(`Meridian abbreviated text ${label} here.`)
      } else expect(text).toBe(block.text)
    }
  })

  it("keeps trailing steering verbatim in the final step and never primes the typed request as history", () => {
    const typed = "TYPED_HEAD " + "t".repeat(30_000) + " TYPED_TAIL"
    const parsed = request({ messages: [{ role: "user", content: typed }, { role: "system", content: "STEERING_NOTE stay concise" }] })
    const steps = planAgSplit(parsed, [], "", 10_000, 12, TOKENS)
    for (const step of steps) expect(Buffer.byteLength(step)).toBeLessThanOrEqual(10_000)
    expect(steps.some(step => step.startsWith(AG_HISTORY_PREFIX))).toBe(false)
    const loaded = parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 of the current request, part \d+\/\d+:\n$/)
    expect(loaded.map(part => part.body).join("")).toBe(typed)
    const final = conversation(steps.at(-1)!)
    expect(final).toHaveLength(2)
    expect(final[0]!.content).toContain("Meridian abbreviated text T1.1 here.")
    expect(final[1]).toEqual({ role: "user", content: [{ type: "text", text: "[system]\nSTEERING_NOTE stay concise" }] })
  })

  it("keeps steering from before the goal in the final step and never packs it into history", () => {
    const typed = "SKIP_TOOLS NEW_GOAL " + "n".repeat(30_000)
    const parsed = request({ messages: [
      { role: "user", content: "OLD_QUESTION" }, { role: "system", content: "STEERING_MID keep answers short" },
      { role: "assistant", content: "OLD_ANSWER " + "a".repeat(8000) }, { role: "user", content: typed },
    ] })
    const steps = planAgSplit(parsed, [], "", 10_000, 12, TOKENS)
    for (const step of steps) expect(Buffer.byteLength(step)).toBeLessThanOrEqual(10_000)
    const history = steps.filter(step => step.startsWith(AG_HISTORY_PREFIX))
    expect(history.map(conversation).flat().map(message => JSON.stringify(message.content).slice(0, 14))).toEqual(['"OLD_QUESTION"', '"OLD_ANSWER aa'])
    const final = conversation(steps.at(-1)!)
    expect(final[0]).toEqual({ role: "user", content: [{ type: "text", text: "[system]\nSTEERING_MID keep answers short" }] })
    expect(JSON.stringify(final[1]!.content)).toContain("NEW_GOAL")
  })

  it("leaves an answered request in history when only steering follows it", () => {
    const parsed = request({ messages: [
      { role: "user", content: "ANSWERED_QUESTION " + "q".repeat(6000) }, { role: "assistant", content: "THE_ANSWER " + "a".repeat(6000) },
      { role: "system", content: "STEERING_AFTER be brief" },
    ] })
    const steps = planAgSplit(parsed, [], "", 10_000, 12, TOKENS)
    const history = steps.filter(step => step.startsWith(AG_HISTORY_PREFIX)).map(conversation).flat()
    expect(history.map(message => message.role)).toEqual(["user", "assistant"])
    expect(JSON.stringify(history)).toContain("ANSWERED_QUESTION")
    expect(JSON.stringify(history)).not.toContain("STEERING_AFTER")
    expect(conversation(steps.at(-1)!)).toEqual([{ role: "user", content: [{ type: "text", text: "[system]\nSTEERING_AFTER be brief" }] }])
  })

  it("names system steering, not only tool work, when unsplittable steering keeps the final step too large", () => {
    const parsed = request({ messages: [{ role: "user", content: "SKIP_TOOLS question" }, { role: "system", content: "STEER " + "s".repeat(30_000) }] })
    expect(() => planAgSplit(parsed, [], "", 10_000, 12, TOKENS))
      .toThrow(/tool calls, tool results and system steering cannot be split \(tools \d+ bytes ~\d+ tokens; system 0 bytes ~0 tokens; messages \d+ bytes ~\d+ tokens; steering 30015 bytes ~\d+ tokens\)$/)
  })

  it("restarts with smaller anchors instead of failing at the step cap", () => {
    const content = [["A", 15_000], ["B", 1690], ["C", 1690], ["D", 1690], ["E", 515]].map(([fill, size]) => ({ type: "text", text: String(fill).repeat(Number(size)) }))
    const steps = planAgSplit(request({ system: "S".repeat(2000), messages: [{ role: "user", content }] }), [], "", 10_000, 5, TOKENS)
    expect(steps.length).toBeLessThanOrEqual(5)
    for (const step of steps) {
      expect(Buffer.byteLength(step)).toBeLessThanOrEqual(10_000)
      expect(estimateAgTextTokens(step)).toBeLessThanOrEqual(TOKENS)
    }
  })

  it("plans twelve dense text blocks within the default step cap", () => {
    const content = Array.from({ length: 12 }, (_, i) => ({ type: "text", text: `BLOCK_${i} ` + "\u6f22".repeat(3000) }))
    const steps = planAgSplit(request({ messages: [{ role: "user", content }] }), [], "", 180_000, 12, 52_000)
    expect(steps.length).toBeLessThanOrEqual(12)
    for (const step of steps) expect(estimateAgTextTokens(step)).toBeLessThanOrEqual(52_000)
  })

  it("primes a large attachment text in the final user message as current-request parts", () => {
    const document = "Document notes.txt:\nDOC_HEAD " + "d".repeat(30_000) + " DOC_TAIL"
    const parsed = request({ messages: [{ role: "user", content: [{ type: "text", text: document }] }] })
    markAgAttachmentText(blocks(parsed.messages[0]!)[0]!)
    const steps = planAgSplit(parsed, [], "", 10_000, 12, TOKENS)
    for (const step of steps) expect(Buffer.byteLength(step)).toBeLessThanOrEqual(10_000)
    expect(steps.some(step => step.startsWith(AG_HISTORY_PREFIX))).toBe(false)
    const loaded = parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 of the current request, part \d+\/\d+:\n$/)
    expect(loaded.length).toBeGreaterThan(1)
    expect(loaded.map(part => part.body).join("")).toBe(document)
    const final = conversation(steps.at(-1)!)
    expect(final).toHaveLength(1)
    const anchored = JSON.stringify(final[0]!.content)
    expect(anchored).toContain("DOC_HEAD")
    expect(anchored).toContain("DOC_TAIL")
    expect(anchored).toContain("Meridian abbreviated text T1.1 here.")
  })

  it("keeps an oversized typed goal current when an attachment-only message follows it", () => {
    const typed = "SKIP_TOOLS GOAL_HEAD " + "g".repeat(30_000)
    const parsed = request({ messages: [{ role: "user", content: typed }, { role: "user", content: [{ type: "text", text: "Meridian image attachment (image/png): use view_file to inspect exactly /tmp/a.png" }] }] })
    markAgAttachmentText(blocks(parsed.messages[1]!)[0]!)
    const steps = planAgSplit(parsed, [], "", 10_000, 12, TOKENS)
    expect(steps.some(step => step.startsWith(AG_HISTORY_PREFIX))).toBe(false)
    expect(parts(steps, AG_REQUEST_PREFIX, /^Text T1\.1 of the current request, part \d+\/\d+:\n$/).map(part => part.body).join("")).toBe(typed)
    expect(JSON.stringify(conversation(steps.at(-1)!)[1])).toContain("Meridian image attachment")
  })
})

/**
 * toolResultLimits — opt-in size limits for client tool results, derived from
 * the model's context window or explicit byte overrides.
 *
 * Pure unit tests (no mocks). Covers disabled-by-default semantics, env overrides,
 * strict turn byte bounds (including notices and non-text/image blocks),
 * UTF-8 / surrogate-pair slicing, fresh-replay per-turn consistency,
 * out-of-band headers, and opt-in note gating.
 */
import { describe, it, expect } from "bun:test"
import {
  byteLength,
  capClientToolResults,
  capStructuredToolResults,
  contentBlockBytes,
  createToolResultBudget,
  formatBytes,
  formatWithheldHeaders,
  formatWithheldNote,
  isToolResultLimitsActive,
  isToolResultNoteEnabled,
  priorSameTurnPrefix,
  resolveToolResultLimits,
  sliceUtf8Safe,
  TOOL_RESULTS_WITHHELD_HEADER,
  TOOL_RESULTS_WITHHELD_LIVE_HEADER,
  TOOL_RESULTS_WITHHELD_TOOLS_HEADER,
  ESTIMATED_BYTES_PER_TOKEN,
} from "../proxy/toolResultLimits"

const NO_ENV: Record<string, string | undefined> = {}

describe("resolveToolResultLimits", () => {
  it("disables limits by default when no limit env var is set", () => {
    const wide = resolveToolResultLimits(1_000_000, NO_ENV)
    expect(wide.windowTokens).toBe(1_000_000)
    expect(wide.perResultBytes).toBe(Infinity)
    expect(wide.perTurnBytes).toBe(Infinity)
    expect(isToolResultLimitsActive(wide)).toBe(false)

    const standard = resolveToolResultLimits(200_000, NO_ENV)
    expect(standard.windowTokens).toBe(200_000)
    expect(standard.perResultBytes).toBe(Infinity)
    expect(standard.perTurnBytes).toBe(Infinity)
    expect(isToolResultLimitsActive(standard)).toBe(false)
  })

  it("falls back to a 200k window when the caller has none", () => {
    expect(resolveToolResultLimits(Number.NaN, NO_ENV).windowTokens).toBe(200_000)
    expect(resolveToolResultLimits(0, NO_ENV).windowTokens).toBe(200_000)
    expect(resolveToolResultLimits(-50, NO_ENV).windowTokens).toBe(200_000)
  })

  it("derives opt-in percentage limits from the model's context window and treats 0 as unlimited", () => {
    const wide = resolveToolResultLimits(1_000_000, { MERIDIAN_MAX_TOOL_RESULT_PCT: "5", MERIDIAN_MAX_TURN_RESULTS_PCT: "20" })
    expect(wide.perResultBytes).toBe(1_000_000 * 5 / 100 * ESTIMATED_BYTES_PER_TOKEN)
    expect(wide.perTurnBytes).toBe(1_000_000 * 20 / 100 * ESTIMATED_BYTES_PER_TOKEN)
    expect(isToolResultLimitsActive(wide)).toBe(true)

    const disabledTurn = resolveToolResultLimits(1_000_000, { MERIDIAN_MAX_TOOL_RESULT_PCT: "1", MERIDIAN_MAX_TURN_RESULTS_PCT: "0" })
    expect(disabledTurn.perResultBytes).toBe(20_000)
    expect(disabledTurn.perTurnBytes).toBe(Infinity)
    expect(isToolResultLimitsActive(disabledTurn)).toBe(true)
  })

  it("lets an absolute byte override win over percentage overrides, including 0", () => {
    expect(resolveToolResultLimits(1_000_000, { MERIDIAN_MAX_TOOL_RESULT_PCT: "5", MERIDIAN_MAX_TOOL_RESULT_BYTES: "65536" }).perResultBytes).toBe(65536)
    expect(resolveToolResultLimits(1_000_000, { MERIDIAN_MAX_TOOL_RESULT_PCT: "5", MERIDIAN_MAX_TOOL_RESULT_BYTES: "0" }).perResultBytes).toBe(Infinity)
    expect(isToolResultLimitsActive(resolveToolResultLimits(1_000_000, { MERIDIAN_MAX_TOOL_RESULT_PCT: "5", MERIDIAN_MAX_TOOL_RESULT_BYTES: "0" }))).toBe(false)
  })

  it("treats non-numeric, empty, or negative overrides as disabled", () => {
    const invalid = resolveToolResultLimits(1_000_000, {
      MERIDIAN_MAX_TOOL_RESULT_PCT: "lots",
      MERIDIAN_MAX_TURN_RESULTS_PCT: "   ",
      MERIDIAN_MAX_TOOL_RESULT_BYTES: "-3",
    })
    expect(invalid.perResultBytes).toBe(Infinity)
    expect(invalid.perTurnBytes).toBe(Infinity)
    expect(isToolResultLimitsActive(invalid)).toBe(false)
  })
})

describe("isToolResultNoteEnabled", () => {
  it("is disabled by default and requires strict truthy opt-in", () => {
    expect(isToolResultNoteEnabled(NO_ENV)).toBe(false)
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "0" })).toBe(false)
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "false" })).toBe(false)
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "1" })).toBe(true)
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "true" })).toBe(true)
  })

  it("lets MERIDIAN_NO_TOOL_RESULT_NOTE=1/true override opt-in", () => {
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "1", MERIDIAN_NO_TOOL_RESULT_NOTE: "1" })).toBe(false)
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "true", MERIDIAN_NO_TOOL_RESULT_NOTE: "true" })).toBe(false)
    expect(isToolResultNoteEnabled({ MERIDIAN_TOOL_RESULT_NOTE: "1", MERIDIAN_NO_TOOL_RESULT_NOTE: "0" })).toBe(true)
  })
})

describe("sliceUtf8Safe", () => {
  it("never exceeds maxBytes and never splits UTF-8 sequences or UTF-16 surrogate pairs", () => {
    const mixed = "A😀B🚀C中D文E"
    for (let max = 0; max <= byteLength(mixed) + 2; max++) {
      const sliced = sliceUtf8Safe(mixed, max)
      expect(byteLength(sliced)).toBeLessThanOrEqual(max)
      // Must be valid well-formed UTF-16 (no lone surrogate code units)
      expect(sliced.isWellFormed()).toBe(true)
    }
    expect(sliceUtf8Safe("😀😀", 3)).toBe("")
    expect(sliceUtf8Safe("😀😀", 4)).toBe("😀")
    expect(sliceUtf8Safe("😀😀", 7)).toBe("😀")
    expect(sliceUtf8Safe("😀😀", 8)).toBe("😀😀")
  })
})

describe("createToolResultBudget", () => {
  const limits = { windowTokens: 200_000, perResultBytes: 1_000, perTurnBytes: 2_500 }

  it("passes a result under both limits through unchanged", () => {
    const budget = createToolResultBudget(limits)
    const text = "x".repeat(900)
    expect(budget.fit(text, "read_file")).toBe(text)
    expect(budget.cuts).toHaveLength(0)
  })

  it("replaces an oversized result by a bounded notice that names the tool, the sizes and a sample", () => {
    const budget = createToolResultBudget(limits)
    const text = "SAMPLE-START " + "0123456789abcdef-".repeat(400)
    const fitted = budget.fit(text, "grep")
    expect(fitted).not.toBe(text)
    expect(fitted).toContain("[Tool result withheld by the proxy]")
    expect(fitted).toContain("`grep` result is 7 KB")
    expect(fitted).toContain("above the 1 KB the proxy accepts for one result")
    expect(fitted).toContain("200,000-token context")
    expect(fitted).toContain("SAMPLE-START")
    expect(byteLength(fitted)).toBeLessThanOrEqual(limits.perResultBytes)
    expect(budget.cuts).toEqual([{ tool: "grep", originalBytes: byteLength(text), limitBytes: 1_000, reason: "result" }])
  })

  it("enforces the per-turn total across several results and counts emitted notices against the budget", () => {
    const budget = createToolResultBudget(limits)
    const chunk = "y".repeat(900)
    expect(budget.fit(chunk, "read_file")).toBe(chunk)
    expect(budget.fit(chunk, "read_file")).toBe(chunk)
    const third = budget.fit(chunk, "read_file")
    expect(third).toContain("withheld")
    expect(byteLength(third)).toBeLessThanOrEqual(700)
    expect(byteLength(chunk) * 2 + byteLength(third)).toBeLessThanOrEqual(limits.perTurnBytes)
    expect(budget.cuts).toHaveLength(1)
    expect(budget.cuts[0]!.reason).toBe("turn")
    expect(budget.cuts[0]!.limitBytes).toBe(700)
  })

  it("strictly bounds total turn bytes even when hundreds of oversized results arrive under a tight cap", () => {
    const tightLimits = { windowTokens: 200_000, perResultBytes: 500, perTurnBytes: 1_200 }
    const budget = createToolResultBudget(tightLimits)
    let totalEmitted = 0
    for (let i = 0; i < 250; i++) {
      const out = budget.fit("q".repeat(1_000), `tool_${i}`)
      expect(byteLength(out)).toBeLessThanOrEqual(tightLimits.perResultBytes)
      totalEmitted += byteLength(out)
    }
    expect(budget.cuts).toHaveLength(250)
    expect(totalEmitted).toBeLessThanOrEqual(tightLimits.perTurnBytes)
  })

  it("strictly obeys a tiny byte limit even when shorter than the compact header", () => {
    const tinyBudget = createToolResultBudget({ windowTokens: 200_000, perResultBytes: 10, perTurnBytes: 10 })
    const out = tinyBudget.fit("hello world this is oversized", "grep")
    expect(byteLength(out)).toBeLessThanOrEqual(10)
    expect(tinyBudget.fit("second oversized", "grep")).toBe("")
  })

  it("measures bytes, not characters", () => {
    const budget = createToolResultBudget({ ...limits, perResultBytes: 10 })
    expect(budget.fit("ação!", "t")).toBe("ação!") // 7 bytes
    const cut = budget.fit("açãoçã!", "t")
    expect(byteLength(cut)).toBeLessThanOrEqual(10)
    expect(budget.cuts).toHaveLength(1)
  })

  it("formats sizes for people", () => {
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(100_000)).toBe("100 KB")
    expect(formatBytes(3_810_000)).toBe("3.81 MB")
    expect(formatBytes(Infinity)).toBe("unlimited")
  })
})

describe("formatWithheldNote & formatWithheldHeaders", () => {
  const limits = resolveToolResultLimits(1_000_000, {
    MERIDIAN_MAX_TOOL_RESULT_PCT: "5",
    MERIDIAN_MAX_TURN_RESULTS_PCT: "20",
  }) // 100 KB / 400 KB

  it("returns empty note and headers when nothing was withheld", () => {
    expect(formatWithheldNote([], limits)).toBe("")
    expect(formatWithheldHeaders([], [])).toEqual({})
  })

  it("names each withheld result, the limit and its share of the window, and ends with a blank line", () => {
    const note = formatWithheldNote([
      { tool: "grep", originalBytes: 127_140_000, limitBytes: 100_000, reason: "result" },
      { tool: "grep", originalBytes: 781_000, limitBytes: 100_000, reason: "result" },
    ], limits)
    expect(note).toBe(
      "[meridian] Withheld 2 tool results before they reached the model: grep 127.14 MB, grep 781 KB. " +
      "Limit: 100 KB per result (5% of the 1,000,000-token window). The model got a notice with a sample instead.\n\n",
    )
  })

  it("uses the singular and mentions the per-turn limit when that is what hit", () => {
    const note = formatWithheldNote([{ tool: "read_file", originalBytes: 90_000, limitBytes: 12_000, reason: "turn" }], limits)
    expect(note.startsWith("[meridian] Withheld 1 tool result before they reached the model: read_file 90 KB. ")).toBe(true)
    expect(note).toContain("Limit: 400 KB per turn (20% of the 1,000,000-token window).")
  })

  it("formats deduplicated bounded out-of-band headers for live and historical cuts", () => {
    const headers = formatWithheldHeaders(
      [
        { tool: "grep", originalBytes: 5_000, limitBytes: 1_000, reason: "result" },
        { tool: "read_file", originalBytes: 5_000, limitBytes: 1_000, reason: "result" },
        { tool: "grep", originalBytes: 6_000, limitBytes: 1_000, reason: "result" },
      ],
      [{ tool: "grep", originalBytes: 6_000, limitBytes: 1_000, reason: "result" }],
    )
    expect(headers).toEqual({
      [TOOL_RESULTS_WITHHELD_HEADER]: "3",
      [TOOL_RESULTS_WITHHELD_LIVE_HEADER]: "1",
      [TOOL_RESULTS_WITHHELD_TOOLS_HEADER]: "grep,read_file",
    })
  })
})

describe("capStructuredToolResults", () => {
  const names = new Map([["toolu_1", { name: "grep" }], ["toolu_2", { name: "read_file" }], ["toolu_3", { name: "view" }]])
  const limits = { windowTokens: 200_000, perResultBytes: 600, perTurnBytes: Infinity }

  it("counts text and non-text image blocks alike and replaces the entire withheld result content", () => {
    const budget = createToolResultBudget(limits)
    const bigText = "z".repeat(800)
    const bigImage = "A".repeat(2_000)
    const content = [
      { type: "text", text: "look at this" },
      { type: "tool_result", tool_use_id: "toolu_1", content: bigText },
      { type: "tool_result", tool_use_id: "toolu_2", content: [{ type: "text", text: bigText }, { type: "image", source: { type: "base64", data: "AAAA" } }] },
      { type: "tool_result", tool_use_id: "toolu_3", content: [{ type: "image", source: { type: "base64", data: bigImage } }] },
      { type: "tool_result", tool_use_id: "toolu_2", content: "small" },
    ]
    const capped = capStructuredToolResults(content, budget, names) as Array<Record<string, unknown>>

    expect(capped).not.toBe(content)
    expect(capped[0]).toBe(content[0])
    expect(typeof capped[1]!.content).toBe("string")
    expect(String(capped[1]!.content)).toContain("`grep` result is 800 B")
    expect(capped[1]!.is_error).toBe(true)

    expect(typeof capped[2]!.content).toBe("string")
    expect(String(capped[2]!.content)).toContain("1 non-text block")
    expect(capped[2]!.is_error).toBe(true)

    expect(typeof capped[3]!.content).toBe("string")
    expect(contentBlockBytes(capped[3]!.content)).toBeLessThanOrEqual(limits.perResultBytes)
    expect(String(capped[3]!.content)).toContain("1 non-text block")
    expect(capped[3]!.is_error).toBe(true)

    expect(capped[4]).toBe(content[4])
    expect(budget.cuts.map((c) => c.tool)).toEqual(["grep", "read_file", "view"])
  })

  it("returns the same content when nothing is oversized, and non-array content untouched", () => {
    const budget = createToolResultBudget(limits)
    const content = [{ type: "tool_result", tool_use_id: "toolu_1", content: "small" }]
    expect(capStructuredToolResults(content, budget, names)).toBe(content)
    expect(capStructuredToolResults("plain", budget, names)).toBe("plain")
    expect(budget.cuts).toHaveLength(0)
  })
})

describe("capClientToolResults", () => {
  const names = new Map([
    ["toolu_1", { name: "grep" }],
    ["toolu_2", { name: "read_file" }],
    ["toolu_3", { name: "bash" }],
  ])
  const result = (id: string, text: string) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] })
  const call = (id: string) => ({ role: "assistant", content: [{ type: "tool_use", id, name: names.get(id)!.name, input: {} }] })

  it("is a complete no-op when limits are inactive (default)", () => {
    const limits = resolveToolResultLimits(1_000_000, NO_ENV)
    const huge = "h".repeat(50_000)
    const messages = [{ role: "user", content: "start" }, call("toolu_1"), result("toolu_1", huge)]
    const capped = capClientToolResults(messages, limits, names)
    expect(capped.cuts).toHaveLength(0)
    expect(capped.liveCuts).toHaveLength(0)
    expect(capped.messages).toEqual(messages)
    expect(capped.messages[2]).toBe(messages[2])
  })

  it("enforces per-turn budgets independently per turn so a fresh replay reproduces live aggregate cuts", () => {
    const limits = { windowTokens: 200_000, perResultBytes: 1_000, perTurnBytes: 700 }
    const chunk = "r".repeat(300)
    // Turn 1 live: 3 results * 300B = 900B > 700B, so #1 and #2 pass and #3 is withheld.
    const turn1Messages = [
      { role: "user", content: "start" },
      call("toolu_1"),
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: chunk },
          { type: "tool_result", tool_use_id: "toolu_2", content: chunk },
          { type: "tool_result", tool_use_id: "toolu_3", content: chunk },
        ],
      },
    ]
    const liveCapped = capClientToolResults(turn1Messages, limits, names)
    expect(liveCapped.liveCuts).toHaveLength(1)
    expect(liveCapped.liveCuts[0]!.tool).toBe("bash")

    // Turn 2 fresh replay: Turn 1 now has an assistant reply and a new user turn with its own results.
    const replayMessages = [
      ...turn1Messages,
      { role: "assistant", content: "narrowed it down" },
      call("toolu_2"),
      result("toolu_2", chunk),
    ]
    const replayCapped = capClientToolResults(replayMessages, limits, names)
    const replayedTurn1 = replayCapped.messages[2]!.content as Array<{ content: string; is_error?: boolean }>
    expect(replayedTurn1[0]!.content).toBe(chunk)
    expect(replayedTurn1[1]!.content).toBe(chunk)
    // Withheld live result #3 stays withheld on fresh replay!
    expect(replayedTurn1[2]!.content).toContain("withheld")
    expect(replayedTurn1[2]!.is_error).toBe(true)
    // Turn 2 gets its own fresh turn budget and keeps its 300B result untouched.
    expect(replayCapped.messages[5]).toBe(replayMessages[5])
    expect(replayCapped.cuts).toHaveLength(1)
    expect(replayCapped.cuts[0]!.tool).toBe("bash")
    expect(replayCapped.liveCuts).toHaveLength(0)
  })

  it("extracts same-partition prefixes and charges them on resumed deltas to match fresh replay byte-for-byte", () => {
    const limits = { windowTokens: 200_000, perResultBytes: 100, perTurnBytes: 100 }
    const firstHalf = "a".repeat(60)
    const secondHalf = "b".repeat(60)
    const fullTurn: Array<{ role: string; content: unknown }> = [
      { role: "user", content: "start" },
      { role: "assistant", content: [
        { type: "tool_use", id: "toolu_1", name: "grep", input: {} },
        { type: "tool_use", id: "toolu_2", name: "read_file", input: {} },
      ] },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: firstHalf },
          { type: "tool_result", tool_use_id: "toolu_2", content: secondHalf },
        ],
      },
    ]

    // Append-only block delta at boundary messages[2], content index 1
    const boundary = fullTurn[2]!
    const boundaryBlocks = boundary.content as unknown[]
    const prefix = priorSameTurnPrefix(fullTurn, 2, {
      ...boundary,
      content: boundaryBlocks.slice(0, 1),
    })
    expect(prefix).toHaveLength(1)

    const deltaOnly: Array<{ role: string; content: unknown }> = [{
      ...boundary,
      content: boundaryBlocks.slice(1),
    }]
    const resumed = capClientToolResults(deltaOnly, limits, names, { priorTurnPrefix: prefix })
    const fresh = capClientToolResults(fullTurn, limits, names)

    expect(resumed.cuts).toEqual([{ tool: "read_file", originalBytes: 60, limitBytes: 40, reason: "turn" }])
    expect(resumed.liveCuts).toEqual(resumed.cuts)
    expect(fresh.cuts).toEqual(resumed.cuts)
    const resumedNotice = (resumed.messages[0]!.content as Array<{ content: string }>)[0]!.content
    const freshNotice = (fresh.messages[2]!.content as Array<{ content: string }>)[1]!.content
    expect(resumedNotice).toBe(freshNotice)
    expect(byteLength(resumedNotice)).toBeLessThanOrEqual(40)

    // Consecutive user-message split across an already-withheld prior result
    const tightLimits = { windowTokens: 200_000, perResultBytes: 30, perTurnBytes: 50 }
    const multiMsgTurn = [
      { role: "user", content: "start" },
      call("toolu_1"),
      result("toolu_1", "x".repeat(45)), // > 30B -> compact notice consumes <= 30B of 50B turn cap
      result("toolu_2", "y".repeat(25)), // 25B fits alone (< 30B), but exceeds remaining after prior notice!
    ]
    const priorMsgs = priorSameTurnPrefix(multiMsgTurn, 3)
    expect(priorMsgs).toHaveLength(1)
    expect(priorSameTurnPrefix(multiMsgTurn, 2)).toHaveLength(0)

    const resumedSecondMsg = capClientToolResults(multiMsgTurn.slice(3), tightLimits, names, { priorTurnPrefix: priorMsgs })
    const freshMulti = capClientToolResults(multiMsgTurn, tightLimits, names)
    // Prior notice did NOT leak into delta's cuts/liveCuts, while the second msg hits identical limitBytes!
    expect(resumedSecondMsg.cuts).toHaveLength(1)
    expect(freshMulti.cuts).toHaveLength(2)
    expect(resumedSecondMsg.cuts[0]).toEqual(freshMulti.cuts[1])
  })
})

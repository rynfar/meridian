import { describe, expect, it } from "bun:test"
import { haikuThinkingCompatibilityError, thinkingCompatibilityError } from "../proxy/haikuCompatibility"

describe("Haiku 5.5 native thinking compatibility", () => {
  it("refuses explicit off rather than silently using provider-default adaptive thinking", () => {
    expect(haikuThinkingCompatibilityError("claude-haiku-5-5", { type: "disabled" })).toContain("thinking: disabled")
  })
  it("refuses an unqualified omitted display rather than silently changing its semantics", () => {
    expect(haikuThinkingCompatibilityError("claude-haiku-5-5", { type: "adaptive", display: "omitted" })).toContain("thinking.display: omitted")
  })
  it("keeps ordinary adaptive/manual-budget inputs and the default usable", () => {
    for (const thinking of [undefined, { type: "adaptive" }, { type: "enabled" }, { type: "adaptive", display: "summarized" }]) {
      expect(haikuThinkingCompatibilityError("claude-haiku-5-5", thinking)).toBeUndefined()
    }
  })
  it("does not apply a new-model restriction to legacy pins or unrelated models", () => {
    for (const model of [undefined, "claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-sonnet-5-5", "claude-haiku-future"]) {
      expect(haikuThinkingCompatibilityError(model, { type: "disabled" })).toBeUndefined()
      expect(haikuThinkingCompatibilityError(model, { type: "adaptive", display: "omitted" })).toBeUndefined()
    }
  })
})

describe("thinkingCompatibilityError", () => {
  it("rejects disabled and manual thinking on Opus and Sonnet 5.6 variants", () => {
    for (const model of [
      "claude-opus-5-6",
      "claude-sonnet-5-6",
      "claude-opus-5-6[1m]",
      "claude-sonnet-5-6[1m]",
      "  Claude-Opus-5-6[1m]  ",
      "  CLAUDE-SONNET-5-6  ",
      "claude-opus-5-6-20261221",
      "claude-sonnet-5-6-20261221",
    ]) {
      const normalized = model.trim().toLowerCase().replace(/\[1m\]$/, "")
      for (const thinking of [{ type: "disabled" }, { type: "enabled" }, { type: "enabled", display: "summarized" }]) {
        expect(thinkingCompatibilityError(model, thinking)).toBe(
          `${normalized} requires adaptive thinking. Omit thinking or use thinking.type: adaptive with effort.`,
        )
      }
      expect(thinkingCompatibilityError(model, { type: "adaptive" })).toBeUndefined()
      expect(thinkingCompatibilityError(model, { type: "adaptive", display: "summarized" })).toBeUndefined()
      expect(thinkingCompatibilityError(model, undefined)).toBeUndefined()
    }
  })

  it("normalizes before delegating to Haiku 5.5 rules", () => {
    expect(thinkingCompatibilityError("  CLAUDE-HAIKU-5-5[1m]  ", { type: "disabled" })).toContain("thinking: disabled")
    expect(thinkingCompatibilityError("claude-haiku-5-5", { type: "adaptive", display: "omitted" })).toContain("thinking.display: omitted")
    expect(thinkingCompatibilityError("claude-haiku-5-5", { type: "adaptive" })).toBeUndefined()
  })

  it("does not apply 5.6 restrictions to non-5.6 models or prefixes", () => {
    for (const model of [
      undefined,
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-opus-4-6",
      "claude-opus-5-60",
      "claude-sonnet-5-60",
      "claude-fable-5-2",
    ]) {
      expect(thinkingCompatibilityError(model, { type: "disabled" })).toBeUndefined()
      expect(thinkingCompatibilityError(model, { type: "enabled" })).toBeUndefined()
    }
  })
})

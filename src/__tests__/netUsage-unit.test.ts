/**
 * Unit tests for the pure net-usage helpers (MERIDIAN_NET_USAGE).
 *
 * The subtraction order is the contract: cache reads, then cache writes
 * (five-minute before one-hour), then uncached input, never below zero.
 */

import { describe, it, expect } from "bun:test"
import {
  NET_USAGE_PROBE_ALLOWANCE,
  createNetUsageCalibrator,
  overheadForModel,
  overheadFromProbe,
  parseNetUsageSetting,
  subtractOverhead,
  totalInputTokens,
  type NetUsageProbeTarget,
} from "../proxy/netUsage"

describe("parseNetUsageSetting", () => {
  it("is off when unset, empty, zero or unrecognized", () => {
    for (const raw of [undefined, "", "  ", "0", "off", "false", "-5", "1.5", "87x", "yes"]) {
      expect(parseNetUsageSetting(raw)).toEqual({ mode: "off" })
    }
  })

  it("reads a positive integer as a fixed overhead", () => {
    expect(parseNetUsageSetting("875")).toEqual({ mode: "fixed", tokens: 875 })
    expect(parseNetUsageSetting(" 12 ")).toEqual({ mode: "fixed", tokens: 12 })
  })

  it("reads a per-model list, with * as the fallback entry", () => {
    const setting = parseNetUsageSetting(" Claude-Haiku-4-5=697, claude-opus-4-8 = 874,*=870 ")
    expect(setting.mode).toBe("models")
    if (setting.mode !== "models") return
    expect([...setting.byModel]).toEqual([["claude-haiku-4-5", 697], ["claude-opus-4-8", 874], ["*", 870]])
    expect(parseNetUsageSetting("sonnet=0").mode).toBe("models")
  })

  it("turns a per-model list off as a whole when one entry is malformed", () => {
    for (const raw of ["a=1,b", "a=1,,b=2", "a=", "=5", "a=1.5", "a=-1", "a=1,a=2", "a=1;b=2", "a b=1", "a=1,auto"]) {
      expect(parseNetUsageSetting(raw)).toEqual({ mode: "off" })
    }
  })

  it("reads auto in any case", () => {
    expect(parseNetUsageSetting("auto")).toEqual({ mode: "auto" })
    expect(parseNetUsageSetting("AUTO")).toEqual({ mode: "auto" })
  })
})

describe("overheadForModel", () => {
  const byModel = new Map([["claude-haiku-4-5", 697], ["claude-opus-4-8", 874]])

  it("prefers the first listed name, compared case-insensitively", () => {
    expect(overheadForModel(byModel, "claude-opus-4-8", "claude-haiku-4-5")).toBe(874)
    expect(overheadForModel(byModel, "opus", "Claude-Opus-4-8")).toBe(874)
    expect(overheadForModel(byModel, undefined, "claude-haiku-4-5")).toBe(697)
  })

  it("falls back to * and then to zero", () => {
    expect(overheadForModel(byModel, "claude-sonnet-4-5")).toBe(0)
    expect(overheadForModel(new Map([...byModel, ["*", 870]]), "claude-sonnet-4-5")).toBe(870)
    expect(overheadForModel(new Map([["claude-sonnet-4-5", 0], ["*", 870]]), "claude-sonnet-4-5")).toBe(0)
  })
})

describe("subtractOverhead", () => {
  it("returns the same object when there is nothing to subtract", () => {
    const usage = { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 900 }
    expect(subtractOverhead(usage, 0)).toBe(usage)
    expect(subtractOverhead(usage, -3)).toBe(usage)
    const empty = { input_tokens: 0, output_tokens: 7 }
    expect(subtractOverhead(empty, 100)).toBe(empty)
  })

  it("takes a cached prefix out of cache reads and leaves the rest alone", () => {
    const usage = { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 883, cache_creation_input_tokens: 0 }
    expect(subtractOverhead(usage, 877)).toEqual({
      input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 6, cache_creation_input_tokens: 0,
    })
    expect(usage.cache_read_input_tokens).toBe(883)
  })

  it("continues into cache writes, then into uncached input", () => {
    expect(subtractOverhead(
      { input_tokens: 40, cache_read_input_tokens: 554, cache_creation_input_tokens: 344 }, 875,
    )).toEqual({ input_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 23 })
    expect(subtractOverhead(
      { input_tokens: 40, cache_read_input_tokens: 500, cache_creation_input_tokens: 300 }, 820,
    )).toEqual({ input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
  })

  it("takes an uncached prefix out of input tokens", () => {
    expect(subtractOverhead({ input_tokens: 702, output_tokens: 181 }, 697))
      .toEqual({ input_tokens: 5, output_tokens: 181 })
  })

  it("never goes below zero", () => {
    expect(subtractOverhead(
      { input_tokens: 3, cache_read_input_tokens: 10, cache_creation_input_tokens: 20 }, 5000,
    )).toEqual({ input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
  })

  it("keeps the cache_creation breakdown equal to its total, five-minute writes first", () => {
    const net = subtractOverhead({
      input_tokens: 9,
      cache_read_input_tokens: 100,
      cache_creation_input_tokens: 1000,
      cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 700 },
    }, 500)
    expect(net).toEqual({
      input_tokens: 9,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 600,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 600 },
    })
  })

  it("leaves unrelated usage fields untouched", () => {
    const net = subtractOverhead({
      input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 900,
      service_tier: "standard", cache_creation: null,
    }, 800)
    expect(net).toEqual({
      input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 100,
      service_tier: "standard", cache_creation: null,
    })
  })

  it("reduces a partial message_delta by the same amounts as its message_start", () => {
    const start = {
      input_tokens: 50, cache_read_input_tokens: 400, cache_creation_input_tokens: 300,
      cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 0 },
    }
    expect(subtractOverhead(start, 720).input_tokens).toBe(30)
    // The delta repeats only input and output; the cache counters it omits
    // already absorbed 700 of the 720.
    expect(subtractOverhead({ input_tokens: 50, output_tokens: 9 }, 720, start))
      .toEqual({ input_tokens: 30, output_tokens: 9 })
    // A delta without input counters is not given any.
    const outputOnly = { output_tokens: 9 }
    expect(subtractOverhead(outputOnly, 720, start)).toEqual({ output_tokens: 9 })
  })
})

describe("overheadFromProbe", () => {
  it("is the probe's whole prompt less the allowance for its own turn", () => {
    const usage = { input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 880 }
    expect(totalInputTokens(usage)).toBe(882)
    expect(overheadFromProbe(usage)).toBe(882 - NET_USAGE_PROBE_ALLOWANCE)
  })

  it("is zero for a missing or tiny usage", () => {
    expect(overheadFromProbe(undefined)).toBe(0)
    expect(overheadFromProbe({ input_tokens: 3 })).toBe(0)
  })
})

describe("createNetUsageCalibrator", () => {
  const target: NetUsageProbeTarget = { profileId: "default", adapter: "openai", requestModel: "claude-sonnet-4-5", shape: "a" }

  it("answers undefined until the background measurement lands, then the measured value", async () => {
    let calls = 0
    const calibrator = createNetUsageCalibrator({
      measure: async () => { calls += 1; return { input_tokens: 2, cache_creation_input_tokens: 880 } },
    })
    expect(calibrator.overheadFor(target)).toBeUndefined()
    expect(calibrator.overheadFor(target)).toBeUndefined()
    await calibrator.settled()
    expect(calibrator.overheadFor(target)).toBe(882 - NET_USAGE_PROBE_ALLOWANCE)
    expect(calls).toBe(1)
  })

  it("measures each request shape separately", async () => {
    const seen: string[] = []
    const calibrator = createNetUsageCalibrator({
      measure: async (t) => { seen.push(`${t.requestModel}/${t.shape}`); return { input_tokens: t.shape === "a" ? 716 : 916 } },
    })
    calibrator.overheadFor(target)
    calibrator.overheadFor({ ...target, shape: "b" })
    await calibrator.settled()
    expect(seen.sort()).toEqual(["claude-sonnet-4-5/a", "claude-sonnet-4-5/b"])
    expect(calibrator.overheadFor(target)).toBe(700)
    expect(calibrator.overheadFor({ ...target, shape: "b" })).toBe(900)
  })

  it("retries a failed measurement only after the retry interval", async () => {
    let clock = 1_000
    let calls = 0
    const failures: string[] = []
    const calibrator = createNetUsageCalibrator({
      measure: async () => {
        calls += 1
        if (calls === 1) throw new Error("upstream unavailable")
        if (calls === 2) return undefined
        return { input_tokens: 516 }
      },
      now: () => clock,
      retryMs: 500,
      onFailed: (_target, error) => { failures.push(error) },
    })
    expect(calibrator.overheadFor(target)).toBeUndefined()
    await calibrator.settled()
    expect(calibrator.overheadFor(target)).toBeUndefined()
    expect(calls).toBe(1)

    clock += 500
    expect(calibrator.overheadFor(target)).toBeUndefined()
    await calibrator.settled()
    expect(calls).toBe(2)
    expect(failures).toEqual(["upstream unavailable", "calibration returned no usage"])

    clock += 500
    calibrator.overheadFor(target)
    await calibrator.settled()
    expect(calibrator.overheadFor(target)).toBe(500)
    expect(calls).toBe(3)
  })

  it("hands the caller's context to the measurement", async () => {
    let received: Record<string, string> | undefined
    const calibrator = createNetUsageCalibrator<Record<string, string>>({
      measure: async (_t, context) => { received = context; return { input_tokens: 100 } },
    })
    calibrator.overheadFor(target, { "x-api-key": "k" })
    await calibrator.settled()
    expect(received).toEqual({ "x-api-key": "k" })
  })
})

/**
 * Unit tests for the compaction notice helpers (pure, no mocks).
 */
import { describe, it, expect } from "bun:test"
import {
  COMPACTION_HEADER,
  COMPACTION_TRIGGER_HEADER,
  describeCompaction,
  extractCompaction,
  formatCompactionHeaders,
  formatCompactionNote,
  isCompactionNoteEnabled,
} from "../proxy/compactionNote"

const boundary = (compact_metadata: Record<string, unknown>) => ({
  type: "system",
  subtype: "compact_boundary",
  compact_metadata,
  uuid: "u1",
  session_id: "s1",
})

describe("extractCompaction", () => {
  it("reads the SDK compact boundary", () => {
    expect(extractCompaction(boundary({ trigger: "auto", pre_tokens: 180_000, post_tokens: 42_000, duration_ms: 3_100 }))).toEqual({
      trigger: "auto",
      preTokens: 180_000,
      postTokens: 42_000,
      durationMs: 3_100,
    })
  })

  it("keeps a manual trigger and tolerates missing or non-finite fields", () => {
    expect(extractCompaction(boundary({ trigger: "manual", pre_tokens: 90_000 }))).toEqual({ trigger: "manual", preTokens: 90_000 })
    expect(extractCompaction(boundary({}))).toEqual({ trigger: "auto", preTokens: 0 })
    expect(extractCompaction(boundary({ pre_tokens: Number.NaN, post_tokens: -5, duration_ms: Infinity }))).toEqual({
      trigger: "auto",
      preTokens: 0,
    })
  })

  it("ignores every other SDK message", () => {
    expect(extractCompaction({ type: "system", subtype: "init", session_id: "s1" })).toBeUndefined()
    expect(extractCompaction({ type: "assistant", message: { content: [] } })).toBeUndefined()
    expect(extractCompaction({ type: "stream_event", event: { type: "message_start" } })).toBeUndefined()
    expect(extractCompaction(null)).toBeUndefined()
    expect(extractCompaction("compact_boundary")).toBeUndefined()
  })
})

describe("isCompactionNoteEnabled", () => {
  it("is disabled by default and requires explicit truthy values", () => {
    expect(isCompactionNoteEnabled({})).toBe(false)
    for (const falsy of ["0", "false", "FALSE", "no", "off", "", "   ", "enabled"]) {
      expect(isCompactionNoteEnabled({ MERIDIAN_COMPACTION_NOTE: falsy })).toBe(false)
    }
    for (const truthy of ["1", "true", " TRUE ", "yes", "on"]) {
      expect(isCompactionNoteEnabled({ MERIDIAN_COMPACTION_NOTE: truthy })).toBe(true)
    }
  })

  it("lets MERIDIAN_NO_COMPACTION_NOTE override opt-in strictly", () => {
    expect(isCompactionNoteEnabled({ MERIDIAN_COMPACTION_NOTE: "1", MERIDIAN_NO_COMPACTION_NOTE: "1" })).toBe(false)
    expect(isCompactionNoteEnabled({ MERIDIAN_COMPACTION_NOTE: "1", MERIDIAN_NO_COMPACTION_NOTE: "true" })).toBe(false)
    expect(isCompactionNoteEnabled({ MERIDIAN_COMPACTION_NOTE: "1", MERIDIAN_NO_COMPACTION_NOTE: "0" })).toBe(true)
    expect(isCompactionNoteEnabled({ MERIDIAN_COMPACTION_NOTE: "1", MERIDIAN_NO_COMPACTION_NOTE: "false" })).toBe(true)
  })
})

describe("formatCompactionHeaders", () => {
  it("formats count and deduplicated trigger headers", () => {
    expect(formatCompactionHeaders([])).toEqual({})
    expect(formatCompactionHeaders([{ trigger: "manual", preTokens: 90_000 }])).toEqual({
      [COMPACTION_HEADER]: "1",
      [COMPACTION_TRIGGER_HEADER]: "manual",
    })
    expect(
      formatCompactionHeaders([
        { trigger: "auto", preTokens: 180_000, postTokens: 42_000 },
        { trigger: "manual", preTokens: 50_000, postTokens: 12_000 },
        { trigger: "auto", preTokens: 90_000 },
      ]),
    ).toEqual({
      [COMPACTION_HEADER]: "3",
      [COMPACTION_TRIGGER_HEADER]: "auto,manual",
    })
  })
})

describe("formatCompactionNote", () => {
  it("names the trigger and both sizes, and ends with a blank line", () => {
    expect(formatCompactionNote({ trigger: "auto", preTokens: 180_000, postTokens: 42_000 })).toBe(
      "[meridian] Claude Code compacted this conversation's context automatically: 180,000 tokens before, 42,000 tokens after. " +
      "The model now sees the earlier turns as a summary.\n\n",
    )
  })

  it("says only what it knows when the size after is missing", () => {
    expect(formatCompactionNote({ trigger: "manual", preTokens: 90_000 })).toBe(
      "[meridian] Claude Code compacted this conversation's context on request: 90,000 tokens before. " +
      "The model now sees the earlier turns as a summary.\n\n",
    )
  })
})

describe("describeCompaction", () => {
  it("is one log line with the sizes and the duration when known", () => {
    expect(describeCompaction({ trigger: "auto", preTokens: 180_000, postTokens: 42_000, durationMs: 3_100 })).toBe(
      "context_compacted: auto compaction, 180,000 tokens before, 42,000 tokens after in 3100 ms",
    )
    expect(describeCompaction({ trigger: "manual", preTokens: 90_000 })).toBe(
      "context_compacted: manual compaction, 90,000 tokens before",
    )
  })
})

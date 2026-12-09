/**
 * Compaction notice.
 *
 * Claude Code compacts a session's context on its own once it grows past the
 * auto-compact threshold (or when asked to), and the SDK reports it as a
 * `system` message with subtype `compact_boundary`. Nothing else tells the
 * client: on Zed's side the thread looks intact while the model now reaches
 * the older turns only through a summary. These helpers extract metadata for
 * telemetry/headers and build opt-in user-facing notes. Pure: no I/O.
 */

export const COMPACTION_HEADER = "x-meridian-context-compacted"
export const COMPACTION_TRIGGER_HEADER = "x-meridian-context-compacted-trigger"

const TRUTHY_ENV = new Set(["1", "true", "yes", "on"])

function isTruthyEnv(value: string | undefined): boolean {
  return TRUTHY_ENV.has((value ?? "").trim().toLowerCase())
}

function nonNegativeFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

export interface Compaction {
  trigger: "auto" | "manual"
  preTokens: number
  postTokens?: number
  durationMs?: number
}

/**
 * Whether inline `[meridian] Claude Code compacted …` assistant notes are enabled.
 *
 * Opt-in and disabled by default (`MERIDIAN_COMPACTION_NOTE=1`). Setting
 * `MERIDIAN_NO_COMPACTION_NOTE=1` acts as a kill-switch over opt-in.
 */
export function isCompactionNoteEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (isTruthyEnv(env.MERIDIAN_NO_COMPACTION_NOTE)) return false
  return isTruthyEnv(env.MERIDIAN_COMPACTION_NOTE)
}

/** The compaction an SDK message reports, or undefined for any other message. */
export function extractCompaction(message: unknown): Compaction | undefined {
  if (!message || typeof message !== "object") return undefined
  const m = message as { type?: unknown; subtype?: unknown; compact_metadata?: unknown }
  if (m.type !== "system" || m.subtype !== "compact_boundary") return undefined
  const meta = (m.compact_metadata && typeof m.compact_metadata === "object" ? m.compact_metadata : {}) as {
    trigger?: unknown
    pre_tokens?: unknown
    post_tokens?: unknown
    duration_ms?: unknown
  }
  const postTokens = nonNegativeFinite(meta.post_tokens)
  const durationMs = nonNegativeFinite(meta.duration_ms)
  return {
    trigger: meta.trigger === "manual" ? "manual" : "auto",
    preTokens: nonNegativeFinite(meta.pre_tokens) ?? 0,
    ...(postTokens !== undefined ? { postTokens } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  }
}

/** Out-of-band HTTP headers describing compactions observed on a non-stream response. */
export function formatCompactionHeaders(compactions: readonly Compaction[]): Record<string, string> {
  if (compactions.length === 0) return {}
  return {
    [COMPACTION_HEADER]: String(compactions.length),
    [COMPACTION_TRIGGER_HEADER]: Array.from(new Set(compactions.map((c) => c.trigger))).join(","),
  }
}

function tokens(count: number): string {
  return `${count.toLocaleString("en-US")} tokens`
}

function sizeChange(compaction: Compaction): string {
  return compaction.postTokens === undefined
    ? `${tokens(compaction.preTokens)} before`
    : `${tokens(compaction.preTokens)} before, ${tokens(compaction.postTokens)} after`
}

/** One line for the proxy logs. */
export function describeCompaction(compaction: Compaction): string {
  const duration = compaction.durationMs === undefined ? "" : ` in ${compaction.durationMs} ms`
  return `context_compacted: ${compaction.trigger} compaction, ${sizeChange(compaction)}${duration}`
}

/** The note the person sees, ending in a blank line so the answer follows cleanly. */
export function formatCompactionNote(compaction: Compaction): string {
  const how = compaction.trigger === "manual" ? "on request" : "automatically"
  return (
    `[meridian] Claude Code compacted this conversation's context ${how}: ${sizeChange(compaction)}. ` +
    "The model now sees the earlier turns as a summary.\n\n"
  )
}

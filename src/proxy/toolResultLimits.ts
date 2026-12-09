/**
 * Opt-in size limits for client tool results before they reach the model.
 *
 * Disabled by default (`Infinity` limits when `MERIDIAN_MAX_TOOL_RESULT_PCT`,
 * `MERIDIAN_MAX_TURN_RESULTS_PCT`, and `MERIDIAN_MAX_TOOL_RESULT_BYTES` are
 * unset). When enabled, a result exceeding its per-result or per-turn byte
 * allowance (including non-text blocks and prior notices in the same turn) is
 * replaced with a bounded notice marked `is_error`, while all turns enforce
 * the same per-turn budget independently so fresh replays match live history.
 *
 * Pure leaf module: no I/O, no proxy imports.
 */

export const DEFAULT_RESULT_WINDOW_PCT = 5
export const DEFAULT_TURN_WINDOW_PCT = 20
export const ESTIMATED_BYTES_PER_TOKEN = 2
export const PREVIEW_BYTES = 2048
export const PREVIEW_CHARS = 2048
const FALLBACK_WINDOW_TOKENS = 200_000
const MAX_TOOLS_HEADER_CHARS = 256

export const TOOL_RESULTS_WITHHELD_HEADER = "x-meridian-tool-results-withheld"
export const TOOL_RESULTS_WITHHELD_LIVE_HEADER = "x-meridian-tool-results-withheld-live"
export const TOOL_RESULTS_WITHHELD_TOOLS_HEADER = "x-meridian-tool-results-withheld-tools"

export interface ToolResultLimits {
  /** Context window the limits were derived from. */
  windowTokens: number
  /** Largest single result passed through unchanged, in bytes (Infinity = no limit). */
  perResultBytes: number
  /** Largest total of all results and notices in one turn, in bytes (Infinity = no limit). */
  perTurnBytes: number
}

export interface ToolResultCut {
  tool: string
  originalBytes: number
  limitBytes: number
  reason: "result" | "turn"
}

export interface ToolResultFitInput {
  totalBytes: number
  sampleText: string
  nonTextCount?: number
}

export type ToolResultFitOutcome =
  | { withheld: false }
  | { withheld: true; text: string }

export interface ToolResultBudget {
  readonly limits: ToolResultLimits
  /** Every result replaced by a notice while building this turn. */
  readonly cuts: ToolResultCut[]
  /** Inspect total UTF-8 bytes and enforce per-result / per-turn caps including notice cost. */
  fitResult(input: ToolResultFitInput, tool?: string): ToolResultFitOutcome
  /** Compatibility wrapper returning the original text or bounded replacement notice. */
  fit(text: string, tool?: string): string
}

/** Tool names by `tool_use_id`; `buildToolUseIndex` from `messages.ts` fits. */
export type ToolNameIndex = ReadonlyMap<string, { name: string }>

function parseNonNegative(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

function bytesForPositivePercent(windowTokens: number, raw: string | undefined): number {
  const pct = parseNonNegative(raw)
  if (pct === undefined || pct === 0) return Infinity
  return Math.max(1, Math.floor((windowTokens * pct) / 100 * ESTIMATED_BYTES_PER_TOKEN))
}

/** Opt-in limits for a model whose context window holds `windowTokens` tokens (off by default). */
export function resolveToolResultLimits(
  windowTokens: number,
  env: Record<string, string | undefined> = process.env,
): ToolResultLimits {
  const window = Number.isFinite(windowTokens) && windowTokens > 0 ? Math.floor(windowTokens) : FALLBACK_WINDOW_TOKENS
  let perResultBytes = bytesForPositivePercent(window, env.MERIDIAN_MAX_TOOL_RESULT_PCT)
  const bytesOverride = parseNonNegative(env.MERIDIAN_MAX_TOOL_RESULT_BYTES)
  if (bytesOverride !== undefined) {
    perResultBytes = bytesOverride === 0 ? Infinity : Math.max(1, Math.floor(bytesOverride))
  }
  const perTurnBytes = bytesForPositivePercent(window, env.MERIDIAN_MAX_TURN_RESULTS_PCT)
  return { windowTokens: window, perResultBytes, perTurnBytes }
}

/** Whether either per-result or per-turn truncation is active. */
export function isToolResultLimitsActive(limits: ToolResultLimits): boolean {
  return Number.isFinite(limits.perResultBytes) || Number.isFinite(limits.perTurnBytes)
}

/** Strict boolean check for opt-in inline assistant withheld notices (`MERIDIAN_TOOL_RESULT_NOTE=1`). */
export function isToolResultNoteEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const noNote = (env.MERIDIAN_NO_TOOL_RESULT_NOTE ?? "").trim().toLowerCase()
  if (noNote === "1" || noNote === "true") return false
  const note = (env.MERIDIAN_TOOL_RESULT_NOTE ?? "").trim().toLowerCase()
  return note === "1" || note === "true"
}

export function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

/** Slice `text` cleanly on Unicode code-point boundaries without exceeding `maxBytes` UTF-8 bytes. */
export function sliceUtf8Safe(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return ""
  let bytes = 0
  let end = 0
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, "utf8")
    if (bytes + chBytes > maxBytes) break
    bytes += chBytes
    end += ch.length
  }
  return text.slice(0, end)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "unlimited"
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`
  return `${bytes} B`
}

function buildBoundedNotice(
  cut: ToolResultCut,
  limits: ToolResultLimits,
  sampleText: string,
  nonTextCount: number,
  maxNoticeBytes: number,
): string {
  if (maxNoticeBytes <= 0) return ""

  const scope = cut.reason === "result"
    ? `the ${formatBytes(cut.limitBytes)} the proxy accepts for one result`
    : `the ${formatBytes(cut.limitBytes)} left for tool results in this turn`
  const nonTextNote = nonTextCount > 0
    ? ` (including ${nonTextCount} non-text ${nonTextCount === 1 ? "block" : "blocks"})`
    : ""
  const header =
    `[Tool result withheld by the proxy] The \`${cut.tool}\` result is ${formatBytes(cut.originalBytes)}${nonTextNote}, ` +
    `above ${scope} (limits are a fraction of the model's ${limits.windowTokens.toLocaleString("en-US")}-token context). ` +
    `The model did not receive it. Narrow the call — a stricter include pattern, fewer context lines, ` +
    `head/tail limits, or a smaller file — and retry.`

  const headerBytes = byteLength(header)
  if (headerBytes <= maxNoticeBytes) {
    const sampleBudget = maxNoticeBytes - headerBytes
    if (sampleBudget > 0 && sampleText.length > 0) {
      const worstCasePrefixBytes = byteLength(" The first 999.99 KB follow as a sample:\n")
      const previewRoom = Math.min(PREVIEW_BYTES, sampleBudget - worstCasePrefixBytes)
      if (previewRoom > 0) {
        const preview = sliceUtf8Safe(sampleText, previewRoom)
        if (preview.length > 0) {
          const sample = ` The first ${formatBytes(byteLength(preview))} follow as a sample:\n${preview}`
          if (headerBytes + byteLength(sample) <= maxNoticeBytes) {
            return header + sample
          }
        }
      }
    }
    return header
  }

  const compact = `[Tool result withheld: ${cut.tool} ${formatBytes(cut.originalBytes)} > ${formatBytes(cut.limitBytes)}]`
  return sliceUtf8Safe(compact, maxNoticeBytes)
}

function percentOfWindow(bytes: number, limits: ToolResultLimits): string {
  const pct = (bytes / ESTIMATED_BYTES_PER_TOKEN / limits.windowTokens) * 100
  const rounded = pct >= 1 ? Math.round(pct) : Math.round(pct * 100) / 100
  return `${rounded}% of the ${limits.windowTokens.toLocaleString("en-US")}-token window`
}

/**
 * Opt-in human-facing note prepended when live tool results were withheld
 * (`MERIDIAN_TOOL_RESULT_NOTE=1`). Ends with a blank line; empty when no live cuts exist.
 */
export function formatWithheldNote(cuts: readonly ToolResultCut[], limits: ToolResultLimits): string {
  if (cuts.length === 0) return ""
  const list = cuts.map((cut) => `${cut.tool} ${formatBytes(cut.originalBytes)}`).join(", ")
  const parts: string[] = []
  if (cuts.some((cut) => cut.reason === "result") && Number.isFinite(limits.perResultBytes)) {
    parts.push(`${formatBytes(limits.perResultBytes)} per result (${percentOfWindow(limits.perResultBytes, limits)})`)
  }
  if (cuts.some((cut) => cut.reason === "turn") && Number.isFinite(limits.perTurnBytes)) {
    parts.push(`${formatBytes(limits.perTurnBytes)} per turn (${percentOfWindow(limits.perTurnBytes, limits)})`)
  }
  const noun = cuts.length === 1 ? "tool result" : "tool results"
  const limitClause = parts.length > 0 ? ` Limit: ${parts.join("; ")}.` : ""
  return (
    `[meridian] Withheld ${cuts.length} ${noun} before they reached the model: ${list}.${limitClause}` +
    ` The model got a notice with a sample instead.\n\n`
  )
}

/** Out-of-band response headers reporting withheld tool results for all clients without altering prose. */
export function formatWithheldHeaders(
  cuts: readonly ToolResultCut[],
  liveCuts: readonly ToolResultCut[],
): Record<string, string> {
  if (cuts.length === 0) return {}
  const seen = new Set<string>()
  const names: string[] = []
  let len = 0
  for (const cut of cuts) {
    const clean = cut.tool.replace(/[\u0000-\u001f\u007f,]/g, "").slice(0, 64)
    if (!clean || seen.has(clean)) continue
    const extra = names.length > 0 ? clean.length + 1 : clean.length
    if (len + extra > MAX_TOOLS_HEADER_CHARS) break
    seen.add(clean)
    names.push(clean)
    len += extra
  }
  return {
    [TOOL_RESULTS_WITHHELD_HEADER]: String(cuts.length),
    [TOOL_RESULTS_WITHHELD_LIVE_HEADER]: String(liveCuts.length),
    ...(names.length > 0 ? { [TOOL_RESULTS_WITHHELD_TOOLS_HEADER]: names.join(",") } : {}),
  }
}

/** A budget for one turn: enforces strict per-result and per-turn byte bounds in order of appearance. */
export function createToolResultBudget(limits: ToolResultLimits): ToolResultBudget {
  let remaining = limits.perTurnBytes
  const cuts: ToolResultCut[] = []
  return {
    limits,
    cuts,
    fitResult({ totalBytes, sampleText, nonTextCount = 0 }, tool = "tool"): ToolResultFitOutcome {
      if (totalBytes <= limits.perResultBytes && totalBytes <= remaining) {
        remaining -= totalBytes
        return { withheld: false }
      }
      const cut: ToolResultCut = totalBytes > limits.perResultBytes
        ? { tool, originalBytes: totalBytes, limitBytes: limits.perResultBytes, reason: "result" }
        : { tool, originalBytes: totalBytes, limitBytes: Math.max(remaining, 0), reason: "turn" }
      cuts.push(cut)
      const maxNoticeBytes = Math.min(limits.perResultBytes, Math.max(remaining, 0))
      const notice = buildBoundedNotice(cut, limits, sampleText, nonTextCount, maxNoticeBytes)
      remaining = Math.max(remaining - byteLength(notice), 0)
      return { withheld: true, text: notice }
    },
    fit(text, tool = "tool") {
      const outcome = this.fitResult({ totalBytes: byteLength(text), sampleText: text }, tool)
      return outcome.withheld ? outcome.text : text
    },
  }
}

interface ContentBlock {
  type?: string
  text?: string
  tool_use_id?: string
  content?: unknown
}

function isTextBlock(block: unknown): block is { type: "text"; text: string } {
  return !!block && typeof block === "object" && (block as ContentBlock).type === "text"
    && typeof (block as ContentBlock).text === "string"
}

/** Estimated UTF-8 byte cost of a single `tool_result.content` part, counting non-text/media blocks. */
export function contentBlockBytes(block: unknown): number {
  if (isTextBlock(block)) return byteLength(block.text)
  if (typeof block === "string") return byteLength(block)
  try {
    return byteLength(JSON.stringify(block) ?? "")
  } catch {
    return 0
  }
}

/**
 * Apply the budget to the `tool_result` blocks of one user message's content.
 * Counts both text and non-text blocks (e.g. images/documents) toward the limit;
 * replaces the entire withheld `tool_result.content` with a bounded `is_error` notice.
 */
export function capStructuredToolResults(
  content: unknown,
  budget: ToolResultBudget,
  toolNames: ToolNameIndex,
): unknown {
  if (!Array.isArray(content)) return content
  let changed = false
  const capped = content.map((block: unknown) => {
    if (!block || typeof block !== "object" || (block as ContentBlock).type !== "tool_result") return block
    const result = block as ContentBlock
    const tool = (result.tool_use_id && toolNames.get(result.tool_use_id)?.name) || "tool"
    if (typeof result.content === "string") {
      const outcome = budget.fitResult({ totalBytes: byteLength(result.content), sampleText: result.content }, tool)
      if (!outcome.withheld) return block
      changed = true
      return { ...result, content: outcome.text, is_error: true }
    }
    if (!Array.isArray(result.content)) return block
    let totalBytes = 0
    let nonTextCount = 0
    const texts: string[] = []
    for (const part of result.content) {
      totalBytes += contentBlockBytes(part)
      if (isTextBlock(part)) texts.push(part.text)
      else nonTextCount++
    }
    const outcome = budget.fitResult({
      totalBytes,
      sampleText: texts.join("\n"),
      nonTextCount,
    }, tool)
    if (!outcome.withheld) return block
    changed = true
    return { ...result, content: outcome.text, is_error: true }
  })
  return changed ? capped : content
}

export interface CappedClientMessages<T> {
  messages: T[]
  /** Every cut made across all turns — for logs and out-of-band headers. */
  cuts: ToolResultCut[]
  /** Cuts made only in the live turn (after the last assistant message). */
  liveCuts: ToolResultCut[]
  limits: ToolResultLimits
}

export interface CapClientToolResultsOptions<T extends { role: string; content: unknown }> {
  /**
   * Earlier messages/blocks from the same assistant-message turn partition
   * that already ran on an earlier resumed turn. Charged against the initial
   * turn budget so resumed deltas enforce the exact same per-turn allowance
   * as a fresh replay, without appearing in `messages`, `cuts`, or `liveCuts`.
   */
  priorTurnPrefix?: readonly T[]
}

/**
 * Return the messages (and optional boundary content-block prefix) from the
 * same assistant-message turn partition that precede a resumed delta starting
 * at `(resumeFrom, boundaryPrefix)`.
 */
export function priorSameTurnPrefix<T extends { role: string; content: unknown }>(
  messages: readonly T[],
  resumeFrom: number,
  boundaryPrefix?: T,
): T[] {
  const clamped = Math.max(0, Math.min(resumeFrom, messages.length))
  let start = 0
  for (let i = clamped - 1; i >= 0; i--) {
    if (messages[i]?.role === "assistant") {
      start = i + 1
      break
    }
  }
  const prefix = messages.slice(start, clamped)
  if (boundaryPrefix) prefix.push(boundaryPrefix)
  return prefix
}

/**
 * Bound client tool results per turn across the whole message list so a fresh
 * replay enforces the exact same per-result and per-turn budgets on historical
 * turns as when they ran live, without spending the live turn's budget.
 */
export function capClientToolResults<T extends { role: string; content: unknown }>(
  messages: readonly T[],
  limits: ToolResultLimits,
  toolNames: ToolNameIndex,
  options?: CapClientToolResultsOptions<T>,
): CappedClientMessages<T> {
  if (!isToolResultLimitsActive(limits)) {
    return { messages: [...messages], cuts: [], liveCuts: [], limits }
  }
  const liveStart = messages.findLastIndex((message) => message.role === "assistant") + 1
  let currentBudget = createToolResultBudget(limits)
  if (options?.priorTurnPrefix?.length) {
    for (const prior of options.priorTurnPrefix) {
      if (prior.role === "assistant") {
        currentBudget = createToolResultBudget(limits)
      } else if (prior.role === "user") {
        capStructuredToolResults(prior.content, currentBudget, toolNames)
      }
    }
  }
  let changed = false
  const cuts: ToolResultCut[] = []
  const liveCuts: ToolResultCut[] = []

  const capped = messages.map((message, index) => {
    if (message.role === "assistant") {
      currentBudget = createToolResultBudget(limits)
      return message
    }
    if (message.role !== "user") return message
    const beforeLen = currentBudget.cuts.length
    const content = capStructuredToolResults(message.content, currentBudget, toolNames)
    for (let i = beforeLen; i < currentBudget.cuts.length; i++) {
      const cut = currentBudget.cuts[i]!
      cuts.push(cut)
      if (index >= liveStart) liveCuts.push(cut)
    }
    if (content === message.content) return message
    changed = true
    return { ...message, content }
  })

  return { messages: changed ? capped : [...messages], cuts, liveCuts, limits }
}

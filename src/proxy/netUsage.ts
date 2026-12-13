/**
 * Net usage: report token usage without the prompt Meridian and the Agent SDK
 * add around every request.
 *
 * A request that goes through the SDK carries more input than the client
 * sent: the SDK's identity line and environment context, plus Meridian's own
 * transport notes. Upstream counts all of it, and by default so does the
 * `usage` Meridian returns. A gateway that bills its own callers per token
 * from that `usage` then charges them for a prefix they never wrote.
 *
 * `MERIDIAN_NET_USAGE` subtracts that fixed prefix from what the client is
 * told. It is off unless set:
 *
 *   - a positive integer: subtract exactly that many tokens;
 *   - a per-model list (`claude-haiku-4-5=697,claude-opus-4-8=874,*=870`):
 *     subtract the figure of the request's model, `*` being the fallback;
 *   - `auto`: measure the prefix with one small request per request shape
 *     (see `createNetUsageCalibrator`) and subtract the measurement.
 *
 * Only the client-facing `usage` changes. Logs, telemetry and the stored
 * context usage keep the upstream numbers, because those describe what the
 * account actually spent.
 *
 * This module is pure: no I/O, no imports from server.ts or session/.
 */

/** The counters of an Anthropic usage object this module reads. Output
 *  tokens are listed so a usage carrying only them is accepted; they are
 *  never changed. */
export interface NetUsageCounters {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  cache_creation?: {
    ephemeral_5m_input_tokens?: number
    ephemeral_1h_input_tokens?: number
  } | null
}

export type NetUsageSetting =
  | { mode: "off" }
  | { mode: "fixed"; tokens: number }
  | { mode: "models"; byModel: ReadonlyMap<string, number> }
  | { mode: "auto" }

/** `x-meridian-source` of a calibration request. The `fork-` prefix keeps it
 *  an independent, headerless flow: it never resumes or publishes a session. */
export const NET_USAGE_CALIBRATION_SOURCE = "fork-net-usage-calibration"

/** What a calibration request asks. Short, and it invites a short reply. */
export const NET_USAGE_PROBE_PROMPT = "ok"

/**
 * Tokens of a calibration request that are not overhead: the probe's own user
 * turn as a direct API call would count it. That is about ten tokens, and the
 * exact figure depends on the model's tokenizer, so the allowance is rounded
 * up. Subtracting slightly too little leaves a few overhead tokens in the
 * reported usage; subtracting too much would hide tokens the client sent.
 */
export const NET_USAGE_PROBE_ALLOWANCE = 16

/** How long a failed calibration waits before the next request retries it. */
export const NET_USAGE_CALIBRATION_RETRY_MS = 60_000

/** Key of the fallback entry in a per-model list. */
export const NET_USAGE_ANY_MODEL = "*"

/**
 * Parse `MERIDIAN_NET_USAGE`. Unset, empty, `0`, `off` and anything
 * unrecognized leave the feature off: a typo must not change reported usage.
 * A per-model list is all-or-nothing for the same reason: one malformed entry
 * turns the whole setting off.
 */
export function parseNetUsageSetting(raw: string | undefined): NetUsageSetting {
  const value = raw?.trim().toLowerCase()
  if (!value) return { mode: "off" }
  if (value === "auto") return { mode: "auto" }
  if (/^\d+$/.test(value)) {
    const tokens = Number.parseInt(value, 10)
    if (Number.isSafeInteger(tokens) && tokens > 0) return { mode: "fixed", tokens }
    return { mode: "off" }
  }
  if (!value.includes("=")) return { mode: "off" }
  const byModel = new Map<string, number>()
  for (const entry of value.split(",")) {
    const match = /^\s*([^\s=,]+)\s*=\s*(\d+)\s*$/.exec(entry)
    if (!match) return { mode: "off" }
    const tokens = Number.parseInt(match[2]!, 10)
    if (!Number.isSafeInteger(tokens) || byModel.has(match[1]!)) return { mode: "off" }
    byModel.set(match[1]!, tokens)
  }
  return { mode: "models", byModel }
}

/**
 * The figure a per-model list gives a request: the entry of the first of
 * `models` that has one (pass the requested name before the resolved one),
 * else the `*` entry, else zero. Names compare case-insensitively.
 */
export function overheadForModel(byModel: ReadonlyMap<string, number>, ...models: Array<string | undefined>): number {
  for (const model of models) {
    const tokens = model === undefined ? undefined : byModel.get(model.trim().toLowerCase())
    if (tokens !== undefined) return tokens
  }
  return byModel.get(NET_USAGE_ANY_MODEL) ?? 0
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
}

/** Total prompt size upstream counted: uncached, cache reads and cache writes. */
export function totalInputTokens(usage: NetUsageCounters | undefined): number {
  return count(usage?.input_tokens)
    + count(usage?.cache_read_input_tokens)
    + count(usage?.cache_creation_input_tokens)
}

/** The overhead a calibration request's usage reveals. */
export function overheadFromProbe(usage: NetUsageCounters | undefined): number {
  return Math.max(0, totalInputTokens(usage) - NET_USAGE_PROBE_ALLOWANCE)
}

/**
 * Subtract `overhead` tokens from the input side of `usage`.
 *
 * The prefix sits at the very start of the prompt, so it is the first thing
 * to be served from cache and the first thing written to it. The subtraction
 * follows that order: cache reads, then cache writes (five-minute writes
 * before one-hour ones when the breakdown is present), then uncached input.
 * No counter goes below zero, and output tokens are never touched.
 *
 * A stream's `message_delta` may repeat only some of the counters its
 * `message_start` carried. `known` supplies the missing ones, so both events
 * are reduced by the same amounts and a client that merges them sees one
 * consistent result. Only counters present in `usage` itself are rewritten.
 *
 * Returns `usage` unchanged (same reference) when there is nothing to do.
 */
export function subtractOverhead<T extends NetUsageCounters>(
  usage: T,
  overhead: number,
  known?: NetUsageCounters,
): T {
  if (!(overhead > 0)) return usage
  const has = (key: keyof NetUsageCounters): boolean => typeof usage[key] === "number"
  const read = count(has("cache_read_input_tokens") ? usage.cache_read_input_tokens : known?.cache_read_input_tokens)
  const breakdown = usage.cache_creation ?? known?.cache_creation ?? undefined
  const write5m = count(breakdown?.ephemeral_5m_input_tokens)
  const write1h = count(breakdown?.ephemeral_1h_input_tokens)
  const writeTotal = has("cache_creation_input_tokens")
    ? count(usage.cache_creation_input_tokens)
    : typeof known?.cache_creation_input_tokens === "number"
      ? count(known.cache_creation_input_tokens)
      : write5m + write1h
  const input = count(has("input_tokens") ? usage.input_tokens : known?.input_tokens)

  let remaining = Math.floor(overhead)
  const fromRead = Math.min(read, remaining)
  remaining -= fromRead
  const fromWrite = Math.min(writeTotal, remaining)
  remaining -= fromWrite
  const fromInput = Math.min(input, remaining)
  if (fromRead + fromWrite + fromInput === 0) return usage

  const from5m = Math.min(write5m, fromWrite)
  const from1h = Math.min(write1h, fromWrite - from5m)
  const net: T = { ...usage }
  if (has("cache_read_input_tokens")) net.cache_read_input_tokens = read - fromRead
  if (has("cache_creation_input_tokens")) net.cache_creation_input_tokens = writeTotal - fromWrite
  if (has("input_tokens")) net.input_tokens = input - fromInput
  if (usage.cache_creation) {
    net.cache_creation = {
      ...usage.cache_creation,
      ...(typeof usage.cache_creation.ephemeral_5m_input_tokens === "number"
        ? { ephemeral_5m_input_tokens: write5m - from5m } : {}),
      ...(typeof usage.cache_creation.ephemeral_1h_input_tokens === "number"
        ? { ephemeral_1h_input_tokens: write1h - from1h } : {}),
    }
  }
  return net
}

/** One request shape whose overhead is measured separately. */
export interface NetUsageProbeTarget {
  /** Account the request runs on; overhead is measured on the same one. */
  profileId: string
  /** Adapter name, as `x-meridian-agent` accepts it. */
  adapter: string
  /** Model the client asked for, sent verbatim in the calibration request. */
  requestModel: string
  /** Everything else that changes the injected prompt (resolved model,
   *  passthrough, prompt features). Compared, never interpreted. */
  shape: string
}

export interface NetUsageCalibratorDeps<Context> {
  /** Run one calibration request and return its raw usage, or undefined when
   *  it produced none. May throw. */
  measure: (target: NetUsageProbeTarget, context: Context) => Promise<NetUsageCounters | undefined>
  now?: () => number
  retryMs?: number
  onMeasured?: (target: NetUsageProbeTarget, overhead: number) => void
  onFailed?: (target: NetUsageProbeTarget, error: string) => void
}

/**
 * Measures the overhead of each request shape once per process.
 *
 * `overheadFor` never waits. The first request of a shape starts the
 * measurement in the background and is answered with raw usage (undefined
 * here); requests that arrive after it has landed get the measured value.
 * Waiting instead would put a second model call in front of the first reply
 * and could deadlock an instance limited to one concurrent request.
 *
 * A failed measurement is retried by the first request after `retryMs`.
 */
export function createNetUsageCalibrator<Context = void>(deps: NetUsageCalibratorDeps<Context>) {
  const now = deps.now ?? Date.now
  const retryMs = deps.retryMs ?? NET_USAGE_CALIBRATION_RETRY_MS
  const measured = new Map<string, number>()
  const pending = new Map<string, Promise<void>>()
  const retryAt = new Map<string, number>()
  const keyOf = (target: NetUsageProbeTarget): string =>
    JSON.stringify([target.profileId, target.adapter, target.requestModel, target.shape])

  const start = (key: string, target: NetUsageProbeTarget, context: Context): void => {
    const fail = (error: string): void => {
      retryAt.set(key, now() + retryMs)
      deps.onFailed?.(target, error)
    }
    const run = (async () => deps.measure(target, context))()
      .then(usage => {
        if (totalInputTokens(usage) === 0) return fail("calibration returned no usage")
        const overhead = overheadFromProbe(usage)
        measured.set(key, overhead)
        retryAt.delete(key)
        deps.onMeasured?.(target, overhead)
      }, error => fail(error instanceof Error ? error.message : String(error)))
      .finally(() => { pending.delete(key) })
    pending.set(key, run)
  }

  return {
    /** Measured overhead for the shape, or undefined while it is unknown. */
    overheadFor(target: NetUsageProbeTarget, context: Context): number | undefined {
      const key = keyOf(target)
      const known = measured.get(key)
      if (known !== undefined) return known
      if (!pending.has(key) && now() >= (retryAt.get(key) ?? 0)) start(key, target, context)
      return undefined
    },
    /** Resolves when no measurement is in flight. For tests and shutdown. */
    async settled(): Promise<void> {
      while (pending.size > 0) await Promise.all(pending.values())
    },
  }
}

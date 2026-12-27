/**
 * Per-request prompt-cache lifetime (`x-meridian-cache-ttl`). Leaf module.
 *
 * The CLI chooses how long its cache entries live, and on a subscription it
 * writes the one-hour tier. `5m` pins it to the five-minute tier for the
 * request, as auxiliary requests already are. See proxy-core SPEC, Decisions.
 */

export const CACHE_TTL_HEADER = "x-meridian-cache-ttl"

export type CacheTtlRequest =
  | { ok: true; env: Record<string, string> | undefined }
  | { ok: false }

/** The env a request's header adds to the CLI. */
export function cacheTtlFromHeader(value: string | undefined): CacheTtlRequest {
  const ttl = value?.trim().toLowerCase()
  if (!ttl) return { ok: true, env: undefined }
  if (ttl === "5m") return { ok: true, env: { FORCE_PROMPT_CACHING_5M: "1" } }
  return { ok: false }
}

/** A lifetime the API accepts on a cache breakpoint. */
export type CacheTtl = "5m" | "1h"

/**
 * The lifetime of the breakpoint a fresh replay carries, and the env that
 * holds the CLI to the same one.
 *
 * The API rejects a longer-lived breakpoint after a shorter one, and the CLI
 * puts its own on both sides of the replay's. The order follows the CLI's:
 * the 5-minute pin, the operator's choice, then the default for the billing.
 */
export function replayCacheTtl(
  env: Record<string, string | undefined>,
  onPlanAllowance: boolean,
): { ttl: CacheTtl; env: Record<string, string> } {
  const on = (name: string) => ["1", "true", "yes", "on"].includes((env[name] ?? "").trim().toLowerCase())
  if (on("FORCE_PROMPT_CACHING_5M")) return { ttl: "5m", env: {} }
  const chosen = env.CLAUDE_CODE_PROMPT_CACHE_TTL
  const ttl: CacheTtl = chosen === "5m" || chosen === "1h"
    ? chosen
    : on("ENABLE_PROMPT_CACHING_1H") || onPlanAllowance ? "1h" : "5m"
  return { ttl, env: { CLAUDE_CODE_PROMPT_CACHE_TTL: ttl } }
}

/** The answer to a request whose header asks for a lifetime this proxy does not offer. */
export function invalidCacheTtlResponse(): Response {
  return new Response(JSON.stringify({
    type: "error",
    error: {
      type: "invalid_request_error",
      message: `${CACHE_TTL_HEADER} accepts only "5m". Omit it to use the default cache lifetime.`,
    },
  }), { status: 400, headers: { "Content-Type": "application/json" } })
}

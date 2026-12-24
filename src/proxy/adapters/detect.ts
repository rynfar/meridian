/**
 * Agent adapter detection.
 *
 * Inspects the incoming request to select the appropriate AgentAdapter.
 * Falls back to the OpenCode adapter for backward compatibility.
 */

import type { Context } from "hono"
import type { AgentAdapter } from "../adapter"
import { openCodeAdapter } from "./opencode"
import { droidAdapter } from "./droid"
import { crushAdapter } from "./crush"
import { passthroughAdapter } from "./passthrough"
import { piAdapter } from "./pi"
import { primeAdapter } from "./prime"
import { forgeCodeAdapter } from "./forgecode"
import { claudeCodeAdapter } from "./claudecode"
import { openAiAdapter } from "./openai"
import { jcodeAdapter, normalizeJcodeSessionId } from "./jcode"
import { lettaAdapter } from "./letta"
import { codexAdapter } from "./codex"
import { cherryAdapter } from "./cherry"
import { polytokenAdapter, normalizePolytokenSessionId } from "./polytoken"
import { zedAdapter, isZedUserAgent } from "./zed"
import { loadAdapterInstances, matchesInstance, type AdapterInstanceDef } from "../adapterInstances"

const ADAPTER_MAP: Record<string, AgentAdapter> = {
  opencode: openCodeAdapter,
  droid: droidAdapter,
  crush: crushAdapter,
  passthrough: passthroughAdapter,
  pi: piAdapter,
  // Prime Agent — a Pi fork. Its User-Agent in API-key mode is the generic
  // `Anthropic/JS <version>`, shared with every other Anthropic SDK client, so
  // there is deliberately no UA heuristic: selection is by this explicit tag
  // (set in the provider config) or MERIDIAN_DEFAULT_AGENT=prime. Both the
  // canonical name and the npm package name are accepted.
  prime: primeAdapter,
  "prime-agent": primeAdapter,
  forgecode: forgeCodeAdapter,
  "claude-code": claudeCodeAdapter,
  claudecode: claudeCodeAdapter,
  // Cherry Studio chat client — unblocks the SDK's built-in web search (#481).
  cherry: cherryAdapter,
  cherrystudio: cherryAdapter,
  // Polytoken — native Anthropic Messages client with a stable
  // X-Polytoken-Session header and client-owned tool execution (mandatory
  // passthrough). Selected via the native header, a Polytoken UA, the
  // x-meridian-agent tag, or MERIDIAN_DEFAULT_AGENT.
  polytoken: polytokenAdapter,
  // Generic OpenAI-compatible endpoint (/v1/chat/completions). Selected via
  // the x-meridian-agent: openai tag the handler sets on the internal hop.
  openai: openAiAdapter,
  // Jcode uses the OpenAI-compatible endpoint with a durable local session ID.
  jcode: jcodeAdapter,
  // Letta Code uses the OpenAI-compatible endpoint and sends no session
  // header; its conversation id travels in an injected reminder in the body.
  // Selected via the x-meridian-agent: letta tag the handler sets on the
  // internal hop once it has parsed that id.
  letta: lettaAdapter,
  // Codex CLI endpoint (/v1/responses). Forces passthrough — Codex executes
  // its own tools. Selected via the x-meridian-agent: codex internal tag.
  codex: codexAdapter,
  // Zed's agent panel over /v1/chat/completions. Executes its own tools,
  // keys sessions by the thread id it sends as prompt_cache_key. Selected by
  // its `Zed/` User-Agent, the x-meridian-agent: zed tag the handler sets on
  // the internal hop, or MERIDIAN_DEFAULT_AGENT.
  zed: zedAdapter,
}

/**
 * Every adapter that can be configured, by canonical name.
 *
 * Derived from ADAPTER_MAP rather than listed by hand, because a hand-kept
 * copy has drifted every single time an adapter was added: the settings UI
 * missed `codex` from #654 until #752, `cherry` from #481 was never
 * configurable at all, and `claude-code` was missing from the feature config
 * as well. Nothing failed in any of those cases — the adapter was simply
 * absent from /settings, which reads as "this has no settings" rather than
 * as a bug.
 *
 * ADAPTER_MAP keys include aliases (`cherrystudio`, `claudecode`), so
 * canonical names come from `adapter.name` and duplicates collapse. Insertion
 * order is preserved so the settings page ordering stays stable.
 */
export function listAdapterNames(): string[] {
  return [...new Set(Object.values(ADAPTER_MAP).map(a => a.name))]
}

const envDefault = process.env.MERIDIAN_DEFAULT_AGENT || ""
if (envDefault && !ADAPTER_MAP[envDefault]) {
  console.warn(
    `[meridian] Unknown MERIDIAN_DEFAULT_AGENT="${envDefault}". ` +
    `Valid values: ${Object.keys(ADAPTER_MAP).join(", ")}. Falling back to opencode.`
  )
}
// NOTE: read at call time, not module load, so tests (and runtime env changes)
// can toggle the env between requests — same precedent as the claude-cli
// tiebreaker below. The startup warning above stays load-time advisory.
function resolveDefaultAdapter(): AgentAdapter {
  const current = (process.env.MERIDIAN_DEFAULT_AGENT || "").toLowerCase()
  return ADAPTER_MAP[current] ?? openCodeAdapter
}

/**
 * Detect LiteLLM requests via User-Agent or x-litellm-* headers.
 *
 * LiteLLM's default User-Agent is generic (python-httpx), so header-based
 * detection is more reliable. LiteLLM sends x-litellm-* on regular requests
 * but not on health checks — the User-Agent check catches both.
 */
function isLiteLLMRequest(c: Context): boolean {
  if ((c.req.header("user-agent") || "").startsWith("litellm/")) return true
  const headers = c.req.header()
  return Object.keys(headers).some(k => k.toLowerCase().startsWith("x-litellm-"))
}

/**
 * Detect which agent adapter to use based on request headers.
 *
 * Detection rules (evaluated in order):
 * 1. x-meridian-agent header                         → explicit adapter override
 * 2. x-meridian-agent naming an instance             → explicit instance selection
 * 3. x-polytoken-conversation or x-polytoken-session → Polytoken adapter (valid native header)
 * 4. instance match rules                            → automatic instance selection
 * 5. x-opencode-session header                       → OpenCode adapter
 * 6. User-Agent starts with "jcode/" + valid x-jcode-session → Jcode adapter
 * 7. User-Agent starts with "opencode/"              → OpenCode adapter
 * 8. User-Agent starts with "factory-cli/"           → Droid adapter
 * 9. User-Agent starts with "Charm-Crush/"           → Crush adapter
 * 10. User-Agent starts with "Zed/"                  → Zed adapter
 * 11. Polytoken UA ("Polytoken <v>" / "Polytoken/<v>" / "Polytoken") → Polytoken adapter
 * 12. User-Agent starts with "pi/" or "pi ("         → Pi adapter (pi 0.87+ own UA)
 * 13. x-session-affinity header                      → OpenCode fallback
 * 14. User-Agent starts with "claude-cli/"           → Claude Code adapter (or valid non-Claude MERIDIAN_DEFAULT_AGENT)
 * 15. litellm/* UA or x-litellm-* headers            → LiteLLM passthrough adapter
 * 16. Default                                        → MERIDIAN_DEFAULT_AGENT env var, or OpenCode
 */
/**
 * Materialize an adapter INSTANCE (#476): the base adapter's behavior under
 * the instance's name, carrying its feature/passthrough overrides. Behavior
 * keyed by adapter name resolves via baseName (see adapter.ts). Returns
 * undefined (fall through to built-in detection) when the base is unknown —
 * a config typo must never break detection.
 */
function makeInstanceAdapter(name: string, def: AdapterInstanceDef): AgentAdapter | undefined {
  const base = ADAPTER_MAP[def.base.toLowerCase()]
  if (!base) {
    console.warn(`[meridian] adapter instance "${name}" references unknown base "${def.base}" — ignoring`)
    return undefined
  }
  return {
    ...base,
    name,
    baseName: base.name,
    ...(def.features ? { instanceFeatures: def.features } : {}),
    ...(def.passthrough !== undefined ? { instancePassthrough: def.passthrough } : {}),
  }
}

export function detectAdapter(c: Context): AgentAdapter {
  const agentOverride = c.req.header("x-meridian-agent")?.toLowerCase()
  if (agentOverride && ADAPTER_MAP[agentOverride]) {
    return ADAPTER_MAP[agentOverride]!
  }

  // Adapter instances (#476). Loaded per request (env / TTL-cached file);
  // {} when unconfigured — the common case, adding zero behavior change.
  // Precedence: explicit x-meridian-agent (built-in names reserved, checked
  // above) > explicit instance by name > a VALID native Polytoken session
  // header > automatic instance match rules > the built-in heuristic chain
  // below. Match rules outrank built-in User-Agent heuristics on purpose —
  // redirecting a known client to a custom configuration is exactly what they
  // exist for. The native Polytoken header outranks them in turn because the
  // client that sends it is naming its session protocol explicitly; a
  // whitespace-only header is NOT a match and falls through.
  const instances = loadAdapterInstances()
  const instanceNames = Object.keys(instances)
  if (instanceNames.length > 0 && agentOverride && instances[agentOverride]) {
    const inst = makeInstanceAdapter(agentOverride, instances[agentOverride]!)
    if (inst) return inst
  }

  // Polytoken's native conversation/session headers are unambiguous and beat
  // every UA/affinity heuristic below. Identity is produced
  // only by the adapter itself; a UA-only match never manufactures one.
  if (normalizePolytokenSessionId(c.req.header("x-polytoken-conversation"))
    || normalizePolytokenSessionId(c.req.header("x-polytoken-session"))) {
    return polytokenAdapter
  }

  for (const name of instanceNames) {
    if (matchesInstance(instances[name]!, (h) => c.req.header(h))) {
      const inst = makeInstanceAdapter(name, instances[name]!)
      if (inst) return inst
    }
  }

  // OpenCode's own plugin injects x-opencode-session. Unambiguous — no other
  // client sends it — so it outranks every User-Agent heuristic.
  if (c.req.header("x-opencode-session")) {
    return openCodeAdapter
  }

  const userAgent = c.req.header("user-agent") || ""

  // NOTE: Jcode-specific. The User-Agent alone is insufficient because generic
  // OpenAI clients must retain their existing history-packing behavior.
  if (
    userAgent.startsWith("jcode/")
    && normalizeJcodeSessionId(c.req.header("x-jcode-session"))
  ) {
    return jcodeAdapter
  }

  // OpenCode User-Agent: opencode/<version>
  if (userAgent.startsWith("opencode/")) {
    return openCodeAdapter
  }

  if (userAgent.startsWith("factory-cli/")) {
    return droidAdapter
  }

  if (userAgent.startsWith("Charm-Crush/")) {
    return crushAdapter
  }

  // Zed's agent panel: `Zed/<version> (<os>; <arch>)`. Unambiguous.
  if (isZedUserAgent(userAgent)) {
    return zedAdapter
  }

  // Polytoken's own User-Agent, without a session header. Token-boundary
  // match: "Polytoken" followed by whitespace, "/", or end-of-string — so
  // "Polytoken v0.8.3" and "Polytoken/0.8.3" match while "PolytokenImpostor"
  // does not. UA-only selection is identification only: the adapter's
  // getSessionId still returns undefined. This must precede the generic
  // affinity fallback below — that fallback exists for OpenCode-family
  // clients, and an affinity header on a Polytoken UA is exactly the
  // "unrelated identity adoption" the affinity demotion (#546 family) was
  // meant to prevent. Stronger explicit signals (native header, overrides)
  // were all handled above.
  if (/^Polytoken(?:[\s/]|$)/.test(userAgent)) {
    return polytokenAdapter
  }

  // Pi's own User-Agent (0.87+): `pi (<system>; <arch>)`, or `pi/<version>`
  // in older shapes. Pi stopped mimicking claude-cli/ in 0.87, so its
  // traffic no longer matches the claude-cli rule below and fell through to
  // the OpenCode default, applying OpenCode's transforms to pi requests.
  // Verified live (2026-09-23, Claude Max account without Extra Usage
  // headroom): a real pi 0.87 request (system prompt with pi's <docs> block,
  // thinking enabled, tools) routed through the OpenCode adapter is refused
  // upstream with "You're out of extra usage" (HTTP 400) on both the
  // opus[1m] attempt and the plain opus fallback — surfacing to the user as
  // a misleading billing_error — while the identical request under the pi
  // adapter succeeds. Token-boundary match ("/" or whitespace+paren right
  // after "pi") so "pixie/…" or "ping (…)" cannot match. Placed ahead of the
  // generic x-session-affinity fallback below so Pi requests carrying an
  // affinity header still route to the Pi adapter.
  if (/^pi(?:\/|\s*\()/.test(userAgent)) {
    return piAdapter
  }

  // x-session-affinity is a generic session-stickiness header, NOT an OpenCode
  // marker: Crush 0.87 sends it too (alongside x-session-id), and while it was
  // checked ahead of the User-Agent chain that made every Crush request resolve
  // to the OpenCode adapter — swapping in OpenCode's transforms, tool config and
  // session semantics for a client that has its own. It stays as a fallback for
  // OpenCode builds whose User-Agent isn't recognizable, but only after the
  // clients that identify themselves unambiguously have had their say.
  if (c.req.header("x-session-affinity")) {
    return openCodeAdapter
  }

  // Claude Code CLI — `claude-cli/<version>`. Pi (and downstream Pi-based
  // harnesses like pylon) mimic this User-Agent, so when the operator has
  // declared a default via MERIDIAN_DEFAULT_AGENT we treat the env var as
  // the tiebreaker for this ambiguous UA. Other unambiguous UAs
  // (opencode/, factory-cli/, Charm-Crush/) still win over the env default
  // — the env default only resolves the claude-cli collision. Without this,
  // setting MERIDIAN_DEFAULT_AGENT=pi has no effect because the claude-cli
  // matcher fires first for Pi traffic. (Read at call time, not module
  // load, so tests can toggle the env between cases.)
  if (userAgent.startsWith("claude-cli/")) {
    const claudeCliOverride = (process.env.MERIDIAN_DEFAULT_AGENT || "").toLowerCase()
    if (claudeCliOverride && ADAPTER_MAP[claudeCliOverride] && claudeCliOverride !== "claude-code" && claudeCliOverride !== "claudecode") {
      return ADAPTER_MAP[claudeCliOverride]!
    }
    return claudeCodeAdapter
  }

  if (isLiteLLMRequest(c)) {
    return passthroughAdapter
  }

  return resolveDefaultAdapter()
}

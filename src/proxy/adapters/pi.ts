/**
 * Pi coding agent adapter.
 *
 * Provides pi-specific behavior for session tracking, working directory
 * extraction, content normalization, and tool configuration.
 *
 * Pi (@earendil-works/pi-coding-agent, formerly @mariozechner/pi-coding-agent)
 * is a CLI coding agent that makes standard Anthropic Messages API calls. When
 * using a custom baseUrl (pointing at Meridian), pi operates in non-OAuth mode
 * with lowercase tool names and its own tool execution loop.
 *
 * Key characteristics:
 * - User-Agent: claude-cli/<version> (mimics Claude Code) or default SDK UA
 * - With the Meridian Pi extension (plugin/pi): `x-session-affinity` from Pi's
 *   session ID, `x-meridian-source: fork-side-call` for side calls and
 *   `subagent-*` for delegated children, and signed human-turn attestations. Without it: no session
 *   header, so continuity relies on the fingerprint-based session cache
 * - Oh My Pi: its session ID in `metadata.user_id`, and `X-Claude-Code-Session-Id`
 *   with that ID, or `<session>:side:<id>` on a side call
 * - CWD in system prompt: "Current working directory: /path/to/project"
 * - 7 lowercase tools: read, write, edit, bash, grep, find, ls
 * - Always streams (stream: true)
 * - Manages its own tool execution loop: passthrough mode is appropriate
 * - No subagent routing: pi-coding-agent is single-agent (pylon adds orchestration on top)
 *
 * Detection: pi 0.87+ sends its own User-Agent — `pi (<system>; <arch>)` —
 * which detect.ts matches directly. Older pi (and forks like pylon/OMP)
 * mimic Claude Code's `claude-cli/` User-Agent, so automatic detection is
 * unreliable there; use one of:
 * - x-meridian-agent: pi header (per-request)
 * - MERIDIAN_DEFAULT_AGENT=pi env var (resolves the claude-cli collision)
 */

import type { Context } from "hono"
import type { AgentAdapter, RoutingTurnIdentity } from "../adapter"
import { type FileChange, extractFileChangesFromBash } from "../fileChanges"
import { normalizeContent } from "../messages"
import { BLOCKED_BUILTIN_TOOLS, CLAUDE_CODE_ONLY_TOOLS } from "../tools"
import { PRIORITY_ATTESTATION_HEADER, verifyPriorityAttestation } from "../priorityAttestation"
import { resolvePassthrough } from "../../env"
import { extractClaudeCodeSessionId } from "./claudecode"

const PI_MCP_SERVER_NAME = "pi"

const PI_ALLOWED_MCP_TOOLS: readonly string[] = [
  `mcp__${PI_MCP_SERVER_NAME}__read`,
  `mcp__${PI_MCP_SERVER_NAME}__write`,
  `mcp__${PI_MCP_SERVER_NAME}__edit`,
  `mcp__${PI_MCP_SERVER_NAME}__bash`,
  `mcp__${PI_MCP_SERVER_NAME}__glob`,
  `mcp__${PI_MCP_SERVER_NAME}__grep`,
]

/**
 * Extract the client's working directory from pi's system prompt.
 *
 * Pi embeds CWD as a plain line in the system prompt:
 *   Current working directory: /path/to/project
 *
 * This differs from OpenCode's <env> block format.
 */
function extractPiCwd(body: any): string | undefined {
  let systemText = ""
  if (typeof body.system === "string") {
    systemText = body.system
  } else if (Array.isArray(body.system)) {
    systemText = body.system
      .filter((b: any) => b.type === "text" && b.text)
      .map((b: any) => b.text)
      .join("\n")
  }
  if (!systemText) return undefined

  const match = systemText.match(/Current working directory:\s*([^\n]+)/i)
  return match?.[1]?.trim() || undefined
}

/**
 * Whether a request is one of Oh My Pi's side calls: the idle recap, composer
 * predictions and other one-off turns it runs beside the conversation.
 *
 * omp sends them with the conversation's own `metadata.user_id` session id,
 * so they arrive under the conversation's key, but its Anthropic client sets
 * `X-Claude-Code-Session-Id` to the side call's own id, `<session>:side:<id>`.
 * Only a side id of the request's own session key counts: a header naming
 * another session, or a request without a key, is not a side call of the
 * conversation it would be handled under. An omp extension can extend the
 * body's session id (an account-rotation suffix, `<session>~<suffix>`) but not
 * the header, so the key may continue after the header's session id with `~`;
 * a key that merely shares a prefix with it does not match.
 */
export function isOhMyPiSideCall(headerSessionId: string | undefined, sessionKey: string | undefined): boolean {
  const side = headerSessionId?.indexOf(":side:") ?? -1
  if (sessionKey === undefined || side <= 0) return false
  const session = headerSessionId!.slice(0, side)
  return sessionKey === session || sessionKey.startsWith(`${session}~`)
}

function piSessionKey(c: Context, body?: unknown): string | undefined {
  return c.req.header("x-session-affinity") ?? extractClaudeCodeSessionId(body)
}

export const piAdapter: AgentAdapter = {
  name: "pi",

  /**
   * NOTE: agent-specific (pi) — Oh My Pi drives one conversation from several callers at once, the main
   * turn, title generation, and side questions asked mid-turn, and they all
   * carry the same `metadata.user_id.session_id`. Whichever one commits first
   * advances the mapping, so the other arrives holding a branch that no longer
   * matches and used to be refused with a 400 (#870). Its own history is
   * complete, so it is answered by fresh replay: one prompt-cache miss instead
   * of a failed turn that pushes the client onto a fallback model.
   */
  runsConcurrentTurnsPerSessionKey: true,

  /**
   * Pi itself sends no session header — continuity normally comes from the
   * fingerprint cache. Orchestrators driving the pi runtime (pylon) can opt
   * into explicit, collision-proof session keys via x-session-affinity;
   * an explicit key also overrides the fork/subagent independence guard so
   * long-lived subagent conversations resume instead of fresh-replaying
   * every turn (which decayed prompt-cache hits to the static-prefix floor).
   */
  /**
   * `x-session-affinity` stays authoritative — that is Pi's own convention and
   * an orchestrator-supplied key must keep winning.
   *
   * Falling back to the body identity is for harnesses that carry a stable
   * per-agent session id in `metadata.user_id` instead of a header. Oh My Pi
   * does exactly that (`{"session_id": …}`, distinct for Main, Advisor and each
   * subagent), and without it every OMP request ending in `user[tool_result]`
   * fell into the headerless `isClientDrivenLoop` bypass: no session key means
   * an independent request, which skips lineage lookup and starts a fresh SDK
   * session every tool round (#734).
   *
   * The bypass itself is left intact — it is correct for genuinely headerless
   * concurrent loops, where a shared key would collide. This only supplies the
   * key when the client has actually declared one.
   *
   * `extractClaudeCodeSessionId` is deliberately strict: `metadata.user_id`
   * must be, or parse to, an object with a non-empty string `session_id`. A
   * plain-string user id yields undefined, so clients that do not opt into this
   * envelope are unaffected.
   */
  getSessionId(c: Context, body?: unknown): string | undefined {
    return piSessionKey(c, body)
  },

  /**
   * NOTE: agent-specific (pi) — Pi 1.3+ sends side calls (compaction, branch
   * summaries) with a fresh session ID and `x-meridian-source: fork-side-call`
   * so they keep the conversation's model tier without sharing its session
   * mapping. The Meridian Pi extension sends `x-parent-session-id` naming that
   * conversation so the side call honors an active `[1m]` rate-limit pause
   * instead of wasting a refused attempt (#1450). Read-only for the bench
   * check: `getParentSessionId` stays unset so side calls are not wired into
   * subtree cancellation, and non-`fork-side-call` requests ignore the header.
   */
  getExtendedContextBenchParentSessionId(c: Context, body?: unknown): string | undefined {
    if (c.req.header("x-meridian-source") !== "fork-side-call") return undefined
    const parentSessionId = c.req.header("x-parent-session-id")?.trim()
    if (!parentSessionId) return undefined
    const sessionKey = piSessionKey(c, body)
    return parentSessionId === sessionKey ? undefined : parentSessionId
  },

  /**
   * NOTE: agent-specific (pi) — Oh My Pi's side calls share the conversation's
   * session key (see `isOhMyPiSideCall`). As turns they resumed the
   * conversation's SDK session and became its newest state, so the next side
   * call, which shares only the history before the last one, diverged
   * (`undo-gap`) and replayed the whole history. As auxiliary requests they
   * never touch the conversation's session or mapping.
   */
  isAuxiliaryRequest(c: Context, body?: unknown): boolean {
    return isOhMyPiSideCall(c.req.header("x-claude-code-session-id"), piSessionKey(c, body))
  },

  /**
   * NOTE: agent-specific (pi) — omp runs a side call (`runEphemeralTurn`) on
   * the conversation's own context: same system prompt, and the same tool
   * catalog, which it sends only to keep the prompt cache warm. A fork of the
   * conversation's session therefore reads that cache.
   */
  forksAuxiliaryRequests: true,

  /**
   * NOTE: agent-specific (pi) — only the Meridian Pi extension's final-hook
   * HMAC assertion can authorize a user-turn routing change. It must name the
   * request's own session key, and a request marked as a side call or child
   * (`x-meridian-source`) or pinned to a profile is never eligible, whatever it
   * carries. OpenCode generations are rejected here, as `pi1` is in the
   * OpenCode adapter.
   */
  getRoutingTurnIdentity(c: Context): RoutingTurnIdentity | undefined {
    if (c.req.header("x-meridian-profile") !== undefined) return undefined
    if (c.req.header("x-meridian-source") !== undefined) return undefined
    const sessionId = c.req.header("x-session-affinity")
    if (!sessionId) return undefined
    const attestation = verifyPriorityAttestation(c.req.header(PRIORITY_ATTESTATION_HEADER))
    if (
      !attestation
      || attestation.generation !== "pi1"
      || attestation.sessionId !== sessionId
      || attestation.agentId !== "pi"
    ) {
      return undefined
    }
    return {
      kind: "human",
      turnId: attestation.turnId,
      issuedAt: attestation.issuedAt,
      generation: "pi-1",
    }
  },

  extractWorkingDirectory(body: any): string | undefined {
    return extractPiCwd(body)
  },

  /**
   * NOTE: agent-specific (pi) — pi hosts routinely run somewhere other than
   * the meridian process: orchestrators spawn per-task pi sessions rooted in
   * other checkouts, sometimes with no system prompt (and therefore no cwd
   * line) at all. Neither lexical path equality nor the proxy's fallback
   * directory may be read as the client's environment. Mirrors
   * claudecode/opencode/polytoken.
   */
  clientEnvironmentMayDifferFromProxy: true,

  /**
   * Pi normally runs on the same host as the proxy, so the SDK subprocess
   * can chdir into the client's project (see extractWorkingDirectory).
   * Still expose the parse as extractClientWorkingDirectory too — this
   * decouples fingerprint bucketing from MERIDIAN_WORKDIR (so two unrelated
   * Pi projects don't share a fingerprint namespace just because the proxy
   * is pinned to one cwd) and leaves a hook for any future remote-Pi setups
   * where client and proxy paths diverge.
   */
  extractClientWorkingDirectory(body: any): string | undefined {
    return extractPiCwd(body)
  },

  normalizeContent(content: any): string {
    return normalizeContent(content)
  },

  /**
   * Pi uses lowercase tool names (read, write, edit, bash) which don't
   * conflict with SDK built-in PascalCase names (Read, Write, Edit, Bash).
   * Block the SDK built-ins regardless to prevent ambiguity.
   */
  getBlockedBuiltinTools(): readonly string[] {
    return BLOCKED_BUILTIN_TOOLS
  },

  /**
   * Pi doesn't have equivalents for Claude Code SDK-only tools
   * (cron jobs, mode switching, worktree management, etc.).
   */
  getAgentIncompatibleTools(): readonly string[] {
    return CLAUDE_CODE_ONLY_TOOLS
  },

  getMcpServerName(): string {
    return PI_MCP_SERVER_NAME
  },

  getAllowedMcpTools(): readonly string[] {
    return PI_ALLOWED_MCP_TOOLS
  },

  /**
   * Pi manages its own subagents via pylon-orchestrator (an extension),
   * not via SDK agent routing. No SDK definitions needed.
   */
  buildSdkAgents(_body: any, _mcpToolNames: readonly string[]): Record<string, any> {
    return {}
  },

  /**
   * Pi can display thinking tokens — pass them through in passthrough mode.
   */
  supportsThinking(): boolean {
    return true
  },

  /**
   * No PreToolUse hooks needed — pi handles its own tool execution.
   */
  buildSdkHooks(_body: any, _sdkAgents: Record<string, any>): undefined {
    return undefined
  },

  /**
   * No additional system context needed for pi.
   */
  buildSystemContextAddendum(_body: any, _sdkAgents: Record<string, any>): string {
    return ""
  },

  /**
   * Pi handles its own tool execution loop (standard Anthropic tool_use /
   * tool_result cycle). Passthrough mode is appropriate: the proxy returns
   * tool_use blocks to pi, which executes them and sends back tool_results.
   *
   * Pi owns its tool execution loop, so passthrough is the correct default:
   * the proxy returns tool_use blocks to pi and pi executes them. Without it,
   * pi falls back to internal mode and only the hardcoded MCP tool set
   * (read/write/edit/bash/glob/grep) is exposed — pi's own tools such as
   * web_search/web_fetch/batch_web_fetch are silently dropped.
   *
   * Mirrors the claudecode/opencode adapters: default ON, opt out via
   * MERIDIAN_PASSTHROUGH=0 (or CLAUDE_PROXY_PASSTHROUGH=0).
   */
  usesPassthrough(): boolean {
    return resolvePassthrough(true)
  },

  /**
   * Pi uses lowercase tool names: read, write, edit, bash.
   * Input path field is filePath (camelCase).
   */
  extractFileChangesFromToolUse(toolName: string, toolInput: unknown): FileChange[] {
    const input = toolInput as Record<string, unknown> | null | undefined
    const filePath = input?.filePath ?? input?.file_path ?? input?.path

    if (toolName === "write" && filePath) {
      return [{ operation: "wrote", path: String(filePath) }]
    }
    if (toolName === "edit" && filePath) {
      return [{ operation: "edited", path: String(filePath) }]
    }
    if (toolName === "bash" && input?.command) {
      return extractFileChangesFromBash(String(input.command))
    }
    return []
  },
}

import { piTransforms } from "../transforms/pi"
export { piTransforms }

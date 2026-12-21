/**
 * Agent adapter interface.
 *
 * Abstracts agent-specific behavior so the proxy can work with
 * different calling agents (OpenCode, Claude Code, custom agents).
 */

import type { Context } from "hono"
import type { SettingSource } from "@anthropic-ai/claude-agent-sdk"

export type RoutingTurnIdentity = Readonly<{
  readonly kind: "human"
  /** Fixed-width, session-bound digest of the host's genuine human message ID. */
  readonly turnId: string
  /** Signed wall-clock issue time used as a durable anti-replay high-water mark. */
  readonly issuedAt: number
  readonly generation: "opencode-v1" | "opencode-v2-beta-18314" | "opencode-v2-2.0.16" | "pi-1"
}>

/**
 * Core identity of an agent — detection, session tracking, CWD extraction.
 * This is the minimal interface for agent recognition. Behavioral customization
 * (tool filtering, system prompt modifications, hooks) lives in Transform objects.
 */
export interface AgentIdentity {
  /** Human-readable name for logging and transform scoping */
  readonly name: string

  /**
   * Extract a session ID from the request.
   * Returns undefined if the agent doesn't provide session tracking.
   */
  getSessionId(c: Context, body?: unknown): string | undefined

  /**
   * Optional IMMEDIATE parent session key, for clients that declare a subagent
   * tree (Prime Agent's RLM children stamp it in `metadata.user_id`).
   *
   * Two rules make this safe to consume:
   *   - the value must be a key `getSessionId` could itself have produced, so
   *     the returned string is directly comparable to another request's key;
   *   - it must never alter this request's own key.
   *
   * Deeper trees name one level each, so consumers walk the chain. Returning
   * undefined (the default) means the client declares no lineage, which is what
   * keeps parent→child cancellation inert for every other client.
   */
  getParentSessionId?(c: Context, body?: unknown): string | undefined

  /**
   * Optional key of the conversation this request belongs to, for clients
   * whose subagents carry session keys of their own. Requests under one root
   * share account routing — the sticky assignment and the priority
   * assignment — so a subagent lands on its parent's account.
   *
   * Everything else stays on `getSessionId`: the session mapping, lineage,
   * the turn lease, the session tree, the durable priority route (coupled to
   * one session mapping) and the `[1m]` rate-limit bench (scoped per session
   * so one limited flow never downgrades its siblings).
   *
   * Must return a key `getSessionId` produces for the root's own requests.
   * Undefined, or no method, means the request is its own root.
   */
  getRootSessionId?(c: Context, body?: unknown): string | undefined

  /**
   * Optional session key whose active `[1m]` rate-limit bench this request
   * should also check (read-only) in addition to `getSessionId`.
   *
   * Separate from `getParentSessionId` (parent→child cancellation in
   * `sessionTree.ts`) and `getRootSessionId` (shared account routing). A side
   * call that carries a fresh session key yet keeps its parent conversation's
   * model tier (such as Pi's `fork-side-call`, #1450) honors the parent's
   * active bench instead of wasting one refused `[1m]` attempt.
   *
   * Never used when recording a bench: a rate limit on this request records
   * against `getSessionId` only, so it cannot downgrade the parent.
   */
  getExtendedContextBenchParentSessionId?(c: Context, body?: unknown): string | undefined

  /**
   * Optional client-declared agent mode. Adapters own their header/protocol
   * details; the proxy uses the normalized value for model-tier selection.
   */
  getAgentMode?(c: Context, body?: unknown): string | undefined

  /**
   * True when the client is known to run several turns concurrently under one
   * session key. Turn coordination still serializes them; what changes is the
   * loser of a commit race. It is reclassified (`diverged`) and answered from
   * its own body instead of refused with a 400 (#870). The pattern predates
   * turn coordination and the upstream API answers both turns.
   *
   * Set this only for clients whose protocol makes the sharing unavoidable.
   * For everyone else, a key that advanced under a waiting request carries a
   * stale branch, and refusing it is what stops two histories from merging.
   */
  readonly runsConcurrentTurnsPerSessionKey?: boolean

  /**
   * True when this request is a client side call that carries the
   * conversation's session key without being a turn of that conversation.
   *
   * Such a request never publishes, evicts or recovers the session mapping,
   * and never takes the session turn lease: it has no turn to serialize.
   * Unless the adapter sets `forksAuxiliaryRequests`, it also skips lineage
   * lookup and is answered from a fresh replay. Undefined or false keeps
   * normal session handling, which is what every client that separates its
   * side calls by key already gets.
   */
  isAuxiliaryRequest?(c: Context, body?: unknown): boolean

  /**
   * True when this client's auxiliary requests send the conversation's own
   * system prompt and tools. One that adds only the turn in flight and a side
   * prompt to the stored session is then resumed as an unpublished fork of the
   * conversation's SDK session (`auxiliaryLineage`), which reads the
   * conversation's prompt cache instead of writing the whole history again.
   * A client whose side calls bring their own system prompt or tool set must
   * not set it: the fork would change the cached prefix and lose the replay
   * breakpoint consecutive side calls share. The fork cuts the body's messages
   * at indices found in `canonicalizeMessagesForLineage`'s output, so an
   * adapter that sets it must keep that output index-aligned with the body.
   */
  readonly forksAuxiliaryRequests?: boolean

  /**
   * Optional trusted identity for a visible human turn.
   *
   * This is deliberately a positive, normalized assertion. Callers must treat
   * undefined as ineligible for user-turn routing changes. An adapter must not
   * return raw client-declared kind/ID headers without authenticating them.
   */
  getRoutingTurnIdentity?(c: Context, body?: unknown): RoutingTurnIdentity | undefined

  /**
   * Extract the SDK subprocess working directory from the request body.
   *
   * This path must exist on the proxy host because it becomes the SDK
   * child_process cwd (passed through as the `cwd` option to the Claude
   * Agent SDK's query() call). If it doesn't exist, the subprocess spawn
   * fails or chdirs misbehave.
   *
   * Adapters that assume the client runs on the same host as the proxy
   * (OpenCode, Crush) can return the client-local path here.
   * Adapters for remote clients pointing at a network-exposed proxy
   * (Claude Code) should return undefined and override
   * extractClientWorkingDirectory instead.
   *
   * Returns undefined to fall back to MERIDIAN_WORKDIR / CLAUDE_PROXY_WORKDIR
   * env vars, then process.cwd().
   */
  extractWorkingDirectory(body: any): string | undefined

  /**
   * Optional: extract the client-local working directory (which may not
   * exist on the proxy host). This is used for:
   *  - Conversation fingerprinting (per-client-project bucketing so two
   *    unrelated projects don't collide on identical first-message hashes).
   *  - A system prompt addendum so the model reports the correct path
   *    when asked and uses it for file path references.
   *
   * Return undefined to default to the SDK working directory (same machine
   * assumption). Adapters for remote clients should implement this to parse
   * the client's own "working directory" hint from the request body.
   */
  extractClientWorkingDirectory?(body: any): string | undefined

  /**
   * Whether the client's environment may be independent of the proxy-side SDK
   * subprocess even when both report the same path text. When true, query
   * construction keeps the client/proxy environment distinction explicit
   * instead of treating lexical path equality as proof of one execution locus.
   */
  readonly clientEnvironmentMayDifferFromProxy?: boolean

  /**
   * Content normalization — convert message content to a stable string
   * for hashing. Agents may send content in different formats.
   */
  normalizeContent(content: any): string

  /**
   * Remove request-scoped client metadata before lineage hashing while keeping
   * the original request body untouched for model execution.
   *
   * SDK UUIDs and resume indexes are aligned by message position, so
   * implementations must preserve message count and order (#879). The one
   * owner-approved exception (2026-11-22, #1396) is the Claude Code adapter
   * dropping a trailing `system` turn that holds only its one-request batching
   * reminder; no other adapter may drop a message. The server records the
   * reply's SDK UUID at the returned array's length (`replyPosition`), which is
   * where the client puts the reply in its next request.
   */
  canonicalizeMessagesForLineage?(
    messages: Array<{ role: string; content: unknown }>,
  ): Array<{ role: string; content: unknown }>

  /**
   * The MCP server name used by this agent.
   * Tools are registered as `mcp__{name}__{tool}`.
   */
  getMcpServerName(): string

  /**
   * The namespace the CLIENT'S tools are nested under in passthrough mode,
   * where they appear to the model as `mcp__{name}__{tool}`.
   *
   * Deliberately NOT `getMcpServerName()`, which names the server Meridian
   * registers in INTERNAL mode. Reusing that would rename every OpenCode
   * client tool from `mcp__oc__read` to `mcp__opencode__read`, moving the
   * model-visible prompt — and so the prompt cache — for the entire existing
   * user base, and colliding with the `mcp__opencode__*` names
   * `passthroughEarlyStop` excludes precisely because they are internal.
   *
   * Defaults to `oc` when unset, which is what every adapter used before this
   * existed. Override it only where the default actively misleads: `oc` reads
   * as "opencode" to a model on an adapter that is not OpenCode (#893).
   */
  getPassthroughMcpName?(): string
}

/** The account-routing key for a request: its declared root, else its own session key. */
export function rootSessionIdOf(
  adapter: Pick<AgentIdentity, "getSessionId" | "getRootSessionId">,
  c: Context,
  body?: unknown,
): string | undefined {
  return adapter.getRootSessionId?.(c, body) ?? adapter.getSessionId(c, body)
}

/**
 * An agent adapter provides agent-specific configuration to the proxy.
 * The proxy calls these methods during request handling to determine
 * how to interact with the calling agent.
 */
export interface AgentAdapter extends AgentIdentity {
  /**
   * For adapter INSTANCES (#476): the base adapter's name. Behavior keyed by
   * adapter name — transforms, plugin scoping, agent-specific branches —
   * must resolve via `baseName ?? name` so existing transforms/plugins keep
   * applying to instances. Features resolve by instance definition instead.
   * Undefined for built-in adapters.
   */
  readonly baseName?: string

  /** Instance feature overrides, layered over the base's resolved features. */
  readonly instanceFeatures?: Partial<import("./sdkFeatures").AdapterFeatures>

  /** Instance passthrough override — beats the adapter transform's default. */
  readonly instancePassthrough?: boolean

  /**
   * SDK built-in tools to block (replaced by MCP equivalents).
   * These are tools where the agent provides its own implementation.
   */
  getBlockedBuiltinTools(): readonly string[]

  /**
   * Claude Code SDK tools that have no equivalent in this agent.
   * These are blocked to prevent Claude from calling tools the agent
   * can't handle.
   */
  getAgentIncompatibleTools(): readonly string[]

  /**
   * MCP tools that are allowed through the proxy's tool filter.
   */
  getAllowedMcpTools(): readonly string[]

  /**
   * Build SDK agent definitions from the request body.
   * Returns agent name → AgentDefinition map for SDK subagent routing.
   * Return empty object {} if the agent doesn't support subagent routing.
   */
  buildSdkAgents?(body: any, mcpToolNames: readonly string[]): Record<string, any>

  /**
   * Build SDK hooks (e.g., PreToolUse) for this agent.
   * Return undefined if no hooks are needed.
   */
  buildSdkHooks?(body: any, sdkAgents: Record<string, any>): any

  /**
   * Build additional system context to append (e.g., agent name hints).
   * Return empty string if nothing to add.
   */
  buildSystemContextAddendum?(body: any, sdkAgents: Record<string, any>): string

  /**
   * Whether this agent prefers non-streaming (JSON) responses.
   *
   * When this method is defined and returns false, the proxy forces
   * stream=false regardless of the client's body.stream setting.
   * When undefined or returns true, body.stream is used (defaulting to false).
   */
  prefersStreaming?(body: any): boolean

  /**
   * Whether this agent uses passthrough mode for tool execution.
   *
   * In passthrough mode the proxy returns tool_use blocks to the calling
   * agent for it to execute, rather than executing them internally via MCP.
   *
   * When undefined, falls back to the CLAUDE_PROXY_PASSTHROUGH env var.
   * When defined, takes precedence over the env var for this agent.
   */
  usesPassthrough?(): boolean

  /**
   * Core tool names that should always be loaded (never deferred).
   * When auto-defer is active (tool count exceeds threshold), these tools
   * are marked alwaysLoad while everything else is deferred to reduce
   * system prompt size.
   *
   * Return undefined to disable auto-defer for this agent.
   */
  getCoreToolNames?(): readonly string[]

  /**
   * SDK setting sources for SDK-owned tool execution.
   *
   * Controls whether CLAUDE.md files, user settings, and project settings
   * are loaded by the SDK subprocess outside passthrough. Passthrough always
   * uses an empty list because client-owned tools and instructions must not
   * inherit executable integrations or guidance from the proxy host.
   *
   * - `['user', 'project']` — load ~/.claude/CLAUDE.md and .claude/CLAUDE.md
   * - `['project']` — load only project-level CLAUDE.md
   * - `[]` or undefined — isolation mode (no filesystem settings loaded)
   *
   * This preference and the claudeMd feature selection are ignored during
   * client-owned passthrough; explicit SDK hooks and memory settings remain.
   */
  getSettingSources?(): SettingSource[]

  /**
   * Whether this agent's client can render thinking blocks.
   *
   * When true, thinking/redacted_thinking blocks are forwarded in
   * passthrough mode instead of being stripped.
   * When false or undefined, they are stripped (safe default for
   * clients that may choke on the encrypted signature field).
   */
  supportsThinking?(): boolean

  /**
   * Whether the proxy should append synthetic file-change summaries to the
   * agent-visible response.
   *
   * Return false for agents that already expose file edits natively or where
   * the extra block is noisy. When undefined, the proxy defaults to true.
   */
  shouldTrackFileChanges?(): boolean

  /**
   * Whether this agent leaks CWD/env info through `<system-reminder>` blocks
   * in user messages (Droid). When true, the proxy strips those blocks before
   * flattening to a text prompt so they don't echo back to the model.
   *
   * Most agents (OpenCode, Crush, ForgeCode) use `<system-reminder>` to surface
   * harness state the model needs to see (e.g. oh-my-opencode background task
   * IDs), so the default is false — preserve them.
   */
  leaksCwdViaSystemReminder?(): boolean

  /**
   * Map a client-side tool_use block to file changes (passthrough mode).
   *
   * In passthrough mode the SDK doesn't execute tools, so PostToolUse
   * hooks never fire. Instead, the proxy scans the conversation history
   * in body.messages for assistant tool_use blocks and uses this method
   * to identify file-writing operations.
   *
   * Returns an array of FileChange entries. Most tools produce 0 or 1 entry,
   * but bash commands can produce multiple (e.g., `echo a > x && echo b > y`).
   *
   * Each adapter knows its agent's tool naming convention:
   * - OpenCode: "write" / "edit" / "bash" (with redirect parsing)
   * - Crush: "write" / "edit" / "bash"
   * - Cline: "write_to_file" / "apply_diff"
   */
  extractFileChangesFromToolUse?(toolName: string, toolInput: unknown): import("./fileChanges").FileChange[]
}

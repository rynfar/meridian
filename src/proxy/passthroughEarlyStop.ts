/**
 * Passthrough early-stop tracking.
 *
 * In passthrough mode the PreToolUse hook denies every client tool call
 * ("forwarded to client — end your turn"), but the SDK then invokes the model
 * one more time to digest the deny. That digest turn is discarded by the proxy
 * yet fully billed — and on always-thinking models (Fable) it costs a whole
 * thinking pass per tool step, roughly doubling per-step output spend and
 * adding a full model round-trip of latency.
 *
 * The SDK emits each denied call's tool_result as a `user` message before it
 * fires the hidden digest turn. Those messages identify a stable assistant
 * checkpoint, but they are NOT a durability acknowledgement: a live PTY E2E
 * observed the assistant and deny in the iterator while neither existed in the
 * durable SDK transcript after an immediate abort. The proxy therefore freezes the
 * assistant UUID/tool IDs at deny settlement and stores the checkpoint only
 * after the SDK's canonical terminal result commits the transcript.
 *
 * What stops the digest turn is the maxTurns cap in query.ts, not this module:
 * capped at 1, the SDK reaches the tool-use boundary and then declines to start
 * another turn, so the digest never generates AND the terminal result still
 * arrives (as `error_max_turns`) to commit the transcript. That is the
 * combination an immediate abort could not give — it skipped the commit.
 *
 * This module still drains rather than aborts, because the cap is lifted for
 * deferred tools, advisors, structured output, and the kill switch. With
 * deferred tools or an advisor, a PostToolBatch hook ends the query after the
 * forwarded batch (see stopAfterForwardedBatch), so no digest turn runs. With
 * structured output or the kill switch it does generate and is discarded here.
 *
 * Settlement is necessary but NOT sufficient to freeze the checkpoint. Two
 * further conditions belong to the caller, which owns the wire:
 *
 *   - the turn has stopped generating, so no further call can appear, and
 *   - trackerCoversStreamedCalls agrees the tracker has caught up with every
 *     forwarded call the wire carried.
 *
 * Both exist because `expected` is armed from assistant messages, which the SDK
 * can surface after the deny that settles them — so "everything I know about is
 * answered" is true long before "everything is answered". Freezing on the
 * former drops the calls still in flight, silently, from the client's set.
 *
 * Pure module — no I/O, no imports from server.ts or session/.
 */

/** Default passthrough MCP prefix — mirrors PASSTHROUGH_MCP_PREFIX in
 *  passthroughTools. Duplicated here (with a cross-check test) to keep this
 *  module leaf-pure. An adapter with its own namespace passes it in instead
 *  (#893); the default is what every adapter used before that existed. */
const CLIENT_TOOL_PREFIX = "mcp__oc__"

/** Internal SDK tools execute inside the SDK. Their results never require
 *  a client tool_result and must not arm a passthrough checkpoint.
 *  ToolSearch is a client tool in client-search mode. */
const INTERNAL_TOOLS = new Set(["ToolSearch", "StructuredOutput"])

export interface EarlyStopTracker {
  /** tool_use ids of client-forwarded calls awaiting an iterator-observed deny */
  expected: Set<string>
  /** subset of `expected` whose tool_result has been observed in the stream */
  resolved: Set<string>
  /** Last assistant message containing a forwarded tool_use.
   *  The SDK's resumeSessionAt option only accepts assistant UUIDs. */
  toolCallAssistantUuid?: string
  /** true once shouldEarlyStop has returned true — it fires at most once */
  fired: boolean
}

export function createEarlyStopTracker(): EarlyStopTracker {
  return { expected: new Set(), resolved: new Set(), fired: false }
}

/**
 * Is this content block a tool call that the proxy forwards to the client
 * (as opposed to an internal tool the SDK executes itself)?
 *
 * Client tools appear either with the passthrough MCP prefix (mcp__oc__read)
 * or as bare names (read) — the SDK strips the prefix in some event paths.
 * Internal MCP tools (mcp__opencode__*) and ToolSearch are excluded.
 */
export interface ClientForwardedToolUse {
  type: "tool_use"
  id: string
  name: string
}

/**
 * Is this tool name the SDK's own search tool, which the SDK runs and the
 * client never sees?
 *
 * The bare `ToolSearch` is the SDK's unless the client owns the search. The
 * name under the client prefix (`mcp__oc__ToolSearch`) is the SDK's only when
 * `sdkOwnsPrefixedSearch`: the request defers tools, so the SDK has a real
 * ToolSearch, and the client declares none of its own. The deferred-tools
 * note lists every deferred tool by its `mcp__oc__*` name, and a live model
 * once called the search under that prefix too. The CLI refuses that name;
 * taking the prefix for a client tool forwarded it as `ToolSearch` to a client
 * that never declared one, which then failed it and paid a whole extra round.
 * Kept inside the SDK, the refusal lets the model retry with the real tool
 * within the same turn budget. Without deferred tools there is no SDK search
 * to retry with, so the name stays an ordinary unknown tool.
 */
export function isSdkToolSearchCall(
  name: string,
  clientToolPrefix: string = CLIENT_TOOL_PREFIX,
  clientOwnsToolSearch = false,
  sdkOwnsPrefixedSearch = false,
): boolean {
  if (name === "ToolSearch") return !clientOwnsToolSearch
  return sdkOwnsPrefixedSearch && name === `${clientToolPrefix}ToolSearch`
}

export function isClientForwardedToolUse(
  block: unknown,
  clientToolPrefix: string = CLIENT_TOOL_PREFIX,
  clientOwnsToolSearch = false,
  /** See isSdkToolSearchCall. */
  sdkOwnsPrefixedSearch = false,
): block is ClientForwardedToolUse {
  const b = block as { type?: unknown; id?: unknown; name?: unknown } | null | undefined
  if (!b || b.type !== "tool_use") return false
  if (typeof b.id !== "string" || b.id.length === 0) return false
  if (typeof b.name !== "string") return false
  if (INTERNAL_TOOLS.has(b.name) && !(clientOwnsToolSearch && b.name === "ToolSearch")) return false
  if (sdkOwnsPrefixedSearch && b.name === `${clientToolPrefix}ToolSearch`) return false
  if (b.name.startsWith("mcp__") && !b.name.startsWith(clientToolPrefix)) return false
  return true
}

/**
 * Record the client-forwarded tool_use ids from an assistant message's content.
 */
export function noteAssistantContent(
  tracker: EarlyStopTracker,
  content: unknown,
  clientToolPrefix: string = CLIENT_TOOL_PREFIX,
  clientOwnsToolSearch = false,
  sdkOwnsPrefixedSearch = false,
): void {
  if (!Array.isArray(content)) return
  for (const block of content) {
    if (isClientForwardedToolUse(block, clientToolPrefix, clientOwnsToolSearch, sdkOwnsPrefixedSearch)) {
      tracker.expected.add(block.id)
    }
  }
}

/**
 * Record one SDK assistant message and remember the only boundary type the
 * Agent SDK supports for resumeSessionAt: an SDKAssistantMessage UUID.
 *
 * The SDK may surface parallel tool calls as multiple assistant messages. The
 * final such message is an ancestor containing the complete tool-use turn, so
 * updating the boundary for every forwarded call leaves the correct stable
 * checkpoint.
 */
export function noteAssistantMessage(
  tracker: EarlyStopTracker,
  message: unknown,
  clientToolPrefix: string = CLIENT_TOOL_PREFIX,
  clientOwnsToolSearch = false,
  sdkOwnsPrefixedSearch = false,
): void {
  const m = message as { type?: unknown; uuid?: unknown; message?: { content?: unknown } } | null | undefined
  if (m?.type !== "assistant") return
  const content = m.message?.content
  const before = tracker.expected.size
  // The prefix MUST be threaded through. Defaulting it here silently armed the
  // tracker only for `mcp__oc__*`, so on an adapter with its own namespace
  // (`mcp__litellm__*` since #983) nothing was ever expected: no checkpoint
  // UUID, no stored `passthroughToolCallIds`, and therefore no tool round ever
  // resumed (#996). `isClientForwardedToolUse` is deliberately strict about
  // foreign `mcp__*` names, which is what makes a missed prefix silent rather
  // than noisy.
  noteAssistantContent(tracker, content, clientToolPrefix, clientOwnsToolSearch, sdkOwnsPrefixedSearch)
  if (tracker.expected.size > before) {
    // A newer tool-bearing assistant message supersedes the older checkpoint.
    // Fail closed when its UUID is absent: the older message may not contain
    // every parallel call, so it is not a safe resumeSessionAt target.
    tracker.toolCallAssistantUuid =
      typeof m.uuid === "string" && m.uuid.length > 0 ? m.uuid : undefined
  }
}

/**
 * Record iterator-observed tool_results from a user message's content.
 *
 * Records EVERY tool_result id, not just already-expected ones: the CLI
 * dispatches hooks per-block while later blocks are still streaming, and it
 * emits per-block assistant messages — so a deny's tool_result can reach the
 * iterator BEFORE the assistant message that arms its id in `expected`
 * (observed live, MERIDIAN_TRACE_STREAM). Unmatched ids are harmless:
 * shouldEarlyStop only ever checks ids that are in `expected`.
 */
export function noteUserContent(tracker: EarlyStopTracker, content: unknown): void {
  if (!Array.isArray(content)) return
  for (const block of content) {
    const b = block as { type?: unknown; tool_use_id?: unknown } | null | undefined
    if (b?.type === "tool_result" && typeof b.tool_use_id === "string") {
      tracker.resolved.add(b.tool_use_id)
    }
  }
}

/**
 * True exactly once: when at least one client tool call was forwarded and
 * every forwarded call's deny has been observed in the stream. The caller may
 * freeze the checkpoint then, but must drain to a canonical SDK result before
 * treating the UUID as durably resumable.
 */
export function allForwardedCallsResolved(tracker: EarlyStopTracker): boolean {
  if (tracker.expected.size === 0) return false
  for (const id of tracker.expected) {
    if (!tracker.resolved.has(id)) return false
  }
  return true
}

/**
 * Opt-in flags for the checkpoint continuation validators.
 */
export interface CompleteToolResultContinuationOptions {
  /**
   * NOTE: agent-specific (claude-code, pi, opencode, passthrough) — with its
   * `mid-conversation-system` feature on (beta
   * `mid-conversation-system-2026-04-07`; seen on 2.1.259 and 2.1.261),
   * claude-cli ends a tool-result delta with one trailing `system` reminder
   * turn; Oh My Pi upgrades developer-origin notes to the same turn, and
   * OpenCode 2 (seen on 2.0.21) sends instruction updates (a changed
   * AGENTS.md, a date rollover, an MCP or skill catalog change) the same way
   * on models with native system updates. LiteLLM can relay this shape from
   * a client-owned tool loop. The Messages contract has no system
   * role, so the turn is admitted only here, only as the final message, only
   * behind a single echo of the complete expected ID set, and is delivered as
   * unprivileged user text after the results — never as an SDK system prompt.
   */
  allowTrailingSystemReminder?: boolean
}

/**
 * Detect mid-conversation effort metadata system messages (e.g. pi >= 0.85.0
 * Persistent Claude thinking effort). These carry effort metadata in
 * `output_config` with empty content and no tool ids or text instructions.
 */
export function isMidConvoEffortSystemMessage(
  message: { role?: unknown; content?: unknown; output_config?: unknown } | null | undefined,
): boolean {
  if (!message || message.role !== "system") return false
  const outputConfig = (message as { output_config?: unknown; outputConfig?: unknown }).output_config
    ?? (message as { output_config?: unknown; outputConfig?: unknown }).outputConfig
  if (typeof outputConfig !== "object" || outputConfig === null) return false
  const content = message.content
  if (content === undefined || content === null || content === "") return true
  if (Array.isArray(content)) {
    if (content.length === 0) return true
    return content.every((b: any) =>
      b === null || b === undefined || (b.type === "text" && (typeof b.text !== "string" || b.text.trim().length === 0))
    )
  }
  return false
}

/**
 * Verify that a resumed tool-result delta settles exactly the tool calls at the
 * stored assistant checkpoint, then coalesce queued user turns into one SDK
 * input. Tool results must precede any ordinary user content, matching the
 * Anthropic Messages protocol.
 */
export function coalesceCompleteToolResultContinuation(
  messages: Array<{ role?: unknown; content?: unknown }>,
  expectedIds: readonly string[],
  options?: CompleteToolResultContinuationOptions,
): Array<{ role: "user"; content: unknown[] }> | undefined {
  if (expectedIds.length === 0 || messages.length === 0) return undefined
  const expected = new Set(expectedIds)
  const actual = new Set<string>()
  const echoedCalls = new Set<string>()
  const content: unknown[] = []
  let sawUser = false
  let sawNonToolResult = false
  let sawTrailingSystem = false
  const systemTextBlocks: unknown[] = []
  let echoMessages = 0
  // Set by a mid-batch echo: the next user message continues the same batch.
  let continuesBatch = false

  for (const message of messages) {
    if (isMidConvoEffortSystemMessage(message)) {
      continue
    }

    if (message.role === "system") {
      if (!options?.allowTrailingSystemReminder) return undefined
      if (!sawUser || sawTrailingSystem) return undefined
      sawTrailingSystem = true
      if (typeof message.content === "string") {
        if (message.content.trim().length === 0) return undefined
        systemTextBlocks.push({ type: "text", text: message.content })
        continue
      }
      if (Array.isArray(message.content)) {
        for (const rawBlock of message.content) {
          const block = rawBlock as { type?: unknown; text?: unknown } | null | undefined
          if (block?.type !== "text" || typeof block.text !== "string" || block.text.trim().length === 0) return undefined
          // cache_control survives here; the caller's strip path removes it before the SDK.
          systemTextBlocks.push(block)
        }
        if (systemTextBlocks.length === 0) return undefined
        continue
      }
      return undefined
    }
    if (sawTrailingSystem) return undefined
    // The client echoes the just-produced assistant tool_use before its user
    // result. That assistant turn already exists at resumeSessionAt, so the
    // structured SDK delta below intentionally filters it out.
    if (message.role === "assistant" && !sawUser) {
      let sawToolUse = false
      if (Array.isArray(message.content)) {
        for (const rawBlock of message.content) {
          const block = rawBlock as { type?: unknown; id?: unknown } | null | undefined
          if (block?.type !== "tool_use") continue
          sawToolUse = true
          if (typeof block.id !== "string" || !expected.has(block.id) || echoedCalls.has(block.id)) return undefined
          echoedCalls.add(block.id)
        }
      }
      if (!sawToolUse) return undefined
      echoMessages++
      continue
    }
    // NOTE: a Responses-API client that records each tool output right after
    // its own call (Meowbert did) reaches us as one assistant/user pair per
    // call: [assistant A, user A, assistant B, user B]. Every later pair still
    // belongs to the checkpoint batch, so accept it while the batch is unsettled,
    // only results have been seen, and the echo names only unseen batch calls.
    if (message.role === "assistant") {
      if (echoMessages === 0 || sawNonToolResult || actual.size === expected.size) return undefined
      if (!Array.isArray(message.content) || message.content.length === 0) return undefined
      for (const rawBlock of message.content) {
        const block = rawBlock as { type?: unknown; id?: unknown } | null | undefined
        if (block?.type !== "tool_use") return undefined
        if (typeof block.id !== "string" || !expected.has(block.id) || echoedCalls.has(block.id)) return undefined
        echoedCalls.add(block.id)
      }
      echoMessages++
      continuesBatch = true
      continue
    }
    if (message.role !== "user") return undefined
    // A queued user turn may follow only after the first turn settled the full
    // checkpoint batch. Splitting results across turns is not a valid resume,
    // except across the per-call echoes accepted above.
    if (sawUser && actual.size !== expected.size && !continuesBatch) return undefined
    continuesBatch = false
    const userContent = Array.isArray(message.content)
      ? message.content
      : typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : undefined
    if (!userContent) return undefined
    sawUser = true
    for (const rawBlock of userContent) {
      const block = rawBlock as { type?: unknown; tool_use_id?: unknown } | null | undefined
      if (block?.type === "tool_result") {
        if (sawNonToolResult || typeof block.tool_use_id !== "string") return undefined
        if (!expected.has(block.tool_use_id) || actual.has(block.tool_use_id)) return undefined
        // Once the client echoes calls, each result must follow its own echo.
        if (echoedCalls.size > 0 && !echoedCalls.has(block.tool_use_id)) return undefined
        actual.add(block.tool_use_id)
      } else {
        sawNonToolResult = true
      }
      content.push(rawBlock)
    }
  }

  if (
    actual.size !== expected.size ||
    (echoedCalls.size !== 0 && echoedCalls.size !== expected.size)
  ) return undefined
  // With a reminder the echo must be exactly one message carrying the full ID
  // set: a split, partial, or absent echo does not prove the checkpoint.
  if (sawTrailingSystem && (echoMessages !== 1 || echoedCalls.size !== expected.size)) return undefined
  // Reminder last, as on the wire.
  if (systemTextBlocks.length > 0) content.push(...systemTextBlocks)
  return [{ role: "user", content }]
}

/** Rewind to a tool call when the immediately following saved result has no SDK UUID (preserving raw delta and expected batch IDs). */
export function toolResultUndoPlan(
  messages: Array<{ role: string; content: unknown }>,
  prefixOverlap: number,
  storedUuids: readonly (string | null)[] | undefined,
): {
  rollbackUuid: string
  delta: Array<{ role: "user"; content: unknown[] }>
  rawDelta: Array<{ role: string; content: unknown }>
  expectedIds: string[]
} | undefined {
  const resultIndex = prefixOverlap - 1
  const checkpoint = messages[resultIndex - 1]
  const rollbackUuid = storedUuids?.[resultIndex - 1]
  if (!rollbackUuid || checkpoint?.role !== "assistant" || !Array.isArray(checkpoint.content)) return undefined
  const retainedResult = messages[resultIndex]
  if (retainedResult?.role !== "user") return undefined
  const ids = checkpoint.content.flatMap((block: unknown) => {
    const candidate = block as { type?: unknown; id?: unknown } | null | undefined
    return candidate?.type === "tool_use" && typeof candidate.id === "string" && candidate.id ? [candidate.id] : []
  })
  // The last retained message must settle the checkpoint itself. A new tool
  // result in the replacement cannot fill a missing slot in the saved batch.
  if (!findCompleteToolResultCheckpoint([checkpoint, retainedResult], ids)) return undefined
  const rawDelta = messages.slice(resultIndex)
  const delta = coalesceCompleteToolResultContinuation(rawDelta, ids)
  return delta ? { rollbackUuid, delta, rawDelta, expectedIds: ids } : undefined
}

/** Rewind to a tool call when the immediately following saved result has no SDK UUID. */
export function toolResultUndo(
  messages: Array<{ role: string; content: unknown }>,
  prefixOverlap: number,
  storedUuids: readonly (string | null)[] | undefined,
): { rollbackUuid: string; delta: Array<{ role: "user"; content: unknown[] }> } | undefined {
  const plan = toolResultUndoPlan(messages, prefixOverlap, storedUuids)
  return plan ? { rollbackUuid: plan.rollbackUuid, delta: plan.delta } : undefined
}

/**
 * The delta settles the checkpoint batch in its first user message, but the
 * history then moved on past it: an assistant turn follows. A stream cut off
 * by a dropped connection leaves exactly this shape — complete tool results,
 * a partial assistant message, then the next user turn. The checkpoint is not
 * contradicted, only passed, so the caller can resume the stored session
 * instead of replaying the whole conversation.
 */
export function settlesCheckpointThenContinues(
  messages: Array<{ role?: unknown; content?: unknown }>,
  expectedIds: readonly string[],
  options?: CompleteToolResultContinuationOptions,
): boolean {
  const firstUser = messages.findIndex((message) => message.role === "user")
  if (firstUser < 0) return false
  if (coalesceCompleteToolResultContinuation(messages.slice(0, firstUser + 1), expectedIds, options) === undefined) return false

  // This rescue covers only the observed interrupted-text shape. Looking for
  // any later assistant turn would skip validation of later tool results,
  // tool calls or system reminders and resume a genuinely changed history.
  const interrupted = messages[firstUser + 1]
  if (interrupted?.role !== "assistant") return false
  const assistantContent = typeof interrupted.content === "string"
    ? [{ type: "text", text: interrupted.content }]
    : interrupted.content
  if (!Array.isArray(assistantContent) || assistantContent.length === 0 ||
      !assistantContent.every((rawBlock) => {
        const block = rawBlock as { type?: unknown; text?: unknown } | null | undefined
        return block?.type === "text" && typeof block.text === "string" && block.text.trim().length > 0
      })) return false

  const subsequent = messages.slice(firstUser + 2)
  if (subsequent.length === 0) return false
  for (const message of subsequent) {
    if (message.role !== "user") return false
    if (typeof message.content === "string") {
      if (message.content.trim().length === 0) return false
      continue
    }
    if (!Array.isArray(message.content) || message.content.length === 0) return false
    for (const rawBlock of message.content) {
      const block = rawBlock as { type?: unknown } | null | undefined
      if (!block || typeof block !== "object" || block.type === "tool_result" || block.type === "tool_use") return false
    }
  }
  return true
}

/** Find and validate the exact echoed assistant checkpoint plus its result tail. */
export function findCompleteToolResultCheckpoint(
  messages: Array<{ role?: unknown; content?: unknown }>,
  expectedIds: readonly string[],
  options?: CompleteToolResultContinuationOptions,
): Array<{ role: "user"; content: unknown[] }> | undefined {
  if (expectedIds.length === 0) return undefined
  const expected = new Set(expectedIds)
  if (expected.size !== expectedIds.length) return undefined
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue
    const ids: string[] = []
    let malformed = false
    for (const rawBlock of message.content) {
      const block = rawBlock as { type?: unknown; id?: unknown } | null | undefined
      if (block?.type !== "tool_use") continue
      if (typeof block.id !== "string") { malformed = true; break }
      ids.push(block.id)
    }
    if (malformed || ids.length !== expected.size || new Set(ids).size !== ids.length) continue
    if (!ids.every((id) => expected.has(id))) continue
    return coalesceCompleteToolResultContinuation(messages.slice(index), expectedIds, options)
  }
  return undefined
}

/**
 * Has the tracker caught up with every forwarded call the wire actually
 * carried?
 *
 * `expected` is armed from assistant messages, which the SDK can surface AFTER
 * the deny that settles them. Settlement alone therefore proves only that the
 * calls seen SO FAR are answered — freeze on that and any call whose assistant
 * fragment is still in flight lands past the checkpoint and is dropped from the
 * client-facing set. Silently: a dropped call is not a malformed envelope, so
 * nothing downstream looks wrong.
 *
 * `streamedToolUseIds` comes from content_block_start, which cannot lag, so it
 * is the completeness oracle both paths gate on. Callers build it with
 * isClientForwardedToolUse so the two sets are comparable by construction.
 */
export function trackerCoversStreamedCalls(
  tracker: EarlyStopTracker,
  streamedToolUseIds: ReadonlySet<string>
): boolean {
  if (streamedToolUseIds.size === 0) return false
  if (tracker.expected.size !== streamedToolUseIds.size) return false
  for (const id of streamedToolUseIds) {
    if (!tracker.expected.has(id)) return false
  }
  return true
}

/** The cache-stable assistant boundary after every forwarded call settled. */
export function settledToolCallAssistantUuid(tracker: EarlyStopTracker): string | undefined {
  return allForwardedCallsResolved(tracker) ? tracker.toolCallAssistantUuid : undefined
}

export function shouldEarlyStop(tracker: EarlyStopTracker): boolean {
  // Without an assistant UUID there is no valid resumeSessionAt checkpoint.
  // The caller still drains canonically, then evicts the unusable mapping.
  if (tracker.fired || !settledToolCallAssistantUuid(tracker)) return false
  tracker.fired = true
  return true
}

/** What a client-aborted stream must do with its session mapping. */
export type ClientAbortDisposition =
  | { action: "evict" }
  | { action: "none" }

/**
 * Decide the fate of a session whose stream the CLIENT aborted (the user hit
 * stop, or the connection dropped).
 *
 * A client abort leaves the SDK session ending in an interrupted tail. Even an
 * assistant UUID already seen in the iterator is not known durable until the
 * canonical result: the live PTY regression yielded that UUID but never wrote
 * it durably after abort. Therefore every owned mapping the turn may have
 * advanced is evicted, or kept behind the interrupted-turn check
 * (`interruptedMappingAction` in session/interruptedTurn.ts); a replay costs
 * one cache miss but cannot wedge on a missing or interrupted boundary.
 */
export function clientAbortDisposition(input: {
  isIndependentSession: boolean
  profileSessionId?: string
  currentSessionId?: string
  sawDuplicateToolUse: boolean
  toolCallAssistantUuid?: string
  /** Only passthrough turns create synthetic denial side branches. */
  passthrough: boolean
}): ClientAbortDisposition {
  // Fork/subagent requests never write the cache, so they have nothing to undo.
  if (input.isIndependentSession || !input.profileSessionId) return { action: "none" }
  // Iterator-observed UUIDs are not durable across an interrupted query, in
  // passthrough or internal mode. Evict and replay every owned mapping.
  return { action: "evict" }
}

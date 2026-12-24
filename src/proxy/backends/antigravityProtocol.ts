import { z } from "zod"

export class AntigravityError extends Error {
  // Plain fields rather than parameter properties: Node runs this file with
  // type stripping only, which refuses syntax that needs transforming.
  readonly status: number
  readonly type: string
  readonly retryAfter: number | undefined
  constructor(message: string, status = 400, type = "invalid_request_error", retryAfter: number | undefined = status === 429 ? 60 : status === 503 ? 5 : undefined) {
    super(message)
    this.status = status
    this.type = type
    this.retryAfter = retryAfter
  }
}

/** Preserve actionable account failures without retrying a potentially executed tool. */
export function classifyAgFailure(message: string): AntigravityError {
  if (/INVALID_ARGUMENT/.test(message)) return new AntigravityError(message)
  if (/rate.?limit|quota|resource.exhausted|too many requests|\b429\b/i.test(message)) {
    const seconds = /retry(?:[- ]after| in)[:= ]+(\d+)\s*(?:s|seconds)?/i.exec(message)?.[1]
    return new AntigravityError(message, 429, "rate_limit_error", seconds ? Math.min(86400, Math.max(1, Number(seconds))) : 60)
  }
  if (/unauthenticated|authentication required|sign.?in required|login required|token expired/i.test(message)) return new AntigravityError(message, 401, "authentication_error")
  if (/overloaded|service unavailable|\b503\b|\b529\b/i.test(message)) return new AntigravityError(message, 503, "overloaded_error")
  return new AntigravityError(message, 502, "api_error")
}

const textBlock = z.object({ type: z.literal("text"), text: z.string() })
const imageBlock = z.object({ type: z.literal("image"), source: z.union([z.object({ type: z.literal("url"), url: z.url().startsWith("https://") }).strict(), z.object({
  type: z.literal("base64"), media_type: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
  data: z.string().min(4).max(8 * 1024 * 1024).regex(/^[A-Za-z0-9+/]*={0,2}$/).refine(data => data.length % 4 === 0, "Invalid base64 length"),
}).strict()]) })
const documentBlock = z.object({ type: z.literal("document"), title: z.string().optional(), source: z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), media_type: z.literal("text/plain"), data: z.string().max(1024 * 1024) }).strict(),
  z.object({ type: z.literal("base64"), media_type: z.enum(["application/pdf", "text/plain"]), data: z.string().max(8 * 1024 * 1024) }).strict(),
]) }).strict()
const audioBlock = z.object({ type: z.literal("audio"), source: z.object({ type: z.literal("base64"), media_type: z.enum(["audio/wav", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/flac"]), data: z.string().max(8 * 1024 * 1024) }).strict() }).strict()
const videoBlock = z.object({ type: z.literal("video"), source: z.object({ type: z.literal("base64"), media_type: z.enum(["video/mp4", "video/webm", "video/quicktime"]), data: z.string().max(8 * 1024 * 1024) }).strict() }).strict()
const callBlock = z.object({ type: z.literal("tool_use"), id: z.string(), name: z.string(), input: z.record(z.string(), z.unknown()) })
const resultBlock = z.object({
  type: z.literal("tool_result"), tool_use_id: z.string(),
  content: z.union([z.string(), z.array(z.discriminatedUnion("type", [textBlock, imageBlock, documentBlock, audioBlock, videoBlock]))]).optional(), is_error: z.boolean().optional(),
})
const block = z.discriminatedUnion("type", [textBlock, imageBlock, documentBlock, audioBlock, videoBlock, callBlock, resultBlock])
const message = z.object({ role: z.enum(["user", "assistant"]), content: z.union([z.string(), z.array(block)]) })
const outputFormat = z.object({ type: z.literal("json_schema"), schema: z.record(z.string(), z.unknown()) }).strict()
const EFFORT_INPUT = z.enum(["minimal", "low", "medium", "high", "xhigh", "max"])
export type AgEffort = "low" | "medium" | "high" | "xhigh"
const EFFORT_FALLBACK: Record<AgEffort, readonly AgEffort[]> = {
  low: ["low", "medium", "high", "xhigh"],
  medium: ["medium", "high", "low", "xhigh"],
  high: ["high", "medium", "low"],
  xhigh: ["xhigh", "high"],
}
function clampAgEffort(effort: z.infer<typeof EFFORT_INPUT>): AgEffort {
  if (effort === "minimal") return "low"
  if (effort === "max") return "xhigh"
  return effort
}
const GEMINI_SUFFIXED = /^(gemini-[a-zA-Z0-9._-]+)-(low|medium|high|xhigh)$/
const GEMINI_UNSUFFIXED = /^(gemini-[a-zA-Z0-9._-]+)$/
function parseGeminiModel(model: string): { family: string; suffix?: AgEffort } | undefined {
  const suffixed = GEMINI_SUFFIXED.exec(model)
  if (suffixed) return { family: suffixed[1]!, suffix: suffixed[2] as AgEffort }
  const unsuffixed = GEMINI_UNSUFFIXED.exec(model)
  return unsuffixed ? { family: unsuffixed[1]! } : undefined
}
function hasGeminiFamilyVariant(family: string, availableModels: readonly string[]): boolean {
  return (["low", "medium", "high", "xhigh"] as const).some(level => availableModels.includes(`${family}-${level}`))
}
function resolveFamilyEffort(family: string, desired: AgEffort, availableModels?: readonly string[]): { model: string; effort: AgEffort } {
  if (availableModels?.length && hasGeminiFamilyVariant(family, availableModels)) {
    const matched = EFFORT_FALLBACK[desired].find(level => availableModels.includes(`${family}-${level}`))
    if (matched) return { model: `${family}-${matched}`, effort: matched }
  }
  return { model: `${family}-${desired}`, effort: desired }
}
const schema = z.object({
  meridian_tool_grammars: z.record(z.string(), z.object({ syntax: z.enum(['lark', 'regex']), definition: z.string().max(65536) }).strict()).refine(value => Object.keys(value).length <= 16, 'At most 16 custom grammars').optional(),
  meridian_session_key: z.string().max(512).optional(),
  model: z.string().min(1).max(200).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  messages: z.array(message).min(1),
  system: z.union([z.string(), z.array(textBlock)]).optional(),
  // A catalog is not an execution batch. The CLI accepts larger MCP catalogs;
  // retain per-tool validation and the runtime's separate action limits.
  tools: z.array(z.object({ name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), description: z.string().optional(), input_schema: z.record(z.string(), z.unknown()) })).default([]),
  stream: z.boolean().default(false), max_tokens: z.number().int().positive().optional(),
  tool_choice: z.discriminatedUnion("type", [
    z.object({ type: z.enum(["auto", "any"]), disable_parallel_tool_use: z.boolean().optional() }).strict(),
    z.object({ type: z.literal("none") }).strict(),
    z.object({ type: z.literal("tool"), name: z.string(), disable_parallel_tool_use: z.boolean().optional() }).strict(),
  ]).optional(),
  thinking: z.discriminatedUnion("type", [
    z.object({ type: z.literal("disabled") }),
    z.object({ type: z.literal("enabled"), budget_tokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), display: z.enum(["summarized", "omitted"]).optional() }).strict(),
    z.object({ type: z.literal("adaptive"), display: z.enum(["summarized", "omitted"]).optional() }),
  ]).optional(),
  output_config: z.object({
    effort: EFFORT_INPUT.transform(clampAgEffort).optional(),
    format: outputFormat.optional(),
  }).strict().optional(),
  output_format: outputFormat.optional(),
  temperature: z.number().optional(), top_p: z.number().optional(), top_k: z.number().optional(),
  stop_sequences: z.array(z.string().min(1).max(1024)).max(4).optional(),
}).passthrough()

export type AgRequest = z.infer<typeof schema>
export type AgMessage = z.infer<typeof message>
export type AgBlock = z.infer<typeof block>
export type AgCall = z.infer<typeof callBlock>
export type AgResult = z.infer<typeof resultBlock>
const KNOWN_MESSAGE_BLOCKS = new Set(["text", "image", "document", "audio", "video", "tool_use", "tool_result"])
const DROPPED_THINKING_BLOCKS = new Set(["thinking", "redacted_thinking"])
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
const syntheticSteering = new WeakSet<object>()
function boundedDescription(text: string): string {
  const limit = 20_000
  if (text.length <= limit) return text
  const end = (text.charCodeAt(limit - 1) & 0xFC00) === 0xD800 && (text.charCodeAt(limit) & 0xFC00) === 0xDC00 ? limit - 1 : limit
  return text.slice(0, end) + "...(truncated)"
}
function describeUnknownBlock(block: Record<string, unknown>): string {
  const type = typeof block.type === "string" ? block.type : "unknown"
  if (type === "tool_reference" && typeof block.tool_name === "string") return boundedDescription(`[tool reference: ${block.tool_name}]`)
  const body: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(block)) {
    if (key !== "type" && key !== "cache_control") body[key] = val
  }
  try {
    return boundedDescription(`[${type}] ${JSON.stringify(body) ?? "{}"}`)
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) throw new AntigravityError("Unknown content block cannot be represented as text")
    throw error
  }
}
function normalizeBlockList(blocksInput: unknown[], insideResult: boolean): unknown[] {
  const out: unknown[] = []
  for (const item of blocksInput) {
    if (!isRecord(item) || typeof item.type !== "string") { out.push(item); continue }
    if (DROPPED_THINKING_BLOCKS.has(item.type)) continue
    if (!insideResult && item.type === "tool_result" && Array.isArray(item.content)) {
      out.push({ ...item, content: normalizeBlockList(item.content, true) })
    } else if (KNOWN_MESSAGE_BLOCKS.has(item.type)) {
      out.push(item)
    } else {
      out.push({ type: "text", text: describeUnknownBlock(item) })
    }
  }
  return out
}
function systemMessageText(content: unknown): string | undefined {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return undefined
  // A replayed system entry may carry unknown non-media announcements (such as Claude Code's
  // tool_addition/tool_removal). Known non-text blocks, thinking blocks, and malformed entries
  // are never narrated, truncated, or silently dropped.
  const parts: string[] = []
  for (const item of content) {
    if (!isRecord(item) || typeof item.type !== "string") {
      throw new AntigravityError("Invalid content block in system message; expected a block object with a string type")
    }
    if (KNOWN_MESSAGE_BLOCKS.has(item.type)) {
      if (item.type !== "text" || typeof item.text !== "string") {
        throw new AntigravityError(`Unsupported or malformed "${item.type}" block in system message; system messages support text and unknown non-media announcements only`)
      }
      parts.push(item.text)
      continue
    }
    if (DROPPED_THINKING_BLOCKS.has(item.type)) {
      throw new AntigravityError(`Unsupported "${item.type}" block in system message`)
    }
    parts.push(describeUnknownBlock(item))
  }
  return parts.join("\n")
}
const VALID_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/
// Schema-less typed entries the CLI cannot advertise: hosted Anthropic server tools
// (search, fetch, code execution, advisor) and Claude Code tool-search stubs.
// Client-executed and name-only custom tools stay rejected.
const DROPPABLE_SERVER_TOOL_TYPE = /^(?:web_search|web_fetch|code_execution|advisor|tool_search_tool)(?:_|$)/
function isEmptyMessageContent(content: AgMessage["content"]): boolean {
  if (typeof content === "string") return content.trim().length === 0
  if (content.length === 0) return true
  return content.every(block => block.type === "text" && block.text.trim().length === 0)
}

const SCHEMA_MAP_KEYWORDS = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"])
const SCHEMA_CHILD_KEYWORDS = new Set(["additionalProperties", "additionalItems", "unevaluatedProperties", "unevaluatedItems", "contains", "propertyNames", "not", "if", "then", "else"])
const SCHEMA_ARRAY_KEYWORDS = new Set(["anyOf", "oneOf", "allOf", "prefixItems"])

function backfillArraySchemaList(list: unknown[], depth: number): { value: unknown[]; changed: boolean } {
  let changed = false
  const out = list.map(entry => {
    const rep = backfillArrayItems(entry, depth)
    if (rep.changed) changed = true
    return rep.value
  })
  return { value: changed ? out : list, changed }
}

function backfillArrayMap(map: Record<string, unknown>, depth: number): { value: Record<string, unknown>; changed: boolean } {
  let changed = false
  const out: Record<string, unknown> = {}
  for (const [name, nested] of Object.entries(map)) {
    const rep = backfillArrayItems(nested, depth)
    out[name] = rep.value
    if (rep.changed) changed = true
  }
  return { value: changed ? out : map, changed }
}

// Gemini requires `items` on every array-typed schema property. Claude Code workflow tools
// declare bare `{ type: "array" }`; walk only schema-valued JSON Schema keywords so literal
// data keywords (`const`, `enum`, `default`, `examples`) are never mutated.
function backfillArrayItems(node: unknown, depth: number): { value: unknown; changed: boolean } {
  if (depth > 32 || !isRecord(node)) return { value: node, changed: false }
  const out: Record<string, unknown> = { ...node }
  let changed = false
  for (const [key, child] of Object.entries(node)) {
    if (SCHEMA_MAP_KEYWORDS.has(key) && isRecord(child)) {
      const rep = backfillArrayMap(child, depth + 1)
      if (rep.changed) { out[key] = rep.value; changed = true }
    } else if (SCHEMA_CHILD_KEYWORDS.has(key) && isRecord(child)) {
      const rep = backfillArrayItems(child, depth + 1)
      if (rep.changed) { out[key] = rep.value; changed = true }
    } else if (key === "items") {
      if (Array.isArray(child)) {
        const rep = backfillArraySchemaList(child, depth + 1)
        if (rep.changed) { out[key] = rep.value; changed = true }
      } else if (isRecord(child)) {
        const rep = backfillArrayItems(child, depth + 1)
        if (rep.changed) { out[key] = rep.value; changed = true }
      }
    } else if (SCHEMA_ARRAY_KEYWORDS.has(key) && Array.isArray(child)) {
      const rep = backfillArraySchemaList(child, depth + 1)
      if (rep.changed) { out[key] = rep.value; changed = true }
    }
  }
  if (node.type === "array" && node.items === undefined) {
    out.items = {}
    changed = true
  }
  return { value: changed ? out : node, changed }
}

function normalizeAgRequestInput(value: unknown): { value: unknown; droppedTools: string[]; steering: Map<number, number[]> } {
  const steering = new Map<number, number[]>()
  if (!isRecord(value)) return { value, droppedTools: [], steering }
  const next: Record<string, unknown> = { ...value }
  if (Array.isArray(value.messages)) {
    const messages: unknown[] = []
    let pendingSystemTexts: string[] = []
    const flushPendingSystem = () => {
      if (!pendingSystemTexts.length) return
      const text = pendingSystemTexts.join("\n\n")
      pendingSystemTexts = []
      steering.set(messages.length, [0])
      messages.push({ role: "user", content: [{ type: "text", text }] })
    }
    for (const [index, msg] of value.messages.entries()) {
      if (!isRecord(msg)) { flushPendingSystem(); messages.push(msg); continue }
      if (msg.role === "system") {
        const text = systemMessageText(msg.content)
        if (text !== undefined) {
          if (text.trim()) pendingSystemTexts.push(`[system]\n${text}`)
          continue
        }
      }
      // Coalesce synthetic [system] blocks into the immediately following user message
      // (retaining order) so role:system between assistant tool_use and user tool_result
      // keeps strict pending-pair validation intact without merging unrelated user turns.
      if (msg.role === "user" && pendingSystemTexts.length && (typeof msg.content === "string" || Array.isArray(msg.content))) {
        const prefixBlocks = pendingSystemTexts.map(text => ({ type: "text", text }))
        steering.set(messages.length, prefixBlocks.map((_, at) => at))
        pendingSystemTexts = []
        const userBlocks = typeof msg.content === "string"
          ? (msg.content.trim() ? [{ type: "text", text: msg.content }] : [])
          : normalizeBlockList(msg.content, false)
        messages.push({ ...msg, content: [...prefixBlocks, ...userBlocks] })
        continue
      }
      flushPendingSystem()
      if (Array.isArray(msg.content)) {
        const normalized = normalizeBlockList(msg.content, false)
        if (normalized.length === 0 && msg.content.length > 0 && (msg.role === "assistant" || (msg.role === "user" && index < value.messages.length - 1))) continue
        messages.push({ ...msg, content: normalized })
      } else {
        messages.push(msg)
      }
    }
    flushPendingSystem()
    next.messages = messages
  }
  const dropped = new Set<string>()
  if (Array.isArray(value.tools)) {
    const kept: unknown[] = []
    let schemaDefaults = false
    for (const tool of value.tools) {
      // MCP tool definitions may legitimately omit inputSchema (MCP spec: no arguments).
      if (isRecord(tool) && tool.input_schema === undefined && typeof tool.name === "string" && tool.name.startsWith("mcp__")) {
        kept.push({ ...tool, input_schema: { type: "object", properties: {}, additionalProperties: false } })
        schemaDefaults = true
        continue
      }
      if (
        isRecord(tool) &&
        typeof tool.type === "string" &&
        DROPPABLE_SERVER_TOOL_TYPE.test(tool.type) &&
        tool.input_schema === undefined &&
        typeof tool.name === "string" &&
        VALID_TOOL_NAME.test(tool.name) &&
        (tool.description === undefined || typeof tool.description === "string")
      ) {
        dropped.add(tool.name)
        continue
      }
      if (isRecord(tool) && isRecord(tool.input_schema)) {
        const rep = backfillArrayItems(tool.input_schema, 0)
        if (rep.changed) { kept.push({ ...tool, input_schema: rep.value }); schemaDefaults = true; continue }
      }
      kept.push(tool)
    }
    if (dropped.size || schemaDefaults) {
      next.tools = kept
      const keptNames = new Set(kept.filter(isRecord).map(t => t.name).filter((n): n is string => typeof n === "string"))
      if (isRecord(value.tool_choice)) {
        const tc = value.tool_choice
        if (schema.shape.tool_choice.safeParse(tc).success && ((tc.type === "tool" && typeof tc.name === "string" && dropped.has(tc.name) && !keptNames.has(tc.name)) || (tc.type === "any" && !kept.length))) {
          const { name: _name, ...rest } = tc
          next.tool_choice = { ...rest, type: "auto" }
        }
      }
    }
  }
  return { value: next, droppedTools: Array.from(dropped), steering }
}
function validateAgBase(value: unknown, adaptThinkingBudgets: boolean): { request: AgRequest; droppedTools: string[] } {
  const normalized = normalizeAgRequestInput(value)
  const parsed = schema.safeParse(normalized.value)
  if (!parsed.success) throw new AntigravityError("Antigravity supports text, images, documents and adapted media; invalid or unsupported request: " + parsed.error.issues.map(i => i.path.join(".") + " " + i.message).join("; "))
  const request = parsed.data
  for (const [messageIndex, indices] of normalized.steering) {
    const content = request.messages[messageIndex]!.content
    if (Array.isArray(content)) for (const index of indices) syntheticSteering.add(content[index]!)
  }
  if (request.thinking?.type === "enabled" && !adaptThinkingBudgets) {
    throw new AntigravityError("Numeric thinking budgets require MERIDIAN_AGY_ADAPT_THINKING_BUDGETS=1; this maps budgets to approximate Gemini effort, not token limits")
  }
  if (request.output_format) {
    if (request.output_config?.format) throw new AntigravityError("Use only one of output_format and output_config.format")
    request.output_config = { ...request.output_config, format: request.output_format }
    delete request.output_format
  }
  for (const key of ["temperature", "top_p", "top_k"] as const) {
    delete request[key]
  }
  if (request.betas !== undefined) throw new AntigravityError("Antigravity does not support betas")
  const choice = request.tool_choice
  if (choice?.type === "tool" && !request.tools.some(t => t.name === choice.name)) throw new AntigravityError("tool_choice names an unknown tool")
  if (request.tool_choice?.type === "any" && !request.tools.length) throw new AntigravityError("tool_choice any requires tools")

  if (new Set(request.tools.map(t => t.name)).size !== request.tools.length) throw new AntigravityError("Duplicate tool names")
  if (request.messages.at(-1)?.role !== "user") throw new AntigravityError("The last message must be a user message")
  if (isEmptyMessageContent(request.messages.at(-1)!.content)) throw new AntigravityError("The last user message must not be empty")
  // A replay must never turn an unpaired historical action into a fresh instruction.
  const seen = new Set<string>()
  let pending = new Set<string>()
  for (const message of request.messages) {
    const content = blocks(message)
    const results = content.filter(b => b.type === "tool_result")
    if (pending.size && (message.role !== "user" || results.length !== pending.size)) throw new AntigravityError("Every tool call must have a matching result in the next user message")
    for (const b of content) {
      if (b.type === "tool_use") {
        if (message.role !== "assistant" || !b.id || seen.has(b.id)) throw new AntigravityError("Invalid or duplicate historical tool call")
        seen.add(b.id)
      }
      if (b.type === "tool_result") {
        if (message.role !== "user" || !pending.delete(b.tool_use_id)) throw new AntigravityError("Unknown or duplicate historical tool result")
      }
    }
    if (pending.size) throw new AntigravityError("Missing historical tool result")
    pending = new Set(content.filter(b => b.type === "tool_use").map(b => b.id))
  }
  return { request, droppedTools: normalized.droppedTools }
}
function applyAgEffortAndBudget(request: AgRequest, availableModels?: readonly string[]): AgRequest {
  const gemini = parseGeminiModel(request.model)
  if (request.thinking?.type === "enabled") {
    const family = gemini && (gemini.suffix || availableModels === undefined || hasGeminiFamilyVariant(gemini.family, availableModels)) ? gemini.family : undefined
    if (!family) throw new AntigravityError("Thinking-budget adaptation requires a Gemini low/medium/high/xhigh model slug from /v1/models")
    const budget = request.thinking.budget_tokens
    const desired: AgEffort = budget <= 2048 ? "low" : budget <= 8192 ? "medium" : "high"
    if (request.output_config?.effort && request.output_config.effort !== desired) {
      throw new AntigravityError("Explicit effort conflicts with the adapted thinking budget")
    }
    const resolved = resolveFamilyEffort(family, desired, availableModels)
    request.model = resolved.model
    request.thinking = { type: "adaptive", ...(request.thinking.display ? { display: request.thinking.display } : {}) }
    request.output_config = { ...request.output_config, effort: resolved.effort }
    return request
  }
  if (request.output_config?.effort) {
    let effort = request.output_config.effort
    if (!gemini && effort === "xhigh") {
      effort = "high"
      request.output_config = { ...request.output_config, effort: "high" }
    }
    if (gemini) {
      if (gemini.suffix) {
        request.output_config = { ...request.output_config, effort: gemini.suffix }
        return request
      }
      if (availableModels === undefined || hasGeminiFamilyVariant(gemini.family, availableModels)) {
        const resolved = resolveFamilyEffort(gemini.family, effort, availableModels)
        request.model = resolved.model
        request.output_config = { ...request.output_config, effort: resolved.effort }
        return request
      }
    }
    // A bare family slug (claude-opus-5-5) plus effort selects the account's matching
    // variant when it exists; a suffixed slug is not rewritten (mismatch still throws).
    if (!gemini && availableModels?.includes(`${request.model}-${effort}`)) {
      request.model = `${request.model}-${effort}`
      request.output_config = { ...request.output_config, effort }
      return request
    }
    if (!request.model.endsWith("-" + effort)) {
      throw new AntigravityError("This agy model does not support the requested effort override; select the matching low/medium/high/xhigh model slug from /v1/models")
    }
  }
  return request
}
export function parseAgRequestWithMeta(
  value: unknown,
  adaptThinkingBudgets = false,
  availableModels?: readonly string[],
): { request: AgRequest; droppedTools: string[] } {
  const result = validateAgBase(value, adaptThinkingBudgets)
  applyAgEffortAndBudget(result.request, availableModels)
  return result
}
export function parseAgRequest(value: unknown, adaptThinkingBudgets = false, availableModels?: readonly string[]): AgRequest {
  return parseAgRequestWithMeta(value, adaptThinkingBudgets, availableModels).request
}
export async function resolveAgRequest(
  value: unknown,
  adaptThinkingBudgets: boolean,
  discoverModels: () => Promise<readonly string[]>,
): Promise<{ request: AgRequest; droppedTools: string[]; budgetAdapted: boolean; effortAdapted: boolean }> {
  const result = validateAgBase(value, adaptThinkingBudgets)
  const { request } = result
  const inputModel = request.model
  const inputEffort = isRecord(value) && isRecord(value.output_config) ? value.output_config.effort : undefined
  const budgetAdapted = request.thinking?.type === "enabled"
  const gemini = parseGeminiModel(inputModel)
  const needsDiscovery = (gemini && (budgetAdapted || !gemini.suffix && request.output_config?.effort !== undefined)) || (request.output_config?.effort !== undefined && !/-(low|medium|high|xhigh)$/.test(inputModel))
  applyAgEffortAndBudget(request, needsDiscovery ? await discoverModels() : undefined)
  return { ...result, budgetAdapted, effortAdapted: request.model !== inputModel || request.output_config?.effort !== inputEffort }
}
export function blocks(message: AgMessage): AgBlock[] {
  return typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content
}
export function stable(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]"
  if (value && typeof value === "object") return "{" + Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => JSON.stringify(key) + ":" + stable(val)).join(",") + "}"
  return JSON.stringify(value) ?? "null"
}
/** Previous identity retained for exact lookups of records written before normalization. */
export function exactHistoryKey(messages: AgMessage[]): string {
  return stable(messages.map(message => ({ role: message.role, content: blocks(message) })))
}
/** Conversation identity for continuation and reuse. Boundary whitespace of
 *  assistant text is not part of it; see the backend SPEC, *History identity*. */
export function historyKey(messages: AgMessage[]): string {
  return stable(messages.map(m => ({
    role: m.role,
    content: m.role === "assistant"
      ? blocks(m).map(block => block.type === "text" ? { ...block, text: block.text.trim() } : block)
      : blocks(m),
  })))
}
export function contractKey(request: AgRequest): string {
  return stable({ session: request.meridian_session_key, grammars: request.meridian_tool_grammars, model: request.model, system: request.system, tools: request.tools, max_tokens: request.max_tokens, thinking: request.thinking, stop_sequences: request.stop_sequences, output_config: request.output_config })
}
/** Client plugins may refresh instructions/tool definitions, but cannot retarget a pending execution. */
export function sameAgExecutionContract(previous: AgRequest, next: AgRequest): boolean {
  return contractKey({ ...previous, system: next.system, tools: next.tools }) === contractKey(next)
}
export function hasAgImages(messages: AgMessage[]): boolean {
  return messages.some(m => blocks(m).some(b => (b.type === "image" || b.type === "document" || b.type === "audio" || b.type === "video") || (b.type === "tool_result" && Array.isArray(b.content) && b.content.some(c => c.type === "image" || c.type === "document" || c.type === "audio" || c.type === "video"))))
}
export function availableAgTools(request: AgRequest): AgRequest["tools"] {
  const choice = request.tool_choice
  return choice?.type === "none" ? [] : choice?.type === "tool" ? request.tools.filter(t => t.name === choice.name) : request.tools
}
export function parallelAgTool(request: AgRequest): AgRequest["tools"][number] | undefined {
  if (!availableAgTools(request).length || (request.tool_choice && "disable_parallel_tool_use" in request.tool_choice && request.tool_choice.disable_parallel_tool_use)) return undefined
  let name = "meridian_parallel"
  while (request.tools.some(tool => tool.name === name)) name = "_" + name
  return { name, description: "Execute independent client tools concurrently in one batch. Use this for parallel requests, including repeated calls to the same tool with different arguments. Each result identifies its original name and input. Follow the exact client schemas supplied in the prompt.", input_schema: { type: "object", properties: { calls: { type: "array", minItems: 2, maxItems: 16, items: { type: "object", properties: { name: { type: "string", enum: availableAgTools(request).map(tool => tool.name) }, arguments: { type: "object" } }, required: ["name", "arguments"], additionalProperties: false } } }, required: ["calls"], additionalProperties: false } }
}
export function forcedAgTool(request: AgRequest): boolean {
  return request.tool_choice?.type === "any" || request.tool_choice?.type === "tool"
}
/**
 * Where the tool definitions for this response are: `inline` in this prompt, `primed` in earlier contract loading
 * steps of a cold split, or given `earlier` in the same Antigravity conversation (a continuation).
 */
export type AgToolDelivery = "inline" | "primed" | "earlier"
export function toolChoiceInstruction(request: AgRequest, delivery: AgToolDelivery = "inline"): string {
  const instruction = request.tool_choice?.type === "tool" ? `For this response you must call the client tool ${request.tool_choice.name}. Do not answer with prose.`
    : request.tool_choice?.type === "any" ? "For this response you must call a client tool. Do not answer with prose."
    : request.tool_choice?.type === "none" ? "For this response do not call client tools. Answer the user."
    : "Choose whether to call a client tool or answer the user."
  const parallel = parallelAgTool(request)
  const batch = parallel ? `\nFor independent parallel client actions, call the meridian_client MCP tool ${parallel.name} with {calls:[{name,arguments},...]}. It delivers those calls together to the client.` : ""
  if (delivery === "primed") return instruction + (parallel ? batch + " Its definition is among the contract tool definitions." : "") +
    "\nThe complete client tool definitions for this response were delivered verbatim in the earlier contract loading steps. Use those exact schemas; do not read CLI metadata files to discover tools."
  // The batch tool's enum and presence follow tool_choice, which a continuation may change, so it stays inline.
  const inlineBatch = parallel ? batch + "\n" + JSON.stringify(parallel) : ""
  if (delivery === "earlier") return instruction + inlineBatch + "\nThe client tool definitions given earlier in this Antigravity conversation still apply unchanged. Use those exact schemas; do not read CLI metadata files to discover tools."
  return instruction + inlineBatch + "\nThe complete client tool definitions for this response follow. Use these exact schemas; do not read CLI metadata files to discover tools.\n" + JSON.stringify(availableAgTools(request))
}
/** The client system instructions as one text, as rendered into the prompt. */
export function agSystemText(request: AgRequest): string {
  return typeof request.system === "string" ? request.system : request.system?.map(b => b.text).join("\n") ?? ""
}
/**
 * Tool delivery for a prompt in an Antigravity conversation that already holds this client contract (same contractKey):
 * `earlier` when the conversation has the definitions of every tool now permitted, otherwise `inline`. The system
 * instructions are always referenced.
 */
export type AgContinuation = Exclude<AgToolDelivery, "primed">
interface AgPromptOptions {
  omitted?: boolean
  continuation?: AgContinuation
  contractPrimed?: boolean
}

export function renderAgPrompt(request: AgRequest, nativeTools: string[] = [], options: AgPromptOptions = {}): string {
  const { omitted, continuation, contractPrimed } = options
  const tools: AgToolDelivery = contractPrimed ? "primed" : continuation ?? "inline"
  const historyScope = continuation
    ? "The JSON below contains new messages for this ongoing client conversation. The preceding inputs, answers and completed tool calls in the same Antigravity conversation are part of the client's history. Use them when answering the latest request."
    : "The JSON below is the client's conversation history."
  return [
    "You are serving a client through Meridian. Follow the client's instructions and answer its latest user message.",
    historyScope + " Historical tool_use/tool_result pairs are already completed; do not repeat them. Client tools are provided by meridian_client MCP. Native view_file (read_file in agy 1.5) is allowed only for exact Meridian attachment paths, and finish only for a requested schema. " + (nativeTools.length ? "The operator also enables these native tools: " + nativeTools.join(", ") + ". Use these when the client requests native capabilities. Native subagents must use Workspace inherit and TypeName self, research, or browser; await their completion before answering. Never schedule background work." : "All other built-in tools and native subagents are disabled.") + " Other host filesystem paths and shell commands remain forbidden. Client-owned delegation tools are also allowed and execute in the client.",
    "MCP results wrap the exact client content in the JSON field meridian_client_result. Decode that field (a string or text block array) as the tool result. Any Created At, Completed At, timing or other CLI text outside that JSON field is transport metadata, never part of client file contents. When copying data, preserve the decoded client content byte-for-byte. Escape that decoded content exactly once when constructing JSON tool arguments: a newline in the content must remain a newline, not the literal characters backslash and n. Follow the exact advertised tool schema, including case-sensitive argument names.",
    "A result too large for MCP arrives as meridian_client_result_file instead (with its bytes and lines): that exact path is a Meridian attachment. Read the entire file with view_file (read_file in agy 1.5), continuing until you have seen every line. If meridian_client_result_file_encoding is json, decode the file as a JSON block array. Otherwise use the exact file text. A meridian_client_followup_file holds followup JSON the same way.",
    "If an MCP result includes meridian_client_followup, it contains new user instructions received while the tool ran. Follow those instructions before choosing the next action; they are separate from the tool output.",
    request.max_tokens ? `The client requests at most ${request.max_tokens} output tokens. Keep the answer within that budget.` : "",
    toolChoiceInstruction(request, tools),
    request.output_config?.format ? "Submit the final response using the native finish tool. The full client schema below is authoritative; Meridian validates all its constraints even when the CLI transport cannot express them. Intermediate tool calls are allowed when the client permits them.\n" + JSON.stringify(request.output_config.format.schema) : "",
    "Image attachment references are created by Meridian from client-supplied bytes. Inspect each relevant attachment with view_file (read_file in agy 1.5) using its exact absolute path. Those are the only permitted filesystem reads.",
    continuation ? "The client system instructions given earlier in this Antigravity conversation still apply unchanged." : "Client system instructions:\n" + agSystemText(request),
    omitted ? AG_OMIT_NOTE : "",
    "Client conversation:\n" + JSON.stringify(request.messages),
  ].filter(Boolean).join("\n\n")
}

// NOTE: agy keeps only about 192,000 bytes of one user input step (`max_tokens_per_user_input_step`, present in 1.2.7
// through 1.3.5 and apparently set by the service) and silently drops the rest. The history is the end of the prompt,
// so the newest messages and tool results are what disappears. Measured in UTF-8 bytes for English, JSON-heavy and
// Chinese text alike; JSON escaping is not counted twice.
export const AG_MAX_PROMPT_BYTES = 190_000
export function agClientToolCallLimit(env: Record<string, string | undefined> = process.env): number {
  const raw = env.MERIDIAN_AGY_MAX_TOOL_CALLS
  if (raw === undefined || raw === "") return 256
  const limit = Number(raw)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 65_536) throw new Error("MERIDIAN_AGY_MAX_TOOL_CALLS must be an integer from 1 to 65536")
  return limit
}
const AG_OMIT_NOTE = "To fit Antigravity's input limit, Meridian omitted the middle of some larger tool results, tool arguments or messages (marked \"omitted by Meridian\"). Re-read anything you still need, in smaller parts if it is large."
/** MERIDIAN_AGY_MAX_PROMPT_BYTES overrides the prompt byte limit; 0 disables it. */
export function agPromptByteLimit(env: Record<string, string | undefined> = process.env): number {
  const raw = env.MERIDIAN_AGY_MAX_PROMPT_BYTES
  if (raw === undefined || raw === "") return AG_MAX_PROMPT_BYTES
  const limit = Number(raw)
  return Number.isSafeInteger(limit) && limit >= 0 ? limit : AG_MAX_PROMPT_BYTES
}
function promptTooLong(bytes: number, limit: number): AntigravityError {
  return new AntigravityError(`prompt is too long: ${bytes} bytes > ${limit} maximum that Antigravity accepts without silently dropping the end of the conversation`)
}
const attachmentText = new WeakSet<object>()
/** Records a text block Meridian rendered in place of a client attachment (image, document, media); returns it. */
export function markAgAttachmentText<T extends AgBlock>(block: T): T {
  attachmentText.add(block)
  return block
}
/** A text block Meridian rendered in place of a client attachment. */
export function isAgAttachmentText(block: AgBlock): boolean {
  return attachmentText.has(block)
}
/** A synthetic [system] steering block converted from a client role:"system" message. */
export function isSyntheticSteering(block: AgBlock): boolean {
  return syntheticSteering.has(block)
}
/** Nonblank user-typed text: neither synthetic steering nor text rendered in place of an attachment. */
export function isTypedUserText(block: AgBlock): block is Extract<AgBlock, { type: "text" }> {
  return block.type === "text" && block.text.trim() !== "" && !syntheticSteering.has(block) && !attachmentText.has(block)
}
/** The newest user message with typed text: the client's current request. */
export function latestTypedRequest(messages: AgMessage[]): number {
  return messages.findLastIndex(message => message.role === "user" && blocks(message).some(isTypedUserText))
}
/** Text with its middle replaced by a marker, or undefined when that would not make it shorter. */
function omitMiddle(text: string, keep: number, min: number): string | undefined {
  if (text.length <= min) return undefined
  // A cut inside a surrogate pair would leave a lone surrogate in the kept head or tail, so move it inward.
  const isLow = (at: number) => (text.charCodeAt(at) & 0xFC00) === 0xDC00, isHigh = (at: number) => (text.charCodeAt(at) & 0xFC00) === 0xD800
  const headEnd = keep > 0 && isHigh(keep - 1) && isLow(keep) ? keep - 1 : keep
  const tailStart = keep > 0 && isLow(text.length - keep) && isHigh(text.length - keep - 1) ? text.length - keep + 1 : text.length - keep
  const out = `${text.slice(0, headEnd)}\n[... ${tailStart - headEnd} chars omitted by Meridian: Antigravity input limit; re-read if needed ...]\n${text.slice(tailStart)}`
  return out.length < text.length ? out : undefined
}
/** Every string leaf of a JSON value shrunk, keys, array shape and other values unchanged; the same value when nothing qualified. */
function omitDeep(value: unknown, cut: (text: string) => string | undefined): unknown {
  if (typeof value === "string") return cut(value) ?? value
  if (Array.isArray(value)) { const items = value.map(item => omitDeep(item, cut)); return items.some((item, i) => item !== value[i]) ? items : value }
  if (value && typeof value === "object") { const entries = Object.entries(value).map(([key, item]) => [key, omitDeep(item, cut)] as const); return entries.some(([key, item]) => item !== (value as Record<string, unknown>)[key]) ? Object.fromEntries(entries) : value }
  return value
}
export type AgOmitKind = "result" | "use" | "text"
type Loose = { type?: string; text?: string; content?: unknown; input?: Record<string, unknown> }
/** One message with one kind of content shrunk (tool results, tool_use arguments or text); the same object when nothing qualified. */
export function omitAgMessage(message: AgMessage, kind: AgOmitKind, keep: number, min: number, protectSteering = false): AgMessage {
  const cut = (text: string) => omitMiddle(text, keep, min)
  const text = (b: Loose): Loose => { const t = typeof b.text === "string" ? cut(b.text) : undefined; return t === undefined ? b : { ...b, text: t } }
  if (typeof message.content === "string") { const t = kind === "text" ? cut(message.content) : undefined; return t === undefined ? message : { ...message, content: t } }
  let changed = false
  const content = (message.content as Loose[]).map(b => {
    let next = b
    if (kind === "text" && b.type === "text" && !(protectSteering && syntheticSteering.has(b))) next = text(b)
    else if (kind === "result" && b.type === "tool_result") {
      if (typeof b.content === "string") { const t = cut(b.content); if (t !== undefined) next = { ...b, content: t } }
      else if (Array.isArray(b.content)) { const parts = (b.content as Loose[]).map(part => part.type === "text" ? text(part) : part); if (parts.some((part, i) => part !== (b.content as Loose[])[i])) next = { ...b, content: parts } }
    } else if (kind === "use" && b.type === "tool_use" && b.input) {
      const input = omitDeep(b.input, cut)
      if (input !== b.input) next = { ...b, input: input as Record<string, unknown> }
    }
    if (next !== b) changed = true
    return next
  })
  return changed ? { ...message, content } as AgMessage : message
}
/**
 * renderAgPrompt plus an optional suffix, kept within `limit` bytes instead of letting agy drop the newest messages.
 * Shrinks the oldest large content first, to head-and-tail snippets and then to markers: tool results, tool_use
 * arguments and long text before the client's current request; then older tool work and assistant text since it;
 * last, the newest round's tool results and arguments, including tool results sent with the request. The request's
 * own text is never shrunk: when it alone does not fit, the request fails with a 400 prompt-too-long error. Under the
 * limit the prompt is unchanged.
 */
export function renderAgPromptWithinLimit(request: AgRequest, nativeTools: string[] = [], suffix = "", limit = agPromptByteLimit()): string {
  const full = renderAgPrompt(request, nativeTools) + suffix
  if (!limit || Buffer.byteLength(full) <= limit) return full
  const current = latestTypedRequest(request.messages)
  const lastAssistant = request.messages.findLastIndex(m => m.role === "assistant"), lastUser = request.messages.findLastIndex(m => m.role === "user")
  // Tool results that arrive with the request (some clients add text next to them) count as the newest round.
  const newest = new Set([lastAssistant, lastUser, current].filter(at => at >= 0 && at >= current))
  const size = (message: AgMessage) => Buffer.byteLength(JSON.stringify(message))
  let messages = request.messages, changed = false
  let excess = Buffer.byteLength(full) - limit + Buffer.byteLength(AG_OMIT_NOTE) + 2
  const render = () => renderAgPrompt({ ...request, messages }, nativeTools, { omitted: true }) + suffix
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)
  const phases: Array<{ at: number[]; kinds: readonly AgOmitKind[]; passes: readonly (readonly [number, number])[] }> = [
    { at: range(0, current), kinds: ["result", "use", "text"], passes: [[300, 2000], [0, 200]] },
    { at: range(current + 1, messages.length).filter(at => !newest.has(at)), kinds: ["result", "use", "text"], passes: [[300, 2000], [0, 200]] },
    { at: [...newest].sort((a, b) => a - b), kinds: ["result", "use"], passes: [[4000, 10000], [1000, 2500]] },
  ]
  for (const { at, kinds, passes } of phases) for (const [keep, min] of passes) for (const kind of kinds) for (const i of at) {
    const next = omitAgMessage(messages[i]!, kind, keep, min, i > current)
    if (next === messages[i]) continue
    if (!changed) { messages = [...messages]; changed = true }
    excess -= size(messages[i]!) - size(next)
    messages[i] = next
    if (excess > 0) continue
    const prompt = render(), over = Buffer.byteLength(prompt) - limit
    if (over <= 0) return prompt
    excess = over
  }
  const prompt = changed ? render() : full, bytes = Buffer.byteLength(prompt)
  if (bytes > limit) throw promptTooLong(bytes, limit)
  return prompt
}

export type AgEvent =
  | { kind: "text"; text: string }
  | { kind: "tool"; call: AgCall }
  | { kind: "usage"; input: number; output: number; cache: number; parent: boolean }
  | { kind: "end" }
  | { kind: "error"; error: Error }

/** Single consumer, bounded upstream buffering; tools stay pending between HTTP responses. */
export class AgEventQueue {
  private items: AgEvent[] = []
  private waiter?: (event: AgEvent) => void
  private failure?: Error
  push(event: AgEvent): void {
    if (this.failure) return
    if (this.waiter) { const waiter = this.waiter; this.waiter = undefined; waiter(event) }
    else {
      if (this.items.length >= 8192) { this.fail(new Error("Antigravity event buffer exceeded")); return }
      this.items.push(event)
    }
  }
  fail(error: Error): void {
    this.failure = error
    this.items = []
    if (this.waiter) { const waiter = this.waiter; this.waiter = undefined; waiter({ kind: "error", error }) }
  }
  takeQueuedTools(): AgCall[] {
    const calls: AgCall[] = []
    while (this.items[0]?.kind === "tool") {
      const event = this.items.shift()!
      if (event.kind === "tool") calls.push(event.call)
    }
    return calls
  }
  next(): Promise<AgEvent> {
    if (this.failure) return Promise.resolve({ kind: "error", error: this.failure })
    const event = this.items.shift()
    if (event) return Promise.resolve(event)
    if (this.waiter) return Promise.reject(new Error("Concurrent Antigravity response consumer"))
    return new Promise(resolve => { this.waiter = resolve })
  }
}

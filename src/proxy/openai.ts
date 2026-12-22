/**
 * OpenAI ↔ Anthropic format translation.
 *
 * Pure functions — no I/O, no side effects. Used by the /v1/chat/completions
 * and /v1/models routes in server.ts.
 *
 * Design note: OpenAI clients always send the full conversation history on
 * every request. Feeding that directly into Meridian's session system would
 * classify every turn as "undo" or "diverged" (since the message list keeps
 * changing). Instead:
 *   1. The last user message becomes the actual SDK request
 *   2. Prior turns are packed into a <conversation_history> block in the
 *      system prompt so Claude has context
 *   3. Each chat completions request gets a fresh SDK session
 * A request that carries a session key the adapter recognizes (Jcode's
 * x-jcode-session, or the OpenCode-family x-opencode-session /
 * x-session-affinity, or the generic x-session-id) is exempt: it keeps its
 * real messages and resumes like
 * any keyed client. An unkeyed request keeps the packing above.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

import { CANONICAL_SONNET_MODEL } from "./models"

export type OpenAiRole = "system" | "user" | "assistant" | "tool"

export interface OpenAiTextPart {
  type: "text"
  text?: string
}

export interface OpenAiImageUrlPart {
  type: "image_url"
  image_url?: {
    url?: string
  }
}

export interface OpenAiContentPart {
  type: string
  text?: string
  image_url?: {
    url?: string
  }
  /** Chat Completions file input; only base64 PDF `file_data` is inlined. */
  file?: {
    file_data?: string
    filename?: string
    file_id?: string
  }
  /** Assistant `refusal` part text. */
  refusal?: string
}

export interface OpenAiMessage {
  role: OpenAiRole
  tool_call_id?: string
  content: string | OpenAiContentPart[]
  tool_calls?: OpenAiCompletionToolCall[]
}

export interface OpenAiChatToolFunction {
  type: "function"
  function: {
    name: string
    description?: string
    parameters: unknown // Any JSON schema
    strict?: boolean
  }
}

export interface OpenAiChatToolCustom {
  type: "custom"
}

export type OpenAiChatTool = OpenAiChatToolFunction | OpenAiChatToolCustom

export interface OpenAiResponseFormat {
  type: "text" | "json_object" | "json_schema"
  json_schema?: {
    name?: string
    schema?: unknown
    strict?: boolean
  }
}

export interface OpenAiChatRequest {
  model?: string
  messages?: OpenAiMessage[]
  stream?: boolean
  max_tokens?: number
  max_completion_tokens?: number
  temperature?: number
  top_p?: number
  tools?: OpenAiChatTool[]
  /** Tool selection constraint (`"auto"`, `"required"`, `"none"`, or `{ type: "function", function: { name } }`). */
  tool_choice?: unknown
  /** Standard OpenAI reasoning level (low/medium/high/…). */
  reasoning_effort?: string
  /** Anthropic-style nesting some clients use. */
  output_config?: { effort?: string; format?: unknown }
  /** Standard OpenAI structured output (json_schema / json_object / text). */
  response_format?: OpenAiResponseFormat
  stream_options?: { include_usage?: boolean }
}

export interface OpenAiTranslationOptions {
  /** Keep append-only turns intact so Meridian can verify and resume lineage. */
  preserveConversationHistory?: boolean
  /** Providers without native reasoning blocks must retain literal markup. */
  preserveThinkingText?: boolean
}

export interface AnthropicTextBlock {
  type: "text"
  text: string
}

export interface AnthropicImageBlock {
  type: "image"
  source: {
    type: "base64"
    media_type: string
    data: string
  }
}

export interface AnthropicDocumentBlock {
  type: "document"
  title?: string
  source: {
    type: "base64"
    media_type: "application/pdf"
    data: string
  }
}

export interface AnthropicMessage {
  role: "user" | "assistant"
  content: string | AnthropicContentBlock[]
}

export interface AnthropicTool {
  name: string
  description: string
  input_schema: unknown // Any JSON schema
  strict?: boolean
}

export interface AnthropicRequestBody {
  model: string
  messages: AnthropicMessage[]
  max_tokens: number
  stream: boolean
  system?: string
  temperature?: number
  top_p?: number
  tools?: AnthropicTool[]
  /** Tool selection constraint (carried from Chat Completions #1666 or Responses #475 `tool_choice`). */
  tool_choice?: { type: "auto" | "any" | "tool"; name?: string }
  /** Reasoning effort carried from the OpenAI request so the internal
   *  /v1/messages hop forwards it to the SDK (value gated by normalizeEffort). */
  reasoning_effort?: string
  output_config?: { effort?: string; format?: unknown }
}

export interface AnthropicUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

const ANTHROPIC_USAGE_FIELDS = [
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
] as const

/** Merge cumulative usage snapshots without erasing fields omitted by a delta. */
export function mergeAnthropicUsage(
  current: AnthropicUsage | undefined,
  update: AnthropicUsage,
): AnthropicUsage {
  const merged = { ...current }
  for (const field of ANTHROPIC_USAGE_FIELDS) {
    if (typeof update[field] === "number") merged[field] = update[field]
  }
  return merged
}

/** Anthropic reports fresh, cache-read, and cache-written input separately. */
export function totalAnthropicInputTokens(usage: AnthropicUsage | undefined): number {
  return (usage?.input_tokens ?? 0)
    + (usage?.cache_read_input_tokens ?? 0)
    + (usage?.cache_creation_input_tokens ?? 0)
}

export interface AnthropicContentBlockText {
  type: "text"
  text?: string
}

export interface AnthropicToolUseBlock {
  type: "tool_use"
  id: string
  name: string
  input: Record<string, unknown>
}

export interface AnthropicToolResultBlock {
  type: "tool_result"
  tool_use_id: string
  content: string | AnthropicContentBlock[]
}

export interface AnthropicThinkingBlock {
  type: "thinking"
  thinking: string
}

export type AnthropicContentBlock =
  AnthropicTextBlock |
  AnthropicImageBlock |
  AnthropicDocumentBlock |
  AnthropicThinkingBlock |
  AnthropicToolResultBlock |
  AnthropicToolUseBlock

export interface AnthropicResponse {
  content?: AnthropicContentBlock[]
  stop_reason?: string
  usage?: AnthropicUsage
}

/**
 * Streaming tool-call delta as emitted in chat.completion.chunk events.
 *
 * The OpenAI streaming protocol splits a single tool call across multiple
 * chunks: a "start" chunk announces the call (id + function name), and
 * subsequent "args" chunks append `function.arguments` fragments. `index`
 * correlates fragments back to their parent call. Fields are optional rather
 * than `DeepPartial<OpenAiCompletionToolCall>` so the type can't represent
 * nonsense like `{ function: { arguments: undefined } }`.
 */
export interface OpenAiStreamingToolCallDelta {
  index: number
  type?: "function"
  id?: string
  function?: {
    name?: string
    arguments?: string
  }
}

export interface OpenAiStreamChunk {
  id: string
  object: "chat.completion.chunk"
  created: number
  model: string
  choices: Array<{
    index: 0
    delta: {
      role?: "assistant"
      content?: string
      tool_calls?: OpenAiStreamingToolCallDelta[]
      reasoning_content?: string
    }
    finish_reason: "stop" | "length" | "tool_calls" | "content_filter" | null
  }>
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    // `cached_tokens` is OpenAI's field. `cache_write_tokens` is NOT — it is a
    // Meridian extension carrying Anthropic's cache_creation_input_tokens, which
    // OpenAI has no equivalent for and which bills at a premium. Kept because a
    // cost-tracking client cannot reconstruct it, deliberately named so it is
    // obviously not spec. Clients that ignore unknown keys are unaffected.
    prompt_tokens_details: {
      cached_tokens: number
      cache_write_tokens: number
    }
  }
}

export interface OpenAiCompletionFunctionToolCall {
  type: "function"
  index?: number
  id: string
  function: {
    name: string
    arguments: string
  }
}

export interface OpenAiCompletionCustomToolCall {
  type: "custom"
}

export type OpenAiCompletionToolCall = 
  OpenAiCompletionFunctionToolCall |
  OpenAiCompletionCustomToolCall

export interface OpenAiCompletion {
  id: string
  object: "chat.completion"
  created: number
  model: string
  choices: Array<{
    index: 0
    message: {
      role: "assistant"
      content: string | null
      reasoning_content?: string
      tool_calls?: OpenAiCompletionToolCall[]
    }
    finish_reason: "stop" | "length" | "tool_calls" | "content_filter"
  }>
  usage: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    // `cached_tokens` is OpenAI's field. `cache_write_tokens` is NOT — it is a
    // Meridian extension carrying Anthropic's cache_creation_input_tokens, which
    // OpenAI has no equivalent for and which bills at a premium. Kept because a
    // cost-tracking client cannot reconstruct it, deliberately named so it is
    // obviously not spec. Clients that ignore unknown keys are unaffected.
    prompt_tokens_details: {
      cached_tokens: number
      cache_write_tokens: number
    }
  }
}

/** A single capability flag, matching the Anthropic Models API. */
interface CapabilitySupport {
  supported: boolean
}

/**
 * Model capability information, mirroring the Anthropic `GET /v1/models`
 * `capabilities` object. Clients (e.g. Home Assistant's Anthropic integration)
 * read these fields — notably `image_input` — to decide which content types a
 * model accepts (#498).
 */
export interface ModelCapabilities {
  batch: CapabilitySupport
  citations: CapabilitySupport
  code_execution: CapabilitySupport
  context_management: {
    clear_thinking_20251015: CapabilitySupport
    clear_tool_uses_20250919: CapabilitySupport
    compact_20260112: CapabilitySupport
    supported: boolean
  }
  effort: {
    high: CapabilitySupport
    low: CapabilitySupport
    max: CapabilitySupport
    medium: CapabilitySupport
    xhigh: CapabilitySupport
    supported: boolean
  }
  image_input: CapabilitySupport
  pdf_input: CapabilitySupport
  structured_outputs: CapabilitySupport
  thinking: {
    supported: boolean
    types: {
      adaptive: CapabilitySupport
      enabled: CapabilitySupport
    }
  }
}

export interface OpenAiModel {
  id: string
  object: "model"
  created: number
  owned_by: string
  display_name: string
  context_window: number
  capabilities?: ModelCapabilities
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalise an OpenAI message content field to a plain string.
 * Handles both string content and structured content arrays.
 * Non-text blocks are summarized so history packing does not silently erase
 * multimodal context.
 */
export function extractOpenAiContent(content: string | OpenAiContentPart[]): string {
  if (typeof content === "string") return content
  return content
    .map((p) => {
      if (p.type === "text" && typeof p.text === "string") return p.text
      if (p.type === "image_url") return "[Image attached]"
      if (p.type === "file") return "[Document attached]"
      return ""
    })
    .filter(Boolean)
    .join("")
}

/**
 * Image media types the Anthropic API accepts. Anything else (svg+xml, bmp,
 * tiff, ...) is rejected upstream with an opaque API error, so we treat it as
 * unsupported here and let the caller substitute an omission note instead.
 */
const SUPPORTED_IMAGE_MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
])

/**
 * Parse a base64 data URL into an Anthropic image block (data URLs only).
 * Returns null for a malformed URL or an unsupported media type — callers
 * substitute an omission note so the surrounding text still gets through.
 *
 * Shared by the chat-completions and Responses adapters; keep it here rather
 * than duplicating per adapter so the allowlist has one home.
 */
export function parseDataUrlImage(url: string): AnthropicImageBlock | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(url)
  if (!match) return null
  const rawMediaType = match[1]
  const data = match[2]
  if (!rawMediaType || !data) return null
  // `image/jpg` is a common misspelling in real data URLs; the API only knows
  // `image/jpeg`, so normalize rather than drop an otherwise-valid image.
  const mediaType = rawMediaType.toLowerCase() === "image/jpg" ? "image/jpeg" : rawMediaType.toLowerCase()
  if (!SUPPORTED_IMAGE_MEDIA_TYPES.has(mediaType)) return null
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: mediaType,
      data,
    },
  }
}

/** A base64 PDF data URL as an Anthropic document block; null for anything else. */
export function parseDataUrlPdf(url: string, title?: string): AnthropicDocumentBlock | null {
  const match = /^data:application\/pdf;base64,(.+)$/is.exec(url)
  const data = match?.[1]
  if (!data) return null
  return {
    type: "document",
    ...(title ? { title } : {}),
    source: { type: "base64", media_type: "application/pdf", data },
  }
}

function translateOpenAiContentToAnthropic(content: string | OpenAiContentPart[]): AnthropicContentBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }]

  const parts: AnthropicContentBlock[] = []

  for (const part of content) {
    if (part.type === "text" && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text })
      continue
    }

    if (part.type === "refusal" && typeof part.refusal === "string") {
      parts.push({ type: "text", text: part.refusal })
      continue
    }

    if (part.type === "image_url") {
      const url = part.image_url?.url
      if (typeof url === "string") {
        const parsed = parseDataUrlImage(url)
        if (parsed) {
          parts.push(parsed)
          continue
        }
      }
      parts.push({ type: "text", text: "[Unsupported image_url omitted: only data URLs are currently supported]" })
      continue
    }

    if (part.type === "file") {
      const data = part.file?.file_data
      const document = typeof data === "string" ? parseDataUrlPdf(data, part.file?.filename) : null
      parts.push(document ?? { type: "text", text: "[Unsupported file omitted: only base64 PDF data URLs are currently supported]" })
      continue
    }

    // Dropping an unknown part silently hides input the client believes the
    // model received; leave a visible note instead.
    if (part.type !== "text") {
      parts.push({ type: "text", text: `[Unsupported ${part.type} content part omitted]` })
    }
  }

  return parts
}

function summarizeAnthropicContent(content: string | AnthropicContentBlock[]): string {
  if (typeof content === "string") return content
  return content
    .map((part) => {
      if (part.type === "text") return part.text
      if (part.type === "thinking") return "\n<think>\n" + part.thinking + "\n</think>\n"
      if (part.type === "tool_use")
        return "\n<tool_call name=\"" + part.name + "\">\n" + JSON.stringify(part.input) + "\n</tool_call>\n"
      if (part.type === "tool_result") {
        if (typeof part.content === "string")
          return "\n<tool_result>\n" + part.content + "\n</tool_result>\n"
        else
          return part.content
            .map(c => c.type === "text" ? `\n<tool_result>\n${c.text}\n</tool_result>\n` : "")
            .join("")
      }
      if (part.type === "image") return "[Image attached]"
      if (part.type === "document") return "[Document attached]"
      return ""
    })
    .filter(Boolean)
    .join("")
}

// ---------------------------------------------------------------------------
// Request translation: OpenAI → Anthropic
// ---------------------------------------------------------------------------

/**
 * Map OpenAI's `response_format` onto Anthropic's `output_config.format`.
 *
 * `json_object` is forwarded intact rather than widened into a permissive
 * `{"type":"object"}` schema: Anthropic has no schema-less JSON mode, and
 * accepting it silently would promise an enforcement the request never gets.
 * parseOutputFormat rejects it with an actionable message.
 */
function translateResponseFormat(format: unknown): unknown {
  // An explicit JSON `null` must behave exactly like omission. Plenty of
  // OpenAI-compatible clients serialize an unset optional as `null` rather than
  // dropping the key, and this runs before any validation: reading `.type` off
  // it threw a TypeError out of a handler with no try/catch, turning a request
  // that worked before structured output existed into a 500.
  if (format === undefined || format === null) return undefined
  // Anything that is not an object is forwarded untouched so parseOutputFormat
  // rejects it with a 400 naming the client's own field, rather than being
  // silently ignored here.
  if (typeof format !== "object") return format
  const shape = format as OpenAiResponseFormat
  if (shape.type === "text") return undefined
  // `name` is a client-side label; `strict` has no equivalent - the SDK always
  // validates, which is never weaker than strict asked for.
  if (shape.type === "json_schema") {
    return { type: "json_schema", schema: shape.json_schema?.schema }
  }
  return { type: shape.type }
}

/**
 * Map Chat Completions `tool_choice` onto Anthropic's shape.
 *
 * `"none"` and unknown/malformed values stay unset (issue #1661 covers
 * `"none"`). Unlike Responses, Chat Completions names a forced function at
 * `{ type: "function", function: { name } }`.
 */
function translateToolChoice(choice: unknown): AnthropicRequestBody["tool_choice"] {
  if (choice === "auto") return { type: "auto" }
  if (choice === "required") return { type: "any" }
  if (choice !== null && typeof choice === "object" && !Array.isArray(choice)) {
    const record = choice as { type?: unknown; function?: unknown }
    if (
      record.type === "function" &&
      record.function !== null &&
      typeof record.function === "object" &&
      !Array.isArray(record.function)
    ) {
      const name = (record.function as { name?: unknown }).name
      if (typeof name === "string" && name.trim().length > 0) {
        return { type: "tool", name }
      }
    }
  }
  return undefined
}

/**
 * Translate an OpenAI /v1/chat/completions request body into an Anthropic
 * /v1/messages request body.
 *
 * Returns null if the request has no messages (caller should return 400).
 */
export function translateOpenAiToAnthropic(
  body: OpenAiChatRequest,
  options: OpenAiTranslationOptions = {},
): AnthropicRequestBody | null {
  const messages = body.messages ?? []
  if (messages.length === 0) return null

  // Separate system messages from conversation turns
  const systemParts: string[] = []
  const turns: AnthropicMessage[] = []
  const tools: AnthropicTool[] = []

  for (const msg of messages) {
    const text = extractOpenAiContent(msg.content ?? "")
    if (msg.role === "system") {
      if (text) systemParts.push(text)
    } else if (msg.role === "tool") {
      // OpenAI carries one `tool` message per tool_call_id; Anthropic wants
      // every tool_result of one assistant turn in the single user message
      // that follows it, and a passthrough checkpoint resume refuses a batch
      // split across user turns. Consecutive results coalesce into one turn.
      const block: AnthropicContentBlock = {
        type: "tool_result",
        tool_use_id: msg.tool_call_id ?? "",
        content: translateOpenAiContentToAnthropic(msg.content ?? "")
      }
      const previous = turns[turns.length - 1]
      if (
        previous?.role === "user" &&
        Array.isArray(previous.content) &&
        previous.content.length > 0 &&
        previous.content.every(b => b.type === "tool_result")
      ) {
        previous.content.push(block)
      } else {
        turns.push({ role: "user", content: [block] })
      }
    } else if (msg.role === "assistant") {
      const msgContent = translateOpenAiContentToAnthropic(msg.content ?? "")
      const content: AnthropicContentBlock[] = []
      const toolCalls = msg.tool_calls ?? null

      const firstBlock = msgContent[0]
      const endOfThink = firstBlock?.type === "text" && firstBlock.text.startsWith("<think>")
        ? firstBlock.text.indexOf("</think>")
        : -1
      if (!options.preserveThinkingText && firstBlock?.type === "text" && firstBlock.text.startsWith("<think>") && endOfThink !== -1) {
        // Extract <think>...</think> to thinking block. Skip a single optional
        // trailing newline after </think> for readability, but tolerate its
        // absence rather than dropping the first character of the answer.
        const thinking = firstBlock.text.substring("<think>".length, endOfThink)
        let textStart = endOfThink + "</think>".length
        if (firstBlock.text[textStart] === "\n") textStart += 1
        const text = firstBlock.text.substring(textStart)
        content.push({ type: "thinking", thinking })
        if (text.length) content.push({ type: "text", text })
        // Append remaining blocks (e.g. images) untouched
        if (msgContent.length > 1) content.push(...msgContent.slice(1))
      } else {
        // No <think> block, or malformed (no closing tag) — keep as plain text
        content.push(...msgContent)
      }
      if (toolCalls) {
        const calls: AnthropicContentBlock[] = toolCalls
          .filter(call => call.type === "function")
          .map(call => {
            // OpenAI clients sometimes resend partial/streamed tool-call
            // arguments. Don't crash the request on malformed JSON — surface
            // the original string under __raw so the model can still see it.
            let input: Record<string, unknown>
            try {
              const parsed = JSON.parse(call.function.arguments) as unknown
              input = (parsed && typeof parsed === "object" && !Array.isArray(parsed))
                ? parsed as Record<string, unknown>
                : { __raw: call.function.arguments }
            } catch {
              input = { __raw: call.function.arguments }
            }
            return {
              type: "tool_use",
              id: call.id,
              name: call.function.name,
              input,
            }
          })
        content.push(...calls)
      }

      // Flatten content to single string if only one text block
      let finalContent: string | AnthropicContentBlock[] = content
      if (content.length === 1 && content[0]?.type === "text") {
        finalContent = content[0].text
      }

      turns.push({
        role: "assistant",
        content: finalContent
      })
    } else {
      turns.push({
        role: "user",
        content: translateOpenAiContentToAnthropic(msg.content ?? ""),
      })
    }
  }

  const reqTools = body.tools ?? []

  // Convert OpenAI tool definitions to Anthropic format
  for (const reqTool of reqTools) {
    if (reqTool.type === "function") {
      const tool = reqTool.function
      tools.push({
        name: tool.name,
        // OpenAI's function.description is optional; default to empty string
        // so AnthropicTool.description stays a non-undefined value.
        description: tool.description ?? "",
        input_schema: tool.parameters,
        strict: tool.strict
      })
    } else {
      // Other tool types than "function" not supported for now
      return null
    }
  }

  // An unkeyed request packs prior turns into system context so each request
  // is a fresh session: without a key a resent full history could only be
  // misclassified as undo/diverged. A keyed request keeps its turns and is
  // verified by lineage instead (see the design note at the top of the file).
  let systemPrompt = systemParts.join("\n")
  let messagesToSend: AnthropicMessage[] = turns

  if (turns.length > 1 && !options.preserveConversationHistory) {
    const history = turns.slice(0, -1)
      .map(m => `${m.role}: ${summarizeAnthropicContent(m.content)}`)
      .join("\n")
    const historyBlock =
      `<conversation_history>\n${history}\n</conversation_history>\n\n` +
      `Continue this conversation naturally. Respond to the user's latest message.`
    systemPrompt = systemPrompt
      ? `${systemPrompt}\n\n${historyBlock}`
      : historyBlock
    messagesToSend = turns.slice(-1)
  }

  const result: AnthropicRequestBody = {
    model: body.model ?? CANONICAL_SONNET_MODEL,
    messages: messagesToSend,
    max_tokens: body.max_tokens ?? body.max_completion_tokens ?? 8192,
    tools: tools,
    stream: body.stream ?? false,
  }

  if (systemPrompt) result.system = systemPrompt
  if (tools.length > 0) {
    const toolChoice = translateToolChoice(body.tool_choice)
    if (toolChoice) result.tool_choice = toolChoice
  }
  if (body.temperature !== undefined) result.temperature = body.temperature
  if (body.top_p !== undefined) result.top_p = body.top_p
  // Carry the reasoning level through so the internal /v1/messages hop can
  // forward it to the SDK. Without this it's dropped at the endpoint boundary
  // and OpenAI clients always run at the model default. Validation happens
  // downstream via normalizeEffort.
  if (body.reasoning_effort !== undefined) result.reasoning_effort = body.reasoning_effort

  // Structured output. `response_format` is the standard OpenAI spelling;
  // `output_config.format` is accepted too because some clients send the
  // Anthropic shape at this endpoint. Both are forwarded unvalidated so the
  // single check in parseOutputFormat rejects them at the HTTP boundary.
  const outputFormat = translateResponseFormat(body.response_format) ?? body.output_config?.format
  const effort = body.output_config?.effort
  if (effort !== undefined || outputFormat !== undefined) {
    const outputConfig: NonNullable<AnthropicRequestBody["output_config"]> = {}
    if (effort !== undefined) outputConfig.effort = effort
    if (outputFormat !== undefined) outputConfig.format = outputFormat
    result.output_config = outputConfig
  }

  return result
}

// ---------------------------------------------------------------------------
// Response translation: Anthropic → OpenAI (non-streaming)
// ---------------------------------------------------------------------------

/**
 * Map an Anthropic stop_reason to an OpenAI finish_reason.
 */
function toFinishReason(stopReason: string | undefined): "stop" | "length" | "tool_calls" | "content_filter" {
  if (stopReason === "max_tokens") return "length"
  else if (stopReason === "tool_use") return "tool_calls"
  else if (stopReason === "refusal") return "content_filter"
  return "stop"
}

/**
 * Translate a complete Anthropic /v1/messages response to OpenAI format.
 * Currently supports only text, thinking and function call blocks.
 *
 * When `thinkingPassthrough` is false, thinking blocks are not
 * mapped to `reasoning_content` (stripped from the response).
 */
export function translateAnthropicToOpenAi(
  response: AnthropicResponse,
  completionId: string,
  model: string,
  created: number,
  options?: { thinkingPassthrough?: boolean },
): OpenAiCompletion {
  const contentBlocks = response.content ?? []

  const content = contentBlocks
    .filter(b => b.type === "text" && typeof b.text === "string")
    .map(b  => (b as AnthropicContentBlockText).text!)
    .join("")

  const toolCalls: OpenAiCompletionToolCall[] = contentBlocks
    .filter(b => b.type === "tool_use")
    .map(b => ({
        type: "function",
        id: b.id,
        function: {
          name: b.name,
          arguments: JSON.stringify(b.input)
        }
      }))

  const thinkingPassthrough = options?.thinkingPassthrough
  const thinking = thinkingPassthrough !== false
    ? contentBlocks
        .filter(b => b.type === "thinking")
        .map(b => (b as AnthropicThinkingBlock).thinking!)
        .join("")
    : ""

  const promptTokens = totalAnthropicInputTokens(response.usage)
  const completionTokens = response.usage?.output_tokens ?? 0

  return {
    id: completionId,
    object: "chat.completion",
    created,
    model,
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: content || null,
        reasoning_content: thinking.length ? thinking : undefined,
        tool_calls: toolCalls.length ? toolCalls : undefined
      },
      finish_reason: toFinishReason(response.stop_reason),
    }],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      prompt_tokens_details: {
        cached_tokens: response.usage?.cache_read_input_tokens ?? 0,
        cache_write_tokens: response.usage?.cache_creation_input_tokens ?? 0,
      },
    },
  }
}

// ---------------------------------------------------------------------------
// Stream translation: Anthropic SSE event → OpenAI SSE chunk
// ---------------------------------------------------------------------------

/**
 * Wire-format SSE event from Anthropic's `/v1/messages` streaming API.
 *
 * `content_block` may describe a text block, a tool_use block, or a thinking
 * block depending on the stream position — only `type` is guaranteed.
 */
export interface AnthropicSseEvent {
  type: string
  index?: number
  delta?: {
    type?: string
    text?: string
    stop_reason?: string
    partial_json?: string
    thinking?: string
  }
  content_block?:
    | { type: "text"; text?: string }
    | { type: "thinking"; thinking?: string }
    | AnthropicToolUseBlock
  message?: { id?: string; usage?: AnthropicUsage }
  usage?: AnthropicUsage
}

export interface SseTranslator {
  (event: AnthropicSseEvent): OpenAiStreamChunk | null
  buildUsageChunk(): OpenAiStreamChunk | null
}

export interface SseTranslatorContext {
  completionId: string
  model: string
  created: number
  /** When false, thinking blocks are stripped from the response */
  thinkingPassthrough?: boolean
  includeUsage?: boolean
}

/**
 * A stateful translator for one OpenAI streaming response.
 *
 * Each completion stream gets its own translator instance to keep state out
 * of server.ts. Internally tracks the current tool-call index so that
 * `content_block_start` (tool_use) events are emitted as OpenAI tool_call
 * deltas with monotonically increasing `index` values, matching how
 * `function.arguments` fragments must correlate back to their parent call.
 *
 * Anthropic's wire format signals start/end of each content block; OpenAI's
 * does not, so we manufacture an index per stream.
 *
 * Argument deltas are routed by their Anthropic block `index`, not by "the
 * most recently started tool": a block's arguments can arrive after a later
 * tool block has started, and attributing them to the newer call corrupts
 * both calls' JSON. An indexed delta whose block never started as a tool is
 * dropped rather than attached to another call. Events without an `index`
 * keep the most-recent-tool routing.
 */
export function createSseTranslator(ctx: SseTranslatorContext): SseTranslator {
  let toolCallIndex = -1 // -1 means "no tools used yet", becomes 0 on first block
  const toolCallIndexByBlock = new Map<number, number>()
  let lastUsage: AnthropicUsage | undefined

  const translate = ((event: AnthropicSseEvent) => {
    const blockIndex = typeof event.index === "number" ? event.index : undefined
    let eventToolCallIndex = toolCallIndex
    // Increment must use the same condition the pure translator uses to
    // decide a tool-start chunk gets emitted, otherwise indexes drift if a
    // malformed event is skipped.
    if (event.type === "content_block_start") {
      if (
        event.content_block?.type === "tool_use" &&
        typeof event.content_block.name === "string"
      ) {
        toolCallIndex++
        eventToolCallIndex = toolCallIndex
        if (blockIndex !== undefined) toolCallIndexByBlock.set(blockIndex, toolCallIndex)
      } else if (blockIndex !== undefined) {
        // A reused block index no longer belongs to an earlier tool call.
        toolCallIndexByBlock.delete(blockIndex)
      }
    } else if (
      event.type === "content_block_delta" &&
      event.delta?.type === "input_json_delta" &&
      blockIndex !== undefined
    ) {
      const owner = toolCallIndexByBlock.get(blockIndex)
      if (owner === undefined) return null
      eventToolCallIndex = owner
    }

    if (event.type === "message_start" && event.message?.usage) {
      lastUsage = mergeAnthropicUsage(lastUsage, event.message.usage)
    }

    if (event.type === "message_delta" && event.usage) {
      lastUsage = mergeAnthropicUsage(lastUsage, event.usage)
    }

    return translateAnthropicSseEvent(
      event,
      ctx.completionId,
      ctx.model,
      ctx.created,
      eventToolCallIndex,
      ctx.thinkingPassthrough,
    )
  }) as SseTranslator

  translate.buildUsageChunk = () => {
    if (!ctx.includeUsage || !lastUsage) return null
    const promptTokens = totalAnthropicInputTokens(lastUsage)
    const completionTokens = lastUsage.output_tokens ?? 0
    return {
      id: ctx.completionId,
      object: "chat.completion.chunk",
      created: ctx.created,
      model: ctx.model,
      choices: [],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
        prompt_tokens_details: {
          cached_tokens: lastUsage.cache_read_input_tokens ?? 0,
          cache_write_tokens: lastUsage.cache_creation_input_tokens ?? 0,
        },
      },
    }
  }

  return translate
}

/**
 * Translate one parsed Anthropic SSE event into an OpenAI stream chunk.
 * Returns null for events that should be skipped (pings, message_stop,
 * content_block_stop, text-block content_block_start, etc).
 *
 * `toolCallNum` is the OpenAI `tool_calls[].index` value to emit on tool-call
 * chunks. Callers tracking multiple tools per stream must increment it on
 * each `content_block_start` with `type: "tool_use"` *before* calling this
 * function. Use `createSseTranslator` to handle this automatically.
 *
 * When `thinkingPassthrough` is false, thinking_delta events are skipped
 * so the client does not receive reasoning_content.
 */
export function translateAnthropicSseEvent(
  event: AnthropicSseEvent,
  completionId: string,
  model: string,
  created: number,
  toolCallNum: number,
  thinkingPassthrough?: boolean
): OpenAiStreamChunk | null {
  // Initial chunk: role announcement
  if (event.type === "message_start") {
    return {
      id: completionId,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }],
    }
  }

  // Text content delta
  if (
    event.type === "content_block_delta" &&
    event.delta?.type === "text_delta" &&
    typeof event.delta.text === "string"
  ) {
    return {
      id: completionId,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: { content: event.delta.text }, finish_reason: null }],
    }
  }

  // Tool call start
  if (
    event.type === "content_block_start" &&
    event.content_block?.type === "tool_use" &&
    typeof event.content_block?.name === "string"
  ) {
    return {
      id: completionId,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{
        index: 0,
        delta: {
          tool_calls: [{
            type: "function",
            index: toolCallNum,
            id: event.content_block?.id,
            function: {
              name: event.content_block.name,
              arguments: ""
            }
          }]
        },
        finish_reason: null
      }],
    }
  }

  // Tool call input
  if (
    event.type === "content_block_delta" &&
    event.delta?.type === "input_json_delta" &&
    typeof event.delta?.partial_json === "string"
  ) {
    return {
      id: completionId,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{
        index: 0,
        delta: {
          tool_calls: [{
            index: toolCallNum,
            function: {
              arguments: event.delta.partial_json
            }
          }]
        },
        finish_reason: null
      }],
    }
  }

  // Reasoning
  if (
    event.type === "content_block_delta" &&
    event.delta?.type === "thinking_delta"
  ) {
    // Skip thinking content only when passthrough is explicitly disabled.
    // Default (undefined or true) passes thinking through for backward compatibility.
    if (thinkingPassthrough === false) {
      return null
    }
    if (typeof event.delta?.thinking === "string") {
      return {
        id: completionId,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{
          index: 0,
          delta: {
            reasoning_content: event.delta?.thinking
          },
          finish_reason: null
        }],
      }
    }
  }

  // Finish chunk
  if (event.type === "message_delta" && event.delta?.stop_reason) {
    return {
      id: completionId,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: toFinishReason(event.delta.stop_reason) }],
    }
  }

  // All other events (ping, content_block_start, content_block_stop,
  // message_stop, thinking_delta, etc.) are skipped
  return null
}

/** OpenAI's in-band stream error frame: `data: {"error": {...}}`. */
export interface OpenAiStreamErrorChunk {
  error: {
    message: string
    type: string
    code: string
    [key: string]: unknown
  }
}

/**
 * Translate an Anthropic SSE `error` event into OpenAI's in-band stream error.
 *
 * A turn that fails after `message_start` is closed with
 * `stop_reason: "max_tokens"` followed by an `error` event, so Anthropic
 * clients can see both the partial content and the failure. The chat
 * completions translator has no error shape, so without this the error was
 * dropped and OpenAI clients saw only `finish_reason: "length"`: an upstream
 * refusal (for example a safeguard rejection) looked like truncation, and
 * clients that continue truncated turns re-sent the request that had just
 * been refused.
 *
 * `code` mirrors the Anthropic error type so clients can classify the failure
 * (rate limit, overload, auth) the same way they would an HTTP error body.
 * Extra fields such as retry-after hints are preserved.
 */
export function translateAnthropicSseError(
  event: { type?: unknown; error?: unknown },
): OpenAiStreamErrorChunk | null {
  if (event.type !== "error") return null
  const upstream = event.error && typeof event.error === "object"
    ? event.error as Record<string, unknown>
    : {}
  const type = typeof upstream.type === "string" && upstream.type ? upstream.type : "api_error"
  const message = typeof upstream.message === "string" && upstream.message
    ? upstream.message
    : "Upstream stream error"
  return { error: { ...upstream, message, type, code: type } }
}

// ---------------------------------------------------------------------------
// Model list
// ---------------------------------------------------------------------------

const yes: CapabilitySupport = { supported: true }

/**
 * Capability set shared by every model we expose. All are modern Claude
 * 4.6+/5 models with the full feature set (vision, PDF, tools, thinking,
 * effort, context management, structured outputs), so the Anthropic Models
 * API reports every field as supported for them (verified against the live
 * `GET /v1/models` response). Frozen so callers can't mutate the shared value.
 */
const FULL_CAPABILITIES: ModelCapabilities = Object.freeze({
  batch: yes,
  citations: yes,
  code_execution: yes,
  context_management: {
    clear_thinking_20251015: yes,
    clear_tool_uses_20250919: yes,
    compact_20260112: yes,
    supported: true,
  },
  effort: { high: yes, low: yes, max: yes, medium: yes, xhigh: yes, supported: true },
  image_input: yes,
  pdf_input: yes,
  structured_outputs: yes,
  thinking: { supported: true, types: { adaptive: yes, enabled: yes } },
})

/**
 * Return the static list of available Claude models in OpenAI format.
 *
 * @param extendedContextIncluded - whether legacy Opus 4.6's [1m] variant is
 *   included in the caller's subscription (Max, Team, Enterprise). Native 1M
 *   Sonnet 5+, Opus 4.7+, Fable, and Haiku 5.5 windows do not depend on that
 *   legacy entitlement; Sonnet 4.6 stays 200k because its 1M variant is billed
 *   as Extra Usage.
 * @param disable1mContext - the effective SDK opt-out caps every advertised
 *   window at 200k, including models whose ordinary window is natively 1M.
 */
export function buildModelList(extendedContextIncluded: boolean, now = Math.floor(Date.now() / 1000), disable1mContext = false): OpenAiModel[] {
  extendedContextIncluded = extendedContextIncluded && !disable1mContext
  return [
    ...["Sonnet", "Opus"].map((family): OpenAiModel => ({
      id: `claude-${family.toLowerCase()}-5-6`,
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: `Claude ${family} 5.6`,
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: {
        ...FULL_CAPABILITIES,
        thinking: { supported: true, types: { adaptive: { supported: true }, enabled: { supported: false } } },
      },
    })),
    {
      id: "claude-sonnet-5-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Sonnet 5.5",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-sonnet-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Sonnet 5",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-sonnet-4-6",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Sonnet 4.6",
      context_window: 200_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-opus-5-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Opus 5.5",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: {
        ...FULL_CAPABILITIES,
        thinking: { supported: true, types: { adaptive: { supported: true }, enabled: { supported: false } } },
      },
    },
    {
      id: "claude-opus-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Opus 5",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-opus-4-6",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Opus 4.6",
      context_window: extendedContextIncluded ? 1_000_000 : 200_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-opus-4-7",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Opus 4.7",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-opus-4-8",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Opus 4.8",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-fable-5-2",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Fable 5.2",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: {
        ...FULL_CAPABILITIES,
        thinking: { supported: true, types: { adaptive: { supported: true }, enabled: { supported: false } } },
      },
    },
    {
      id: "claude-fable-5-1",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Fable 5.1",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-fable-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Fable 5",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: FULL_CAPABILITIES,
    },
    {
      id: "claude-haiku-5-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Haiku 5.5",
      context_window: disable1mContext ? 200_000 : 1_000_000,
      capabilities: {
        ...FULL_CAPABILITIES,
        thinking: { supported: true, types: { adaptive: { supported: true }, enabled: { supported: false } } },
      },
    },
    {
      id: "claude-haiku-4-5",
      object: "model",
      created: now,
      owned_by: "anthropic",
      display_name: "Claude Haiku 4.5",
      context_window: 200_000,
      capabilities: FULL_CAPABILITIES,
    },
  ]
}

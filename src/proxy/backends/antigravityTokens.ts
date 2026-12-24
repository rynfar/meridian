import { blocks, renderAgPrompt, type AgBlock, type AgContinuation, type AgMessage, type AgRequest } from './antigravityProtocol'

/**
 * ASCII retains byte/4, 2-byte UTF-8 code points (U+0080-U+07FF: Latin Extended,
 * Greek, Cyrillic, Armenian, Hebrew, Arabic, etc.) use 0.75 tokens/char (3/8 per byte),
 * and 3+/4-byte UTF-8 code points (CJK, emoji, etc.) retain 1 token per UTF-8 byte.
 */
export function agTextTokenWeight(text: string): number {
  const bytes = Buffer.byteLength(text)
  let ascii = 0
  let twoByte = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code <= 0x7f) ascii++
    else if (code <= 0x7ff) twoByte++
  }
  const restBytes = bytes - ascii - twoByte * 2
  return Math.max(bytes / 4, ascii * 0.25 + twoByte * 0.75 + restBytes)
}
export function estimateAgTextTokens(text: string): number { return Math.ceil(agTextTokenWeight(text)) }

export const AG_IMAGE_TOKENS = 1568
/** Client image blocks, including those inside tool results: each adds AG_IMAGE_TOKENS to an estimate. */
export function countAgImages(messages: AgMessage[]): number {
  let images = 0
  for (const message of messages) for (const block of blocks(message)) {
    if (block.type === 'image') images++
    if (block.type === 'tool_result' && Array.isArray(block.content)) images += block.content.filter(part => part.type === 'image').length
  }
  return images
}

/** Planning estimate only: agy exposes neither its tokenizer nor hidden harness context. */
export function estimateAgTokens(request: AgRequest, continuation?: AgContinuation, nativeTools: string[] = [], suffix = "") {
  let unprocessedMedia = 0
  function attachment(block: Exclude<AgBlock, { type: 'tool_use' | 'tool_result' }>): { type: 'text'; text: string } {
    if (block.type === 'text') return block
    if (block.type === 'image') return { type: 'text', text: '[image attachment]' }
    if (block.type === 'document' && block.source.media_type === 'text/plain') return { type: 'text', text: block.source.type === 'text' ? block.source.data : Buffer.from(block.source.data, 'base64').toString('utf8') }
    // No fetching, rendering or transcription in the count endpoint. Their
    // content is explicitly excluded, instead of counting binary base64 as text.
    unprocessedMedia++
    return { type: 'text', text: `[${block.type} attachment: preprocessing unavailable to token estimate]` }
  }
  const messages: AgMessage[] = request.messages.map(message => ({ ...message, content: blocks(message).map(block => {
    if (block.type === 'tool_use') return block
    if (block.type === 'tool_result') return Array.isArray(block.content) ? { ...block, content: block.content.map(attachment) } : block
    return attachment(block)
  }) }))
  return {
    input_tokens: estimateAgTextTokens(renderAgPrompt({ ...request, messages }, nativeTools, { continuation }) + suffix) + countAgImages(request.messages) * AG_IMAGE_TOKENS,
    estimated: true,
    estimation: { method: 'ascii/4-plus-2byte*0.75-plus-3plus-utf8-bytes', image_tokens_per_attachment: AG_IMAGE_TOKENS, includes_cli_context: false, exact_tokenizer_available: false, excluded_unprocessed_media: unprocessedMedia },
  }
}

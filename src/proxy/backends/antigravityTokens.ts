import { blocks, renderAgPrompt, type AgBlock, type AgContinuation, type AgMessage, type AgRequest } from './antigravityProtocol'

/** Non-ASCII uses a UTF-8 byte-fallback upper bound; ASCII retains the existing byte/4 estimate. */
export function agTextTokenWeight(text: string): number {
  let ascii = 0
  for (let at = 0; at < text.length; at++) if (text.charCodeAt(at) <= 0x7f) ascii++
  return Math.max(Buffer.byteLength(text) / 4, Buffer.byteLength(text) - ascii * 0.75)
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
    estimation: { method: 'max-utf8-bytes/4-ascii/4-plus-non-ascii-utf8-bytes', image_tokens_per_attachment: AG_IMAGE_TOKENS, includes_cli_context: false, exact_tokenizer_available: false, excluded_unprocessed_media: unprocessedMedia },
  }
}

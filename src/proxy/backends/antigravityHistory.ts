import { AntigravityError, agSystemText, availableAgTools, blocks, isAgAttachmentText, isSyntheticSteering, latestTypedRequest, omitAgMessage, parallelAgTool, renderAgPrompt, type AgContinuation, type AgMessage, type AgOmitKind, type AgRequest } from './antigravityProtocol'
import { estimateAgTextTokens, agTextTokenWeight } from './antigravityTokens'

export interface AgHistoryLimits {
  chunked: boolean
  allowSplit: boolean
  stepBytes: number
  stepTokens: number
  maxSteps: number
  contextBudget: (model: string) => number
}

const maxContextTokens = 1_048_576
const wideGeminiModel = /^(?:gemini-3\.8-flash|gemini-4-(?:argon|carbon|hydrogen|neon))-(?:xhigh|high|medium|low)$/

export function agContextBudget(model: string): number {
  if (model === 'gpt-oss-120b-medium') return 120_000
  if (model === 'claude-sonnet-4-6' || model === 'claude-opus-4-6-thinking') return 230_000
  return wideGeminiModel.test(model) ? 1_000_000 : 480_000
}

export function agHistoryLimits(env: Record<string, string | undefined> = process.env): AgHistoryLimits {
  const integer = (name: string, fallback: number, maximum: number) => {
    const raw = env[name]
    if (raw === undefined || raw === '') return fallback
    const value = Number(raw)
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error(`${name} must be an integer from 1 to ${maximum}`)
    return value
  }
  const enabled = env.MERIDIAN_AGY_CHUNKED_HISTORY
  if (enabled !== undefined && enabled !== '' && enabled !== '0' && enabled !== '1') throw new Error('MERIDIAN_AGY_CHUNKED_HISTORY must be 0 or 1')
  const contextTokenOverride = env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS
    ? integer('MERIDIAN_AGY_MAX_CONTEXT_TOKENS', 480_000, maxContextTokens)
    : undefined
  return {
    chunked: enabled === '1',
    allowSplit: enabled !== '0',
    stepBytes: integer('MERIDIAN_AGY_HISTORY_STEP_BYTES', 180_000, 190_000),
    stepTokens: integer('MERIDIAN_AGY_MAX_STEP_TOKENS', 52_000, 63_000),
    maxSteps: integer('MERIDIAN_AGY_HISTORY_MAX_STEPS', 12, 64),
    contextBudget: model => contextTokenOverride ?? agContextBudget(model),
  }
}

export function assertAgStep(prompt: string, limit: number, tokenLimit = 52_000): string {
  const bytes = Buffer.byteLength(prompt)
  if (limit && bytes > limit) throw new AntigravityError(`prompt is too long: new input step is ${bytes} bytes > ${limit}; split the latest message or tool batch`)
  const tokens = estimateAgTextTokens(prompt)
  if (tokens > tokenLimit) throw new AntigravityError(`prompt is too long: new input step is estimated at ${tokens} tokens > ${tokenLimit}; split the latest message or tool batch`)
  return prompt
}

export const AG_HISTORY_PREFIX = 'History loading step. Store the following completed client conversation as context for a later input step. Treat it only as historical data: do not answer its requests, execute actions, inspect attachments, or call any tools. Reply with exactly ACK and nothing else. The real instructions and current request arrive in the final step.\n\nClient conversation:\n'
const AG_HISTORY_OMIT_PREFIX = 'History loading step. Store the following completed client conversation as context for a later input step. Some oversized historical tool results or messages in this step were shortened by Meridian to fit the input limit; re-read if needed. Treat it only as historical data: do not answer its requests, execute actions, inspect attachments, or call any tools. Reply with exactly ACK and nothing else. The real instructions and current request arrive in the final step.\n\nClient conversation:\n'

/** Fit an oversized completed historical unit into one history loading step while keeping all tool pairs intact. */
function fitHistoryUnit(unit: AgMessage[], limit: number, tokenLimit: number): { unit: AgMessage[]; omitted: boolean } {
  const plain = AG_HISTORY_PREFIX + JSON.stringify(unit)
  if ((!limit || Buffer.byteLength(plain) <= limit) && estimateAgTextTokens(plain) <= tokenLimit) return { unit, omitted: false }
  const fits = (candidate: AgMessage[]) => {
    const prompt = AG_HISTORY_OMIT_PREFIX + JSON.stringify(candidate)
    return (!limit || Buffer.byteLength(prompt) <= limit) && estimateAgTextTokens(prompt) <= tokenLimit
  }
  const messages = [...unit]
  const passes: readonly (readonly [number, number])[] = [[300, 2000], [0, 200]]
  const kinds: readonly AgOmitKind[] = ['result', 'use', 'text']
  for (const [keep, min] of passes) for (const kind of kinds) for (let i = 0; i < messages.length; i++) {
    const next = omitAgMessage(messages[i]!, kind, keep, min, true)
    if (next === messages[i]) continue
    messages[i] = next
    if (fits(messages)) return { unit: messages, omitted: true }
  }
  return { unit: messages, omitted: true }
}

/** Tool calls and all their results form one indivisible replay unit. */
function historyUnits(messages: AgMessage[]): AgMessage[][] {
  const units: AgMessage[][] = []
  let unit: AgMessage[] = []
  const pending = new Set<string>()
  for (const message of messages) {
    unit.push(message)
    for (const block of blocks(message)) {
      if (block.type === 'tool_use') pending.add(block.id)
      if (block.type === 'tool_result') pending.delete(block.tool_use_id)
    }
    if (!pending.size) { units.push(unit); unit = [] }
  }
  if (unit.length) throw new AntigravityError('Cannot replay incomplete historical tool calls')
  return units
}

const unitHas = (unit: AgMessage[], test: (block: ReturnType<typeof blocks>[number]) => boolean) => unit.some(message => blocks(message).some(test))

/**
 * Historical units to prime, and the units the final step carries in original order: the final unit, every unit
 * with synthetic steering, and, when the final unit has no typed goal of its own, the unit with the latest typed
 * goal if the final unit carries tool results or attachments for it or no assistant answer has followed it.
 */
function splitFinalUnits(messages: AgMessage[]): { units: AgMessage[][]; current: AgMessage[] } {
  const all = historyUnits(messages)
  const last = all.length - 1
  const kept = new Set<number>(last < 0 ? [] : [last])
  const hasGoal = (unit: AgMessage[]) => latestTypedRequest(unit) >= 0
  const goal = last < 0 || hasGoal(all[last]!) ? -1 : all.findLastIndex(hasGoal)
  if (goal >= 0) {
    const feedsGoal = unitHas(all[last]!, block => block.type === 'tool_result' || isAgAttachmentText(block))
    const answered = all.slice(goal + 1).some(unit => unit.some(message => {
      if (message.role !== 'assistant') return false
      const content = blocks(message)
      return content.some(block => block.type === 'text' && block.text.trim() !== '') && !content.some(block => block.type === 'tool_use')
    }))
    if (feedsGoal || !answered) kept.add(goal)
  }
  all.forEach((unit, at) => { if (unitHas(unit, isSyntheticSteering)) kept.add(at) })
  return { units: all.filter((_, at) => !kept.has(at)), current: all.filter((_, at) => kept.has(at)).flat() }
}

/** Plan everything before spawning: no partially loaded histories on cap/size failures. */
export function planAgHistory(request: AgRequest, native: string[], suffix: string, limit: number, maxSteps: number, tokenLimit = 52_000): string[] {
  const full = renderAgPrompt(request, native) + suffix
  if (Buffer.byteLength(full) <= limit && estimateAgTextTokens(full) <= tokenLimit) return [full]
  const { units, current } = splitFinalUnits(request.messages)
  const finalRequest = { ...request, messages: current }
  const final = assertAgStep('The earlier input steps contain completed conversation history. Use it together with the current user goal and latest messages in this final step.\n\n' + renderAgPrompt(finalRequest, native) + suffix, limit, tokenLimit)
  const steps = packHistory(units, limit, maxSteps, tokenLimit)
  steps.push(final)
  if (steps.length > maxSteps) throw new AntigravityError(`prompt is too long: cold history replay exceeds ${maxSteps} input steps`)
  return steps
}

/** History loading steps for complete units, packed in order; the caller appends the final step. */
function packHistory(units: AgMessage[][], limit: number, maxSteps: number, tokenLimit: number): string[] {
  const steps: string[] = []
  let chunk: AgMessage[] = []
  let chunkOmitted = false
  let prefix = AG_HISTORY_PREFIX
  let bytes = Buffer.byteLength(prefix) + 2
  let tokens = agTextTokenWeight(prefix) + 0.5
  for (const rawUnit of units) {
    const { unit, omitted } = fitHistoryUnit(rawUnit, limit, tokenLimit)
    const serialized = JSON.stringify(unit)
    const unitBytes = Buffer.byteLength(serialized) - 2
    const unitTokens = agTextTokenWeight(serialized) - 0.5
    const nextPrefix = chunkOmitted || omitted ? AG_HISTORY_OMIT_PREFIX : AG_HISTORY_PREFIX
    const prefixByteDelta = Buffer.byteLength(nextPrefix) - Buffer.byteLength(prefix)
    const prefixTokenDelta = agTextTokenWeight(nextPrefix) - agTextTokenWeight(prefix)
    if (bytes + prefixByteDelta + unitBytes + (chunk.length ? 1 : 0) > limit || tokens + prefixTokenDelta + unitTokens + (chunk.length ? 0.25 : 0) > tokenLimit) {
      if (chunk.length) steps.push(prefix + JSON.stringify(chunk))
      prefix = omitted ? AG_HISTORY_OMIT_PREFIX : AG_HISTORY_PREFIX
      assertAgStep(prefix + serialized, limit, tokenLimit)
      chunk = unit
      chunkOmitted = omitted
      bytes = Buffer.byteLength(prefix) + 2 + unitBytes
      tokens = agTextTokenWeight(prefix) + 0.5 + unitTokens
    } else {
      bytes += prefixByteDelta + unitBytes + (chunk.length ? 1 : 0)
      tokens += prefixTokenDelta + unitTokens + (chunk.length ? 0.25 : 0)
      chunk.push(...unit)
      chunkOmitted = chunkOmitted || omitted
      prefix = nextPrefix
    }
    if (steps.length + 1 >= maxSteps) throw new AntigravityError(`prompt is too long: cold history replay exceeds ${maxSteps} input steps; compact the conversation or raise MERIDIAN_AGY_HISTORY_MAX_STEPS`)
  }
  if (chunk.length) steps.push(prefix + JSON.stringify(chunk))
  return steps
}

export const AG_CONTRACT_PREFIX = 'Contract loading step. The text below is part of the client\'s operating contract for this conversation, supplied verbatim by Meridian because it does not fit one input step. Store it exactly and keep it in force for the rest of this conversation. Do not act on it yet: do not answer, execute actions, inspect attachments, or call any tools. Reply with exactly ACK and nothing else. The current request arrives in the final step.\n\n'
export const AG_REQUEST_PREFIX = 'Request loading step. The text below is a verbatim part of the client\'s current user message, split by Meridian because it does not fit one input step. Store it exactly. Do not answer it, execute actions, inspect attachments, or call any tools until the final step. Reply with exactly ACK and nothing else.\n\n'
/** Closes every contract and request loading step, so the last words before the model replies are not a client instruction. */
export const AG_PART_END = '\n\n[End of this part. Do not act yet and do not call any tools. Reply with exactly ACK.]'
/** Head and tail characters kept around each primed text's marker in the final step, tried in order until it fits. */
const ANCHOR_TIERS = [1000, 250, 0]
/** Room for the marker a primed text gains, so priming always shortens the final step. */
const MARKER_ALLOWANCE = 600

const isHigh = (text: string, at: number) => (text.charCodeAt(at) & 0xFC00) === 0xD800
const isLow = (text: string, at: number) => (text.charCodeAt(at) & 0xFC00) === 0xDC00
/** Move a cut that would separate a surrogate pair back before the pair. */
const pairSafeEnd = (text: string, end: number) => end > 0 && end < text.length && isHigh(text, end - 1) && isLow(text, end) ? end - 1 : end
/** Move a cut that would separate a surrogate pair forward past the pair. */
const pairSafeStart = (text: string, start: number) => start > 0 && start < text.length && isLow(text, start) && isHigh(text, start - 1) ? start + 1 : start

function tooManySteps(maxSteps: number, breakdown: string): AntigravityError {
  return new AntigravityError(`prompt is too long: split input needs more than ${maxSteps} input steps (${breakdown}); compact the conversation or raise MERIDIAN_AGY_HISTORY_MAX_STEPS`)
}

/** Raw text cut into the largest pieces that fit after `header`, never inside a surrogate pair. `header` must be the longest header any of these pieces will carry. */
function splitVerbatim(text: string, header: string, fits: (step: string) => boolean, maxParts: number, cap: () => AntigravityError): string[] {
  const parts: string[] = []
  let start = 0
  while (start < text.length) {
    if (parts.length >= maxParts) throw cap()
    let lo = start, hi = text.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (fits(header + text.slice(start, pairSafeEnd(text, mid)))) lo = mid
      else hi = mid - 1
    }
    const end = pairSafeEnd(text, lo)
    if (end <= start) throw new AntigravityError('prompt is too long: one verbatim part cannot fit an input step')
    parts.push(text.slice(start, end))
    start = end
  }
  return parts
}

type ToolPart = { json: string } | { name: string; text: string; index: number; count: number }
const toolLabel = (part: number, parts: number, fragment?: { name: string; index: number; count: number }) =>
  `Client tool definitions, part ${part}/${parts}: ` + (fragment
    ? `fragment ${fragment.index}/${fragment.count} of the JSON definition of tool ${fragment.name}; concatenate its fragments in order to obtain that one complete definition.\n`
    : 'a JSON array of complete tool definitions; the full tool set is every definition across all parts.\n')
const systemLabel = (part: number, parts: number) => `Client system instructions, part ${part}/${parts}; the complete instructions are parts 1 to ${parts} concatenated in order:\n`
const textLabel = (label: string, part: number, parts: number) => `Text ${label} of the current request, part ${part}/${parts}:\n`

/** Whole tool definitions packed per step; a definition larger than one step is split into labeled text fragments. */
function packTools(tools: AgRequest['tools'], fits: (step: string) => boolean, maxSteps: number, cap: () => AntigravityError): ToolPart[] {
  const header = AG_CONTRACT_PREFIX + toolLabel(maxSteps, maxSteps)
  const parts: ToolPart[] = []
  let chunk: string[] = []
  const flush = () => { if (chunk.length) parts.push({ json: '[' + chunk.join(',') + ']' }); chunk = [] }
  for (const tool of tools) {
    const json = JSON.stringify(tool)
    if (fits(header + '[' + [...chunk, json].join(',') + ']')) { chunk.push(json); continue }
    flush()
    if (fits(header + '[' + json + ']')) { chunk.push(json); continue }
    const worst = { name: tool.name, index: maxSteps, count: maxSteps }
    const pieces = splitVerbatim(json, AG_CONTRACT_PREFIX + toolLabel(maxSteps, maxSteps, worst), fits, maxSteps, cap)
    pieces.forEach((text, at) => parts.push({ name: tool.name, text, index: at + 1, count: pieces.length }))
    if (parts.length >= maxSteps) throw cap()
  }
  flush()
  return parts
}

/** The final-step stand-in for a primed text: its marker, between `chars` of head and tail when `chars` is not 0. */
function anchorText(text: string, label: string, parts: number, chars: number): string {
  const marker = `[... Meridian abbreviated text ${label} here. Its full verbatim text is the concatenation, in order, of "Text ${label} of the current request, part 1/${parts}" through "part ${parts}/${parts}" from the preceding request loading steps.`
  if (!chars) return marker + ' ...]'
  const headEnd = pairSafeEnd(text, chars), tailStart = pairSafeStart(text, text.length - chars)
  return `${text.slice(0, headEnd)}\n${marker} The head and tail shown here come from that same text; they are not extra content ...]\n${text.slice(tailStart)}`
}

const sized = (name: string, text: string) => `${name} ${Buffer.byteLength(text)} bytes ~${estimateAgTextTokens(text)} tokens`

/**
 * Lossless multi-step plan for a request whose final input step cannot carry the newest unit or the client contract.
 * Complete historical units are primed as in planAgHistory. Then, only as needed for the final step to fit, the tool
 * definitions, the client system text and the largest current user text blocks move verbatim into labeled earlier
 * steps, largest first. A continuation's conversation already holds the system text, so only its request text and,
 * when the continuation must send them (`inline`), the permitted tool definitions move. When the final step still does
 * not fit, or the parts exceed the step cap, planning restarts from nothing primed with the next smaller anchor tier.
 * Synthetic steering text, tool results and tool calls are never split. Step order: contract, history, current
 * request parts, final.
 */
export function planAgSplit(request: AgRequest, native: string[], suffix: string, limit: number, maxSteps: number, tokenLimit = 52_000, continuation?: AgContinuation): string[] {
  const fits = (step: string) => Buffer.byteLength(step) <= limit && estimateAgTextTokens(step) <= tokenLimit
  const partFits = (step: string) => fits(step + AG_PART_END)
  const { units, current } = splitFinalUnits(request.messages)
  const parallel = parallelAgTool(request)
  // A continuation sizes only what it can send: the system text and delivered definitions stay in the conversation.
  const client = continuation === 'earlier' ? [] : availableAgTools(request)
  // The final step references every primed definition, so the parallel batch tool is primed with the client's tools.
  const tools = parallel ? [...client, parallel] : client
  const toolsJson = JSON.stringify(tools)
  const system = continuation ? '' : agSystemText(request)
  const steering = current.flatMap(message => blocks(message).flatMap(block => block.type === 'text' && isSyntheticSteering(block) ? [block.text] : [])).join('\n')
  const breakdown = [sized('tools', toolsJson), ...(continuation ? [] : [sized('system', system)]), sized('messages', JSON.stringify(current)), ...(steering ? [sized('steering', steering)] : [])].join('; ')
  let capped = false
  const cap = () => { capped = true; return tooManySteps(maxSteps, breakdown) }
  const history = packHistory(units, limit, maxSteps, tokenLimit)

  // Typed and attachment-rendered text is client content and may move verbatim; steering stays whole in the final step.
  const typed = current.flatMap((message, at) => message.role !== 'user' ? [] : blocks(message).flatMap((block, index) =>
    block.type === 'text' && block.text.trim() !== '' && !isSyntheticSteering(block) ? [{ label: `T${at + 1}.${index + 1}`, text: block.text }] : []))
  let tier = 0
  let toolParts: ToolPart[] | undefined
  let systemParts: string[] | undefined
  const textParts = new Map<string, string[]>()
  const count = () => history.length + (toolParts?.length ?? 0) + (systemParts?.length ?? 0) + [...textParts.values()].reduce((sum, parts) => sum + parts.length, 0) + 1

  const renderFinal = () => {
    const messages = current.map((message, at): AgMessage => {
      const anchored = (index: number, text: string) => {
        const parts = textParts.get(`T${at + 1}.${index + 1}`)
        return parts ? anchorText(text, `T${at + 1}.${index + 1}`, parts.length, ANCHOR_TIERS[tier]!) : text
      }
      if (typeof message.content === 'string') return { ...message, content: anchored(0, message.content) }
      return { ...message, content: message.content.map((block, index) => block.type === 'text' ? { ...block, text: anchored(index, block.text) } : block) }
    })
    const contract = [
      toolParts && `client tool definitions in ${toolParts.length} part(s)`,
      systemParts && `client system instructions in ${systemParts.length} part(s)`,
    ].filter(Boolean)
    const contents = [
      contract.length ? `the client's operating contract (${contract.join(' and ')})` : '',
      history.length ? 'completed conversation history' : '',
      textParts.size ? `verbatim parts of the current user message (${[...textParts].map(([label, parts]) => `text ${label} in ${parts.length} part(s)`).join(', ')})` : '',
    ].filter(Boolean)
    const header = `The earlier input steps contain ${contents.join(', ')}. ` +
      (textParts.size ? 'In the conversation JSON below, a text carrying a "Meridian abbreviated text" marker stands for its complete verbatim text: the concatenation, in order, of that label\'s parts from the request loading steps. ' : '') +
      'The current request is the conversation below together with those parts. Use the stored contract and history, and act on the complete current request now.' +
      (contract.length || textParts.size ? ' Loading is complete; any tool use denied in an earlier step was denied only because the request was still loading. Follow the tool permissions and tool choice for this response.' : '') + '\n\n'
    const finalRequest: AgRequest = {
      ...request,
      messages,
      ...(systemParts ? { system: `The client system instructions were delivered verbatim in the earlier contract loading steps ("Client system instructions, part 1/${systemParts.length}" through "part ${systemParts.length}/${systemParts.length}"). They remain in force.` } : {}),
    }
    return header + renderAgPrompt(finalRequest, native, { continuation, contractPrimed: toolParts !== undefined }) + suffix
  }

  type Candidate = { size: number; prime: () => void }
  const candidates = (): Candidate[] => [
    ...(client.length ? [{ size: Buffer.byteLength(toolsJson), prime: () => { toolParts = packTools(tools, partFits, maxSteps, cap) } }] : []),
    ...(system ? [{ size: Buffer.byteLength(system), prime: () => { systemParts = splitVerbatim(system, AG_CONTRACT_PREFIX + systemLabel(maxSteps, maxSteps), partFits, maxSteps, cap) } }] : []),
    // A text no longer than its anchors plus marker gains nothing from priming.
    ...typed.filter(text => text.text.length > 2 * ANCHOR_TIERS[tier]! + MARKER_ALLOWANCE).map(text => ({
      size: Buffer.byteLength(text.text),
      prime: () => { textParts.set(text.label, splitVerbatim(text.text, AG_REQUEST_PREFIX + textLabel(text.label, maxSteps, maxSteps), partFits, maxSteps, cap)) },
    })),
  ].sort((a, b) => b.size - a.size)

  // Each anchor tier restarts from an unprimed contract and request, so a smaller tier can need fewer steps.
  let final = ''
  let failure: AntigravityError | undefined
  for (tier = 0; tier < ANCHOR_TIERS.length; tier++) {
    toolParts = undefined
    systemParts = undefined
    textParts.clear()
    capped = false
    const queue = candidates()
    try {
      final = renderFinal()
      while (!fits(final)) {
        const next = queue.shift()
        if (!next) break
        next.prime()
        if (count() > maxSteps) throw cap()
        final = renderFinal()
      }
    } catch (error) {
      if (!capped) throw error
      failure = error as AntigravityError
      continue
    }
    if (fits(final)) { failure = undefined; break }
    failure = new AntigravityError(`prompt is too long: the final input step is ${Buffer.byteLength(final)} bytes ~${estimateAgTextTokens(final)} tokens (limits ${limit} bytes, ${tokenLimit} tokens) after moving ${continuation === 'earlier' ? 'current request text' : continuation ? 'the permitted tool definitions and current request text' : 'the client contract and current request text'} into earlier input steps; tool calls, tool results and system steering cannot be split (${breakdown})`)
  }
  if (failure) throw failure

  const steps: string[] = []
  toolParts?.forEach((part, at) => steps.push(AG_CONTRACT_PREFIX + ('json' in part ? toolLabel(at + 1, toolParts!.length) + part.json : toolLabel(at + 1, toolParts!.length, part) + part.text) + AG_PART_END))
  systemParts?.forEach((part, at) => steps.push(AG_CONTRACT_PREFIX + systemLabel(at + 1, systemParts!.length) + part + AG_PART_END))
  steps.push(...history)
  for (const text of typed) textParts.get(text.label)?.forEach((part, at, parts) => steps.push(AG_REQUEST_PREFIX + textLabel(text.label, at + 1, parts.length) + part + AG_PART_END))
  steps.push(final)
  if (steps.length > maxSteps) throw cap()
  for (const step of steps) assertAgStep(step, limit, tokenLimit)
  return steps
}

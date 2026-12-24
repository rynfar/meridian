// NOTE: Claude Code-specific. A subagent periodically asks for a short caption
// of its latest action by appending this instruction to the end of the last
// user message (#1288): as the final text block after tool results or other
// text, or as a user message of its own after an assistant reply. When the
// first caption fires while the subagent's initial tool call is still in
// flight, the client strips the unresolved assistant tool_use turn and hoists
// the subagent's system-role context attachments into a trailing `system`
// message after that user message (as it also does for a post-turn token
// reminder). The strings below are the client's prompt, byte for byte; only
// the quoted previous caption between them varies.
const PROGRESS_PREFIX = "Describe your most recent action in 3-5 words using present tense (-ing). Name the file or function, not the branch. Do not use tools.\n\n"
const PROGRESS_EXAMPLES = `Good: "Reading runAgent.ts"
Good: "Fixing null check in validate.ts"
Good: "Running auth module tests"
Good: "Adding retry logic to fetchUser"

Bad (past tense): "Analyzed the branch diff"
Bad (too vague): "Investigating the issue"
Bad (too long): "Reviewing full branch diff and AgentTool.tsx integration"
Bad (branch name): "Analyzed adam/background-summary branch diff"`

// With an advisor model configured, the client drops the advisor tool from the
// caption request: this text block follows the caption, and the trailing
// system turn carries `tool_removal` blocks beside its note (claude-cli
// 2.1.348-2.1.352, `advisorModel` set).
const ADVISOR_OPT_OUT = "Never consult the advisor tool."

// The interactive client (seen in claude-cli 2.1.346-2.1.357) first asks for
// the label from short notes instead: streamed, no tools, one user message, its
// own system prompt. It gives up after 20 seconds without a reply and sends the
// whole conversation for every later caption of that subagent, so this call
// must never wait for the subagent's running turn.
const NOTES_SYSTEM_PREFIX = "You write a 3-5 word progress label for a background agent, from short notes about what it is doing."
const NOTES_PROMPT_PREFIX = "Describe the agent's most recent action in 3-5 words using present tense (-ing). Name the file or function, not the branch.\n\n"
const NOTES_PREVIOUS = /^Previous: "[^\r\n]*" — keep it if the agent is still doing that; otherwise say what is new\.\n\n$/
const NOTES_LANGUAGE = /\n\nWrite the label in [^\r\n]+$/

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function isTrailingSystemTurn(value: unknown): boolean {
  const message = record(value)
  if (message?.role !== "system") return false
  if (typeof message.content === "string") return message.content.trim().length > 0
  if (!Array.isArray(message.content) || message.content.length === 0) return false
  return message.content.every(entry => {
    const block = record(entry)
    return block?.type === "tool_removal"
      || (block?.type === "text" && typeof block.text === "string" && block.text.trim().length > 0)
  })
}

/**
 * True only for the exact caption request: a streaming request with tools
 * whose last user message (ignoring at most one trailing `system` reminder
 * turn) ends in the caption instruction — the whole string content, or the
 * final text block, before the client's advisor opt-out if there is one.
 * Earlier blocks are the working turn's content and are not inspected, except
 * that tool results must carry distinct ids. The caption text quoted inside a
 * longer text, followed by more text, or returned inside a tool result does not
 * match.
 */
export function isClaudeCodeProgressSummary(body: unknown): boolean {
  const request = record(body)
  if (request?.stream !== true || !Array.isArray(request.tools) || request.tools.length === 0) return false
  if (!Array.isArray(request.messages) || request.messages.length === 0) return false
  const tail = request.messages.at(-1)
  const last = isTrailingSystemTurn(tail)
    ? record(request.messages.at(-2))
    : record(tail)
  if (last?.role !== "user") return false
  if (typeof last.content === "string") return isProgressPrompt(last.content)
  if (!Array.isArray(last.content)) return false

  const optsOut = isAdvisorOptOut(last.content.at(-1))
  const captionIndex = last.content.length - (optsOut ? 2 : 1)
  const caption = record(last.content[captionIndex])
  if (caption?.type !== "text" || typeof caption.text !== "string") return false
  // The client ends the caption with a newline when the opt-out follows it.
  if (!isProgressPrompt(optsOut ? caption.text.replace(/\n$/, "") : caption.text)) return false

  const ids = new Set<string>()
  return last.content.slice(0, captionIndex).every(value => {
    const block = record(value)
    if (typeof block?.type !== "string") return false
    if (block.type !== "tool_result") return true
    if (typeof block.tool_use_id !== "string" || !block.tool_use_id || ids.has(block.tool_use_id)) return false
    ids.add(block.tool_use_id)
    return true
  })
}

function isAdvisorOptOut(value: unknown): boolean {
  const block = record(value)
  return block?.type === "text" && block.text === ADVISOR_OPT_OUT
}

/**
 * True only for the label request built from notes: streamed, no tools, the
 * label-writer system prompt, and one user message that opens with the task
 * and ends in the label instruction.
 */
export function isClaudeCodeProgressNotes(body: unknown): boolean {
  const request = record(body)
  if (request?.stream !== true) return false
  if (Array.isArray(request.tools) && request.tools.length > 0) return false
  if (!Array.isArray(request.system) || !request.system.some(entry => {
    const block = record(entry)
    return block?.type === "text" && typeof block.text === "string" && block.text.startsWith(NOTES_SYSTEM_PREFIX)
  })) return false
  if (!Array.isArray(request.messages) || request.messages.length !== 1) return false
  const message = record(request.messages[0])
  if (message?.role !== "user") return false
  if (typeof message.content === "string") return isNotesPrompt(message.content)
  if (!Array.isArray(message.content) || message.content.length !== 1) return false
  const block = record(message.content[0])
  return block?.type === "text" && typeof block.text === "string" && isNotesPrompt(block.text)
}

function isNotesPrompt(text: string): boolean {
  if (!text.startsWith("<task>\n")) return false
  const prompt = text.replace(NOTES_LANGUAGE, "")
  if (!prompt.endsWith(PROGRESS_EXAMPLES)) return false
  const start = prompt.lastIndexOf(`\n\n${NOTES_PROMPT_PREFIX}`)
  if (start < 0) return false
  const previous = prompt.slice(start + 2 + NOTES_PROMPT_PREFIX.length, prompt.length - PROGRESS_EXAMPLES.length)
  return previous === "" || NOTES_PREVIOUS.test(previous)
}

function isProgressPrompt(text: string): boolean {
  if (!text.startsWith(PROGRESS_PREFIX) || !text.endsWith(PROGRESS_EXAMPLES)) return false
  const previous = text.slice(PROGRESS_PREFIX.length, text.length - PROGRESS_EXAMPLES.length)
  return previous === "" || /^Previous: "[^\r\n]*" — say something NEW\.\n\n$/.test(previous)
}

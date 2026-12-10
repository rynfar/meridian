/** The tool set a request really offers: `tools` plus the mid-conversation tool
 * changes (`tool_addition`/`tool_removal` in `system` messages, beta
 * `inline-tools-2026-09-15`), applied in message order. A client such as Pi
 * declares tools that arrive after the first turn (MCP servers that connect
 * late) only this way; without folding them in, the SDK never registers them
 * and the model sees nothing but the replay text naming them. */
type Tool = { name: string } & Record<string, unknown>
// eslint-disable-next-line @typescript-eslint/no-explicit-any

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function addedTool(block: Record<string, unknown>): Tool | undefined {
  const tool = record(block.tool) ? block.tool : undefined
  const definition = record(tool?.definition) ? tool.definition : tool
  return typeof definition?.name === "string" && record(definition.input_schema) ? definition as Tool : undefined
}

function removedName(block: Record<string, unknown>): string | undefined {
  if (typeof block.name === "string") return block.name
  const tool = record(block.tool) ? block.tool : undefined
  return typeof tool?.name === "string" ? tool.name : undefined
}

export function effectiveClientTools<T = any>(tools: T[] | undefined, messages: unknown): T[] {
  const base = Array.isArray(tools) ? tools : []
  if (!Array.isArray(messages)) return base
  const byName = new Map<string, T>()
  const unnamed: T[] = []
  for (const tool of base) {
    if (record(tool) && typeof tool.name === "string") byName.set(tool.name, tool as T)
    else unnamed.push(tool)
  }
  let changed = false
  for (const message of messages) {
    if (!record(message) || message.role !== "system" || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!record(block)) continue
      if (block.type === "tool_addition") {
        const tool = addedTool(block)
        if (tool) { byName.delete(tool.name); byName.set(tool.name, tool as T); changed = true }
      } else if (block.type === "tool_removal") {
        const name = removedName(block)
        if (name !== undefined && byName.delete(name)) changed = true
      }
    }
  }
  return changed ? [...unnamed, ...byName.values()] : base
}

/** The tool set a request really offers: `tools` plus valid mid-conversation
 * tool changes (`tool_addition`/`tool_removal` in `system` messages, beta
 * `inline-tools-2026-09-15`), applied in message order. A client such as Pi
 * declares tools that arrive after the first turn (MCP servers that connect
 * late) only this way; without folding them in, the SDK never registers them
 * and the model sees nothing but the replay text naming them. */
type Tool = { name: string } & Record<string, unknown>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isNonEmptyName = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.trim() === value

function isValidInputSchema(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || value.type !== "object") return false
  if (value.properties !== undefined && !isRecord(value.properties)) return false
  if (value.required !== undefined && !(Array.isArray(value.required) && value.required.every(item => typeof item === "string"))) return false
  return true
}

function addedTool(block: Record<string, unknown>): Tool | undefined {
  const wrapper = block.tool
  if (!isRecord(wrapper) || wrapper.type !== "tool_definition") return undefined
  const definition = wrapper.definition
  if (!isRecord(definition)) return undefined
  if (!isNonEmptyName(definition.name)) return undefined
  if (definition.description !== undefined && typeof definition.description !== "string") return undefined
  if (!isValidInputSchema(definition.input_schema)) return undefined
  return definition as Tool
}

function removedName(block: Record<string, unknown>): string | undefined {
  const wrapper = block.tool
  if (!isRecord(wrapper) || wrapper.type !== "tool_reference") return undefined
  return isNonEmptyName(wrapper.name) ? wrapper.name : undefined
}

export function effectiveClientTools<T = unknown>(tools: T[] | undefined, messages: unknown): T[] {
  const base = Array.isArray(tools) ? tools : []
  if (!Array.isArray(messages)) return base
  const byName = new Map<string, T>()
  const unnamed: T[] = []
  for (const tool of base) {
    if (isRecord(tool) && typeof tool.name === "string") byName.set(tool.name, tool)
    else unnamed.push(tool)
  }
  let changed = false
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "system" || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!isRecord(block)) continue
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

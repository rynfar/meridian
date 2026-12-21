import { describe, expect, it } from "bun:test"
import { effectiveClientTools } from "../proxy/toolChanges"

const tool = (name: string) => ({ name, description: name, input_schema: { type: "object", properties: {} } })

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

describe("effectiveClientTools", () => {
  it("returns tools unchanged without tool-change blocks", () => {
    const tools = [tool("read")]
    expect(effectiveClientTools<unknown>(tools, [{ role: "user", content: "hi" }])).toBe(tools)
    expect(effectiveClientTools(undefined, [])).toEqual([])
    expect(effectiveClientTools(tools, undefined)).toBe(tools)
  })

  it("applies additions and removals from system messages in order", () => {
    const messages = [
      { role: "user", content: "hi" },
      { role: "system", content: [
        { type: "text", text: "servers connected" },
        { type: "tool_addition", tool: { type: "tool_definition", definition: tool("mcp__lotsman__status") } },
        { type: "tool_removal", tool: { type: "tool_reference", name: "bash" } },
      ] },
      { role: "system", content: [{ type: "tool_removal", tool: { type: "tool_reference", name: "mcp__lotsman__status" } },
        { type: "tool_addition", tool: { type: "tool_definition", definition: tool("mcp__lotsman__run") } }] },
    ]
    const names = (effectiveClientTools([tool("read"), tool("bash")], messages) as { name: string }[]).map(t => t.name)
    expect(names).toEqual(["read", "mcp__lotsman__run"])
  })

  it("replaces a redefined tool and ignores malformed blocks", () => {
    const changed = { ...tool("read"), description: "new" }
    const messages = [{ role: "system", content: [
      { type: "tool_addition", tool: { type: "tool_definition", definition: changed } },
      // Missing input_schema
      { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "x" } } },
      // Wrong wrapper type / unwrapped definition
      { type: "tool_addition", tool: { type: "tool_reference", definition: tool("bad_type") } },
      { type: "tool_addition", tool: tool("unwrapped") },
      // Non-object input_schema or invalid schema fields
      { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "bad_schema_type", input_schema: { type: "array" } } } },
      { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "bad_props", input_schema: { type: "object", properties: [] } } } },
      { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "bad_req", input_schema: { type: "object", required: [1] } } } },
      { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "bad_desc", description: 42, input_schema: { type: "object" } } } },
      // Blank / padded names
      { type: "tool_addition", tool: { type: "tool_definition", definition: tool("") } },
      { type: "tool_addition", tool: { type: "tool_definition", definition: tool("   ") } },
      { type: "tool_addition", tool: { type: "tool_definition", definition: tool(" read ") } },
      // Malformed removals targeting an existing tool name must NOT remove it
      { type: "tool_removal", name: "read" },
      { type: "tool_removal", tool: { name: "read" } },
      { type: "tool_removal", tool: { type: "tool_definition", name: "read" } },
      { type: "tool_removal", tool: { type: "tool_reference", name: "" } },
      { type: "tool_removal", tool: { type: "tool_reference", name: "   " } },
      { type: "tool_removal", tool: { type: "tool_reference", name: " read " } },
    ] }]
    expect(effectiveClientTools([tool("read")], messages)).toEqual([changed])
  })

  it("ignores tool-change blocks in non-system messages and string system content", () => {
    const tools = [tool("read")]
    const messages = [
      { role: "user", content: [
        { type: "tool_addition", tool: { type: "tool_definition", definition: tool("evil") } },
        { type: "tool_removal", tool: { type: "tool_reference", name: "read" } },
      ] },
      { role: "assistant", content: [
        { type: "tool_addition", tool: { type: "tool_definition", definition: tool("evil2") } },
        { type: "tool_removal", tool: { type: "tool_reference", name: "read" } },
      ] },
      { role: "developer", content: [
        { type: "tool_removal", tool: { type: "tool_reference", name: "read" } },
      ] },
      { role: "system", content: "plain text system message" },
    ]
    expect(effectiveClientTools<unknown>(tools, messages)).toBe(tools)
  })

  it("can remove all tools cleanly without mutating caller inputs", () => {
    const tools = deepFreeze([tool("read"), tool("bash")])
    const messages = deepFreeze([
      { role: "system", content: [
        { type: "tool_removal", tool: { type: "tool_reference", name: "read" } },
        { type: "tool_removal", tool: { type: "tool_reference", name: "bash" } },
      ] },
    ])
    expect(effectiveClientTools(tools, messages)).toEqual([])
    expect(tools).toHaveLength(2)
  })

  it("preserves caller immutability when adding or replacing tools", () => {
    const tools = deepFreeze([tool("read")])
    const messages = deepFreeze([
      { role: "system", content: [
        { type: "tool_addition", tool: { type: "tool_definition", definition: tool("write") } },
      ] },
    ])
    const result = effectiveClientTools(tools, messages)
    expect(result).not.toBe(tools)
    expect(tools).toEqual([tool("read")])
    expect(result).toEqual([tool("read"), tool("write")])
  })
})

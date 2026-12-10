import { describe, expect, it } from "bun:test"
import { effectiveClientTools } from "../proxy/toolChanges"

const tool = (name: string) => ({ name, description: name, input_schema: { type: "object", properties: {} } })

describe("effectiveClientTools", () => {
  it("returns tools unchanged without tool-change blocks", () => {
    const tools = [tool("read")]
    expect(effectiveClientTools<unknown>(tools, [{ role: "user", content: "hi" }])).toBe(tools)
    expect(effectiveClientTools(undefined, [])).toEqual([])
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
      { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "x" } } },
      { type: "tool_removal", tool: { name: "nope" } },
    ] }]
    expect(effectiveClientTools([tool("read")], messages)).toEqual([changed])
  })
})

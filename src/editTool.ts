import * as fs from "node:fs/promises"
import * as path from "node:path"

const getCwd = () => process.env.MERIDIAN_WORKDIR ?? process.env.CLAUDE_PROXY_WORKDIR ?? process.cwd()

/**
 * The MCP edit tool handler (registered in mcpTools.ts; lives here so it can
 * be unit-tested directly).
 */
export async function runEditTool(args: { path: string; oldString: string; newString: string }) {
  try {
    const filePath = path.isAbsolute(args.path)
      ? args.path
      : path.resolve(getCwd(), args.path)
    const content = await fs.readFile(filePath, "utf-8")
    if (!content.includes(args.oldString)) {
      return {
        content: [{ type: "text" as const, text: `Error: oldString not found in file` }],
        isError: true
      }
    }
    // A function keeps "$$", "$&" and similar in newString literal. As a plain
    // string, String.replace would expand them.
    const newContent = content.replace(args.oldString, () => args.newString)
    await fs.writeFile(filePath, newContent, "utf-8")
    return {
      content: [{ type: "text" as const, text: `Successfully edited ${args.path}` }]
    }
  } catch (error) {
    return {
      content: [{ type: "text" as const, text: `Error editing file: ${error instanceof Error ? error.message : String(error)}` }],
      isError: true
    }
  }
}

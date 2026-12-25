/**
 * Tests for the opencode MCP edit tool handler (src/editTool.ts).
 *
 * newString must reach the file exactly as given. String.replace expands
 * "$$", "$&", "$`" and "$'" when the replacement is a plain string.
 */
import { afterEach, beforeEach, describe, it, expect } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runEditTool } from "../editTool"

describe("mcpTools edit tool", () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "edit-test-"))
    file = join(dir, "a.sh")
    writeFileSync(file, "before\nLOCK=old\nafter\n")
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  for (const newString of ["LOCK=new", "LOCK=/tmp/deploy.$$.lock", "LOCK=$&", "LOCK=$`", "LOCK=$'"]) {
    it(`writes ${newString} exactly as given`, async () => {
      const result = await runEditTool({ path: file, oldString: "LOCK=old", newString })
      expect(result.isError).toBeUndefined()
      expect(readFileSync(file, "utf-8")).toBe(`before\n${newString}\nafter\n`)
    })
  }

  it("reports a missing oldString and leaves the file alone", async () => {
    const result = await runEditTool({ path: file, oldString: "absent", newString: "x" })
    expect(result.isError).toBe(true)
    expect(readFileSync(file, "utf-8")).toBe("before\nLOCK=old\nafter\n")
  })
})

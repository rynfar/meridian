import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AgAttachments } from "../proxy/backends/antigravityAttachments"

test.each([false, true])("publishes simultaneous tool spills with identical content=%s", async (duplicate) => {
  const workspace = await mkdtemp(join(tmpdir(), "meridian-agy-spills-"))
  try {
    const attachments = new AgAttachments(workspace)
    const first = "synthetic alpha\n".repeat(800)
    const second = duplicate ? first : "synthetic bravo\n".repeat(900)
    const [firstFile, secondFile] = await Promise.all([
      attachments.addText("client-result", first),
      attachments.addText("client-result", second),
    ])
    const list = JSON.parse(await readFile(join(workspace, "attachment-paths.json"), "utf8"))
    expect(list).toEqual(duplicate ? [firstFile] : [firstFile, secondFile])
    expect(await readFile(firstFile, "utf8")).toBe(first)
    expect(await readFile(secondFile, "utf8")).toBe(second)
    if (process.platform !== "win32") expect((await stat(firstFile)).mode & 0o777).toBe(0o600)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

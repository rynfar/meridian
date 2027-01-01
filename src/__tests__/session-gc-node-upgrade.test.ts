/**
 * Deleting transcripts after a Node upgrade. Under Bun the deletion child runs
 * on a Node binary resolved once. A package manager can leave the old binary
 * in place and remove a library it needs: it then starts, prints a loader
 * error and aborts before any script runs. Every case has its own process,
 * because the resolved path is module state.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"

const LIFECYCLE = join(import.meta.dir, "..", "proxy", "sessionLifecycle.ts")
let root = ""

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "meridian-node-upgrade-")))
  writeFileSync(join(root, "sdk.mjs"), `import { appendFileSync } from "node:fs"
export async function deleteSession(id) { appendFileSync(${JSON.stringify(join(root, "deleted"))}, id + "\\n") }
`)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A Node that names itself when asked for its path and aborts on everything else. */
function brokenNode(name: string): string {
  const path = join(root, name, "node")
  mkdirSync(dirname(path))
  writeFileSync(path, `#!/bin/sh
if [ "$1" = "-p" ]; then echo "${path}"; exit 0; fi
echo "${name}" >> "${join(root, "launches")}"
echo "Library not loaded: libexample.1.dylib" >&2
kill -ABRT $$
`)
  chmodSync(path, 0o755)
  return dirname(path)
}

const realNode = () => dirname(Bun.which("node")!)
const lines = (name: string) => existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8").trim().split("\n") : []

/**
 * Resolves Node while the folder on PATH leads to `before`, then deletes once
 * it leads to `after`. PATH itself stays, as it does in a running process when
 * Node is upgraded; Bun 1.3 looks programs up in the PATH it started with.
 */
function deleteAfterUpgrade(before: string, after: string, kind: "single" | "batch") {
  const bin = join(root, "bin")
  symlinkSync(before, bin)
  const script = `
    import { symlinkSync, unlinkSync } from "node:fs"
    import { getSessionGcNodeExecutable, sessionDeletionRuntime } from ${JSON.stringify(LIFECYCLE)}
    getSessionGcNodeExecutable()
    unlinkSync(${JSON.stringify(bin)})
    symlinkSync(${JSON.stringify(after)}, ${JSON.stringify(bin)})
    const options = { storeDir: ${JSON.stringify(join(root, "store"))}, sdkModuleUrl: ${JSON.stringify(pathToFileURL(join(root, "sdk.mjs")).href)} }
    const configDir = ${JSON.stringify(root)}
    let bound = 0
    const attach = async () => { bound++ }
    const run = () => ${kind === "single"
      ? `sessionDeletionRuntime.deleteWithSdkChild({ configDir, sessionId: "a" }, "token", 5000, attach, options)`
      : `sessionDeletionRuntime.deleteBatchWithSdkChild(configDir, ["a", "b"].map(id => ({ key: id, locator: { configDir, sessionId: id }, deletionToken: id })), 5000, attach, options)
          .then(({ failure }) => { if (failure) throw failure })`}
    const outcome = await run().then(() => "deleted", error => error.message)
    console.log(JSON.stringify({ outcome, bound }))
  `
  const child = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: join(import.meta.dir, "..", ".."), env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` }, stdout: "pipe", stderr: "pipe", timeout: 25_000,
  })
  expect(child.exitCode, child.stderr.toString()).toBe(0)
  return JSON.parse(child.stdout.toString().trim().split("\n").at(-1)!) as { outcome: string; bound: number }
}

describe.skipIf(process.platform === "win32").each(["single", "batch"] as const)("a %s deletion after an upgrade broke the resolved Node", (kind) => {
  const ids = kind === "single" ? ["a"] : ["a", "b"]

  it("goes on with the Node now on PATH, in the same attempt", () => {
    expect(deleteAfterUpgrade(brokenNode("old"), realNode(), kind)).toMatchObject({ outcome: "deleted" })
    expect(lines("launches")).toEqual(["old"])
    expect(lines("deleted")).toEqual(ids)
  }, 30_000)

  it("starts no other Node when PATH still leads to the broken one, and keeps its error", () => {
    const old = brokenNode("old")
    expect(deleteAfterUpgrade(old, old, kind).outcome).toContain("Library not loaded")
    expect(lines("launches")).toEqual(["old"])
    expect(lines("deleted")).toEqual([])
  }, 30_000)

  it("tries one other Node and no more", () => {
    expect(deleteAfterUpgrade(brokenNode("old"), brokenNode("new"), kind).outcome).toContain("Library not loaded")
    expect(lines("launches")).toEqual(["old", "new"])
  }, 30_000)
})

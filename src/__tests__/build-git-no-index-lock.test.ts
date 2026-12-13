import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

test("source snapshots detect changes without rewriting a stale or held Git index", () => {
  const root = mkdtempSync(join(tmpdir(), "meridian-build-index-"))
  const env = {
    ...process.env, GIT_OPTIONAL_LOCKS: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  }
  try {
    const input = join(root, "input.ts")
    writeFileSync(input, "export const version = 1\n")
    writeFileSync(join(root, "package.json"), '{"version":"1.2.3"}')
    for (const args of [["init", "-b", "main"], ["add", "."], ["commit", "-m", "fixture"]]) {
      const result = spawnSync("git", ["-C", root, ...args], { env, encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" })
      if (result.error || result.status !== 0) throw new Error(`Fixture Git failed: ${result.stderr}`, { cause: result.error })
    }
    const stale = new Date("2000-01-01T00:00:00Z")
    utimesSync(input, stale, stale)
    const snapshot = pathToFileURL(resolve(process.env.E2E_BUILD_SOURCE_ROOT ?? ".", "src/proxy/buildSnapshot.ts")).href
    const result = spawnSync(process.execPath, ["-e", `
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { snapshotSource } from ${JSON.stringify(snapshot)};
const root = ${JSON.stringify(root)}, index = join(root, ".git/index"), lock = index + ".lock";
const before = readFileSync(index);
const clean = snapshotSource(root);
const cleanIndexUnchanged = readFileSync(index).equals(before);
writeFileSync(lock, "other Git owns this lock", { flag: "wx" });
writeFileSync(join(root, "input.ts"), ${JSON.stringify("export const version = 2\n")});
const edited = snapshotSource(root);
console.log(JSON.stringify({ clean: !clean.dirty, dirty: edited.dirty, changedHash: clean.sourceHash !== edited.sourceHash,
  cleanIndexUnchanged, heldIndexUnchanged: readFileSync(index).equals(before), lock: readFileSync(lock, "utf8") }));
`], { env, encoding: "utf8", timeout: 8000, killSignal: "SIGKILL" })
    if (result.error || result.status !== 0) throw new Error(`Source snapshot probe failed: ${result.stderr}`, { cause: result.error })
    expect(JSON.parse(result.stdout)).toEqual({ clean: true, dirty: true, changedHash: true,
      cleanIndexUnchanged: true, heldIndexUnchanged: true, lock: "other Git owns this lock" })
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 12000)

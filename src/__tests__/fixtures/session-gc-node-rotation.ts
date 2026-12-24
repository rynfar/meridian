import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { abandonFork, getTranscriptResourceKey, parseLegacySidecar, prepareFork, runGc } from "../../proxy/sessionLifecycle"

const [, , oldNode, newNode, scenario] = process.argv
assert(oldNode && newNode, "expected two private Node executable paths")
assert(scenario === "pruned" || scenario === "non-executable" || scenario === "search-denied", "expected a Node rotation scenario")
const root = process.cwd()
const storeDir = join(root, "sessions")
const configDir = join(root, "profile")
const projectDir = join(root, "project")
const transcriptsDir = join(configDir, "projects", projectDir.replace(/[^a-zA-Z0-9]/g, "-"))
const nodeLink = join(root, "bin", "node")
const sweepTime = 10_000
const retryBaseMs = 1_000
const options = { storeDir, now: () => sweepTime, retiredGraceMs: 0, retryBaseMs, deletionTimeoutMs: 5_000 }
mkdirSync(projectDir)
mkdirSync(transcriptsDir, { recursive: true })

function writeTranscript() {
  const sessionId = randomUUID()
  const file = join(transcriptsDir, `${sessionId}.jsonl`)
  const content = `${JSON.stringify({ type: "user", sessionId, message: { role: "user", content: "GC fixture" } })}\n`
  writeFileSync(file, content)
  return { file, content, locator: { sessionId, configDir, projectDir } }
}

function assertNodeOnPath(expectedPath: string) {
  const probe = spawnSync("node", ["-p", "process.execPath"], { encoding: "utf8", timeout: 5_000 })
  assert.ifError(probe.error)
  assert.equal(probe.status, 0, probe.stderr)
  assert.equal(probe.stdout.trim(), expectedPath, "PATH must select the expected Node executable")
}

async function sweepTranscript(transcript: ReturnType<typeof writeTranscript>) {
  const locator = await prepareFork(transcript.locator, options)
  await abandonFork(locator, options)
  const gc = await runGc([], options)
  const { resources } = parseLegacySidecar(readFileSync(join(storeDir, "session-gc.json"), "utf8"))
  const record = resources[getTranscriptResourceKey(locator)]
  assert(record, "the sweep must retain a ledger record for the exact fixture transcript")
  return { gc, record }
}

async function assertDeleted(transcript: ReturnType<typeof writeTranscript>, phase: string) {
  const { gc, record } = await sweepTranscript(transcript)
  assert.deepEqual(gc, { deleted: 1, notFound: 0, failed: 0, deferred: 0 }, `${phase}: ${JSON.stringify(record)}`)
  assert.equal(existsSync(transcript.file), false, `${phase}: the fixture transcript is still on disk`)
  assert.equal(record.state, "deleted")
}

const first = writeTranscript()
const second = writeTranscript()
assertNodeOnPath(oldNode)
await assertDeleted(first, "Before rotation")
assert.equal(readFileSync(second.file, "utf8"), second.content)

const pendingLink = `${nodeLink}.next`
symlinkSync(newNode, pendingLink)
renameSync(pendingLink, nodeLink)
assertNodeOnPath(newNode)

if (scenario === "pruned") {
  unlinkSync(oldNode)
  assert.throws(() => statSync(oldNode), { code: "ENOENT" })
  await assertDeleted(second, "After rotation and prune")
} else {
  if (scenario === "non-executable") {
    chmodSync(oldNode, 0o600)
  } else {
    const directory = dirname(oldNode)
    chmodSync(directory, statSync(directory).mode & 0o7666)
    assert.throws(() => statSync(oldNode), { code: "EACCES" })
  }

  const { gc, record } = await sweepTranscript(second)
  assert.deepEqual(gc, { deleted: 0, notFound: 0, failed: 1, deferred: 1 }, JSON.stringify(record))
  assert.equal(readFileSync(second.file, "utf8"), second.content)
  assert.equal(record.state, "retired")
  assert.equal(record.attempts, 1)
  assert.equal(record.nextAttemptAt, sweepTime + retryBaseMs)
  assert.match(record.lastError ?? "", /\bEACCES\b/, "the journal must retain the OS permission error")
}

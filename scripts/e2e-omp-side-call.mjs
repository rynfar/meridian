#!/usr/bin/env node
/**
 * Live E2E: an Oh My Pi side call leaves the conversation's mapping alone, so
 * the next real turn resumes (docs/agents.md, Oh My Pi).
 *
 * omp's idle recap and composer predictions go through `runEphemeralTurn`,
 * which keeps the conversation's `metadata.user_id` session id and sends its
 * own id, `<session>:side:<id>`, in `X-Claude-Code-Session-Id`. This harness
 * makes the real omp client run one through the same API from a scratch hook:
 *
 *   1. Start omp in headless RPC mode and prompt the first turn. Its
 *      `agent_end` hook requests a side call. Keep omp running until it receives
 *      the reply.
 *   2. Start a second omp with `-c`. It must resume the stored SDK session.
 *
 * Needs a running Meridian (a built tree on a spare port, with its own
 * MERIDIAN_CONFIG_DIR / MERIDIAN_SESSION_DIR) whose stdout+stderr go to
 * --log, and an omp agent dir whose models.yml points the anthropic provider
 * at it with `x-meridian-agent: pi`. Uses real credentials and the model you
 * name; asserts on Meridian's request and usage lines, never on model wording
 * alone.
 *
 * Run: node scripts/e2e-omp-side-call.mjs --omp=<omp> --agent-dir=<dir>
 *        --log=<meridian log> [--model=opus] [--expect=fork|auxiliary|turn]
 *        [--reminder]
 * `fork` (default): the side call forks the conversation's session without
 * publishing it and reads most of its input from the conversation's cache.
 * `auxiliary`: the side call is answered from a fresh replay. `turn`: the
 * side call is served as a turn of the conversation (no side-call support).
 * `--reminder` loads, on both turns, a second hook whose `context` handler
 * adds a reminder-only text block to the first user message of the
 * conversation's turns but not of the side call, the shape a production side
 * call had on 2026-11-26 (`user[text,text]` in the turns, `user[text]` in the
 * side call; its cause in omp is not known). Meridian sees a regrouped
 * history. `--reminder --expect=auxiliary` is the baseline for builds before
 * regrouped side calls forked (up to `d065fb02`): it asserts the side call
 * replayed as `auxiliary=replay:regrouped`, a reason later builds never log.
 */
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { setTimeout as delay } from "node:timers/promises"
import { randomBytes } from "node:crypto"

const arg = (name, fallback) => {
  const hit = process.argv.find(value => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const omp = arg("omp", "omp")
const agentDir = arg("agent-dir")
const logPath = arg("log")
const model = arg("model", "opus")
const expectation = arg("expect", "fork")
const reminder = process.argv.includes("--reminder")
assert.ok(["fork", "auxiliary", "turn"].includes(expectation), `unknown --expect=${expectation}`)
assert.ok(agentDir && logPath, "--agent-dir and --log are required")

const root = mkdtempSync(join(tmpdir(), "meridian-omp-side-call-"))
const sessionDir = join(root, "sessions")
const marker = `MARKER_${randomBytes(4).toString("hex").toUpperCase()}`

// One side call through omp's own runEphemeralTurn, the path its idle recap
// and composer predictions take, after the first turn's reply.
const hook = join(root, "side-call-hook.ts")
const outcomePath = join(root, "side-outcome.json")
writeFileSync(hook, `import { renameSync, writeFileSync } from "node:fs"
const outcome = ${JSON.stringify(outcomePath)}
const record = result => {
  writeFileSync(outcome + ".tmp", JSON.stringify(result))
  renameSync(outcome + ".tmp", outcome)
}
let ran = false
export default function (pi) {
  pi.on("agent_end", (_event, ctx) => {
    if (ran) return
    ran = true
    // Start after the handler exits so an ordinary recap is not tied to
    // the lifecycle or timeout of the agent_end hook.
    ctx.setTimeout(async () => {
      globalThis.__harnessSideCall = true
      try {
        const result = await ctx.runEphemeralTurn({
          promptText: "Summarise this session in three words.",
          signal: AbortSignal.timeout(70_000),
        })
        record({ text: result.replyText, stop: result.assistantMessage?.stopReason })
      } catch (error) {
        record({ error: String(error) })
      } finally {
        globalThis.__harnessSideCall = false
      }
    }, 0)
  })
}
`)

// The conversation's own requests carry a reminder-only block the side call's
// history lacks.
const reminderHook = join(root, "reminder-hook.ts")
writeFileSync(reminderHook, `export default function (pi) {
  pi.on("context", async (event) => {
    if (globalThis.__harnessSideCall) return
    const messages = event.messages.slice()
    const index = messages.findIndex(message => message.role === "user")
    if (index < 0) return
    const first = messages[index]
    const content = typeof first.content === "string" ? [{ type: "text", text: first.content }] : first.content
    messages[index] = { ...first, content: [...content, { type: "text", text: "<system-reminder>harness note</system-reminder>" }] }
    return { messages }
  })
}
`)

function resumeTurn(prompt) {
  const args = ["-p", "--no-extensions", ...(reminder ? [`--hook=${reminderHook}`] : []),
    "--session-dir", sessionDir, "--model", model, "-c", prompt]
  return execFileSync(omp, args, {
    cwd: root, encoding: "utf8", timeout: 300_000, stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  }).trim()
}

async function performFirstTurn(prompt) {
  const args = ["--mode=rpc", "--no-ui", "--no-extensions", `--hook=${hook}`,
    ...(reminder ? [`--hook=${reminderHook}`] : []), "--session-dir", sessionDir, "--model", model]
  const child = spawn(omp, args, {
    cwd: root, stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  })
  let stop
  let spawnError
  const closed = new Promise(resolve => child.once("close", (code, signal) => {
    stop = { code, signal }
    resolve()
  }))
  child.once("error", error => { spawnError = error })
  let promptResponse
  let mainFinished = false
  const lines = createInterface({ input: child.stdout })
  lines.on("line", line => {
    // RPC stdout carries one JSON object per line.
    try {
      const event = JSON.parse(line)
      if (event.type === "response" && event.id === "first") promptResponse = event
      if (event.type === "agent_end") mainFinished = true
    } catch (error) {
      spawnError = new Error("Could not read Oh My Pi's RPC output", { cause: error })
    }
  })
  try {
    child.stdin.write(JSON.stringify({ type: "prompt", id: "first", message: prompt }) + "\n")
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError
      assert(!stop, `Oh My Pi exited before the side reply (${JSON.stringify(stop)})`)
      if (promptResponse) assert.equal(promptResponse.success, true, "Oh My Pi rejected the prompt")
      if (mainFinished && existsSync(outcomePath)) break
      await delay(25)
    }
    assert(mainFinished, "Oh My Pi did not finish its main turn")
    assert(existsSync(outcomePath), "Oh My Pi did not finish its side call")
    const outcome = JSON.parse(readFileSync(outcomePath, "utf8"))
    assert(outcome.text?.trim() && outcome.stop === "stop", outcome.error ?? "Oh My Pi received no completed side reply")
    console.log(JSON.stringify({ sideReply: { stop: outcome.stop, characters: outcome.text.trim().length } }))
  } finally {
    lines.close()
    child.stdin.end()
    const escalation = setTimeout(() => child.kill("SIGKILL"), 1_500)
    try { await closed } finally { clearTimeout(escalation) }
  }
}

// This run's Meridian log lines, from `offset` on.
const logLines = offset => readFileSync(logPath, "utf8").slice(offset).split("\n")
// The conversation's requests, and its side calls, carry omp's tools; omp's
// tool-less one-message requests (titles, probes) are other conversations.
const isConversationRequest = line => line.includes("[PROXY]") && / adapter=pi .* tools=[1-9]\d* /.test(line) && line.includes("msgCount=")
const requestId = line => line.match(/\[PROXY\] (\S+) /)?.[1]

try {
  const start = readFileSync(logPath, "utf8").length
  await performFirstTurn(`The marker is ${marker}. Remember it and reply only ACK1.`)
  const firstTurn = logLines(start).filter(isConversationRequest)
  assert.equal(firstTurn.length, 2, "expected the first turn and one side call")
  const side = firstTurn[1]

  const before = readFileSync(logPath, "utf8").length
  const answer = resumeTurn("What is the marker? Reply with the marker only.")
  const main = logLines(before).filter(isConversationRequest).at(-1)
  assert.ok(main, "no main omp request reached Meridian on the second turn")

  const run = logLines(start)
  const sideLines = run.filter(line => line.includes(`[PROXY] ${requestId(side)} `))
  // `[PROXY] <request id> usage: ... cache_read=<n>[k] cache_write=<n>[k] ...`
  const usage = sideLines.find(line => line.includes(" usage:"))
  const tokens = name => {
    const hit = usage?.match(new RegExp(` ${name}=([\\d.]+)(k?)`))
    return hit ? Number(hit[1]) * (hit[2] ? 1000 : 1) : undefined
  }
  const sideCache = { read: tokens("cache_read"), write: tokens("cache_write") }
  const brief = line => line.replace(/ sdkActive=\S+ sdkQueued=\S+/, "").replace(/ msgs=.*/, "")
  console.log(JSON.stringify({ answer, firstTurn: brief(firstTurn[0]), side: brief(side), sideCache, main: brief(main) }, null, 2))

  assert.match(answer, new RegExp(marker))
  if (reminder) {
    // The turn carried one more block on its first message than the side call.
    const firstBlocks = line => line.match(/ msgs=user\[([^\]]*)\]/)?.[1].split(",").length
    assert.equal(firstBlocks(side), firstBlocks(firstTurn[0]) - 1, "the side call's first message did not lack the reminder")
  }
  const sessionOf = line => line.match(/ session=(\S+)/)?.[1]
  if (expectation === "fork") {
    assert.match(side, / lineage=continuation .*auxiliary=fork /)
    // The request line is logged before the SDK runs: a refused fork would
    // still replay fresh under it, so it must not have been refused.
    assert.ok(!sideLines.some(line => / resume refused | session unusable /.test(line)), "the side call's fork was refused and replayed fresh")
    assert.match(main, / lineage=continuation /)
    // The side call resumed the session the first turn published, and did not
    // publish its fork: the second turn resumes that same session.
    assert.equal(sessionOf(side), sessionOf(main))
    assert.ok(sideCache.read !== undefined && sideCache.write !== undefined, "no usage line for the side call")
    assert.ok(sideCache.read > sideCache.write, `side call wrote more cache than it read: ${JSON.stringify(sideCache)}`)
  } else if (expectation === "auxiliary") {
    assert.match(side, / diverged=independent-request:auxiliary-request /)
    if (reminder) assert.match(side, / auxiliary=replay:regrouped /)
    assert.match(main, / lineage=continuation /)
  } else {
    // Without side-call support it resumes the conversation's own SDK session.
    assert.match(side, / lineage=continuation /)
    assert.doesNotMatch(side, /auxiliary/)
  }
  console.log(`PASS (${expectation})`)
} finally {
  rmSync(root, { recursive: true, force: true })
}

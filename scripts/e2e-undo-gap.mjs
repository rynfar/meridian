#!/usr/bin/env bun
/**
 * #817 and #1508: shortened histories preserve edits and split new user turns.
 * Uses real SDK queries to establish a source with valid historical rollback
 * UUIDs, then installs its matching Meridian mapping (a persisted-session
 * fixture). This matters: recent proxy forks invalidate old UUIDs and would
 * mask the defective rollback path by falling back to fresh replay already.
 * All transcript inspection uses the supported getSessionMessages API.
 * Run: bun scripts/e2e-undo-gap.mjs [--stream] [--expect-split-replay]
 * Set E2E_OMP_BIN and E2E_OMP_PACKAGE to run the real Oh My Pi streaming arm.
 */
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { pathToFileURL } from "node:url"
import { query, getSessionMessages } from "@anthropic-ai/claude-agent-sdk"

const stream = process.argv.includes("--stream")
const expectSplitReplay = process.argv.includes("--expect-split-replay")
const model = process.env.E2E_MODEL ?? "claude-haiku-4-5-20251001"
const root = realpathSync(mkdtempSync(join(tmpdir(), "meridian-undo-gap-")))
// Isolate Meridian state without replacing the operator's SDK auth context.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("MERIDIAN_") || key.startsWith("CLAUDE_PROXY_")) delete process.env[key]
}
Object.assign(process.env, {
  MERIDIAN_CONFIG_DIR: join(root, "config"),
  MERIDIAN_SESSION_DIR: join(root, "sessions"),
  MERIDIAN_WORKDIR: root,
  MERIDIAN_TELEMETRY_PERSIST: "0",
  MERIDIAN_PASSTHROUGH: "1",
})
const { resolveClaudeExecutableAsync } = await import("../src/proxy/models.ts")
const { storeSession } = await import("../src/proxy/session/cache.ts")
const { readSessionStoreSnapshot } = await import("../src/proxy/sessionStore.ts")
const { telemetryStore } = await import("../src/telemetry/index.ts")
const { startProxyServer } = await import("../src/proxy/server.ts")
const executable = await resolveClaudeExecutableAsync()
const originalMarker = `ORIGINAL_${randomUUID()}`
const changedMarker = `REVISED_${randomUUID()}`
const secondaryMarker = `SECONDARY_${randomUUID()}`
const splitMarker = `SPLIT_${randomUUID()}`
const history = []
const uuids = []
let sourceId
for (let turn = 0; turn < 4; turn++) {
  const prompt = turn === 0
    ? `The marker is ${originalMarker}. Remember it and reply only ACK.`
    : turn === 1
      ? `The secondary marker is ${secondaryMarker}. Remember both markers and reply only ACK1.`
      : `Keep remembering both markers. Reply only ACK${turn}.`
  let assistant
  let result
  for await (const event of query({ prompt, options: {
    model, cwd: root, resume: sourceId, tools: [], settingSources: [],
    pathToClaudeCodeExecutable: executable, maxTurns: 1,
    permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true,
  } })) {
    if (event.type === "assistant") assistant = event
    if (event.type === "result") result = event
  }
  assert.equal(result?.subtype, "success", `SDK fixture turn ${turn} did not succeed`)
  assert(assistant?.uuid && assistant.session_id, "SDK fixture lacks a real rollback point")
  if (sourceId) assert.equal(assistant.session_id, sourceId, "fixture unexpectedly forked")
  sourceId = assistant.session_id
  history.push({ role: "user", content: prompt }, { role: "assistant", content: assistant.message.content })
  uuids.push(null, assistant.uuid)
}
const sourceMessages = await getSessionMessages(sourceId, { dir: root })
assert(sourceMessages.some(row => row.uuid === uuids[1]), "historical rollback UUID missing from real source")
const storedHistory = history.slice(0, -1) // last request's seven supplied messages
const instance = await startProxyServer({ port: 0, host: "127.0.0.1", silent: true })
const address = instance.server.address()
assert(address && typeof address === "object")
const problems = []

async function runHttpFixtures() {
  for (const mode of ["ordinary", "gap", "missing-adjacent", "split"]) {
    const gap = mode === "gap"
    const split = mode === "split"
    const missingAdjacent = mode === "missing-adjacent"
    const rollbackUuids = [...uuids]
    if (missingAdjacent) rollbackUuids[3] = null
    const key = `e2e-undo-${mode}-${randomUUID()}`
    assert(await storeSession(key, storedHistory, sourceId, root, rollbackUuids, undefined, null, null, {
      sessionId: sourceId,
      configDir: process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
      projectDir: root,
    }), "could not publish SDK fixture mapping")
    let messages = gap
      ? [...history.slice(0, 2),
        { role: "user", content: `Correction: the marker is now ${changedMarker}.` },
        { role: "assistant", content: "I acknowledge the corrected marker." },
        { role: "user", content: "What is the marker now? Reply only with the marker." }]
      : missingAdjacent
        ? [...history.slice(0, 4), { role: "user", content: "What is the secondary marker? Reply only with that marker." }]
        : [...history.slice(0, 2),
          { role: "user", content: "What is the marker? Reply only with the marker." }]
    if (split) {
      messages = [...history.slice(0, 2),
        { role: "user", content: `<system-reminder>The replacement fixture value is ${splitMarker}.</system-reminder>` },
        { role: "user", content: "What is the replacement fixture value? Reply only with the value." }]
    }
    const headers = split
      ? { "Content-Type": "application/json", "x-session-affinity": key, "x-meridian-agent": "pi" }
      : { "Content-Type": "application/json", "x-opencode-session": key, "x-meridian-agent": "opencode" }
    const response = await fetch(`http://127.0.0.1:${address.port}/v1/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, max_tokens: 256, stream, messages }),
      signal: AbortSignal.timeout(90_000),
    })
    const raw = await response.text()
    assert.equal(response.status, 200, raw)
    let answer
    if (stream) {
      const events = raw.split("\n").filter(line => line.startsWith("data:")).map(line => JSON.parse(line.slice(5)))
      assert(!events.some(event => event.type === "error"), raw)
      assert.equal(events.filter(event => event.type === "message_stop").length, 1)
      assert.equal(events.filter(event => event.type === "message_delta").length, 1)
      answer = events.filter(event => event.delta?.type === "text_delta").map(event => event.delta.text).join("")
    } else {
      answer = JSON.parse(raw).content.filter(block => block.type === "text").map(block => block.text).join("")
    }
    const metric = telemetryStore.getRecent({ limit: 1 })[0]
    const active = readSessionStoreSnapshot()[key]
    assert(active?.claudeSessionId, "response did not publish a durable mapping")
    assert.notEqual(active.claudeSessionId, sourceId, "source transcript was reused in place")
    const activeMessages = await getSessionMessages(active.claudeSessionId, { dir: root })
    assert(activeMessages.length > 0, "supported SDK history is empty")
    const expectedLineage = gap || (split && expectSplitReplay) ? "new" : "undo"
    const userInputs = activeMessages.filter(row => row.type === "user").map(row => JSON.stringify(row.message))
    if (mode === "ordinary" || (split && !expectSplitReplay)) {
      assert(userInputs.length >= 2, `${mode} fell back to a fresh replay; rollback control is invalid`)
    }
    const marker = split ? splitMarker : gap ? changedMarker : missingAdjacent ? secondaryMarker : originalMarker
    const inputHasMarker = userInputs.some(input => input.includes(marker))
    if (split) {
      assert(userInputs.some(input => input.includes("What is the replacement fixture value?")), "replacement question was dropped")
      assert(userInputs.every(input => !input.includes(secondaryMarker)), "rewound input leaked from the source")
    }
    console.log(JSON.stringify({ case: mode, stream,
      lineage: metric?.lineageType, inputHasMarker, answerHasMarker: answer.includes(marker), answer }))
    if (metric?.lineageType !== expectedLineage || !inputHasMarker || !answer.includes(marker)) {
      problems.push(`${mode}: expected ${expectedLineage} with supplied marker in both SDK input and answer`)
    }
  }
  assert.deepEqual(await getSessionMessages(sourceId, { dir: root }), sourceMessages, "rollback mutated the source")
  assert.deepEqual(problems, [], "undo history regression")
  console.log(`PASS: ordinary undo, edited intermediate history, missing adjacent checkpoint, and split replacement (stream=${stream})`)
}

async function runOmpFixture() {
  const packageDir = process.env.E2E_OMP_PACKAGE
  const omp = process.env.E2E_OMP_BIN
  assert(packageDir && omp, "Set E2E_OMP_PACKAGE and E2E_OMP_BIN")
  const { SessionManager } = await import(pathToFileURL(join(packageDir, "src/session/session-manager.ts")).href)
  const agentDir = join(root, "omp")
  mkdirSync(agentDir)
  const manager = SessionManager.create(root, join(root, "omp-sessions"))
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
  const ids = history.map(message => manager.appendMessage(message.role === "user"
    ? { ...message, timestamp: Date.now() }
    : { role: "assistant", content: message.content.filter(block => block.type === "text"), timestamp: Date.now(),
      api: "anthropic-messages", provider: "anthropic", model, usage, stopReason: "stop" }))
  manager.branch(ids[1])
  manager.appendMessage({ role: "user", attribution: "agent", timestamp: Date.now(),
    content: [{ type: "text", text: `<system-reminder>The replacement fixture value is ${splitMarker}.</system-reminder>` }] })
  const sessionFile = manager.getSessionFile()
  const key = manager.getSessionId()
  await manager.close()
  assert(sessionFile && key)
  const question = "What is the replacement fixture value? Reply only with the value."
  const diagnostics = []
  let relayFailure
  const relay = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 120,
    async fetch(request) {
      try {
        const pathname = new URL(request.url).pathname
        if (request.method === "GET" && pathname === "/v1/models") {
          return fetch(`http://127.0.0.1:${address.port}${pathname}`, { headers: request.headers })
        }
        assert.equal(request.method, "POST")
        assert.equal(pathname, "/v1/messages")
        assert.equal(request.headers.get("x-meridian-agent"), "pi")
        const raw = await request.text()
        const body = JSON.parse(raw)
        const identity = JSON.parse(body.metadata?.user_id ?? "null")
        assert.equal(identity?.session_id, key)
        assert.deepEqual(body.messages.map(message => message.role), ["user", "assistant", "user", "user"])
        const simplified = body.messages.map(message => Array.isArray(message.content)
          ? message.content.filter(block => block.type === "text").map(block => block.text).join(" ")
          : message.content)
        const priorPrompt = simplified[0].replace(/^<system-reminder>[\s\S]*?<\/system-reminder>\s*/, "")
        assert.equal(priorPrompt, history[0].content)
        assert.equal(simplified[1], history[1].content.filter(block => block.type === "text").map(block => block.text).join(" "))
        const splitAt = simplified.findIndex(text => text?.includes(splitMarker))
        const questionAt = simplified.findIndex(text => text?.includes(question))
        console.log(JSON.stringify({ wire: body.messages.map((message, index) => ({
          role: message.role, containsOriginal: simplified[index]?.includes(originalMarker),
          containsRevoked: simplified[index]?.includes(secondaryMarker),
          containsReminder: simplified[index]?.includes(splitMarker), containsQuestion: simplified[index]?.includes(question)
        })), splitAt, questionAt, thinking: body.thinking?.type, stream: body.stream }))
        assert(body.stream, "OMP did not stream")
        assert.equal(splitAt, 2, "expected reminder after the preserved exchange")
        assert.equal(questionAt, 3, "expected the question in a separate message")
        assert(!simplified.some(text => text?.includes(secondaryMarker)), "client sent revoked history")
        const storedWire = [...body.messages.slice(0, splitAt), ...storedHistory.slice(splitAt)]
        assert(await storeSession(key, storedWire, sourceId, root, uuids, undefined, null, null, {
          sessionId: sourceId,
          configDir: process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
          projectDir: root,
        }), "could not publish SDK fixture mapping")
        const response = await fetch(`http://127.0.0.1:${address.port}/v1/messages`, {
          method: "POST", headers: request.headers, body: raw, signal: AbortSignal.timeout(90_000),
        })
        diagnostics.push(response.status)
        return response
      } catch (error) {
        relayFailure = error
        return new Response("rewind fixture rejected the request", { status: 400 })
      }
    },
  })
  writeFileSync(join(agentDir, "models.yml"), `providers:\n  anthropic:\n    baseUrl: http://127.0.0.1:${relay.port}\n    apiKey: x\n    headers:\n      x-meridian-agent: pi\n`)
  const child = Bun.spawn([omp, "--print", "--no-extensions", "--no-tools", "--offline", "--thinking", "off",
    "--resume", sessionFile, "--model", `anthropic/${model}`, question], {
    cwd: root, stdout: "pipe", stderr: "pipe",
    env: { PATH: process.env.PATH, HOME: homedir(), PI_CODING_AGENT_DIR: agentDir, DISABLE_AUTOUPDATER: "1" },
  })
  const timeout = setTimeout(() => child.kill(), 100_000)
  try {
    const [exit, answer, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    if (relayFailure) throw relayFailure
    assert.equal(exit, 0, stderr)
    assert.deepEqual(diagnostics, [200])
    assert(answer.includes(splitMarker), `OMP did not show the replacement value: ${answer}`)
    const metric = telemetryStore.getRecent({ limit: 1 })[0]
    assert.equal(metric?.lineageType, expectSplitReplay ? "new" : "undo")
    const active = readSessionStoreSnapshot()[key]
    assert(active?.claudeSessionId)
    assert.notEqual(active.claudeSessionId, sourceId)
    const userInputs = (await getSessionMessages(active.claudeSessionId, { dir: root }))
      .filter(row => row.type === "user").map(row => JSON.stringify(row.message))
    assert(userInputs.some(input => input.includes(question) && input.includes(splitMarker)))
    assert(userInputs.every(input => !input.includes(secondaryMarker)))
    if (!expectSplitReplay) assert(userInputs.length >= 2)
    assert.deepEqual(await getSessionMessages(sourceId, { dir: root }), sourceMessages)
    console.log(JSON.stringify({ actualOmp: true, lineage: metric?.lineageType, answerHasMarker: answer.includes(splitMarker) }))
  } finally {
    clearTimeout(timeout)
    relay.stop(true)
  }
}

try {
  if (process.env.E2E_OMP_BIN) await runOmpFixture()
  else await runHttpFixtures()
} finally {
  await instance.close()
}

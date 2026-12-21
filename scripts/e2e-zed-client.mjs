#!/usr/bin/env node
/**
 * Real SDK/model gate for the Zed adapter: detection by User-Agent, session
 * identity from prompt_cache_key, a forwarded tool call and its result, the
 * neutral SDK working directory, and a title one-shot that must not disturb
 * the thread's session.
 *
 * Runs against an isolated proxy instance (ephemeral port, temp config dir)
 * using the host's Claude credentials. Runs under node (dist/) or bun (src/).
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const meridianRoot = process.env.E2E_MERIDIAN_ROOT ?? fileURLToPath(new URL("..", import.meta.url))
const root = realpathSync(mkdtempSync(join(tmpdir(), "meridian-zed-client-")))
for (const key of Object.keys(process.env)) {
  if (key.startsWith("MERIDIAN_") || key.startsWith("CLAUDE_PROXY_")) delete process.env[key]
}
Object.assign(process.env, {
  MERIDIAN_CONFIG_DIR: join(root, "config"),
  MERIDIAN_SESSION_DIR: join(root, "sessions"),
  MERIDIAN_TELEMETRY_PERSIST: "0",
  MERIDIAN_CREDENTIALS_READONLY: "1",
})
const underBun = typeof globalThis.Bun !== "undefined"
const sourceModule = join(meridianRoot, "src/proxy/server.ts")
const serverModule = underBun && existsSync(sourceModule) ? sourceModule : join(meridianRoot, "dist/server.js")
assert(existsSync(serverModule), `Missing Meridian server module: ${serverModule}`)
const { startProxyServer } = await import(pathToFileURL(serverModule).href)
const instance = await startProxyServer({ port: 0, host: "127.0.0.1", silent: true })
// Under node the server is returned before it listens; wait for the bind.
if (!instance.server.address()) await new Promise(resolve => instance.server.once("listening", resolve))
const address = instance.server.address()
assert(address && typeof address === "object")
const base = `http://127.0.0.1:${address.port}`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const model = process.env.E2E_MODEL ?? "claude-sonnet-5"
const threadId = `thread-${randomUUID()}`
const ZED_UA = "Zed/1.25.3 (windows; x86_64)"
// Padded like Zed's real prompt so a continuation can show prompt-cache reuse.
const agentSystem = "You are a terse coding agent in Zed.\n\n" +
  `[nonce ${randomUUID()}] ` + "Keep the same conversation across turns and reuse the prior prompt cache. ".repeat(480) +
  "\n\nThe current project contains the following root directories:\n\n- `C:\\workspaces\\project`"
const terminalTool = {
  type: "function",
  function: {
    name: "terminal",
    description: "Executes a shell one-liner in the project and returns its output.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: { type: "string", description: "The one-liner command to execute." },
        cd: { type: "string", description: "Working directory for the command: a project root or a subdirectory of one." },
        timeout_ms: { type: ["integer", "null"], format: "uint64", minimum: 0, description: "Optional maximum runtime in milliseconds." },
      },
      required: ["command", "cd"],
    },
  },
}

async function chat(label, body, { stream = false } = {}) {
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": ZED_UA },
    body: JSON.stringify({ model, max_tokens: 200, stream, ...body }),
    signal: AbortSignal.timeout(180_000),
  })
  const raw = await response.text()
  assert.equal(response.status, 200, `${label}: ${raw}`)
  const telemetryResponse = await fetch(`${base}/telemetry/requests?limit=1&hops=1`)
  assert.equal(telemetryResponse.status, 200)
  const row = (await telemetryResponse.json())[0]
  assert(row, `${label}: missing proxy telemetry`)
  let message, usage, finish
  if (stream) {
    message = { content: "", tool_calls: [] }
    for (const line of raw.split("\n")) {
      if (!line.startsWith("data: ") || line === "data: [DONE]") continue
      const chunk = JSON.parse(line.slice(6))
      assert(!chunk.error, `${label}: in-stream error ${JSON.stringify(chunk.error)}`)
      const choice = chunk.choices?.[0]
      if (!choice) continue
      if (choice.delta?.content) message.content += choice.delta.content
      for (const call of choice.delta?.tool_calls ?? []) {
        const slot = (message.tool_calls[call.index] ??= { id: "", function: { name: "", arguments: "" } })
        if (call.id) slot.id = call.id
        if (call.function?.name) slot.function.name = call.function.name
        if (call.function?.arguments) slot.function.arguments += call.function.arguments
      }
      if (choice.finish_reason) finish = choice.finish_reason
      if (chunk.usage) usage = chunk.usage
    }
  } else {
    const parsed = JSON.parse(raw)
    message = parsed.choices?.[0]?.message ?? {}
    finish = parsed.choices?.[0]?.finish_reason
    usage = parsed.usage
  }
  // The proxy's own row is the reliable source: a streamed OpenAI usage chunk
  // carries no cache breakdown.
  const cached = row.cacheReadTokens ?? row.cacheReadInputTokens ?? usage?.prompt_tokens_details?.cached_tokens ?? 0
  console.log(JSON.stringify({ label, adapter: row.adapter, lineage: row.lineageType, session: row.sdkSessionId,
    passthrough: row.isPassthrough, finish, cached,
    withheld: response.headers.get("x-meridian-tool-results-withheld"),
    withheldLive: response.headers.get("x-meridian-tool-results-withheld-live"),
    withheldTools: response.headers.get("x-meridian-tool-results-withheld-tools"),
    compacted: response.headers.get("x-meridian-context-compacted"),
    compactedTrigger: response.headers.get("x-meridian-context-compacted-trigger"),
    answer: (message.content ?? "").slice(0, 120),
    toolCalls: (message.tool_calls ?? []).map(c => ({ name: c.function?.name, args: c.function?.arguments })) }))
  return { message, finish, cached, row, headers: response.headers }
}

try {
  // Turn 1: a thread turn (agent system prompt + thread id). Zed advertises
  // its tools on every thread turn; adding them later would change the
  // cached prefix and hide the cache reuse the continuation checks below.
  const turn1 = await chat("turn-1", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [
      { role: "system", content: agentSystem },
      { role: "user", content: "Reply with exactly ALPHA." },
    ],
  })
  assert.equal(turn1.row.adapter, "zed")
  assert.equal(turn1.row.lineageType, "new")
  assert.equal(turn1.row.isPassthrough, true)
  assert(turn1.message.content.includes("ALPHA"), "turn 1 gave the wrong answer")
  const workdir = join(root, "config", "workdir")
  assert(existsSync(join(workdir, ".git", "HEAD")), "neutral SDK working directory was not created under the config dir")

  // A title one-shot: same thread id, the thread's messages, no agent system prompt.
  await sleep(2000)
  const title = await chat("title-one-shot", {
    prompt_cache_key: threadId,
    messages: [
      { role: "user", content: "Reply with exactly ALPHA." },
      { role: "assistant", content: turn1.message.content },
      { role: "user", content: "Generate a concise 3-7 word title for this conversation, omitting punctuation. Go straight to the title." },
    ],
  })
  assert.equal(title.row.adapter, "zed")
  assert.notEqual(title.row.lineageType, "continuation", "the title one-shot resumed a session")
  assert.notEqual(title.row.sdkSessionId, turn1.row.sdkSessionId, "the title one-shot ran inside the thread's session")

  // Turn 2 (streamed, as Zed streams): the thread resumes its own session and the model calls the tool.
  await sleep(2000)
  const turn2 = await chat("turn-2-tool-call", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [
      { role: "system", content: agentSystem },
      { role: "user", content: "Reply with exactly ALPHA." },
      { role: "assistant", content: turn1.message.content },
      { role: "user", content: "Run `echo hi` in the project root with the terminal tool, with a 5 second timeout. Call the tool now; do not answer in prose." },
    ],
  }, { stream: true })
  // Every resumed turn runs as a managed fork with its own SDK session id, so
  // continuity shows as `continuation` plus prompt-cache reuse, not as one id.
  assert.equal(turn2.row.adapter, "zed")
  assert.equal(turn2.row.lineageType, "continuation", "turn 2 did not resume the thread")
  assert(turn2.cached > 1000, "the continuation did not reuse the prompt cache")
  assert.equal(turn2.finish, "tool_calls", "the model did not call the tool")
  const call = turn2.message.tool_calls[0]
  assert.equal(call?.function?.name, "terminal")
  const args = JSON.parse(call.function.arguments)
  assert.equal(typeof args.command, "string")
  assert.equal(typeof args.cd, "string")
  if (args.timeout_ms !== undefined && args.timeout_ms !== null) {
    assert.equal(typeof args.timeout_ms, "number", `timeout_ms was sent as ${typeof args.timeout_ms} — the nullable schema was not advertised with its type`)
  }

  // Turn 3: Zed returns the tool result as a `tool` message; the model answers.
  await sleep(2000)
  const turn3 = await chat("turn-3-tool-result", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [
      { role: "system", content: agentSystem },
      { role: "user", content: "Reply with exactly ALPHA." },
      { role: "assistant", content: turn1.message.content },
      { role: "user", content: "Run `echo hi` in the project root with the terminal tool, with a 5 second timeout. Call the tool now; do not answer in prose." },
      { role: "assistant", content: null, tool_calls: [{ id: call.id, type: "function", function: { name: "terminal", arguments: call.function.arguments } }] },
      { role: "tool", tool_call_id: call.id, content: "hi\n" },
    ],
  })
  assert.equal(turn3.row.adapter, "zed")
  assert.equal(turn3.row.lineageType, "continuation", "turn 3 did not resume the thread")
  assert(turn3.cached > 1000, "the tool-result continuation did not reuse the prompt cache")
  assert(turn3.message.content.length > 0, "turn 3 gave no answer")

  // Turn 4: enable opt-in tool-result limits (5% of context: 100 KB on 1M) and
  // opt-in inline note, then feed a 300 KB tool result. The proxy must
  // withhold it, emit x-meridian-tool-results-withheld* headers, prepend the
  // opt-in note, and still resume the thread.
  process.env.MERIDIAN_MAX_TOOL_RESULT_PCT = "5"
  process.env.MERIDIAN_TOOL_RESULT_NOTE = "1"
  const history3 = [
    { role: "system", content: agentSystem },
    { role: "user", content: "Reply with exactly ALPHA." },
    { role: "assistant", content: turn1.message.content },
    { role: "user", content: "Run `echo hi` in the project root with the terminal tool, with a 5 second timeout. Call the tool now; do not answer in prose." },
    { role: "assistant", content: null, tool_calls: [{ id: call.id, type: "function", function: { name: "terminal", arguments: call.function.arguments } }] },
    { role: "tool", tool_call_id: call.id, content: "hi\n" },
    { role: "assistant", content: turn3.message.content },
  ]
  await sleep(2000)
  const turn4Call = await chat("turn-4-tool-call", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [
      ...history3,
      { role: "user", content: "Now run `cat build.log` in the project root with the terminal tool. Call the tool now; do not answer in prose." },
    ],
  }, { stream: true })
  assert.equal(turn4Call.finish, "tool_calls", "the model did not call the tool on turn 4")
  const call4 = turn4Call.message.tool_calls[0]
  assert.equal(call4?.function?.name, "terminal")
  const hugeResult = ("[build] " + "x".repeat(191) + "\n").repeat(1500) // 300,000 bytes
  await sleep(2000)
  const turn4 = await chat("turn-4-oversized-result", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [
      ...history3,
      { role: "user", content: "Now run `cat build.log` in the project root with the terminal tool. Call the tool now; do not answer in prose." },
      { role: "assistant", content: null, tool_calls: [{ id: call4.id, type: "function", function: { name: "terminal", arguments: call4.function.arguments } }] },
      { role: "tool", tool_call_id: call4.id, content: hugeResult },
    ],
  }, { stream: true })
  assert.equal(turn4.row.adapter, "zed")
  assert.equal(turn4.row.lineageType, "continuation", "turn 4 did not resume the thread")
  assert(turn4.cached > 1000, "the oversized-result continuation did not reuse the prompt cache")
  assert.equal(turn4.headers.get("x-meridian-tool-results-withheld"), "1")
  assert.equal(turn4.headers.get("x-meridian-tool-results-withheld-live"), "1")
  assert.equal(turn4.headers.get("x-meridian-tool-results-withheld-tools"), "terminal")
  // The model may quote the 2 KB sample the notice carries; the 300 KB result itself must not come back.
  assert(turn4.message.content.length < 20_000, `the oversized result leaked into the answer (${turn4.message.content.length} chars)`)
  // Two valid live outcomes when the proxy returns is_error: either a narrowed tool retry
  // (silent tool-only retry stays prose-free; narrated retry prepends the opt-in note)
  // or a direct prose answer prepending the opt-in note.
  if (turn4.message.content.length > 0) {
    assert(turn4.message.content.startsWith("[meridian] Withheld 1 tool result before they reached the model: terminal 300 KB. Limit: "),
      `turn 4 prose did not start with the withheld note: ${turn4.message.content.slice(0, 200)}`)
    assert(turn4.message.content.includes(" per result ("), "the note did not name the per-result limit")
  }
  const historyAfterTurn4 = [
    ...history3,
    { role: "user", content: "Now run `cat build.log` in the project root with the terminal tool. Call the tool now; do not answer in prose." },
    { role: "assistant", content: null, tool_calls: [{ id: call4.id, type: "function", function: { name: "terminal", arguments: call4.function.arguments } }] },
    { role: "tool", tool_call_id: call4.id, content: hugeResult },
  ]
  if (turn4.finish === "tool_calls") {
    const narrowedCall = turn4.message.tool_calls[0]
    assert(narrowedCall && narrowedCall.function?.name === "terminal", "narrowed retry did not call terminal")
    const narrowedArgs = JSON.parse(narrowedCall.function.arguments)
    assert.equal(typeof narrowedArgs.command, "string", "narrowed retry did not supply a command string")
    assert.notEqual(narrowedArgs.command.trim(), "cat build.log", "retry repeated full cat build.log instead of narrowing")
    await sleep(2000)
    const narrowedMessages = [
      ...historyAfterTurn4,
      { role: "assistant", content: turn4.message.content || null, tool_calls: [{ id: narrowedCall.id, type: "function", function: { name: narrowedCall.function.name, arguments: narrowedCall.function.arguments } }] },
      { role: "tool", tool_call_id: narrowedCall.id, content: "last line: build ok\n" },
    ]
    const turn4Narrowed = await chat("turn-4-narrowed-result", {
      prompt_cache_key: threadId,
      tools: [terminalTool],
      messages: narrowedMessages,
    }, { stream: true })
    assert.equal(turn4Narrowed.row.adapter, "zed")
    assert.equal(turn4Narrowed.row.lineageType, "continuation", "turn 4 narrowed follow-up did not resume the thread")
    assert(turn4Narrowed.cached > 1000, "the narrowed continuation did not reuse the prompt cache")
    assert.equal(turn4Narrowed.finish, "stop", "narrowed follow-up did not finish in prose")
    assert(turn4Narrowed.message.content.length > 0, "narrowed follow-up returned empty answer")
    assert.equal(turn4Narrowed.headers.get("x-meridian-tool-results-withheld"), null)
    historyAfterTurn4.push(
      { role: "assistant", content: turn4.message.content || null, tool_calls: [{ id: narrowedCall.id, type: "function", function: { name: narrowedCall.function.name, arguments: narrowedCall.function.arguments } }] },
      { role: "tool", tool_call_id: narrowedCall.id, content: "last line: build ok\n" },
      { role: "assistant", content: turn4Narrowed.message.content },
    )
  } else {
    assert(turn4.message.content.length > 0, "turn 4 returned empty prose")
    historyAfterTurn4.push({ role: "assistant", content: turn4.message.content })
  }

  // Turn 5: deterministic prose check with MERIDIAN_TOOL_RESULT_NOTE=1 (no tools advertised
  // so the model cannot issue a tool-only retry and must answer in prose).
  await sleep(2000)
  const noteCallId = `call_note_${randomUUID().slice(0, 8)}`
  const turn5 = await chat("turn-5-opt-in-note", {
    prompt_cache_key: `note-${randomUUID()}`,
    messages: [
      { role: "system", content: agentSystem },
      { role: "user", content: "Run `cat report.log`." },
      { role: "assistant", content: null, tool_calls: [{ id: noteCallId, type: "function", function: { name: "terminal", arguments: "{\"command\":\"cat report.log\",\"cd\":\"C:\\\\workspaces\\\\project\"}" } }] },
      { role: "tool", tool_call_id: noteCallId, content: hugeResult },
      { role: "user", content: "In one short sentence, confirm whether the terminal output was withheld." },
    ],
  }, { stream: true })
  assert.equal(turn5.row.adapter, "zed")
  assert.equal(turn5.headers.get("x-meridian-tool-results-withheld"), "1")
  assert.equal(turn5.headers.get("x-meridian-tool-results-withheld-live"), "1")
  assert.equal(turn5.headers.get("x-meridian-tool-results-withheld-tools"), "terminal")
  assert(turn5.message.content.startsWith("[meridian] Withheld 1 tool result before they reached the model: terminal 300 KB. Limit: "),
    `turn 5 did not start with the opt-in withheld note: ${turn5.message.content.slice(0, 200)}`)
  assert(turn5.message.content.includes(" per result ("), "turn 5 note did not name the per-result limit")
  assert(turn5.message.content.length < 20_000, `the oversized result leaked into turn 5 (${turn5.message.content.length} chars)`)

  // Turn 6: opt-in MERIDIAN_COMPACTION_NOTE=1 on `/compact` typed as a message.
  // Claude Code runs its slash command and compacts without emitting an assistant
  // message; the streamed answer must be the proxy's opt-in note ending cleanly.
  process.env.MERIDIAN_COMPACTION_NOTE ??= "1"
  await sleep(2000)
  const turn6 = await chat("turn-6-compact", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [...historyAfterTurn4, { role: "user", content: "/compact" }],
  }, { stream: true })
  assert.equal(turn6.row.adapter, "zed")
  assert.equal(turn6.row.lineageType, "continuation", "the /compact turn did not resume the thread")
  assert(turn6.message.content.startsWith("[meridian] Claude Code compacted this conversation's context on request: "),
    `turn 6 did not start with the compaction note: ${turn6.message.content.slice(0, 200)}`)
  assert(/ tokens before, [\d,]+ tokens after\. /.test(turn6.message.content), "the note did not carry both token counts")
  assert.equal(turn6.finish, "stop", "the /compact turn did not end with a finish_reason")

  // Turn 7: continuation after compaction still knows the first turn (`ALPHA`).
  await sleep(2000)
  const turn7 = await chat("turn-7-after-compaction", {
    prompt_cache_key: threadId,
    tools: [terminalTool],
    messages: [
      ...historyAfterTurn4,
      { role: "user", content: "/compact" },
      { role: "assistant", content: turn6.message.content },
      { role: "user", content: "What was the very first thing I asked you to reply with? Answer with that word only." },
    ],
  })
  assert.equal(turn7.row.adapter, "zed")
  assert.equal(turn7.row.lineageType, "continuation", "turn 7 did not resume the thread")
  assert(turn7.message.content.includes("ALPHA"), `the compacted thread lost its first turn: ${turn7.message.content.slice(0, 200)}`)

  // Turn 8: default-OFF `/compact` non-stream check on a fresh thread: no `[meridian]`
  // prose in the body, while out-of-band `x-meridian-context-compacted*` headers arrive.
  const prevCompactionNote = process.env.MERIDIAN_COMPACTION_NOTE
  delete process.env.MERIDIAN_COMPACTION_NOTE
  try {
    const offThreadId = `compact-off-${randomUUID()}`
    await sleep(2000)
    const seedOff = await chat("turn-8-seed", {
      prompt_cache_key: offThreadId,
      messages: [
        { role: "system", content: agentSystem },
        { role: "user", content: "Reply with exactly BETA." },
      ],
    })
    assert(seedOff.message.content.includes("BETA"), "turn 8 seed gave the wrong answer")
    await sleep(2000)
    const turn8 = await chat("turn-8-compact-default-off", {
      prompt_cache_key: offThreadId,
      messages: [
        { role: "system", content: agentSystem },
        { role: "user", content: "Reply with exactly BETA." },
        { role: "assistant", content: seedOff.message.content },
        { role: "user", content: "/compact" },
      ],
    })
    assert.equal(turn8.row.adapter, "zed")
    assert.equal(turn8.row.lineageType, "continuation", "turn 8 /compact did not resume the off thread")
    assert.equal(turn8.headers.get("x-meridian-context-compacted"), "1", "missing x-meridian-context-compacted header")
    assert.equal(turn8.headers.get("x-meridian-context-compacted-trigger"), "manual", "wrong x-meridian-context-compacted-trigger header")
    assert(!turn8.message.content.includes("[meridian]"), `default-off /compact leaked proxy prose: ${turn8.message.content.slice(0, 200)}`)
  } finally {
    if (prevCompactionNote !== undefined) process.env.MERIDIAN_COMPACTION_NOTE = prevCompactionNote
  }

  const healthRes = await fetch(`${base}/health`)
  const health = healthRes.ok || healthRes.status === 503 ? await healthRes.json() : {}
  const pkg = JSON.parse(readFileSync(join(meridianRoot, "package.json"), "utf8"))
  const sdkDeclared = pkg?.dependencies?.["@anthropic-ai/claude-agent-sdk"] ?? null
  let sdkInstalled = null
  try {
    const req = createRequire(join(meridianRoot, "package.json"))
    const sdkPkgPath = req.resolve("@anthropic-ai/claude-agent-sdk/package.json")
    sdkInstalled = JSON.parse(readFileSync(sdkPkgPath, "utf8"))?.version ?? null
  } catch {
    const directPkg = join(meridianRoot, "node_modules/@anthropic-ai/claude-agent-sdk/package.json")
    if (existsSync(directPkg)) {
      sdkInstalled = JSON.parse(readFileSync(directPkg, "utf8"))?.version ?? null
    }
  }
  console.log(JSON.stringify({
    pass: true,
    model,
    node: process.version,
    sdk: sdkInstalled ?? sdkDeclared,
    sdkDeclared,
    build: health.build ?? null,
    meridianRoot,
    serverModule,
    root,
    threadId,
    session: turn1.row.sdkSessionId,
  }))
} finally {
  await instance.close()
}

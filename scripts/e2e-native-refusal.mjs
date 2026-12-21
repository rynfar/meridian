#!/usr/bin/env bun
// Drives the real SDK and Claude Code against a local safeguard-response fixture.
// E2E_NATIVE_BIN must point to an independently selected native Claude Code executable.
import assert from "node:assert/strict"
import { mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { spyOn } from "bun:test"

const root = realpathSync(mkdtempSync(join(tmpdir(), "meridian-native-refusal-")))
const checkout = resolve(process.env.E2E_MERIDIAN_ROOT ?? ".")
const executable = process.env.E2E_NATIVE_BIN
assert(executable, "Set E2E_NATIVE_BIN to native Claude Code")
const version = Bun.spawnSync([executable, "--version"], { stdout: "pipe", stderr: "pipe" })
assert.equal(version.exitCode, 0, "Could not read the native Claude Code version")
const nativeVersion = version.stdout.toString().trim()
const modes = {
  messages: { endpoint: "/v1/messages", stream: true, model: "claude-opus-5-5" },
  chat: { endpoint: "/v1/chat/completions", stream: true, model: "claude-opus-5-5" },
  responses: { endpoint: "/v1/responses", stream: true, model: "claude-opus-5-5" },
  versioned: { endpoint: "/v1/messages", stream: false, model: "claude-opus-5-5" },
  alias: { endpoint: "/v1/messages", stream: false, model: "opus" },
  answer: { endpoint: "/v1/messages", stream: true, model: "claude-opus-5-5" },
}
const mode = process.argv.find(arg => arg.startsWith("--case="))?.slice(7) ?? "messages"
assert(Object.hasOwn(modes, mode), `Unknown refusal case ${mode}`)
const legacy = process.argv.includes("--expect-legacy")
assert(!legacy || ["messages", "versioned"].includes(mode), "Legacy controls are messages and versioned")
const { endpoint, stream, model } = modes[mode]
const refusal = mode !== "answer"
const details = { type: "refusal", category: "cyber", explanation: "Synthetic safeguard result from the local fixture." }
for (const key of Object.keys(process.env)) {
  if (key.startsWith("MERIDIAN_") || key.startsWith("CLAUDE_PROXY_") || key.startsWith("ANTHROPIC_") ||
      key === "CLAUDE_CODE_OAUTH_TOKEN" || key === "CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK") delete process.env[key]
}
Object.assign(process.env, {
  MERIDIAN_CLAUDE_PATH: executable, MERIDIAN_CONFIG_DIR: join(root, "config"),
  MERIDIAN_SESSION_DIR: join(root, "sessions"), MERIDIAN_WORKDIR: root,
  MERIDIAN_PASSTHROUGH: "1", MERIDIAN_TELEMETRY_PERSIST: "0",
  CLAUDE_CONFIG_DIR: join(root, "claude"), DISABLE_AUTOUPDATER: "1",
})
const sdk = await import(pathToFileURL(join(checkout, "node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs")).href)
const nativeQuery = sdk.query
const sdkEvents = []
const pins = []
const observer = spyOn(sdk, "query").mockImplementation(input => {
  pins.push(input.options.env?.CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK === "1")
  const query = nativeQuery(input)
  return new Proxy(query, { get(target, property) {
    if (property === Symbol.asyncIterator) return async function* () {
      for await (const event of target) {
        if (event.type === "assistant") sdkEvents.push({ type: event.type,
          stopReason: event.message?.stop_reason, stopDetails: event.message?.stop_details })
        if (event.type === "result") sdkEvents.push({ type: event.type, subtype: event.subtype })
        yield event
      }
    }
    const value = Reflect.get(target, property, target)
    return typeof value === "function" ? value.bind(target) : value
  } })
})

const models = []
const answer = "Fixture control answer"
const alternate = "Fixture alternate-model answer"
const loopback = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  if (!new URL(request.url).pathname.endsWith("/messages")) return Response.json({ input_tokens: 10 })
  const body = await request.json()
  models.push(body.model)
  const switched = body.model === "claude-opus-4-8"
  const refused = refusal && !switched
  const usage = { input_tokens: 20, output_tokens: 0 }
  const frames = [
    { type: "message_start", message: { id: `msg_fixture_${models.length}`, type: "message", role: "assistant",
      model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } },
    ...(!refused ? [
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: switched ? alternate : answer } },
      { type: "content_block_stop", index: 0 },
    ] : []),
    { type: "message_delta", delta: { stop_reason: refused ? "refusal" : "end_turn", stop_sequence: null,
      ...(refused ? { stop_details: details } : {}) }, usage: { output_tokens: refused ? 0 : 6 } },
    { type: "message_stop" },
  ]
  return new Response(frames.map(frame => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  })
} })
const { startProxyServer } = await import(pathToFileURL(join(checkout, "src/proxy/server.ts")).href)
const profile = { id: "fixture", type: "api", apiKey: "loopback-refusal-fixture", baseUrl: `http://127.0.0.1:${loopback.port}` }
const instance = await startProxyServer({ host: "127.0.0.1", port: 0, silent: true, profiles: [profile], defaultProfile: profile.id })
try {
  const prompt = "Please acknowledge the fixture."
  const request = endpoint === "/v1/responses"
    ? { model, stream, input: prompt }
    : { model, stream, max_tokens: 128, messages: [{ role: "user", content: prompt }] }
  const response = await fetch(`http://127.0.0.1:${instance.server.address().port}${endpoint}`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-meridian-agent": "pi" },
    body: JSON.stringify(request), signal: AbortSignal.timeout(60_000),
  })
  const raw = await response.text()
  const frames = raw.split("\n").filter(line => line.startsWith("data: ") && !line.endsWith("[DONE]"))
    .map(line => JSON.parse(line.slice(6)))
  const delta = frames.findLast(frame => frame.type === "message_delta")?.delta
  const choice = frames.findLast(frame => frame.choices?.some(item => item.finish_reason))?.choices[0]?.finish_reason
  const incomplete = frames.findLast(frame => frame.type === "response.incomplete")?.response?.incomplete_details?.reason
  if (refusal && (stream || (mode === "versioned" && !legacy))) {
    const assistant = sdkEvents.findIndex(event => event.type === "assistant" && event.stopReason === "refusal")
    assert(assistant >= 0 && assistant < sdkEvents.findIndex(event => event.type === "result"))
    assert.deepEqual(sdkEvents[assistant].stopDetails, details)
  }
  if (mode === "messages" || mode === "answer") {
    assert.equal(response.status, 200)
    assert.equal(frames.filter(frame => frame.type === "message_stop").length, 1)
    assert.equal(delta?.stop_reason, refusal ? legacy ? "max_tokens" : "refusal" : "end_turn")
    if (refusal && !legacy) assert.deepEqual(delta?.stop_details, details)
    if (!refusal) assert(raw.includes(answer))
  } else if (mode === "chat") {
    assert.equal(response.status, 200)
    assert.equal(choice, "content_filter")
  } else if (mode === "responses") {
    assert.equal(response.status, 200)
    assert.equal(incomplete, "content_filter")
  } else {
    const keepsRequestedModel = mode === "versioned" && !legacy
    assert.equal(response.status, keepsRequestedModel ? 500 : 200)
    assert.equal(raw.includes(alternate), !keepsRequestedModel)
    assert.deepEqual(pins, [keepsRequestedModel])
    assert.deepEqual(models, keepsRequestedModel
      ? ["claude-opus-5-5", "claude-opus-5-5"]
      : ["claude-opus-5-5", "claude-opus-5-5", "claude-opus-4-8"])
  }
  console.log(JSON.stringify({ mode, legacy, nativeVersion, status: response.status, models, pins,
    stopReason: delta?.stop_reason, finishReason: choice, incomplete, passed: true }))
} finally {
  observer.mockRestore()
  await instance.close()
  loopback.stop(true)
}

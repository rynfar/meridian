#!/usr/bin/env bun
// Real SDK/HTTP gate for trailing-system checkpoint delivery: Claude Code by
// default, Oh My Pi with --agent pi, OpenCode 2 with --agent opencode,
// and a LiteLLM gateway with --agent passthrough and E2E_LITELLM_BIN.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import {resolveOpenCodeV2Client, loadOpenCodeV2Client} from "./lib-opencode-v2-client-preflight.mjs"
import {resolveOpenCodeScrub, configureOpenCodeScrub, verifyOpenCodeScrub} from "./lib-opencode-scrub-preflight.mjs"
import { randomBytes, randomUUID } from "node:crypto"
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { deflateSync } from "node:zlib"
import * as sdk from "@anthropic-ai/claude-agent-sdk"
import { spyOn } from "bun:test"
const { getSessionMessages } = sdk
const queryOptions = []
const textPrompts = []
const sdkResults = []
const realQuery = sdk.query
const querySpy = spyOn(sdk, "query").mockImplementation(input => {
  queryOptions.push(input.options)
  textPrompts.push(typeof input.prompt === "string" ? input.prompt : null)
  const query = realQuery(input)
  const iterate = query[Symbol.asyncIterator].bind(query)
  query[Symbol.asyncIterator] = async function* () {
    for await (const event of { [Symbol.asyncIterator]: iterate }) {
      if (event.type === "result") sdkResults.push({ subtype: event.subtype, errors: event.errors, is_error: event.is_error })
      yield event
    }
  }
  return query
})

const stream = process.argv.includes("--stream")
const agent = process.argv.includes("--agent") ? process.argv[process.argv.indexOf("--agent") + 1] : "claude-code"
assert(["claude-code", "pi", "opencode", "passthrough"].includes(agent), `unsupported --agent ${agent}`)
const liteLLMBin = process.env.E2E_LITELLM_BIN
assert(agent !== "passthrough" || liteLLMBin, "E2E_LITELLM_BIN is required for --agent passthrough")
const clientInstallation = agent === "opencode" ? resolveOpenCodeV2Client(process.env.E2E_CLIENT_PLUGIN_PATH) : undefined
const scrubInstallation = agent === "opencode" ? resolveOpenCodeScrub(process.env.E2E_PLUGIN_PATH) : undefined
const image = process.argv.includes("--image")
const reviseHistory = process.argv.includes("--revise-history")
const insertHistory = process.argv.includes("--insert-history")
const blankReminder = process.argv.includes("--blank-reminder")
const expectResume = !reviseHistory && !insertHistory && !blankReminder && !process.argv.includes("--expect-replay")
const root = realpathSync(mkdtempSync(join(tmpdir(), "meridian-cc-system-delta-")))
for (const key of Object.keys(process.env)) {
  if (key.startsWith("MERIDIAN_") || key.startsWith("CLAUDE_PROXY_")) delete process.env[key]
}
Object.assign(process.env, { MERIDIAN_CONFIG_DIR: join(root, "config"), MERIDIAN_SESSION_DIR: join(root, "sessions"),
  MERIDIAN_WORKDIR: root, MERIDIAN_TELEMETRY_PERSIST: "0", MERIDIAN_PASSTHROUGH: "1" })
if (agent === "passthrough") process.env.MERIDIAN_CREDENTIALS_READONLY = "1"
const { startProxyServer } = await import("../src/proxy/server.ts")
const { lookupSharedSession } = await import("../src/proxy/sessionStore.ts")
const { telemetryStore } = await import("../src/telemetry/index.ts")
function blueImage() {
  function chunk(type, data) {
    let crc = 0xffffffff
    for (const byte of Buffer.concat([Buffer.from(type), data])) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
    return Buffer.concat([size, Buffer.from(type), data, checksum])
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(48); header.writeUInt32BE(48, 4); header[8] = 8; header[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 48 }, () => [0, 0, 255]).flat())])
  const data = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 48 }, () => row)))), chunk("IEND", Buffer.alloc(0))]).toString("base64")
  return { type: "image", source: { type: "base64", media_type: "image/png", data } }
}

const scrubConfig = scrubInstallation ? configureOpenCodeScrub(root, scrubInstallation) : {}
const instance = await startProxyServer({ port: 0, host: "127.0.0.1", silent: true, ...scrubConfig })
const address = instance.server.address()
assert(address && typeof address === "object")
const key = `cc-system-${randomUUID()}`
let clientPlugin
let gateway
const gatewayKey = liteLLMBin && "sk-" + randomBytes(32).toString("hex")
let messagesUrl = `http://127.0.0.1:${address.port}/v1/messages`
async function startLiteLLMGateway(target) {
  const config = join(root, "litellm.json")
  writeFileSync(config, JSON.stringify({ general_settings: { pass_through_endpoints: [{
    path: "/v1/messages", target, forward_headers: true, methods: ["POST"],
  }] }, litellm_settings: { telemetry: false } }))
  gateway = spawn(liteLLMBin, ["--config", config, "--host", "127.0.0.1", "--port", "0"], {
    cwd: root, env: { HOME: root, PATH: process.env.PATH, LITELLM_TELEMETRY: "False", LITELLM_MASTER_KEY: gatewayKey },
    stdio: ["ignore", "ignore", "pipe"],
  })
  const ready = new Promise((resolve, reject) => {
    let log = ""
    gateway.stderr.setEncoding("utf8").on("data", chunk => {
      log = (log + chunk).slice(-4000)
      const running = /Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/.exec(log)
      if (running) resolve(running[1] + "/v1/messages")
    })
    gateway.once("error", reject)
    gateway.once("exit", code => reject(new Error("LiteLLM exited with " + code + "\n" + log)))
  })
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("LiteLLM did not start within 45 seconds")), 45_000)
  })
  try { return await Promise.race([ready, timeout]) } finally { clearTimeout(timer) }
}
const tools = [{ name: "get_fixture", description: "Return a JavaScript fixture value.",
  input_schema: { type: "object", properties: {}, additionalProperties: false } }]
async function request(messages) {
  const baseHeaders = agent === "passthrough"
    ? { "content-type": "application/json", "x-litellm-session-id": key, authorization: "Bearer " + gatewayKey }
    : { "content-type": "application/json", "user-agent": agent === "opencode" ? "opencode/2.0.21" : "claude-cli/2.1.259",
      ...(agent === "claude-code" ? {} : { "x-meridian-agent": agent }),
      }
  const headers = clientPlugin ? await clientPlugin.headers(baseHeaders) : baseHeaders
  const response = await fetch(messagesUrl, {
    method: "POST", headers,
    body: JSON.stringify({ model: process.env.E2E_MODEL ?? "claude-haiku-4-5-20251001", max_tokens: 200, stream, tools, messages, metadata: { user_id: JSON.stringify({ session_id: key }) } }),
    signal: AbortSignal.timeout(90_000),
  })
  const raw = await response.text()
  assert.equal(response.status, 200, raw)
  if (!stream) return JSON.parse(raw).content
  const events = raw.split("\n").filter(line => line.startsWith("data:")).map(line => JSON.parse(line.slice(5)))
  assert(!events.some(event => event.type === "error"), raw)
  assert.equal(events.filter(event => event.type === "message_stop").length, 1)
  const blocks = []
  for (const event of events) {
    if (event.type === "content_block_start") blocks[event.index] = { ...event.content_block, json: "" }
    if (event.delta?.type === "text_delta") blocks[event.index].text += event.delta.text
    if (event.delta?.type === "input_json_delta") blocks[event.index].json += event.delta.partial_json
  }
  return blocks.filter(Boolean).map(({ json, ...block }) => block.type === "tool_use"
    ? { ...block, input: json ? JSON.parse(json) : block.input } : block)
}
try {
  if (agent === "passthrough") messagesUrl = await startLiteLLMGateway(messagesUrl)
  if (clientInstallation) {
    clientPlugin = await loadOpenCodeV2Client(clientInstallation, key)
    verifyOpenCodeScrub(await (await fetch(`http://127.0.0.1:${address.port}/plugins/list`)).json(), scrubInstallation)
  }
  const insertedIdentifier = `inserted_${randomUUID()}`
  const originalContext = `context_${randomUUID()}`
  const revisedContext = reviseHistory ? `context_${randomUUID()}` : originalContext
  const opening = { role: "user", content: `The fixture context identifier is ${originalContext}. Call get_fixture exactly once. When the result arrives, reply with its value, the fixture context identifier, and the identifier in any accompanying system reminder. No more tools.` }
  const first = await request([opening])
  const calls = first.filter(block => block.type === "tool_use")
  assert.equal(calls.length, 1, JSON.stringify(first))
  const source = lookupSharedSession(key)
  assert(source?.claudeSessionId && source.passthroughToolCallAssistantUuid)
  const sourceRows = await getSessionMessages(source.claudeSessionId, { dir: root })
  assert(sourceRows.length)
  const value = `value_${randomUUID()}`
  const marker = `reminder_${randomUUID()}`
  const reminder = blankReminder ? " \n\t " : `<system-reminder>The reminder identifier is ${marker}. Include it with the fixture value and the fixture context identifier from the opening user message in your response. If the tool result includes an image, also name its predominant color. Include any extra identifier supplied in a user message before the call. No more tools.</system-reminder>`
  const history = [{ ...opening, content: opening.content.replace(originalContext, revisedContext) },
    ...(insertHistory ? [{ role: "user", content: `The extra identifier is ${insertedIdentifier}. Include it in the final answer.` }] : []), { role: "assistant", content: first },
    { role: "user", content: [{ type: "tool_result", tool_use_id: calls[0].id, content: image ? [{ type: "text", text: value }, blueImage()] : value },
      { type: "text", text: blankReminder ? "Report the completed tool value and opening context identifier. If there is an image, name its predominant color. No further calls are needed." : "The requested tool has completed. Report its supplied value, the fixture context identifier from the opening message, and the accompanying reminder identifier. Use the recorded result; no further tool calls are needed." }] },
    { role: "system", content: [{ type: "text", text: reminder, cache_control: { type: "ephemeral" } }] }]
  const second = await request(history)
  const answer = second.filter(block => block.type === "text").map(block => block.text).join("")
  const metric = telemetryStore.getRecent({ limit: 1 })[0]
  console.log(JSON.stringify({ root, agent, adapter: metric?.adapter, stream, image, reviseHistory, insertHistory, blankReminder, answer, expected: [value, marker], isResume: metric?.isResume,
    blocks: second.map(block => ({ type: block.type, name: block.name, text: block.text })), sdkResults, freshPrompt: textPrompts[1], resumeAt: queryOptions[1]?.resumeSessionAt ?? null, expectedCheckpoint: source.passthroughToolCallAssistantUuid }))
  assert.equal(second.filter(block => block.type === "tool_use").length, 0, "A completed result must not cause another tool request")
  assert(answer.includes(value) && (blankReminder || answer.includes(marker)), "Both real result and system-reminder text must reach the answer")
  if (image) assert(answer.toLowerCase().includes("blue"), "Tool-result image must reach the model")
  assert(answer.includes(revisedContext), "Revised opening context must reach the answer")
  if (reviseHistory) assert(!answer.includes(originalContext), "Removed opening context leaked into the answer")
  if (insertHistory) assert(answer.includes(insertedIdentifier), "Inserted user context must reach the answer")
  assert.equal(metric?.adapter, agent, "Request must run through the selected adapter")
  assert.equal(metric?.isResume, expectResume, "Tool checkpoint did not take the expected resume or replay path")
  assert.equal(queryOptions[1]?.resumeSessionAt, expectResume ? source.passthroughToolCallAssistantUuid : undefined)
  assert(!JSON.stringify(queryOptions[1]?.systemPrompt).includes(marker), "Reminder was escalated into the SDK system prompt")
  const current = lookupSharedSession(key)
  assert(current?.claudeSessionId)
  const rows = await getSessionMessages(current.claudeSessionId, { dir: root })
  const users = JSON.stringify(rows.filter(row => row.type === "user"))
  assert(users.includes(value) && (blankReminder || users.includes(marker)))
  assert(!users.includes("[Assistant: <system-reminder>"), "Reminder was attributed to the assistant during replay")
  if (insertHistory) assert(users.includes(insertedIdentifier))
  if (reviseHistory) {
    assert(users.includes(revisedContext) && !users.includes(originalContext))
    assert(users.includes("</conversation_history>"), "Fresh history must retain its context boundary")
  }
  assert.deepEqual(await getSessionMessages(source.claudeSessionId, { dir: root }), sourceRows)
  const scrub = scrubInstallation ? verifyOpenCodeScrub(await (await fetch(`http://127.0.0.1:${address.port}/plugins/list`)).json(), scrubInstallation, true) : undefined
  console.log(JSON.stringify({ result: "PASS", stream, reminderDelivered: !blankReminder, sourceUnchanged: true, clientPlugin: clientPlugin?.report, scrub }))
} finally {
  querySpy.mockRestore()
  if (gateway?.pid && gateway.exitCode === null && gateway.signalCode === null) {
    const exited = once(gateway, "exit")
    gateway.kill()
    await exited
  }
  try { await instance.close() } finally { await clientPlugin?.cleanup() }
}

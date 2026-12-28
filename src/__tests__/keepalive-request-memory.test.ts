/**
 * Keepalive tracks a conversation for hours. What it keeps must not lead back
 * to the request it came from: a finished request, with its body, has to be
 * garbage while its session is still tracked. Through the whole server.
 */
import { afterAll, beforeAll, expect, it, mock, setSystemTime } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeRequest, resolveMockSdkSessionId, streamEvent } from "./helpers"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { installSdkMock } from "./sdkMock"

/** The beats that ran. Their options are not kept here: they lead to the request. */
let beats = 0
let sdkSessions = 0

installSdkMock(() => ({
  query: ({ options }: { options: Record<string, any> }) => {
    const beat = options.persistSession === false
    if (beat) beats++
    const session_id = resolveMockSdkSessionId(options, `sdk-${++sdkSessions}`)
    const usage = {
      input_tokens: 3, output_tokens: 1, cache_read_input_tokens: beat ? 20_000 : 0, cache_creation_input_tokens: beat ? 0 : 20_000,
      cache_creation: { ephemeral_1h_input_tokens: beat ? 0 : 20_000, ephemeral_5m_input_tokens: 0 },
    }
    const message = { id: `msg-${sdkSessions}`, type: "message", role: "assistant", model: "claude-sonnet-4-5", usage }
    return (async function* () {
      yield { ...streamEvent({ type: "message_start", message: { ...message, content: [], stop_reason: null } }), session_id }
      yield { type: "assistant", uuid: `uuid-${message.id}`, message: { ...message, content: [{ type: "text", text: "done" }], stop_reason: "end_turn" }, session_id }
      yield { type: "result", subtype: "success", result: "done", session_id, usage }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "oc", instance: { tool: () => {}, registerTool: () => ({}) } }),
  tool: () => ({}),
}), "keepalive-request-memory.test.ts")
installLoggerMock(() => ({ claudeLog: () => {}, withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn() }))
installMcpToolsMock(() => ({ createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }) }))

const { createProxyServer } = await import("../proxy/server")
const { setSessionStoreDir } = await import("../proxy/sessionStore")

const SESSIONS = 8
const COLLECT_WITHIN_MS = 10_000
const MARK = "request-memory-marker "
const originalParse = JSON.parse
const savedKeepalive = process.env.MERIDIAN_CACHE_KEEPALIVE
const parsedBodies: WeakRef<object>[] = []
let sessionDir = ""

beforeAll(() => {
  sessionDir = mkdtempSync(join(tmpdir(), "meridian-keepalive-memory-"))
  setSessionStoreDir(sessionDir)
  process.env.MERIDIAN_CACHE_KEEPALIVE = "1"
  // The server parses the body itself; this is where a test can take hold of the object without keeping it.
  JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
    const value = originalParse(text, reviver)
    if (typeof text === "string" && text.includes(MARK) && value && typeof value === "object") parsedBodies.push(new WeakRef(value))
    return value
  }) as typeof JSON.parse
})
afterAll(() => {
  JSON.parse = originalParse
  setSystemTime()
  setSessionStoreDir(null)
  if (savedKeepalive === undefined) delete process.env.MERIDIAN_CACHE_KEEPALIVE
  else process.env.MERIDIAN_CACHE_KEEPALIVE = savedKeepalive
  rmSync(sessionDir, { recursive: true, force: true })
  mock.restore()
})

type Proxy = ReturnType<typeof createProxyServer>

const nextTurnOfTheLoop = () => new Promise<void>(resolve => setImmediate(resolve))
const alive = (refs: readonly WeakRef<object>[]) => refs.filter(ref => ref.deref() !== undefined).length

/** Sends one request, and returns the only reference that is left of it. */
async function turn(proxy: Proxy, session: string): Promise<WeakRef<object>> {
  const request = new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-opencode-session": session },
    body: JSON.stringify(makeRequest({
      stream: false,
      tools: [{ name: "read", description: "read a file", input_schema: { type: "object", properties: { path: { type: "string" } } } }],
      messages: [{ role: "user", content: MARK + session }],
    })),
  })
  const response = await proxy.app.fetch(request)
  expect(response.status).toBe(200)
  await response.text()
  return new WeakRef(request)
}

it("lets a finished request be collected while its session is kept warm", async () => {
  const proxy = createProxyServer({ port: 0, host: "127.0.0.1", silent: true })
  const start = Date.now()
  const requests: WeakRef<object>[] = []
  for (let i = 0; i < SESSIONS; i++) requests.push(await turn(proxy, `ses_memory_${i}`))
  expect(parsedBodies.length).toBeGreaterThanOrEqual(SESSIONS)

  // The collector scans the stack conservatively, so one may be held by chance.
  const deadline = performance.now() + COLLECT_WITHIN_MS
  let left: { requests: number; bodies: number }
  do {
    // A turn of the event loop lets go of the WeakRefs that were read, and settles what a request does after its answer.
    await nextTurnOfTheLoop()
    Bun.gc(true)
    left = { requests: alive(requests), bodies: alive(parsedBodies) }
  } while ((left.requests > 1 || left.bodies > 1) && performance.now() < deadline)
  expect(left.requests).toBeLessThanOrEqual(1)
  expect(left.bodies).toBeLessThanOrEqual(1)

  // Still tracked: a beat runs.
  while (proxy.getInFlightCount!() > 0) await nextTurnOfTheLoop()
  setSystemTime(new Date(start + 56 * 60_000))
  proxy.tickCacheKeepalive!()
  while (proxy.getInFlightCount!() > 0) await nextTurnOfTheLoop()
  expect(beats).toBe(1)
}, 30_000)

/**
 * Oh My Pi's side calls (the idle recap, composer predictions) carry the
 * conversation's `metadata.user_id` session id and differ only in
 * `X-Claude-Code-Session-Id: <session>:side:<id>`. Served as turns, they
 * resumed the conversation's SDK session and became its newest state, so the
 * request after one no longer continued the conversation. Served as auxiliary
 * requests they leave the conversation's mapping alone: one that only adds
 * user text to a completed turn forks the conversation's session without
 * publishing the fork, anything else replays fresh.
 */

import { describe, it, expect, beforeEach, afterEach, spyOn, setSystemTime } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { assistantMessage, resolveMockSdkSessionId } from "./helpers"

const mockMessages = [assistantMessage([{ type: "text", text: "ok" }])]
/** The fields of a scripted SDK message the mock reads: assistant tool calls. */
type ScriptBlock = { type?: string; id?: string; name?: string; input?: unknown }
type ScriptMessage = { type?: string; message?: { content?: unknown } }
/** Per-query SDK scripts, consumed one per `query()`; empty leaves `mockMessages` in charge. */
let scripts: object[][] = []
const queries: Array<{ resume?: string; fork: boolean; resumeAt?: string; prompt?: unknown; env?: Record<string, string | undefined> }> = []
/** When set, the query with this index reports `started` and waits for `release` before it answers. */
let hold: { index: number; started: () => void; release: Promise<void> } | undefined
/** Resumes of this session id are refused as a transcript that no longer exists. */
let goneSession: string | undefined
let extraUsageOnResume = false

installSdkMock(() => ({
  query: (params: { prompt?: unknown; options?: Record<string, unknown> }) => {
    const options = params.options || {}
    const index = queries.push({
      resume: typeof options.resume === "string" ? options.resume : undefined,
      fork: options.forkSession === true,
      resumeAt: typeof options.resumeSessionAt === "string" ? options.resumeSessionAt : undefined,
      prompt: params.prompt,
      env: options.env as Record<string, string | undefined> | undefined,
    }) - 1
    const sessionId = resolveMockSdkSessionId(options, "omp-side-call-session")
    const held = hold?.index === index ? hold : undefined
    held?.started()
    const script: object[] = scripts.shift() ?? mockMessages
    const hooks = options.hooks as { PreToolUse?: Array<{ hooks: Array<(input: unknown, id: unknown, ctx: unknown) => unknown> }> } | undefined
    const preHook = hooks?.PreToolUse?.[0]?.hooks?.[0]
    return (async function* () {
      if (held) await held.release
      if (goneSession !== undefined && options.resume === goneSession) {
        throw new Error(`No conversation found with session ID: ${goneSession}`)
      }
      if (extraUsageOnResume && typeof options.resume === "string") {
        throw new Error("Out of extra usage")
      }
      for (const msg of script) {
        yield { ...msg, session_id: sessionId }
        // The SDK asks the hook before running each tool the model called.
        const { type, message } = msg as ScriptMessage
        const content = type === "assistant" && Array.isArray(message?.content) ? message.content as ScriptBlock[] : []
        for (const block of content) {
          if (block?.type === "tool_use") {
            await preHook?.({ tool_name: block.name, tool_use_id: block.id, tool_input: block.input }, undefined, { signal: new AbortController().signal })
          }
        }
      }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "proxy-omp-side-call.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

// Imported after the mocks above are installed, which a static import would precede.
const { createProxyServer, clearSessionCache } = await import("../proxy/server")

const SESSION = "omp-main-session"
const metadataFor = (session: string) => ({ user_id: JSON.stringify({ session_id: session }) })
const mainHeaders = { "x-meridian-agent": "pi", "x-claude-code-session-id": SESSION }
const sideHeaders = { "x-meridian-agent": "pi", "x-claude-code-session-id": `${SESSION}:side:15d02de42621c9eb` }

type Message = { role: string; content: unknown }
const turnOf = (session: string) => (...messages: Message[]) => ({
  model: "claude-sonnet-4-5",
  max_tokens: 1024,
  stream: false,
  metadata: metadataFor(session),
  messages,
})
const turn = turnOf(SESSION)

const FIRST = { role: "user", content: "read the config and summarise it" }
const ANSWER = { role: "assistant", content: "ok" }
const RECAP = { role: "user", content: "Summarise where this session stands." }

async function post(app: { fetch: (request: Request) => Response | Promise<Response> }, body: unknown, headers: Record<string, string>) {
  const res = await app.fetch(new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  }))
  expect(res.status).toBe(200)
  if (res.headers.get("content-type")?.includes("text/event-stream")) {
    expect(await res.text()).toContain("event: message_stop")
  } else {
    await res.json()
  }
}

describe("Oh My Pi side calls", () => {
  let errSpy: ReturnType<typeof spyOn>

  beforeEach(async () => {
    queries.length = 0
    scripts = []
    await clearSessionCache()
    errSpy = spyOn(console, "error")
  })

  afterEach(async () => {
    errSpy.mockRestore()
    await clearSessionCache()
  })

  const requestLines = (): string[] => errSpy.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .filter((line: string) => line.includes("[PROXY]") && line.includes("adapter=") && line.includes("msgCount="))

  it("let the conversation's next turn run while a side call's fork is still answering", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    hold = { index: 1, started: started.resolve, release: release.promise }
    try {
      const side = post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
      // The side call's fork is in flight on the session the first turn left.
      await started.promise
      await post(app, turn(FIRST, ANSWER, { role: "user", content: "now update the changelog" }), mainHeaders)
      release.resolve()
      await side
    } finally {
      release.resolve()
      hold = undefined
    }
    const lines = requestLines()
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain("auxiliary=fork")
    expect(lines[2]).toContain("lineage=continuation")
    expect(queries[2]?.resume).toBe(queries[1]?.resume)
  })

  it("fork the conversation's session after a completed turn without publishing the fork", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    // The idle recap: the whole conversation plus the recap prompt.
    await post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
    await post(app, turn(FIRST, ANSWER, { role: "user", content: "now update the changelog" }), mainHeaders)

    const lines = requestLines()
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain("lineage=continuation")
    expect(lines[1]).toContain("auxiliary=fork")
    expect(lines[2]).toContain("lineage=continuation")
    expect(lines[2]).not.toContain("diverged=")
    expect(lines[2]).not.toContain("auxiliary=")
    // The side call resumed the session the first turn left, as a fork; the
    // next real turn resumed that same session, not the side call's fork.
    const source = queries[1]?.resume
    expect(typeof source).toBe("string")
    expect(queries[1]?.fork).toBe(true)
    expect(queries[2]?.resume).toBe(source)
    // A warm fork writes only its own tail, at the 5-minute rate.
    expect(queries[1]?.env?.FORCE_PROMPT_CACHING_5M).toBe("1")
  })

  it("fork a side call over a conversation idle past the one-hour cache at the default cache tier", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    // The conversation's one-hour cache has expired: the fork writes the whole
    // history again, and the next turn must be able to read that entry.
    setSystemTime(new Date(Date.now() + 61 * 60_000))
    try {
      await post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
      await post(app, turn(FIRST, ANSWER, { role: "user", content: "now update the changelog" }), mainHeaders)
    } finally {
      setSystemTime()
    }

    const lines = requestLines()
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain("auxiliary=fork:cold")
    expect(queries[1]?.fork).toBe(true)
    expect(queries[1]?.env?.FORCE_PROMPT_CACHING_5M).toBeUndefined()
    expect(lines[2]).toContain("lineage=continuation")
    expect(queries[2]?.resume).toBe(queries[1]?.resume)
  })

  it("keep the 5-minute pin for a cold side call that asks for it, or whose fork falls back to a fresh replay", async () => {
    const delay = process.env.MERIDIAN_BUSY_RETRY_DELAY_MS
    process.env.MERIDIAN_BUSY_RETRY_DELAY_MS = "0"
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    setSystemTime(new Date(Date.now() + 61 * 60_000))
    try {
      await post(app, turn(FIRST, ANSWER, RECAP), { ...sideHeaders, "x-meridian-cache-ttl": "5m" })
      expect(queries[1]?.fork).toBe(true)
      expect(queries[1]?.env?.FORCE_PROMPT_CACHING_5M).toBe("1")
      // The fork's source is gone: the side call replays fresh, a transcript
      // no turn of the conversation reads, at the 5-minute rate.
      goneSession = queries[1]?.resume
      queries.length = 0
      await post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
      expect(queries[0]?.resume).toBe(goneSession)
      expect(queries[0]?.env?.FORCE_PROMPT_CACHING_5M).toBeUndefined()
      expect(queries.at(-1)?.resume).toBeUndefined()
      expect(queries.at(-1)?.env?.FORCE_PROMPT_CACHING_5M).toBe("1")
    } finally {
      setSystemTime()
      goneSession = undefined
      if (delay === undefined) delete process.env.MERIDIAN_BUSY_RETRY_DELAY_MS
      else process.env.MERIDIAN_BUSY_RETRY_DELAY_MS = delay
    }
  })

  it.each([["JSON", false], ["SSE", true]] as const)("restore the 5-minute pin after a cold fork receives an Extra Usage refusal (%s)", async (_transport, stream) => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    setSystemTime(new Date(Date.now() + 61 * 60_000))
    extraUsageOnResume = true
    try {
      await post(app, { ...turn(FIRST, ANSWER, RECAP), stream }, sideHeaders)
    } finally {
      extraUsageOnResume = false
      setSystemTime()
    }

    const [, fork, replay] = queries
    expect(queries).toHaveLength(3)
    expect(fork?.fork).toBe(true)
    expect(fork?.resume).toBeDefined()
    expect(fork?.env?.FORCE_PROMPT_CACHING_5M).toBeUndefined()
    expect(replay?.resume).toBeUndefined()
    expect(replay?.env?.FORCE_PROMPT_CACHING_5M).toBe("1")
  })

  it("fork under a session key an extension suffixed", async () => {
    const rotated = turnOf(`${SESSION}~rmwj21284`)
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, rotated(FIRST), mainHeaders)
    await post(app, rotated(FIRST, ANSWER, RECAP), sideHeaders)
    const lines = requestLines()
    expect(lines).toHaveLength(2)
    expect(typeof queries[1]?.resume).toBe("string")
    expect(queries[1]?.fork).toBe(true)
    expect(lines[1]).toContain("auxiliary=fork")
  })

  it("fork a side call whose history leaves out a reminder the conversation's turns carry", async () => {
    // A production side call lacked a reminder-only block the conversation's
    // turns carried: `user[text,text]` in the turns, `user[text]` in the side
    // call. Meridian realigns that as a regrouped history.
    const reminded = { role: "user", content: [{ type: "text", text: FIRST.content }, { type: "text", text: "<system-reminder>todo: 2 open</system-reminder>" }] }
    const plain = { role: "user", content: [{ type: "text", text: FIRST.content }] }
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(reminded), mainHeaders)
    await post(app, turn(plain, ANSWER, RECAP), sideHeaders)
    await post(app, turn(reminded, ANSWER, { role: "user", content: "now update the changelog" }), mainHeaders)

    const lines = requestLines()
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain("lineage=continuation")
    expect(lines[1]).toContain("auxiliary=fork")
    expect(errSpy.mock.calls.some((call: unknown[]) => String(call[0]).includes("Regrouped user messages"))).toBe(true)
    const source = queries[1]?.resume
    expect(typeof source).toBe("string")
    expect(queries[1]?.fork).toBe(true)
    // The fork published nothing: the turn after it continues the same session.
    expect(lines[2]).toContain("lineage=continuation")
    expect(queries[2]?.resume).toBe(source)
  })

  it("fork a regrouped side call from its own positions, sending only what follows the stored session", async () => {
    // The turn sends one user message; the side call splits it in two, so
    // every later message sits one position further in the side call.
    const whole = { role: "user", content: [{ type: "text", text: "read the config" }, { type: "text", text: "and the lockfile" }] }
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(whole), mainHeaders)
    const split = [{ role: "user", content: [{ type: "text", text: "read the config" }] }, { role: "user", content: [{ type: "text", text: "and the lockfile" }] }]
    await post(app, turn(...split, ANSWER, RECAP), sideHeaders)

    const lines = requestLines()
    expect(lines[1]).toContain("auxiliary=fork")
    expect(queries[1]?.fork).toBe(true)
    // Only the side prompt: neither half of the stored first message again.
    const sent = await promptText(queries[1]?.prompt)
    expect(sent).toContain("Summarise where this session stands.")
    expect(sent).not.toContain("lockfile")
    expect(sent).not.toContain("read the config")

    const next = { role: "user", content: "next prompt" }
    const streaming = { role: "assistant", content: [{ type: "tool_use", id: "t9", name: "read", input: {} }] }
    const placeholder = { role: "user", content: [{ type: "tool_result", tool_use_id: "t9", content: "temporary side-call placeholder" }] }
    await post(app, turn(...split, ANSWER, next, streaming, placeholder, RECAP), sideHeaders)
    expect(requestLines()[2]).toContain("auxiliary=fork:in-flight")
    expect(queries[2]?.resume).toBe(queries[1]?.resume)
    const inFlight = await promptText(queries[2]?.prompt)
    expect(inFlight).toContain("next prompt")
    expect(inFlight).toContain("Summarise where this session stands.")
    expect(inFlight).not.toContain("lockfile")
    expect(inFlight).not.toContain("temporary side-call placeholder")
  })

  it("replay a side call fresh, without evicting the mapping, when its fork's source is gone", async () => {
    const delay = process.env.MERIDIAN_BUSY_RETRY_DELAY_MS
    process.env.MERIDIAN_BUSY_RETRY_DELAY_MS = "0"
    try {
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
      await post(app, turn(FIRST), mainHeaders)
      // The first query's session id is what the mapping names.
      const lookup = queries.length
      await post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
      const source = queries[lookup]?.resume
      expect(typeof source).toBe("string")
      goneSession = source
      queries.length = 0
      await post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
      goneSession = undefined
      // Every resume was refused, then one fresh replay answered.
      expect(queries.at(-1)?.resume).toBeUndefined()
      expect(queries.slice(0, -1).every(query => query.resume === source)).toBe(true)
      expect(errSpy.mock.calls.some((call: unknown[]) => String(call[0]).includes("session unusable (unresumable), replaying as fresh session"))).toBe(true)
      // The mapping still names the source: the next real turn resumes it.
      queries.length = 0
      await post(app, turn(FIRST, ANSWER, { role: "user", content: "now update the changelog" }), mainHeaders)
      expect(queries[0]?.resume).toBe(source)
    } finally {
      goneSession = undefined
      if (delay === undefined) delete process.env.MERIDIAN_BUSY_RETRY_DELAY_MS
      else process.env.MERIDIAN_BUSY_RETRY_DELAY_MS = delay
    }
  })

  const promptText = async (prompt: unknown): Promise<string> => {
    if (typeof prompt === "string") return prompt
    const messages: unknown[] = []
    for await (const message of prompt as AsyncIterable<unknown>) messages.push(message)
    return JSON.stringify(messages)
  }

  it("fork a side call sent while the next turn streams, without the reply in flight", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    // A `/btw` sent while the next turn streams: that turn's prompt, the reply
    // streamed so far (a tool call omp filled in a result for), then the side
    // call's prompt.
    const next = { role: "user", content: "and the tests?" }
    const streaming = { role: "assistant", content: [{ type: "text", text: "running them" }, { type: "tool_use", id: "t9", name: "bash", input: {} }] }
    const filled = { role: "user", content: [{ type: "tool_result", tool_use_id: "t9", content: "No result provided", is_error: true }] }
    await post(app, turn(FIRST, ANSWER, next, streaming, filled, RECAP), sideHeaders)
    await post(app, turn(FIRST, ANSWER, next), mainHeaders)

    const lines = requestLines()
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain("lineage=continuation")
    expect(lines[1]).toContain("auxiliary=fork:in-flight")
    const source = queries[1]?.resume
    expect(typeof source).toBe("string")
    expect(queries[1]?.fork).toBe(true)
    // An in-flight fork resumes the stored session's end, not a checkpoint.
    expect(queries[1]?.resumeAt).toBeUndefined()
    // The fork gets the turn's prompt and the side prompt; the partial reply
    // never reached the session, so it is not handed to the model as history.
    const sent = await promptText(queries[1]?.prompt)
    expect(sent).toContain("and the tests?")
    expect(sent).toContain("Summarise where this session stands.")
    expect(sent).not.toContain("running them")
    expect(sent).not.toContain("t9")
    expect(lines[2]).toContain("lineage=continuation")
    expect(queries[2]?.resume).toBe(source)
  })

  it.each([true, false])("handles an auxiliary checkpoint when side-call passthrough is %s", async (sidePassthrough) => {
    const key = "omp-checkpoint-test"
    const savedInstances = process.env.MERIDIAN_ADAPTER_INSTANCES
    const setPassthrough = (passthrough: boolean) => {
      process.env.MERIDIAN_ADAPTER_INSTANCES = JSON.stringify({ [key]: { base: "pi", passthrough } })
    }
    const main = { ...mainHeaders, "x-meridian-agent": key }
    const side = { ...sideHeaders, "x-meridian-agent": key }
    setPassthrough(true)
    try {
      const tools = [{ name: "read", description: "Read a file", input_schema: { type: "object", properties: {} } }]
      const withTools = (...messages: Message[]) => ({ ...turn(...messages), tools })
      const toolTurn = assistantMessage([{ type: "tool_use", id: "t1", name: "read", input: {} }])
      const call = { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] }
      scripts = [[toolTurn, {
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "forwarded to client", is_error: true }] },
        parent_tool_use_id: null,
        uuid: crypto.randomUUID(),
      }, { type: "result", subtype: "success", is_error: false }]]
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
      await post(app, withTools(FIRST), main)
      // A completion probe while the tool runs: omp fills in a result for the
      // running call, then sends the probe's prompt.
      const running = { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "No result provided", is_error: true }] }
      setPassthrough(sidePassthrough)
      await post(app, withTools(FIRST, call, running, RECAP), side)
      setPassthrough(true)
      // The tool finishes; the real result continues the conversation.
      const finished = { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "42 lines" }] }
      await post(app, withTools(FIRST, call, finished), main)

      const lines = requestLines()
      expect(lines).toHaveLength(3)
      if (sidePassthrough) {
        expect(lines[1]).toContain("auxiliary=fork:checkpoint")
        expect(queries[1]?.fork).toBe(true)
        expect(queries[1]?.resumeAt).toBe(toolTurn.uuid)
        expect(queries[2]?.resume).toBe(queries[1]?.resume)
      } else {
        expect(lines[1]).toContain("auxiliary=replay:checkpoint-delta")
        expect(queries[1]?.resume).toBeUndefined()
      }
      // The fork never published, so the real result resumes the same checkpoint.
      expect(lines[2]).toContain("lineage=continuation")
      expect(queries[2]?.resumeAt).toBe(toolTurn.uuid)
      expect(await promptText(queries[2]?.prompt)).toContain("42 lines")
    } finally {
      if (savedInstances === undefined) delete process.env.MERIDIAN_ADAPTER_INSTANCES
      else process.env.MERIDIAN_ADAPTER_INSTANCES = savedInstances
    }
  })

  it("replay fresh when a structured fork would drop a system note", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    // The turn in flight carries an image, so the fork would resume with
    // structured input, which sends only user messages: the note before the
    // side prompt would be lost.
    const next = { role: "user", content: [{ type: "text", text: "what is this?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }] }
    const note = { role: "system", content: "The user switched to plan mode." }
    await post(app, turn(FIRST, ANSWER, next, { role: "assistant", content: "It is" }, note, RECAP), sideHeaders)

    const lines = requestLines()
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain("auxiliary=replay:structured-system-note")
    expect(queries[1]?.resume).toBeUndefined()
  })

  it("replay fresh when the conversation has no stored session", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST, ANSWER, RECAP), sideHeaders)
    const lines = requestLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("diverged=independent-request:auxiliary-request auxiliary=replay:lineage-diverged:not-found")
    expect(queries[0]?.resume).toBeUndefined()
  })

  it("keep a side call of another conversation a turn of this one", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    await post(app, turn(FIRST), mainHeaders)
    await post(app, turn(FIRST, ANSWER, { role: "user", content: "go on" }), {
      ...mainHeaders,
      "x-claude-code-session-id": "another-session:side:1",
    })
    const lines = requestLines()
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain("lineage=continuation")
    expect(lines[1]).not.toContain("auxiliary")
  })
})

/**
 * Mid-conversation tool changes (beta `inline-tools-2026-09-15`) — full HTTP
 * layer through the mocked Agent SDK.
 *
 * Verifies:
 * - `tool_addition` registers the new MCP tool and delivers a `tool_use` call.
 * - `tool_removal` removes one tool or ALL tools on a continued session without
 *   resurrecting cached session tools (whether `tools` is supplied, empty, or omitted).
 * - Omitting `body.tools` on a resumed session with a `tool_addition` preserves
 *   cached pre-existing tools and folds the new tool on top.
 * - Malformed `tool_addition`/`tool_removal` blocks and blocks inside `user` /
 *   `assistant` messages are ignored cleanly.
 * - Compatibility with opt-in `toolResultLimits` (#1596) and `compactionNote` (#1597).
 */
import { describe, it, expect, beforeEach, afterEach, afterAll } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { assistantMessage, makeRequest, resolveMockSdkSessionId } from "./helpers"

let mockMessages: any[] = []
let capturedQueries: any[] = []

installSdkMock(() => ({
  query: (params: any) => {
    capturedQueries.push(params)
    const preHook = params?.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
    const sessionId = resolveMockSdkSessionId(params?.options, "tool-changes-session")
    return (async function* () {
      let sawDeny = false
      let sawResult = false
      for (const msg of mockMessages) {
        const delivered = { ...msg, session_id: sessionId }
        if (delivered.type === "user" && delivered.message?.content?.some((b: any) => b?.type === "tool_result")) sawDeny = true
        if (delivered.type === "result") sawResult = true
        yield delivered
        if (preHook && delivered.type === "assistant" && Array.isArray(delivered.message?.content)) {
          for (const block of delivered.message.content) {
            if (block?.type !== "tool_use") continue
            void Promise.resolve(preHook({
              tool_name: block.name,
              tool_use_id: block.id,
              tool_input: block.input,
            }, undefined, { signal: new AbortController().signal }))
          }
        }
      }
      if (sawDeny && !sawResult) yield { type: "result", subtype: "success", is_error: false, session_id: sessionId }
    })()
  },
  createSdkMcpServer: (opts: any) => ({
    type: "sdk",
    name: opts?.name ?? "oc",
    tools: opts?.tools ?? [],
    instance: { tool: () => {}, registerTool: () => ({}) },
  }),
  tool: (name: string, description: string, schema: unknown, handler: unknown) => ({
    name,
    description,
    schema,
    handler,
  }),
}), "proxy-tool-changes.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: { tool: () => {}, registerTool: () => ({}) } }),
}))

const { createProxyServer } = await import("../proxy/server")
const { clearSessionCache } = await import("../proxy/session/cache")
const { setSessionStoreDir } = await import("../proxy/sessionStore")
const { COMPACTION_HEADER, COMPACTION_TRIGGER_HEADER } = await import("../proxy/compactionNote")

const TEST_SESSION_DIR = mkdtempSync(join(tmpdir(), "meridian-tool-changes-"))

const makeTool = (name: string) => ({
  name,
  description: `Tool ${name}`,
  input_schema: { type: "object", properties: { value: { type: "string" } } },
})

const READ = makeTool("read")
const BASH = makeTool("bash")
const LOTS_RUN = makeTool("mcp__lotsman__run")

const addBlock = (definition: unknown) => ({
  type: "tool_addition",
  tool: { type: "tool_definition", definition },
})

const removeBlock = (name: string) => ({
  type: "tool_removal",
  tool: { type: "tool_reference", name },
})

function registeredToolNames(queryParams: any): string[] {
  const oc = queryParams?.options?.mcpServers?.oc
  if (!oc) return []
  return Array.isArray(oc.tools) ? oc.tools.map((t: { name: string }) => t.name) : []
}

async function postMessages(app: any, sessionId: string, body: Record<string, unknown>) {
  return app.fetch(new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-opencode-session": sessionId,
      "user-agent": "opencode/1.0.0",
    },
    body: JSON.stringify(makeRequest({ stream: false, ...body })),
  }))
}

const ENV_KEYS = [
  "MERIDIAN_PASSTHROUGH",
  "MERIDIAN_MAX_TOOL_RESULT_BYTES",
  "MERIDIAN_TOOL_RESULT_NOTE",
  "MERIDIAN_COMPACTION_NOTE",
] as const

describe("mid-conversation tool changes HTTP integration", () => {
  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(async () => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key]
    process.env.MERIDIAN_PASSTHROUGH = "1"
    delete process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES
    delete process.env.MERIDIAN_TOOL_RESULT_NOTE
    delete process.env.MERIDIAN_COMPACTION_NOTE
    setSessionStoreDir(TEST_SESSION_DIR)
    await clearSessionCache()
    capturedQueries = []
    mockMessages = [assistantMessage([{ type: "text", text: "ok" }])]
  })

  afterEach(async () => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] !== undefined) process.env[key] = savedEnv[key]
      else delete process.env[key]
    }
    await clearSessionCache()
  })

  afterAll(() => {
    rmSync(TEST_SESSION_DIR, { recursive: true, force: true })
  })

  it("registers a mid-conversation tool_addition and forwards a tool_use call for it", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `add-call-${randomUUID()}`

    const turn1 = await postMessages(app, session, {
      tools: [READ],
      messages: [{ role: "user", content: "start" }],
    })
    expect(turn1.status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["read"])

    const toolCallMsg = assistantMessage([
      { type: "tool_use", id: "toolu_lotsman_1", name: "mcp__oc__mcp__lotsman__run", input: { value: "status" } },
    ])
    toolCallMsg.message.stop_reason = "tool_use"
    mockMessages = [toolCallMsg]

    const turn2 = await postMessages(app, session, {
      tools: [READ],
      messages: [
        { role: "user", content: "start" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [addBlock(LOTS_RUN)] },
        { role: "user", content: "run lotsman" },
      ],
    })
    expect(turn2.status).toBe(200)
    expect(registeredToolNames(capturedQueries[1])).toEqual(["mcp__lotsman__run", "read"])
    const payload = await turn2.json()
    const toolUse = payload.content.find((b: any) => b.type === "tool_use")
    expect(toolUse).toBeDefined()
    expect(toolUse.name).toBe("mcp__lotsman__run")
    expect(toolUse.input).toEqual({ value: "status" })
  })

  it("removes one tool and removes ALL tools without resurrecting cached session tools", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `remove-all-${randomUUID()}`

    // Turn 1 seeds sessionToolCache with [read, bash].
    expect((await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [{ role: "user", content: "init" }],
    })).status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["bash", "read"])

    // Turn 2 removes one tool -> only bash remains.
    expect((await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [
        { role: "user", content: "init" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [removeBlock("read")] },
        { role: "user", content: "remove read" },
      ],
    })).status).toBe(200)
    expect(registeredToolNames(capturedQueries[1])).toEqual(["bash"])

    // Turn 3 removes all remaining tools (with tools supplied) -> none registered.
    expect((await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [
        { role: "user", content: "init" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [removeBlock("read")] },
        { role: "user", content: "remove read" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [removeBlock("bash")] },
        { role: "user", content: "remove bash" },
      ],
    })).status).toBe(200)
    expect(registeredToolNames(capturedQueries[2])).toEqual([])
    expect(capturedQueries[2]?.options?.mcpServers?.oc).toBeUndefined()
  })

  it("does not resurrect cached tools when tools is omitted and tool_removal clears all of them", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `omitted-remove-all-${randomUUID()}`

    expect((await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [{ role: "user", content: "init" }],
    })).status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["bash", "read"])

    // Omit `tools` completely on continued turn, removing both cached tools.
    const bodyWithoutTools = makeRequest({
      stream: false,
      messages: [
        { role: "user", content: "init" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [removeBlock("read"), removeBlock("bash")] },
        { role: "user", content: "drop everything" },
      ],
    })
    delete (bodyWithoutTools as Record<string, unknown>).tools

    const turn2 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-opencode-session": session,
        "user-agent": "opencode/1.0.0",
      },
      body: JSON.stringify(bodyWithoutTools),
    }))
    expect(turn2.status).toBe(200)
    expect(registeredToolNames(capturedQueries[1])).toEqual([])
    expect(capturedQueries[1]?.options?.mcpServers?.oc).toBeUndefined()
  })

  it("does not resurrect cached tools when tools is [] and tool_removal clears all of them", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `empty-remove-all-${randomUUID()}`

    expect((await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [{ role: "user", content: "init" }],
    })).status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["bash", "read"])

    const turn2 = await postMessages(app, session, {
      tools: [],
      messages: [
        { role: "user", content: "init" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [removeBlock("read"), removeBlock("bash")] },
        { role: "user", content: "drop everything" },
      ],
    })
    expect(turn2.status).toBe(200)
    expect(registeredToolNames(capturedQueries[1])).toEqual([])
    expect(capturedQueries[1]?.options?.mcpServers?.oc).toBeUndefined()
  })

  it("preserves cached pre-existing tools when body.tools is omitted and tool_addition adds a tool", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `omitted-add-${randomUUID()}`

    expect((await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [{ role: "user", content: "init" }],
    })).status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["bash", "read"])

    const bodyWithoutTools = makeRequest({
      stream: false,
      messages: [
        { role: "user", content: "init" },
        { role: "assistant", content: "ok" },
        { role: "system", content: [addBlock(LOTS_RUN)] },
        { role: "user", content: "add lotsman" },
      ],
    })
    delete (bodyWithoutTools as Record<string, unknown>).tools

    const turn2 = await app.fetch(new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-opencode-session": session,
        "user-agent": "opencode/1.0.0",
      },
      body: JSON.stringify(bodyWithoutTools),
    }))
    expect(turn2.status).toBe(200)
    expect(capturedQueries[1]?.options?.resume).toBeDefined()
    expect(registeredToolNames(capturedQueries[1])).toEqual(["bash", "mcp__lotsman__run", "read"])
  })

  it("ignores malformed blocks and untrusted tool-change blocks in user/assistant messages", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `ignore-malformed-${randomUUID()}`

    const res = await postMessages(app, session, {
      tools: [READ, BASH],
      messages: [
        { role: "user", content: [
          { type: "text", text: "hi" },
          addBlock(LOTS_RUN),
          removeBlock("read"),
        ] },
        { role: "assistant", content: [
          { type: "text", text: "ok" },
          addBlock(makeTool("assistant_injected")),
          removeBlock("bash"),
        ] },
        { role: "system", content: [
          { type: "tool_addition", tool: { type: "tool_reference", definition: LOTS_RUN } },
          { type: "tool_addition", tool: LOTS_RUN },
          { type: "tool_addition", tool: { type: "tool_definition", definition: { name: "bad_schema", input_schema: { type: "string" } } } },
          { type: "tool_removal", name: "read" },
          { type: "tool_removal", tool: { name: "bash" } },
          { type: "tool_removal", tool: { type: "tool_definition", name: "read" } },
        ] },
        { role: "user", content: "continue" },
      ],
    })
    expect(res.status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["bash", "read"])
  })

  it("works cleanly alongside opt-in toolResultLimits and compactionNote", async () => {
    process.env.MERIDIAN_MAX_TOOL_RESULT_BYTES = "256"
    process.env.MERIDIAN_TOOL_RESULT_NOTE = "1"
    process.env.MERIDIAN_COMPACTION_NOTE = "1"

    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const session = `limits-compaction-${randomUUID()}`
    const oversized = "X".repeat(2000)

    mockMessages = [
      {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: { trigger: "auto", pre_tokens: 120000, post_tokens: 30000 },
        uuid: randomUUID(),
      },
      assistantMessage([{ type: "text", text: "Done." }]),
    ]

    const res = await postMessages(app, session, {
      tools: [READ],
      messages: [
        { role: "user", content: "run read" },
        { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "read", input: { value: "a" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: oversized }] },
        { role: "system", content: [addBlock(LOTS_RUN)] },
        { role: "user", content: "summarize" },
      ],
    })
    expect(res.status).toBe(200)
    expect(registeredToolNames(capturedQueries[0])).toEqual(["mcp__lotsman__run", "read"])
    expect(res.headers.get("x-meridian-tool-results-withheld")).toBe("1")
    expect(res.headers.get(COMPACTION_HEADER)).toBe("1")
    expect(res.headers.get(COMPACTION_TRIGGER_HEADER)).toBe("auto")
    const payload = await res.json()
    const text = payload.content.find((b: any) => b.type === "text")?.text ?? ""
    expect(text).toContain("[meridian] Claude Code compacted")
    expect(text).toContain("[meridian] Withheld 1 tool result")
    expect(text).toContain("Done.")
  })
})

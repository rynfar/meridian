/**
 * HTTP integration tests for issue #1450: Pi `fork-side-call` requests honor
 * their parent conversation's active `[1m]` rate-limit pause on the same
 * profile, without leaking across unrelated conversations or profiles, and
 * without recording side-call limits against the parent.
 *
 * Uses the real model mapping and extended-context bench implementation from
 * `src/proxy/models.ts` and real header shaping from `plugin/pi/headers.ts`.
 */

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeEach, describe, expect, it } from "bun:test"
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript"
import { installModelsMock, syntheticClaudeBoundary } from "./modelsMock"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import type { HumanTurnSession } from "../../plugin/pi/headers"
import { resolveMockSdkSessionId } from "./helpers"

let queryModels: string[] = []
let rateLimitFirst1m = false

installSdkMock(() => ({
  query: (opts: any) => {
    const model = String(opts.options?.model ?? "")
    queryModels.push(model)
    return (async function* () {
      if (rateLimitFirst1m && model.endsWith("[1m]")) {
        throw new Error("429 rate limit exceeded")
      }
      yield {
        type: "assistant",
        uuid: "test-uuid",
        message: {
          id: "msg-1",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: "ok" }],
          model,
          stop_reason: "end_turn",
          usage: { input_tokens: 5, output_tokens: 2 },
        },
        session_id: resolveMockSdkSessionId(opts.options, `sdk-${queryModels.length}`),
      }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: { registerTool: () => {} } }),
  tool: () => ({}),
}), "pi-side-call-1m-pause.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: any, fn: any) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

// Keep real mapModelToClaudeModel, recordExtendedContextRateLimited, and
// isExtendedContextKnownUnavailable; only stub executable/auth lookup.
installModelsMock(() => syntheticClaudeBoundary)

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const {
  isExtendedContextKnownUnavailable,
  recordExtendedContextRateLimited,
  resetExtendedContextUnavailable,
} = await import("../proxy/models")
const { requestOptions } = await import("../../plugin/pi/headers")

const tempDir = mkdtempSync(join(tmpdir(), "meridian-pi-1m-pause-"))
const profiles = [
  { id: "work", claudeConfigDir: join(tempDir, "work") },
  { id: "personal", claudeConfigDir: join(tempDir, "personal") },
]

function makeApp() {
  const { app } = createProxyServer({ port: 0, host: "127.0.0.1", profiles, defaultProfile: "work" })
  return app
}

async function postOpus(app: ReturnType<typeof makeApp>, headers: Record<string, string>) {
  queryModels = []
  const res = await app.fetch(new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({
      model: "claude-opus-4-6",
      max_tokens: 16,
      stream: false,
      messages: [{ role: "user", content: "compact this" }],
    }),
  }))
  expect(res.status).toBe(200)
  return [...queryModels]
}

function extensionHeaders(parentId: string, requestSessionId: string): Record<string, string> {
  const session: HumanTurnSession = {
    getSessionId: () => parentId,
    getHeader: () => ({}),
    getBranch: () => [],
  }
  const shaped = requestOptions(normalizeContext({ messages: [] }), { sessionId: requestSessionId }, { session }, Buffer.alloc(0)).headers ?? {}
  const result: Record<string, string> = {}
  for (const [k, v] of Object.entries(shaped)) if (v !== null) result[k] = v
  return result
}

describe("Pi fork-side-call [1m] rate-limit pause (#1450)", () => {
  beforeEach(async () => {
    await clearSessionCache()
    resetExtendedContextUnavailable()
    queryModels = []
    rateLimitFirst1m = false
  })

  afterAll(() => {
    resetExtendedContextUnavailable()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it("skips the refused [1m] attempt on a Pi side call whose parent is paused", async () => {
    const app = makeApp()
    rateLimitFirst1m = true

    // Primary conversation hits [1m] rate limit on `work`, falls back to `opus`,
    // and records the session-scoped bench.
    const primaryAttempts = await postOpus(app, {
      ...extensionHeaders("parent-a", "parent-a"),
      "x-meridian-profile": "work",
    })
    expect(primaryAttempts).toEqual(["opus[1m]", "opus"])
    expect(isExtendedContextKnownUnavailable("work", "parent-a")).toBe(true)

    // Side call shaped by the Pi extension with a fresh session ID goes straight
    // to `opus` with zero refused [1m] attempts.
    const sideAttempts = await postOpus(app, {
      ...extensionHeaders("parent-a", "side-a-1"),
      "x-meridian-profile": "work",
    })
    expect(sideAttempts).toEqual(["opus"])
  })

  it("does not leak the pause to unrelated conversations or other profiles", async () => {
    const app = makeApp()
    recordExtendedContextRateLimited("work", Date.now() + 60_000, "parent-a")

    // Unrelated conversation's side call on the same profile keeps [1m].
    const otherParentSide = await postOpus(app, {
      ...extensionHeaders("parent-b", "side-b-1"),
      "x-meridian-profile": "work",
    })
    expect(otherParentSide).toEqual(["opus[1m]"])

    // Same parent session ID on a different profile keeps [1m].
    const otherProfileSide = await postOpus(app, {
      ...extensionHeaders("parent-a", "side-a-personal"),
      "x-meridian-profile": "personal",
    })
    expect(otherProfileSide).toEqual(["opus[1m]"])

    // Non-fork-side-call request carrying x-parent-session-id ignores it.
    const nonSideCall = await postOpus(app, {
      "x-meridian-agent": "pi",
      "x-meridian-profile": "work",
      "x-session-affinity": "other-session",
      "x-meridian-source": "fork-memory-extract",
      "x-parent-session-id": "parent-a",
    })
    expect(nonSideCall).toEqual(["opus[1m]"])
  })

  it("does not bench the parent conversation when a side call hits the rate limit", async () => {
    const app = makeApp()
    rateLimitFirst1m = true

    const sideAttempts = await postOpus(app, {
      ...extensionHeaders("parent-c", "side-c-1"),
      "x-meridian-profile": "work",
    })
    expect(sideAttempts).toEqual(["opus[1m]", "opus"])
    expect(isExtendedContextKnownUnavailable("work", "side-c-1")).toBe(true)
    expect(isExtendedContextKnownUnavailable("work", "parent-c")).toBe(false)

    // Parent remains unbenched (tries [1m] rather than being downgraded by the side call).
    rateLimitFirst1m = false
    const parentAttempts = await postOpus(app, {
      ...extensionHeaders("parent-c", "parent-c"),
      "x-meridian-profile": "work",
    })
    expect(parentAttempts).toEqual(["opus[1m]"])
  })
})

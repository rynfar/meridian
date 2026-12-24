/**
 * Explicit model-id pinning — #631.
 *
 * All sonnet/opus/haiku/fable-family requests collapse to SDK tier aliases
 * resolved by ANTHROPIC_DEFAULT_{TIER}_MODEL pins. Before this fix the pins
 * were canonical-only, so an explicit `claude-sonnet-5` silently resolved to
 * the canonical sonnet (4.6) — and `claude-opus-4-7` to 4.8. A proxy must
 * never substitute models: fully-versioned ids now pin their tier for that
 * request, and the bare aliases mean "the current model of that tier".
 */

import { describe, it, expect, mock, beforeEach } from "bun:test"

import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
// ---------- unit: explicitModelPin + canonical bump ----------

const { explicitModelPin, CANONICAL_FABLE_MODEL, CANONICAL_SONNET_MODEL, CANONICAL_OPUS_MODEL } = await import("../proxy/models")

describe("explicitModelPin (#631)", () => {
  it("pins fully-versioned sonnet ids", () => {
    expect(explicitModelPin("claude-sonnet-5-5")).toEqual({ ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-sonnet-5")).toEqual({ ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-sonnet-4-6")).toEqual({ ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-4-6", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
  })

  it("pins fully-versioned opus and date-suffixed haiku ids", () => {
    expect(explicitModelPin("claude-opus-5-6")).toEqual({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-6", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-opus-5-6[1m]")).toEqual({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-6", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-opus-5-5[1m]")).toEqual({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-opus-5")).toEqual({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-opus-4-7")).toEqual({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-4-7", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-haiku-4-5-20251001")).toEqual({ ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-4-5-20251001", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
  })

  it("routes mythos ids through the fable tier pin", () => {
    expect(explicitModelPin("claude-mythos-5")).toEqual({ ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-mythos-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-fable-5-2[1m]")).toEqual({ ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-fable-5-2", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-mythos-5-2")).toEqual({ ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-mythos-5-2", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-fable-5-1")).toEqual({ ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-fable-5-1", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-fable-5")).toEqual({ ANTHROPIC_DEFAULT_FABLE_MODEL: "claude-fable-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
  })

  it("strips the [1m] context suffix before pinning", () => {
    expect(explicitModelPin("claude-sonnet-5-6[1m]")).toEqual({ ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-6", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-sonnet-5-5[1m]")).toEqual({ ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
    expect(explicitModelPin("claude-sonnet-5[1m]")).toEqual({ ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1" })
  })

  it("leaves bare aliases and family names on the canonical pins", () => {
    expect(explicitModelPin("sonnet")).toBeUndefined()
    expect(explicitModelPin("sonnet[1m]")).toBeUndefined()
    expect(explicitModelPin("opus")).toBeUndefined()
    expect(explicitModelPin("opus[1m]")).toBeUndefined()
    expect(explicitModelPin("claude-opus")).toBeUndefined()
    expect(explicitModelPin("claude-sonnet")).toBeUndefined()
    expect(explicitModelPin("gpt-4o")).toBeUndefined()
    expect(explicitModelPin("")).toBeUndefined()
  })
})

describe("canonical sonnet pin (#631)", () => {
  it("bare sonnet means the current Sonnet", () => {
    expect(CANONICAL_SONNET_MODEL).toBe("claude-sonnet-5-5")
  })
})

describe("canonical opus pin", () => {
  it("bare opus means the current Opus", () => {
    expect(CANONICAL_OPUS_MODEL).toBe("claude-opus-5-5")
  })
})

describe("canonical fable pin", () => {
  it("bare fable means the current Fable", () => {
    expect(CANONICAL_FABLE_MODEL).toBe("claude-fable-5-1")
  })
})

// ---------- integration: pins reach the SDK subprocess env ----------

let queryEnvs: Array<Record<string, string | undefined>> = []

import { resolveMockSdkSessionId } from "./helpers"

installSdkMock(() => ({
  query: (opts: any) => {
    queryEnvs.push(opts.options?.env || {})
    return (async function* () {
      yield {
        type: "assistant",
        uuid: "uuid-1",
        message: {
          id: "msg-1",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: "ok" }],
          model: "claude-sonnet-5",
          stop_reason: "end_turn",
          usage: { input_tokens: 5, output_tokens: 2 },
        },
        session_id: resolveMockSdkSessionId(opts.options, "sdk-1"),
      }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "explicit-model-pins.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: any, fn: any) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const { buildQueryOptions } = await import("../proxy/query")
import type { QueryContext } from "../proxy/query"

function post(app: any, model: string) {
  return app.fetch(
    new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: false, messages: [{ role: "user", content: "hi" }] }),
    })
  )
}

describe("explicit model pins reach the subprocess env (#631)", () => {
  beforeEach(async () => {
    await clearSessionCache()
    queryEnvs = []
  })

  for (const family of ["opus", "sonnet"]) {
    const model = `claude-${family}-5-6`
    it(`pins ${model} and rejects non-adaptive thinking before dispatch`, async () => {
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
      for (const thinking of [{ type: "disabled" }, { type: "enabled", budget_tokens: 2048 }]) {
        const res = await app.fetch(new Request("http://localhost/v1/messages", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, thinking, messages: [{ role: "user", content: "hi" }] }),
        }))
        expect(res.status).toBe(400)
        expect(await res.text()).toContain("requires adaptive thinking")
      }
      expect(queryEnvs).toHaveLength(0)
      expect((await post(app, model)).status).toBe(200)
      expect(queryEnvs[0]![`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`]).toBe(model)
    })

    it(`pins ${model}[1m] and rejects non-adaptive thinking before dispatch`, async () => {
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
      for (const thinking of [{ type: "disabled" }, { type: "enabled", budget_tokens: 2048 }]) {
        const res = await app.fetch(new Request("http://localhost/v1/messages", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: `${model}[1m]`, thinking, messages: [{ role: "user", content: "hi" }] }),
        }))
        expect(res.status).toBe(400)
        expect(await res.text()).toContain("requires adaptive thinking")
      }
      expect(queryEnvs).toHaveLength(0)
      expect((await post(app, `${model}[1m]`)).status).toBe(200)
      expect(queryEnvs[0]![`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`]).toBe(model)
    })

    it(`rejects non-adaptive thinking on bare ${family} aliases when MERIDIAN_DEFAULT_${family.toUpperCase()}_MODEL=${model}`, async () => {
      const envKey = `MERIDIAN_DEFAULT_${family.toUpperCase()}_MODEL`
      const saved = process.env[envKey]
      process.env[envKey] = model
      try {
        const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
        for (const alias of [family, `${family}[1m]`]) {
          for (const thinking of [{ type: "disabled" }, { type: "enabled", budget_tokens: 2048 }]) {
            const res = await app.fetch(new Request("http://localhost/v1/messages", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ model: alias, thinking, messages: [{ role: "user", content: "hi" }] }),
            }))
            expect(res.status).toBe(400)
            expect(await res.text()).toContain(`${model} requires adaptive thinking`)
          }
        }
        expect(queryEnvs).toHaveLength(0)
        expect((await post(app, family)).status).toBe(200)
        expect(queryEnvs[0]![`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`]).toBe(model)
      } finally {
        if (saved === undefined) delete process.env[envKey]
        else process.env[envKey] = saved
      }
    })

    it(`rejects non-adaptive thinking on /v1/chat/completions for ${model}`, async () => {
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
      const res = await app.fetch(new Request("http://localhost/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-meridian-agent": "zed" },
        body: JSON.stringify({
          model,
          reasoning_effort: "none",
          messages: [{ role: "user", content: "hi" }],
        }),
      }))
      expect(res.status).toBe(400)
      expect(await res.text()).toContain("requires adaptive thinking")
      expect(queryEnvs).toHaveLength(0)
    })
  }

  it("buildQueryOptions enforces the adaptive-only 5.6 guard for aliases and direct ids", () => {
    const baseCtx: QueryContext = {
      prompt: "hi",
      model: "opus",
      workingDirectory: process.cwd(),
      systemContext: "",
      claudeExecutable: "claude",
      passthrough: true,
      stream: false,
      sdkAgents: {},
      cleanEnv: {},
      hasDeferredTools: false,
      isUndo: false,
      blockedTools: [],
      incompatibleTools: [],
      mcpServerName: "passthrough",
      allowedMcpTools: [],
      transcriptRetentionDays: 0,
    }
    const cases: Array<Partial<QueryContext> & { expected: string }> = [
      { model: "opus", envOverrides: { ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-6" }, expected: "claude-opus-5-6" },
      { model: "opus[1m]", cleanEnv: { ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-6" }, expected: "claude-opus-5-6" },
      { model: "sonnet", envOverrides: { ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-6" }, expected: "claude-sonnet-5-6" },
      { model: "sonnet[1m]", cleanEnv: { ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-6[1m]" }, expected: "claude-sonnet-5-6" },
      { model: "claude-opus-5-6", expected: "claude-opus-5-6" },
      { model: "claude-sonnet-5-6", expected: "claude-sonnet-5-6" },
    ]
    for (const { expected, ...overrides } of cases) {
      expect(() => buildQueryOptions({ ...baseCtx, ...overrides, thinking: { type: "disabled" } }))
        .toThrow(`${expected} requires adaptive thinking`)
      expect(() => buildQueryOptions({ ...baseCtx, ...overrides, thinking: { type: "enabled", budgetTokens: 2048 } }))
        .toThrow(`${expected} requires adaptive thinking`)
      expect(() => buildQueryOptions({ ...baseCtx, ...overrides, thinking: { type: "adaptive" } })).not.toThrow()
      expect(() => buildQueryOptions({ ...baseCtx, ...overrides, thinking: undefined })).not.toThrow()
    }
  })

  it("claude-sonnet-5-5 pins the sonnet tier for the request", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await post(app, "claude-sonnet-5-5")
    expect(res.status).toBe(200)
    expect(queryEnvs[0]!.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe("claude-sonnet-5-5")
  })

  it("claude-sonnet-5 pins the sonnet tier for the request", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await post(app, "claude-sonnet-5")
    expect(res.status).toBe(200)
    expect(queryEnvs[0]!.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe("claude-sonnet-5")
  })

  it("claude-opus-4-7 pins the opus tier instead of canonical 5", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await post(app, "claude-opus-4-7")
    expect(res.status).toBe(200)
    expect(queryEnvs[0]!.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("claude-opus-4-7")
  })

  it("bare sonnet resolves via the canonical pin (now Sonnet 5.5)", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await post(app, "sonnet")
    expect(res.status).toBe(200)
    expect(queryEnvs[0]!.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe("claude-sonnet-5-5")
  })

  it("bare opus resolves via the canonical pin (now Opus 5.5)", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await post(app, "opus")
    expect(res.status).toBe(200)
    expect(queryEnvs[0]!.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("claude-opus-5-5")
  })
})

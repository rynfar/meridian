/**
 * The telemetry settings API, and the precedence chain behind it.
 *
 * These settings are unlike every other one served from /settings: the stores
 * are built once at startup, so saving a value changes nothing until a
 * restart. The contract that matters is therefore not "the value round-trips"
 * but "the response distinguishes what was saved, what a start would use, and
 * what the running proxy is actually doing" — a UI that cannot tell those
 * apart is one that quietly claims a change already landed.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { installLoggerMock } from "./loggerMock"
import { mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

const { createProxyServer } = await import("../proxy/server")
const { resolveTelemetryConfig } = await import("../telemetry")
const { setSetting, TELEMETRY_SETTING_LIMITS } = await import("../settings")

type TestApp = { fetch: (r: Request) => Response | Promise<Response> }

interface TelemetrySettingsResponse {
  saved: Record<string, unknown>
  wanted: { persist: boolean; retentionDays: number; telemetrySize: number; diagnosticLogSize: number; dbPath: string }
  effective: { kind: string; held: number; capacity?: number; diagnosticLogCapacity: number | null }
  envOverride: Record<string, boolean>
  envSources: Record<string, { name: string; value: string | null; secret: boolean; use: string } | null>
  pendingRestart: string[]
  supervision: { kind: string; restartCommand: string | null }
  limits: typeof TELEMETRY_SETTING_LIMITS
}

describe("telemetry settings routes", () => {
  let dir: string
  let app: TestApp
  const savedEnv: Record<string, string | undefined> = {}
  const ENV_KEYS = [
    "MERIDIAN_TELEMETRY_PERSIST",
    "MERIDIAN_TELEMETRY_RETENTION_DAYS",
    "MERIDIAN_TELEMETRY_SIZE",
    "MERIDIAN_DIAGNOSTIC_LOG_SIZE",
    "MERIDIAN_TELEMETRY_DB",
    "CLAUDE_PROXY_TELEMETRY_RETENTION_DAYS",
    "CLAUDE_PROXY_TELEMETRY_SIZE",
    "CLAUDE_PROXY_DIAGNOSTIC_LOG_SIZE",
  ]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "meridian-telemetry-settings-"))
    savedEnv.MERIDIAN_CONFIG_DIR = process.env.MERIDIAN_CONFIG_DIR
    process.env.MERIDIAN_CONFIG_DIR = dir
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    app = createProxyServer({ port: 0, host: "127.0.0.1" }).app
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(dir, { recursive: true, force: true })
  })

  const get = async (): Promise<TelemetrySettingsResponse> => {
    const res = await app.fetch(new Request("http://localhost/settings/api/telemetry"))
    expect(res.status).toBe(200)
    return await res.json() as TelemetrySettingsResponse
  }
  const put = (body: unknown) =>
    app.fetch(new Request("http://localhost/settings/api/telemetry", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }))

  it("reports saved, wanted and effective separately", async () => {
    const body = await get()
    expect(body.saved.telemetryPersist).toBeNull()
    expect(body.wanted.persist).toBe(false)
    expect(body.effective.kind).toBe("memory")
    expect(body.pendingRestart).toEqual([])
  })

  it("names the key that needs a restart, and does not touch the running store", async () => {
    const before = await get()
    expect(before.effective.kind).toBe("memory")

    expect((await put({ telemetryPersist: true })).status).toBe(200)

    const after = await get()
    expect(after.saved.telemetryPersist).toBe(true)
    expect(after.wanted.persist).toBe(true)
    // The whole point: the intent changed, the running store did NOT.
    expect(after.effective.kind).toBe("memory")
    expect(after.pendingRestart).toContain("telemetryPersist")
  })

  it("says a restart is required in the PUT response itself", async () => {
    const res = await put({ telemetryRetentionDays: 30 })
    expect(res.status).toBe(200)
    const body = await res.json() as { success: boolean; restartRequired: boolean }
    expect(body.success).toBe(true)
    expect(body.restartRequired).toBe(true)
  })

  it("reports only the backend flip when the backend itself is pending", async () => {
    // Retention against a ring buffer's capacity compares two different things,
    // so a pending flip must not also claim the numbers disagree.
    await put({ telemetryPersist: true, telemetryRetentionDays: 90 })
    const body = await get()
    expect(body.pendingRestart).toEqual(["telemetryPersist"])
  })

  it("flags a ring size that no longer matches the running store", async () => {
    await put({ telemetrySize: 7777 })
    const body = await get()
    expect(body.wanted.telemetrySize).toBe(7777)
    expect(body.pendingRestart).toContain("telemetrySize")
  })

  it("clears a setting when sent null, returning to the default", async () => {
    await put({ telemetryRetentionDays: 90 })
    expect((await get()).saved.telemetryRetentionDays).toBe(90)

    await put({ telemetryRetentionDays: null })
    const body = await get()
    expect(body.saved.telemetryRetentionDays).toBeNull()
    expect(body.wanted.retentionDays).toBe(30)
  })

  it("rejects values outside the advertised limits, with the limits in the message", async () => {
    const tooBig = TELEMETRY_SETTING_LIMITS.telemetrySize.max + 1
    const res = await put({ telemetrySize: tooBig })
    expect(res.status).toBe(400)
    const body = await res.json() as { error: string }
    expect(body.error).toContain(String(TELEMETRY_SETTING_LIMITS.telemetrySize.max))
  })

  it("rejects a non-integer size rather than silently truncating it", async () => {
    expect((await put({ telemetrySize: 100.5 })).status).toBe(400)
    expect((await put({ telemetrySize: "1000" })).status).toBe(400)
  })

  it("rejects a non-boolean persist flag", async () => {
    expect((await put({ telemetryPersist: "yes" })).status).toBe(400)
  })

  it("rejects malformed JSON", async () => {
    const res = await app.fetch(new Request("http://localhost/settings/api/telemetry", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: "{not json",
    }))
    expect(res.status).toBe(400)
  })

  it("advertises the same limits the validator enforces", async () => {
    const body = await get()
    expect(body.limits).toEqual(TELEMETRY_SETTING_LIMITS)
  })

  it("marks a setting an env var outranks, so the form can say the value is inert", async () => {
    setSetting("telemetryRetentionDays", 90)
    process.env.MERIDIAN_TELEMETRY_RETENTION_DAYS = "3"

    const body = await get()
    expect(body.saved.telemetryRetentionDays).toBe(90)
    expect(body.wanted.retentionDays).toBe(3)
    expect(body.envOverride.telemetryRetentionDays).toBe(true)
  })

  it("names the variable that outranks a setting and its value, beside the value it resolves to", async () => {
    setSetting("telemetryRetentionDays", 14)
    process.env.MERIDIAN_TELEMETRY_RETENTION_DAYS = "30"

    const body = await get()
    expect(body.envSources.telemetryRetentionDays)
      .toEqual({ name: "MERIDIAN_TELEMETRY_RETENTION_DAYS", value: "30", secret: false, use: "value" })
    expect(body.wanted.retentionDays).toBe(30)
    expect(body.envSources.telemetrySize).toBeNull()
    expect(body.envSources.telemetryPersist).toBeNull()
  })

  it("names the legacy CLAUDE_PROXY_ variable when that is the one read", async () => {
    process.env.CLAUDE_PROXY_TELEMETRY_SIZE = "2500"
    const body = await get()
    expect(body.envSources.telemetrySize)
      .toEqual({ name: "CLAUDE_PROXY_TELEMETRY_SIZE", value: "2500", secret: false, use: "value" })
    expect(body.wanted.telemetrySize).toBe(2500)
  })

  it("does not credit a retention variable that is not a number: the saved setting is used", async () => {
    setSetting("telemetryRetentionDays", 14)
    process.env.MERIDIAN_TELEMETRY_RETENTION_DAYS = "abc"

    const body = await get()
    expect(body.wanted.retentionDays).toBe(14)
    expect(body.envSources.telemetryRetentionDays)
      .toEqual({ name: "MERIDIAN_TELEMETRY_RETENTION_DAYS", value: "abc", secret: false, use: "ignored" })
  })

  it("does not credit an empty retention variable: the saved setting is used", async () => {
    setSetting("telemetryRetentionDays", 14)
    process.env.MERIDIAN_TELEMETRY_RETENTION_DAYS = ""

    const body = await get()
    expect(body.wanted.retentionDays).toBe(14)
    expect(body.envSources.telemetryRetentionDays?.use).toBe("ignored")
  })

  it("does not credit an empty ring size variable: the saved setting is used", async () => {
    setSetting("telemetrySize", 3000)
    process.env.MERIDIAN_TELEMETRY_SIZE = ""

    const body = await get()
    expect(body.wanted.telemetrySize).toBe(3000)
    expect(body.envSources.telemetrySize)
      .toEqual({ name: "MERIDIAN_TELEMETRY_SIZE", value: "", secret: false, use: "ignored" })
  })

  it("an unusable ring size variable still outranks the saved setting, with the default", async () => {
    setSetting("telemetrySize", 3000)
    process.env.MERIDIAN_TELEMETRY_SIZE = "lots"

    const body = await get()
    expect(body.wanted.telemetrySize).toBe(1000)
    expect(body.envSources.telemetrySize?.use).toBe("default")
  })

  it("judges the legacy ring size variable the same way", async () => {
    setSetting("telemetrySize", 3000)
    process.env.CLAUDE_PROXY_TELEMETRY_SIZE = ""
    let body = await get()
    expect(body.wanted.telemetrySize).toBe(3000)
    expect(body.envSources.telemetrySize)
      .toEqual({ name: "CLAUDE_PROXY_TELEMETRY_SIZE", value: "", secret: false, use: "ignored" })

    process.env.CLAUDE_PROXY_TELEMETRY_SIZE = "-5"
    body = await get()
    expect(body.wanted.telemetrySize).toBe(1000)
    expect(body.envSources.telemetrySize?.use).toBe("default")
  })

  it("an empty or unusable diagnostic log size variable outranks the saved setting with the default", async () => {
    setSetting("diagnosticLogSize", 2000)
    process.env.MERIDIAN_DIAGNOSTIC_LOG_SIZE = ""
    let body = await get()
    expect(body.wanted.diagnosticLogSize).toBe(500)
    expect(body.envSources.diagnosticLogSize?.use).toBe("default")

    process.env.MERIDIAN_DIAGNOSTIC_LOG_SIZE = "0"
    body = await get()
    expect(body.wanted.diagnosticLogSize).toBe(500)
    expect(body.envSources.diagnosticLogSize?.use).toBe("default")

    process.env.MERIDIAN_DIAGNOSTIC_LOG_SIZE = "750"
    body = await get()
    expect(body.wanted.diagnosticLogSize).toBe(750)
    expect(body.envSources.diagnosticLogSize?.use).toBe("value")
  })

  it("an empty persist variable still decides the backend", async () => {
    setSetting("telemetryPersist", true)
    process.env.MERIDIAN_TELEMETRY_PERSIST = ""

    const body = await get()
    expect(body.wanted.persist).toBe(false)
    expect(body.envSources.telemetryPersist?.use).toBe("value")
  })
})

describe("telemetry config precedence", () => {
  let dir: string
  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "meridian-telemetry-precedence-"))
    savedEnv.MERIDIAN_CONFIG_DIR = process.env.MERIDIAN_CONFIG_DIR
    savedEnv.MERIDIAN_TELEMETRY_PERSIST = process.env.MERIDIAN_TELEMETRY_PERSIST
    savedEnv.MERIDIAN_TELEMETRY_SIZE = process.env.MERIDIAN_TELEMETRY_SIZE
    process.env.MERIDIAN_CONFIG_DIR = dir
    delete process.env.MERIDIAN_TELEMETRY_PERSIST
    delete process.env.MERIDIAN_TELEMETRY_SIZE
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it("falls back to the default when neither env nor a setting is present", () => {
    expect(resolveTelemetryConfig().persist).toBe(false)
    expect(resolveTelemetryConfig().telemetrySize).toBe(1000)
    expect(resolveTelemetryConfig().retentionDays).toBe(30)
  })

  it("uses the saved setting when no env var is set", () => {
    setSetting("telemetryPersist", true)
    setSetting("telemetrySize", 250)
    expect(resolveTelemetryConfig().persist).toBe(true)
    expect(resolveTelemetryConfig().telemetrySize).toBe(250)
  })

  it("lets an explicit env var OFF beat a saved ON", () => {
    // The reason persist is not read with envBool: it cannot tell "unset" from
    // "=0", which would let a checkbox in a browser override an operator's
    // explicit MERIDIAN_TELEMETRY_PERSIST=0 in a unit file.
    setSetting("telemetryPersist", true)
    process.env.MERIDIAN_TELEMETRY_PERSIST = "0"
    expect(resolveTelemetryConfig().persist).toBe(false)
  })

  it("lets an env var beat a saved size", () => {
    setSetting("telemetrySize", 250)
    process.env.MERIDIAN_TELEMETRY_SIZE = "64"
    expect(resolveTelemetryConfig().telemetrySize).toBe(64)
  })

  it("puts the database inside MERIDIAN_CONFIG_DIR, not beside another instance's", () => {
    // Two instances given separate config dirs so they do not share state were
    // both handed ~/.config/meridian/telemetry.db, so one dashboard counted the
    // other's requests.
    expect(resolveTelemetryConfig().dbPath).toBe(join(dir, "telemetry.db"))
  })

  it("still lets MERIDIAN_TELEMETRY_DB name the file outright", () => {
    process.env.MERIDIAN_TELEMETRY_DB = "/tmp/explicitly-elsewhere.db"
    try {
      expect(resolveTelemetryConfig().dbPath).toBe("/tmp/explicitly-elsewhere.db")
    } finally {
      delete process.env.MERIDIAN_TELEMETRY_DB
    }
  })
})

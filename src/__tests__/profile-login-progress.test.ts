import { afterEach, beforeEach, expect, it } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { rememberOrganization } from "../proxy/organizationName"
import {
  completeProfileLogin,
  completeProfileLoginFromCallback,
  getProfileLoginStatus,
  resetPendingLogins,
  startProfileLogin,
} from "../proxy/profileLogin"
import { resetDiskProfileDiscovery } from "../proxy/profiles"
import { createPlatformCredentialStore } from "../proxy/tokenRefresh"

let dir: string
let inheritedDir: string | undefined
let previousMeridianConfig: string | undefined

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "meridian-login-progress-"))
  inheritedDir = process.env.CLAUDE_CONFIG_DIR
  previousMeridianConfig = process.env.MERIDIAN_CONFIG_DIR
  process.env.MERIDIAN_CONFIG_DIR = join(dir, "meridian")
  delete process.env.CLAUDE_CONFIG_DIR
  resetDiskProfileDiscovery()
  resetPendingLogins()
})

afterEach(() => {
  if (inheritedDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = inheritedDir
  if (previousMeridianConfig === undefined) delete process.env.MERIDIAN_CONFIG_DIR
  else process.env.MERIDIAN_CONFIG_DIR = previousMeridianConfig
  resetPendingLogins()
  rmSync(dir, { recursive: true, force: true })
})

it.each(["paste", "callback"])("keeps %s login observable while its exchange is running", async path => {
  // Given an isolated login with its token exchange held in flight.
  const started = startProfileLogin({
    profiles: [{ id: "fixture", claudeConfigDir: dir }],
    profileId: "fixture",
    hostHeader: "127.0.0.1:3456",
  })
  if (!started.ok) throw new Error("fixture login did not start")
  const state = new URL(started.authorizeUrl).searchParams.get("state")
  if (!state) throw new Error("fixture login has no state")
  const exchange = Promise.withResolvers<Response>()
  const fetchFn: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => String(input).endsWith("/oauth/token")
      ? exchange.promise
      : Response.json({}),
    { preconnect: fetch.preconnect },
  )

  // When completion starts, polling must remain live without permitting replay.
  const completion = path === "paste"
    ? completeProfileLogin({ loginId: started.loginId, input: "fixture-code", fetchFn })
    : completeProfileLoginFromCallback({ state, code: "fixture-code", fetchFn })
  try {
    expect(getProfileLoginStatus(started.loginId)).toMatchObject({ status: "waiting", profileId: "fixture" })
    expect(await completeProfileLogin({ loginId: started.loginId, input: "duplicate", fetchFn }))
      .toMatchObject({ ok: false, code: "expired_login" })
  } finally {
    // A refused exchange exercises the terminal state without platform credential writes.
    exchange.resolve(new Response("fixture refusal", { status: 400 }))
    await completion
  }
  // Then polling observes the outcome instead of losing the operation mid-flight.
  expect(getProfileLoginStatus(started.loginId)).toMatchObject({ status: "failed", code: "exchange_failed" })
})

it("refuses an implicit credential context rather than writing an unused profile directory", () => {
  const result = startProfileLogin({ profiles: [{ id: "fixture" }], profileId: "fixture" })
  expect(result).toMatchObject({ ok: false, code: "missing_config_dir", status: 400 })
})

it.skipIf(process.platform === "darwin")("writes to the explicit inherited Claude credential context used by requests", async () => {
  process.env.CLAUDE_CONFIG_DIR = dir
  const path = join(dir, ".credentials.json")
  const accessToken = "fixture-prior-access"
  const expiresAt = Date.now() - 60_000
  const accountUuid = "11111111-1111-4111-8111-111111111111"
  const organizationUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  writeFileSync(path, JSON.stringify({ claudeAiOauth: {
    accessToken, refreshToken: "fixture-prior-refresh", expiresAt,
  } }), { mode: 0o600 })
  rememberOrganization("fixture", { accountUuid, organizationUuid, name: null, email: null }, expiresAt, {
    storeKey: createPlatformCredentialStore({ claudeConfigDir: dir }).refreshKey, accessToken,
  })
  const result = startProfileLogin({ profiles: [{ id: "fixture" }], profileId: "fixture" })
  if (!result.ok) throw new Error("fixture login did not start")
  const fetchFn: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input) === "https://platform.claude.com/v1/oauth/token") {
        return Response.json({ access_token: "fixture-access", refresh_token: "fixture-refresh", expires_in: 3600 })
      }
      if (String(input) === "https://api.anthropic.com/api/oauth/profile") {
        return new Headers(init?.headers).get("authorization") === "Bearer fixture-access"
          ? Response.json({ account: { uuid: accountUuid }, organization: { uuid: organizationUuid } })
          : new Response(null, { status: 401 })
      }
      throw new Error("Unexpected fixture OAuth request")
    },
    { preconnect: fetch.preconnect },
  )
  expect(await completeProfileLogin({ loginId: result.loginId, input: "fixture-code", fetchFn }))
    .toMatchObject({ ok: true })
  expect(existsSync(join(dir, ".credentials.json"))).toBe(true)
  expect(JSON.parse(readFileSync(path, "utf-8"))).toMatchObject({ claudeAiOauth: {
    accessToken: "fixture-access", refreshToken: "fixture-refresh",
  } })
})

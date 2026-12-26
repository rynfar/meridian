/**
 * Pool routing around accounts that are logged out, through the HTTP layer
 * with a mocked SDK, real credential files and the real login history.
 *
 * An authentication error is not a failover error (`isAccountFailoverError`),
 * so a logged-out candidate does not just waste an attempt: its 401 ends the
 * dispatch, hides the refusal that started it, and keeps the healthy accounts
 * behind it from being asked.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { createOwnedCredentialStore } from "./modelsMock"
import { assistantMessage, resolveMockSdkSessionId } from "./helpers"

const QUOTA_REFUSAL = "Claude Code returned an error result: You've hit your session limit · resets 12:30am (America/Chicago)"
const LOGGED_OUT = "Claude Code returned an error result: Not logged in · Please run /login"

/** Which account each SDK call ran on, in order. */
let asked: string[] = []
let failures = new Map<string, string>()

installSdkMock(() => ({
  query: (params: any) => {
    const account = basename(params.options?.env?.CLAUDE_CONFIG_DIR ?? "default")
    asked.push(account)
    const sessionId = resolveMockSdkSessionId(params.options, "test-session")
    return (async function* () {
      const failure = failures.get(account)
      if (failure) throw new Error(failure)
      yield { ...assistantMessage([{ type: "text", text: "ok from " + account }]), session_id: sessionId }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "logged-out-routing.test.ts")

installLoggerMock(() => ({
  claudeLog: () => {},
  withClaudeLogContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

installMcpToolsMock(() => ({
  createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }),
}))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const { resetActiveProfile } = await import("../proxy/profiles")
const { __setFetchOAuthUsageOverride } = await import("../proxy/oauthUsage")
const { rateLimitStore } = await import("../proxy/rateLimitStore")
const tokens = await import("../proxy/tokenRefresh")
const { noteCredentialObserved, noteRefreshRejected, settleAuthLifecycleWrites } = await import("../proxy/authLifecycle")

type TestApp = { fetch: (r: Request) => Response | Promise<Response> }

const HOUR = 60 * 60_000
const ACCOUNTS = ["work", "personal", "spare"] as const
type Account = typeof ACCOUNTS[number]

let root = ""
const originalFetch = globalThis.fetch
const savedEnv: Record<string, string | undefined> = {}
let storeOverride: Mock<typeof tokens.createPlatformCredentialStore> | undefined

function dirOf(account: Account): string {
  return join(root, account)
}

function refreshKeyOf(account: Account): string | undefined {
  return tokens.createPlatformCredentialStore({ claudeConfigDir: dirOf(account) }).refreshKey
}

function writeCredential(account: Account, oauth: Record<string, unknown>): void {
  writeFileSync(join(dirOf(account), ".credentials.json"), JSON.stringify({ claudeAiOauth: oauth }))
}

function signIn(account: Account, token = `token-${account}`, expiresAt = Date.now() + 8 * HOUR): void {
  failures.delete(account)
  writeCredential(account, { accessToken: token, refreshToken: `refresh-${token}`, expiresAt })
}

/** Claude Code wipes the credential in place once its refresh is refused. */
async function signOut(account: Account): Promise<void> {
  failures.set(account, LOGGED_OUT)
  writeCredential(account, { accessToken: "", refreshToken: "" })
  await noteCredentialObserved(refreshKeyOf(account), { presence: "absent" })
}

function createTestApp(): TestApp {
  const { app } = createProxyServer({
    port: 0,
    host: "127.0.0.1",
    profiles: ACCOUNTS.map(id => ({ id, claudeConfigDir: dirOf(id) })),
    defaultProfile: "work",
  })
  return app
}

async function post(app: TestApp, options: { stream?: boolean; headers?: Record<string, string>; content?: string } = {}) {
  const response = await app.fetch(new Request("http://localhost/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify({
      model: "claude-sonnet-4-5",
      max_tokens: 128,
      stream: options.stream ?? false,
      messages: [{ role: "user", content: options.content ?? "hello" }],
    }),
  }))
  return { status: response.status, text: await response.text() }
}

beforeEach(async () => {
  asked = []
  failures = new Map()
  root = mkdtempSync(join(tmpdir(), "meridian-logged-out-"))
  for (const account of ACCOUNTS) mkdirSync(dirOf(account))
  tokens.setCredentialStorePlatformForTests("linux")
  // SDK-mocked files get an empty store by default; these need the real one.
  storeOverride = spyOn(tokens, "createPlatformCredentialStore").mockImplementation(options =>
    createOwnedCredentialStore(root, options?.claudeConfigDir))
  for (const account of ACCOUNTS) signIn(account)
  await clearSessionCache()
  resetActiveProfile()
  rateLimitStore.clear()
  __setFetchOAuthUsageOverride(async () => null)
  globalThis.fetch = (async () => { throw new Error("offline test") }) as unknown as typeof fetch
  for (const key of ["MERIDIAN_ROUTING", "MERIDIAN_PROFILE_ORDER"]) savedEnv[key] = process.env[key]
  process.env.MERIDIAN_ROUTING = "active+priority"
  process.env.MERIDIAN_PROFILE_ORDER = ACCOUNTS.join(",")
})

afterEach(async () => {
  await settleAuthLifecycleWrites()
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  globalThis.fetch = originalFetch
  storeOverride?.mockRestore()
  tokens.setCredentialStorePlatformForTests(null)
  __setFetchOAuthUsageOverride(null)
  rateLimitStore.clear()
  resetActiveProfile()
  if (existsSync(root)) rmSync(root, { recursive: true, force: true })
})

for (const routing of ["active+priority", "priority"] as const) {
  for (const stream of [false, true]) {
    describe(`${routing}, ${stream ? "streaming" : "JSON"}`, () => {
      beforeEach(() => { process.env.MERIDIAN_ROUTING = routing })

      it("fails over past a logged-out account to the healthy one behind it", async () => {
        await signOut("personal")
        failures.set("work", QUOTA_REFUSAL)
        const answer = await post(createTestApp(), { stream })
        expect(asked).not.toContain("personal")
        expect(answer.status).toBe(200)
        expect(answer.text).toContain("ok from spare")
      }, 20_000)

      it("shows the refusal, not a logged-out account's login error, when nobody else can serve", async () => {
        await signOut("personal")
        await signOut("spare")
        failures.set("work", QUOTA_REFUSAL)
        const app = createTestApp()
        const first = await post(app, { stream })
        // The second request finds the refused account benched.
        const second = await post(app, { stream, content: "again" })
        for (const answer of [first, second]) {
          expect(answer.text).toContain("rate_limit_error")
          expect(answer.text).not.toContain("authentication_error")
        }
        expect(new Set(asked)).toEqual(new Set(["work"]))
      }, 40_000)

      it("starts on a healthy account when the first one is logged out", async () => {
        await signOut("work")
        const answer = await post(createTestApp(), { stream })
        expect(answer.text).toContain("ok from personal")
        expect(asked).toEqual(["personal"])
      }, 20_000)

      it("still answers with the login error when every account is logged out", async () => {
        for (const account of ACCOUNTS) await signOut(account)
        const answer = await post(createTestApp(), { stream })
        expect(answer.text).toContain("authentication_error")
        expect(asked[0]).toBe("work")
      }, 20_000)
    })
  }
}

describe("which accounts count as logged out", () => {
  it("does not hide a benched account's refusal behind a logged-out active account", async () => {
    const app = createTestApp()
    for (const account of ACCOUNTS) failures.set(account, QUOTA_REFUSAL)
    await post(app)
    await signOut("work")
    asked = []
    const answer = await post(app, { content: "again" })
    expect(answer.status).toBe(429)
    expect(asked).not.toContain("work")
  }, 60_000)

  it("uses an account again on the first request after a login Meridian did not perform", async () => {
    const app = createTestApp()
    await signOut("work")
    expect((await post(app)).text).toContain("ok from personal")
    signIn("work", "fresh-login")
    expect((await post(app, { content: "after login" })).text).toContain("ok from work")
  }, 20_000)

  it("keeps trying an account whose access token expired but was never refused", async () => {
    signIn("personal", "stale", Date.now() - HOUR)
    failures.set("work", QUOTA_REFUSAL)
    expect((await post(createTestApp())).text).toContain("ok from personal")
  }, 20_000)

  it("keeps using an account whose refused renewal left a live access token, and skips it once that expires", async () => {
    failures.set("work", QUOTA_REFUSAL)
    await noteRefreshRejected(refreshKeyOf("personal"), { refreshToken: "refresh-token-personal" })
    expect((await post(createTestApp())).text).toContain("ok from personal")

    signIn("personal", "token-personal", Date.now() - HOUR)
    asked = []
    expect((await post(createTestApp(), { content: "after expiry" })).text).toContain("ok from spare")
    expect(asked).not.toContain("personal")
  }, 40_000)

  it("still sends a pinned request to the logged-out account it names", async () => {
    await signOut("personal")
    const answer = await post(createTestApp(), { headers: { "x-meridian-profile": "personal" } })
    expect(answer.status).toBe(401)
    expect(asked[0]).toBe("personal")
  }, 20_000)
})

/**
 * Unit tests for tokenRefresh.
 *
 * The credential store is injected so tests are platform-agnostic — no fs
 * or child_process mocking required. Network (fetch) is swapped via
 * globalThis.fetch.
 */

import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test"
import type { CredentialStore } from "../proxy/tokenRefresh"
import { serializeCredentials } from "../proxy/tokenRefresh"

/** Assign a mock to globalThis.fetch without TS complaining about missing `preconnect` */
function mockFetch(fn: (...args: unknown[]) => Promise<Response | never>): void {
  globalThis.fetch = fn as typeof fetch
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MOCK_CREDENTIALS = {
  claudeAiOauth: {
    accessToken: "old-access-token",
    refreshToken: "the-refresh-token",
    expiresAt: Date.now() - 1000,
    scopes: ["openid", "profile"],
    subscriptionType: "max",
    rateLimitTier: "standard",
    planCheckedAt: Date.now(),
  },
  extraField: "keep-me",
}

const MOCK_TOKEN_RESPONSE = {
  access_token: "new-access-token",
  refresh_token: "new-refresh-token",
  expires_in: 3600,
}

function makeSuccessResponse(body: object) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}

const TOKEN_URL = "https://platform.claude.com/v1/oauth/token"

/**
 * Answer every endpoint, but COUNT only the token endpoint.
 *
 * A refresh also asks the profile endpoint whether the plan has changed, so a
 * counter ticking on every fetch measures two things and reports two where the
 * assertion means one. Everything in this file is about the refresh itself —
 * how often the plan is read is token-refresh-plan-backfill.test.ts's subject.
 */
function countTokenRefreshes(
  response: () => Response = () => makeSuccessResponse(MOCK_TOKEN_RESPONSE),
): () => number {
  let calls = 0
  mockFetch(mock(async (url: unknown) => {
    if (String(url) === TOKEN_URL) calls++
    return response()
  }))
  return () => calls
}

// ---------------------------------------------------------------------------
// In-memory credential store
// ---------------------------------------------------------------------------

function makeStore(initial: typeof MOCK_CREDENTIALS | null = MOCK_CREDENTIALS) {
  let stored = initial ? JSON.parse(JSON.stringify(initial)) : null
  const writes: string[] = []

  const store: CredentialStore = {
    async read() { return stored },
    async write(credentials) {
      stored = credentials
      writes.push(JSON.stringify(credentials))
      return true
    },
  }

  return { store, writes, getStored: () => stored }
}

function makeFailingWriteStore() {
  const store: CredentialStore = {
    async read() { return JSON.parse(JSON.stringify(MOCK_CREDENTIALS)) },
    async write() { return false },
  }
  return store
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("refreshOAuthToken", () => {
  let originalFetch: typeof globalThis.fetch

  beforeEach(() => {
    originalFetch = globalThis.fetch
  })

  afterEach(async () => {
    globalThis.fetch = originalFetch
    const { resetInflightRefresh } = await import("../proxy/tokenRefresh")
    resetInflightRefresh()
  })

  // -------------------------------------------------------------------------
  // Credential read failures
  // -------------------------------------------------------------------------

  it("returns false when store cannot read credentials", async () => {
    const store: CredentialStore = { async read() { return null }, async write() { return false } }
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    expect(await refreshOAuthToken(store)).toBe(false)
  })

  it("returns false when credentials have no refreshToken", async () => {
    const { store } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, refreshToken: "" },
    })
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    expect(await refreshOAuthToken(store)).toBe(false)
  })

  // -------------------------------------------------------------------------
  // Network failures
  // -------------------------------------------------------------------------

  it("returns false when fetch throws", async () => {
    const { store } = makeStore()
    mockFetch(mock(async () => { throw new Error("network error") }))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    expect(await refreshOAuthToken(store)).toBe(false)
  })

  it("returns false on non-ok HTTP response", async () => {
    const { store } = makeStore()
    mockFetch(mock(async () => new Response("Unauthorized", { status: 401 })))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    expect(await refreshOAuthToken(store)).toBe(false)
  })

  it("returns false when response body is invalid JSON", async () => {
    const { store } = makeStore()
    mockFetch(mock(async () => new Response("not-json", { status: 200 })))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    expect(await refreshOAuthToken(store)).toBe(false)
  })

  // -------------------------------------------------------------------------
  // Write failures
  // -------------------------------------------------------------------------

  it("returns false when credential write fails", async () => {
    const store = makeFailingWriteStore()
    mockFetch(mock(async () => makeSuccessResponse(MOCK_TOKEN_RESPONSE)))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    expect(await refreshOAuthToken(store)).toBe(false)
  })

  // -------------------------------------------------------------------------
  // Success paths
  // -------------------------------------------------------------------------

  it("returns true and writes updated tokens on success", async () => {
    const { store, getStored } = makeStore()
    mockFetch(mock(async () => makeSuccessResponse(MOCK_TOKEN_RESPONSE)))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored()?.claudeAiOauth.accessToken).toBe("new-access-token")
    expect(getStored()?.claudeAiOauth.refreshToken).toBe("new-refresh-token")
  })

  it("preserves old refreshToken when response omits it", async () => {
    const { store, getStored } = makeStore()
    mockFetch(mock(async () =>
      makeSuccessResponse({ access_token: "new-access-token", expires_in: 3600 })
    ))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored()?.claudeAiOauth.refreshToken).toBe("the-refresh-token")
  })

  it("preserves extra top-level credential file fields", async () => {
    const { store, getStored } = makeStore()
    mockFetch(mock(async () => makeSuccessResponse(MOCK_TOKEN_RESPONSE)))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored()?.extraField).toBe("keep-me")
  })

  it("sets expiresAt from expires_in", async () => {
    const { store, getStored } = makeStore()
    const before = Date.now()
    mockFetch(mock(async () =>
      makeSuccessResponse({ access_token: "tok", expires_in: 3600 })
    ))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    expect(await refreshOAuthToken(store)).toBe(true)
    const exp = getStored()?.claudeAiOauth.expiresAt ?? 0
    expect(exp).toBeGreaterThanOrEqual(before + 3600 * 1000 - 100)
    expect(exp).toBeLessThanOrEqual(before + 3600 * 1000 + 5000)
  })

  it("prefers expires_at over expires_in when both present", async () => {
    const { store, getStored } = makeStore()
    const fixedExpiry = Date.now() + 9999999
    mockFetch(mock(async () =>
      makeSuccessResponse({ access_token: "tok", expires_at: fixedExpiry, expires_in: 3600 })
    ))
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored()?.claudeAiOauth.expiresAt).toBe(fixedExpiry)
  })

  // -------------------------------------------------------------------------
  // Concurrency deduplication
  // -------------------------------------------------------------------------

  it("concurrent calls share one in-flight request", async () => {
    const { store } = makeStore()
    const tokenCalls = countTokenRefreshes()
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    const [r1, r2, r3] = await Promise.all([
      refreshOAuthToken(store),
      refreshOAuthToken(store),
      refreshOAuthToken(store),
    ])

    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(r3).toBe(true)
    expect(tokenCalls()).toBe(1)
  })

  it("deduplicates distinct store instances with the same refreshKey", async () => {
    const first = makeStore().store
    const second = makeStore().store
    first.refreshKey = "file:/tmp/same-profile/.credentials.json"
    second.refreshKey = "file:/tmp/same-profile/.credentials.json"
    const tokenCalls = countTokenRefreshes()
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    const [r1, r2] = await Promise.all([
      refreshOAuthToken(first),
      refreshOAuthToken(second),
    ])

    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(tokenCalls()).toBe(1)
  })

  it("does not share in-flight refreshes across different refreshKeys", async () => {
    const first = makeStore().store
    const second = makeStore().store
    first.refreshKey = "file:/tmp/personal/.credentials.json"
    second.refreshKey = "file:/tmp/work/.credentials.json"
    const tokenCalls = countTokenRefreshes()
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    const [r1, r2] = await Promise.all([
      refreshOAuthToken(first),
      refreshOAuthToken(second),
    ])

    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(tokenCalls()).toBe(2)
  })

  it("allows a second refresh after the first completes", async () => {
    const { store } = makeStore()
    const tokenCalls = countTokenRefreshes()
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")

    await refreshOAuthToken(store)
    await refreshOAuthToken(store)

    expect(tokenCalls()).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// ensureFreshToken — proactive refresh before SDK call
// ---------------------------------------------------------------------------

describe("ensureFreshToken", () => {
  let originalFetch: typeof globalThis.fetch
  beforeEach(() => { originalFetch = globalThis.fetch })
  afterEach(async () => {
    globalThis.fetch = originalFetch
    const { resetInflightRefresh } = await import("../proxy/tokenRefresh")
    resetInflightRefresh()
  })

  function makeStoreWithExpiry(expiresAt: number) {
    return makeStore({ ...MOCK_CREDENTIALS, claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt } })
  }

  it("returns true without refreshing when token is far from expiry", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    const fetchSpy = mock(() => Promise.reject(new Error("fetch should not be called")))
    mockFetch(fetchSpy)
    const { store, writes } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: {
        ...MOCK_CREDENTIALS.claudeAiOauth,
        expiresAt: Date.now() + 60 * 60 * 1000,
        planCheckedAt: Date.now(),
      },
    })

    const ok = await ensureFreshToken(store)
    expect(ok).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(writes).toHaveLength(0)
  })

  it("refreshes when token is inside the buffer (near-expiry)", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    const tokenCalls = countTokenRefreshes()
    const { store, getStored } = makeStoreWithExpiry(Date.now() + 60 * 1000) // +1min, well inside default 5min buffer

    const ok = await ensureFreshToken(store)
    expect(ok).toBe(true)
    expect(tokenCalls()).toBe(1)
    expect(getStored()?.claudeAiOauth.accessToken).toBe("new-access-token")
  })

  it("refreshes when token is already expired", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    const tokenCalls = countTokenRefreshes()
    const { store, getStored } = makeStoreWithExpiry(Date.now() - 60 * 60 * 1000) // -1h

    const ok = await ensureFreshToken(store)
    expect(ok).toBe(true)
    expect(tokenCalls()).toBe(1)
    expect(getStored()?.claudeAiOauth.accessToken).toBe("new-access-token")
  })

  it("returns false when no credentials stored", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    const fetchSpy = mock(() => Promise.reject(new Error("fetch should not be called")))
    mockFetch(fetchSpy)
    const { store } = makeStore(null)
    const ok = await ensureFreshToken(store)
    expect(ok).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("returns false when expiresAt missing", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    const fetchSpy = mock(() => Promise.reject(new Error("fetch should not be called")))
    mockFetch(fetchSpy)
    // expiresAt = 0 is falsy via `!expiresAt`
    const { store } = makeStoreWithExpiry(0)
    const ok = await ensureFreshToken(store)
    expect(ok).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("returns false when refresh request fails", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    mockFetch(() => Promise.resolve(new Response("invalid_grant", { status: 400 })))
    const { store } = makeStoreWithExpiry(Date.now() - 1000)
    const ok = await ensureFreshToken(store)
    expect(ok).toBe(false)
  })

  it("respects custom bufferMs", async () => {
    const { ensureFreshToken } = await import("../proxy/tokenRefresh")
    const tokenCalls = countTokenRefreshes()
    // Token expires in 2h. Default 5-min buffer → no refresh; 3-h buffer → refresh.
    const { store } = makeStoreWithExpiry(Date.now() + 2 * 60 * 60 * 1000)
    expect(await ensureFreshToken(store, 60 * 1000)).toBe(true)            // 1-min buffer: skip
    expect(tokenCalls()).toBe(0)
    expect(await ensureFreshToken(store, 3 * 60 * 60 * 1000)).toBe(true)   // 3-h buffer: refresh
    expect(tokenCalls()).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// startBackgroundRefresh — traffic-independent scheduled refresh
// ---------------------------------------------------------------------------

describe("startBackgroundRefresh", () => {
  let originalFetch: typeof globalThis.fetch
  beforeEach(() => { originalFetch = globalThis.fetch })
  afterEach(async () => {
    const { stopBackgroundRefresh, resetInflightRefresh } = await import("../proxy/tokenRefresh")
    stopBackgroundRefresh()
    resetInflightRefresh()
    globalThis.fetch = originalFetch
  })

  // Wait for any pending timers + microtasks to flush. Real timers — keeps
  // the test runner simple at the cost of slightly longer test runs.
  const tick = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  it("immediately refreshes when token is already expired", async () => {
    const { startBackgroundRefresh, isBackgroundRefreshActive } = await import("../proxy/tokenRefresh")
    const tokenCalls = countTokenRefreshes()
    const { store, getStored } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() - 60_000 },
    })

    startBackgroundRefresh(store, 1000, 60_000)
    expect(isBackgroundRefreshActive()).toBe(true)
    await tick(50)

    expect(tokenCalls()).toBe(1)
    expect(getStored()?.claudeAiOauth.accessToken).toBe("new-access-token")
  })

  it("schedules — does not refresh — when token has time", async () => {
    const { startBackgroundRefresh } = await import("../proxy/tokenRefresh")
    let fetchCalls = 0
    mockFetch(() => {
      fetchCalls++
      return Promise.resolve(makeSuccessResponse(MOCK_TOKEN_RESPONSE))
    })
    const { store } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() + 60 * 60 * 1000 }, // +1h
    })

    startBackgroundRefresh(store, 1000, 60_000)
    await tick(50)

    expect(fetchCalls).toBe(0)
  })

  it("polls when no credentials are present, picks up new file on next tick", async () => {
    const { startBackgroundRefresh, stopBackgroundRefresh } = await import("../proxy/tokenRefresh")
    let stored: typeof MOCK_CREDENTIALS | null = null
    const store: CredentialStore = {
      async read() { return stored ? JSON.parse(JSON.stringify(stored)) : null },
      async write(c) { stored = c as typeof MOCK_CREDENTIALS; return true },
    }
    let fetchCalls = 0
    mockFetch(() => {
      fetchCalls++
      return Promise.resolve(makeSuccessResponse(MOCK_TOKEN_RESPONSE))
    })

    startBackgroundRefresh(store, 1000, 30) // 30ms poll interval
    await tick(50)
    expect(fetchCalls).toBe(0) // no credentials yet — refresh skipped

    // Operator "logs in" — credentials appear with an expired token
    stored = {
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() - 1000 },
    }
    await tick(60) // wait for next poll tick

    expect(fetchCalls).toBeGreaterThanOrEqual(1)
    stopBackgroundRefresh()
  })

  it("retries on refresh failure", async () => {
    const { startBackgroundRefresh } = await import("../proxy/tokenRefresh")
    let fetchCalls = 0
    mockFetch(() => {
      fetchCalls++
      return Promise.resolve(new Response("invalid_grant", { status: 400 }))
    })
    const { store } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() - 1000 },
    })

    startBackgroundRefresh(store, 1000, 30) // 30ms retry interval
    await tick(120) // let it retry a few times

    expect(fetchCalls).toBeGreaterThanOrEqual(2)
  })

  it("does not write scheduled refresh status to stderr by default", async () => {
    const { startBackgroundRefresh } = await import("../proxy/tokenRefresh")
    const originalError = console.error
    const stderr: unknown[][] = []
    console.error = (...args: unknown[]) => { stderr.push(args) }
    try {
      mockFetch(() => Promise.resolve(makeSuccessResponse(MOCK_TOKEN_RESPONSE)))
      const { store } = makeStore({
        ...MOCK_CREDENTIALS,
        claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() - 1000 },
      })

      startBackgroundRefresh(store, 1000, 60_000)
      await tick(50)

      expect(stderr).toHaveLength(0)
    } finally {
      console.error = originalError
    }
  })

  it("is idempotent — second start() while running is a no-op", async () => {
    const { startBackgroundRefresh, isBackgroundRefreshActive } = await import("../proxy/tokenRefresh")
    const tokenCalls = countTokenRefreshes()
    const { store } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() - 1000 },
    })

    startBackgroundRefresh(store, 1000, 60_000)
    startBackgroundRefresh(store, 1000, 60_000) // second call — should be no-op
    expect(isBackgroundRefreshActive()).toBe(true)
    await tick(50)

    expect(tokenCalls()).toBe(1) // only one refresh, not two
  })

  it("stop() prevents the next scheduled refresh from firing", async () => {
    const { startBackgroundRefresh, stopBackgroundRefresh, isBackgroundRefreshActive } = await import("../proxy/tokenRefresh")
    let fetchCalls = 0
    mockFetch(() => {
      fetchCalls++
      return Promise.resolve(makeSuccessResponse(MOCK_TOKEN_RESPONSE))
    })
    const { store } = makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() + 1000 }, // 1s out, well past 100ms buffer
    })

    startBackgroundRefresh(store, 100, 60_000)
    stopBackgroundRefresh()
    expect(isBackgroundRefreshActive()).toBe(false)
    await tick(1500) // would have fired by now

    expect(fetchCalls).toBe(0)
  })

  // Regression: stop() + start() while a scheduleNext() is mid-await must
  // not leave an orphan refresh chain behind. Without generation tracking
  // the first chain's read resolves *after* the second start() bumps the
  // active flag, both chains arm follow-up timers, only the latest is
  // tracked in scheduledRefreshTimer, and the orphan keeps firing — every
  // subsequent tick produces 2× the work.
  it("does not leak a parallel refresh chain across stop/start while a read is in flight", async () => {
    const { startBackgroundRefresh, stopBackgroundRefresh } = await import("../proxy/tokenRefresh")

    // First two reads (one per generation's scheduleNext) park on a manual
    // gate so we can force both chains to be in flight simultaneously.
    // Subsequent reads (doRefresh's internal read, follow-up timer reads)
    // resolve synchronously so the chains can run to completion.
    const pendingReads: Array<(creds: typeof MOCK_CREDENTIALS) => void> = []
    let readCalls = 0

    let stored: typeof MOCK_CREDENTIALS = {
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt: Date.now() - 1000 },
    }

    mockFetch(() => Promise.resolve(makeSuccessResponse({
      access_token: "new-access-token",
      refresh_token: "new-refresh-token",
      expires_in: 3600,
    })))

    const store: CredentialStore = {
      read: () => {
        readCalls++
        if (readCalls <= 2) {
          return new Promise(resolve => pendingReads.push(resolve))
        }
        return Promise.resolve(JSON.parse(JSON.stringify(stored)))
      },
      async write(c) {
        stored = c as typeof MOCK_CREDENTIALS
        return true
      },
    }

    // gen-1 begins, scheduleNext-1 hits await store.read() and parks.
    startBackgroundRefresh(store, 100, 60_000)
    await tick(10)
    expect(readCalls).toBe(1)

    // stop() while gen-1's read is still pending.
    stopBackgroundRefresh()

    // start() bumps a new generation; scheduleNext-2 also parks on read.
    startBackgroundRefresh(store, 100, 60_000)
    await tick(10)
    expect(readCalls).toBe(2)

    // Release both parked reads with the (still expired) credentials. Both
    // chains advance into refreshOAuthToken (dedup'd to one fetch via
    // inflightRefresh, which writes the new long-lived expiry into stored).
    // Each chain that survives then arms a 0-delay timer; when the timer
    // fires, scheduleNext re-runs and store.read() is called again.
    pendingReads[0]?.({ ...stored, claudeAiOauth: { ...stored.claudeAiOauth } })
    pendingReads[1]?.({ ...stored, claudeAiOauth: { ...stored.claudeAiOauth } })

    await tick(80)

    // Read accounting:
    //   1, 2 — initial scheduleNext reads (one per generation, gated)
    //   3    — doRefresh's read inside refreshOAuthToken (single, dedup'd)
    //   4    — current credential read before publishing the refresh
    //   5..  — one follow-up read per scheduleNext chain that armed a timer
    // Only the live generation arms a follow-up; a leaked chain reads six times.
    expect(readCalls).toBe(5)

    stopBackgroundRefresh()
  })
})

// ---------------------------------------------------------------------------
// createPlatformCredentialStore
// ---------------------------------------------------------------------------

describe("createPlatformCredentialStore", () => {
  it("returns a store with read and write methods", async () => {
    const { createPlatformCredentialStore } = await import("../proxy/tokenRefresh")
    const store = createPlatformCredentialStore()
    expect(typeof store.read).toBe("function")
    expect(typeof store.write).toBe("function")
  })
})

// ---------------------------------------------------------------------------
// isExpiredTokenError
// ---------------------------------------------------------------------------

describe("isExpiredTokenError", () => {
  it("detects the exact SDK error message", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError(
      "API Error: 401 {\"error\":{\"message\":\"OAuth token has expired. Please obtain a new token or refresh your existing token.\"}}"
    )).toBe(true)
  })

  it("detects the access-token wording returned by Anthropic", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError("OAuth access token has expired")).toBe(true)
  })

  it("is case-insensitive", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError("oauth token has expired")).toBe(true)
    expect(isExpiredTokenError("OAUTH TOKEN HAS EXPIRED")).toBe(true)
  })

  it("detects the 'Not logged in' message from local expiry check", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError(
      "Claude Code returned an error result: Not logged in \u00b7 Please run /login"
    )).toBe(true)
  })

  it("returns false for unrelated errors that lack a 401 marker", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError("authentication failed")).toBe(false)
    expect(isExpiredTokenError("rate limit exceeded")).toBe(false)
    expect(isExpiredTokenError("invalid credentials")).toBe(false)
    expect(isExpiredTokenError("token refresh failed")).toBe(false)
  })

  // ---------------------------------------------------------------------------
  // Broadened triggers — generic 401s and RFC-6750 wording.
  //
  // Reason: Anthropic's API can return a 401 for an expired access token
  // without echoing the CLI-specific "OAuth token has expired" string, so the
  // narrow legacy matcher missed scheduled-expiry failures and the proxy
  // never fired refresh-and-retry. Confirmed in production 2026-05-03 on two
  // NAS instances that sat idle past expiry: credentials.json mtime never
  // ticked, every request returned 401 to the client, no
  // "token_refresh.retrying" ever logged.
  // ---------------------------------------------------------------------------

  it("detects generic 401 + authentication wording", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError("API Error: 401 authentication_error")).toBe(true)
    expect(isExpiredTokenError("HTTP 401 Unauthorized")).toBe(true)
    expect(isExpiredTokenError("401 invalid request")).toBe(true)
  })

  it("detects RFC-6750 token error codes", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError('error="invalid_token"')).toBe(true)
    expect(isExpiredTokenError("token_expired")).toBe(true)
  })

  it("does not trigger on 401 without an auth keyword", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    // Hypothetical 401 without auth wording — leave as not-a-trigger to keep
    // the false-positive surface narrow.
    expect(isExpiredTokenError("API returned 401 over rate limit")).toBe(false)
  })

  it("does not trigger on non-401 errors that incidentally include auth words", async () => {
    const { isExpiredTokenError } = await import("../proxy/errors")
    expect(isExpiredTokenError("authentication failed")).toBe(false)
    expect(isExpiredTokenError("invalid argument")).toBe(false)
    expect(isExpiredTokenError("unauthorized scope")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Regression: issue #452 — credentials must be written compact (no whitespace)
// ---------------------------------------------------------------------------
//
// `JSON.stringify(credentials, null, 2)` would pretty-print, which Claude
// Code's credential parser cannot read. Result: silent logout after Meridian
// refreshed the token. This test pins the output format so a future commit
// can't accidentally re-introduce indentation.

describe("serializeCredentials", () => {
  const FIXTURE = {
    claudeAiOauth: {
      accessToken: "tok-abc",
      refreshToken: "ref-xyz",
      expiresAt: 1700000000000,
      scopes: ["openid", "profile"],
      subscriptionType: "max",
      rateLimitTier: "standard",
    },
  }

  it("emits compact JSON (no newlines)", () => {
    expect(serializeCredentials(FIXTURE)).not.toContain("\n")
  })

  it("emits compact JSON (no two-space indent)", () => {
    expect(serializeCredentials(FIXTURE)).not.toContain("  ")
  })

  it("emits valid JSON that round-trips through JSON.parse", () => {
    const out = serializeCredentials(FIXTURE)
    expect(JSON.parse(out)).toEqual(FIXTURE)
  })

  it("matches what JSON.stringify(x) would produce (drop-in equivalent)", () => {
    expect(serializeCredentials(FIXTURE)).toBe(JSON.stringify(FIXTURE))
  })

  it("preserves arbitrary extra fields (does not strip user data)", () => {
    const withExtras = { ...FIXTURE, customField: "value", nested: { a: 1 } }
    const parsed = JSON.parse(serializeCredentials(withExtras))
    expect(parsed.customField).toBe("value")
    expect(parsed.nested).toEqual({ a: 1 })
  })

  it("never emits the pretty-printed form (regression #452)", () => {
    const compact = serializeCredentials(FIXTURE)
    const pretty = JSON.stringify(FIXTURE, null, 2)
    expect(compact).not.toBe(pretty)
    // pretty-printed always contains a newline between fields; compact never does.
    expect(pretty).toContain("\n")
    expect(compact).not.toContain("\n")
  })
})

describe("startBackgroundRefresh timer clamping (#515)", () => {
  // Node clamps setTimeout delays above 2^31-1 ms to 1ms (with a warning). A
  // token whose expiresAt is >~24.8 days out produces such a delay; without a
  // clamp the 1ms timer re-fires, recomputes the same huge delay, and loops.
  const MAX_32BIT = 2_147_483_647
  let realSetTimeout: typeof globalThis.setTimeout
  let recordedDelays: number[]

  beforeEach(async () => {
    const { stopBackgroundRefresh } = await import("../proxy/tokenRefresh")
    stopBackgroundRefresh()
    realSetTimeout = globalThis.setTimeout
    recordedDelays = []
    globalThis.setTimeout = ((_fn: unknown, delay?: number) => {
      recordedDelays.push(delay ?? 0)
      // Do not actually schedule — just record the requested delay.
      return { unref() {} } as unknown as ReturnType<typeof setTimeout>
    }) as typeof globalThis.setTimeout
  })

  afterEach(async () => {
    globalThis.setTimeout = realSetTimeout
    const { stopBackgroundRefresh } = await import("../proxy/tokenRefresh")
    stopBackgroundRefresh()
  })

  // Let scheduleNext's awaited store.read() settle. Uses the real timer.
  function flush(): Promise<void> {
    return new Promise((resolve) => realSetTimeout(resolve, 5))
  }

  function storeWithExpiry(expiresAt: number) {
    return makeStore({
      ...MOCK_CREDENTIALS,
      claudeAiOauth: { ...MOCK_CREDENTIALS.claudeAiOauth, expiresAt },
    }).store
  }

  it("clamps a >24.8-day delay to the 32-bit max instead of overflowing to 1ms", async () => {
    const { startBackgroundRefresh } = await import("../proxy/tokenRefresh")
    const far = Date.now() + 40 * 24 * 60 * 60 * 1000 // 40 days out
    startBackgroundRefresh(storeWithExpiry(far))
    await flush()
    expect(recordedDelays.length).toBeGreaterThan(0)
    expect(recordedDelays[recordedDelays.length - 1]).toBe(MAX_32BIT)
  })

  it("does not clamp a normal ~8h delay", async () => {
    const { startBackgroundRefresh } = await import("../proxy/tokenRefresh")
    const soon = Date.now() + 8 * 60 * 60 * 1000 // 8h out
    startBackgroundRefresh(storeWithExpiry(soon))
    await flush()
    const d = recordedDelays[recordedDelays.length - 1]!
    expect(d).toBeGreaterThan(0)
    expect(d).toBeLessThan(MAX_32BIT)
  })
})

// ---------------------------------------------------------------------------
// Login (refresh-token) expiry — the "your login expires in N days" signal
// ---------------------------------------------------------------------------

describe("refreshTokenExpiresAt persistence", () => {
  let originalFetch: typeof globalThis.fetch
  beforeEach(() => { originalFetch = globalThis.fetch })
  afterEach(() => { globalThis.fetch = originalFetch })

  it("persists refresh_token_expires_at when Anthropic returns it", async () => {
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    const rolled = Date.now() + 30 * 86_400_000
    const { store, getStored } = makeStore()
    mockFetch(async () => makeSuccessResponse({ ...MOCK_TOKEN_RESPONSE, refresh_token_expires_at: rolled }))

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored().claudeAiOauth.refreshTokenExpiresAt).toBe(rolled)
  })

  it("derives it from refresh_token_expires_in", async () => {
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    const { store, getStored } = makeStore()
    const before = Date.now()
    mockFetch(async () => makeSuccessResponse({ ...MOCK_TOKEN_RESPONSE, refresh_token_expires_in: 60 }))

    expect(await refreshOAuthToken(store)).toBe(true)
    const got = getStored().claudeAiOauth.refreshTokenExpiresAt
    expect(got).toBeGreaterThanOrEqual(before + 60_000)
    expect(got).toBeLessThanOrEqual(Date.now() + 60_000)
  })

  it("keeps the existing value when the response omits it", async () => {
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    const pinned = Date.now() + 5 * 86_400_000
    const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    seeded.claudeAiOauth.refreshTokenExpiresAt = pinned
    const { store, getStored } = makeStore(seeded)
    mockFetch(async () => makeSuccessResponse(MOCK_TOKEN_RESPONSE))

    expect(await refreshOAuthToken(store)).toBe(true)
    // Must not be silently dropped — the countdown is built on it.
    expect(getStored().claudeAiOauth.refreshTokenExpiresAt).toBe(pinned)
    expect(getStored().claudeAiOauth.accessToken).toBe("new-access-token")
  })
})

describe("getAuthRenewalStatus", () => {
  it("reports days remaining and stays quiet outside the warning window", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    seeded.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 19 * 86_400_000 - 3_600_000
    const { store } = makeStore(seeded)

    const status = await getAuthRenewalStatus(store, 7)
    expect(status.daysUntilRenewal).toBe(19)
    expect(status.renewalRequiredSoon).toBe(false)
  })

  it("flags renewal once inside the warning window", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    seeded.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 3 * 86_400_000 - 3_600_000
    const { store } = makeStore(seeded)

    const status = await getAuthRenewalStatus(store, 7)
    expect(status.daysUntilRenewal).toBe(3)
    expect(status.renewalRequiredSoon).toBe(true)
  })

  it("flags an already-expired login with a negative day count", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    seeded.claudeAiOauth.refreshTokenExpiresAt = Date.now() - 2 * 86_400_000
    const { store } = makeStore(seeded)

    const status = await getAuthRenewalStatus(store, 7)
    expect(status.daysUntilRenewal).toBeLessThan(0)
    expect(status.renewalRequiredSoon).toBe(true)
  })

  it("stays quiet when the field is absent — absence is not evidence of expiry", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const { store } = makeStore()

    const status = await getAuthRenewalStatus(store, 7)
    expect(status.refreshTokenExpiresAt).toBeUndefined()
    expect(status.daysUntilRenewal).toBeUndefined()
    expect(status.renewalRequiredSoon).toBe(false)
  })

  it("stays quiet when there are no credentials at all", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const { store } = makeStore(null)

    expect((await getAuthRenewalStatus(store, 7)).renewalRequiredSoon).toBe(false)
  })

  it("does not throw when the credential store read fails", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const store: CredentialStore = {
      async read() { throw new Error("keychain locked") },
      async write() { return true },
    }

    expect((await getAuthRenewalStatus(store, 7)).renewalRequiredSoon).toBe(false)
  })
})

describe("refreshTokenExpiresAt sanity guard", () => {
  let originalFetch: typeof globalThis.fetch
  beforeEach(() => { originalFetch = globalThis.fetch })
  afterEach(() => { globalThis.fetch = originalFetch })

  it("rejects a seconds-precision expiry instead of writing a 1970 timestamp", async () => {
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    const pinned = Date.now() + 5 * 86_400_000
    const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    seeded.claudeAiOauth.refreshTokenExpiresAt = pinned
    const { store, getStored } = makeStore(seeded)
    // Seconds, not ms — would otherwise land ~56 years in the past.
    const seconds = Math.floor((Date.now() + 30 * 86_400_000) / 1000)
    mockFetch(async () => makeSuccessResponse({ ...MOCK_TOKEN_RESPONSE, refresh_token_expires_at: seconds }))

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored().claudeAiOauth.refreshTokenExpiresAt).toBe(pinned)
  })

  it("rejects an already-past expiry", async () => {
    const { refreshOAuthToken } = await import("../proxy/tokenRefresh")
    const { store, getStored } = makeStore()
    mockFetch(async () => makeSuccessResponse({ ...MOCK_TOKEN_RESPONSE, refresh_token_expires_at: Date.now() - 1000 }))

    expect(await refreshOAuthToken(store)).toBe(true)
    expect(getStored().claudeAiOauth.refreshTokenExpiresAt).toBeUndefined()
  })
})

describe("getAuthRenewalStatus day arithmetic matches the CLI", () => {
  // The CLI computes Math.ceil((refreshTokenExpiresAt - now) / 86400000) and
  // prints it as "Your login expires in N days". Reporting a different number
  // for the same instant would make /health and the terminal contradict.
  it("rounds a partial day up, as the CLI does", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    // 12 hours out: the CLI says "1 day", not "0".
    seeded.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 43_200_000
    const { store } = makeStore(seeded)

    const status = await getAuthRenewalStatus(store, 7)
    expect(status.daysUntilRenewal).toBe(1)
    expect(status.renewalRequiredSoon).toBe(true)
  })
})

describe("DEFAULT_RENEWAL_WARN_DAYS", () => {
  it("is 3 days and is what getAuthRenewalStatus uses when unspecified", async () => {
    const { getAuthRenewalStatus, DEFAULT_RENEWAL_WARN_DAYS } = await import("../proxy/tokenRefresh")
    expect(DEFAULT_RENEWAL_WARN_DAYS).toBe(3)

    const outside = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    outside.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 4 * 86_400_000 - 3_600_000
    expect((await getAuthRenewalStatus(makeStore(outside).store)).renewalRequiredSoon).toBe(false)

    const inside = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    inside.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 3 * 86_400_000 - 3_600_000
    expect((await getAuthRenewalStatus(makeStore(inside).store)).renewalRequiredSoon).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Renewal-status caching
//
// /health is polled every 10s per open dashboard page (profileBar.ts,
// landing.ts), by plugin health checks, and by external monitors. On macOS a
// credential-store read spawns `/usr/bin/security find-generic-password`, so
// an uncached read here means a subprocess per poll — for a value that moves
// on a ~30-day cadence. Mirrors the TTL caching getClaudeAuthStatusAsync and
// fetchOAuthUsage already use.
// ---------------------------------------------------------------------------

function makeCountingStore(refreshKey: string | undefined, expiresAt: number | undefined) {
  let reads = 0
  const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
  if (expiresAt === undefined) delete seeded.claudeAiOauth.refreshTokenExpiresAt
  else seeded.claudeAiOauth.refreshTokenExpiresAt = expiresAt
  const store: CredentialStore = {
    ...(refreshKey ? { refreshKey } : {}),
    async read() { reads++; return seeded },
    async write() { return true },
  }
  return { store, reads: () => reads }
}

describe("getAuthRenewalStatus caching", () => {
  beforeEach(async () => {
    const { resetAuthRenewalCache } = await import("../proxy/tokenRefresh")
    resetAuthRenewalCache()
  })

  it("reads the credential store once for repeated calls on the same refreshKey", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const { store, reads } = makeCountingStore("file:/tmp/cache-a/.credentials.json", Date.now() + 19 * 86_400_000)

    await getAuthRenewalStatus(store, 3)
    await getAuthRenewalStatus(store, 3)
    await getAuthRenewalStatus(store, 3)

    expect(reads()).toBe(1)
  })

  it("still recomputes the day count and flag from the cached expiry", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    // Only the store READ is cached; warnDays and elapsed time must stay live,
    // or a monitor changing its threshold would keep seeing the old verdict.
    const { store } = makeCountingStore("file:/tmp/cache-b/.credentials.json", Date.now() + 5 * 86_400_000)

    const outside = await getAuthRenewalStatus(store, 3)
    const inside = await getAuthRenewalStatus(store, 7)

    expect(outside.renewalRequiredSoon).toBe(false)
    expect(inside.renewalRequiredSoon).toBe(true)
    expect(inside.daysUntilRenewal).toBe(outside.daysUntilRenewal)
  })

  it("does not cache when the store has no refreshKey", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    // Identity is unknown, so caching could conflate unrelated stores.
    const { store, reads } = makeCountingStore(undefined, Date.now() + 19 * 86_400_000)

    await getAuthRenewalStatus(store, 3)
    await getAuthRenewalStatus(store, 3)

    expect(reads()).toBe(2)
  })

  it("keeps distinct refreshKeys separate", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    const personal = makeCountingStore("file:/tmp/personal/.credentials.json", Date.now() + 19 * 86_400_000)
    const work = makeCountingStore("file:/tmp/work/.credentials.json", Date.now() + 2 * 86_400_000)

    const p = await getAuthRenewalStatus(personal.store, 3)
    const w = await getAuthRenewalStatus(work.store, 3)

    expect(p.renewalRequiredSoon).toBe(false)
    expect(w.renewalRequiredSoon).toBe(true)
    expect(personal.reads()).toBe(1)
    expect(work.reads()).toBe(1)
  })

  it("does not cache a failed read, so a transient blip retries", async () => {
    const { getAuthRenewalStatus, resetAuthRenewalCache } = await import("../proxy/tokenRefresh")
    resetAuthRenewalCache()
    let reads = 0
    let fail = true
    const store: CredentialStore = {
      refreshKey: "file:/tmp/flaky/.credentials.json",
      async read() {
        reads++
        if (fail) throw new Error("keychain unavailable")
        const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
        seeded.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 19 * 86_400_000
        return seeded
      },
      async write() { return true },
    }

    const first = await getAuthRenewalStatus(store, 3)
    expect(first.renewalRequiredSoon).toBe(false)
    expect(first.refreshTokenExpiresAt).toBeUndefined()

    fail = false
    const second = await getAuthRenewalStatus(store, 3)
    expect(reads).toBe(2)
    expect(second.daysUntilRenewal).toBe(19)
  })

  it("shares one in-flight read across concurrent callers", async () => {
    const { getAuthRenewalStatus } = await import("../proxy/tokenRefresh")
    let reads = 0
    const store: CredentialStore = {
      refreshKey: "file:/tmp/concurrent/.credentials.json",
      async read() {
        reads++
        await new Promise((r) => setTimeout(r, 20))
        const seeded = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
        seeded.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 19 * 86_400_000
        return seeded
      },
      async write() { return true },
    }

    const results = await Promise.all([
      getAuthRenewalStatus(store, 3),
      getAuthRenewalStatus(store, 3),
      getAuthRenewalStatus(store, 3),
    ])

    expect(reads).toBe(1)
    expect(results.map((r) => r.daysUntilRenewal)).toEqual([19, 19, 19])
  })

  it("resetAuthRenewalCache forces the next call to re-read", async () => {
    const { getAuthRenewalStatus, resetAuthRenewalCache } = await import("../proxy/tokenRefresh")
    const { store, reads } = makeCountingStore("file:/tmp/cache-c/.credentials.json", Date.now() + 19 * 86_400_000)

    await getAuthRenewalStatus(store, 3)
    resetAuthRenewalCache()
    await getAuthRenewalStatus(store, 3)

    expect(reads()).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// Warning-window parsing
//
// Extracted from the /health handler so it is testable without mocking the
// whole server, and so server.ts orchestrates rather than computes. `0` is a
// legitimate setting — warn only once the login has actually lapsed — so a
// `Number(raw) || DEFAULT` shortcut would silently swallow it.
// ---------------------------------------------------------------------------

describe("resolveRenewalWarnDays", () => {
  it("defaults when unset", async () => {
    const { resolveRenewalWarnDays, DEFAULT_RENEWAL_WARN_DAYS } = await import("../proxy/tokenRefresh")
    expect(resolveRenewalWarnDays(undefined)).toBe(DEFAULT_RENEWAL_WARN_DAYS)
    expect(resolveRenewalWarnDays("")).toBe(DEFAULT_RENEWAL_WARN_DAYS)
  })

  it("accepts 0 rather than swallowing it as falsy", async () => {
    const { resolveRenewalWarnDays } = await import("../proxy/tokenRefresh")
    expect(resolveRenewalWarnDays("0")).toBe(0)
  })

  it("accepts a positive window", async () => {
    const { resolveRenewalWarnDays } = await import("../proxy/tokenRefresh")
    expect(resolveRenewalWarnDays("14")).toBe(14)
    expect(resolveRenewalWarnDays(" 7 ")).toBe(7)
  })

  it("falls back to the default for a negative or non-numeric value", async () => {
    const { resolveRenewalWarnDays, DEFAULT_RENEWAL_WARN_DAYS } = await import("../proxy/tokenRefresh")
    expect(resolveRenewalWarnDays("-1")).toBe(DEFAULT_RENEWAL_WARN_DAYS)
    expect(resolveRenewalWarnDays("soon")).toBe(DEFAULT_RENEWAL_WARN_DAYS)
    expect(resolveRenewalWarnDays("NaN")).toBe(DEFAULT_RENEWAL_WARN_DAYS)
  })

  it("a 0 window means the flag only fires once the login has lapsed", async () => {
    const { getAuthRenewalStatus, resolveRenewalWarnDays, resetAuthRenewalCache } = await import("../proxy/tokenRefresh")
    resetAuthRenewalCache()
    const warnDays = resolveRenewalWarnDays("0")

    const soon = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    soon.claudeAiOauth.refreshTokenExpiresAt = Date.now() + 2 * 86_400_000
    const stillValid: CredentialStore = { async read() { return soon }, async write() { return true } }

    const lapsed = JSON.parse(JSON.stringify(MOCK_CREDENTIALS))
    lapsed.claudeAiOauth.refreshTokenExpiresAt = Date.now() - 86_400_000
    const expired: CredentialStore = { async read() { return lapsed }, async write() { return true } }

    expect((await getAuthRenewalStatus(stillValid, warnDays)).renewalRequiredSoon).toBe(false)
    expect((await getAuthRenewalStatus(expired, warnDays)).renewalRequiredSoon).toBe(true)
  })
})

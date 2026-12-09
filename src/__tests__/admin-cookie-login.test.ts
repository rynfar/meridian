/**
 * Admin browser sign-in when `MERIDIAN_API_KEY` is set.
 *
 * Security & scope invariants:
 * - Browser HTML navigations (GET, Accept: text/html, no key header) to admin
 *   UI routes redirect to `/login?next=...` with `Cache-Control: no-store`.
 * - API/script clients and wrong explicit key headers still receive 401 JSON.
 * - `POST /login` validates same-origin headers, checks the key, and mints an
 *   opaque random server-side session token (never a deterministic key MAC).
 * - Session cookies authorize ONLY admin UI and backing admin routes — never
 *   `/v1/messages`, `/messages`, `/v1/chat/completions`, `/v1/responses`,
 *   `/v1/models`, `/v1/usage/quota`, `/v1/sessions/:key/cancel`, `/metrics`,
 *   `/drain`, `/antigravity/*`, or `hasValidApiKey`.
 * - Cookie-authenticated mutations plus `POST /login` and `POST /logout` enforce
 *   strict same-origin checks (rejecting sibling ports, sibling subdomains,
 *   cross-site requests, `Origin: null`, and headerless posts with 403).
 * - `POST /logout` revokes sessions server-side so replaying a copied cookie
 *   returns 401; key rotation and TTL expiration also revoke access server-side.
 * - `Secure` matches direct HTTPS or same-host HTTPS public origin behind a
 *   TLS terminator (ignoring `X-Forwarded-Proto`).
 * - `next` strictly rejects backslashes, controls, protocol-relative paths,
 *   dot-segment protocol escapes, non-local origins, and `/login*`/`/logout*`.
 */

import { describe, it, expect, beforeAll, afterAll } from "bun:test"

const SAVED_KEY = process.env.MERIDIAN_API_KEY
const TEST_KEY = "test-meridian-cookie-key"

beforeAll(() => {
  process.env.MERIDIAN_API_KEY = TEST_KEY
})

afterAll(() => {
  if (SAVED_KEY !== undefined) process.env.MERIDIAN_API_KEY = SAVED_KEY
  else delete process.env.MERIDIAN_API_KEY
})

const { createProxyServer } = await import("../proxy/server")
const {
  hasValidApiKey,
  createAdminSessionStore,
  safeNextPath,
  LOGIN_COOKIE,
} = await import("../proxy/auth")
const { isSecureCookieRequest, isSameOriginCookieWrite } = await import("../sameOrigin")

const GATED_ADMIN_JSON = "/settings/api/features"
const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString()

function cookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy()
  return (setCookie ?? "").split(";")[0] ?? ""
}

function cookieValueOnly(setCookie: string | null): string {
  const pair = cookiePair(setCookie)
  expect(pair.startsWith(`${LOGIN_COOKIE}=`)).toBe(true)
  return pair.slice(LOGIN_COOKIE.length + 1)
}

async function signIn(
  app: ReturnType<typeof createProxyServer>["app"],
  fields: Record<string, string> = { key: TEST_KEY, next: "/profiles" },
  options: {
    url?: string
    headers?: Record<string, string>
  } = {},
) {
  const url = options.url ?? "http://localhost/login"
  const parsed = new URL(url)
  return app.fetch(new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      Origin: parsed.origin,
      "Sec-Fetch-Site": "same-origin",
      ...options.headers,
    },
    body: form(fields),
  }))
}

describe("admin cookie login", () => {
  it("redirects browser HTML navigations across admin pages to /login with no-store", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    for (const [path, expected] of [
      ["/settings?tab=routing", "/settings?tab=routing"],
      ["/profiles", "/profiles"],
      ["/telemetry", "/telemetry"],
      ["/plugins", "/plugins"],
      ["/providers", "/providers"],
    ] as const) {
      const res = await app.fetch(new Request(`http://localhost${path}`, {
        headers: { Accept: "text/html,application/xhtml+xml" },
      }))
      expect(res.status).toBe(302)
      expect(res.headers.get("cache-control")).toBe("no-store")
      expect(res.headers.get("location")).toBe(`/login?next=${encodeURIComponent(expected)}`)
    }
  })

  it("still answers scripts, API routes, and bad key headers with 401 JSON", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`))
    expect(res.status).toBe(401)
    expect(((await res.json()) as { error: { type: string } }).error.type).toBe("authentication_error")

    const withBadHeader = await app.fetch(new Request("http://localhost/settings", {
      headers: { Accept: "text/html", "x-api-key": "wrong" },
    }))
    expect(withBadHeader.status).toBe(401)
  })

  it("serves GET /login without requiring auth and escapes next safely", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await app.fetch(new Request("http://localhost/login?next=%2Fprofiles"))
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    const html = await res.text()
    expect(html).toContain('action="/login"')
    expect(html).toContain('name="key"')
    expect(html).toContain('name="next" value="/profiles"')
    expect(html).not.toContain("MAC of the key")
  })

  it("refuses a wrong key without setting a cookie", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res = await signIn(app, { key: "not-the-key", next: "/profiles" })
    expect(res.status).toBe(401)
    expect(res.headers.get("set-cookie")).toBeNull()
    expect(await res.text()).toContain("not accepted")
  })

  it("mints distinct opaque random tokens with HttpOnly, SameSite=Strict, and no key disclosure", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const res1 = await signIn(app)
    const res2 = await signIn(app)
    expect(res1.status).toBe(302)
    expect(res1.headers.get("location")).toBe("/profiles")
    const setCookie1 = res1.headers.get("set-cookie") ?? ""
    const setCookie2 = res2.headers.get("set-cookie") ?? ""
    expect(setCookie1).toContain("HttpOnly")
    expect(setCookie1).toContain("SameSite=Strict")
    expect(setCookie1).toContain("Path=/")
    expect(setCookie1).toContain("Max-Age=2592000")
    expect(setCookie1).not.toContain("Secure")
    expect(setCookie1).not.toContain(TEST_KEY)

    const token1 = cookieValueOnly(setCookie1)
    const token2 = cookieValueOnly(setCookie2)
    expect(token1.length).toBeGreaterThanOrEqual(32)
    expect(token1).not.toBe(token2)
  })

  it("sets Secure on direct HTTPS and matching TLS-terminated public HTTPS origins, never trusting X-Forwarded-Proto", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })

    const directHttps = await signIn(app, { key: TEST_KEY, next: "/profiles" }, {
      url: "https://meridian.example/login",
    })
    expect(directHttps.status).toBe(302)
    expect(directHttps.headers.get("set-cookie") ?? "").toContain("Secure")

    const tlsTerminated = await signIn(app, { key: TEST_KEY, next: "/profiles" }, {
      url: "http://meridian.example/login",
      headers: { Origin: "https://meridian.example", "Sec-Fetch-Site": "same-origin" },
    })
    expect(tlsTerminated.status).toBe(302)
    expect(tlsTerminated.headers.get("set-cookie") ?? "").toContain("Secure")

    const tlsTerminatedPort443 = await signIn(app, { key: TEST_KEY, next: "/profiles" }, {
      url: "http://meridian.example:443/login",
      headers: { Origin: "https://meridian.example", "Sec-Fetch-Site": "same-origin" },
    })
    expect(tlsTerminatedPort443.status).toBe(302)
    expect(tlsTerminatedPort443.headers.get("set-cookie") ?? "").toContain("Secure")

    const spoofedForwardedProto = await signIn(app, { key: TEST_KEY, next: "/profiles" }, {
      url: "http://meridian.example/login",
      headers: {
        Origin: "http://meridian.example",
        "Sec-Fetch-Site": "same-origin",
        "X-Forwarded-Proto": "https",
      },
    })
    expect(spoofedForwardedProto.status).toBe(302)
    expect(spoofedForwardedProto.headers.get("set-cookie") ?? "").not.toContain("Secure")

    expect(isSecureCookieRequest(new Request("http://meridian.example/login", {
      method: "POST",
      headers: { Referer: "https://meridian.example/login" },
    }))).toBe(true)
    expect(isSecureCookieRequest(new Request("http://meridian.example/login", {
      method: "POST",
      headers: { Origin: "http://meridian.example", Referer: "https://meridian.example/login" },
    }))).toBe(false)
  })

  it("scopes the cookie strictly to admin UI and backing admin routes — never API or Antigravity routes", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const loginRes = await signIn(app)
    const cookie = cookiePair(loginRes.headers.get("set-cookie"))

    // Allowed admin HTML navigation and admin JSON/view reads
    const profilesHtml = await app.fetch(new Request("http://localhost/profiles", {
      headers: { Accept: "text/html", Cookie: cookie },
    }))
    expect(profilesHtml.status).toBe(200)
    expect(await profilesHtml.text()).toContain("meridian-header")

    const providersView = await app.fetch(new Request("http://localhost/providers/view?provider=all", {
      headers: { Accept: "text/html", Cookie: cookie },
    }))
    expect(providersView.status).toBe(200)
    expect(await providersView.text()).toContain("Claude")

    for (const path of [
      "/settings/api/features",
      "/profiles/list",
      "/telemetry/summary",
      "/plugins/list",
      "/providers/status",
      "/build-status",
      "/v1/usage/quota/all",
    ]) {
      const res = await app.fetch(new Request(`http://localhost${path}`, {
        headers: { Cookie: cookie },
      }))
      expect(res.status, `${path} should accept valid admin cookie`).toBe(200)
    }

    // Forbidden inference/API/operational routes — cookie MUST NOT grant access
    for (const [method, path, body] of [
      ["POST", "/v1/messages", "{}"],
      ["POST", "/messages", "{}"],
      ["POST", "/v1/chat/completions", "{}"],
      ["POST", "/v1/responses", "{}"],
      ["GET", "/v1/models", undefined],
      ["GET", "/v1/usage/quota", undefined],
      ["POST", "/v1/sessions/sess-1/cancel", "{}"],
      ["GET", "/metrics", undefined],
      ["POST", "/drain", "{}"],
      ["GET", "/antigravity/v1/models", undefined],
      ["POST", "/auth/refresh", "{}"],
    ] as const) {
      const res = await app.fetch(new Request(`http://localhost${path}`, {
        method,
        headers: {
          Cookie: cookie,
          Origin: "http://localhost",
          "Sec-Fetch-Site": "same-origin",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
      }))
      expect(res.status, `${method} ${path} must reject admin cookie with 401`).toBe(401)
    }

    // hasValidApiKey stays strictly header-only for standalone Antigravity & runtime backends.
    expect(hasValidApiKey(new Headers({ Cookie: cookie }))).toBe(false)
    expect(hasValidApiKey(new Headers({ "x-api-key": TEST_KEY }))).toBe(true)
    expect(hasValidApiKey(new Headers())).toBe(false)
  })

  it("rejects fabricated cookies and never rescues a wrong explicit key header with a valid cookie", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const cookie = cookiePair((await signIn(app)).headers.get("set-cookie"))

    const wrongCookie = await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: `${LOGIN_COOKIE}=forged-token` },
    }))
    expect(wrongCookie.status).toBe(401)

    const rawKeyCookie = await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: `${LOGIN_COOKIE}=${TEST_KEY}` },
    }))
    expect(rawKeyCookie.status).toBe(401)

    const headerWins = await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: cookie, "x-api-key": "wrong" },
    }))
    expect(headerWins.status).toBe(401)
  })

  it("revokes sessions server-side on logout, on key rotation, and across server restarts", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const cookie = cookiePair((await signIn(app)).headers.get("set-cookie"))

    expect((await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: cookie },
    }))).status).toBe(200)

    // Another server instance does not accept sessions issued by the first server.
    const { app: secondServer } = createProxyServer({ port: 0, host: "127.0.0.1" })
    expect((await secondServer.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: cookie },
    }))).status).toBe(401)

    // Key rotation immediately invalidates prior sessions.
    process.env.MERIDIAN_API_KEY = "rotated-key"
    try {
      expect((await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
        headers: { Cookie: cookie },
      }))).status).toBe(401)
    } finally {
      process.env.MERIDIAN_API_KEY = TEST_KEY
    }

    // Fresh sign-in, then same-origin logout, then replay copied cookie -> MUST 401!
    const freshCookie = cookiePair((await signIn(app)).headers.get("set-cookie"))
    const logoutRes = await app.fetch(new Request("http://localhost/logout", {
      method: "POST",
      headers: {
        Cookie: freshCookie,
        Origin: "http://localhost",
        "Sec-Fetch-Site": "same-origin",
      },
    }))
    expect(logoutRes.status).toBe(302)
    expect(logoutRes.headers.get("location")).toBe("/login")
    const clearCookie = logoutRes.headers.get("set-cookie") ?? ""
    expect(clearCookie.startsWith(`${LOGIN_COOKIE}=`)).toBe(true)
    expect(clearCookie).toMatch(/Max-Age=0|Expires=/)

    const replayAfterLogout = await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: freshCookie },
    }))
    expect(replayAfterLogout.status).toBe(401)
  })

  it("enforces server-side TTL expiration and bounded eviction in createAdminSessionStore", () => {
    let nowMs = 1_000_000
    const store = createAdminSessionStore({ ttlMs: 1000, maxSessions: 2, now: () => nowMs })
    const t1 = store.issue(TEST_KEY)
    nowMs = 1_000_500
    const t2 = store.issue(TEST_KEY)
    expect(store.verify(`${LOGIN_COOKIE}=${t1}`, TEST_KEY)).toBe(true)
    expect(store.verify(`${LOGIN_COOKIE}=${t2}`, TEST_KEY)).toBe(true)

    // Issuing a third evicts oldest active token (t1).
    nowMs = 1_000_800
    const t3 = store.issue(TEST_KEY)
    expect(store.size()).toBe(2)
    expect(store.verify(`${LOGIN_COOKIE}=${t1}`, TEST_KEY)).toBe(false)
    expect(store.verify(`${LOGIN_COOKIE}=${t2}`, TEST_KEY)).toBe(true)
    expect(store.verify(`${LOGIN_COOKIE}=${t3}`, TEST_KEY)).toBe(true)

    // Advance past t2 expiry (1_001_500) while t3 (1_001_800) stays valid, then past t3 expiry.
    nowMs = 1_001_500
    expect(store.verify(`${LOGIN_COOKIE}=${t2}`, TEST_KEY)).toBe(false)
    expect(store.verify(`${LOGIN_COOKIE}=${t3}`, TEST_KEY)).toBe(true)

    nowMs = 1_001_800
    expect(store.verify(`${LOGIN_COOKIE}=${t3}`, TEST_KEY)).toBe(false)
    expect(store.size()).toBe(0)

    // Revoke clears every matching session token present in the Cookie header.
    const a = store.issue(TEST_KEY)
    const b = store.issue(TEST_KEY)
    expect(store.revoke(`${LOGIN_COOKIE}=${a}; ${LOGIN_COOKIE}=${b}`)).toBe(true)
    expect(store.verify(`${LOGIN_COOKIE}=${a}`, TEST_KEY)).toBe(false)
    expect(store.verify(`${LOGIN_COOKIE}=${b}`, TEST_KEY)).toBe(false)
  })

  it("blocks CSRF on cookie-authenticated writes, /login, and /logout across sibling ports, sibling subdomains, cross-site, and headerless POSTs", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const cookie = cookiePair((await signIn(app)).headers.get("set-cookie"))
    const httpsCookie = cookiePair((await signIn(app, { key: TEST_KEY, next: "/profiles" }, {
      url: "https://app.corp.example/login",
    })).headers.get("set-cookie"))

    const csrfVectors: Array<{ url: string; headers: Record<string, string> }> = [
      // Sibling port on localhost (SameSite=Strict still sends cookies to another localhost port!)
      { url: "http://localhost/plugins/reload", headers: { Origin: "http://localhost:9999", "Sec-Fetch-Site": "same-site" } },
      // Cross-site request
      { url: "http://localhost/plugins/reload", headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" } },
      // Opaque origin
      { url: "http://localhost/plugins/reload", headers: { Origin: "null" } },
      // Headerless POST (neither Origin nor Referer)
      { url: "http://localhost/plugins/reload", headers: {} },
      // Mismatched Sec-Fetch-Site even with matching Origin
      { url: "http://localhost/plugins/reload", headers: { Origin: "http://localhost", "Sec-Fetch-Site": "same-site" } },
      // Matching Origin but foreign Referer ignored? Wait — Referer fallback checks invalid too:
      { url: "http://localhost/plugins/reload", headers: { Referer: "http://localhost:9999/attack" } },
    ]

    for (const vec of csrfVectors) {
      const res = await app.fetch(new Request(vec.url, {
        method: "POST",
        headers: { Cookie: cookie, ...vec.headers },
      }))
      expect(res.status, `CSRF vector ${JSON.stringify(vec.headers)} should 403`).toBe(403)
    }

    // Sibling subdomain on corporate eTLD+1 site must return 403.
    const siblingSubdomain = await app.fetch(new Request("https://app.corp.example/profiles/active", {
      method: "POST",
      headers: {
        Cookie: httpsCookie,
        Origin: "https://untrusted.corp.example",
        "Sec-Fetch-Site": "same-site",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ profile: "work" }),
    }))
    expect(siblingSubdomain.status).toBe(403)

    // Cross-site POST /plugins/reload, PUT /settings/api/routing, POST /v1/usage/quota/reset, POST /logout, POST /login
    for (const [method, path, body] of [
      ["POST", "/plugins/reload", undefined],
      ["POST", "/profiles/active", JSON.stringify({ profile: "work" })],
      ["PUT", "/settings/api/routing", JSON.stringify({ routing: "active" })],
      ["POST", "/v1/usage/quota/reset", JSON.stringify({ profile: "p", grantId: "g", requestId: "r" })],
      ["POST", "/logout", undefined],
      ["POST", "/login", form({ key: TEST_KEY, next: "/profiles" })],
    ] as const) {
      const res = await app.fetch(new Request(`http://localhost${path}`, {
        method,
        headers: {
          Cookie: cookie,
          Origin: "http://localhost:9999",
          "Sec-Fetch-Site": "same-site",
          ...(body ? { "Content-Type": path === "/login" ? "application/x-www-form-urlencoded" : "application/json" } : {}),
        },
        ...(body ? { body } : {}),
      }))
      expect(res.status, `Cross-origin ${method} ${path} should 403`).toBe(403)
    }

    // Rejected sibling-origin /logout MUST NOT revoke the active cookie!
    expect((await app.fetch(new Request(`http://localhost${GATED_ADMIN_JSON}`, {
      headers: { Cookie: cookie },
    }))).status).toBe(200)

    // Genuine same-origin cookie write works, and header-authenticated CLI/API writes without Origin still work.
    const sameOriginWrite = await app.fetch(new Request("http://localhost/plugins/reload", {
      method: "POST",
      headers: { Cookie: cookie, Origin: "http://localhost", "Sec-Fetch-Site": "same-origin" },
    }))
    expect(sameOriginWrite.status).toBe(200)

    const apiKeyWrite = await app.fetch(new Request("http://localhost/plugins/reload", {
      method: "POST",
      headers: { "x-api-key": TEST_KEY },
    }))
    expect(apiKeyWrite.status).toBe(200)

    expect(isSameOriginCookieWrite(new Request("http://meridian.example/plugins/reload", {
      method: "POST",
      headers: { Origin: "https://meridian.example", "Sec-Fetch-Site": "same-origin" },
    }))).toBe(true)
  })

  it("blocks open redirects including backslashes, controls, encoded inputs, dot collapses, and /logout on GET and POST /login", async () => {
    const badTargets = [
      "//evil.example/x",
      "///evil.example/x",
      "/\\evil.example/x",
      "/\\t/evil.example/x",
      "/\t/evil.example/x",
      "/profiles\r\nX-Injected: 1",
      "/a/..//evil.example",
      "https://evil.example",
      "/login",
      "/login/sub",
      "/logout",
      "/logout/sub",
      "settings",
      "",
    ]

    for (const next of badTargets) {
      expect(safeNextPath(next), `safeNextPath(${JSON.stringify(next)})`).toBe("/profiles")
    }
    expect(safeNextPath("/settings?tab=routing")).toBe("/settings?tab=routing")
    expect(safeNextPath("/login-extra")).toBe("/login-extra")

    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const cookie = cookiePair((await signIn(app)).headers.get("set-cookie"))

    // Authenticated GET /login must also sanitize encoded dangerous `next` values.
    for (const encoded of ["%2F%5Cevil.example%2Fx", "%2F%2Fevil.example%2Fx", "%2Fprofiles%0d%0aSet-Cookie%3A%20x%3D1"]) {
      const getRes = await app.fetch(new Request(`http://localhost/login?next=${encoded}`, {
        headers: { Cookie: cookie },
      }))
      expect(getRes.status).toBe(302)
      expect(getRes.headers.get("location")).toBe("/profiles")
    }

    for (const next of badTargets) {
      const postRes = await signIn(app, { key: TEST_KEY, next })
      expect(postRes.status).toBe(302)
      expect(postRes.headers.get("location")).toBe("/profiles")
    }

    const signedInValid = await app.fetch(new Request("http://localhost/login?next=%2Fsettings%3Ftab%3Drouting", {
      headers: { Cookie: cookie },
    }))
    expect(signedInValid.status).toBe(302)
    expect(signedInValid.headers.get("location")).toBe("/settings?tab=routing")
  })

  it("is inert when MERIDIAN_API_KEY is unset", async () => {
    delete process.env.MERIDIAN_API_KEY
    try {
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
      const page = await app.fetch(new Request("http://localhost/login?next=%2Fprofiles"))
      expect(page.status).toBe(302)
      expect(page.headers.get("location")).toBe("/profiles")
      const post = await signIn(app, { key: "anything", next: "/profiles" })
      expect(post.status).toBe(302)
      expect(post.headers.get("set-cookie")).toBeNull()
      expect(hasValidApiKey(new Headers())).toBe(true)
    } finally {
      process.env.MERIDIAN_API_KEY = TEST_KEY
    }
  })
})

import { expect, test } from "bun:test"
import { withClaudeCredentialPublication } from "../proxy/claudeCredentialPublication"
import { refreshOAuthToken, type CredentialStore, type CredentialsFile } from "../proxy/tokenRefresh"

test.each(["accessToken", "refreshToken"] as const)("a delayed rotation preserves the published grant after its %s changes", async changed => {
  const oauth = {
    accessToken: "fixture-old-access", refreshToken: "fixture-old-refresh", expiresAt: 1,
    subscriptionType: "max", rateLimitTier: "fixture-tier", planCheckedAt: Date.now(),
  }
  const previous = { claudeAiOauth: { ...oauth } }
  const login = { claudeAiOauth: { ...oauth, [changed]: "fixture-login-token" } }
  let stored: CredentialsFile = previous
  const store: CredentialStore = {
    async read() { return stored },
    async write(credentials) { stored = credentials; return true },
  }

  const originalFetch = globalThis.fetch
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  globalThis.fetch = Object.assign(async (url: Parameters<typeof fetch>[0]) => {
    if (String(url) !== "https://platform.claude.com/v1/oauth/token") throw new Error("Unexpected fixture request")
    started.resolve()
    return response.promise
  }, { preconnect: originalFetch.preconnect })
  const refreshing = refreshOAuthToken(store)
  try {
    await Promise.race([
      started.promise,
      refreshing.then(() => { throw new Error("Fixture refresh returned without a token exchange") }),
    ])
    await withClaudeCredentialPublication(store, () => store.write(structuredClone(login)))
    response.resolve(Response.json({ access_token: "fixture-older-rotation", expires_in: 3600 }))
    expect(await refreshing).toBe(false)
    expect(await store.read()).toEqual(login)
    expect(previous.claudeAiOauth).toEqual(oauth)
  } finally {
    response.resolve(new Response(null, { status: 400 }))
    try { await refreshing } finally { globalThis.fetch = originalFetch }
  }
})

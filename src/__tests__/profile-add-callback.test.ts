import { afterEach, beforeEach, expect, it } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  completeProfileAdd,
  completeProfileAddFromCallback,
  getProfileAddStatus,
  resetPendingAdds,
  startProfileAdd,
  type StartAddParams,
} from "../proxy/profileAdd"
import { LOGIN_RESULT_TTL_MS } from "../proxy/profileLogin"

const startedAt = 10_000
const browser = { hostHeader: "127.0.0.1:3457" } as const
const hostedCallback = "https://platform.claude.com/oauth/code/callback"
const issuedLoopback = "http://localhost:3457/callback"

function start(profileId: string, owner: object, client: Pick<StartAddParams, "hostHeader" | "serverPort"> = browser) {
  const result = startProfileAdd({ profiles: [], profileId, owner, now: startedAt, ...client })
  if (!result.ok) throw new Error(`Add did not start: ${result.code}`)
  const state = new URL(result.pasteAuthorizeUrl).searchParams.get("state")
  if (!state) throw new Error("Add issued no OAuth state")
  return { ...result, state }
}

function tokenEndpoint(response: Response | Promise<Response> = new Response(null, { status: 400 })) {
  const grants: unknown[] = []
  const fetchFn: typeof fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      expect(String(url)).toBe("https://platform.claude.com/v1/oauth/token")
      grants.push(JSON.parse(String(init?.body)))
      return response
    },
    { preconnect: globalThis.fetch.preconnect },
  )
  return { fetchFn, grants }
}

let configDir: string
let savedConfigDir: string | undefined

beforeEach(() => {
  savedConfigDir = process.env.MERIDIAN_CONFIG_DIR
  configDir = mkdtempSync(join(tmpdir(), "meridian-add-callback-"))
  process.env.MERIDIAN_CONFIG_DIR = configDir
  resetPendingAdds()
})

afterEach(() => {
  resetPendingAdds()
  if (savedConfigDir === undefined) delete process.env.MERIDIAN_CONFIG_DIR
  else process.env.MERIDIAN_CONFIG_DIR = savedConfigDir
  rmSync(configDir, { recursive: true, force: true })
})

it.each(["meridian.example.com", "127.1:3457"])("requires a probe for Add Host %s", hostHeader => {
  const owner = {}
  const add = start("work", owner, { hostHeader, serverPort: 3456 })

  expect(add).toMatchObject({ mode: "paste", decision: "probe" })
  expect(add.authorizeUrl).toBe(add.pasteAuthorizeUrl)
  expect(add.loopbackProbeUrl).toBe(`http://localhost:3456/profiles/add/status?addId=${add.addId}`)
  const redirect = new URL(add.loopbackAuthorizeUrl ?? "")
  const paste = new URL(add.pasteAuthorizeUrl)
  expect(paste.searchParams.get("redirect_uri")).toBe(hostedCallback)
  expect(redirect.searchParams.get("redirect_uri")).toBe("http://localhost:3456/callback")
  expect(redirect.searchParams.get("state")).toBe(add.state)
  expect(redirect.searchParams.get("code_challenge")).toBe(paste.searchParams.get("code_challenge"))
})

it.each(["localhost:3457", "127.0.0.1:3457"])("redirects directly from Add Host %s using the browser's port", hostHeader => {
  const add = start("work", {}, { hostHeader, serverPort: 3456 })

  expect(add).toMatchObject({ mode: "redirect", decision: "direct" })
  expect(new URL(add.authorizeUrl).searchParams.get("redirect_uri")).toBe(issuedLoopback)
})

it("leaves an app's drafts untouched by another app or a callback without loopback evidence", async () => {
  const owner = {}
  const other = {}
  const draft = start("work", owner)
  const pasteOnly = start("remote", owner, {})
  start("work", other)
  const { fetchFn, grants } = tokenEndpoint()
  const evidence = { code: "fixture-code", fetchFn, now: startedAt }

  expect(draft).toMatchObject({ mode: "redirect", decision: "direct" })
  expect(pasteOnly).toMatchObject({ mode: "paste", decision: "unavailable" })
  expect(pasteOnly.loopbackProbeUrl).toBeUndefined()
  expect(await completeProfileAdd({ addId: draft.addId, input: "fixture-code", owner: other, now: startedAt, fetchFn }))
    .toMatchObject({ ok: false, code: "expired_add" })
  for (const [state, callbackOwner] of [[draft.state, other], ["unknown", owner], [pasteOnly.state, owner]] as const) {
    expect(await completeProfileAddFromCallback({ ...evidence, state, owner: callbackOwner }))
      .toMatchObject({ ok: false, code: "expired_add" })
  }
  expect(getProfileAddStatus(draft.addId, startedAt, other)).toBeNull()
  expect(getProfileAddStatus(draft.addId, startedAt, owner)).toEqual({ status: "waiting", profileId: "work" })
  expect(getProfileAddStatus(pasteOnly.addId, startedAt, owner)).toEqual({ status: "waiting", profileId: "remote" })
  expect(grants).toEqual([])
})

it("redeems a callback once and retains only the failed outcome after exchange", async () => {
  const owner = {}
  const draft = start("work", owner)
  const token = Promise.withResolvers<Response>()
  const { fetchFn, grants } = tokenEndpoint(token.promise)
  const callback = { state: draft.state, code: "fixture-code", owner, now: draft.expiresAt - 1 }
  const completion = completeProfileAddFromCallback({ ...callback, fetchFn })

  try {
    expect(grants).toEqual([expect.objectContaining({ code: "fixture-code", redirect_uri: issuedLoopback })])
    const replay = tokenEndpoint()
    expect(await completeProfileAddFromCallback({ ...callback, fetchFn: replay.fetchFn }))
      .toMatchObject({ ok: false, code: "expired_add" })
    expect(replay.grants).toEqual([])
    expect(getProfileAddStatus(draft.addId, draft.expiresAt, owner)).toEqual({ status: "waiting", profileId: "work" })
  } finally {
    token.resolve(Response.json({ error: "private-provider-detail" }, { status: 400 }))
    await completion
  }

  const result = await completion
  if (result.ok) throw new Error("Expected the token endpoint to refuse the exchange")
  expect(result.code).toBe("exchange_failed")
  expect(result.message).not.toContain("private-provider-detail")
  expect(getProfileAddStatus(draft.addId, draft.expiresAt, owner))
    .toEqual({ status: "failed", profileId: "work", code: "exchange_failed", error: result.message })
  expect(getProfileAddStatus(draft.addId, callback.now + LOGIN_RESULT_TTL_MS, owner)).toBeNull()
})

it.each([
  ["http://localhost:9999/callback", issuedLoopback],
  [hostedCallback, hostedCallback],
] as const)("binds a pasted %s code to the selected issued redirect URI", async (input, redirectUri) => {
  const owner = {}
  const draft = start("work", owner)
  const pasted = new URL(input)
  pasted.searchParams.set("code", "fixture-code")
  pasted.searchParams.set("state", draft.state)
  const { fetchFn, grants } = tokenEndpoint()

  expect(await completeProfileAdd({ addId: draft.addId, input: pasted.href, now: startedAt, owner, fetchFn }))
    .toMatchObject({ ok: false, code: "exchange_failed" })
  expect(grants).toEqual([expect.objectContaining({ code: "fixture-code", redirect_uri: redirectUri })])
})

it("refuses a callback at the exact draft expiry without redeeming it", async () => {
  const owner = {}
  const draft = start("work", owner)
  const { fetchFn, grants } = tokenEndpoint()

  expect(await completeProfileAddFromCallback({ state: draft.state, code: "fixture-code", owner, now: draft.expiresAt, fetchFn }))
    .toMatchObject({ ok: false, code: "expired_add" })
  expect(getProfileAddStatus(draft.addId, draft.expiresAt, owner)).toBeNull()
  expect(grants).toEqual([])
})

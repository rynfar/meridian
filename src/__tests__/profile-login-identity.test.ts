import { afterEach, beforeEach, expect, it } from "bun:test"
import { linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { rememberOrganization } from "../proxy/organizationName"
import { OAUTH_TOKEN_URL } from "../proxy/profileCli"
import {
  completeProfileLogin,
  completeProfileLoginFromCallback,
  getProfileLoginStatus,
  resetPendingLogins,
  startProfileLogin,
} from "../proxy/profileLogin"
import { resetDiskProfileDiscovery } from "../proxy/profiles"
import { createPlatformCredentialStore, setCredentialStorePlatformForTests } from "../proxy/tokenRefresh"

const displayIdentity = { name: "Fixture Workspace", email: "shared@example.invalid" } as const
type ProviderIdentity = { readonly accountUuid: string; readonly organizationUuid: string }
type ProfileIdentity = ProviderIdentity & { readonly id: string }
const accountA = {
  id: "account-a",
  accountUuid: "11111111-1111-4111-8111-111111111111",
  organizationUuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
} as const
const accountB = {
  id: "account-b",
  accountUuid: "22222222-2222-4222-8222-222222222222",
  organizationUuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
} as const
const otherAccount = {
  accountUuid: "33333333-3333-4333-8333-333333333333",
  organizationUuid: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
} as const
const authorizationCode = "fixture-authorization-code"

let root: string
let now: number
let restoreFixture: () => void

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "meridian-login-identity-"))
  now = Date.now()
  const previousConfig = process.env.MERIDIAN_CONFIG_DIR
  const previousClaudeConfig = process.env.CLAUDE_CONFIG_DIR
  const previousFetch = globalThis.fetch
  restoreFixture = () => {
    globalThis.fetch = previousFetch
    resetPendingLogins()
    setCredentialStorePlatformForTests(null)
    if (previousConfig === undefined) delete process.env.MERIDIAN_CONFIG_DIR
    else process.env.MERIDIAN_CONFIG_DIR = previousConfig
    if (previousClaudeConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previousClaudeConfig
    rmSync(root, { recursive: true, force: true })
  }
  process.env.MERIDIAN_CONFIG_DIR = join(root, "meridian")
  process.env.CLAUDE_CONFIG_DIR = join(root, "default-claude")
  resetDiskProfileDiscovery()
  setCredentialStorePlatformForTests("linux")
})

afterEach(() => restoreFixture())

function seedExpiredProfile(identity: ProfileIdentity, expiresAt: number) {
  const { id, ...uuidPair } = identity
  const claudeConfigDir = join(root, id)
  const path = join(claudeConfigDir, ".credentials.json")
  const profile = { id, claudeConfigDir }
  const oauth = {
    accessToken: `fixture-${id}-old-access`, refreshToken: `fixture-${id}-old-refresh`, expiresAt,
    scopes: ["user:inference", "user:profile"],
  }
  mkdirSync(claudeConfigDir)
  const before = JSON.stringify({ claudeAiOauth: oauth }, null, 2) + "\n"
  writeFileSync(path, before, { mode: 0o600 })
  rememberOrganization(id, { ...displayIdentity, ...uuidPair }, expiresAt, {
    storeKey: createPlatformCredentialStore(profile).refreshKey,
    accessToken: oauth.accessToken,
  })
  return { profile, path, oauth, before }
}

function accountProfile({ accountUuid, organizationUuid }: ProviderIdentity): Response {
  return Response.json({
    account: { uuid: accountUuid, email: displayIdentity.email },
    organization: { uuid: organizationUuid, name: displayIdentity.name, organization_type: "claude_max" },
  })
}

function mockGrantFor(account: string, profileResponse: () => Response | Promise<Response>, options: {
  readonly prior?: { readonly accessToken: string; readonly identity: ProviderIdentity }
  readonly tokenIdentity?: Partial<ProviderIdentity>
} = {}) {
  const issued = {
    accessToken: `fixture-${account}-new-access`, refreshToken: `fixture-${account}-new-refresh`, expiresAt: now + 3_600_000,
  }
  const fetchFn: typeof fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(input.toString(), init)
    if (request.url === OAUTH_TOKEN_URL && request.method === "POST") {
      const grant: unknown = await request.json()
      if (typeof grant !== "object" || grant === null || !("grant_type" in grant) || !("code" in grant)
        || grant.grant_type !== "authorization_code" || grant.code !== authorizationCode) {
        return Response.json({ error: "invalid_grant" }, { status: 400 })
      }
      return Response.json({
        access_token: issued.accessToken, refresh_token: issued.refreshToken,
        expires_at: issued.expiresAt, scope: "user:inference user:profile",
        account: { uuid: options.tokenIdentity?.accountUuid }, organization: { uuid: options.tokenIdentity?.organizationUuid },
      })
    }
    if (request.url === "https://api.anthropic.com/api/oauth/profile" && request.method === "GET") {
      const bearer = request.headers.get("authorization")
      if (bearer === `Bearer ${issued.accessToken}`) return profileResponse()
      if (options.prior && bearer === `Bearer ${options.prior.accessToken}`) return accountProfile(options.prior.identity)
      return new Response(null, { status: 401 })
    }
    throw new Error(`Unexpected fixture request: ${request.method} ${request.url}`)
  }, { preconnect: () => { throw new Error("Unexpected fixture preconnect") } })
  globalThis.fetch = fetchFn
  return { fetchFn, issued }
}

async function completeRenewal(
  profiles: ReturnType<typeof seedExpiredProfile>["profile"][], fetchFn: typeof fetch,
  { mode = "paste", profileId = accountA.id }: { readonly mode?: "paste" | "redirect"; readonly profileId?: string } = {},
) {
  const started = startProfileLogin({
    profiles, profileId, hostHeader: mode === "redirect" ? "localhost:3456" : "meridian.example.invalid", now,
  })
  if (!started.ok) throw new Error(`Fixture login did not start: ${started.code}`)
  const state = new URL(started.authorizeUrl).searchParams.get("state")
  if (!state) throw new Error("Fixture login has no OAuth state")
  const completion = mode === "paste"
    ? await completeProfileLogin({ loginId: started.loginId, input: authorizationCode, fetchFn, now })
    : await completeProfileLoginFromCallback({ state, code: authorizationCode, fetchFn, now })
  return { completion, status: getProfileLoginStatus(started.loginId, now) }
}

it.each(["paste", "redirect"] as const)("via %s, renews the verified account without overwriting the requested profile", async mode => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)
  const { fetchFn, issued } = mockGrantFor("b", () => accountProfile(accountB))

  const result = await completeRenewal([a.profile, b.profile], fetchFn, { mode })

  const storedInB = await createPlatformCredentialStore(b.profile).read()
  const rerouted = { profileId: b.profile.id, requestedProfileId: a.profile.id, warning: expect.stringMatching(/\S/) }
  expect({ ...result, aBytes: readFileSync(a.path, "utf-8"), bOAuth: storedInB?.claudeAiOauth }).toMatchObject({
    completion: { ok: true, ...rerouted }, status: { status: "completed", ...rerouted }, aBytes: a.before, bOAuth: issued,
  })
})

type SeededProfile = ReturnType<typeof seedExpiredProfile>

async function expectRenewedAsRequested([a, ...others]: [SeededProfile, ...SeededProfile[]], grant: ReturnType<typeof mockGrantFor>) {
  const result = await completeRenewal([a, ...others].map(item => item.profile), grant.fetchFn)
  expect(result).toEqual({ completion: { ok: true, profileId: a.profile.id }, status: { status: "completed", profileId: a.profile.id } })
  expect((await createPlatformCredentialStore(a.profile).read())?.claudeAiOauth).toMatchObject(grant.issued)
  for (const other of others) expect(readFileSync(other.path, "utf-8")).toBe(other.before)
}

it("renews the requested profile when its credential and the new grant attest the same account", async () => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)

  await expectRenewedAsRequested([a, b], mockGrantFor("a", () => accountProfile(accountA), {
    tokenIdentity: { ...accountA, organizationUuid: accountA.organizationUuid.toUpperCase() },
  }))
})

const refusals = [
  { reason: "unmatched account and organization", response: () => accountProfile(otherAccount), code: "renewal_identity_mismatch" },
  {
    reason: "the same account UUID and display labels but a different organization UUID",
    response: () => accountProfile({ ...accountA, organizationUuid: otherAccount.organizationUuid }), code: "renewal_identity_mismatch",
  },
  {
    reason: "contradictory token and profile UUIDs, even when the profile response matches an alternate",
    response: () => accountProfile(accountB), tokenIdentity: { organizationUuid: accountA.organizationUuid }, code: "renewal_identity_unverified",
  },
  {
    reason: "a partial account UUID mismatch without an organization UUID",
    response: () => Response.json({ account: { uuid: accountB.accountUuid } }), code: "renewal_identity_mismatch",
  },
  {
    reason: "a partial organization UUID mismatch without an account UUID",
    response: () => Response.json({ organization: { uuid: accountB.organizationUuid } }), code: "renewal_identity_mismatch",
  },
  {
    reason: "two other profiles holding the verified account", response: () => accountProfile(accountB),
    extraProfile: { ...accountB, id: "account-b-duplicate" }, code: "renewal_identity_ambiguous",
  },
]

it.each(refusals)("leaves every credential untouched on $reason", async ({ response, extraProfile, code, tokenIdentity }) => {
  const profiles = [seedExpiredProfile(accountA, now - 120_000), seedExpiredProfile(accountB, now - 60_000)]
  if (extraProfile) profiles.push(seedExpiredProfile(extraProfile, now - 30_000))
  const { fetchFn } = mockGrantFor("refused", response, { tokenIdentity })

  const result = await completeRenewal(profiles.map(item => item.profile), fetchFn)

  expect({ ...result, bytes: profiles.map(item => readFileSync(item.path, "utf-8")) }).toMatchObject({
    bytes: profiles.map(item => item.before),
    completion: { ok: false, status: 409, code }, status: { status: "failed", profileId: accountA.id, code },
  })
})

it.each([
  { reason: "unavailable fresh identity", response: () => new Response(null, { status: 503 }) },
  { reason: "malformed fresh identity", response: () => Response.json({ account: { uuid: accountA.accountUuid }, organization: { uuid: 123 } }) },
])("renews the requested profile on $reason without touching another profile", async ({ response }) => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)

  await expectRenewedAsRequested([a, b], mockGrantFor("a", response))
})

it.each([
  { reason: "the requested profile's recorded account", identity: accountA, code: undefined },
  { reason: "a different account", identity: otherAccount, code: "renewal_identity_mismatch" },
])("uses the last recorded account for a replaced, expired bearer with no live evidence: $reason", async ({ identity, code }) => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const replacement = JSON.stringify({ claudeAiOauth: { ...a.oauth, accessToken: "fixture-different-expired-bearer" } })
  writeFileSync(a.path, replacement)
  const grant = mockGrantFor("a", () => accountProfile(identity))

  if (code === undefined) {
    await expectRenewedAsRequested([a], grant)
    return
  }
  const result = await completeRenewal([a.profile], grant.fetchFn)
  expect({ ...result, bytes: readFileSync(a.path, "utf-8") }).toMatchObject({
    bytes: replacement, completion: { ok: false, status: 409, code },
    status: { status: "failed", profileId: a.profile.id, code },
  })
})

it("prefers the live identity of a same-expiry replacement to the profile's last recorded account", async () => {
  const a = seedExpiredProfile(accountA, now + 120_000)
  const accessToken = "fixture-different-live-bearer"
  const replacement = JSON.stringify({ claudeAiOauth: { ...a.oauth, accessToken } })
  writeFileSync(a.path, replacement)
  const { fetchFn } = mockGrantFor("a", () => accountProfile(accountA), { prior: { accessToken, identity: otherAccount } })

  const result = await completeRenewal([a.profile], fetchFn)

  const code = "renewal_identity_mismatch"
  expect({ ...result, bytes: readFileSync(a.path, "utf-8") }).toMatchObject({
    bytes: replacement, completion: { ok: false, status: 409, code },
    status: { status: "failed", profileId: a.profile.id, code },
  })
})

it("renews an expired login whose last account record was copied without a credential binding", async () => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  rememberOrganization(a.profile.id, { ...displayIdentity, accountUuid: accountA.accountUuid, organizationUuid: accountA.organizationUuid }, a.oauth.expiresAt)

  await expectRenewedAsRequested([a], mockGrantFor("a", () => accountProfile(accountA)))
})

it("renews the requested profile when its prior identity is unknown and an alternate matches only historically", async () => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)
  rmSync(join(root, "meridian", "organizations.json"))
  rememberOrganization(b.profile.id, { ...displayIdentity, ...accountB }, b.oauth.expiresAt)

  await expectRenewedAsRequested([a, b], mockGrantFor("b", () => accountProfile(accountB)))
})

it.each([false, true])("redirects a historical match only if the live bearer verifies it (verified=%s)", async verified => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now + 120_000)
  rememberOrganization(b.profile.id, { ...displayIdentity, ...accountB }, b.oauth.expiresAt)
  const prior = verified ? { accessToken: b.oauth.accessToken, identity: accountB } : undefined
  const { fetchFn, issued } = mockGrantFor("b", () => accountProfile(accountB), { prior })

  const result = await completeRenewal([a.profile, b.profile], fetchFn)

  expect(readFileSync(a.path, "utf-8")).toBe(a.before)
  if (verified) {
    const redirected = { profileId: b.profile.id, requestedProfileId: a.profile.id }
    expect(result).toMatchObject({ completion: { ok: true, ...redirected }, status: { status: "completed", ...redirected } })
    expect((await createPlatformCredentialStore(b.profile).read())?.claudeAiOauth).toMatchObject(issued)
  } else {
    const code = "renewal_identity_mismatch"
    expect(result).toMatchObject({ completion: { ok: false, status: 409, code }, status: { status: "failed", profileId: a.profile.id, code } })
    expect(readFileSync(b.path, "utf-8")).toBe(b.before)
  }
})

it("refuses same-profile renewal if another store acquires a hard link to the requested file during exchange", async () => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)
  const { fetchFn } = mockGrantFor("a", () => {
    const alias = `${b.path}.alias`
    linkSync(a.path, alias)
    renameSync(alias, b.path)
    return accountProfile(accountA)
  })

  const result = await completeRenewal([a.profile, b.profile], fetchFn)

  const code = "renewal_shared_store"
  expect(result).toMatchObject({ completion: { ok: false, status: 409, code }, status: { status: "failed", profileId: a.profile.id, code } })
  expect([a, b].map(item => readFileSync(item.path, "utf-8"))).toEqual([a.before, a.before])
})

it("completes both independent renewals when one profile atomically publishes during the other's exchange", async () => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)
  const priorInode = statSync(b.path, { bigint: true }).ino
  const profiles = [a.profile, b.profile]
  const grantB = mockGrantFor("b", () => accountProfile(accountB))
  let resultB: Awaited<ReturnType<typeof completeRenewal>> | undefined
  const grantA = mockGrantFor("a", async () => {
    resultB = await completeRenewal(profiles, grantB.fetchFn, { profileId: b.profile.id })
    return accountProfile(accountA)
  })

  const resultA = await completeRenewal(profiles, grantA.fetchFn)

  expect(resultA).toEqual({ completion: { ok: true, profileId: a.profile.id }, status: { status: "completed", profileId: a.profile.id } })
  expect(resultB).toEqual({ completion: { ok: true, profileId: b.profile.id }, status: { status: "completed", profileId: b.profile.id } })
  expect(statSync(b.path, { bigint: true }).ino).not.toBe(priorInode)
  expect((await createPlatformCredentialStore(a.profile).read())?.claudeAiOauth).toMatchObject(grantA.issued)
  expect((await createPlatformCredentialStore(b.profile).read())?.claudeAiOauth).toMatchObject(grantB.issued)
})

it.each(["credential", "configured directory"] as const)("leaves all stores intact when the matched profile's %s changes during exchange", async change => {
  const a = seedExpiredProfile(accountA, now - 120_000)
  const b = seedExpiredProfile(accountB, now - 60_000)
  const moved = seedExpiredProfile({ ...accountB, id: "account-b-moved" }, now - 30_000)
  const profiles = [a.profile, b.profile]
  const replacement = JSON.stringify({ claudeAiOauth: { ...b.oauth, accessToken: "fixture-concurrent-access" } })
  const { fetchFn } = mockGrantFor("b", () => {
    if (change === "credential") writeFileSync(b.path, replacement)
    else profiles[1] = { id: b.profile.id, claudeConfigDir: moved.profile.claudeConfigDir }
    return accountProfile(accountB)
  })

  const result = await completeRenewal(profiles, fetchFn)

  expect({ ...result, bytes: [a, b, moved].map(item => readFileSync(item.path, "utf-8")) }).toMatchObject({
    bytes: [a.before, change === "credential" ? replacement : b.before, moved.before],
    completion: { ok: false, status: 409, code: "renewal_target_changed" },
    status: { status: "failed", profileId: a.profile.id, code: "renewal_target_changed" },
  })
})

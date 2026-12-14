import { statSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { configPath } from "../configDir"
import { claudeLog } from "../logger"
import { canonicalCredentialPath, withClaudeCredentialPublication } from "./claudeCredentialPublication"
import { isCredentialsReadOnly } from "./credentialsMode"
import { fetchOAuthProfile } from "./oauthPlan"
import { extractAccountIdentity, organizationNames, organizationRecordMatchesCredential, rememberOrganization } from "./organizationName"
import { persistLoginCredentials, type OAuthRedeemResult } from "./profileCli"
import { readProfileConfigForUpdate, withProfileConfigLock } from "./profileConfigStore"
import { discoversDiskProfiles, type ProfileConfig } from "./profiles"
import { createPlatformCredentialStore, type CredentialsFile } from "./tokenRefresh"

const renewalRefusals = {
  renewal_identity_mismatch: "That Claude account does not match a local profile. No credentials were changed. Try again with the right account, or use Add to sign in to a new profile.",
  renewal_identity_unverified: "Could not verify the Claude account and organization for this renewal. No credentials were changed. Try again, or use Add to sign in to a new profile.",
  renewal_identity_ambiguous: "More than one local profile matches that Claude account. No credentials were changed. Start renewal from the profile you want to renew.",
  renewal_shared_store: "A profile involved in this renewal shares its credential store. No credentials were changed. Use a profile with its own credential store.",
  renewal_target_changed: "Could not confirm the profile and its credentials are unchanged. No credentials were changed by this renewal. Start again from Profiles.",
} as const

export type RenewalErrorCode = keyof typeof renewalRefusals

export function renewalRefusal(code: RenewalErrorCode) {
  return { ok: false as const, code, status: 409, message: renewalRefusals[code] }
}

type RenewalBinding = {
  readonly id: string
  readonly directory?: string
  readonly key: string
  readonly realPath?: string
  readonly inode?: string
}

type RenewalRoster = {
  readonly profiles: readonly ProfileConfig[]
  readonly bindings: ReadonlyMap<string, RenewalBinding>
  readonly file?: string
}

export type RenewalTarget = {
  readonly binding: RenewalBinding
  readonly configured?: readonly ProfileConfig[]
  readonly file?: string
}

function fileInode(path: string): string | undefined {
  try {
    const stat = statSync(path, { bigint: true })
    return `${stat.dev}:${stat.ino}`
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error
    return undefined
  }
}

export function readRenewalRoster(configured: readonly ProfileConfig[] = []): RenewalRoster | undefined {
  try {
    const file = discoversDiskProfiles() ? configPath("profiles.json") : undefined
    const configIds = new Set(configured.map(profile => profile.id))
    const disk = file && fileInode(file) ? readProfileConfigForUpdate(file) : []
    const profiles = [...configured, ...disk.filter(profile => !configIds.has(profile.id))]
    if (new Set(profiles.map(profile => profile.id)).size !== profiles.length) return undefined
    const bindings = new Map<string, RenewalBinding>()
    for (const profile of profiles) {
      if (profile.oauthToken || (profile.type !== undefined && profile.type !== "claude-max")) continue
      if (profile.claudeConfigDir !== undefined && typeof profile.claudeConfigDir !== "string") return undefined
      const directory = profile.claudeConfigDir || process.env.CLAUDE_CONFIG_DIR
      const { refreshKey: key } = createPlatformCredentialStore({ claudeConfigDir: directory })
      if (!key) return undefined
      const path = key.startsWith("file:") ? key.slice("file:".length) : undefined
      bindings.set(profile.id, { id: profile.id, directory, key, realPath: path && canonicalCredentialPath(path), inode: path && fileInode(path) })
    }
    return { file, profiles, bindings }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return undefined
  }
}

function sharedStore(binding: RenewalBinding, roster: RenewalRoster): boolean {
  return [...roster.bindings.values()].some(other => other.id !== binding.id && (
    other.key === binding.key
    || (binding.realPath !== undefined && other.realPath === binding.realPath)
    || (binding.inode !== undefined && other.inode === binding.inode)
  ))
}

function currentRoster(target: RenewalTarget, before?: RenewalRoster): RenewalRoster | undefined {
  const roster = readRenewalRoster(target.configured)
  if (!roster || roster.file !== target.file || !isDeepStrictEqual(roster.bindings.get(target.binding.id), target.binding)) return undefined
  return before && !isDeepStrictEqual(roster.bindings, before.bindings) ? undefined : roster
}

type Candidate = { readonly binding: RenewalBinding; readonly credentials: CredentialsFile | null }

export async function observeRenewalTargets(target: RenewalTarget) {
  const roster = currentRoster(target)
  if (!roster) return renewalRefusal("renewal_target_changed")
  if (sharedStore(target.binding, roster)) return renewalRefusal("renewal_shared_store")
  const candidates = await Promise.all([...roster.bindings.values()].filter(binding => binding.directory).map(async (binding): Promise<Candidate> => {
    const store = createPlatformCredentialStore({ claudeConfigDir: binding.directory })
    return { binding, credentials: structuredClone(await store.read()) }
  }))
  return { ok: true as const, target, roster, candidates }
}

type ObservedTargets = Extract<Awaited<ReturnType<typeof observeRenewalTargets>>, { ok: true }>
type RedeemedLogin = Extract<OAuthRedeemResult, { ok: true }>
type Identity = { readonly accountUuid: string; readonly organizationUuid: string }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function verifiedUuid(value: string | null | undefined): string | undefined {
  return value && UUID.test(value) ? value : undefined
}

function verifiedPair(evidence: { readonly accountUuid?: string | null; readonly organizationUuid?: string | null } | undefined): Identity | undefined {
  const accountUuid = verifiedUuid(evidence?.accountUuid)
  const organizationUuid = verifiedUuid(evidence?.organizationUuid)
  return accountUuid && organizationUuid ? { accountUuid, organizationUuid } : undefined
}

function freshIdentity({ tokenIdentity, profileIdentity }: RedeemedLogin): Identity | undefined {
  for (const key of ["accountUuid", "organizationUuid"] as const) {
    const token = verifiedUuid(tokenIdentity[key])
    const profile = verifiedUuid(profileIdentity[key])
    if (token && profile && token !== profile) return undefined
  }
  return verifiedPair(profileIdentity) ?? verifiedPair(tokenIdentity)
}

type IdentityLookup = { readonly records: ReturnType<typeof organizationNames>; readonly fetchFn?: typeof fetch; readonly now: number }

async function storedIdentity(candidate: Candidate, lookup: IdentityLookup): Promise<Identity | undefined> {
  const record = lookup.records[candidate.binding.id]
  const lastKnown = verifiedPair(record)
  const oauth = candidate.credentials?.claudeAiOauth
  if (typeof oauth?.accessToken === "string" && oauth.accessToken && Number.isFinite(oauth.expiresAt)) {
    if (lastKnown && organizationRecordMatchesCredential(record, oauth.expiresAt, { storeKey: candidate.binding.key, accessToken: oauth.accessToken })) {
      return lastKnown
    }
    if (oauth.expiresAt > lookup.now) {
      const profile = await fetchOAuthProfile(oauth.accessToken, lookup.fetchFn, false)
      return verifiedPair(extractAccountIdentity(profile?.body)) ?? lastKnown
    }
  }
  return lastKnown
}

function matches(want: Identity, actual: Identity | undefined): boolean {
  return actual !== undefined && want.accountUuid === actual.accountUuid && want.organizationUuid === actual.organizationUuid
}

export async function publishClaudeRenewal(observed: ObservedTargets, redeemed: RedeemedLogin, options: {
  readonly fetchFn?: typeof fetch
  readonly now?: number
}) {
  const { target, roster, candidates } = observed
  const requestedId = target.binding.id
  const requested = candidates.find(candidate => candidate.binding.id === requestedId)
  if (!requested || !currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")

  const identity = freshIdentity(redeemed)
  let selected = requested
  if (!identity) {
    claudeLog("renewal.identity_unverified", { profile: requestedId, missing: "fresh" })
  } else {
    const lookup = { records: organizationNames(), fetchFn: options.fetchFn, now: options.now ?? Date.now() }
    const priorIdentity = await storedIdentity(requested, lookup)
    if (!currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")
    if (!matches(identity, priorIdentity)) {
      const alternatives = await Promise.all(candidates.filter(candidate => candidate !== requested).map(async candidate =>
        matches(identity, await storedIdentity(candidate, lookup)) ? candidate : undefined))
      if (!currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")
      const [match, competing] = alternatives.filter(candidate => candidate !== undefined)
      if (competing) return renewalRefusal("renewal_identity_ambiguous")
      if (match) selected = match
      else if (priorIdentity) return renewalRefusal("renewal_identity_mismatch")
      else claudeLog("renewal.identity_unverified", { profile: requestedId, missing: "stored" })
    }
  }
  if (sharedStore(selected.binding, roster)) return renewalRefusal("renewal_shared_store")

  const publish = async () => {
    if (!currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")
    const store = createPlatformCredentialStore({ claudeConfigDir: selected.binding.directory })
    return withClaudeCredentialPublication(store, async () => {
      const relevant = selected === requested ? [] : candidates.filter(candidate => candidate !== selected)
      const unchanged = await Promise.all(relevant.map(async candidate => {
        const current = createPlatformCredentialStore({ claudeConfigDir: candidate.binding.directory })
        return isDeepStrictEqual(candidate.credentials, await current.read())
      }))
      if (unchanged.some(same => !same)) return renewalRefusal("renewal_target_changed")
      const latest = await store.read()
      if (isCredentialsReadOnly() || store.refreshKey !== selected.binding.key || !isDeepStrictEqual(selected.credentials, latest)
        || !currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")
      const written = await persistLoginCredentials(store, redeemed.credentials, false)
      const profileId = selected.binding.id
      if (!written.ok) return { ok: false as const, code: "write_failed" as const, status: 500,
        message: `Signed in, but the credentials for "${profileId}" could not be written.` }

      if (identity) {
        const { accessToken, expiresAt } = redeemed.credentials.claudeAiOauth
        rememberOrganization(profileId, { ...identity, name: redeemed.profileIdentity.name, email: redeemed.profileIdentity.email },
          expiresAt, { storeKey: store.refreshKey, accessToken })
      }
      return { ok: true as const, profileId, ...(profileId === requestedId ? {} : {
        requestedProfileId: requestedId,
        warning: `You signed in as ${profileId}, so ${profileId} was renewed instead. ${requestedId} still needs renewal.`,
      }) }
    })
  }

  return target.file ? withProfileConfigLock(target.file, publish) : publish()
}

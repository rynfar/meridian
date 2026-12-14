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

function currentRoster(target: RenewalTarget, before?: RenewalRoster, selected = target.binding): RenewalRoster | undefined {
  const roster = readRenewalRoster(target.configured)
  if (!roster || roster.file !== target.file || !isDeepStrictEqual(roster.bindings.get(target.binding.id), target.binding)) return undefined
  if (!before) return roster
  if (selected.id !== target.binding.id) return isDeepStrictEqual(roster.bindings, before.bindings) ? roster : undefined
  if (roster.bindings.size !== before.bindings.size) return undefined
  for (const [id, binding] of before.bindings) {
    const current = roster.bindings.get(id)
    if (!current || current.directory !== binding.directory || current.key !== binding.key || current.realPath !== binding.realPath) return undefined
  }
  return roster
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
type IdentityFields = { readonly [K in keyof Identity]?: string }
type FreshIdentity = { readonly kind: "absent" } | { readonly kind: "conflicting" }
  | { readonly kind: "partial"; readonly fields: IdentityFields }
  | { readonly kind: "complete"; readonly fields: Identity }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const identityKeys = ["accountUuid", "organizationUuid"] as const

function verifiedUuid(value: string | null | undefined): string | undefined {
  return value && UUID.test(value) ? value.toLowerCase() : undefined
}

function identityFields(evidence?: { readonly [K in keyof Identity]?: string | null }): IdentityFields {
  return { accountUuid: verifiedUuid(evidence?.accountUuid), organizationUuid: verifiedUuid(evidence?.organizationUuid) }
}

function pair({ accountUuid, organizationUuid }: IdentityFields): Identity | undefined {
  return accountUuid && organizationUuid ? { accountUuid, organizationUuid } : undefined
}

function conflicts(left: IdentityFields, right: IdentityFields): boolean {
  return identityKeys.some(key => left[key] !== undefined && right[key] !== undefined && left[key] !== right[key])
}

function preferFields(primary: IdentityFields, fallback: IdentityFields): IdentityFields {
  return { accountUuid: primary.accountUuid ?? fallback.accountUuid, organizationUuid: primary.organizationUuid ?? fallback.organizationUuid }
}

function freshIdentity({ tokenIdentity, profileIdentity }: RedeemedLogin): FreshIdentity {
  const token = identityFields(tokenIdentity)
  const profile = identityFields(profileIdentity)
  if (conflicts(token, profile)) return { kind: "conflicting" }
  const complete = pair(profile) ?? pair(token)
  if (complete) return { kind: "complete", fields: complete }
  const fields = preferFields(profile, token)
  return fields.accountUuid || fields.organizationUuid ? { kind: "partial", fields } : { kind: "absent" }
}

type IdentityLookup = { readonly records: ReturnType<typeof organizationNames>; readonly fetchFn?: typeof fetch; readonly now: number }

async function credentialIdentity(candidate: Candidate, lookup: IdentityLookup): Promise<IdentityFields> {
  const record = lookup.records[candidate.binding.id]
  const oauth = candidate.credentials?.claudeAiOauth
  if (typeof oauth?.accessToken === "string" && oauth.accessToken && Number.isFinite(oauth.expiresAt)) {
    const bound = organizationRecordMatchesCredential(record, oauth.expiresAt, { storeKey: candidate.binding.key, accessToken: oauth.accessToken })
      ? identityFields(record) : undefined
    if (bound && pair(bound)) return bound
    if (oauth.expiresAt > lookup.now) {
      const profile = await fetchOAuthProfile(oauth.accessToken, lookup.fetchFn, false)
      const live = identityFields(extractAccountIdentity(profile?.body))
      if (live.accountUuid || live.organizationUuid) return live
    }
    if (bound) return bound
  }
  return {}
}

function matches(want: Identity, actual: IdentityFields): boolean {
  return want.accountUuid === actual.accountUuid && want.organizationUuid === actual.organizationUuid
}

export async function publishClaudeRenewal(observed: ObservedTargets, redeemed: RedeemedLogin, options: {
  readonly fetchFn?: typeof fetch
  readonly now?: number
}) {
  const { target, roster, candidates } = observed
  const requestedId = target.binding.id
  const requested = candidates.find(candidate => candidate.binding.id === requestedId)
  if (!requested || !currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")

  const fresh = freshIdentity(redeemed)
  if (fresh.kind === "conflicting") return renewalRefusal("renewal_identity_unverified")
  let selected = requested
  if (fresh.kind === "absent") {
    claudeLog("renewal.identity_unverified", { profile: requestedId, missing: "fresh" })
  } else {
    const lookup = { records: organizationNames(), fetchFn: options.fetchFn, now: options.now ?? Date.now() }
    const current = await credentialIdentity(requested, lookup)
    if (!currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")
    const historical = identityFields(lookup.records[requestedId])
    const prior = conflicts(current, historical) ? current : preferFields(current, historical)
    if (fresh.kind === "partial") {
      if (conflicts(fresh.fields, prior)) return renewalRefusal("renewal_identity_mismatch")
      claudeLog("renewal.identity_unverified", { profile: requestedId, missing: "fresh" })
    } else if (!matches(fresh.fields, prior)) {
      const alternatives = await Promise.all(candidates.filter(candidate => candidate !== requested).map(async candidate =>
        matches(fresh.fields, await credentialIdentity(candidate, lookup)) ? candidate : undefined))
      if (!currentRoster(target, roster)) return renewalRefusal("renewal_target_changed")
      const [match, competing] = alternatives.filter(candidate => candidate !== undefined)
      if (competing) return renewalRefusal("renewal_identity_ambiguous")
      if (match) selected = match
      else if (conflicts(fresh.fields, prior)) return renewalRefusal("renewal_identity_mismatch")
      else claudeLog("renewal.identity_unverified", { profile: requestedId, missing: "stored" })
    }
  }
  if (sharedStore(selected.binding, roster)) return renewalRefusal("renewal_shared_store")

  const publish = async () => {
    if (!currentRoster(target, roster, selected.binding)) return renewalRefusal("renewal_target_changed")
    const store = createPlatformCredentialStore({ claudeConfigDir: selected.binding.directory })
    return withClaudeCredentialPublication(store, async () => {
      const relevant = selected === requested ? [] : candidates.filter(candidate => candidate !== selected)
      const unchanged = await Promise.all(relevant.map(async candidate => {
        const current = createPlatformCredentialStore({ claudeConfigDir: candidate.binding.directory })
        return isDeepStrictEqual(candidate.credentials, await current.read())
      }))
      if (unchanged.some(same => !same)) return renewalRefusal("renewal_target_changed")
      const latest = await store.read()
      const current = currentRoster(target, roster, selected.binding)
      if (isCredentialsReadOnly() || store.refreshKey !== selected.binding.key || !isDeepStrictEqual(selected.credentials, latest)
        || !current) return renewalRefusal("renewal_target_changed")
      if (sharedStore(target.binding, current) || sharedStore(selected.binding, current)) return renewalRefusal("renewal_shared_store")
      const written = await persistLoginCredentials(store, redeemed.credentials, false)
      const profileId = selected.binding.id
      if (!written.ok) return { ok: false as const, code: "write_failed" as const, status: 500,
        message: `Signed in, but the credentials for "${profileId}" could not be written.` }

      if (fresh.kind === "complete") {
        const { accessToken, expiresAt } = redeemed.credentials.claudeAiOauth
        rememberOrganization(profileId, { ...fresh.fields, name: redeemed.profileIdentity.name, email: redeemed.profileIdentity.email },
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

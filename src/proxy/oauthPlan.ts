/**
 * The account's plan, as Anthropic reports it for a given access token.
 *
 * Shared by the two moments a plan can be learned: an interactive login, which
 * has just minted a token, and a token refresh, which has just minted another.
 * It lives in its own module rather than in profileCli.ts because profileCli
 * already imports tokenRefresh for the credential store, so the refresh path
 * importing back would close a cycle.
 *
 * This is a leaf module — one authenticated GET, no imports.
 */

import { claudeLog } from "../logger"
import { authFieldPaths, describeAuthFields } from "./authDiscovery"

/**
 * Where the account's plan comes from — not the token endpoint.
 *
 * Everything Claude Code reads off a token response is `access_token`,
 * `refresh_token`, `expires_in`, `scope`, `account.{uuid,email_address}` and
 * `organization.uuid`. It derives `subscriptionType` / `rateLimitTier` from a
 * separate authenticated GET here, then writes them into the same
 * `.credentials.json` Meridian shares with it — so a headless login has to ask
 * for them too. Note the host differs from the token endpoint; reached with
 * the `user:profile` scope, which every login already requests.
 */
const OAUTH_PROFILE_URL = "https://api.anthropic.com/api/oauth/profile"

interface OAuthProfileResponse {
  account?: {
    uuid?: string | null
    email?: string | null
    email_address?: string | null
  } | null
  organization?: {
    uuid?: string | null
    name?: string | null
    organization_type?: string | null
    rate_limit_tier?: string | null
    seat_tier?: string | null
  } | null
}

/** The account an access token belongs to, from `/api/oauth/profile`. */
export interface OAuthAccountIdentity {
  email: string | null
  accountUuid: string | null
  organizationUuid: string | null
}

export interface OAuthProfileFields {
  plan: OAuthPlanFields
  /** Null when the profile endpoint failed, was non-2xx, or returned invalid JSON. */
  identity: OAuthAccountIdentity | null
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export function extractAccountIdentity(profile: OAuthProfileResponse | null | undefined): OAuthAccountIdentity {
  const account = profile?.account
  const organization = profile?.organization
  return {
    email: nonEmpty(account?.email) ?? nonEmpty(account?.email_address),
    accountUuid: nonEmpty(account?.uuid),
    organizationUuid: nonEmpty(organization?.uuid),
  }
}

export type OAuthAccountIdentityCheck = "match" | "mismatch" | "unverified"

/**
 * Decide whether a freshly minted login belongs to the account the profile was
 * last signed in to.
 *
 * Anthropic's account identity is the account UUID plus the organization UUID;
 * email is the fallback when either side predates the UUIDs. A changed email
 * on matching UUIDs is not a mismatch. When a prior identity is known and the
 * new one cannot be compared (profile endpoint outage, malformed response, or
 * no matching fields), the answer is `unverified`: the caller must refuse the
 * write rather than fail open and silently switch the profile's account.
 */
export function checkOAuthAccountIdentity(
  expected: Partial<OAuthAccountIdentity> | null | undefined,
  actual: OAuthAccountIdentity | null,
): OAuthAccountIdentityCheck {
  if (!expected) return "match"
  if (!actual) return "unverified"
  const expectedAccount = nonEmpty(expected.accountUuid)
  const expectedOrganization = nonEmpty(expected.organizationUuid)
  const expectedEmail = nonEmpty(expected.email)?.toLowerCase()
  const actualAccount = nonEmpty(actual.accountUuid)
  const actualOrganization = nonEmpty(actual.organizationUuid)
  const actualEmail = nonEmpty(actual.email)?.toLowerCase()

  const expectedUuidPair = Boolean(expectedAccount && expectedOrganization)
  const actualUuidPair = Boolean(actualAccount && actualOrganization)
  if (expectedUuidPair) {
    if (actualUuidPair) {
      return expectedAccount === actualAccount && expectedOrganization === actualOrganization ? "match" : "mismatch"
    }
    // A legacy response without UUIDs can still prove the account by email.
    if (expectedEmail && actualEmail) return expectedEmail === actualEmail ? "match" : "mismatch"
    return "unverified"
  }

  let compared = false
  if (expectedAccount && actualAccount) {
    if (expectedAccount !== actualAccount) return "mismatch"
    compared = true
  }
  if (expectedOrganization && actualOrganization) {
    if (expectedOrganization !== actualOrganization) return "mismatch"
    compared = true
  }
  if (expectedEmail && actualEmail) {
    if (expectedEmail !== actualEmail) return "mismatch"
    compared = true
  }
  return compared ? "match" : "unverified"
}

export interface OAuthPlanFields {
  subscriptionType?: string
  rateLimitTier?: string
  /**
   * Which seat a Team member holds, and the ONLY field that separates a
   * Premium seat from a Standard one. Measured across twelve live accounts:
   * every Premium seat reports `rate_limit_tier: "default_claude_max_5x"` —
   * byte-identical to what a personal Max 5x reports — and a Standard seat
   * reports `default_raven`, a codename naming no published allotment. So the
   * rate-limit tier can size neither kind of Team seat: one because it lies
   * and one because it says nothing. Null on every personal account; a
   * reading keeps that null so a seat the account no longer holds is cleared.
   */
  seatTier?: string | null
}

/**
 * Translate Anthropic's wire `organization_type` into the vocabulary the Claude
 * CLI writes on disk — the wire value is prefixed (`claude_max`), the stored one
 * is not (`max`). Mirroring the CLI's own mapping is what keeps a credential
 * file Meridian writes indistinguishable from one `claude login` wrote, which
 * matters because `claude auth status` reads it back and is what ultimately
 * feeds `/profiles/list`, `/health` and the `max`-only branch of `/v1/models`.
 *
 * An unrecognized or absent type yields undefined so the caller omits the key,
 * rather than inventing a plan for an account it could not identify.
 */
export function subscriptionTypeFromOrganizationType(
  organizationType: string | null | undefined,
): string | undefined {
  switch (organizationType) {
    case "claude_max": return "max"
    case "claude_pro": return "pro"
    case "claude_team": return "team"
    case "claude_enterprise": return "enterprise"
    default: return undefined
  }
}

export function extractPlanFields(profile: OAuthProfileResponse | null | undefined): OAuthPlanFields {
  const subscriptionType = subscriptionTypeFromOrganizationType(profile?.organization?.organization_type)
  const rateLimitTier = profile?.organization?.rate_limit_tier
  const seatTier = profile?.organization?.seat_tier
  return {
    ...(subscriptionType ? { subscriptionType } : {}),
    ...(rateLimitTier ? { rateLimitTier } : {}),
    ...(seatTier || seatTier === null ? { seatTier } : {}),
  }
}

/**
 * Whether a stored credential is still missing plan information.
 *
 * Personal Max needs its rate-limit tier to distinguish 5x from 20x. Team
 * needs its seat tier instead: a Premium seat reports the same rate-limit
 * tier as personal Max 5x, so family plus rate tier is still incomplete.
 */
export function planFieldsMissing(fields: OAuthPlanFields | null | undefined): boolean {
  if (!fields?.subscriptionType) return true
  if (fields.subscriptionType === "team") return !fields.seatTier
  return !fields.rateLimitTier && !fields.seatTier
}

/**
 * Best-effort plan lookup for a valid access token. Never throws and never
 * fails its caller: a profile whose plan is unknown is strictly better than no
 * profile at all, and every consumer already treats it as optional.
 */
export async function fetchOAuthProfileFields(accessToken: string, fetchFn: typeof fetch = fetch): Promise<OAuthProfileFields> {
  let response: Response
  try {
    response = await fetchFn(OAUTH_PROFILE_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    claudeLog("auth.profile_request_failed", { error: String(err) })
    console.warn(`[meridian] Could not read the account plan: ${err instanceof Error ? err.message : err}`)
    return { plan: {}, identity: null }
  }

  if (!response.ok) {
    claudeLog("auth.profile_bad_response", { status: response.status })
    console.warn(`[meridian] Could not read the account plan (${response.status}).`)
    return { plan: {}, identity: null }
  }

  let profile: OAuthProfileResponse
  try {
    profile = await response.json() as OAuthProfileResponse
  } catch (err) {
    claudeLog("auth.profile_parse_failed", { error: String(err) })
    console.warn(`[meridian] Account plan response was not valid JSON: ${err instanceof Error ? err.message : err}`)
    return { plan: {}, identity: null }
  }

  const plan = extractPlanFields(profile)
  const identity = extractAccountIdentity(profile)
  claudeLog("auth.profile_discovered", {
    fields: authFieldPaths(profile),
    payload: describeAuthFields(profile),
    plan,
  })
  return { plan, identity }
}

export async function fetchOAuthPlanFields(accessToken: string, fetchFn: typeof fetch = fetch): Promise<OAuthPlanFields> {
  return (await fetchOAuthProfileFields(accessToken, fetchFn)).plan
}

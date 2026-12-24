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
  organization?: {
    organization_type?: string | null
    rate_limit_tier?: string | null
    seat_tier?: string | null
  } | null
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

export async function fetchOAuthProfile(accessToken: string, fetchFn: typeof fetch = fetch, diagnostics = true): Promise<{
  readonly body: OAuthProfileResponse | null
  readonly plan: OAuthPlanFields
} | null> {
  let response: Response
  try {
    response = await fetchFn(OAUTH_PROFILE_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(10_000),
      ...(diagnostics ? {} : { redirect: "error" }),
    })
  } catch (err) {
    if (diagnostics) {
      claudeLog("auth.profile_request_failed", { error: String(err) })
      console.warn(`[meridian] Could not read the account plan: ${err instanceof Error ? err.message : err}`)
    }
    return null
  }

  if (!response.ok) {
    if (diagnostics) {
      claudeLog("auth.profile_bad_response", { status: response.status })
      console.warn(`[meridian] Could not read the account plan (${response.status}).`)
    }
    return null
  }

  let profile: OAuthProfileResponse | null
  try {
    profile = await response.json() as OAuthProfileResponse
  } catch (err) {
    if (diagnostics) {
      claudeLog("auth.profile_parse_failed", { error: String(err) })
      console.warn(`[meridian] Account plan response was not valid JSON: ${err instanceof Error ? err.message : err}`)
    }
    return null
  }

  const plan = extractPlanFields(profile)
  if (diagnostics) claudeLog("auth.profile_discovered", {
    fields: authFieldPaths(profile),
    payload: describeAuthFields(profile),
    plan,
  })
  return { body: profile, plan }
}

export async function fetchOAuthPlanFields(accessToken: string, fetchFn: typeof fetch = fetch): Promise<OAuthPlanFields> {
  return (await fetchOAuthProfile(accessToken, fetchFn))?.plan ?? {}
}

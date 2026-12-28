/**
 * CLI commands for profile management.
 *
 * Browser-login profiles are stored under <config dir>/profiles/{id}/
 * — each directory is a standalone CLAUDE_CONFIG_DIR with its own OAuth
 * tokens. OAuth-token profiles (added via `--oauth-token`) live entirely in
 * profiles.json — no per-profile config dir.
 *
 * This is a leaf module — no imports from server.ts or session/.
 */

import { spawnSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { configPath } from "../configDir"
import { claudeLog } from "../logger"
import { authFieldPaths, describeAuthFields } from "./authDiscovery" 
import { readClaudeAuthStatus, type ClaudeAuthProbe } from "./claudeAuthProbe"
import { resolveClaudeExecutableSync } from "./models"
import { oauthUserAgent } from "./oauthUsage"
import { parseRetryAfterMs, retryAfterSeconds } from "./retryAfter"
import {
  checkOAuthAccountIdentity,
  fetchOAuthProfileFields,
  type OAuthAccountIdentity,
  type OAuthPlanFields,
} from "./oauthPlan"
import { organizationNames } from "./organizationName"
import type { ProfileConfig } from "./profiles"
import { applyProfileRemove } from "./profileRemove"
import { envBool } from "../env"
import { findChatGptSeat, listChatGptSeats, printChatGptSeats, removeChatGptSeat, renameChatGptSeat, signInChatGptSeat, switchChatGptSeat, type SeatCliContext } from "./chatgpt/seatCli"

import {
  applyProfileRename,
  defaultProfilesConfigFile,
  defaultProfilesDir,
  loadProfileConfigFrom,
  reclaimAlias,
  saveProfileConfigTo,
} from "./profileRename"
import { getSetting, setSetting } from "../settings"
import { publishProfileConfig, readProfileConfigForUpdate, withProfileConfigLock, withProfileConfigLockSync } from "./profileConfigStore"
import { createPlatformCredentialStore, type CredentialStore, type CredentialsFile } from "./tokenRefresh"
import { noteAuthLogin } from "./authLifecycle"

const OAUTH_AUTHORIZE_URL = "https://claude.com/cai/oauth/authorize"
export const OAUTH_TOKEN_URL = "https://platform.claude.com/v1/oauth/token"
export const OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
export const OAUTH_REDIRECT_URI = "https://platform.claude.com/oauth/code/callback"

/**
 * Path Anthropic has registered for this client's loopback redirect.
 *
 * `https://claude.ai/oauth/claude-code-client-metadata` declares
 * `redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"]`
 * — the RFC 8252 §7.3 loopback convention, where the port is not part of the
 * match but the host and path are. So a redirect back into Meridian has to be
 * served from `/callback` at the root, on `localhost` or `127.0.0.1`; no other
 * path will be accepted, which is why the route is not under `/profiles/`.
 */
export const OAUTH_LOOPBACK_CALLBACK_PATH = "/callback"
const OAUTH_SCOPES = [
  "org:create_api_key",
  "user:profile",
  "user:inference",
  "user:sessions:claude_code",
  "user:mcp_servers",
  "user:file_upload",
]

/**
 * Token-exchange retry policy.
 *
 * Anthropic's OAuth token endpoint documents 429 and 5xx as retryable with
 * backoff, and a 429 arrives before the single-use code is redeemed — so
 * failing the login immediately both wastes a still-valid code and sends the
 * user through another browser round-trip from the same rate-limited address.
 * The cap keeps one HTTP request bounded; a longer Retry-After is reported to
 * the caller instead of holding the request open for it.
 */
export const OAUTH_EXCHANGE_MAX_ATTEMPTS = 4
export const OAUTH_EXCHANGE_RETRY_BASE_DELAY_MS = 500
export const OAUTH_EXCHANGE_RETRY_MAX_DELAY_MS = 8_000
const OAUTH_TOKEN_BETA_HEADER = "oauth-2025-04-20"

export function oauthRateLimitWaitText(seconds: number | undefined): string {
  const total = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? Math.ceil(seconds)
    : 60
  if (total >= 120) {
    const minutes = Math.ceil(total / 60)
    return `${minutes} minute${minutes === 1 ? "" : "s"}`
  }
  return `${total} second${total === 1 ? "" : "s"}`
}

function isRetryableOAuthExchangeStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599 && status !== 501)
}

function rateLimitedExchangeResult(status: number, retryAfterHeader: string | null): OAuthExchangeResult {
  return {
    ok: false,
    reason: "rate_limited",
    status,
    retryAfterSeconds: retryAfterSeconds({ status: 429, upstreamRetryAfter: retryAfterHeader }) ?? 60,
  }
}

function profilesConfigFile(): string {
  return configPath("profiles.json")
}

function ensureProfilesDir(): void {
  mkdirSync(configPath("profiles"), { recursive: true })
}

/**
 * Pure: is this ID safe to use as a profile name?
 *
 * A profile ID becomes a directory name under PROFILES_DIR, so anything
 * carrying a path separator or a `..` segment would escape that directory.
 * Restricting to plain identifiers keeps IDs both safe and shell-friendly.
 */
export function isValidProfileId(id: string): boolean {
  return Boolean(id) && !/[^a-zA-Z0-9_-]/.test(id)
}

/** Yellow text — plain when stdout is piped, where escape codes are noise. */
function yellow(text: string): string {
  return process.stdout.isTTY ? `\x1b[33m${text}\x1b[0m` : text
}

/**
 * Config directory a browser-login profile gets when it carries no explicit
 * `claudeConfigDir`. Exported so the web login route resolves the same
 * directory this CLI would, instead of rebuilding the path a third time
 * (profiles.ts already builds it for oauth-token isolation).
 */
export function profileConfigDirFor(id: string): string {
  return configPath("profiles", id)
}

function getProfileDir(id: string): string {
  return profileConfigDirFor(id)
}

interface AuthLoginOptions {
  headless?: boolean
  /** Add or sign in a ChatGPT seat by this name rather than a Claude profile. */
  chatgpt?: boolean
}

interface ManualOAuthSession {
  authorizeUrl: string
  codeVerifier: string
  state: string
}

interface ParsedAuthorizationCode {
  code: string
  state?: string
}

interface OAuthTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in?: number
  expires_at?: number
  refresh_token_expires_in?: number
  refresh_token_expires_at?: number
  scope?: string
}

export function buildAuthLoginEnv(
  configDir: string | undefined,
  _options: AuthLoginOptions = {},
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir
  return env
}

function base64Url(bytes: Buffer): string {
  return bytes.toString("base64url")
}

export interface OAuthPkce {
  codeVerifier: string
  codeChallenge: string
  state: string
}

export function createOAuthPkce(): OAuthPkce {
  const codeVerifier = base64Url(randomBytes(32))
  return {
    codeVerifier,
    codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
    state: base64Url(randomBytes(32)),
  }
}

/**
 * Build an authorize URL for one PKCE challenge and one redirect_uri.
 *
 * Separate from `createOAuthPkce` because a single login needs TWO of these:
 * one redirecting to a loopback listener, one to Anthropic's code-display
 * page. Claude Code builds the same pair from one challenge
 * (`buildAuthUrl({...opts, isManual: true})` and `isManual: false`), opens the
 * loopback one and prints the manual one, then picks the matching redirect_uri
 * again at exchange time. Whichever the user completes, the other is simply
 * never used — so the paste fallback costs nothing and needs no second login.
 *
 * `code=true` is set for both. It is NOT what makes Anthropic display the code
 * rather than redirect: Claude Code appends it unconditionally in both modes,
 * and the redirect_uri alone decides.
 */
export function buildAuthorizeUrl(params: {
  codeChallenge: string
  state: string
  redirectUri: string
  scopes?: string[]
}): string {
  const url = new URL(OAUTH_AUTHORIZE_URL)
  url.searchParams.set("code", "true")
  url.searchParams.set("client_id", OAUTH_CLIENT_ID)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("redirect_uri", params.redirectUri)
  url.searchParams.set("scope", (params.scopes ?? OAUTH_SCOPES).join(" "))
  url.searchParams.set("code_challenge", params.codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("state", params.state)
  return url.toString()
}

export function createManualOAuthSession(scopes?: string[]): ManualOAuthSession {
  const pkce = createOAuthPkce()
  return {
    authorizeUrl: buildAuthorizeUrl({
      codeChallenge: pkce.codeChallenge,
      state: pkce.state,
      redirectUri: OAUTH_REDIRECT_URI,
      scopes,
    }),
    codeVerifier: pkce.codeVerifier,
    state: pkce.state,
  }
}

export function parseAuthorizationCodeInput(input: string): ParsedAuthorizationCode | null {
  const trimmed = input.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed)
    const code = url.searchParams.get("code") ?? new URLSearchParams(url.hash.replace(/^#/, "")).get("code")
    const state = url.searchParams.get("state") ?? new URLSearchParams(url.hash.replace(/^#/, "")).get("state") ?? undefined
    return code ? { code, state } : null
  } catch {}

  const [codePart, hashState] = trimmed.split("#", 2)
  if (!codePart) return null
  const ampersandParams = codePart.includes("&") ? new URLSearchParams(codePart.slice(codePart.indexOf("&") + 1)) : null
  const code = codePart.split("&", 1)[0]?.trim()
  const state = ampersandParams?.get("state") ?? hashState?.trim() ?? undefined
  return code ? { code, state } : null
}

function loadProfileConfig(): ProfileConfig[] {
  const file = profilesConfigFile()
  if (!existsSync(file)) return []
  try {
    return JSON.parse(readFileSync(file, "utf-8"))
  } catch (err) {
    console.warn(`[meridian] Failed to read ${file}: ${err instanceof Error ? err.message : err}`)
    return []
  }
}

/**
 * Ids currently written to profiles.json, for collision checks.
 *
 * Ids only. The file also holds `apiKey` and `oauthToken` values, and a
 * collision check has no business handling those — the narrower return type is
 * what keeps them from reaching a caller that might render or log one.
 */
export function loadProfileIds(): string[] {
  return loadProfileConfig().map(p => p.id)
}

function saveProfileConfig(profiles: ProfileConfig[]): void {
  ensureProfilesDir()
  publishProfileConfig(profilesConfigFile(), profiles)
}

function getAuthStatus(configDir: string, resolved = resolveClaudeExecutableSync()): ClaudeAuthProbe {
  // Route through the synchronous resolver instead of relying on `claude`
  // being on PATH (#478). The CLI command runs in whatever environment
  // the user invokes it — under systemd or bunx-without-global-claude,
  // PATH won't have a claude binary even when meridian's own bundled or
  // platform-package binary is right there in node_modules.
  if (!resolved) {
    return { kind: "unverified", reason: "no Claude executable; set MERIDIAN_CLAUDE_PATH or install @anthropic-ai/claude-code" }
  }
  const result = spawnSync(resolved.path, ["auth", "status"], {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
  })
  const probe: ClaudeAuthProbe = result.error || result.signal !== null || result.status === null
    ? { kind: "unverified", reason: "`claude auth status` did not complete" }
    : readClaudeAuthStatus(result.status, result.stdout, result.stderr)
  if (probe.kind === "verified") {
    // The third payload, and the one every UI actually reads. It is also the
    // narrowest: it reports the plan family and no tier, so a log that shows
    // its full key list is what proves the missing field was never offered
    // here rather than dropped by Meridian.
    claudeLog("auth.status_discovered", {
      source: "cli_sync",
      fields: authFieldPaths(probe.payload),
      payload: describeAuthFields(probe.payload),
    })
  } else {
    claudeLog("auth.status_failed", { source: "cli_sync", error: probe.reason })
  }
  return probe
}

function authStatusProblem(probe: Extract<ClaudeAuthProbe, { kind: "unverified" }>): string {
  return probe.connectionFailure ? "cannot reach provider" : "could not verify auth status"
}

type CompleteOAuthTokenResponse = OAuthTokenResponse & { refresh_token: string }

function hasRequiredTokens(tokenData: OAuthTokenResponse): tokenData is CompleteOAuthTokenResponse {
  return Boolean(tokenData.access_token && tokenData.refresh_token)
}

/**
 * Build the record a login writes to disk.
 *
 * Split out so the on-disk shape is directly assertable: the defect this closes
 * was a field missing from this object literal, which no test of the
 * surrounding prompt/fetch I/O would have caught. Plan fields spread in only
 * when known — `subscriptionType: undefined` would write a null-ish key into a
 * file the real CLI also parses.
 */
export function buildLoginCredentials(
  tokenData: CompleteOAuthTokenResponse,
  plan: OAuthPlanFields,
  now: number = Date.now(),
): CredentialsFile {
  // Preserve the provider's refresh deadline just as the refresh path does.
  // Missing/malformed metadata is unknown; do not guess its units or lifetime.
  const refreshDeadline = tokenData.refresh_token_expires_at ??
    (typeof tokenData.refresh_token_expires_in === "number" && tokenData.refresh_token_expires_in > 0
      ? now + tokenData.refresh_token_expires_in * 1000 : undefined)
  const refreshTokenExpiresAt = typeof refreshDeadline === "number"
    && Number.isFinite(refreshDeadline) && refreshDeadline > now && refreshDeadline <= 8.64e15
    ? refreshDeadline : undefined
  // A null seat only clears a stored one; a new credential has none to clear.
  const { seatTier, ...knownPlan } = plan
  return {
    claudeAiOauth: {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: tokenData.expires_at ?? now + (tokenData.expires_in ?? 8 * 60 * 60) * 1000,
      ...(refreshTokenExpiresAt ? { refreshTokenExpiresAt } : {}),
      scopes: tokenData.scope?.split(" ").filter(Boolean) ?? OAUTH_SCOPES,
      ...knownPlan,
      ...(seatTier ? { seatTier } : {}),
    },
  }
}

export type OAuthExchangeFailureReason =
  | "state_mismatch"
  | "request_failed"
  | "http_error"
  | "rate_limited"
  | "invalid_response"
  | "missing_tokens"
  | "account_mismatch"
  | "account_unverified"
  | "write_failed"

export type OAuthExchangeResult =
  | { ok: true }
  | {
      ok: false
      reason: OAuthExchangeFailureReason
      status?: number
      detail?: string
      /** For `rate_limited`: how long Anthropic's Retry-After asks the caller to wait. */
      retryAfterSeconds?: number
      /** For `account_mismatch`: the account the token belongs to, and the one expected. */
      actualAccount?: OAuthAccountIdentity
      expectedAccount?: Partial<OAuthAccountIdentity>
    }

export interface OAuthExchangeParams {
  /** Authorization code parsed out of the user's paste. */
  code: string
  /** `state` the paste carried, when it carried one (a pasted URL does). */
  returnedState?: string
  /** `state` this login was started with — what `returnedState` must match. */
  sessionState: string
  /** PKCE verifier for this login. */
  codeVerifier: string
  /** CLAUDE_CONFIG_DIR whose credential store receives the tokens. */
  claudeConfigDir: string
  /**
   * redirect_uri to send with the grant. MUST be the one the authorize step
   * used — the code is bound to it, and a mismatch is rejected. Defaults to
   * the code-display page, which is what a pasted code always comes from.
   */
  redirectUri?: string
  /** Scopes recorded when the token response omits `scope`. */
  scopes?: string[]
  /**
   * The account this profile was last signed in to. When known, a grant for a
   * different account is refused BEFORE the credential file is overwritten —
   * a fresh browser sign-in into the wrong account must not silently replace
   * the profile's account. Omitted for a brand-new profile.
   */
  expectedAccount?: Partial<OAuthAccountIdentity> | null
  /** Injectable for tests — defaults to global `fetch`. */
  fetchFn?: typeof fetch
  /** Injectable for tests — defaults to a real timer. */
  sleepFn?: (ms: number) => Promise<void>
}

/**
 * Best-effort account identity the profile was last signed in to.
 *
 * Prefers Meridian's own record when it was read for the credential currently
 * held by the platform store (file on Linux/Windows, Keychain on macOS — the
 * same store `createPlatformCredentialStore` uses for requests); otherwise
 * falls back to Claude Code's cached `oauthAccount` in `.claude.json`, then to
 * Meridian's record alone. Undefined means the profile has never recorded an
 * account and the guard cannot apply. Never rejects; a store read failure just
 * leaves the credential mark unknown.
 */
export async function expectedAccountForProfile(
  profileId: string,
  claudeConfigDir: string,
  options: { store?: CredentialStore } = {},
): Promise<Partial<OAuthAccountIdentity> | undefined> {
  const nonEmpty = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null
  let fromClaudeJson: Partial<OAuthAccountIdentity> | undefined
  try {
    const parsed = JSON.parse(readFileSync(join(claudeConfigDir, ".claude.json"), "utf-8")) as {
      oauthAccount?: Record<string, unknown> | null
    }
    const oauth = parsed.oauthAccount
    if (oauth && typeof oauth === "object") {
      const email = nonEmpty(oauth.emailAddress) ?? nonEmpty(oauth.email)
      const accountUuid = nonEmpty(oauth.accountUuid)
      const organizationUuid = nonEmpty(oauth.organizationUuid)
      if (email || accountUuid || organizationUuid) {
        fromClaudeJson = { ...(email ? { email } : {}), ...(accountUuid ? { accountUuid } : {}), ...(organizationUuid ? { organizationUuid } : {}) }
      }
    }
  } catch {}

  const record = organizationNames()[profileId]
  const fromOrganization = record && (record.email || record.accountUuid)
    ? {
        ...(record.email ? { email: record.email } : {}),
        ...(record.accountUuid ? { accountUuid: record.accountUuid } : {}),
        ...(record.organizationUuid ? { organizationUuid: record.organizationUuid } : {}),
      }
    : undefined

  let credentialMark: number | undefined
  try {
    const store = options.store ?? createPlatformCredentialStore({ claudeConfigDir })
    const credentials = await store.read()
    const expiresAt = credentials?.claudeAiOauth?.expiresAt
    if (typeof expiresAt === "number" && Number.isFinite(expiresAt)) credentialMark = expiresAt
  } catch {}

  if (fromOrganization && credentialMark !== undefined && record?.credentialMark === credentialMark) return fromOrganization
  return fromClaudeJson ?? fromOrganization
}

/**
 * Validate `state`, exchange an authorization code for OAuth credentials, and
 * write them to a profile's credential store.
 *
 * ONE implementation, two front ends: `meridian profile login --headless`
 * (which prompts for the paste) and `POST /profiles/login/complete` (which
 * receives it over HTTP). Both parse the paste with
 * `parseAuthorizationCodeInput` and hand the result here, so state validation,
 * the token request and what gets persisted cannot drift between them.
 *
 * Returns a reason instead of throwing or printing, because the two callers
 * present failure differently: the CLI renders reasons as red lines, the HTTP
 * route maps them to status codes. `detail` carries the token endpoint's error
 * body (truncated) for the CLI's diagnostics; the route drops it rather than
 * rendering an upstream error body into a page.
 */
export async function exchangeAuthorizationCodeForCredentials(params: OAuthExchangeParams): Promise<OAuthExchangeResult> {
  if (params.returnedState && params.returnedState !== params.sessionState) {
    return { ok: false, reason: "state_mismatch" }
  }

  const fetchFn = params.fetchFn ?? fetch
  const sleepFn = params.sleepFn ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const requestBody = JSON.stringify({
    grant_type: "authorization_code",
    client_id: OAUTH_CLIENT_ID,
    code: params.code,
    redirect_uri: params.redirectUri ?? OAUTH_REDIRECT_URI,
    code_verifier: params.codeVerifier,
    state: params.returnedState ?? params.sessionState,
  })

  let response: Response | undefined
  for (let attempt = 1; ; attempt++) {
    let current: Response
    try {
      current = await fetchFn(OAUTH_TOKEN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json, text/plain, */*",
          "anthropic-beta": OAUTH_TOKEN_BETA_HEADER,
          "User-Agent": oauthUserAgent(),
        },
        body: requestBody,
        signal: AbortSignal.timeout(30_000),
      })
    } catch (err) {
      return { ok: false, reason: "request_failed", detail: err instanceof Error ? err.message : String(err) }
    }

    if (current.ok) {
      response = current
      break
    }

    const status = current.status
    const body = await current.text().catch(() => "")
    const retryAfterHeader = current.headers.get("retry-after")
    if (!isRetryableOAuthExchangeStatus(status)) {
      return { ok: false, reason: "http_error", status, detail: body.slice(0, 300) || undefined }
    }
    if (attempt >= OAUTH_EXCHANGE_MAX_ATTEMPTS) {
      return status === 429
        ? rateLimitedExchangeResult(status, retryAfterHeader)
        : { ok: false, reason: "http_error", status, detail: body.slice(0, 300) || undefined }
    }
    const hintedMs = parseRetryAfterMs(retryAfterHeader)
    const delayMs = hintedMs ?? Math.min(
      OAUTH_EXCHANGE_RETRY_MAX_DELAY_MS,
      OAUTH_EXCHANGE_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
    )
    if (delayMs > OAUTH_EXCHANGE_RETRY_MAX_DELAY_MS) {
      // Announcing the wait is useful; sleeping through a long rate-limit
      // window inside one request is not. The caller keeps the sign-in open.
      return status === 429
        ? rateLimitedExchangeResult(status, retryAfterHeader)
        : { ok: false, reason: "http_error", status, detail: body.slice(0, 300) || undefined }
    }
    claudeLog("auth.token_exchange_retry", { attempt, status, delayMs })
    if (delayMs > 0) await sleepFn(delayMs)
  }
  if (!response) return { ok: false, reason: "request_failed" }

  let tokenData: OAuthTokenResponse
  try {
    tokenData = await response.json() as OAuthTokenResponse
  } catch (err) {
    return { ok: false, reason: "invalid_response", detail: err instanceof Error ? err.message : String(err) }
  }

  claudeLog("auth.token_discovered", {
    fields: authFieldPaths(tokenData),
    payload: describeAuthFields(tokenData),
  })
  if (!hasRequiredTokens(tokenData)) {
    return { ok: false, reason: "missing_tokens" }
  }

  const profileFields = await fetchOAuthProfileFields(tokenData.access_token, fetchFn)
  const plan = profileFields.plan
  const identityCheck = checkOAuthAccountIdentity(params.expectedAccount, profileFields.identity)
  if (identityCheck === "mismatch") {
    claudeLog("auth.account_mismatch", {
      expectedKnown: Boolean(params.expectedAccount?.accountUuid || params.expectedAccount?.email),
      actualKnown: Boolean(profileFields.identity?.accountUuid || profileFields.identity?.email),
    })
    return {
      ok: false,
      reason: "account_mismatch",
      status: 409,
      actualAccount: profileFields.identity ?? undefined,
      expectedAccount: params.expectedAccount ?? undefined,
    }
  }
  if (identityCheck === "unverified") {
    // The token exchange succeeded, but the new account cannot be proven to
    // match the profile's last account (profile endpoint outage, malformed
    // response, or no comparable fields). Refuse before overwriting the
    // stored credential rather than failing open.
    claudeLog("auth.account_unverified", {
      identityAvailable: Boolean(profileFields.identity),
      expectedKnown: Boolean(params.expectedAccount?.accountUuid || params.expectedAccount?.email),
    })
    return {
      ok: false,
      reason: "account_unverified",
      status: 502,
      expectedAccount: params.expectedAccount ?? undefined,
    }
  }
  const store = createPlatformCredentialStore({ claudeConfigDir: params.claudeConfigDir })
  const credentials = buildLoginCredentials({
    ...tokenData,
    scope: tokenData.scope ?? params.scopes?.join(" "),
  }, plan)
  claudeLog("auth.credentials_built", {
    fields: authFieldPaths(credentials.claudeAiOauth),
    payload: describeAuthFields(credentials.claudeAiOauth),
  })
  const written = await store.write(credentials)
  if (written) {
    await noteAuthLogin(store.refreshKey, {
      refreshTokenExpiresAt: credentials.claudeAiOauth.refreshTokenExpiresAt,
      refreshToken: credentials.claudeAiOauth.refreshToken,
    })
  }
  return written ? { ok: true } : { ok: false, reason: "write_failed" }
}

/** `claude auth login` wrote the credential itself, so the login is read back from it. */
async function recordCliLogin(configDir: string | undefined): Promise<void> {
  const store = createPlatformCredentialStore(configDir ? { claudeConfigDir: configDir } : undefined)
  const oauth = (await store.read().catch(() => null))?.claudeAiOauth
  await noteAuthLogin(store.refreshKey, { refreshTokenExpiresAt: oauth?.refreshTokenExpiresAt, refreshToken: oauth?.refreshToken })
}

async function completeManualOAuthLogin(
  configDir: string,
  expectedAccount?: Partial<OAuthAccountIdentity> | null,
): Promise<boolean> {
  const session = createManualOAuthSession()
  console.log("\x1b[33m⚠ Headless OAuth login: open this URL in a browser:\x1b[0m")
  console.log()
  console.log(session.authorizeUrl)
  console.log()
  console.log("After sign-in, paste the code shown by Claude below.")
  console.log("\x1b[90m(the whole callback URL works too)\x1b[0m")
  const input = promptLine("Paste code:")
  const parsed = parseAuthorizationCodeInput(input)
  if (!parsed) {
    console.error("\x1b[31m✗ No authorization code received.\x1b[0m")
    return false
  }

  const result = await exchangeAuthorizationCodeForCredentials({
    code: parsed.code,
    returnedState: parsed.state,
    sessionState: session.state,
    codeVerifier: session.codeVerifier,
    claudeConfigDir: configDir,
    expectedAccount,
  })
  if (result.ok) return true

  switch (result.reason) {
    case "state_mismatch":
      console.error("\x1b[31m✗ OAuth state mismatch. Please retry the login.\x1b[0m")
      break
    case "request_failed":
      console.error(`\x1b[31m✗ OAuth token exchange failed: ${result.detail}\x1b[0m`)
      break
    case "http_error":
      console.error(`\x1b[31m✗ OAuth token exchange failed (${result.status}).\x1b[0m`)
      if (result.detail) console.error(`  ${result.detail}`)
      break
    case "rate_limited":
      console.error(
        `\x1b[31m✗ Anthropic rate-limited the sign-in (HTTP 429). `
        + `Wait ${oauthRateLimitWaitText(result.retryAfterSeconds)} and try again.\x1b[0m`,
      )
      break
    case "invalid_response":
      console.error(`\x1b[31m✗ OAuth token response was invalid: ${result.detail}\x1b[0m`)
      break
    case "missing_tokens":
      console.error("\x1b[31m✗ OAuth token response did not include the required tokens.\x1b[0m")
      break
    case "account_mismatch": {
      const actual = result.actualAccount?.email
      const expected = result.expectedAccount?.email
      console.error(
        "\x1b[31m✗ That Claude sign-in is for "
        + (actual ? `\x1b[1m${actual}\x1b[0m` : "a different account")
        + (expected ? `, not ${expected}` : "")
        + ". Nothing was changed. Sign out (or use a private window) and sign in to the right account.\x1b[0m",
      )
      break
    }
    case "account_unverified":
      console.error("\x1b[31m✗ Could not verify which Claude account that sign-in belongs to. Nothing was changed. Try again.\x1b[0m")
      break
    case "write_failed":
      console.error("\x1b[31m✗ Could not write credentials for this profile.\x1b[0m")
      break
  }
  return false
}

export type ProfileSlotFailureReason = "invalid_id" | "already_exists" | "write_failed"

export type CreateProfileSlotResult =
  | { ok: true; profile: ProfileConfig; profiles: ProfileConfig[] }
  | { ok: false; reason: ProfileSlotFailureReason; message: string }

/**
 * Turn a valid, non-colliding id into the two things a browser-login profile
 * is made of: an entry in profiles.json and a CLAUDE_CONFIG_DIR of its own.
 *
 * ONE implementation, two front ends — `meridian profile add` and
 * `POST /profiles/add/complete` — for the same reason the token exchange has
 * one: two copies of "what a profile is made of" drift, and the copy that
 * drifts is the one nobody runs.
 *
 * The collision check reads profiles.json at call time rather than trusting a
 * list the caller loaded earlier, so a slot created between an early check and
 * this one is still caught.
 *
 * `claudeConfigDir` adopts a directory that already holds credentials — the
 * CLI's `~/.claude` import. Omitted, the profile gets a fresh directory of its
 * own under `profiles/<id>`.
 */
export function createProfileSlot(id: string, options: { claudeConfigDir?: string } = {}): CreateProfileSlotResult {
  try { return withProfileConfigLockSync(profilesConfigFile(), () => createProfileSlotLocked(id, options)) }
  catch (error) { return { ok: false, reason: "write_failed", message: error instanceof Error ? error.message : String(error) } }
}

/** HTTP callers await competing writers without blocking model/health traffic. */
export async function createProfileSlotAsync(id: string, options: { claudeConfigDir?: string } = {}): Promise<CreateProfileSlotResult> {
  try { return await withProfileConfigLock(profilesConfigFile(), () => createProfileSlotLocked(id, options)) }
  catch (error) { return { ok: false, reason: "write_failed", message: error instanceof Error ? error.message : String(error) } }
}

function createProfileSlotLocked(id: string, options: { claudeConfigDir?: string }): CreateProfileSlotResult {
  if (!isValidProfileId(id)) {
    return {
      ok: false,
      reason: "invalid_id",
      message: "Invalid profile ID. Use only letters, numbers, hyphens and underscores.",
    }
  }

  const profiles = readProfileConfigForUpdate(profilesConfigFile())
  if (profiles.some(p => p.id === id)) {
    return { ok: false, reason: "already_exists", message: `Profile "${id}" already exists.` }
  }

  const claudeConfigDir = options.claudeConfigDir ?? profileConfigDirFor(id)
  const profile: ProfileConfig = { id, claudeConfigDir }
  try {
    mkdirSync(claudeConfigDir, { recursive: true })
    profiles.push(profile)
    saveProfileConfig(reclaimAlias(profiles, id))
  } catch (err) {
    return { ok: false, reason: "write_failed", message: err instanceof Error ? err.message : String(err) }
  }

  return { ok: true, profile, profiles }
}

/** CLI wrapper: `createProfileSlot` refusals are fatal for `meridian profile add`. */
function createProfileSlotOrExit(id: string, options: { claudeConfigDir?: string } = {}): ProfileConfig[] {
  const created = createProfileSlot(id, options)
  if (!created.ok) {
    console.error(`\x1b[31m✗ ${created.message}\x1b[0m`)
    if (created.reason === "already_exists") console.error(`  Run: meridian profile list`)
    process.exit(1)
  }
  return created.profiles
}

export async function profileAdd(id: string, options: AuthLoginOptions = {}): Promise<void> {
  if (options.chatgpt || chatGptSeatNamed(id)) return chatGptSignInOrExit(id, options)
  if (!isValidProfileId(id)) {
    console.error("\x1b[31m✗ Invalid profile ID.\x1b[0m Use only letters, numbers, hyphens, underscores.")
    process.exit(1)
  }

  // Checked here as well as inside createProfileSlot: this one fails before a
  // browser login the user would otherwise complete for nothing.
  const profiles = loadProfileConfig()
  if (profiles.find(p => p.id === id)) {
    console.error(`\x1b[31m✗ Profile "${id}" already exists.\x1b[0m`)
    console.error(`  Run: meridian profile list`)
    process.exit(1)
  }
  // Offer to import existing ~/.claude credentials if this is the first profile
  // and the default config dir has valid, active auth
  const defaultClaudeDir = join(homedir(), ".claude")
  const alreadyImported = profiles.some(p => p.claudeConfigDir === defaultClaudeDir)
  if (!alreadyImported) {
    const probe = getAuthStatus(defaultClaudeDir)
    if (probe.kind === "verified" && probe.status.loggedIn) {
      const defaultAuth = probe.status
      console.log(`\x1b[32m✓ Found existing Claude credentials (${defaultAuth.email}, ${defaultAuth.subscriptionType || "unknown"})\x1b[0m`)
      const answer = promptYesNo(`  Import as profile "${id}"?`)
      if (answer) {
        const imported = createProfileSlotOrExit(id, { claudeConfigDir: defaultClaudeDir })
        console.log(`\x1b[32m✓ Profile "${id}" imported — using ${defaultAuth.email}\x1b[0m`)
        printEnvHint(imported)
        return
      }
      console.log()
      console.log("  Skipped import — will create a fresh profile instead.")
      console.log()
    }
  }

  const configDir = getProfileDir(id)
  // Created before the login rather than by createProfileSlot afterwards: the
  // `claude auth login` subprocess writes its credentials into this directory,
  // so it has to exist first. The profiles.json entry still waits for success.
  mkdirSync(configDir, { recursive: true })

  console.log(`\x1b[36mAdding profile: ${id}\x1b[0m`)
  console.log(`  Config dir: ${configDir}`)
  console.log()

  // Check if already logged in from a previous attempt
  const existingProbe = getAuthStatus(configDir)
  if (existingProbe.kind === "verified" && existingProbe.status.loggedIn) {
    console.log(`\x1b[32m✓ Already authenticated as ${existingProbe.status.email}\x1b[0m`)
    printEnvHint(createProfileSlotOrExit(id))
    return
  }

  if (!options.headless) {
    console.log("\x1b[33m⚠ Important: Before logging in, make sure you're signed into the")
    console.log(`  correct Claude account in your browser (the one for "${id}").\x1b[0m`)
    console.log()
    console.log("  If you're currently signed into a different account:")
    console.log("    1. Go to https://claude.ai and sign out")
    console.log("    2. Sign in with the account you want for this profile")
    console.log("    3. Come back here — the login will open your browser")
    console.log()
    console.log("  Press Ctrl+C to cancel, or wait for the browser to open...")
  }
  console.log()

  if (options.headless) {
    const success = await completeManualOAuthLogin(configDir)
    if (!success) {
      console.error("\x1b[31m✗ Login failed.\x1b[0m")
      process.exit(1)
    }
  } else {
    // Run claude auth login with the profile's config dir. Route through
    // the sync resolver so we don't depend on `claude` being on PATH (#478).
    const resolvedAuth = resolveClaudeExecutableSync()
    if (!resolvedAuth) {
      console.error("\x1b[31m✗ Could not find a Claude executable to run auth login.\x1b[0m")
      console.error("  Install via: npm install -g @anthropic-ai/claude-code, or set MERIDIAN_CLAUDE_PATH=/path/to/claude")
      process.exit(1)
    }
    const result = spawnSync(resolvedAuth.path, ["auth", "login"], {
      env: buildAuthLoginEnv(configDir, options),
      stdio: "inherit",
    })

    if (result.status !== 0) {
      console.error("\x1b[31m✗ Login failed.\x1b[0m")
      process.exit(1)
    }
  }

  // Verify auth succeeded
  const probe = getAuthStatus(configDir)
  if (probe.kind === "unverified") {
    console.error(`\x1b[33m⚠ ${authStatusProblem(probe)} after login (${probe.reason}).\x1b[0m`)
    process.exit(1)
  }
  const auth = probe.status
  if (!auth.loggedIn) {
    console.error(`\x1b[31m✗ Login did not complete. Try again: meridian profile add ${id}\x1b[0m`)
    process.exit(1)
  }

  if (!options.headless) await recordCliLogin(configDir)
  console.log()
  console.log(`\x1b[32m✓ Profile "${id}" created — logged in as ${auth.email} (${auth.subscriptionType || "unknown"})\x1b[0m`)

  printEnvHint(createProfileSlotOrExit(id))
}

export async function profileAddOauthToken(id: string, tokenArg: string | undefined): Promise<void> {
  if (!isValidProfileId(id)) {
    console.error("\x1b[31m✗ Invalid profile ID.\x1b[0m Use only letters, numbers, hyphens, underscores.")
    process.exit(1)
  }

  let profiles = loadProfileConfig()
  if (profiles.find(p => p.id === id)) {
    console.error(`\x1b[31m✗ Profile "${id}" already exists.\x1b[0m`)
    console.error(`  Run: meridian profile list`)
    process.exit(1)
  }
  profiles = reclaimAlias(profiles, id)

  let token = tokenArg?.trim() ?? ""
  if (!token) {
    console.log(`\x1b[36mAdding profile: ${id} (OAuth token)\x1b[0m`)
    console.log(`  Generate a token with: \x1b[1mclaude setup-token\x1b[0m`)
    console.log()
    token = promptToken(`Paste OAuth token for "${id}" (input hidden):`)
  }

  if (!token) {
    console.error("\x1b[31m✗ Empty token. Aborted.\x1b[0m")
    process.exit(1)
  }

  profiles = withProfileConfigLockSync(profilesConfigFile(), () => {
    const current = readProfileConfigForUpdate(profilesConfigFile())
    if (current.some(p => p.id === id)) throw new Error(`Profile "${id}" was created while the token was being entered`)
    const next = reclaimAlias(current, id)
    next.push({ id, type: "oauth-token", oauthToken: token })
    saveProfileConfig(next)
    return next
  })
  console.log(`\x1b[32m✓ Profile "${id}" added (OAuth token).\x1b[0m`)
  printEnvHint(profiles)
}

type ProfileListDeps = {
  loadProfiles: typeof loadProfileConfig
  resolveExecutable: typeof resolveClaudeExecutableSync
  authStatus: typeof getAuthStatus
}

export function profileList(deps: ProfileListDeps = {
  loadProfiles: loadProfileConfig,
  resolveExecutable: resolveClaudeExecutableSync,
  authStatus: getAuthStatus,
}): void {
  const profiles = deps.loadProfiles()
  const seats = listChatGptSeats(seatContext())
  if (profiles.length === 0) {
    if (seats.length > 0) { printChatGptSeats(seats); return }
    console.log("No profiles configured.")
    console.log("  Add one: meridian profile add <name>")
    return
  }

  console.log("Profiles:\n")
  // Resolve once for this command, including a miss. A cold or hung PATH
  // candidate must not repeat its version wait for every browser profile.
  const resolvedForAuth = profiles.some(p => !p.oauthToken && p.type !== "oauth-token")
    ? deps.resolveExecutable()
    : null
  for (const p of profiles) {
    if (p.oauthToken || p.type === "oauth-token") {
      console.log(`  ${p.id.padEnd(20)} \x1b[32m✓ OAuth token\x1b[0m`)
      continue
    }
    const probe = deps.authStatus(p.claudeConfigDir ?? "", resolvedForAuth)
    const status = probe.kind === "unverified"
      ? `\x1b[33m⚠ ${authStatusProblem(probe)} (${probe.reason})\x1b[0m`
      : probe.status.loggedIn
        ? `\x1b[32m✓ ${probe.status.email} (${probe.status.subscriptionType || "unknown"})\x1b[0m`
        : "\x1b[31m✗ not logged in\x1b[0m"
    console.log(`  ${p.id.padEnd(20)} ${status}`)
    if (p.aliases && p.aliases.length > 0) {
      console.log(`  ${"".padEnd(20)} \x1b[90malso answers to: ${p.aliases.join(", ")}\x1b[0m`)
    }
  }
  console.log()
  printChatGptSeats(seats)
  printEnvHint(profiles)
}

function seatContext(): SeatCliContext {
  return { reserved: new Set(["default", ...loadProfileConfig().flatMap(p => [p.id, ...(p.aliases ?? [])])]) }
}

/** Whether this name is a ChatGPT seat's and no Claude profile's: a Claude profile's name always wins, as on the server. */
function chatGptSeatNamed(id: string): boolean {
  if (loadProfileConfig().some(p => p.id === id || p.aliases?.includes(id))) return false
  return findChatGptSeat(id, seatContext()) !== undefined
}

/** `add` and `login` are one operation for a ChatGPT seat: sign in an existing one again, or add one by a new name. */
async function chatGptSignInOrExit(id: string, options: AuthLoginOptions): Promise<void> {
  if (!await signInChatGptSeat(id, { headless: options.headless }, seatContext())) process.exit(1)
}

export async function profileRemove(id: string): Promise<void> {
  if (chatGptSeatNamed(id)) {
    if (!await removeChatGptSeat(id, seatContext())) process.exit(1)
    return
  }
  if (envBool("CREDENTIALS_READONLY")) {
    console.error("\x1b[31m✗ MERIDIAN_CREDENTIALS_READONLY=1 — this instance may not modify credentials.\x1b[0m")
    console.error("  Remove the profile from the instance that owns them.")
    process.exit(1)
  }

  const result = applyProfileRemove(id)
  if (!result.ok) {
    console.error(`\x1b[31m✗ ${result.error}\x1b[0m`)
    if (result.hint) console.error(`  ${result.hint}`)
    process.exit(1)
  }

  console.log(`\x1b[32m✓ Profile "${id}" removed.\x1b[0m`)
  for (const orphan of result.dirsOrphaned) {
    console.error(`\x1b[33m⚠ Left behind ${orphan.dir}: ${orphan.reason}\x1b[0m`)
  }
  if (result.activeProfile !== undefined) {
    console.log(result.activeProfile ? `  Active profile is now "${result.activeProfile}".` : "  No profile is active now.")
  }
  if (result.profiles.length > 0) {
    printEnvHint(result.profiles)
  }
}

export function profileRename(from: string, to: string): void {
  if (chatGptSeatNamed(from)) {
    if (!renameChatGptSeat(from, to, seatContext())) process.exit(1)
    return
  }
  if (envBool("CREDENTIALS_READONLY")) {
    console.error("\x1b[31m✗ MERIDIAN_CREDENTIALS_READONLY=1 — this instance may not modify credentials.\x1b[0m")
    console.error("  Rename the profile from the instance that owns them.")
    process.exit(1)
  }

  const wasActive = getSetting("activeProfile") === from
  const result = applyProfileRename(from, to, { profilesDir: defaultProfilesDir(), configFile: defaultProfilesConfigFile() })
  if (!result.ok) {
    console.error(`\x1b[31m✗ ${result.error}\x1b[0m`)
    if (result.hint) console.error(`  ${result.hint}`)
    process.exit(1)
  }

  console.log(`\x1b[32m✓ Profile "${from}" renamed to "${to}".\x1b[0m`)
  console.log(`  Requests naming ${result.aliases.map(a => `"${a}"`).join(", ")} are served by "${to}" until the name is added again.`)
  if (wasActive) console.log(`  Active profile is now "${to}".`)
  printEnvHint(result.profiles)
}

export async function profileSwitch(id: string): Promise<void> {
  if (chatGptSeatNamed(id)) {
    if (!switchChatGptSeat(id, seatContext())) process.exit(1)
    return
  }
  const port = process.env.MERIDIAN_PORT ?? process.env.CLAUDE_PROXY_PORT ?? "3456"
  const host = process.env.MERIDIAN_HOST ?? process.env.CLAUDE_PROXY_HOST ?? "127.0.0.1"

  try {
    const res = await fetch(`http://${host}:${port}/profiles/active`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: id }),
      signal: AbortSignal.timeout(5000),
    })
    const body = await res.json() as { success?: boolean; error?: string; provider?: string; activeProfile?: string }
    if (body.success && body.provider === "chatgpt") {
      // The instance keeps its own ChatGPT pointer; the local Claude one must never name a seat.
      console.log(`\x1b[32m✓ Active ChatGPT seat: ${body.activeProfile ?? id}\x1b[0m`)
    } else if (body.success) {
      // Also persist locally so it survives proxy restarts
      setSetting("activeProfile", id)
      console.log(`\x1b[32m✓ Switched to profile: ${id}\x1b[0m`)
    } else {
      console.error(`\x1b[31m✗ ${body.error}\x1b[0m`)
      process.exit(1)
    }
  } catch {
    console.error("\x1b[31m✗ Could not connect to Meridian. Is it running?\x1b[0m")
    process.exit(1)
  }
}

export type ProfileLoginPlan =
  | { action: "create" }
  | { action: "reject-invalid-id" }
  | { action: "reject-oauth-token" }
  | { action: "login"; profile: ProfileConfig }

/**
 * Pure: decide what `meridian profile login <id>` should do.
 *
 * An unknown ID is a request to create that profile, not an error — the ID is
 * validated first because only this branch turns it into a directory. A profile
 * that already exists is never re-validated: it was written by an earlier `add`
 * (or by hand), and login must keep working on it either way.
 *
 * Caller performs the login itself — this returns the decision only.
 */
export function planProfileLogin(id: string, profiles: ProfileConfig[]): ProfileLoginPlan {
  const profile = profiles.find(p => p.id === id)
  if (!profile) return isValidProfileId(id) ? { action: "create" } : { action: "reject-invalid-id" }
  if (profile.oauthToken || profile.type === "oauth-token") return { action: "reject-oauth-token" }
  return { action: "login", profile }
}

export async function profileLogin(id: string, options: AuthLoginOptions = {}): Promise<void> {
  if (options.chatgpt || chatGptSeatNamed(id)) return chatGptSignInOrExit(id, options)
  const plan = planProfileLogin(id, loadProfileConfig())

  if (plan.action === "reject-invalid-id") {
    console.error("\x1b[31m✗ Invalid profile ID.\x1b[0m Use only letters, numbers, hyphens, underscores.")
    process.exit(1)
  }

  if (plan.action === "reject-oauth-token") {
    console.error(`\x1b[31m✗ Profile "${id}" uses an OAuth token; \`claude auth login\` does not apply.\x1b[0m`)
    console.error(`  To replace the token: meridian profile remove ${id} && meridian profile add ${id} --oauth-token`)
    process.exit(1)
  }

  if (plan.action === "create") {
    console.log(yellow(`⚠ Profile "${id}" does not exist yet — adding it first.`))
    console.log()
    await profileAdd(id, options)
    return
  }

  const profile = plan.profile

  console.log(`\x1b[36mRe-authenticating profile: ${id}\x1b[0m`)
  console.log()
  if (!options.headless) {
    console.log("\x1b[33m⚠ Make sure you're signed into the correct Claude account in your browser.\x1b[0m")
  }
  console.log()

  if (options.headless) {
    const configDir = profile.claudeConfigDir ?? getProfileDir(id)
    const expectedAccount = await expectedAccountForProfile(id, configDir)
    const success = await completeManualOAuthLogin(configDir, expectedAccount)
    if (!success) {
      console.error("\x1b[31m✗ Login failed.\x1b[0m")
      process.exit(1)
    }
  } else {
    // Route through the sync resolver — see profileAdd above (#478).
    const resolvedLogin = resolveClaudeExecutableSync()
    if (!resolvedLogin) {
      console.error("\x1b[31m✗ Could not find a Claude executable to run auth login.\x1b[0m")
      console.error("  Install via: npm install -g @anthropic-ai/claude-code, or set MERIDIAN_CLAUDE_PATH=/path/to/claude")
      process.exit(1)
    }
    const result = spawnSync(resolvedLogin.path, ["auth", "login"], {
      env: buildAuthLoginEnv(profile.claudeConfigDir, options),
      stdio: "inherit",
    })

    if (result.status !== 0) {
      console.error("\x1b[31m✗ Login failed.\x1b[0m")
      process.exit(1)
    }
  }

  const probe = getAuthStatus(profile.claudeConfigDir ?? "")
  if (probe.kind === "unverified") {
    console.warn(`[meridian] ${authStatusProblem(probe)} after login (${probe.reason}).`)
  } else if (probe.status.loggedIn) {
    if (!options.headless) await recordCliLogin(profile.claudeConfigDir)
    console.log(`\x1b[32m✓ Profile "${id}" authenticated as ${probe.status.email}\x1b[0m`)
  }
}

/** Synchronous Y/n prompt. Returns true for yes (default). */
function promptYesNo(question: string): boolean {
  // Write the prompt to stderr (inherited → visible in terminal).
  // Spawn a tiny node process to read one line from stdin and echo it to
  // stdout (piped) so we can capture the answer without a readline dep here.
  process.stderr.write(`${question} [Y/n] `)
  const result = spawnSync("node", ["-e", [
    `const rl = require("readline").createInterface({ input: process.stdin });`,
    `rl.once("line", (a) => { process.stdout.write(a); rl.close(); });`,
    `rl.once("close", () => process.exit(0));`,
  ].join("\n")], { stdio: ["inherit", "pipe", "inherit"] })
  const answer = (result.stdout?.toString().trim() ?? "").toLowerCase()
  return answer !== "n" && answer !== "no"
}

function promptLine(question: string): string {
  process.stderr.write(`${question} `)
  const result = spawnSync("node", ["-e", [
    `const rl = require("readline").createInterface({ input: process.stdin });`,
    `rl.once("line", (a) => { process.stdout.write(a); rl.close(); });`,
    `rl.once("close", () => process.exit(0));`,
  ].join("\n")], { stdio: ["inherit", "pipe", "inherit"] })
  return result.stdout?.toString().trim() ?? ""
}

/** Synchronous secret prompt. Reads one line from stdin without echoing typed
 *  characters (TTY). Falls back to a piped read when stdin is not a TTY so
 *  `echo $TOKEN | meridian profile add ci --oauth-token` keeps working. */
function promptToken(question: string): string {
  process.stderr.write(`${question}\n> `)
  const script = [
    `const stdin = process.stdin;`,
    `if (!stdin.isTTY) {`,
    `  let buf = "";`,
    `  stdin.setEncoding("utf8");`,
    `  stdin.on("data", (c) => { buf += c; });`,
    `  stdin.on("end", () => { process.stdout.write(buf.split(/\\r?\\n/)[0] || ""); process.exit(0); });`,
    `} else {`,
    `  stdin.setRawMode(true); stdin.resume(); stdin.setEncoding("utf8");`,
    `  let input = "";`,
    `  stdin.on("data", (key) => {`,
    `    if (key === "\\u0003") { process.stderr.write("\\n"); process.exit(1); }`,
    `    else if (key === "\\r" || key === "\\n") {`,
    `      stdin.setRawMode(false); process.stderr.write("\\n");`,
    `      process.stdout.write(input); process.exit(0);`,
    `    }`,
    `    else if (key === "\\u007f" || key === "\\b") {`,
    `      if (input.length > 0) input = input.slice(0, -1);`,
    `    }`,
    `    else { input += key; }`,
    `  });`,
    `}`,
  ].join("\n")
  const result = spawnSync("node", ["-e", script], { stdio: ["inherit", "pipe", "inherit"] })
  if (result.status !== 0) {
    process.stderr.write("\n")
    process.exit(1)
  }
  return (result.stdout?.toString() ?? "").trim()
}

function printEnvHint(_profiles: ProfileConfig[]): void {
  console.log(`\x1b[90mConfig: ${profilesConfigFile()}\x1b[0m`)
  console.log("\x1b[90mProfiles are picked up automatically — no restart needed.\x1b[0m")
}

export function profileHelp(): void {
  console.log(`meridian profile — manage Claude account profiles and ChatGPT seats

Commands:
  meridian profile add <name> [--headless]          Add a profile via Claude OAuth login
  meridian profile add <name> --oauth-token [TOKEN] Add a profile from a \`claude setup-token\` value
                                                    (if TOKEN is omitted, you will be prompted; input is hidden)
  meridian profile add <name> --chatgpt [--headless]
                                                    Add a ChatGPT seat via ChatGPT sign-in (--headless: a
                                                    one-time code to enter in any browser)
  meridian profile list                             List profiles and auth status
  meridian profile rename <old> <new>               Rename a profile; <old> keeps routing to it until reused
  meridian profile remove <name>                    Remove a profile
  meridian profile switch <name>                    Switch the active profile (requires running proxy)
  meridian profile login <name> [--headless]        Re-authenticate a profile, adding it first if it does not
                                                    exist yet (claude-max only)

Every command acts on a ChatGPT seat by its name, as on a Claude profile. For a
seat, \`add\` and \`login\` are the same: an existing seat is signed in again (it must
come back as the same account and workspace), a new name adds a seat.

Examples:
  meridian profile add personal                     # Add personal account (browser login)
  meridian profile add work                         # Add work account
  meridian profile add work --headless              # Print OAuth URL, prompt for returned code, store credentials
  meridian profile add ci --oauth-token             # Add headless CI profile (prompted, no echo)
  meridian profile add ci --oauth-token sk-ant-oat01-...
                                                    # Add headless CI profile (token from CLI argument)
  meridian profile login work --headless            # Re-authenticate via OAuth URL/code prompt
  meridian profile add work-gpt --chatgpt           # Add a ChatGPT seat
  meridian profile login work-gpt --headless        # Sign a ChatGPT seat in again by one-time code
  meridian profile switch work                      # Switch to work account
  meridian profile rename work employer             # Rename; "work" still routes to it
  meridian profile list                             # Show all profiles`)
}

/**
 * Cross-platform OAuth token refresh for Claude Code credentials.
 *
 * Storage backends:
 *   macOS  — system Keychain via /usr/bin/security (no prompt — pre-authorised)
 *   Linux  — ~/.claude/.credentials.json
 *
 * The credential store is dependency-injectable for testing. Production code
 * uses createPlatformCredentialStore() which picks the right backend
 * automatically.
 *
 * Concurrent calls to refreshOAuthToken() are deduplicated: if a refresh is
 * already in flight, subsequent callers wait for the same promise rather than
 * issuing a second network request and racing on the write.
 */

import { execFile as execFileCb } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { homedir, platform, userInfo } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { configDir, defaultConfigDir } from "../configDir"
import { claudeLog } from "../logger"
import { authLifecycleFor, noteRefreshRejected, noteRefreshSucceeded, recordInBackground, refreshTokenId } from "./authLifecycle"
import { canonicalCredentialPath, ClaudeCredentialPublicationError, withClaudeCredentialPublication } from "./claudeCredentialPublication"
import { isCredentialsReadOnly, refuseCredentialWrite } from "./credentialsMode"
import { publishFileSnapshot } from "./lockedFile"
import { planReadingDue, readPlanUpdate, resetPlanRecheck, runCredentialMaintenance } from "./planRecheck"

const execFile = promisify(execFileCb)

const OAUTH_TOKEN_URL = "https://platform.claude.com/v1/oauth/token"
const OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
const KEYCHAIN_SERVICE = "Claude Code-credentials"
const CREDENTIALS_FILE = `${homedir()}/.claude/.credentials.json`
const DEFAULT_CLAUDE_DIR = `${homedir()}/.claude`

/**
 * Map a `claudeConfigDir` to the keychain service name claude-code uses
 * for that directory.
 *
 * Default `~/.claude` uses the bare service name `Claude Code-credentials`.
 * Any other directory uses `Claude Code-credentials-<sha256(absPath).slice(0,8)>` —
 * matching claude-code's own convention so we can read OAuth tokens for
 * additional Meridian profiles without prompting the user.
 */
export function configDirToKeychainService(claudeConfigDir: string): string {
  const abs = resolve(claudeConfigDir)
  if (abs === resolve(DEFAULT_CLAUDE_DIR)) return KEYCHAIN_SERVICE
  const hash = createHash("sha256").update(abs).digest("hex").slice(0, 8)
  return `${KEYCHAIN_SERVICE}-${hash}`
}

/** Map `claudeConfigDir` to the file-based credentials path. */
export function configDirToCredentialsFile(claudeConfigDir: string): string {
  return join(resolve(claudeConfigDir), ".credentials.json")
}

export interface OAuthCredentials {
  accessToken: string
  refreshToken: string
  expiresAt: number
  /**
   * When the *refresh* token itself stops working — i.e. when the login dies
   * and an interactive `claude login` becomes mandatory. Written by the CLI at
   * login; optional because nothing guarantees its presence.
   *
   * Distinct from `expiresAt`, which is the ~8h access-token lifetime that the
   * background scheduler rolls on its own. No amount of refreshing extends
   * this one unless Anthropic hands back a new value (see `doRefresh`).
   */
  refreshTokenExpiresAt?: number
  scopes?: string[]
  subscriptionType?: string
  rateLimitTier?: string
  /**
   * Which seat a Team member holds. The only field that separates a Premium
   * seat from a Standard one: measured across twelve live accounts, every
   * Premium seat reports `rate_limit_tier: "default_claude_max_5x"` — what a
   * personal Max 5x reports — and a Standard seat reports `default_raven`,
   * which names no published allotment at all.
   */
  seatTier?: string | null
  planCheckedAt?: number
}

export interface CredentialsFile {
  claudeAiOauth: OAuthCredentials
  [key: string]: unknown
}

// ---------------------------------------------------------------------------
// Credential store interface — injectable for testing
// ---------------------------------------------------------------------------

export interface CredentialStore {
  /** Stable identity for in-flight refresh deduplication across store instances. */
  refreshKey?: string
  readonly publicationLockTarget?: () => string
  read(): Promise<CredentialsFile | null>
  write(credentials: CredentialsFile): Promise<boolean>
}

/**
 * Wrap a store so that, under MERIDIAN_CREDENTIALS_READONLY, `write()` refuses
 * and logs instead of touching the backend. Reads are untouched — re-reading
 * is how this instance picks up a rotation performed by the other one.
 *
 * Applied inside the two builders rather than at `createPlatformCredentialStore`
 * so that EVERY store this module can hand out is guarded, including the
 * module-level singletons and any backend added later. That is the point of
 * putting the refusal at the store seam: a caller nobody anticipated (a new
 * route, a CLI command, a plugin reaching through an exported store) fails
 * loudly here rather than silently corrupting a token file that a production
 * instance depends on.
 *
 * Returning false rather than throwing keeps every existing caller on the
 * write-failed path it already handles (`doRefresh` returns false, the CLI
 * prints its failure, callers fall back to the token on disk).
 */
function guardCredentialWrites(store: CredentialStore): CredentialStore {
  return {
    ...store,
    async write(credentials) {
      if (isCredentialsReadOnly()) {
        return refuseCredentialWrite("credential-store", store.refreshKey ?? "unknown-store")
      }
      const written = await store.write(credentials)
      if (written) invalidateCredentialFacts(store.refreshKey)
      return written
    },
  }
}

/**
 * Serialize a credentials object to the on-disk / Keychain format Claude Code
 * expects.
 *
 * MUST be compact (no whitespace) — Claude Code's credential parser cannot
 * read pretty-printed JSON and treats the user as logged out when it
 * encounters one. See issue #452.
 *
 * Exported so the regression test can pin the output format directly.
 */
export function serializeCredentials(credentials: CredentialsFile): string {
  return JSON.stringify(credentials)
}

// ---------------------------------------------------------------------------
// macOS Keychain backend
// ---------------------------------------------------------------------------
//
// Claude Code stores credentials as hex-encoded JSON in the Keychain after
// `claude login`. Older installs may store raw JSON. We detect on read and
// preserve the original encoding on write so Claude Code can always read back
// what we write.

function parseKeychainValue(raw: string): { credentials: CredentialsFile; wasHex: boolean } | null {
  const trimmed = raw.trim()
  // Try raw JSON first
  try {
    return { credentials: JSON.parse(trimmed) as CredentialsFile, wasHex: false }
  } catch {}
  // Try hex-decoded JSON (Claude Code's format after `claude login`)
  try {
    const decoded = Buffer.from(trimmed, "hex").toString("utf-8")
    return { credentials: JSON.parse(decoded) as CredentialsFile, wasHex: true }
  } catch {}
  return null
}

// Track encoding format across read → write within the same refresh call.
// Keyed by service name so per-profile stores don't clobber each other.
const keychainWasHexByService = new Map<string, boolean>()

function buildMacosStore(serviceName: string): CredentialStore {
  return guardCredentialWrites({
    refreshKey: `keychain:${serviceName}`,
    publicationLockTarget: () => {
      const lockId = createHash("sha256").update(JSON.stringify([userInfo().username, serviceName])).digest("hex")
      return join(credentialStorePlatformOverrideForTests === null ? defaultConfigDir() : configDir(), "claude-keychain-publications", lockId)
    },

    async read() {
      try {
        const { stdout } = await execFile(
          "/usr/bin/security",
          ["find-generic-password", "-s", serviceName, "-a", userInfo().username, "-w"],
          { timeout: 5000 }
        )
        const parsed = parseKeychainValue(stdout)
        if (!parsed) throw new Error("Could not parse keychain value as JSON or hex-encoded JSON")
        keychainWasHexByService.set(serviceName, parsed.wasHex)
        return parsed.credentials
      } catch (err) {
        claudeLog("token_refresh.keychain_read_failed", {
          reason: err instanceof SyntaxError ? "invalid-json" : "read-failed",
        })
        return null
      }
    },

    async write(credentials) {
      const json = serializeCredentials(credentials)
      const wasHex = keychainWasHexByService.get(serviceName) ?? false
      // Write back in the same encoding Claude Code expects — hex after `claude login`.
      const value = wasHex ? Buffer.from(json).toString("hex") : json
      try {
        await execFile(
          "/usr/bin/security",
          ["add-generic-password", "-U", "-s", serviceName, "-a", userInfo().username, "-w", value],
          { timeout: 5000 }
        )
        return true
      } catch (err) {
        // execFile errors include command arguments, including the credential
        // passed to security's -w flag. Keep only non-secret failure metadata.
        claudeLog("token_refresh.keychain_write_failed", {
          service: serviceName,
          reason: "command_failed",
          exitCode: err instanceof Error && "code" in err && typeof err.code === "number"
            ? err.code
            : undefined,
        })
        return false
      }
    },
  })
}

const macosStore: CredentialStore = buildMacosStore(KEYCHAIN_SERVICE)

// ---------------------------------------------------------------------------
// Linux / file backend
// ---------------------------------------------------------------------------

function buildFileStore(filePath: string): CredentialStore {
  const absPath = resolve(filePath)
  return guardCredentialWrites({
    refreshKey: `file:${absPath}`,
    publicationLockTarget: () => `${canonicalCredentialPath(absPath)}.meridian-publish`,

    async read() {
      try {
        if (!existsSync(absPath)) return null
        return JSON.parse(readFileSync(absPath, "utf-8")) as CredentialsFile
      } catch (err) {
        claudeLog("token_refresh.file_read_failed", { reason: err instanceof SyntaxError ? "invalid-json" : "read-failed" })
        return null
      }
    },

    async write(credentials) {
      try {
        publishFileSnapshot(canonicalCredentialPath(absPath), serializeCredentials(credentials))
        return true
      } catch (err) {
        claudeLog("token_refresh.file_write_failed", { reason: err instanceof Error ? "write-failed" : "unknown" })
        return false
      }
    },
  })
}


const fileStore: CredentialStore = buildFileStore(CREDENTIALS_FILE)

/**
 * Returns the appropriate credential store for the current platform.
 *
 * If `claudeConfigDir` is provided, returns a profile-specific store that
 * reads from the matching keychain entry (macOS) or `<dir>/.credentials.json`
 * (Linux). Default behaviour (no opts) is unchanged — reads from the
 * standard `~/.claude` location.
 */
let credentialStorePlatformOverrideForTests: NodeJS.Platform | null = null

/** Test-only override so file-backed credential routes can run on macOS without touching the login Keychain. */
export function setCredentialStorePlatformForTests(override: NodeJS.Platform | null): void {
  credentialStorePlatformOverrideForTests = override
}

export function createPlatformCredentialStore(opts?: { claudeConfigDir?: string }): CredentialStore {
  const currentPlatform = credentialStorePlatformOverrideForTests ?? platform()
  if (opts?.claudeConfigDir) {
    if (currentPlatform === "darwin") {
      return buildMacosStore(configDirToKeychainService(opts.claudeConfigDir))
    }
    return buildFileStore(configDirToCredentialsFile(opts.claudeConfigDir))
  }
  return currentPlatform === "darwin" ? macosStore : fileStore
}

/** Look up the appropriate file path for a profile (Linux convention even on macOS for inspection). */
export function credentialsFilePathForProfile(claudeConfigDir?: string): string {
  return claudeConfigDir ? configDirToCredentialsFile(claudeConfigDir) : CREDENTIALS_FILE
}

/**
 * What the stored credential says about this account's ability to authenticate.
 *
 * `unknown` is deliberately NOT a soft `absent`. `read()` answers `null` both
 * for a credential that is not there and for one it could not parse, so from
 * here the two are indistinguishable - and a Keychain that momentarily refuses,
 * or a file caught mid-write, must never be allowed to report a working account
 * as logged out. Only a credential that was read successfully and carries no
 * access token is `absent`.
 */
export type StoredCredentialPresence = "present" | "absent" | "unknown"

/** Current, uncached facts about this store; deadlines do not establish auth. */
export interface StoredCredentialSnapshot {
  presence: StoredCredentialPresence
  refreshTokenExpiresAt?: number
  accessTokenExpiresAt?: number
  /** Which refresh token is stored, as authLifecycle identifies it; never the token. */
  refreshTokenId?: string
}

function validStoredExpiry(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8.64e15
    ? value : undefined
}

export async function readStoredCredentialSnapshot(store: CredentialStore): Promise<StoredCredentialSnapshot> {
  let credentials: CredentialsFile | null
  try {
    credentials = await store.read()
  } catch {
    return { presence: "unknown" }
  }
  if (!credentials) return { presence: "unknown" }
  const oauth = credentials.claudeAiOauth
  const accessToken = oauth?.accessToken
  return {
    presence: typeof accessToken === "string" && accessToken.length > 0 ? "present" : "absent",
    refreshTokenExpiresAt: validStoredExpiry(oauth?.refreshTokenExpiresAt),
    accessTokenExpiresAt: validStoredExpiry(oauth?.expiresAt),
    refreshTokenId: refreshTokenId(typeof oauth?.refreshToken === "string" ? oauth.refreshToken : undefined),
  }
}

export async function readStoredCredentialPresence(store: CredentialStore): Promise<StoredCredentialPresence> {
  return (await readStoredCredentialSnapshot(store)).presence
}

// ---------------------------------------------------------------------------
// OAuth refresh
// ---------------------------------------------------------------------------

/**
 * Refresh the Claude Code OAuth access token.
 *
 * Reads the stored refresh token, exchanges it for a new access token via
 * Anthropic's OAuth endpoint, and writes the updated credentials back.
 *
 * Returns true on success, false on any failure. Concurrent calls share one
 * in-flight request so only one network round-trip is made.
 *
 * @param store  Override the credential store (for testing).
 */
export async function refreshOAuthToken(store?: CredentialStore): Promise<boolean> {
  const s = store ?? createPlatformCredentialStore()

  // Refusing the WRITE is not sufficient, and stopping here is not merely an
  // optimisation. A refresh_token grant rotates the token server-side: the
  // moment this instance calls the endpoint, the refresh token on disk can
  // stop working — and having refused to persist the replacement, we would
  // have invalidated the other instance's credentials AND thrown away the
  // only thing that could have repaired them. Not making the call is the
  // only safe behaviour, so the refusal has to sit above the network round
  // trip rather than at the store.
  if (isCredentialsReadOnly()) {
    return refuseCredentialWrite("oauth-refresh", s.refreshKey ?? "unknown-store")
  }

  return runCredentialMaintenance(s, { kind: "token", run: () => doRefresh(s) })
}

/**
 * Re-read the plan of a credential whose access token is still valid, and
 * write only the plan fields the reading carried. Runs in the same per-store
 * slot as a token rotation, so a slow plan response can never write back
 * tokens a concurrent rotation has already replaced.
 */
async function recheckStoredPlan(store: CredentialStore): Promise<boolean> {
  const credentials = await store.read()
  const oauth = credentials?.claudeAiOauth
  if (!oauth?.accessToken) return false
  const { accessToken, refreshToken } = oauth
  const update = await readPlanUpdate(oauth, store)
  if (!update) return true
  try {
    return await withClaudeCredentialPublication(store, async () => {
      const current = await store.read()
      if (!current || current.claudeAiOauth?.accessToken !== accessToken || current.claudeAiOauth.refreshToken !== refreshToken) return true
      if (!(await store.write(withPlanUpdate(current, update)))) return false
      invalidateCredentialFacts(store.refreshKey)
      claudeLog("auth.plan_rechecked", { fields: update.fields, checkedAt: update.checkedAt })
      return true
    })
  } catch (error) {
    if (!(error instanceof ClaudeCredentialPublicationError)) throw error
    claudeLog("auth.plan_recheck_skipped", { reason: "publication-lock-unavailable" })
    return false
  }
}

function withPlanUpdate(credentials: CredentialsFile, update: NonNullable<Awaited<ReturnType<typeof readPlanUpdate>>>): CredentialsFile {
  const oauth = { ...credentials.claudeAiOauth, ...update.fields, planCheckedAt: update.checkedAt }
  if (update.fields.seatTier === null) delete oauth.seatTier
  return { ...credentials, claudeAiOauth: oauth }
}

async function doRefresh(store: CredentialStore): Promise<boolean> {
  const credentials = await store.read()
  if (!credentials) {
    claudeLog("token_refresh.no_credentials", {})
    return false
  }

  const prior = credentials.claudeAiOauth
  if (typeof prior?.refreshToken !== "string" || !prior.refreshToken) {
    claudeLog("token_refresh.no_refresh_token", {})
    return false
  }
  const { refreshToken, accessToken: previousAccessToken } = prior

  let response: Response
  try {
    response = await fetch(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: OAUTH_CLIENT_ID,
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    claudeLog("token_refresh.request_failed", { reason: err instanceof Error ? "request-failed" : "unknown" })
    return false
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "")
    // Only RFC 6749 `invalid_grant` says the refresh token itself is no good.
    // `invalid_request`, `invalid_client`, a throttle or an outage says nothing
    // about whether the login is alive.
    const code = oauthErrorCode(body)
    claudeLog("token_refresh.bad_response", { status: response.status, reason: code === "invalid_grant" ? code : "other" })
    if (code === "invalid_grant") recordInBackground(() => noteRefreshRefused(store, refreshToken, code))
    return false
  }

  let tokenData: {
    access_token: string
    refresh_token?: string
    expires_in?: number
    expires_at?: number
    refresh_token_expires_at?: number
    refresh_token_expires_in?: number
  }
  try {
    tokenData = await response.json() as typeof tokenData
  } catch (err) {
    claudeLog("token_refresh.parse_failed", { reason: err instanceof SyntaxError ? "invalid-json" : "unreadable" })
    return false
  }

  const now = Date.now()
  const expiresAt =
    tokenData.expires_at ??
    (tokenData.expires_in ? now + tokenData.expires_in * 1000 : now + 8 * 60 * 60 * 1000)

  // The refresh token is rotated on every refresh, so its expiry may roll
  // forward too. Anthropic does not currently document returning this. The
  // previous code preserved any on-disk value through the spread below but
  // never parsed a new one from the response, so the stored expiry could only
  // ever be as old as the last interactive login — leaving any countdown built
  // on it pessimistic. Persist it when offered; keep the previous value when
  // not, which is the conservative direction (warn early rather than never).
  const refreshTokenExpiresAtRaw =
    tokenData.refresh_token_expires_at ??
    (tokenData.refresh_token_expires_in ? now + tokenData.refresh_token_expires_in * 1000 : undefined)
  // A refresh that just succeeded proves the refresh token is still valid, so
  // its expiry must lie in the future. Reject anything else — a seconds-rather
  // -than-ms value would land in 1970 and read downstream as "login already
  // expired", turning a healthy proxy into a permanent alert.
  const refreshTokenExpiresAt =
    refreshTokenExpiresAtRaw && refreshTokenExpiresAtRaw > now ? refreshTokenExpiresAtRaw : undefined

  const rotation = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token ?? refreshToken,
    expiresAt,
    ...(refreshTokenExpiresAt ? { refreshTokenExpiresAt } : {}),
  }

  // A plan can change while the login stays the same (Pro to Max, a Team seat
  // moved to another tier), so a reading expires instead of being taken once.
  // A due reading rides along with the rotation's single write; a fresh
  // reported field wins over the stored one, and a field the reading omitted
  // keeps its stored value.
  const planUpdate = await readPlanUpdate({ ...prior, ...rotation }, store)
  try {
    return await withClaudeCredentialPublication(store, async () => {
      const current = await store.read()
      const oauth = current?.claudeAiOauth
      if (!current || !oauth || oauth.accessToken !== previousAccessToken || oauth.refreshToken !== refreshToken) {
        claudeLog("token_refresh.publication_skipped", { reason: oauth ? "grant-changed" : "unverified" })
        return false
      }
      const rotated = { ...current, claudeAiOauth: { ...oauth, ...rotation } }
      const replacement = planUpdate ? withPlanUpdate(rotated, planUpdate) : rotated
      if (!(await store.write(replacement))) return false
      invalidateCredentialFacts(store.refreshKey)
      claudeLog("token_refresh.success", { expiresAt, refreshTokenExpiresAt, backfilledPlan: Object.keys(planUpdate?.fields ?? {}) })
      const { refreshTokenExpiresAt: renewedDeadline, refreshToken: renewedToken } = replacement.claudeAiOauth
      recordInBackground(() => noteRefreshSucceeded(store.refreshKey, { refreshTokenExpiresAt: renewedDeadline, refreshToken: renewedToken }))
      return true
    })
  } catch (error) {
    if (!(error instanceof ClaudeCredentialPublicationError)) throw error
    claudeLog("token_refresh.publication_skipped", { reason: "publication-lock-unavailable" })
    return false
  }
}

/**
 * The `error` code of a refused token request: a fixed vocabulary such as
 * `invalid_grant`, never a secret. Accepts the OAuth shape (`error: "…"`) and
 * the Anthropic API shape (`error: { type: "…" }`).
 */
export function oauthErrorCode(body: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return undefined
  }
  if (typeof parsed !== "object" || parsed === null) return undefined
  const error = (parsed as { error?: unknown }).error
  const code = typeof error === "string"
    ? error
    : typeof error === "object" && error !== null ? (error as { type?: unknown }).type : undefined
  return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : undefined
}

/** How long a Claude Code process that rotated the token first may take to write its replacement down. */
export const ROTATION_SETTLE_MS = 750

/**
 * Record an `invalid_grant` as a logout only when the refused refresh token is
 * provably still the stored one. Claude Code refreshes the same credential
 * from its own processes, and a token rotated there a moment earlier is
 * refused for that reason alone. The store is read twice, ROTATION_SETTLE_MS
 * apart, because the rotating process may still be writing. A read that fails
 * or returns nothing proves nothing, so it records nothing: unknown stays
 * unknown.
 */
async function noteRefreshRefused(store: CredentialStore, sentRefreshToken: string, detail: string): Promise<void> {
  if (!store.refreshKey || authLifecycleFor(store.refreshKey)?.firstUnauthedAt) return
  const stillStored = async (): Promise<boolean | undefined> => {
    let onDisk: CredentialsFile | null
    try {
      onDisk = await store.read()
    } catch {
      return undefined
    }
    const token = onDisk?.claudeAiOauth?.refreshToken
    return typeof token === "string" && token.length > 0 ? token === sentRefreshToken : undefined
  }
  let verdict = await stillStored()
  if (verdict === true) {
    await new Promise(resolve => setTimeout(resolve, ROTATION_SETTLE_MS))
    verdict = await stillStored()
  }
  if (verdict === true) {
    await noteRefreshRejected(store.refreshKey, { detail, refreshToken: sentRefreshToken })
    return
  }
  claudeLog(verdict === false ? "token_refresh.rotated_elsewhere" : "token_refresh.refusal_unverified", { detail })
}

/**
 * Refresh the access token if it is within `bufferMs` of expiry.
 *
 * Cheap to call before every SDK request: when the token isn't due yet this
 * is just one credential-store read. When it is due, the underlying
 * `refreshOAuthToken()` call is in-flight-deduplicated so concurrent callers
 * share one network round-trip.
 *
 * Returns true when the token is fresh after the call (already valid OR
 * successfully refreshed), false on any failure (no credentials, no
 * expiresAt, refresh request failed). False is non-fatal — the caller
 * proceeds with whatever token is on disk and falls back to the reactive
 * refresh-on-401 path if Anthropic rejects it.
 *
 * `recheckPlan` is for the background maintenance loop only: a valid token
 * then also gets its plan re-read when that reading is due. The request path
 * leaves it off, so admitting a request never waits on the profile endpoint.
 */
export async function ensureFreshToken(
  store?: CredentialStore,
  bufferMs = 5 * 60 * 1000,
  recheckPlan = false,
): Promise<boolean> {
  const s = store ?? createPlatformCredentialStore()
  const credentials = await s.read()
  const expiresAt = credentials?.claudeAiOauth?.expiresAt
  if (!expiresAt) return false
  if (expiresAt - Date.now() > bufferMs) {
    if (recheckPlan && !isCredentialsReadOnly() && planReadingDue(credentials.claudeAiOauth, s)) {
      await runCredentialMaintenance(s, { kind: "plan", run: () => recheckStoredPlan(s) })
    }
    return true
  }
  // Read-only instances report the token as they found it instead of routing
  // into a refusal. This runs before every SDK request, so the refusal log
  // would repeat per request for the whole buffer window; the refusal belongs
  // on deliberate refresh attempts. False is already the documented non-fatal
  // result — the caller proceeds with the on-disk token, which the instance
  // that OWNS the refresh keeps current.
  if (isCredentialsReadOnly()) return false
  return refreshOAuthToken(s)
}

/**
 * Default warning window before the login dies, in days.
 *
 * Three, matching the CLI's own `tff` constant — the window outside which it
 * suppresses the expiry tip entirely. The login only lasts 30 days, so a wider
 * window would spend a tenth of every cycle in the alerting state and train
 * the alert to be ignored. Override with MERIDIAN_AUTH_RENEWAL_WARN_DAYS.
 */
export const DEFAULT_RENEWAL_WARN_DAYS = 3

/**
 * Parse the MERIDIAN_AUTH_RENEWAL_WARN_DAYS window, falling back to the
 * default for anything unusable.
 *
 * An explicit finite check rather than `Number(raw) || DEFAULT`: `0` is a
 * legitimate setting — warn only once the login has actually lapsed — and the
 * shortcut would swallow it as falsy. Negative windows are rejected too; they
 * would mean "warn only after the login has been dead for N days", which no
 * monitor wants.
 */
export function resolveRenewalWarnDays(raw: string | undefined): number {
  const parsed = raw ? Number(raw) : NaN
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_RENEWAL_WARN_DAYS
}

export interface AuthRenewalStatus {
  /** Epoch ms the refresh token stops working, when known. */
  refreshTokenExpiresAt?: number
  /** Whole days until then. Negative once it has passed. */
  daysUntilRenewal?: number
  /** True once inside the warning window — the field monitors should alert on. */
  renewalRequiredSoon: boolean
}

/**
 * Report how long the *login* has left, as opposed to the access token.
 *
 * This is the signal behind Claude Code's "your login expires in N days"
 * warning: when the refresh token dies, the background scheduler can no longer
 * keep the proxy alive and someone must run `claude login` interactively.
 * Nothing in the automated path recovers from it.
 *
 * `renewalRequiredSoon` stays false when the expiry is unknown — an absent
 * field is not evidence of an imminent problem, and alerting on it would fire
 * on every deployment that predates the CLI writing it.
 */
/**
 * How long a read of the stored credential facts stays fresh.
 *
 * `/health` is hot: the dashboard polls it every 10s per open page, plugin
 * health checks hit it, and external monitors poll it too. On macOS a
 * credential-store read spawns `/usr/bin/security find-generic-password`, so
 * reading per request means a subprocess per poll — for values that move on a
 * ~30-day cadence at best, and only at login for the plan. Five minutes is far
 * shorter than any meaningful change to either and still collapses ~97% of the
 * reads.
 */
const CREDENTIAL_FACTS_TTL_MS = 5 * 60_000

/**
 * The fields read off a credential file that describe the *account* rather
 * than the current access token. One read serves all of them because they
 * arrive in one file and are wanted by the same request: `/health` reports the
 * login window and the plan together.
 */
interface StoredCredentialFacts {
  refreshTokenExpiresAt?: number
  subscriptionType?: string
  rateLimitTier?: string
  seatTier?: string | null
}

const credentialFactsCache = new Map<string, { value: StoredCredentialFacts; at: number }>()
const credentialFactsInflight = new Map<string, Promise<StoredCredentialFacts>>()
// Bumped by every successful write, so a read that started before the write
// cannot cache the value it saw once it finishes.
const credentialFactsVersions = new Map<string, number>()
let credentialFactsGeneration = 0

function invalidateCredentialFacts(key: string | undefined): void {
  if (!key) return
  credentialFactsVersions.set(key, (credentialFactsVersions.get(key) ?? 0) + 1)
  credentialFactsCache.delete(key)
  credentialFactsInflight.delete(key)
}

/** Drop cached credential facts — for tests, and after a re-login. */
export function resetAuthRenewalCache(): void {
  credentialFactsGeneration++
  credentialFactsVersions.clear()
  credentialFactsCache.clear()
  credentialFactsInflight.clear()
}

/**
 * Read the account-describing credential fields, cached per credential store.
 *
 * Keyed on `refreshKey`, which both real stores set (`keychain:` / `file:`).
 * A store WITHOUT one is not cached at all: its identity is unknown, so
 * caching could conflate genuinely different accounts — the same reasoning
 * that makes the key profile-scoped in the first place.
 *
 * A failed read is never cached. A keychain blip should retry on the next
 * poll, not suppress the renewal warning for the whole TTL.
 */
async function readCredentialFacts(s: CredentialStore): Promise<StoredCredentialFacts> {
  const key = s.refreshKey
  if (key) {
    const cached = credentialFactsCache.get(key)
    if (cached && Date.now() - cached.at < CREDENTIAL_FACTS_TTL_MS) return cached.value
    const inflight = credentialFactsInflight.get(key)
    if (inflight) return inflight
  }

  const generation = credentialFactsGeneration
  const version = key ? credentialFactsVersions.get(key) ?? 0 : 0
  const read = (async (): Promise<StoredCredentialFacts> => {
    let credentials: CredentialsFile | null = null
    try {
      credentials = await s.read()
    } catch {
      return {}
    }
    const oauth = credentials?.claudeAiOauth
    const value: StoredCredentialFacts = {
      refreshTokenExpiresAt: oauth?.refreshTokenExpiresAt,
      subscriptionType: oauth?.subscriptionType,
      rateLimitTier: oauth?.rateLimitTier,
      seatTier: oauth?.seatTier,
    }
    if (key && generation === credentialFactsGeneration && version === (credentialFactsVersions.get(key) ?? 0)) {
      credentialFactsCache.set(key, { value, at: Date.now() })
    }
    return value
  })()

  if (!key) return read
  credentialFactsInflight.set(key, read)
  try {
    return await read
  } finally {
    if (credentialFactsInflight.get(key) === read) credentialFactsInflight.delete(key)
  }
}

/**
 * The plan fields a login persisted, as stored.
 *
 * `claude auth status` reports `subscriptionType` and nothing else, so the
 * tier that separates Max 5x from Max 20x is only ever available here. Both
 * fields are optional on disk — a credential file written before Meridian
 * persisted them has neither — and absent keys are omitted rather than nulled
 * so a caller can spread the result over a live status without erasing it.
 */
export interface StoredPlanFields {
  subscriptionType?: string
  rateLimitTier?: string
  seatTier?: string
}

export async function getStoredPlanFields(
  store?: CredentialStore,
): Promise<StoredPlanFields> {
  const s = store ?? createPlatformCredentialStore()
  const { subscriptionType, rateLimitTier, seatTier } = await readCredentialFacts(s)
  return {
    ...(subscriptionType ? { subscriptionType } : {}),
    ...(rateLimitTier ? { rateLimitTier } : {}),
    ...(seatTier ? { seatTier } : {}),
  }
}

export async function getAuthRenewalStatus(
  store?: CredentialStore,
  warnDays = DEFAULT_RENEWAL_WARN_DAYS,
): Promise<AuthRenewalStatus> {
  const s = store ?? createPlatformCredentialStore()
  // Only the READ is cached. The day count and the flag are recomputed every
  // call so elapsed time and a changed warnDays are always reflected.
  const { refreshTokenExpiresAt } = await readCredentialFacts(s)
  return renewalStatusFor(refreshTokenExpiresAt, warnDays)
}

/** The existing /health rounded-day warning rule, reused for profile expiry. */
export function renewalStatusFor(
  refreshTokenExpiresAt: number | undefined,
  warnDays = DEFAULT_RENEWAL_WARN_DAYS,
  now: number = Date.now(),
): AuthRenewalStatus {
  if (!refreshTokenExpiresAt) return { renewalRequiredSoon: false }

  const msRemaining = refreshTokenExpiresAt - now
  // Ceil, matching the CLI's own `Math.ceil(remaining / 86400000)` so this
  // number reads identically to the "Your login expires in N days" warning
  // Claude Code prints. Flooring here would report one day fewer than the
  // terminal does and make the two impossible to reconcile.
  const daysUntilRenewal = Math.ceil(msRemaining / 86_400_000)
  return {
    refreshTokenExpiresAt,
    daysUntilRenewal,
    renewalRequiredSoon: daysUntilRenewal <= warnDays,
  }
}

// ---------------------------------------------------------------------------
// Background refresh scheduler
// ---------------------------------------------------------------------------

let scheduledRefreshTimer: ReturnType<typeof setTimeout> | null = null
let scheduledRefreshActive = false
// Generation counter — bumped on every start/stop. Each scheduleNext chain
// captures the generation it began with and re-checks it after every await;
// if the global generation has moved on, the chain has been superseded and
// must bail rather than arm a follow-up timer. Without this, a stop()+start()
// that interleaves with an in-flight read leaves the first chain alive,
// arming a timer that overwrites scheduledRefreshTimer (so stop() can't
// clear it) and keeps firing in parallel with the live chain.
let scheduledRefreshGeneration = 0

/**
 * Start a self-rescheduling timer that refreshes the access token shortly
 * before each expiry — regardless of incoming traffic.
 *
 * Idempotent: a second call while one is already running is a no-op. Safe to
 * call from any code path; returns synchronously and schedules in the
 * background.
 *
 * Why traffic-independent matters: without this, an idle proxy never fires
 * either the proactive (`ensureFreshToken`) or reactive (401-retry) refresh
 * path. Anthropic's OAuth refresh tokens appear to be invalidated server-side
 * after sitting unused for an extended period (observed 2026-05-03: two NAS
 * instances idle past expiry both got `400 invalid_grant` on a manual refresh
 * attempt; only fix was OAuth-flow re-login). Running a refresh every ~8h
 * keeps the refresh chain warm.
 *
 * On `refreshOAuthToken()` failure (network, transient API error, refresh
 * token rejected) we retry every `failureRetryMs` — gives operators a window
 * to `claude login` and have the new tokens picked up automatically on the
 * next tick.
 */
export function startBackgroundRefresh(
  store?: CredentialStore,
  bufferMs = 5 * 60 * 1000,
  failureRetryMs = 5 * 60 * 1000,
): void {
  // Refreshing on a timer regardless of traffic is precisely what a read-only
  // instance must never do. Never arming the scheduler — rather than arming it
  // and refusing on each tick — keeps isBackgroundRefreshActive() an honest
  // answer to "is this process refreshing tokens?".
  if (isCredentialsReadOnly()) return
  if (scheduledRefreshActive) return
  scheduledRefreshActive = true
  const gen = ++scheduledRefreshGeneration
  void scheduleNext(store ?? createPlatformCredentialStore(), bufferMs, failureRetryMs, gen)
}

/** Stop the background scheduler. Idempotent. */
export function stopBackgroundRefresh(): void {
  scheduledRefreshActive = false
  scheduledRefreshGeneration++
  if (scheduledRefreshTimer) clearTimeout(scheduledRefreshTimer)
  scheduledRefreshTimer = null
}

async function scheduleNext(
  store: CredentialStore,
  bufferMs: number,
  failureRetryMs: number,
  gen: number,
): Promise<void> {
  if (!scheduledRefreshActive || gen !== scheduledRefreshGeneration) return

  const credentials = await store.read().catch(() => null)
  if (!scheduledRefreshActive || gen !== scheduledRefreshGeneration) return

  const expiresAt = credentials?.claudeAiOauth?.expiresAt

  if (!expiresAt) {
    // Operator hasn't logged in yet (no credentials) or credentials are
    // missing the field. Re-poll periodically — once `claude login` writes
    // the file, the next tick picks it up.
    armTimer(failureRetryMs, store, bufferMs, failureRetryMs, gen)
    return
  }

  const dueIn = expiresAt - Date.now() - bufferMs
  if (dueIn <= 0) {
    // Already due (or past) — fire now, schedule the follow-up based on the
    // new expiresAt (or retry in failureRetryMs if refresh failed).
    const ok = await refreshOAuthToken(store)
    if (!scheduledRefreshActive || gen !== scheduledRefreshGeneration) return
    claudeLog("token_refresh.scheduled", { ok, immediate: true })
    armTimer(ok ? 0 : failureRetryMs, store, bufferMs, failureRetryMs, gen)
    return
  }

  armTimer(dueIn, store, bufferMs, failureRetryMs, gen)
}

/** Largest delay setTimeout accepts before Node clamps it to 1ms (2^31 - 1). */
const MAX_TIMEOUT_MS = 2_147_483_647

function armTimer(
  delayMs: number,
  store: CredentialStore,
  bufferMs: number,
  failureRetryMs: number,
  gen: number,
): void {
  // A token lifetime beyond ~24.8 days produces a delay above the 32-bit
  // signed max. Node then clamps it to 1ms and emits TimeoutOverflowWarning;
  // the 1ms timer fires, scheduleNext recomputes the same huge delay, and it
  // loops forever (#515). Cap the delay — the callback re-runs scheduleNext,
  // which recomputes the remaining time and arms the next (also-capped) timer.
  const safeDelayMs = delayMs > MAX_TIMEOUT_MS ? MAX_TIMEOUT_MS : delayMs
  scheduledRefreshTimer = setTimeout(async () => {
    if (!scheduledRefreshActive || gen !== scheduledRefreshGeneration) return
    // The dueIn re-check inside scheduleNext distinguishes "fire-now" from
    // "reschedule-only" ticks: when the disk-state recompute lands inside the
    // buffer window, scheduleNext fires a refresh and emits the debug-gated
    // `token_refresh.scheduled` telemetry; otherwise it just arms the next
    // timer. Neither path writes to stderr (the unconditional log was removed
    // in #518 to stop polluting embedded TUI hosts).
    void scheduleNext(store, bufferMs, failureRetryMs, gen)
  }, safeDelayMs)
  if (scheduledRefreshTimer && (scheduledRefreshTimer as { unref?: () => void }).unref) {
    (scheduledRefreshTimer as { unref: () => void }).unref()
  }
}

/** For testing only. */
export function isBackgroundRefreshActive(): boolean {
  return scheduledRefreshActive
}

/** Reset in-flight state — for testing only. */
export function resetInflightRefresh(): void {
  resetPlanRecheck()
}

/**
 * Optional API key authentication middleware and admin-only browser sessions.
 *
 * When MERIDIAN_API_KEY is set, API and inference routes (`requireAuth` / `hasValidApiKey`)
 * strictly require a matching `x-api-key` or `Authorization: Bearer` header.
 * Admin UI pages and their backing admin API routes additionally accept an opaque,
 * server-side revocable browser session cookie minted by `POST /login`.
 *
 * Uses constant-time comparison to prevent timing attacks.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { Context, Next } from "hono"
import { isSameOriginCookieWrite } from "../sameOrigin"

/** Name of the browser session cookie set by POST /login. */
export const LOGIN_COOKIE = "meridian_session"

/** How long an admin browser session remains valid on the server and cookie. */
export const LOGIN_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

const DEFAULT_ADMIN_SESSION_TTL_MS = LOGIN_COOKIE_MAX_AGE_SECONDS * 1000
const DEFAULT_ADMIN_SESSION_MAX = 256
const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const KEY_BINDING_SALT = randomBytes(32)

function getConfiguredKey(): string | undefined {
  return process.env.MERIDIAN_API_KEY || undefined
}

/**
 * Whether API key authentication is enabled.
 * True when MERIDIAN_API_KEY is set to a non-empty value.
 */
export function authEnabled(): boolean {
  return Boolean(getConfiguredKey())
}

/**
 * Constant-time string comparison to prevent timing attacks.
 * Hashes both values to ensure equal-length comparison regardless of input.
 */
function safeCompare(a: string, b: string): boolean {
  const hashA = createHmac("sha256", "meridian").update(a).digest()
  const hashB = createHmac("sha256", "meridian").update(b).digest()
  return timingSafeEqual(hashA, hashB)
}

function bindKeyDigest(key: string): Buffer {
  return createHmac("sha256", KEY_BINDING_SALT).update(key).digest()
}

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

/** Whether `provided` is the configured key. False when auth is off. */
export function keyMatches(provided: string): boolean {
  const key = getConfiguredKey()
  return Boolean(key) && safeCompare(provided, key!)
}

/** Cookie attributes for POST /login. */
export function loginCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "Strict" as const,
    path: "/",
    maxAge: LOGIN_COOKIE_MAX_AGE_SECONDS,
    ...(secure ? { secure: true } : {}),
  }
}

/** Cookie attributes for clearing the session cookie on POST /logout. */
export function logoutCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "Strict" as const,
    path: "/",
    ...(secure ? { secure: true } : {}),
  }
}

/** All matching values for the named cookie out of a raw `Cookie` header. */
function allCookieValues(cookieHeader: string | undefined | null, name: string): string[] {
  if (!cookieHeader) return []
  const values: string[] = []
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== name) continue
    const raw = part.slice(eq + 1).trim()
    try {
      values.push(decodeURIComponent(raw))
    } catch {
      values.push(raw)
    }
  }
  return values
}

/** The first named cookie out of a raw `Cookie` header, or undefined. */
function cookieValue(cookieHeader: string | undefined | null, name: string): string | undefined {
  return allCookieValues(cookieHeader, name)[0]
}

function keyFromHeaders(apiKey: string | undefined | null, authorization: string | undefined | null): string | undefined {
  if (apiKey) return apiKey
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7)
  return undefined
}

export interface AdminSessionRecord {
  keyDigest: Buffer
  createdAt: number
  expiresAt: number
}

export interface AdminSessionStore {
  issue(key: string): string
  verify(cookieHeader: string | undefined | null, currentKey: string): boolean
  revoke(cookieHeader: string | undefined | null): boolean
  size(): number
}

export interface AdminSessionStoreOptions {
  ttlMs?: number
  maxSessions?: number
  now?: () => number
}

/**
 * Bounded, per-server store of opaque revocable admin browser sessions.
 * Tokens are stored hashed; rotating `MERIDIAN_API_KEY`, server restart,
 * expiry, or explicit `/logout` invalidates matching sessions server-side.
 */
export function createAdminSessionStore(options?: AdminSessionStoreOptions): AdminSessionStore {
  const ttlMs = Math.max(1, options?.ttlMs ?? DEFAULT_ADMIN_SESSION_TTL_MS)
  const maxSessions = Math.max(1, options?.maxSessions ?? DEFAULT_ADMIN_SESSION_MAX)
  const now = options?.now ?? (() => Date.now())
  const sessions = new Map<string, AdminSessionRecord>()

  return {
    issue(key: string): string {
      const t = now()
      for (const [id, rec] of sessions) {
        if (t >= rec.expiresAt) sessions.delete(id)
      }
      while (sessions.size >= maxSessions) {
        const oldest = sessions.keys().next().value
        if (oldest === undefined) break
        sessions.delete(oldest)
      }
      const token = randomBytes(32).toString("base64url")
      sessions.set(hashSessionToken(token), {
        keyDigest: bindKeyDigest(key),
        createdAt: t,
        expiresAt: t + ttlMs,
      })
      return token
    },

    verify(cookieHeader: string | undefined | null, currentKey: string): boolean {
      const token = cookieValue(cookieHeader, LOGIN_COOKIE)
      if (!token) return false
      const tokenHash = hashSessionToken(token)
      const rec = sessions.get(tokenHash)
      if (!rec) return false
      if (now() >= rec.expiresAt) {
        sessions.delete(tokenHash)
        return false
      }
      const expectedDigest = bindKeyDigest(currentKey)
      if (rec.keyDigest.length !== expectedDigest.length || !timingSafeEqual(rec.keyDigest, expectedDigest)) {
        sessions.delete(tokenHash)
        return false
      }
      return true
    },

    revoke(cookieHeader: string | undefined | null): boolean {
      let revoked = false
      for (const token of allCookieValues(cookieHeader, LOGIN_COOKIE)) {
        if (!token) continue
        if (sessions.delete(hashSessionToken(token))) revoked = true
      }
      return revoked
    },

    size(): number {
      return sessions.size
    },
  }
}

/** Validate a post-login `next` redirect target to a safe same-origin path (never `/login` or `/logout`). */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) return "/profiles"
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return "/profiles"
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/profiles"

  let parsed: URL
  try {
    parsed = new URL(raw, "https://meridian.invalid")
  } catch {
    return "/profiles"
  }
  if (parsed.origin !== "https://meridian.invalid") return "/profiles"
  if (
    parsed.pathname === "/login" ||
    parsed.pathname.startsWith("/login/") ||
    parsed.pathname === "/logout" ||
    parsed.pathname.startsWith("/logout/")
  ) {
    return "/profiles"
  }

  const normalized = `${parsed.pathname}${parsed.search}`
  if (!normalized.startsWith("/") || normalized.startsWith("//")) return "/profiles"
  return normalized
}

/** Shared API-key check for `/v1/*` and standard-Request runtime backends (never accepts cookies). */
export function hasValidApiKey(headers: Headers): boolean {
  const key = getConfiguredKey()
  if (!key) return true
  const provided = keyFromHeaders(headers.get("x-api-key"), headers.get("authorization"))
  return Boolean(provided && safeCompare(provided, key))
}

/**
 * Admin auth check accepting either an explicit API-key header or a valid admin session cookie.
 * An explicit key header is authoritative and never rescued by a valid cookie.
 */
export function hasValidAdminAuth(headers: Headers, sessions: AdminSessionStore): boolean {
  const key = getConfiguredKey()
  if (!key) return true
  const provided = keyFromHeaders(headers.get("x-api-key"), headers.get("authorization"))
  if (provided !== undefined) return safeCompare(provided, key)
  return sessions.verify(headers.get("cookie"), key)
}

function isBrowserNavigation(c: Context): boolean {
  if (c.req.method !== "GET") return false
  if (c.req.header("x-api-key") || c.req.header("authorization")) return false
  return (c.req.header("accept") || "").includes("text/html")
}

function unauthorizedJson(c: Context) {
  return c.json({
    type: "error",
    error: {
      type: "authentication_error",
      message: "Invalid or missing API key",
    },
  }, 401)
}

/**
 * Hono middleware for API/inference/operational routes: requires API key header ONLY.
 * Never accepts admin session cookies and never redirects to `/login`.
 */
export async function requireAuth(c: Context, next: Next) {
  const key = getConfiguredKey()
  if (!key) return next()

  const provided = keyFromHeaders(c.req.header("x-api-key"), c.req.header("authorization"))
  if (!provided || !safeCompare(provided, key)) {
    return unauthorizedJson(c)
  }

  return next()
}

/**
 * Hono middleware for admin UI pages and their backing admin API endpoints.
 * Accepts API-key headers or valid opaque admin cookies (enforcing same-origin CSRF checks on cookie writes).
 */
export function createAdminAuthMiddleware(sessions: AdminSessionStore, options?: { redirectHtml?: boolean }) {
  return async function requireAdminAuth(c: Context, next: Next) {
    const key = getConfiguredKey()
    if (!key) return next()

    const provided = keyFromHeaders(c.req.header("x-api-key"), c.req.header("authorization"))
    if (provided !== undefined) {
      if (safeCompare(provided, key)) return next()
      return unauthorizedJson(c)
    }

    if (sessions.verify(c.req.header("cookie"), key)) {
      if (!SAFE_HTTP_METHODS.has(c.req.method) && !isSameOriginCookieWrite(c.req.raw)) {
        return c.json({
          type: "error",
          error: {
            type: "forbidden_error",
            message: "Cross-origin cookie writes are not allowed",
          },
        }, 403)
      }
      return next()
    }

    if (options?.redirectHtml === true && isBrowserNavigation(c)) {
      c.header("Cache-Control", "no-store")
      const queryIndex = c.req.url.indexOf("?")
      const rawTarget = c.req.path + (queryIndex >= 0 ? c.req.url.slice(queryIndex) : "")
      return c.redirect(`/login?next=${encodeURIComponent(safeNextPath(rawTarget))}`, 302)
    }

    return unauthorizedJson(c)
  }
}

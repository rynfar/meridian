/**
 * Origin and transport helpers for local browser requests.
 *
 * The optional API key does not stop a foreign page from reconfiguring an
 * unkeyed local server, so sensitive routes and cookie-authenticated writes
 * restrict browser origins. Node sees HTTP behind a TLS terminator, so an
 * HTTPS public origin matches an HTTP target only when host and port match;
 * forwarding headers confer no trust.
 *
 * Standard web types only: shared by auth middleware and settings routes.
 */

export function isMatchingOrigin(origin: string, targetUrl: string): boolean {
  try {
    const source = new URL(origin)
    const target = new URL(targetUrl)
    return source.origin === origin && (source.origin === target.origin
      || (source.protocol === "https:" && target.protocol === "http:" && source.hostname === target.hostname
        && (source.port === target.port || (source.port === "" && target.port === "443"))))
  } catch {
    return false
  }
}

export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin")
  if (origin === null) return true
  return isMatchingOrigin(origin, request.url)
}

/**
 * Strict browser CSRF check for cookie-authenticated writes, /login POST, and /logout POST.
 * Blocks cross-site requests, sibling-port/sibling-subdomain `same-site` requests, opaque origins,
 * and requests missing both `Origin` and `Referer`.
 */
export function isSameOriginCookieWrite(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")
  if (fetchSite !== null && fetchSite !== "same-origin") return false

  const origin = request.headers.get("origin")
  if (origin !== null) return isMatchingOrigin(origin, request.url)

  const referer = request.headers.get("referer")
  if (referer === null) return false
  try {
    const refOrigin = new URL(referer).origin
    if (refOrigin === "null") return false
    return isMatchingOrigin(refOrigin, request.url)
  } catch {
    return false
  }
}

/**
 * Whether the client-facing leg used HTTPS (directly or over a same-host TLS-terminating proxy).
 * Never consults `X-Forwarded-Proto` or other forwarding headers.
 */
export function isSecureCookieRequest(request: Request): boolean {
  try {
    const target = new URL(request.url)
    if (target.protocol === "https:") return true
    if (target.protocol !== "http:") return false
  } catch {
    return false
  }

  const origin = request.headers.get("origin")
  if (origin !== null) {
    return origin.startsWith("https://") && isMatchingOrigin(origin, request.url)
  }

  const referer = request.headers.get("referer")
  if (referer === null) return false
  try {
    const refOrigin = new URL(referer).origin
    return refOrigin.startsWith("https://") && isMatchingOrigin(refOrigin, request.url)
  } catch {
    return false
  }
}

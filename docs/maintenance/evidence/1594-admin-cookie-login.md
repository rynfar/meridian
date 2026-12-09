# PR #1594 Verification Record (`split/admin-cookie-login`)

- **Scope & Hardening Summary:** Maintainer hardening replaced the initial PR's deterministic key-HMAC session cookie with per-server opaque 256-bit revocable sessions (`createAdminSessionStore`, 30-day server TTL, 256-session bounded store), scoped cookies strictly to admin UI & backing admin API endpoints (leaving `/v1/messages`, `/v1/models`, `/v1/sessions/*`, `/metrics`, `/drain`, `/upstream-reachability`, `/auth/*`, `/antigravity/*`, and standalone Antigravity strictly API-key header authenticated via `hasValidApiKey` / `requireAuth`), enforced strict same-origin CSRF validation (`isSameOriginCookieWrite`) on cookie-authenticated writes plus `POST /login` and `POST /logout`, derived `Secure` for direct HTTPS or same-host TLS-terminating proxies without trusting forwarding headers (`isSecureCookieRequest`), and hardened `safeNextPath` open-redirect checks.
- **Escrowed Harness:** [`scripts/e2e-admin-cookie-login.mjs`](../../../scripts/e2e-admin-cookie-login.mjs) (zero-dependency Node 22 + Chromium CDP over real `node:https` TLS-terminating reverse proxy and sibling-origin attacker port)
- **Machine-Readable Results:** [`docs/maintenance/evidence/1594-admin-cookie-login-results.json`](./1594-admin-cookie-login-results.json)

## Headless Chromium Before / After Results (`Chrome/159.0.8154.6`)

Note: Worktree builds report `dirty: true` solely from the pre-existing untracked `node_modules` symlink; `build.sha` and `build.sourceHash` match the committed trees.

- **Before (`origin/main` baseline `f5ccb72449f908a8d1abe1bbc98353b1ffe3abb6`, `sourceHash: d45d9ea7e4c4158bd54079d8f299cb89d42d9dc6569ece4d0b14601b4bf4b5ac`):**
  - Navigating Chromium to `GET /profiles` over HTTPS returned HTTP `401` (`error.type: "authentication_error"`) with no browser sign-in flow.
- **After (code commit `70ea695ff7d483bb9e6c2133530e0f8f2746e9dd`, `sourceHash: 61840df317dc627a6536f32a9681a8643dfaeb0669b725fe0119141a7cdd4ce3`):**
  - Navigating Chromium to `GET /profiles` redirected to `/login?next=%2Fprofiles`.
  - Submitting `#key` in the login form set `meridian_session` (`httpOnly: true`, `secure: true`, `sameSite: "Strict"`, opaque random value distinct from `MERIDIAN_API_KEY`, inaccessible via `document.cookie`) over a TLS-terminating HTTP reverse proxy preserving `Host`, and landed on `/profiles` with `meridian-header` rendered.
  - Admin reads succeeded (`200`) on `/profiles/list`, `/settings/api/features`, `/build-status`, `/v1/usage/quota/all`, `/providers/view?provider=all`, and `/telemetry/summary`; navigating real Chromium to `/providers` rendered `[data-provider-card="claude"]` inside `#provider-content` with `#provider-error` empty (`providersDomRenderedClaude: true`).
  - API & operational routes rejected the admin cookie (`401`): `GET /v1/models`, `POST /v1/messages`, `POST /v1/sessions/s1/cancel`, `GET /metrics`, `POST /drain`, `POST /auth/refresh`.
  - Sibling-port `<form method="post">` CSRF attacks from a different `127.0.0.1` port attached the `SameSite=Strict` cookie (`hadSessionCookie: true`, `secFetchSite: "same-site"`) and were rejected with HTTP `403` on both `/plugins/reload` and `/logout`, leaving the session intact (`sessionSurvivedRejectedLogout: true`).
  - Same-origin `POST /plugins/reload` returned `200`, same-origin `<form method="post" action="/logout">` redirected to `/login` and cleared `meridian_session` from Chromium, replaying the copied pre-logout cookie over TLS returned `401`, and `x-api-key` authentication on `GET /v1/models` continued returning `200`.

## Local Pinned-Toolchain Checks

- `npm run typecheck`: passed (`exit 0`)
- `bun test src/__tests__/admin-cookie-login.test.ts src/__tests__/proxy-auth.test.ts src/__tests__/proxy-settings-auth.test.ts src/__tests__/site-header.test.ts src/__tests__/header-settings-routes.test.ts`: **116 pass, 0 fail** (`791 expect()` calls)
- `npm run build`: passed (both baseline and candidate builds completed cleanly)

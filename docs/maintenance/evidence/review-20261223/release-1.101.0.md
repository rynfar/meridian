# Releases 1.100.0 and 1.101.0

Status: **published and installed-package validated**.

This record covers both [`v1.100.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.100.0) (2026-12-22, Opus 5.6 & Sonnet 5.6 + Wave 3) and [`v1.101.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.101.0) (2026-12-24 UTC, Wave 4), plus the Wave 4 review handoff state as of 2026-12-23.

---

## v1.100.0 (2026-12-22, Opus 5.6 & Sonnet 5.6 + Wave 3)

Release Please PR [#1695](https://github.com/rynfar/meridian/pull/1695). Handoff PR [#1698](https://github.com/rynfar/meridian/pull/1698) (`257f3501`) recorded `v1.99.0`.

### Landed PRs

| PR | Commit | Git Author | Summary |
|---|---|---|---|
| [#1691](https://github.com/rynfar/meridian/pull/1691) | `fc5f5674` | Trevor Walker | `fix(pi): honor parent conversation's [1m] rate-limit pause on side calls` (fixes `#1450`) |
| [#1693](https://github.com/rynfar/meridian/pull/1693) | `250fa7c3` | Trevor Walker | `fix(proxy): classify CLI-rejected unparseable tool JSON under maxTurns=1` (fixes `#1466`) |
| [#1697](https://github.com/rynfar/meridian/pull/1697) | `5d51f204` | Tristan Cartledge (`Co-authored-by: Trevor Walker`) | `feat: advertise Claude Opus and Sonnet 5.6 and validate adaptive thinking` |

### Merge and publication

- **Release Please PR:** [#1695](https://github.com/rynfar/meridian/pull/1695), head `3e83c026`. Diff restricted to `.release-please-manifest.json`, `CHANGELOG.md`, `package-lock.json`, and `package.json`.
- **Merge commit:** merged `--merge` as `974559a6cd107abe516539b781f06ff3663e0c66` (`verified: true`, tree `664bdc055da2e6356360cafb27cfdb8d0c3778e7`).
- **GitHub tag & release:** [`meridian-v1.100.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.100.0) -> `974559a6cd107abe516539b781f06ff3663e0c66`.
- **Release Please run:** [51121635369](https://github.com/rynfar/meridian/actions/runs/51121635369)
  - `release-please`: `success`
  - `publish`: `success`
  - `docker`: `success`
  - `desktop / mac`: **failed** — `notarytool` returned HTTP `401 Unauthenticated` (pre-existing owner action to renew Apple notarization credentials).
- **npm registry:** `@rynfar/meridian@1.100.0`
  - Tarball SHA-256: `879e74f35d43559b0caa4ad63ed3b10c707b3187ff1f94873421678f5b5314fb`
  - `dist.shasum` (SHA-1): `a7791ec9e68d38bd5dec6727f6b639e76f1172cd`
  - `dist.integrity` (SHA-512): `sha512-54xLchcY2VgpSedVh4XHLqZoa8Zu9XInT9Jq4+6j2jZ9wWdT3JEBzYZYokBu9yF2Z8VimTvQVULtcKUmudriWw==`
  - Attestation bundles (2), including SLSA v1
  - Sigstore Rekor: `logIndex=4549211806`
  - Fresh install resolved `claude-code` `2.1.355` and passed live `claude-opus-5-6` / `claude-sonnet-5-6` (`LIVE-11000-OK`).
- **Docker:** `ghcr.io/rynfar/meridian:1.100.0` and `:1.100` -> index digest `sha256:48bde736360e29fc23f2a06dc3abf8309ca73e024a24c061a6f403fb4a97767e` (`linux/amd64` + `linux/arm64` + attestations).
- **Homebrew update:** PR [#1701](https://github.com/rynfar/meridian/pull/1701) (`ebf39ac8`) merged as `6d278b14dbda8a18e9b05c490a946f116cbd03cf` (`verified: true`).

---

## v1.101.0 (2026-12-24 UTC, Wave 4)

Release Please PR [#1704](https://github.com/rynfar/meridian/pull/1704).

### Candidate

- Head `8ac79229412b8a9bdfc0bdb842c346c0e4dc4fb8`, parent `2fc427c0aa6cc76b294bf4bf6778b4b88aa3c4ca`, tree `128ddfe1465e3b25e5e9ef8c1332f2b533c91289`, `verified: true`.
- Diff restricted to `.release-please-manifest.json`, `CHANGELOG.md`, `package-lock.json`, and `package.json`.
- Candidate CI: 13/13 checks passed (11 `SUCCESS`, 2 `SKIPPED`).

### Landed PRs (exact Git Authors verified on `main`, all `verified: true`)

| PR | Commit | Git Author | Summary | Live E2E / Notes |
|---|---|---|---|---|
| [#1676](https://github.com/rynfar/meridian/pull/1676) | `c2e52adf477163d17c30c9e0e9815fd3fe8499d9` | Damian Nowak | `fix(build): read Git provenance without rewriting the index` | Verified via build/test gates. |
| [#1702](https://github.com/rynfar/meridian/pull/1702) | `f541631901fe51a8be32f87c96e829d1430535a2` | Amine Bezzarga | `fix(claude-code): keep notes and advisor progress captions out of subagent sessions` | Live before/after Claude E2E (`claude-haiku-5-5`, Claude Code `2.1.322`). Interactive E77 timed out at 240s (600s driver deadline), and pinned CLI was `2.1.322` rather than `2.1.346–2.1.357`. |
| [#1696](https://github.com/rynfar/meridian/pull/1696) | `fa2a14703267e5538057940194124eabfcb43df5` | Tristan Cartledge (`Co-authored-by: Trevor Walker`) | `feat: make the Antigravity request body limit configurable` | Verified via test/build gates. |
| [#1699](https://github.com/rynfar/meridian/pull/1699) | `ff0bf354d69f3121524873ff3a188ae5986a388c` | addadi (`Co-authored-by: Trevor Walker`) | `fix: detect pi's own User-Agent so 0.87+ traffic reaches the pi adapter` | Live Claude E2E (`adapter=pi` with/without `x-session-affinity`, `adapter=opencode` for `pixie/1.0.0`). |
| [#1706](https://github.com/rynfar/meridian/pull/1706) | `84b897050d99f8f029b9aef5bc3bcc43fe6ee141` | Trevor Walker | `fix(proxy): lift stale quota benches on fresh post-mark usage readings` (fixes `#1632`) | Caveat: real external weekly reset on live Claude Max cannot be triggered automatically; covered by unit & mocked-SDK integration tests. |
| [#1705](https://github.com/rynfar/meridian/pull/1705) | `2fc427c0aa6cc76b294bf4bf6778b4b88aa3c4ca` | Trevor Walker | `fix(session): recover fenced session turns and fail fast with 409` (fixes `#1589`) | Live Claude E2E (`claude-haiku-5-5`, Claude Code `2.1.354`, transient `sessions.json.lock` dir fault, `409` while fenced, auto-recovery on attempt 3, `GET /inflight` `total: 0`). |

### Attribution audit

- `0` new rows under `Re-landed with the maintainer as Author` (`137` baseline / `137` current).

### Candidate pack & live E2E

- Packed tarball: `rynfar-meridian-1.101.0.tgz` (`1,900,843` bytes, SHA-256 `38c12d5ba08dd267f20fc23ef7bd2f418a15c9b3fe69925c565a15d1fceb03ae`).
- Syntax check: `56/56` `node --check` passed.
- Fresh isolated install: `1.101.0` + `claude-code` `2.1.357`.

### Merge and publication

- **Merge commit:** merged `--merge` as `f2e23cc7470ea2ea6bee24aa0896bcc3411941f7` (`verified: true`).
- **Release Please run:** [51490864038](https://github.com/rynfar/meridian/actions/runs/51490864038)
  - `release-please`: `success`
  - `publish`: `success` (`2026-12-24T02:38:10Z`)
  - `docker`: `success`
  - `desktop / mac`: **failed** — pre-existing `notarytool` HTTP `401 Unauthenticated`.
- **GitHub tag & release:** [`meridian-v1.101.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.101.0) -> `f2e23cc7470ea2ea6bee24aa0896bcc3411941f7` (`2026-12-24T02:22:56Z`).
- **npm registry:** `@rynfar/meridian@1.101.0` (`latest`)
  - Size: `1,900,870` bytes
  - Tarball SHA-256: `e50d1805652b6abe34c5fdc9c2de449e8b79bf260bf5a59c314d34ca619397ce`
  - `dist.shasum` (SHA-1): `47eeae850aaf1a76946c7d910d6b007ea2e7e0b0`
  - `dist.integrity` (SHA-512): `sha512-1hL7rbEr8RVow0pzOcNe4eUj7Ypk6zYKYjlaQDgLNhQ3Du5pMXVOJZ0wz1NJ1ubSaeCL8Dm7rzqlaWXyMSZwqQ==`
  - Attestation bundles (2): `publish/v0.1` + `slsa.dev/provenance/v1`
  - Sigstore Rekor: `logIndex=4573217850`
- **Docker:**
  - `ghcr.io/rynfar/meridian:1.101.0` and `:1.101` -> index digest `sha256:07866bbbb42bd852c4c0116129d6f9320cfc04f32661d8ba374c50140b67fb81` (`linux/amd64` + `linux/arm64` + attestations).
  - `ghcr.io/rynfar/meridian:latest` -> index digest `sha256:d0ae7ba9184622d3113f20ba483f6e15fb6d5c4c8b57c9b625c1684c1f7bed9f` (`linux/amd64` + `linux/arm64` + attestations).

### Published package validation

- Fresh registry install verified `meridian --version` = `1.101.0` and `claude-code` `2.1.357`.
- `GET /health` returned HTTP `200`.
- Live `POST /v1/messages` passed `LIVE-11010-PI` (`adapter=pi`, `claude-haiku-5-5`) and `LIVE-11010-OK` (`claude-sonnet-5-6`).

### Homebrew update

- PR [#1708](https://github.com/rynfar/meridian/pull/1708) opened (`b201fec8`, pending CI & review at time of writing).

---

## Wave 4 handoff: deferred, held, and draft PRs

### Deferred / held PRs

- [#1663](https://github.com/rynfar/meridian/pull/1663) (`ddb34909`): internal adversarial review verdict: changes requested (no GitHub review posted) — P1 post-call compaction detection (`antigravityRuntime.ts:377`), P2 `meridian_parallel` split gap on `earlier` continuations (`antigravityHistory.ts:315`), and live `agy 1.5.27` compaction E2E.
- [#1606](https://github.com/rynfar/meridian/pull/1606): owner API route approval + `Referrer-Policy` + cross-machine E2E.
- [#1672](https://github.com/rynfar/meridian/pull/1672): owner API approval + issue + review fixes.
- [#1692](https://github.com/rynfar/meridian/pull/1692): live Claude Desktop header capture / E2E.
- [#1314](https://github.com/rynfar/meridian/pull/1314): conflicting.

### Draft PRs (untouched)

- [#1703](https://github.com/rynfar/meridian/pull/1703), [#1700](https://github.com/rynfar/meridian/pull/1700), [#1570](https://github.com/rynfar/meridian/pull/1570).

### Scrub repositories

All 5 scrub repos (`pi`, `opencode`, `openclaw`, `hermes`, `hudscrub`) had 0 open PRs and 0 open issues as of 2026-12-23.

### Preserved caveats and owner actions

- **Pre-existing owner action:** renew Apple notarization credentials (`desktop / mac` `notarytool` HTTP `401`).
- **Live E2E caveats recorded for `v1.101.0`:**
  - [#1702](https://github.com/rynfar/meridian/pull/1702): interactive E77 timed out at 240s (600s driver deadline), and pinned CLI was `2.1.322` rather than `2.1.346–2.1.357`.
  - [#1706](https://github.com/rynfar/meridian/pull/1706) / [#1632](https://github.com/rynfar/meridian/issues/1632): real external weekly reset on live Claude Max cannot be triggered automatically; covered by unit & mocked-SDK integration tests.

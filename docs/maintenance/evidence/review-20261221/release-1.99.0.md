# Release 1.99.0

Status: **published and installed-package validated**.

Release Please PR [#1660](https://github.com/rynfar/meridian/pull/1660).

## Candidate

- Head `4d77ad6c4b23c7f095e4e66915e1795022163b5d`, parent `010d5d149aa13b981fc29902b1b46762058a0d24`, tree `2df71606324e646ee0e8e756a3d4248da32173a4`.
- Diff restricted to `.release-please-manifest.json`, `CHANGELOG.md`, `package-lock.json`, and `package.json`.
- Candidate CI runs (approved from `action_required`; all 11 executed checks `SUCCESS`, 2 skipped):
  - CI [50922829687](https://github.com/rynfar/meridian/actions/runs/50922829687)
  - Docker [50922830026](https://github.com/rynfar/meridian/actions/runs/50922830026)
  - desktop [50922829544](https://github.com/rynfar/meridian/actions/runs/50922829544)
  - Nix installable builds [50922829515](https://github.com/rynfar/meridian/actions/runs/50922829515)
  - Nix node_modules hash [50922829530](https://github.com/rynfar/meridian/actions/runs/50922829530)
  - Check claude-code floor manifests [50922829567](https://github.com/rynfar/meridian/actions/runs/50922829567)

## Local candidate gates

Pinned toolchain: Bun 1.4.3 / Node 22.23.5.

- **Attribution audit:** `node scripts/attribution-audit.mjs` on `010d5d14` reported 0 new rows under "Re-landed with the maintainer as Author" across `meridian-v1.98.0..010d5d14`; all 16 contributor commits retain their original Git Author.
- **Build & package checks:** frozen install, `npm run typecheck`, `npm run build`, and `npm pack` succeeded, producing `rynfar-meridian-1.99.0.tgz` (1,875,635 bytes, SHA-256 `7f8efc11a75ddbeb75401f145192cbf0afa5c670401b2cd3ec48b044566e5f2d`).
- **Isolated install verification:** fresh isolated `npm install` (110 packages), `node --check` on all 7 bundled entrypoints, `cli.js --version` returned `1.99.0`, dynamic `import()` succeeded on all 4 ESM entries, `buildObservationWorker.js` ran cleanly in a Node Worker, `GET /health` returned HTTP 200 (`version: "1.99.0"`), and SQLite `telemetry.db` (`MERIDIAN_TELEMETRY_PERSIST=1`, `MERIDIAN_CONFIG_DIR`) confirmed `journal_mode: "delete"` with zero `-wal`/`-shm` sidefiles ([#1677](https://github.com/rynfar/meridian/pull/1677)).
- **Release metadata adversarial review:** Terra returned `READY` with zero findings across all 4 version fields, zero dependency drift, tag range ending at `meridian-v1.98.0`, and all 21 commits reconciled against `CHANGELOG.md`.

## Live Claude E2E on installed candidate tarball

Model: `claude-haiku-4-5`, isolated read-only credentials.

| Flow | Result | Notes |
|---|---|---|
| [#1664](https://github.com/rynfar/meridian/pull/1664) mid-conversation `tool_addition` / `tool_removal` | PASS | T1 `alpha` `end_turn` (200), T2 `tool_addition` `beta` -> `tool_use` `["beta"]` (200), T3 `tool_removal` `alpha` -> `tool_use` `["beta"]` (200). |
| [#1538](https://github.com/rynfar/meridian/pull/1538) non-stream JSON passthrough tool call + follow-up | PASS | T1 `tool_use` `["get_secret_code"]` (200), T2 `end_turn` echoed `CODE-1538-VERIFIED` (200). |
| [#1666](https://github.com/rynfar/meridian/issues/1666) / [#1690](https://github.com/rynfar/meridian/pull/1690) Chat Completions forced function `tool_choice` | Confirmed within known limit | `forceSingleToolUse` single-call truncation active on `/v1/chat/completions` (`finish_reason: "tool_calls"`, count 1, HTTP 200); known pre-existing Claude Agent SDK limitation remains that `tool_choice.name` is not filtered or passed to the SDK across `/v1/messages`, `/v1/responses`, and `/v1/chat/completions`. |

## Merge and publication

- **Merge commit:** merged `--merge --match-head-commit 4d77ad6c4b23c7f095e4e66915e1795022163b5d` as `a6439061d99bad3f0851300eb8d76d5714b981f3` (`verified: true`, `reason: "valid"`, `2026-12-21T23:34:01Z`, tree `2df71606324e646ee0e8e756a3d4248da32173a4`, parents `010d5d149aa13b981fc29902b1b46762058a0d24` and `4d77ad6c4b23c7f095e4e66915e1795022163b5d`).
- **Release Please run:** [50926323924](https://github.com/rynfar/meridian/actions/runs/50926323924)
  - `release-please`: `success`
  - `publish`: `success` (`2026-12-21T23:47:41Z`, 782 files)
  - `docker`: `success` (`2026-12-21T23:42:29Z`)
  - `desktop / mac` (`157207449232`): **failed** — Developer ID signing succeeded, then `notarytool` returned `HTTP status code: 401. Unauthenticated. Ensure that all authentication arguments are correct.` Owner must check/renew Apple credentials; repository secrets were untouched.
- **GitHub tag & release:** [`meridian-v1.99.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.99.0) -> `a6439061d99bad3f0851300eb8d76d5714b981f3` (`2026-12-21T23:34:18Z`, no desktop assets).
- **npm registry:** `@rynfar/meridian@1.99.0`
  - `dist-tags.latest`: `"1.99.0"`
  - `latestModified`: `"2026-12-21T23:55:46.579Z"`
  - `dist.integrity`: `"sha512-EeOsPj8LB3x5QhUtbVJall6w0wf5y6H3GklVzs6fQN2UBvq/C/bxXgnbdyE+lFtQ34RyZA+wHtieaUJ/k4MUTw=="`
  - `dist.shasum`: `"ec755e96da869325210217303b6b55ee35a0c7a7"`
  - Tarball SHA-256: `ef57d5f935fc1dd7ff6a06514ced3e49e5613f97054bebb249a7fef760128b6f`
  - Attestation bundles (2): `https://github.com/npm/attestation/tree/main/specs/publish/v0.1` and `https://slsa.dev/provenance/v1`
  - Sigstore Rekor: `logIndex=4533968565` (`uuid: 3f28651b144fe93cf59d0af774bc665c45a0b0e7caa4999a4fca394ab32257c4ccf100f9b58ce259`)
- **Docker:**
  - `ghcr.io/rynfar/meridian:1.99.0` and `:1.99` -> index digest `sha256:cc6036cf461b0f65434da44861450b26f8112e485b6d108f68cd43958193f6a9` (`linux/amd64` + `linux/arm64` + attestations).
  - `ghcr.io/rynfar/meridian:latest` from Docker run [50926323720](https://github.com/rynfar/meridian/actions/runs/50926323720) -> index digest `sha256:397c0c7547c224714e45261a4cccee7ab43d5b5b516c5d63f8ae7c9109ea1d4e` (`linux/amd64` + `linux/arm64` + attestations).

## Published package validation

- Fresh `npm install @rynfar/meridian@1.99.0` (110 packages); `meridian --version` returned `1.99.0`.
- `GET /health` returned HTTP 200 (`status: "healthy"`, `build.source: "npm"`, `version: "1.99.0"`).
- Live `POST /v1/messages` (`claude-haiku-4-5`, isolated read-only credentials) returned HTTP 200 (`stop_reason: "end_turn"`, text `LIVE-1990-OK`).

## Homebrew update

- PR [#1694](https://github.com/rynfar/meridian/pull/1694), head `a67e5ef54d90fd61dc656df4de96f8b2b53a3607`, squash-merged as `4710d2144178901977dd1778ff35e56e62add539` (`verified: true`).
- Touches only lines 4–5 of `Formula/meridian.rb`.
- Terra review returned `READY` (SHA-256 and SHA-512 independently verified).
- All 9 executed checks passed, including macOS `Homebrew / install` and `CI / test`.

## Preserved missing and unverified live evidence

- `agy 1.5.27`: host has `agy 1.6.1`, while Meridian pins `AG_VALIDATED_CLI_VERSION = "1.5.27"`; the version gate was respected without spoofing.
- macOS BSD grep ([#1667](https://github.com/rynfar/meridian/pull/1667)).
- ChatGPT account ([#1674](https://github.com/rynfar/meridian/pull/1674)).
- Interactive Windows Zed GUI ([#1597](https://github.com/rynfar/meridian/pull/1597)).
- `antigravityState.ts` live SQLite journal mode ([#1677](https://github.com/rynfar/meridian/pull/1677)).
- Pre-existing Claude Agent SDK `tool_choice.name` non-enforcement gap ([#1666](https://github.com/rynfar/meridian/issues/1666) / [#1690](https://github.com/rynfar/meridian/pull/1690)).
- Post-`1.99.0` Wave 3 live flows: Pi side-call `[1m]` refusal replay ([#1691](https://github.com/rynfar/meridian/pull/1691) / [#1450](https://github.com/rynfar/meridian/issues/1450)) and passthrough unparseable tool JSON under `maxTurns=1` ([#1693](https://github.com/rynfar/meridian/pull/1693) / [#1466](https://github.com/rynfar/meridian/issues/1466)).

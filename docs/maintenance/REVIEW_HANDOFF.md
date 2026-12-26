# Meridian review checkpoint — 2026-12-24 UTC

Last code delivery: `f2e23cc7470ea2ea6bee24aa0896bcc3411941f7` (`v1.101.0` release; `v1.100.0` release at `974559a6cd107abe516539b781f06ff3663e0c66`, Homebrew `1.100.0` formula at `6d278b14dbda8a18e9b05c490a946f116cbd03cf`). The `v1.101.0` and `v1.100.0` releases and Wave 4 review handoff are recorded first, followed by the 2026-12-21 checkpoint and older unchanged history. The previous checkpoint is [immutable at 95b3af5a](https://github.com/rynfar/meridian/blob/95b3af5a2441731285c6c0dbfb29fc0b72411bf8/docs/maintenance/REVIEW_HANDOFF.md).

## 2026-12-24: 1.101.0 released (Wave 4)

[Record](evidence/review-20261223/release-1.101.0.md). Release Please [#1704](https://github.com/rynfar/meridian/pull/1704) head `8ac79229` (tree `128ddfe1`, `verified: true`, 11/13 CI checks succeeded, 2 skipped) merged `--merge` as `f2e23cc7` (`verified: true`), tagged [`meridian-v1.101.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.101.0). Release Please run [51490864038](https://github.com/rynfar/meridian/actions/runs/51490864038): `release-please`, `publish`, and `docker` succeeded; `desktop / mac` failed pre-existing `notarytool` HTTP `401 Unauthenticated`.

- **npm:** `@rynfar/meridian@1.101.0` is `latest` (`1,900,870` bytes, 2 attestations: `publish/v0.1` + `slsa.dev/provenance/v1`, Rekor `logIndex=4573217850`). Fresh registry install verified `1.101.0`, `claude-code` `2.1.357`, `GET /health` HTTP `200`, `LIVE-11010-PI`, and `LIVE-11010-OK`.
- **Docker:** `ghcr.io/rynfar/meridian:1.101.0` & `:1.101` (`sha256:07866bbbb42bd852c4c0116129d6f9320cfc04f32661d8ba374c50140b67fb81`) and `:latest` (`sha256:d0ae7ba9184622d3113f20ba483f6e15fb6d5c4c8b57c9b625c1684c1f7bed9f`) for `linux/amd64` + `linux/arm64` + attestations.
- **Homebrew:** PR [#1708](https://github.com/rynfar/meridian/pull/1708) opened (`b201fec8`, pending CI & review at time of writing).
- **Attribution audit:** `0` new rows under `Re-landed with the maintainer as Author` (`137` baseline / `137` current).

### Wave 4 PRs landed into 1.101.0

| PR | Commit | Git Author | Summary |
|---|---|---|---|
| [#1676](https://github.com/rynfar/meridian/pull/1676) | `c2e52adf` | Damian Nowak | `fix(build): read Git provenance without rewriting the index` |
| [#1702](https://github.com/rynfar/meridian/pull/1702) | `f5416319` | Amine Bezzarga | `fix(claude-code): keep notes and advisor progress captions out of subagent sessions` |
| [#1696](https://github.com/rynfar/meridian/pull/1696) | `fa2a1470` | Tristan Cartledge (`Co-authored-by: Trevor Walker`) | `feat: make the Antigravity request body limit configurable` |
| [#1699](https://github.com/rynfar/meridian/pull/1699) | `ff0bf354` | addadi (`Co-authored-by: Trevor Walker`) | `fix: detect pi's own User-Agent so 0.87+ traffic reaches the pi adapter` |
| [#1706](https://github.com/rynfar/meridian/pull/1706) | `84b89705` | Trevor Walker | `fix(proxy): lift stale quota benches on fresh post-mark usage readings` (fixes `#1632`) |
| [#1705](https://github.com/rynfar/meridian/pull/1705) | `2fc427c0` | Trevor Walker | `fix(session): recover fenced session turns and fail fast with 409` (fixes `#1589`) |

Caveats: for [#1702](https://github.com/rynfar/meridian/pull/1702), interactive E77 timed out at 240s (600s driver deadline) and pinned CLI was `2.1.322` rather than `2.1.346–2.1.357`. For [#1706](https://github.com/rynfar/meridian/pull/1706), a real external weekly reset on live Claude Max cannot be triggered automatically (covered by unit & mocked-SDK integration tests).

### Deferred, held, and draft PRs

- **Deferred / held:** [#1663](https://github.com/rynfar/meridian/pull/1663) (internal adversarial review on `ddb34909`: changes requested, no GitHub review posted — P1 post-call compaction detection, P2 `meridian_parallel` split gap on `earlier` continuations, live `agy 1.5.27` compaction E2E), [#1606](https://github.com/rynfar/meridian/pull/1606) (owner API route approval + `Referrer-Policy` + cross-machine E2E), [#1672](https://github.com/rynfar/meridian/pull/1672) (owner API approval + issue + review fixes), [#1692](https://github.com/rynfar/meridian/pull/1692) (live Claude Desktop header capture/E2E), [#1314](https://github.com/rynfar/meridian/pull/1314) (conflicting).
- **Drafts (untouched):** [#1703](https://github.com/rynfar/meridian/pull/1703), [#1700](https://github.com/rynfar/meridian/pull/1700), [#1570](https://github.com/rynfar/meridian/pull/1570).
- **Scrub repos:** all 5 (`pi`, `opencode`, `openclaw`, `hermes`, `hudscrub`) had 0 open PRs / 0 open issues as of 2026-12-23.
- **Pre-existing owner action:** renew Apple notarization credentials (`desktop / mac` `notarytool` HTTP `401`).

## 2026-12-22: 1.100.0 released (Opus 5.6 & Sonnet 5.6 + Wave 3)

[Record](evidence/review-20261223/release-1.101.0.md#v11000-2026-12-22-opus-56--sonnet-56--wave-3). Release Please [#1695](https://github.com/rynfar/meridian/pull/1695) head `3e83c026` merged `--merge` as `974559a6` (`verified: true`, tree `664bdc05`), tagged [`meridian-v1.100.0`](https://github.com/rynfar/meridian/releases/tag/meridian-v1.100.0). Run [51121635369](https://github.com/rynfar/meridian/actions/runs/51121635369): `release-please`, `publish`, and `docker` succeeded; `desktop / mac` failed `notarytool` HTTP `401 Unauthenticated`. `@rynfar/meridian@1.100.0` published with 2 attestations incl. SLSA v1 (Rekor `logIndex=4549211806`; fresh install resolved `claude-code` `2.1.355` and passed `claude-opus-5-6` / `claude-sonnet-5-6` `LIVE-11000-OK`). Docker `1.100.0`/`1.100` published (`sha256:48bde736360e29fc23f2a06dc3abf8309ca73e024a24c061a6f403fb4a97767e`). Homebrew PR [#1701](https://github.com/rynfar/meridian/pull/1701) (`ebf39ac8`) merged as `6d278b14` (`verified: true`). Handoff PR [#1698](https://github.com/rynfar/meridian/pull/1698) (`257f3501`) recorded `v1.99.0`.

Landed PRs: [#1691](https://github.com/rynfar/meridian/pull/1691) (`fc5f5674`, `Trevor Walker`, fixes `#1450`), [#1693](https://github.com/rynfar/meridian/pull/1693) (`250fa7c3`, `Trevor Walker`, fixes `#1466`), [#1697](https://github.com/rynfar/meridian/pull/1697) (`5d51f204`, `Tristan Cartledge`, `Co-authored-by: Trevor Walker`).

## 2026-12-21: 1.99.0 released and Waves 1–3 landed

[Record](evidence/review-20261221/release-1.99.0.md). Release Please [#1660](https://github.com/rynfar/meridian/pull/1660) head `4d77ad6c` merged as `a6439061` (`verified: true`). `@rynfar/meridian@1.99.0` is npm `latest` with publish and SLSA v1 attestations (published and installed-package validated), and `ghcr.io/rynfar/meridian:1.99.0`, `:1.99`, and `:latest` are published for `linux/amd64` and `linux/arm64`. Homebrew formula PR [#1694](https://github.com/rynfar/meridian/pull/1694) squash-merged as `4710d214`. `desktop / mac` notarization again failed with HTTP 401 and remains open for owner credential renewal; repository secrets were untouched.

### PRs landed into 1.99.0

Alongside earlier post-`1.98.0` commits (`#1658`, `#1540`, `#1587`, `#1611`, `#1594`, `#1596`, `#1597`), these 14 PRs landed into `1.99.0` with preserved Git Authors:

| PR | Commit | Git Author | Summary |
|---|---|---|---|
| [#1673](https://github.com/rynfar/meridian/pull/1673) | `a68255bc` | Damian Nowak | `test: pin the Profiles reset fixture clock` |
| [#1634](https://github.com/rynfar/meridian/pull/1634) | `6f9e2db7` | Máté Rémiás | `fix(pi): write a cold side-call fork at the default cache tier` |
| [#1674](https://github.com/rynfar/meridian/pull/1674) | `9523b68b` | Damian Nowak | `fix(chatgpt): distinguish cancelled dispatch from connection failure` |
| [#1677](https://github.com/rynfar/meridian/pull/1677) | `900ad6d9` | Damian Nowak | `fix(storage): use rollback journals for telemetry and Antigravity state` |
| [#1687](https://github.com/rynfar/meridian/pull/1687) | `221b3107` | Trevor Walker | `fix(instance-import): merge chatgpt.seatRenewalHours by seat id` (fixes `#1670`) |
| [#1688](https://github.com/rynfar/meridian/pull/1688) | `affa66ec` | Trevor Walker | `fix(deps): update bundled brace-expansion, fast-uri, and hono` (fixes `#1684`) |
| [#1667](https://github.com/rynfar/meridian/pull/1667) | `5140d2af` | sarankumar | `fix: pass grep tool pattern with -e so a leading dash is not an option` |
| [#1662](https://github.com/rynfar/meridian/pull/1662) | `c83cee6e` | imw | `fix(antigravity): hold the newest tool-result round instead of double-charging it` (fixes `#1657`) |
| [#1664](https://github.com/rynfar/meridian/pull/1664) | `038dd820` | Pascal Garber | `fix(proxy): register tools added mid-conversation` |
| [#1690](https://github.com/rynfar/meridian/pull/1690) | `27c9df36` | Trevor Walker | `fix(openai): translate Chat Completions tool_choice` (fixes `#1666`) |
| [#1665](https://github.com/rynfar/meridian/pull/1665) | `e4dd2d2f` | David | `fix(antigravity): accept replayed Claude Code requests and resolve bare-family effort` |
| [#1689](https://github.com/rynfar/meridian/pull/1689) | `0905c793` | Trevor Walker | `fix(antigravity): reduce 2-byte UTF-8 token overestimate and honor MERIDIAN_AGY_CHUNKED_HISTORY=0` (fixes `#1683`) |
| [#1682](https://github.com/rynfar/meridian/pull/1682) | `fd85ceac` | Aleksey Proshutinskiy | `perf(bookkeeping): skip clean pinned pages in reconcile and batch SDK child deletions` |
| [#1538](https://github.com/rynfar/meridian/pull/1538) | `010d5d14` | Richard A Steenbergen | `fix: preserve refused tool-call batches in JSON passthrough` |

### Post-1.99.0 Wave 3 PRs on `main` (queued in open Release Please PR #1695 for 1.99.1)

- [#1691](https://github.com/rynfar/meridian/pull/1691) `fc5f5674` (`Trevor Walker`, fixes `#1450`): `fix(pi): honor parent conversation's [1m] rate-limit pause on side calls`
- [#1693](https://github.com/rynfar/meridian/pull/1693) `250fa7c3` (`Trevor Walker`, fixes `#1466`): `fix(proxy): classify CLI-rejected unparseable tool JSON under maxTurns=1`

### Held PRs awaiting owner action or live evidence

Do not merge without owner input:

- [#1606](https://github.com/rynfar/meridian/pull/1606) (`Nowaker`, `de384ca5`, ChatGPT `/callback/<id>`): needs explicit owner approval for public API route, `Referrer-Policy: no-referrer` fix, and cross-machine relay E2E.
- [#1672](https://github.com/rynfar/meridian/pull/1672) (`smediainfo`, `55c5ab21`, `MERIDIAN_NET_USAGE`): needs explicit owner approval + issue and fixes for review findings.
- [#1692](https://github.com/rynfar/meridian/pull/1692) (`d40245b4`, `#1604` Claude Desktop side-call lease): held pending live Claude Desktop header capture / E2E.
- [#1314](https://github.com/rynfar/meridian/pull/1314) (`Cd1s`, `849d6809`): pre-existing conflicting PR on Antigravity long histories (untouched).

### Scrub repositories

All 5 scrub repos (`meridian-plugin-pi-scrub`, `meridian-plugin-opencode-scrub`, `meridian-plugin-openclaw-scrub`, `meridian-plugin-hermes-scrub`, `hudscrub`) had 0 open PRs and 0 open issues.

## 2026-11-10: 1.89.0 released

[Record](evidence/review-20261109/release-1.89.0.md). Release Please #1486 head `39815736` merged as `8f5e705a`. npm `1.89.0` is `latest` with provenance, and `ghcr.io/rynfar/meridian:1.89.0` is published for amd64 and arm64. The live OpenCode + Opus 5.5 flow with the Meridian V1 plugin and the scrub passed on both the packed candidate and the published package. #1472 is closed after the published image stayed healthy while logged out. #1511 stays open: its fix shipped under a live-gate waiver.

Open:
- **macOS desktop:** notarization fails with 401 on 1.87.0, 1.88.0 and 1.89.0. The owner needs to renew the Apple credentials in the repository secrets, then rerun the desktop release.
- **Changelog:** the 1.89.0 notes do not name #1220, because Release Please could not parse its merge commit.
- **Load-sensitive tests:** `bookkeeping-server` (held writer lock retry) and `store-mutation-baseline` (legacy mutation order) each failed once in a full local run, then passed alone and in a full rerun.

## 2026-11-09: #1489, #1490, #1491, #1492 and #1497 merged

The owner authorized fixing and merging contributor PRs with credit preserved. Each merge below was an exact-head squash of the contributor's own PR, with Damian Nowak as Git Author, checked with `git log -1 --format='%an <%ae>'`. `scripts/attribution-audit.mjs` afterwards showed no new maintainer-authored re-landings. [QA record](evidence/review-20261109/batch1.md).

- [#1489](https://github.com/rynfar/meridian/pull/1489) `0e420513`: a renamed profile keeps its pool position. Reproduced on main (`['spare', 'employer']`) and fixed on the batch (`['employer', 'spare']`) against real servers.
- [#1491](https://github.com/rynfar/meridian/pull/1491) `f6b3e8a2`: home-page address chips wrap on a phone (`scrollWidth` 426 before, 320 after, at 320px). Its Settings rule is redundant on current main, because `.setting-status` already wraps.
- [#1497](https://github.com/rynfar/meridian/pull/1497) `e623e82e`: the (i) popup spans its card, measured in the browser at 1280px and 390px.
- [#1490](https://github.com/rynfar/meridian/pull/1490) `b9e547e3`: head `ac07ecdd` includes a maintainer correction so `classifyError` also returns 401 for the bare wording; main returned 500.
  - **Live gate waived by the owner.** A real expired token could not be produced. The bundled Claude Code binary contains `OAuth (?:access )?token has expired\b`.
- [#1492](https://github.com/rynfar/meridian/pull/1492) `74d13657`: the attributes are present on the search, rename and add-profile fields in the browser.
  - **Live gate waived by the owner.** No password manager extension was installed, so its fill behavior was not observed.

**Local validation:** `origin/main` `cafdcf78` merged with the five heads, on CI's Bun 1.4.3 and Node 22.23.4. The build passed. `npm test` stops at the first failing command, so the chain was continued by hand, and every other test passed. Three failures, neither related to these changes:
- `proxy-client-abort-resume` "after the session-turn watchdog" fails on clean main too (3 of 12 runs, against 1 of 12 on the batch).
- `priority-routing-integration` "leaves the mark unchanged when the OAuth fetch …" failed in 2 of 7 whole-file runs, in both its null and rejecting variants. Run alone, it passed 16 of 16 on both trees at the same duration. Its 5-second margin sits close to the test's 3 seconds of retry backoff. It passed 6 of 6 whole-file runs on main, so a load-only cause is the best explanation, not a proof.

Bun 1.3.11, the `packageManager` version, cannot open the session store on Linux and produces about 1,700 cascading failures. Use CI's versions.

**Also merged, with gates still open:**
- [#1513](https://github.com/rynfar/meridian/pull/1513) `d482b895` (for #1511, refusals close as `refusal`). Merged under the owner's live-gate waiver and the unsigned-commit `--admin` exception, after all 9 checks passed on its head and focused tests passed against current main. No real refusal has been observed, so #1511 stays open.
- [#1514](https://github.com/rynfar/meridian/pull/1514) `89fab76f` (for #1472, `HEALTHCHECK` probes `/livez`). The built image has not been run, because Docker was unavailable, so #1472 stays open.

**Deferred:** #1466 stays an error, by owner decision. Retrying with the cap lifted is only safe before anything is streamed, and here the text and the unparseable tool block are already on the wire. Revisit if the rate rises above the reported three in 28 hours, or if tool blocks start being held until their JSON validates. `MERIDIAN_PASSTHROUGH_EARLY_STOP=0` works around it.

**Follow-up:** `weeklyReserve` is also stored by profile id and looked up exactly, so it appears not to follow a rename. Not tested.

## 2026-11-02: #1475, #1478, #1482 and #1480 merged

This continues the 2026-11-01 review below, with the owner's decisions:
- #1475's recommendations accepted;
- #1478's live gate run;
- the drafted comments posted as each PR landed;
- the new PRs #1480 and #1482 reviewed;
- #1480 rebuilt to be correct for every client instead of an opt-in.

Each merge below was an exact-head squash with the contributor as Git Author. Each landed tree equals the reviewed parent merged with the validated head, and GitHub verifies each squash. Each comment was posted after the authorship check.

- [#1478](https://github.com/rynfar/meridian/pull/1478) `3903db44`, Aleksey Proshutinskiy.
  - **Live gate passed:** main fails the reported flow, and the fix passes on Sonnet 5.5 and Opus 5.5. The tool-search-off control and all four E41 modes pass.
  - **Maintainer commits:** the rendered reference text names the registered tool; ARCHITECTURE.md lists the client-owned tool search among agent-specific logic.
  - Merged `--admin` under the unsigned-commit exception.
  - The harness is escrowed in [#1483](https://github.com/rynfar/meridian/pull/1483) `8f0b86b8`. Its self-test fails on the pre-fix tree `c6ec3a92`. [Record](evidence/review-20261101/pr-1478.md).
- [#1475](https://github.com/rynfar/meridian/pull/1475) `7a971fd1`, Connor Grady, merged as `fix(nix): build packages with the consumer's nixpkgs`, merge state `CLEAN`. Four maintainer commits:
  - the Home Manager env harness;
  - the `nix-update` and plugin-path docs;
  - the floor compares versions before reading `src`, and stops with a message naming both versions when a below-floor `claude-code` cannot be rebuilt;
  - the deployment guide points configurations at the overlay and lists the upgrade steps.

  All were revalidated on aarch64-linux Nix. [Record](evidence/review-20261101/pr-1475.md).
- [#1482](https://github.com/rynfar/meridian/pull/1482) `f331ffe7`, Tristan Cartledge.
  - **The fix:** Chat Completions PDF `file` parts reach Claude as documents; main silently dropped them.
  - **Maintainer commits:** a packed-history placeholder for earlier PDFs, assistant `refusal` parts kept as text, and the docs and spec.
  - **The cold 504:** one live run hit `504 upstream idle 90016ms`. It was shown to be environmental: on the final head, a cold request with the PDF took 2,447 ms and the same request without it 2,408 ms.
  - Merged `--admin`, unsigned. [Record](evidence/review-20261101/pr-1482.md).
- [#1480](https://github.com/rynfar/meridian/pull/1480) `3a700e36`, XInTheDark, merged as `feat: keep a stopped turn's session when the client discarded its output`.
  - **Design:** the owner chose correct-for-every-client over the PR's opt-in env var.
    - A client-stopped streaming turn keeps its session with the durable resume proof withheld.
    - The next request resumes it only when it carries no assistant content after the session's reply; otherwise it replays.
    - The rule is the pure module `session/interruptedTurn.ts`.
  - **Gate:** E79 (`scripts/e2e-client-abort-resume.mjs`) includes real Pi 1.4.0 (discards the partial) and real OpenCode 2.2.0 (keeps it).
  - **Review:** two independent adversarial rounds found no divergence path. 38 of 39 protections fail tests when removed; the one exception is a defensive await documented as unreachable.
  - **Live results:** discard resumes with 97.6% of the prefix read from cache, keep replays with the partial, and E41 passes 4/4.
  - Merged `--admin`, unsigned. [Record](evidence/review-20261101/pr-1480.md).
- **Release:** #1471, #1475, #1476, #1477, #1478 and #1482 shipped in 1.88.0, which another session published (section below). #1480 is unreleased.
- **Live model use:**
  - All runs used the default login read-only (Personal Max, `seven_day` at most 0.19 at each check), on included usage, with no refusals.
  - The owner's active profile was at its weekly limit and was not used.
  - Opus runs set `MERIDIAN_OPUS_MODEL=opus` so the `[1m]` variant could not bill Extra Usage.
- **Attribution audit:** rerun on main `3a700e36`. All seven contributor PRs of this review are classified `merged`, and "Re-landed with the maintainer as Author" stays at 137. [Ledger](ATTRIBUTION_LEDGER.md) regenerated.
- **Follow-ups (owner decision pending):**
  - **Priority path:** stopped turns on the priority path are not checked, the same as on main. Under priority routing a stopped turn's mapping stays resumable whatever the client kept, so OpenCode's kept partial is dropped. A probe extending the interrupted-turn rule to priority publications fixes it; that needs its own tests and an OpenCode run under priority routing.
  - **Upstream failures:** an upstream failure (not an abort) after streamed output leaves the source resumable, on main too, so a client that keeps the failed partial silently diverges. The interrupted-turn marking would cover it.
  - **Priority eviction:** on main, a priority-routed abort does not evict the routed mapping before its publication.
  - **Chat Completions and Responses:**
    - unkeyed packed conversations keep only placeholders for earlier media;
    - media nested in a packed `tool_result` is dropped;
    - the Responses adapter silently drops unknown parts;
    - the 1,600-token replay estimate per document is low for long PDFs.
  - **ARCHITECTURE.md:** "Current Adapters" names 3 of the adapters, and the multi-client `NOTE` in `passthroughEarlyStop.ts` is missing from the agent-specific table.
- **Workspace:** every review worktree and branch from this review, their base copies, the harness branch and the `pr1475-nix` Docker volume are removed. Sanitized local evidence stays in `/Volumes/DevSSD/meridian/evidence/review-20261101/`. The owner's checkout was not touched.

## 2026-11-02: #1484 merged and release 1.88.0 published

The owner asked for the weekly reserve (#1484) to be reviewed, merged and released.

- **[#1484](https://github.com/rynfar/meridian/pull/1484) `2a806fde`:** opt-in per-profile weekly reserve for pool routing. An independent code review found 10 candidates; 9 were fixed and 1 was kept by design, with dispositions recorded in the PR. Live OpenCode 2.2.0 evidence: [weekly-reserve-20261102](evidence/weekly-reserve-20261102.md).
- **Release [1.88.0](https://github.com/rynfar/meridian/releases/tag/meridian-v1.88.0) is published and installed-package validated.** Merge `cdca3539` from Release Please #1469 head `6b4bf0c2`. npm `latest` with provenance; Docker `1.88.0`/`1.88` for amd64 and arm64. `desktop / mac` again failed Apple notarization (HTTP 401). [Release record](evidence/release-1.88.0-20261102/README.md).
- **Observed:** one profile was refused with "You've hit your 5-hour limit" on 2026-11-02, so the 5-hour window is still enforced on at least some accounts.
- **Not done:** the owner's launchd service (port 3456) was not upgraded.

## 2026-11-01: new contributor PRs reviewed, #1471, #1476 and #1477 merged

The owner asked to review the new contributor PRs, merge the ready ones, put corrections on the contributors' branches, and keep their credit, following this guidance. The owner then chose the #1476 design below and authorized a comment to its contributor. No other PR comment, release, account switch or credential change was made. The review base was `origin/main` `4d16958a`.

- **Queue:** #1471, #1475, #1476, #1477 and #1478 (opened 2026-10-29 to 31).
  - Not reviewed: #1464 (Zed adapter) is the contributor's draft; Release Please #1469 and the owner's draft #1468 are out of scope.
  - Each PR had an independent adversarial review in an isolated worktree, local gates, and model-free E2E. Per-PR records: [review-20261101](evidence/review-20261101/).
- **Merged, contributor as Git Author.** Each was an exact-head squash, and each landed tree equals the reviewed parent merged with the validated head.
  - [#1471](https://github.com/rynfar/meridian/pull/1471) `6056b54a`, Author Connor Grady: a profiles-only deployment no longer checks or keeps warm the unused default auth context. The maintainer added a keepalive test and a spec decision on his branch. Merge state was `CLEAN`. [Record](evidence/review-20261101/pr-1471.md).
  - [#1477](https://github.com/rynfar/meridian/pull/1477) `84043282`, Author Máté Rémiás: `/`, `/profiles` and, through the maintainer's correction, `/providers` stop polling usage while their tab is hidden. Merged `--admin` under the step-3 `bad_email` exception, after every check on head `7183e85a` passed. [Record](evidence/review-20261101/pr-1477.md).
  - On the combined main, typecheck, a certified build and both PRs' targeted tests pass.
  - [#1476](https://github.com/rynfar/meridian/pull/1476) `6663c0f9`, Author Nate Berkopec: the Pi extension never contacts Meridian during Pi's cache-only startup phase.
    - The maintainer's correction makes that answer never empty. It uses a fresh stored catalog, then an expired one that still lists every built-in model, then a built-in catalog that a test keeps identical to `buildModelList(false)`.
    - Merged `--admin` under the step-3 unsigned-commit exception, after every check on head `34c3c9f6` passed. The posted [explanation](https://github.com/rynfar/meridian/pull/1476#issuecomment-6564465031) was authorized by the owner. [Record](evidence/review-20261101/pr-1476.md).
- **#1475 and #1478** were held here (owner decisions; live gate). Both merged on 2026-11-02; see above.
- **Live model use:** three #1476 runs of `scripts/e2e-pi-extension.mjs` passed, 4 Pi requests each with no refusal: the contributor's head, a cold-catalog copy, and the committed `--cold-catalog` mode on the final head. One #1478 request was refused by the weekly limit, and live calls stopped there. Meridian reports quota utilization as 0..1: `1` means 100%, not 1%.
- **Owner decisions:** all resolved on 2026-11-02; see above. The comments were posted as each PR landed.
- **Follow-ups:**
  - The CLI start-up check treats `claude auth status` exiting 1 as "could not verify", so a logged-out instance with no profiles warns instead of exiting. Fix this after #1471.
  - `proxy-async-ops.test.ts`'s first test reads the default credential store (the macOS login Keychain) during local `npm test`.
  - Meridian Desktop's main process polls usage every 10 s while its window is hidden.
  - Done 2026-11-02: ARCHITECTURE.md's agent-specific table lists `clientOwnsToolSearch` (#1478), and the tool-search harness is escrowed (#1483).
- **Attribution audit:** `scripts/attribution-audit.mjs` reran on main `6663c0f9` in an isolated blob-less clone, and [the ledger](ATTRIBUTION_LEDGER.md) is regenerated.
  - #1471, #1476 and #1477 are classified `merged`.
  - "Re-landed with the maintainer as Author" stays at 137, so there is no new maintainer re-land.
  - The one new "Closed in favor of a maintainer PR" row is the earlier owner-approved #1243 decline (closed 2026-10-21, whose comment cites #1433). It is not from this run.
- **Workspace:**
  - Removed: the #1471/#1476/#1477 review worktrees, their local branches, the baseline worktree and the #1471/#1476 base copies.
  - The `wt-review-1475` and `wt-review-1478` worktrees and the `pr1475-nix` volume kept here were removed on 2026-11-02.
  - The owner's checkout was not touched.
- **Local test environment (this Mac):**
  - Bun 1.3.14 loads Apple's SQLite 3.51.0, which the bookkeeping engine refuses: about 1,054 tests fail on unchanged main. Use `MERIDIAN_TEST_SQLITE_LIBRARY=/opt/homebrew/opt/sqlite/lib/libsqlite3.3.53.4.dylib`.
  - The `npm test` script chains its 26 groups with `&&`, so a group-0 failure hides groups 1–25. Run each group separately.
  - Under concurrent load, real-process and real-socket tests in error-reporting, stream-idle-guard, plugin-update-routes and cross-process-turn-coordinator fail on unchanged main too.

## 2026-10-26/27: backlog run and 1.87.0 published

The owner authorized the following for this run:

- reviewing and merging the queue;
- live model calls on included usage only, stopping on Extra Usage, 402 or `billing_error`, with no account or model switching;
- PR and issue comments;
- scrub releases;
- release 1.87.0.

Each PR below was adversarially reviewed and live- or headless-tested before merge. The review record is on the PR.

- **Contributor PRs merged, contributor as Git Author:**
  - [#1443](https://github.com/rynfar/meridian/pull/1443) `662fd4c1`: settings rows. The two fields were removed on the owner's decision.
  - [#1445](https://github.com/rynfar/meridian/pull/1445) `a70a9925`: plugin update check, under the same toggle as Meridian's own.
  - [#1446](https://github.com/rynfar/meridian/pull/1446) `72da1744`: duplicate-account flags and in-place refresh. This is the UI only; shared-quota routing was split out.
  - [#1410](https://github.com/rynfar/meridian/pull/1410) `9d971d50` and [#1444](https://github.com/rynfar/meridian/pull/1444) `cb377858`: shared passthrough tool definitions and lists, with heap evidence.
  - [#1429](https://github.com/rynfar/meridian/pull/1429) `19b0f762` (materemias): lists banked resets and redeems one only explicitly.
  - [#1261](https://github.com/rynfar/meridian/pull/1261) `3548ff28`: transcript cleanup, narrowed to an opt-in that deletes what Claude Code's own cleanup deletes. `transcriptSweep` is not exported.
  - [#1193](https://github.com/rynfar/meridian/pull/1193) `1b643b1a` (XInTheDark): optional prompt-cache keepalive. It is operator-only and off by default, beats near the 1-hour expiry, and lasts up to 3 hours. Maintainer corrections went on the contributor's branch.
  - [#1463](https://github.com/rynfar/meridian/pull/1463) `25345754`: a ChatGPT seat is listed as it was while its renewal is out.
- **Maintainer PRs:**
  - [#1455](https://github.com/rynfar/meridian/pull/1455): spec graph.
  - [#1456](https://github.com/rynfar/meridian/pull/1456): closes #1449, `~` in `PI_CODING_AGENT_DIR`.
  - [#1458](https://github.com/rynfar/meridian/pull/1458): closes #1448, V2 compaction keeps the conversation's tier.
  - Bot PRs [#1459](https://github.com/rynfar/meridian/pull/1459) and [#1462](https://github.com/rynfar/meridian/pull/1462).
  - #1311 was closed (not planned): existing headers already cover it.
- **Signing exception used once:** #1429's commits are signed but GitHub cannot verify them (`bad_email`). The owner approved an `--admin` exact-head squash on 2026-10-26, and [contributing.md](../../.agents/references/contributing.md) now records that case.
- **Scrub releases:** opencode-scrub 0.3.0 (#20) and pi-scrub 0.2.3 (#15) are published and verified.
- **Release [1.87.0](https://github.com/rynfar/meridian/releases/tag/meridian-v1.87.0) is published.**
  - Gates: full gates, a packed-tarball OpenCode V1 and Pi E2E, and a fresh registry install.
  - Published: npm `latest` with provenance, plus Docker `1.87.0`/`1.87`.
  - `desktop / mac` again failed Apple notarization (HTTP 401).
  - [Release record](evidence/release-1.87.0-20261027/README.md).
- **Filed:** #1451 (warn when Pi traffic lacks pi-scrub), #1460 (the header shows the active profile while priority routing serves from another), and #1461 (an E41 cyber refusal on Opus 5.5 silently falls back to Opus 4.8). #1450 remains open.
- **Follow-ups:**
  - Replace the CI Apple notarization credential.
  - Desktop does not reload a dead renderer.
  - The startup model-catalog warm-up fetches (npm, GitHub, chatgpt.com) have no off switch.
  - Nowaker follow-ups for #1261: an idle sweep with custody, and pin-aware cleanup.
  - Shared-quota routing for #1446.
  - #1193 keepalive beats are not shown while retention is on.
- **Not done:** the owner's launchd service (port 3456) still runs 1.86.0. An upgrade is handed to a separate agent, because this run is served through that service.

## 2026-10-26: 1.86.0 published

- **Release [1.86.0](https://github.com/rynfar/meridian/releases/tag/meridian-v1.86.0) is published and installed-package validated** (owner-authorized). Merge `e521c5feb190d1b73b812b42bb51d1d068b3f11c` from Release Please #1438 head `a9e2c95a`. npm `latest` with provenance; Docker `1.86.0`/`1.86` for amd64 and arm64.
- **Desktop download missing:** the release's `desktop / mac` job failed at Apple notarization (HTTP 401), as for 1.85.0. The owner's app was built and installed locally from the tag.
- **#1453** (merged `5359f634`) fixed the Pi extension missing pi-subagents' appended-prompt marker, found during live proof of #1408; saved-session resume and in-process pi-subagents are now qualified.
- **Follow-up:** Meridian Desktop does not reload a window whose renderer process is gone, which leaves an empty glass panel.
- [Release record](evidence/release-1.86.0-20261026/README.md).

## 2026-10-25: #1408 delivered, 1.86.0 reviewed

- **[#1408](https://github.com/rynfar/meridian/pull/1408), merged `bd021733deb054bbb95cacc0383fa816469e5773`.** Git Author: Nate Berkopec; the maintainer is credited with a `Co-authored-by` trailer.
  - Nate's signed original `33357ce4` and eight signed maintainer corrections were added to his branch by fast-forward (`388b05bb`). Normal exact-head squash; the tree is identical to the validated head.
  - Corrections:
    - side calls keep the conversation's model tier (`fork-side-call`);
    - setup moves aside a non-Meridian `extensions/meridian`;
    - `--client=pi` and `~` in `PI_CODING_AGENT_DIR` work;
    - migration docs and known limits.
  - The owner approved the `pi1`, `plugin.pi` and `MERIDIAN_SOURCE` contracts (recorded in `api-contract.md`).
  - Two independent adversarial reviews; their findings were fixed or recorded.
  - Local gates: typecheck and build pass. All 26 test groups ran: 8,131 pass, 63 skip, 14 fail. The 14 failures are environmental (real-process SQLite children on Bun's system SQLite 3.51.0) and fail identically on unchanged main. All hosted checks pass.
  - Live evidence: real Pi 1.4.0/1.3.0 wire identity and compaction side calls pass. [Review, live evidence, gates and artifacts](evidence/1408-pi-extension-20261025/README.md).
- **Pi generation gate closed (correction).** The recorded Extra Usage refusals came from harnesses run without the Pi scrub server plugin. With pi-scrub, real Pi 1.4.0 generation through the extension passes, including the tool loop, the child and Opus 5.5 at high effort. The 1.79.0 "no content" control was a separate 1.79.0 streaming bug that current main fixes. `scripts/e2e-pi-extension.mjs` now requires the scrub, and the Pi docs and setup say it is needed. [Correction](evidence/1408-pi-extension-20261025/README.md#correction-the-generation-refusal-was-a-missing-scrub-2026-10-25).
- **Follow-ups (filed as #1448, #1449, #1450):**
  - OpenCode V2 compaction still uses the 200k `subagent-compaction` tier on Opus and Fable 1M; needs an owner decision.
  - `antigravitySetup.ts` lacks `~` expansion for `PI_CODING_AGENT_DIR`.
  - A Pi side call does not inherit its conversation's `[1m]` rate-limit pause.
  - The remaining Pi known limits are listed in `docs/agents.md`.
- **Release Please [#1438](https://github.com/rynfar/meridian/pull/1438) proposes 1.86.0 (head `49245d4e`). Publication is not authorized.**
  - The candidate tarball was installed into an isolated prefix: Pi setup, `/health`, a stale-copy negative control, Pi discovery and plain generation pass.
  - An independent release review found no code or packaging blocker and recommends adding an upgrade note for #1426's `x-session-id` behavior.
  - The candidate's workflows were waiting for approval and have been approved; check their results on #1438 before any release decision.
- **Workspace:** the #1408 integration, unchanged-main comparison and release-candidate worktrees, the local integration branch, the installed prefix and every scratch Pi and Meridian directory from this continuation have been removed. The owner's root checkout and its uncommitted files were not touched. This approved continuation delivered two contributor PRs, the approved decline, and its tracking issue. The earlier blocked-goal audit preceded the new owner approvals; it is historical and does not mean every remaining item has the same blocker.

Release [1.86.0](https://github.com/rynfar/meridian/releases/tag/meridian-v1.86.0) is published and verified (see above). Mac notarization is still deferred. No subsequent release is authorized. External comments remain restricted to explicit authorization: this continuation posted only the approved #1243 explanation and created the approved #1441 tracking issue. No comments were posted on #1261 or #1094.

## Delivered

- **[#1426](https://github.com/rynfar/meridian/pull/1426), merged `a5a939be8e3bd43e73b8750963900568530e6445`.** Actual Git Author Alex Gleason <alex@alexgleason.me>; signed squash, reviewed parent 075e9e47 and exact candidate-tree match. Owner-approved generic OpenAI conversation header contract is recorded in **[#1441](https://github.com/rynfar/meridian/issues/1441), now completed**. Original signed 337ccc9 and separate signed maintainer corrections remain on Alex's branch at 88dee56a. Normal exact-head squash, no admin/check bypass. [Review and71 remotely verified archive members](evidence/1426-approved-session-header-20261021/README.md), [Author/tree receipt](evidence/1426-approved-session-header-20261021/POST-MERGE.json), [issue completion](evidence/1426-approved-session-header-20261021/TRACKING-RESOLVED.json).
- **[#1440](https://github.com/rynfar/meridian/pull/1440), merged `c84af243708578c0f15c92acad90fa68e364aaa9`.** Actual Git Author Damian Nowak <spam@nowaker.net>, GitHub accountNowaker. This is the contributor's display name, with the original source email; it is not a maintainer re-land. Original signed e4bc487e and separate signed test/main-merge corrections remain on Nowaker's branch at 9b54e310. Signed normal exact-head squash, parent a5a939be, exact validated-tree match. [Review and25 remotely verified proof members](evidence/1440-chatgpt-setup-cleanup-20261021/README.md), [Author/tree receipt](evidence/1440-chatgpt-setup-cleanup-20261021/POST-MERGE.json).
- **[#1243](https://github.com/rynfar/meridian/pull/1243), closed unmerged.** The owner-approved [exact explanation](https://github.com/rynfar/meridian/pull/1243#issuecomment-6318784815) was posted and read back before closure. Its automatic SQLite selection/import conflicts with the delivered JSON-default, explicit SQLite opt-in and offline-migration contract. Source 5198b68a and Nowaker's `feat/session-store-sqlite` branch are preserved. #1220 remains separate and open. [Closure receipt](evidence/1243-approved-decline-20261021.json).

## Verification and attribution

#1426 final local `npm test`: **8,096 pass /36 skip /0 fail**, all 26 configured invocations; typecheck/build and eight executed hosted checks pass. Seven real SDK/provider cases and 46 generations pass: four E41 modes with Sonnet5.5, both generic OpenAI tool-loop response modes and original E58 with Haiku4.5. SDK0.2.141/nativeCLI2.1.306 on Darwin arm64. These are qualified protocol hosts, including the actual installed V1 hook for E41; no actual OpenCode binary or Shakespeare-browser claim is made. Cache, tool pairing, durable forks, parent immutability and headerless controls pass. The final correction changes only a scoped test observer; runtime bytes match the live-tested head. Historical failed CI/recorder attempts and exact limits remain preserved. The usage endpoint returned429, so capacity was labelled unknown; paid Extra Usage stayed disabled, no refusal occurred, and no owner credential refresh/write or account/model fallback was used. Older held Opus/Fable cases are not cleared by these different runs.

#1440 final local: **8,098 pass /36 skip /0 fail**, all 26 groups; typecheck/build and eight executed hosted checks pass. Eight direct tests and 70 adjacent tests pass. Actual local HTTP fault injection at both setup boundaries proves counts1→0, exact abort-listener removal and stuck cleanup→joined while retaining HTTP500. This boundary precedes provider dispatch and requires zero SDK/backend generation requests, using synthetic credentials and external-fetch guards. The first recorder's baseline shutdown timeout is retained; its receipt/termination correction preserves the same before/after assertions.

A fresh full attribution audit on code main c84af243 and current PR refs classifies both new contributions as properly merged. The **137 legacy maintainer re-lands remain unchanged**, with no new maintainer re-land and no historical repair claimed. One historical unmapped foreign commit remains in the audit output. [Filtered audit, new entries and counts](evidence/backlog-approval-batch-20261021/ATTRIBUTION.json). The complete old handoff remains [immutable at1549d563](https://github.com/rynfar/meridian/blob/1549d563adda26d73747902e86e254dbbd591096/docs/maintenance/REVIEW_HANDOFF.md); the previous compact checkpoint is [6352beed](https://github.com/rynfar/meridian/blob/6352beedcc4f2d1347adab41d7397f2cb58eecdc/docs/maintenance/REVIEW_HANDOFF.md).

## Fresh queue and dispositions

The 16:23 UTC discovery covered 165 accessible repositories, three accessible organizations and all six managed Meridian/scrub queues, with no access gap. Meridian has **19 open PRs /12 issues** after the contributor deliveries. The documentation checkpoint PR temporarily adds one until it merges. Hudscrub, Hermes scrub and OpenClaw scrub queues are empty. OpenCode scrub release#20 and Pi scrub release#15 remain unauthorized. [Filtered discovery and exact source heads](evidence/backlog-approval-queue-20261021.json). Refresh GitHub again before acting; older green checks do not qualify a changed head or base.

- **#1261, needs corrections and a public-lifecycle decision:** the contributor rewrote it at14:18UTC; current source is ec2e235d, parent 075e9e47. Deterministic controls prove it starts a sweep when a root becomes busy during the credential await, and releases an SDK slot after its settle timeout while the child remains unjoined. Idle/initially-busy controls pass. Native cleanup was not run. Durable pins, cross-instance ownership and migration/deletion fences remain unqualified. The exported `ProxyServer.transcriptSweep` addition needs owner approval plus issue coverage, or should remain internal. No #1426 approval covers it. Full22-file UI/acceptance review is unfinished. [Current findings, source hashes and six proof members](evidence/1261-revisit-20261021/README.md). Earlier Opus failures are retained, not treated as a current-head qualification or diagnosed away.
- **#1429:** banked-reset product behavior and selection of scarce grants need an owner decision; no redemption or quota burn.
- **#1410/#1399:** original Opus5.5→4.8/refusal/cache evidence lacks the exact executed source and correlated provider trace. Adjacent-model success does not clear it.
- **#1399, head644deec8:** final pre-a5a939 local8,112/36/0 and hosted checks passed; SQL shutdown-budget and fixture defects were corrected. Actual original Opus/native/hourly throughput, latency, shutdown and SQL real-SDK gates remain missing. [Proof](https://github.com/rynfar/meridian/blob/8459725bc29c93cbf48cbf14bdeef5479c6cfe35/docs/maintenance/evidence/1399-current-main-20261021/FINAL.md).
- **#1400, headec7e0a15:** local8,163/36/0 and hosted checks passed before the new main. Natural Fable-specific exhaustion with a healthy distinct included account, whole-pool spent, post-heartbeat refusal, main/subagent and Linux cases remain missing. No selective-exhaustion fixture was supplied. [Proof](https://github.com/rynfar/meridian/blob/8459725bc29c93cbf48cbf14bdeef5479c6cfe35/docs/maintenance/evidence/1400-current-main-20261021/FINAL.md).
- **#1396, head8c02fff:** local8,117/36/0 and hosted checks passed before the new main; all source authors remain retained. Actual reminder-only/client transition and source/model/cache proof remain incomplete; mixed annotations and failed95% cache floors are retained. Unknown durable system tails must stay preserved. [Proof](https://github.com/rynfar/meridian/blob/8459725bc29c93cbf48cbf14bdeef5479c6cfe35/docs/maintenance/evidence/1396-current-main-20261021/FINAL.md).
- **#1340, headbd5808f3:** bounded notice is not exactly-once execution. #1437 fixes the retained oversized request, but the notice still lacks benefit/reporter duplicate proof. Fresh identical attempts must dispatch. No closure inferred.
- **#1314, head5c96dd30:** Pi/Gemini source and installed paths passed earlier. Reporter ACP/platform and duplicate cause are missing. Original d1a13085 is signed with unknown_key, not unsigned; the unsigned-only admin exception does not apply. [Proof](https://github.com/rynfar/meridian/blob/985793c9c2720b7a2a56d7ebd9f4fcc71b95cca9/docs/maintenance/evidence/1314-current-main-20261021/QUALIFIED.md).
- **#1220, head92222508:** earlier8,102/36/0 and hosted checks pass. Actual Opus5.5/SDK0.2.141/native2.1.284/OpenCode1.18.34 cache3332→3132 misses the95% floor3165.4; original native locator/fingerprint stderr is absent. The scoped capture test correction is now on main through1426, without importing the async-writer implementation. No blind model retry or closure.
- **#1193:** owner-deferred warming, lifecycle/cost and benefit decision.
- **Drafts #1402/#1359/#1347/#1322/#1317/#1266/#1050:** retain draft/no-review/owner holds. Do not mark ready or review around them.
- **Release Please #1438:** proposed 1.86.0 (now including #1408), publication unauthorized; see the 2026-10-25 section.

Issues #1390/#1338/#1302/#1229 map to held drafts. #1311's separate agent identity contract remains unapproved. #1439 needs exact suspension incident/provider notice and versions; IP/header causation remains a hypothesis. #1073 retains unfinished provider/platform work and deferred Mac notarization. #1011 retains its owner-deferred capped-streaming work. #933's broader CI/fast-500 causes remain incomplete; the concrete capture/receipt fixture corrections are bounded improvements, not universal resolution. #769 needs the exact private OpenClaw trigger/version and Off–On–Off proof. #650 remains owner-deferred for its sender-secret prerequisite.

**#1094 has a new 15:39 UTC comment:** a participant reports using2.1.1 after upgrading. Main already qualifies2.0.16,2.0.21,2.0.31 plus three betas. The new report lacks exact installed-plugin/route/model witnesses. Qualify2.1.1 separately with required V2 package/live/extended gates before adding that exact version; do not blanket-unpin future versions. The original minimized content-sensitive billing payload and active negative control remain absent. Keep open; no comment or model probe was sent. [Updated disposition](evidence/1094-version-report-20261021.json).

## Workspace and next continuation

Both task checkouts and the one reused dependency installation are removed. All local controllers and real live actors are terminal; all private grants/live fixture homes are removed. The1261 lab install link/source copies and the isolated attribution metadata repository are removed. No local task Docker resource was created. The original root remains at446a0f1633be3a0cf36d8f1e9f222e914d2f7c83 and all 12 original dirty-file hashes match. Seventeen other user/T3 worktree records remain untouched. [Final cleanup receipt](evidence/backlog-approval-batch-20261021/CLEANUP.json).

Recovery refs retain exact1426/1440 candidates and the reviewed1261 source. Old absolute-path controllers refer to removed workspaces; create a fresh isolated current-main checkout and install/select the exact qualified tools before future execution. No global prune, unknown-process kill, owner-credential change or later release is authorized. Continue from a concrete changed prerequisite or newly actionable scope; do not mark the whole backlog goal complete because these two PRs merged.

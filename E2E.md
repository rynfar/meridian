## Signal-stopped Claude Code requests

After building unchanged main and the candidate separately, run
`scripts/e2e-signal-exit.mjs` with the explicit paths and private read-only
credential source documented in [the signal-exit evidence](docs/maintenance/SIGNAL_EXIT_TRANSIENT.md).
It drives the actual Pi provider, Meridian CLI, SDK and live Haiku 5.5 on Linux,
without starting a Pi session. Require the baseline streamed signal exit to be
non-retryable, the candidate's to be retryable, and the candidate's normal drain
to finish admitted work while refusing new turns with 503. This qualifies the
provider/error policy, not Pi's outer automatic retry loop or interactive UI.
Review all state-root isolation before starting; never target a managed service.

## Zed adapter

Headless live adapter/wire-protocol gate for `adapters/zed.ts` using the real Meridian server, installed Claude Agent SDK, and live model (sends HTTP requests with a `Zed/` User-Agent rather than driving the interactive desktop Zed GUI): detection by the `Zed/` User-Agent, session identity from `prompt_cache_key`, a streamed tool call forwarded to the client and its `tool` message fed back into the resumed session, the neutral SDK working directory under the config dir, a title one-shot (same thread id, no agent system prompt) that runs in its own session without disturbing the thread's, a fourth tool round (with opt-in `MERIDIAN_MAX_TOOL_RESULT_PCT=5` and `MERIDIAN_TOOL_RESULT_NOTE=1`) whose ~300 KB `tool` message is withheld with `x-meridian-tool-results-withheld*` headers on a warm continuation (accepting either a narrowed `terminal` retry whose command differs from `cat build.log` — prose-free when silent, or prefixed with the opt-in `[meridian] Withheld …` note when narrated — followed by a cached narrowed-result completion, or a direct prose answer carrying the opt-in note), a fifth tool-free prose turn deterministically verifying the opt-in `[meridian] Withheld …` note and out-of-band headers, a sixth `/compact` turn (with opt-in `MERIDIAN_COMPACTION_NOTE=1`) whose streamed answer starts with `[meridian] Claude Code compacted this conversation's context on request: ` and both token counts and closes cleanly with `finish_reason: "stop"`, a seventh continuation verifying the compacted thread still recalls `ALPHA`, and an eighth non-stream `/compact` turn on a fresh thread with `MERIDIAN_COMPACTION_NOTE` unset proving default-OFF silence alongside `x-meridian-context-compacted` (`1`) and `x-meridian-context-compacted-trigger` (`manual`) response headers.

```bash
npm run build && node scripts/e2e-zed-client.mjs          # dist/, under node
bun scripts/e2e-zed-client.mjs                             # src/, under bun
E2E_MODEL=claude-opus-5-5 node scripts/e2e-zed-client.mjs  # a different model
```

Passes when the final line is `{"pass":true,...}`. Each turn prints its telemetry row: `adapter` must be `zed` throughout; `lineage` is `new` on turn 1, anything but `continuation` on the title one-shot (a different `session`), and `continuation` on turns 2 and 3 (each resumed turn runs as a managed fork with a `session` of its own, so continuity shows as `lineage` plus cache reuse, not as one id); turn 2 must finish with `tool_calls` naming `terminal` with a string `command` and, when present, a numeric `timeout_ms` (the nullable schema is advertised with its type); the continuation reports more than 1000 cached prompt tokens; turns 6 and 7 are `continuation` too, and turn 8 runs without `MERIDIAN_COMPACTION_NOTE`. The proxy instance is isolated (ephemeral port, temp config dir); only the host's Claude credentials are shared.

## Pi extension (#1408)

Three harnesses use the actual Pi CLI with the extension that
`meridian setup --client pi` installs, or loads directly, in a scratch
`PI_CODING_AGENT_DIR`:

- `node scripts/e2e-pi-startup.mjs --pi=<pi>` needs no credentials or internet
  access and makes no model calls (#1476). Against a loopback Meridian that
  accepts connections but never replies, Pi must answer RPC `get_state` within
  2 s: with a cold catalog, with a stored one, and offline without contacting
  Meridian. With a cold catalog it must also select a built-in Meridian model,
  through `--model meridian/…` and through `defaultProvider`/`defaultModel`
  beside an Anthropic key. It must keep that model after the background
  discovery is abandoned, and in print mode send the turn to Meridian without
  requesting its catalog. Against a responsive stub it must persist the
  discovered catalog. Every case runs and reports.
  `--extension=<dir>/plugin/pi/index.ts` runs it against another tree's
  extension.

- `bun scripts/e2e-pi-extension-side-calls.mjs --pi=<pi>` needs no
  credentials. It drives Pi's RPC mode against a recording stub with canned SSE
  replies, through two prompts, a manual `compact` and a third prompt. Each
  primary request must carry Pi's own session ID as `x-session-affinity`, no
  `x-meridian-source` and a `pi1` attestation that Meridian verifies for that
  session, with a distinct turn per prompt. Every compaction request must carry
  a fresh session key, `x-meridian-source: fork-side-call` and no
  attestation.
- `E2E_PLUGIN_PATH=<installed pi-scrub>/dist/index.js bun
  scripts/e2e-pi-extension.mjs --pi=<pi>` runs Pi print mode through an
  in-process Meridian and real Claude: a Haiku tool loop, a
  `MERIDIAN_SOURCE=subagent-e2e` child and Opus 5.5 at high effort. Meridian
  loads only the named Pi scrub (`E2E_SCRUB_VERSION` pins its version), which
  must be active and must process the requests. Print mode never discovers,
  so the harness first runs the extension's discovery against that Meridian
  and stores the result; `--cold-catalog` skips that, runs every turn on the
  extension's built-in catalog and asserts that no Meridian catalog is
  persisted. (That print mode requests no catalog is asserted by the startup
  harness.) It asserts the wire identity and Meridian's adapter/source
  telemetry, and reports generation separately.

Pass the Pi executable explicitly. A version manager can select a
project-local Pi from the working directory. Run under a qualified SQLite
runtime (see `src/proxy/session/bookkeeping/nativeDatabase.ts`).

Recorded 2026-11-01 on Darwin arm64, Node 22.22.3, Pi 1.4.0 and 1.3.0 (#1476):
- **Startup harness:** all seven cases pass with the built-in catalog.
  - main's extension, which fetches the catalog during the cache-only phase,
    waits 3.6–3.9 s for the hung Meridian and fails every cold Meridian-model
    case. In print mode it requests the catalog, and on some runs Pi exits
    before the catalog arrives.
  - The PR's first head (strict cache-only, `ef3ac97e`) fails the three cold
    Meridian-model cases.
- **Interactive mode** has no harness and was checked by hand.
  - Setup: a scratch `PI_CODING_AGENT_DIR` holding only `settings.json` (and
    the Anthropic store seed the startup harness writes). `MERIDIAN_BASE_URL`
    points at a loopback server that accepts connections and never replies.
  - Run Pi under a terminal (or `python3 -c 'import pty,sys; pty.spawn(sys.argv[1:])' pi …`)
    with `--no-session --no-extensions -e plugin/pi/index.ts
    --model meridian/claude-haiku-5-5`.
  - Result: with the built-in catalog the TUI stays up past 8 s; `ef3ac97e`
    exits 1 with `Model … not found`.
- **Side-call harness:** passes on both versions.
- **Live run:** the Claude harness with `--cold-catalog` (pi-scrub 0.2.3,
  Pi 1.4.0, read-only credentials, included usage) ran from a cold catalog.
  The Haiku tool loop stayed on one signed turn, the `subagent-e2e` child kept
  its source, and Opus 5.5 at high effort answered, with every identity
  assertion passing. No Meridian catalog was persisted. The scrub processed
  all 4 requests.

Recorded 2026-10-25 on Darwin arm64, Bun 1.3.14, Node 22.22.3: the side-call
harness passed on Pi 1.4.0 and 1.3.0, with two compaction requests each. The
Claude harness passed every identity assertion on Pi 1.4.0, but that first run
omitted the Pi scrub, and Claude refused all three generations as third-party
traffic. Rerun the same day with pi-scrub 0.2.2, the harness passed: the
Haiku tool loop continued on one signed turn and returned the fixture, the
`subagent-e2e` child answered on the base tier, and Opus 5.5 at high effort
answered on `opus[1m]`. The scrub was active and processed every request
without errors. Without the scrub, the same Pi request through the extension
was still refused; in the first run a plain request through the same server
succeeded. Paid Extra Usage stayed off.

Recorded 2026-10-25 against the owner's launchd Meridian (main `cb767de`,
pi-scrub 0.2.0) with Pi 1.4.0 on Claude Max: `pi -c` resumed a saved session
as `lineage=continuation` with cache reads, and recalled its codeword. An
in-process foreground child of pi-subagents 0.82.1's builtin `delegate` agent
went out as `fork-side-call` on `opus[1m]`. That agent appends its prompt, so
its `<active_agent>` marker sits inside Pi's `<addendum>` section; the
extension now reads it there, and the same run sent `subagent-delegate` on the
base `opus` tier while the parent stayed signed on `opus[1m]`
([evidence](docs/maintenance/evidence/pi-subagents-addendum-20261025/README.md)).
A live `next-user-turn` promotion remains unqualified: it needs the priority
account to run out. The promotion path is covered by
`src/__tests__/priority-routing-integration.test.ts`.

## Recovered passthrough streaming outcome logs

`node scripts/e2e-passthrough-handoff-logging.mjs` compares an unchanged build
with the candidate through the actual installed Pi AI provider, SDK and native
Claude Code. It makes two real Haiku requests, each declaring exactly one
non-deferred client tool; it does not start a Pi session. Set the explicit
build/provider/executable/credential/scratch parameters and complete the
pre-start isolation proof described in
[the evidence record](docs/maintenance/PASSTHROUGH_HANDOFF_LOGGING.md).

Require identical client-visible tool handoffs (`tool_use`, no SSE error),
baseline `upstream.failed` plus `proxy.anthropic.error`, and candidate only
`upstream.completed` with `sdkTermination=max_turns` and `recovery=tool_use`.
The HTTP integration tests additionally cover uncaptured handoffs, truncation,
empty turns, process-exit stderr, rate-limit refusals and publication conflicts.

## Oh My Pi regrouped user messages

`node scripts/e2e-lineage-regroup-omp.mjs --omp=<omp> --agent-dir=<dir>
--log=<meridian log> [--model=opus] [--expect=resume|replay]` drives the real
omp client against a running Meridian (a built tree on a spare port with its
own `MERIDIAN_CONFIG_DIR` and `MERIDIAN_SESSION_DIR`, output teed to `--log`).
`--agent-dir` is a scratch `PI_CODING_AGENT_DIR` whose `models.yml` points the
anthropic provider at that port with `x-meridian-agent: pi`. It inserts a
reminder-only user message into the scratch session file before the second
turn and removes it before the third, as omp's idle rebuild and a restart did
on 2026-11-07, then asserts the third turn resumes. `--expect=replay` asserts
the pre-fix fresh replay for a before run.

Recorded 2026-11-07 on Linux x64, Node 24.22.2, omp 18.18.0, Claude Code
2.1.316, `opus` on the owner's Claude subscription: upstream main `cafdcf78`
replayed the third turn (`lineage=new diverged=modified-history`, prefix
overlap 2/4, cache_write 7k), the fix resumed it (`lineage=continuation`,
`Regrouped user messages … 1 run, stored 4 -> incoming 3; resuming.`,
cache_read 16k, cache_write 46).

## Oh My Pi side calls

`node scripts/e2e-omp-side-call.mjs --omp=<omp> --agent-dir=<dir>
--log=<meridian log> [--model=opus] [--expect=fork|auxiliary|turn]` drives the
real omp client against a running Meridian set up as for the regrouped-messages
harness above. A scratch hook runs one side call through omp's own
`runEphemeralTurn` (the path of its idle recap and composer predictions) after
the first turn. The harness keeps omp running in headless RPC mode until the
side reply is received, then `omp -c` sends the second turn. With `fork` (the default)
it asserts the side call is served as `lineage=continuation … auxiliary=fork`,
reads more cache than it writes, and that the second turn resumes the same
session the side call forked. `auxiliary` asserts a fresh-replay side call,
`turn` the behaviour without side-call support (the side call resumes the
conversation as a turn).

Recorded 2026-11-16 on Linux x64, Node 24.22.3, omp 18.20.3, Claude Code
2.1.316, `opus`: the side call read 15k and wrote 125 cache tokens (2k as a
fresh replay before); the second turn started while the side call was still
answering and resumed the first turn's session (`lineage=continuation`, read
15k, wrote 63). [Evidence](docs/maintenance/evidence/1553-omp-side-call-fork-20261116/README.md).

`--reminder` adds a second hook whose `context` handler gives the first user
message of the conversation's turns, but not of the side call, one extra
reminder-only block: the regrouped shape a production side call had on
2026-11-26. The harness checks the side call's first message has one block
fewer. With `--expect=auxiliary` it is the baseline for builds before
regrouped side calls forked (up to `d065fb02`) and asserts
`auxiliary=replay:regrouped`, a reason later builds never log. Recorded
2026-11-26 on Linux x64, Node 24.22.3,
omp 19.2.1, Claude Code 2.1.322, `opus`: on main the side call replayed fresh
(`auxiliary=replay:regrouped`); with the regrouped fork it was
`auxiliary=fork`, read 17k and wrote 127, and the second turn continued the
same session. [Evidence](docs/maintenance/evidence/omp-side-call-regrouped-20261126/README.md).

`node scripts/e2e-omp-side-call-in-flight.mjs --omp=<omp> --agent-dir=<dir>
--log=<meridian log> [--model=opus] [--expect=fork|replay]` covers side calls
sent while a turn is in flight, as omp's completion probes and `/btw` are. Same
setup. After a first turn, `omp -c --mode=rpc` runs a turn that calls one
`sleep` tool and then writes a paragraph. The hook sends side call A when the
tool starts (omp fills in `No result provided` for it) and side call B once the
reply after the tool has streamed some text. The harness keeps RPC open until
the main turn ends and both side calls return completed answers. With `fork`
it asserts A is
`auxiliary=fork:checkpoint`, B `auxiliary=fork:in-flight` (with `checkpoint+`
while the turn has not published yet), both read more cache than they write,
and the next turn continues right after the hooked turn. `replay` asserts both
replay fresh, the behaviour before.

Recorded 2026-11-25 on Linux x64, Node 24.22.3, omp 19.1.1, Claude Code
2.1.322, `opus`: on upstream main both side calls replayed fresh
(`auxiliary=replay:pending-tool`, the first wrote 7k); with the change A forked
with `checkpoint` and B with `checkpoint+in-flight`, each reading 16k and
writing 270 and 77 cache tokens on the final head, and the next turn continued.
[Evidence](docs/maintenance/evidence/omp-side-call-in-flight-20261125/README.md).

## Priority affinity across a restart

`node scripts/e2e-priority-restart.mjs --omp=<omp> --profiles=<A>,<B>
[--cli=dist/cli.js] [--port=3791] [--model=opus] [--expect=retain|move]
[--profiles-json=<file>]` starts a built Meridian itself (`npm run build`
first) on a free port with its own config and session dirs, read-only
credentials, none of the operator's `MERIDIAN_*` variables, and the profile
list from `~/.config/meridian/profiles.json` (two non-default profiles). Under
priority order A,B the real omp client sends the first turn; the harness
restarts Meridian with the order reversed and `omp -c` sends the second.
`retain` (the default) asserts the second turn stays on A and resumes the
session (`lineage=continuation`, no refused resume); `move` asserts the
behaviour before the fix (on B, `diverged=not-found`).

Recorded 2026-11-20 on Linux x64, Node 24.22.3, omp 19.0.1, Claude Code
2.1.322, `opus`: on main the second turn moved to the other account and
replayed; with the fix it stayed and read 16k, wrote 72 cache tokens.
[Evidence](docs/maintenance/evidence/priority-restart-affinity-20261120/README.md).

## Claude Code's own tool search in passthrough (#1478)

`node scripts/e2e-claude-code-tool-search.mjs` runs the real Claude Code client
against a built Meridian (`npm run build` first). Set `E2E_CLAUDE_BIN` to an
absolute Claude Code executable. The client gets a stdio MCP server with 22
`ledger_*` tools and `ENABLE_TOOL_SEARCH` on or off, and is asked to call
specific tools.
- **Assertion:** the MCP server's own call log, never model wording. For
  `--expect=pass`, every target tool was called with the fixture arguments, in
  order in `--mode=chain`. For `--expect=fail`, none was (the unchanged-main
  control).
- **Upstream:** `--upstream=scripted` (the default) points Meridian at a
  scripted Messages API that applies the API's `tool_reference` rule: a
  `defer_loading` tool becomes callable only once a reference names it. It
  needs no credentials and makes no model calls. `--mode=bare-name` scripts a
  model that copies the name from a `[Tool reference: …]` note verbatim (the
  #1107 failure). `--upstream=live` uses the default Claude login read-only and
  requires `E2E_ALLOW_LIVE_MODEL=1`. It sets `MERIDIAN_OPUS_MODEL=opus` so an
  Opus run cannot bill the `[1m]` variant as Extra Usage.
- **Exit codes:** 0 for the expected outcome, 1 otherwise, and 2 on a usage,
  billing or auth refusal. On 2, stop: do not retry on another account.

Recorded 2026-11-02 on Darwin arm64 with Claude Code 2.1.316, Agent SDK 0.2.141
and Node 22.22.3, during the #1478 review:
- **Live:** with tool search on, unchanged main fails on Sonnet 5.5, and the
  fix passes on Sonnet 5.5 and Opus 5.5. The tool-search-off control passes
  (`deferred=40/44`).
- **E41:** all four modes pass on the fix and on main.
- **Scripted:** see the self-test below.

Self-test of this script from the repository, scripted upstream, no model calls:
- **main `7a971fd1`:** `single`, `chain`, `parallel` and `bare-name` with tool search on, and `single` with it off, all pass. Every rendered reference names the registered `mcp__oc__…` tool.
- **Before #1478 (`c6ec3a92`):** `single` with tool search on fails as expected: no MCP call, and the inner CLI replaces the reference with `Tool references removed`.

## Asynchronous JSON store and SQLite transaction parity (#1220)

Run the isolated `proxy-session-store-locking`, `priority-session-store`,
`execution-history-store`, `bookkeeping-cache-publication` and
`session-cache-clear-completion` test files. JSON gates exercise real file-handle
sync waits, lock contention, ordered mutations and rollback fallback ownership.
SQLite gates require synchronous publication callbacks, atomic rollback and
commit-ordered cache/priority effects. Deliberately yielding the native result
continuation must fail the SQL authority tests; delaying the headerless rollback
key capture must fail its JSON store-error fallback test. Restore source bytes
before qualification.

These checks do not resolve #1220's original live Opus cache-prefix discrepancy.
Keep the unchanged E41 threshold and original actual-client/model/platform gates;
recorded metadata and later green runs are not a causal explanation.

## Awaited session-cache cleanup (#1244/#1277)

Run `bun test src/__tests__/session-cache-clear-completion.test.ts` with a
qualified SQLite runtime. The real native-writer control checks immediate
memory reset, pending-owner retention, earlier/later FIFO publications and
best-effort COMMIT failures. Two isolated negative controls remove the cache
epoch fence or move reset after `await`; both must fail before source bytes
are restored.

For affected-flow evidence, extend all four E41 modes using
`scripts/fixtures/session-cache-clear-gate.mjs`. After the existing live
tool/history/cache assertions, pass the host's real public `clearSessionCache`,
durable snapshot and supported SDK `getSessionMessages` helpers. The fresh
turn uses the same installed client plugin and session key with a new human
turn ID. Assert a completion promise, empty durable mappings, a distinct new
SDK session and unchanged original history. Preserve the exact controller,
versions, model identities and joined processes with the evidence. Use the
independently installed package's exported function for the package arm.

## Antigravity completed-conversation idle window (#1341)

Run `node scripts/e2e-antigravity-idle-conversation.mjs <server.js> <pi-integration.js> <pi-cli.js> <official-agy> <new-report.json> <label>`
against unchanged main and candidate builds. The gate pins the verified official
agy1.2.7 macOS ARM64 binary hash and uses actual Pi1.1.0/Gemini3.8FlashLow.
That pin predates the 1.5.x compatibility gates: until this gate is re-verified
on macOS with agy 1.5.27 (new binary hash), it cannot run against a current
build, which refuses 1.2.7.
It validates the real provider-specific Pi retry integration against a local
fixture before allowing generation, and retains its request-ID check at native
admission. The independently installed arm uses the packaged
`dist/antigravity-clients/pi.js`, not a stand-in extension.

The measured completion-to-next-prompt interval must be longer than the tool
deadline and shorter than the completed-conversation idle window. Assert the
same native conversation and `continuation=live`, then require expiry beyond
the idle deadline. Native readiness checks must not be inserted into the timed
pause. CLI self-updates are disabled, paid-credit/provider guards remain active,
and original child/pipe closure and final executable identity are required.
See [before/after receipts, retained timing failure and limits](docs/maintenance/evidence/1341-idle-window-20261012.md).

## Passthrough history is never compacted by the CLI

Build unchanged main and the candidate separately, then run
`scripts/e2e-passthrough-autocompact-opencode.mjs` once per arm with
`E2E_MERIDIAN_ROOT` naming that arm's checkout: `E2E_EXPECT=sdk-compacts` on
main, `E2E_EXPECT=client-compacts` on the candidate. It installs each arm's V1
client plugin with `setup --v1`, requires the OpenCode scrub as the only server
plugin, and grows one passthrough conversation on Haiku 4.5 (declared as a 200k
window with a 1024-token output cap) until it passes the window. Main must
show the resumed context collapse while OpenCode never compacted; the candidate
must keep growing, return prompt-too-long, and continue after OpenCode's own
compaction. The account comes from a private `E2E_LIVE_PROFILE_FILE` under
`MERIDIAN_CREDENTIALS_READONLY=1`. See
[the evidence](docs/maintenance/evidence/passthrough-autocompact-20261118.md).

# End-to-End Testing

## Client-owned tool isolation: model-facing request gate

```sh
bun scripts/e2e-passthrough-tool-isolation.mjs --baseline --claude-executable=<real-native-claude>
bun scripts/e2e-passthrough-tool-isolation.mjs --claude-executable=<real-native-claude>
```

The baseline must fail: it restores the former filesystem-setting/MCP-discovery
options. A disposable user SessionStart hook advertises a foreign context-mode
name, and a disposable project MCP server declares that same name. The actual
Agent SDK and native Claude CLI serialize their **model-facing HTTP request**
to a loopback responder. Assertions reject either foreign guidance or foreign
tool declarations and require the client-owned tool and client context to remain.
This catches contamination even if a model happens to choose the right tool.

The candidate must pass with only `mcp__oc__context-mode_ctx_execute` advertised.
Reports retain the tool-name list, relevant injected guidance and cleanup result;
credentials, raw unrelated prompts and the owner's configuration are not copied.
The source checkout can contain a non-executable CLI fixture: explicitly choose
the real native binary for this gate. The SDK query has a 60-second bound and
owned processes/listener are closed before returning.

This is real SDK/CLI **request construction** E2E with a fixture model responder,
not real model-choice or native OpenCode child acceptance. After activation, run
an unguided native OpenCode child through the implicated Claude-family route,
assert its emitted client tool name, and inspect the SDK SessionStart context.
An isolated hook invocation or one successful tool choice is insufficient.

Passthrough intentionally ignores proxy-host `claudeMd` filesystem sources:
those sources load executable hooks/plugins as well as markdown. Client-owned
instructions must arrive in the client system context. Explicit SDK hooks,
memory settings, preset selection and non-passthrough source selection remain.

Existing native sessions can retain SessionStart guidance injected before this
isolation policy. Removing a discovery source does not erase saved guidance.
A fresh client conversation is required to establish an uncontaminated native
session; do not treat successful resumed tool filtering as proof of clean
instructions. The owned resumed-session probe in the maintenance evidence
records this limitation separately from the fresh-session gate.

The actual OpenCode check is `node scripts/e2e-opencode-host-isolation.mjs`.
Build first. Set absolute `E2E_OPENCODE_BIN` (2.0.31 by default),
`E2E_NATIVE_BIN`, installed server scrub `E2E_PLUGIN_PATH`, and an owned
`E2E_EVIDENCE_DIR`; `E2E_MERIDIAN_ROOT` selects the built source or installed
package. It installs that package's matching V2 client plugin and verifies the
server scrub before and after the run. Client and proxy projects are distinct.
The proxy's disposable full instruction sources contain a CLAUDE.md marker,
SessionStart hook and HTTP MCP server. The client's actual file-read/result
round must succeed while all three host sources are absent from its native
model request. `--expect-baseline` requires all three leaks on unchanged main.
The default upstream is scripted and spends no model requests.

For actual model acceptance, add `--live`, `E2E_ALLOW_LIVE_MODEL=1`, private
access-only `E2E_LIVE_PROFILE_FILE`, and a fresh read-only
`E2E_USAGE_GUARD_FILE` establishing included capacity and disabled Extra Usage.
This gate pins Haiku 5.5, rejects refusal/model changes before another request,
bounds generations, joins original child/pipe handles, and correlates provider,
native and public-SDK stored message IDs. It does not inspect private SDK
transcripts. Run all four E41 modes and affected E42 hosts separately.

## Overlapping passthrough queries

```sh
bun scripts/e2e-passthrough-mcp-overlap.mjs
```

Credential-free: the installed Claude executable runs through the Agent SDK
with the options `buildQueryOptions` produces, against a loopback Anthropic API
fixture, so no model is called. One passthrough tool set is built once and
handed to two queries, as Meridian hands a conversation's cached tool set to
each of its queries. The fixture holds the first query's model request open
while the second query runs. Both queries must report the `oc` server
connected, reach the model with identical tool definitions, and leave no
`Failed to connect SDK MCP server` entry in the CLI's MCP logs: that entry is
the signature of a turn that ran without the client's tools.

**Verified 2026-10-05:** Linux, Claude Code 2.1.284, Agent SDK 0.2.141: passes
with each query building its own MCP server. On main 74d0a499, which hands both
queries one server instance, the second query reports `oc` failed, its model
request carries no tools, and the CLI logs `SDK MCP server not found: oc`.

The maintained harness additionally accepts `--source-root=/absolute/checkout`,
`--evidence-dir=/absolute/owned/output`, `--shared-instance`, and
`--case=overlap|cancel|pre-request-failure|init-timeout|uncooperative`.
Baseline/shared-instance must fail catalog/connection assertions; failure and
timeout controls intentionally exit nonzero while proving joined cleanup.
Read the JSON outcome and cleanup separately. Missing MCP logs remain an explicit
limitation rather than a verified zero. The current-main before/after receipts
are in `docs/maintenance/evidence/1283-current-main-20261012/`.
These credentialless tests do not replace affected-client/model/platform gates.

## SDK process-gate native close barrier

Run `bun scripts/e2e-sdk-process-join.mjs`, or bundle the same file with
`bun build scripts/e2e-sdk-process-join.mjs --target=node --outfile=/tmp/sdk-join-proof.mjs`
and run it with stock Node. Identical original-handle assertions fail unchanged
source and pass the correction on Darwin/Linux arm64: ordinary exit, exited
parent with explicitly held inherited pipes, and an armed TERM-resistant child.
The resistant arm must close with SIGKILL; every original close and publication
must join before owned fixture removal. Unknown cleanup retains state and fails.
This exercises the production gate with actual controlled subprocesses, **not**
SDK `query()`, Claude/model inference or the reported #1326 affected client.
Windows uses a separate wrapper/cancellation contract; these POSIX fixtures
explicitly skip it. See [durable proof, receipts, baseline reproduction and
limits](docs/maintenance/evidence/sdk-process-close-join.md).

## SDK wrapper process probe off the event loop (E84)

**What it should prove:** a request that opens its SDK process gate captures
the wrapper's process incarnation without holding every other request while
the probe runs, and the probe waits up to 10 s instead of failing at 2 s.
Whether that is enough at a load average near 40 has not been shown on this
build.

The SDK gate captures each request's wrapper process before the SDK command
opens. On macOS and Windows that capture is a child process (`ps -o lstart=` or
PowerShell). Run synchronously it held the event loop for every other streaming
request, and under heavy load it outran its 2 s timeout, so the request failed
before any Messages call with `cannot capture SDK writer process incarnation`.
`createSdkProcessGate` now awaits `captureProcessIncarnationAsync`, which runs
the same probe with `execFile` and a 10 s timeout and returns the same identity
as the synchronous capture. Linux still reads `/proc` directly. A probe that
ignores execFile's SIGTERM is force-killed at an outer deadline 2 s later, and
the request fails with the same error instead of waiting on it indefinitely.
Because the event loop runs during the probe, a wrapper that exits meanwhile
could be reaped and its pid reused, so a capture that finishes after its
wrapper exited is refused with the same error.

**Unit coverage:** `process-incarnation.test.ts` drives the darwin `ps` and
win32 PowerShell probes on any host, with `process.platform` and `execFile`
stubbed: the probe is awaited while timers keep firing, `spawnSync` is never
called, and success and failure answers parse as the synchronous capture does.
It also checks that a probe ignoring its timeout is answered by the outer
deadline and killed. `sdk-process-gate.test.ts` drives the gate's awaited
darwin probe the same way, and refuses a capture that finished after its
wrapper exited. On a Linux host the unstubbed "without `spawnSync`" checks
pass either way, because Linux never spawns a probe.

**Source evidence, not re-run against this build:** recorded on the
contributor's fork on macOS with Claude CLI 2.1.284–2.1.294, through a parallel
background-subagent gate that is not part of this change, on a scripted API
with no model calls.

- Before: 12 subagents at a load average near 40 on 10 cores, 12 runs. In 5,
  one request failed before any Messages call with `cannot capture SDK writer
  process incarnation`, the 2 s `ps` probe of a new SDK child timing out.
- After: 4 subagents at a load average near 11: PASS, 28 of 28 requests
  dispatched, no replay. Not repeated at a load near 40.

**Owed for this build:**

- macOS: Claude Code with parallel background subagents through the proxy, at
  a moderate load and at a load average near 40.
- macOS: a hung `ps` probe answered by the outer deadline.
- Windows: any run of the PowerShell probe through the gate.

A probe that outlasts 10 s still fails its request before any Messages call,
and the client asks again.

## Shared header separator hover (#1262)

Run `E2E_HEADER_PORT=42231 bun scripts/e2e-build-header-fixture.ts` and use the
collaborative browser. `/?separator=before` removes only the
new atomic-inline separator declaration; `/` uses the corrected shared header.
At desktop width, hover the branch and commit: their text must underline while
the dot remains plain after the fix. Check metadata spans, long-branch ellipsis,
compact links and reversible phone/desktop fitting. The fixture uses actual
shared header CSS/HTML/JS with synthetic health data and no model calls.
See [durable before/after and negative controls](docs/maintenance/evidence/1262-header-separator.md).

Live tests against the real proxy + Claude Max SDK. These verify the full request cycle that unit tests (mocked SDK) cannot cover.

**Prerequisites:** Claude Max subscription, `claude auth status` shows `loggedIn: true`, `opencode` installed with the generation-matching Meridian OpenCode plugin. Successful auth readiness does not establish model access.

## OpenClaw #769 credentialless client preparation

Independently install the reported `openclaw@2026.6.11` into a disposable prefix
using Node >=22.19.0, with `--ignore-scripts --omit=optional`. The qualified
registry tarball SHA256 is
`3b3165508391b82b38e62189979df589a45a2d8019a8ef7910fccc554649ce7b`.

```sh
E2E_OPENCLAW_BIN=<absolute-prefix>/node_modules/openclaw/openclaw.mjs \
E2E_OUTPUT_DIR=<new-absolute-artifact-directory> \
node scripts/e2e-openclaw-client-protocol.mjs
```

The bounded loopback SSE fixture validates the actual client version and config,
then requires one declared file-read call, its matching result with a random
owned receipt, and final client output. It isolates HOME, state, configuration,
workspace and XDG directories, supplies only a local fixture key, and records
original CLI exit/close/captured-pipe witnesses plus owned listener/socket/handler
joins. Tool IDs are alphanumeric because this client normalizes punctuation.
Failures retain their first cause and retire request admission before artifact
writes. Existing output directories are rejected.

This preparation uses an owned simulated provider. It does not validate Meridian,
the Agent SDK, real Claude, Kubernetes, billing or the undisclosed classifier
trigger. Actual affected-flow proof, all four E41 modes, package verification and
final-head CI remain separate gates. See [current source review and qualifications](docs/maintenance/evidence/openclaw769-current-main-20261009.md).

## OpenClaw #769 native plugin-message contract

[`scripts/e2e-openclaw-native.mjs`](scripts/e2e-openclaw-native.mjs) runs the
reported OpenClaw 2026.6.11 client against independently installed baseline or
candidate Meridian and the same corrected scrub package. The qualified tuple
is Linux arm64, Bun 1.3.11, Node 22.22.3, Agent SDK 0.2.141, native Claude Code
2.1.284 and literal wire model `opus[1m]`, observed as `claude-opus-5-5[1m]`.
The reporter's original SDK/native versions and architecture were not supplied.

Set absolute `E2E_MERIDIAN_ENTRY`, `E2E_SDK_ENTRY`, `E2E_NATIVE_BIN`,
`E2E_OPENCLAW_BIN`, `E2E_SCRUB_ENTRY`, and a fresh `E2E_OUTPUT_DIR`; set
`E2E_EXPECT=baseline` or `candidate`. Run `bun scripts/e2e-openclaw-native.mjs
--prepare-only` without credentials to qualify versions/imports. The live run
omits that flag and requires `E2E_TOKEN_FILE` pointing to an owned private
access-only file in a private directory, mounted read-only. Isolate the runtime
in an owned container with a valid machine-id, private writable fixture paths
and no shared user configuration. Never substitute the client-only preparation
image's placeholder for the qualified native ELF executable.

The real client reads a random owned receipt, then sends a benign transformed
follow-up, an unchanged follow-up and a normal resume. Observe actual SDK inputs,
original native children, terminal session IDs and supported public SDK history.
The transformed input must be ignored on baseline and consumed on candidate;
candidate replay preserves the actual read call/result, withholds SDK-prefix
proof, restores that proof on unchanged replay and resumes subsequently.
Raw client ancestry remains separate from the plugin edit.

The first headerless tool-result turn has the existing E54 limitation: it can
resume the checkpoint but does not publish its answering branch. Require the
receipt and matching tool pair in the preallocated, terminal-verified answering
session; retain the unchanged working mapping as a separate control. Subsequent
ordinary user turns must publish the branch that actually answered. Do not add
synthetic client session headers or choose an arbitrary listed session.

Retire admission on the first failure and retain original process, pipe, public
query, history-read, listener, socket and handler witnesses. Bun 1.3.11 can omit
socket-wrapper close events after listener closure; explicitly destroy original
owned handles and still require their close events. No classifier/billing
resolution, Kubernetes certification, wider E41 acceptance or final-head CI is
implied by this bounded contract probe.

The same owned native fixture can run the adjacent E41 matrix by setting
`E2E_EXPECT=candidate`, `E2E_E41_MODE=chain` or `parallel`, and an explicit
`E2E_E41_STREAM=0` or `1`. Use a fresh artifact directory for each of the four
combinations. These arms send owned OpenCode-shaped HTTP requests rather than
launching a real client. They retain signed/redacted assistant blocks with E41's
shared parser, perform three distinct owned file reads, and require exact
chain/parallel batches, a fork of the previous working mapping at each result
round, one successful real result per call, immutable parent history, a saved-fork
follow-up, and at least 95% of the previous cached prefix on every continuation.
They use the same real SDK/native model and original actor/HTTP custody gates.

> **Droid tests (D1–D10)** additionally require `droid` installed (`droid --version` ≥ 0.89.0) and a Factory AI account for BYOK configuration. Tests D1–D10 cover internal mode (the default). Passthrough mode for Droid is opt-in via `MERIDIAN_PASSTHROUGH=1` and requires `droid` ≥ 0.109 — see "Droid passthrough mode" below.

## OpenCode refusal and long-tool harness prerequisites

`e2e-extra-usage-opencode.mjs` and the streaming-idle delivery's
`e2e-tool-input-opencode.mjs` require both the matching Meridian client plugin
and an independently installed OpenCode server scrub plugin. Set
`E2E_PLUGIN_PATH` to the scrub's absolute built entrypoint and optionally
`E2E_SCRUB_VERSION` to pin its package version. Missing/wrong/inactive plugins
must stop before inference; retain loaded identity and successful onRequest
invocations. The October 12 runs omitted the server scrub: their refusals cannot
establish account exhaustion or correctly configured client acceptance.

## Required Meridian OpenCode plugin preflight

Every actual OpenCode live test against Claude must load the **Meridian OpenCode
client plugin**, including tiny entitlement probes, login diagnostics and before/after controls.
Carry this requirement into every delegated test brief. Raw HTTP or direct SDK
probes can supply separate diagnostic evidence; they cannot establish the actual
OpenCode flow. Manually supplying Meridian headers does not prove plugin use.

1. Pin the affected OpenCode executable/version and Meridian source or installed
   package. Use disposable client HOME, XDG state, config and project directories
   so another installation or owner configuration cannot supply the plugin.
2. Run the tested Meridian CLI's `setup --v1` or `setup --v2` in that isolated
   client environment. For V2, pass `--opencode-bin <absolute-client-path>`;
   setup rejects hosts outside that build's supported version list. Verify V1's
   executable/version separately: `--v1` forces the generation without probing it.
   An installed `dist/cli.js` selects `dist/meridian` for V1 or
   `dist/meridian-v2` for V2. Source setup selects `plugin/meridian` or
   `plugin/meridian-v2`. Use the matching arm's plugin in each comparison.
3. Assert the effective config resolves exactly one Meridian entry to that
   expected package, with V1's `plugin` or V2's canonical `plugins` field.
   Stop on missing, duplicate, stale or wrong-generation entries. Separately
   required scrub plugins may coexist. `E2E_PLUGIN_PATH` in several older
   harnesses names the **scrub** plugin; setting it alone does not install or
   prove the Meridian client plugin. Confirm the provider's `baseURL` targets
   the selected Meridian proxy or recording relay at the flow's API prefix.
4. Before inference, retain a sanitized plugin-load witness. For positive V2
   catalog-discovery gates, require the client plugin to fetch Meridian's
   `/v1/models`
   and adopt the advertised model/window; a manual fetch or hardcoded client
   window is insufficient. Declared discovery-failure controls must instead
   retain their expected non-adoption or fail-closed outcome. During the bounded
   actual-client request, retain
   the proxy route and plugin-generated session/agent headers, plus the signed
   `x-meridian-opencode-turn` header when required by the tested flow. Record
   versions, resolved plugin path/package identity and these observations,
   without credentials, attestation keys or raw customer transcripts.

Before requesting a login refresh or attributing a refusal to credentials,
verify those plugin and route facts. Preserve the exact observed HTTP status
and sanitized provider diagnostic, and distinguish readiness from inference.
An HTTP 400 mentioning `extra usage` is a refused attempt, not a valid model
completion or proof of a particular credential failure. Stop that test arm
when its required completion is missing and retain the open acceptance gate.

Antigravity uses the documented [`setup --antigravity` provider integration](docs/antigravity.md)
and its own actual-client witnesses. Claude's plugin header checks do not prove
that separate provider path.

## Large session-store mutation and actual OpenCode continuation

```sh
bun scripts/e2e-session-store-cost.mjs
E2E_SESSION_STORE_FIXTURE=<printed-artifact>/sessions.json \
E2E_TOOL_RECEIPT=1 E2E_CONCURRENCY=2 E2E_MODEL=claude-opus-5-5 \
E2E_PLUGIN_PATH=<installed-opencode-scrub>/dist/index.js \
bun scripts/e2e-opencode-lifecycle-admission.mjs
```

The first harness measures 30 writes against a disposable 19.3 MB / 856-entry
store and asserts retained history; compare the same script on unchanged main.
It reports timing without enforcing a noisy benchmark threshold.
`--trace-freeze` measures cold-lookup freeze work when diagnosing overhead.
The actual headless OpenCode gate runs two isolated clients against that large
store. Each must execute a real read whose random client-only file receipt
reaches the SDK through a tool-result request, then complete a same-session
follow-up. This opt-in fixture enables client tools inside disposable projects;
normal admission-gate runs retain their existing denied-tool configuration.
Run all four live E41 modes alongside it for changes to store/resume behavior.
See [review and before/after evidence](docs/maintenance/evidence/1186-store-mutation.md).

## Auth-status refresh responsiveness

```sh
bun scripts/e2e-auth-status-refresh.mjs
```

Requires actual Claude login on macOS/Linux. The gate forwards to the installed
Claude CLI, delaying only `auth status` by two seconds. Five concurrent warm
`/health` probes must answer within one second while a single refresh remains
in flight; `/v1/models` must also answer during that refresh. It asserts healthy
actual login and that fresh probes do not start another subprocess. Disposable
configuration/session/work directories isolate Meridian's own files. The
read-only flag disables Meridian writers, but does not fence the official CLI's
credential rotation. This legacy gate needs a separately admitted task-owned
credential/OS boundary before another live run. The contributor cold-start
prototype below has the same hold. No authentication payload is fabricated. On an unchanged pre-fix checkout,
the same harness with `--expect-blocking` must exhibit the two-second stall.

Verified macOS arm64 with Claude Code 2.1.284: baseline five probes 2258 ms
each; fixed probes 2–4 ms, one real refresh. Adjacent actual headless OpenCode
1.18.33 / Opus 5.5 / scrub 0.2.3 same-session continuation passed.
See [durable evidence](docs/maintenance/evidence/1197-auth-refresh.md).
This demonstrates a controlled auth-subprocess delay, not a reproduction of
the contributor's entire overloaded Linux deployment or Windows behavior.

## Auth-status cold start

`scripts/e2e-auth-status-cold-start.mjs` is the retained contributor prototype,
not an admitted live gate. Do not run it against a default owner credential
store. Before execution, prepare and review a narrowly scoped task-owned
supported credential configuration and a fixture that records native child
exit/close/both-pipe joins, snapshot preservation and owned cleanup. The
prototype alone does not establish those facts; Meridian's readonly flag also
does not fence native credential rotation. No generic controller or capture
platform is supplied by this production port.

Its intended assertion covers a freshly started proxy whose
first `claude auth status` is slower than any caller waits: the gate forwards
to the installed Claude CLI, delaying only `auth status` by eight seconds. The
first `/health` must answer `degraded` before the delay ends, the delayed check
must run to completion, and the next `/health` must answer healthy from it, with
one auth subprocess in total. These are the prototype's intended assertions;
the independently verified native gate below now covers source/package cold,
stale and owner controls within its recorded Mac scope.
On an unchanged pre-fix checkout, `--expect-killed` must show the check killed
before it answered and the proxy still degraded.

Contributor-reported Linux x64 with Claude Code 2.1.284: baseline first probe degraded at
5159 ms, check killed, second probe still degraded; fixed first probe degraded
at 5127 ms, check answered at 8.7 s, second probe healthy in 85 ms, one real
auth subprocess.

These are not independently repeated artifacts. The source PR body names CLI
2.1.289 for its Linux delay run, while its submitted E2E note names 2.1.284;
the discrepancy remains open. The reported macOS arm64 memory-pressure runs
use 2.1.284. A controlled native delay is not a reproduction of host paging.
This auth-only flow needs no model generation and makes no client/catalog or
whole-OS custody claim. Existing frozen auth398 evidence retains its narrower
static/copied scope and unimplemented native boundary holds.

### Independently verified native auth gate

[scripts/e2e-auth-status-native.mjs](scripts/e2e-auth-status-native.mjs) is the
escrowed actual-native gate for #1285. It selects the independently verified
Darwin arm64 Claude CLI 2.1.284 by hash, uses Bun 1.3.11/SDK 0.2.141, pauses only
the exact auth child for eight seconds and records process/pipe joins. The real
health/list routes exercise parsed auth status; no SDK generation is allowed.

Use a new private task directory and supported access-only input; the token stays
in a private file, not the command line. The [durable command and result record](docs/maintenance/evidence/1285-auth-status.md)
contains both same-assertion baseline REDs, eight source PASS controls and seven
independently installed package PASS controls. These include both cache slots,
real 61-second expiry, sibling/last-owner closure and absent-token diagnostics;
the independent direct-user case is source-only. Temporary input was removed
only after the current observed roles joined. The original prototype, first
harness failures and non-reproduced HTTP-close timeout remain explicitly qualified.
This proves controlled Mac auth delay, not memory paging, Linux/Windows, owner
store enrichment, provider entitlement, coding-client/model behavior or whole-OS
custody. Refresh actual CI/source status before merging.

## Explicit logout auth status

The `logged-out` case in `scripts/e2e-auth-status-native.mjs` needs no token.
Use the native gate command above with `--case=logged-out`, omit the input/token
arguments, and run both `--context=default` and `--context=profile` in new task
directories. After the actual CLI exits 1 with JSON `loggedIn: false`, `/health`
must be unhealthy/503 and `/profiles/list` must report false with live provenance
and no successful-login timestamp. Pending checks still read degraded/never.
The gate retains process exit, close and both captured-pipe joins and requires
zero SDK generations. Its unchanged assertion fails on pre-#1323 main.

This supersedes only the historical #1285 absent-token expectation that a
complete negative answer remained unknown. See the [logout proof and adversarial
review](docs/maintenance/evidence/1323-auth-logout.md). Cache-transition tests
also retain explicit logout through a later unavailable probe; killed, signalled,
truncated and other-exit answers must preserve the preceding observation.
This auth-only behavior has no implicated inference model or coding-client turn.

## Local build provenance

```sh
npm run build
node scripts/e2e-build-provenance.mjs
```

Run only in an isolated Git checkout, not the checkout of a running service:
the harness rebuilds `dist` three times. It uses the bundled Node HTTP server
on an ephemeral loopback port with temporary home state. No model calls or
service restarts are needed. It verifies the bundled observation worker,
`current`, three successful counter increments, `3 builds behind`, unchanged
runtime identity and 30 concurrent cached status requests. Unit tests cover
dirty/source state, failed certification, rollback, independent worktrees,
unavailable metadata and safe provenance links. Browser fixture QA covers
the shared header at 375, 768 and 1280 pixels and npm unchanged behavior.

**Verified 2026-09-26:** Linux, Node bundled server: runtime build #8 remained
immutable while actual builds #9, #10 and #11 completed. `/build-status` reported
`behind` with `buildsBehind: 3`; all 30 concurrent requests returned 200.
Typecheck and build passed. Full `npm test` timed out in session-lifecycle
tests; an untouched upstream worktree also timed out, and targeted upstream
retry tests reproduced four idle/busy/extra-usage timing failures. This is not
a green full-suite claim. Deployment and browser verification on meridian-dev
remain gated on its owner's source-versus-bundled runtime decision.

### Source identity when fingerprinting fails (#1330)

```sh
node scripts/e2e-source-build-identity.mjs
# Same final assertions fail on unchanged main:
E2E_BUILD_SOURCE_REF=6e510dbcb7713997e0299a7f954ee73bb45ceae7 \
  node scripts/e2e-source-build-identity.mjs
```

This credentialless gate archives the selected committed source into an owned
fixture repository, adds a 65 MiB sparse untracked file, dynamically imports the
actual TypeScript server with Bun, and reads real loopback `/health` and
`/build-status`. It uses an isolated HOME/config/session tree and empty named
Claude profile; no owner credentials or model requests. Assert actual fixture
startup SHA, branch and dirty facts, no hash/counter certification, unknown disk
comparison, and immutability after an input edit and HEAD move. It never edits
or rebuilds the input checkout. Requires installed dependencies, Bun, Node, Git,
tar and the installed native Claude executable.

**Verified 2026-10-11:** Darwin arm64, Bun 1.3.14, Node driver 24.20.0, Agent SDK
0.2.141 and native Claude Code 2.1.284. Same SHA assertion fails unchanged main
and passes corrected source; both listener/backend cleanup and direct worker
joins are recorded. This is a deterministic fingerprint file-cap failure, **not
an actual loaded-Linux-host timeout reproduction**. Stock Node controls also
cover the aggregate Git budget, TERM resistance, detached/stale launcher facts
and failed status. [Source mappings, sanitized proof and limits](docs/maintenance/evidence/1330-source-build-identity.md).

## Startup warning under Bun (E87)

**What it proves:** a proxy started under Bun says at startup that it cannot
stop a request whose client goes away before the first byte of the response,
and how to run it so it can. A proxy under Node says nothing.

Under Bun, the `node:http` server that @hono/node-server serves with is never
told of a client that goes away before the response's first byte: neither the
socket nor the response emits `close` or turns `destroyed`, a 0-byte socket
write succeeds, and headers flushed early only surface the loss at the next
write. The request's abort signal never fires, so a request cancelled while the
model is still thinking (Esc in Claude Code, an orchestrator stopping subagents
still starting) runs on to the end of its turn, on the account's allowance.
Under Node it stops. Serving with `Bun.serve` instead would change the `server`
that `startProxyServer` hands to its callers, so this change only warns:
`runtimeCancelWarning.ts` prints one `console.warn` line after the startup
banner when `process.versions.bun` is set. The line names the running Bun, the
Bun releases the behaviour was checked on (1.2.20, 1.3.11, 1.3.14), and the way
out for both installs: `npm run build && npm run start` from a source checkout,
or `meridian` started with Node (not `bunx --bun`) from an npm install. It
prints on any Bun, including the documented `npm run proxy:direct` dev start,
and never when the proxy is started silently. The supervisor already runs the
build under Node and uses the source under Bun only when there is no build.

**Unit coverage:** `runtime-cancel-warning.test.ts` (the warning names the
running Bun, the probed releases, the cost and both remedies; it is absent
under Node).

**Offline checks (this build, Linux x64, no credentials, no requests):**

- Startup with an empty `HOME` and `CLAUDE_CONFIG_DIR` on loopback, stopped
  with SIGINT after 25 s: `bun run ./bin/cli.ts` under Bun 1.3.14 prints the
  warning right after the `Build:` line; `node dist/cli.js` (what the
  `meridian` bin runs) under Node 22.13.0 prints none.
- A bare `node:http` server with a raw TCP client that sends a request and
  drops the socket after 300 ms without a response: under Bun 1.2.20, 1.3.11
  and 1.3.14 no `req`, `res` or socket `close` fires within 2 s; under Node
  22.13.0 all three fire at about 310 ms. This checks the premise at the
  `node:http` level only, not through the proxy.

**Source evidence (not re-run against this build):** the contributor probed
the missed disconnect through the proxy on 2026-10-06 on macOS with Bun 1.3.14
and Claude CLI 2.1.284–2.1.294, through a client-cancel gate that is not part
of this change: under Bun no routing mode stopped the SDK child when the client
went before the first byte, while the built proxy under Node with manual
routing closed the SDK child's API request about 1.5 s after the client went.

**Not covered:** the underlying cancellation under Bun is not fixed; the
warning only reports it. Live evidence owed: a run through the proxy with a
real client cancel on the current Bun (and any Bun 1.4.x in use, where the
claim is unchecked), on Linux and on Windows. No model calls were made here.

## Transcript retention

```sh
MERIDIAN_TRANSCRIPT_RETENTION_DAYS=30 bun scripts/e2e-transcript-retention.mjs
bun scripts/e2e-transcript-retention.mjs
```

Needs no credentials, network or running proxy. The harness drives the
installed Claude Code CLI through the Agent SDK with the options
`buildQueryOptions` produces, against a disposable config directory holding one
transcript last touched 40 days ago and one fresh one. The child never receives
a message, so nothing reaches the model; it idles while Claude Code's
background housekeeping runs. The opted-in run asserts the cleanup deletes the
old transcript, keeps the fresh one and loads no settings file, then that
resuming the deleted session is refused in a way `classifyResumeRefusal` reads
as `unresumable`, the cue for Meridian's fresh-session replay. The second run
uses the default (retention off): the child receives no `cleanupPeriodDays`,
exactly the settings Meridian sent before this setting existed, and nothing is
deleted.

**Verified 2026-10-03** (contributor, before retention became opt-in): Linux,
Claude Code 2.1.284, Agent SDK 0.2.141: with 30 days the old transcript was
deleted, the fresh one kept, and the resume classified `unresumable`; with
retention off both transcripts were kept.

**Verified 2026-10-27** (maintainer, opt-in default, real transcripts): macOS
arm64, Meridian `371e9362e` launching Claude Code 2.1.311 (Agent SDK 0.2.141),
`claude-haiku-4-5`, a disposable profile directory with an access-only token.
Real transcripts written by real requests, two aged to 3 days. With
`MERIDIAN_TRANSCRIPT_RETENTION_DAYS=1` the CLI received `--settings
{…"cleanupPeriodDays":1}` and empty `--setting-sources`; the aged pair was
deleted and every fresh transcript kept. With retention unset the argv had no
`cleanupPeriodDays` and nothing was deleted. Cross-origin, `text/plain` and
`Origin: null` writes to `/settings/api/transcripts` returned 403 and saved
nothing. Found: an off request stamps `.last-cleanup`, so the first opted-in
cleanup can wait up to a day (documented in configuration.md); a child that
lives under about 5 s never cleans up.

### Idle transcript sweep

```sh
bun scripts/e2e-transcript-sweep.mjs
```

Needs no credentials, network or model. It starts a real Meridian server
(`startProxyServer`) in disposable directories with retention at 30 days, a
3-second sweep interval and two profiles signed in with synthetic logins, and
lets the idle sweep run the installed Claude Code CLI. Profile `idle` holds 200
transcripts 40 days old, one 40-day-old transcript the session store maps (with
a sidecar file) and a fresh one. Profile `stuck` gets a stand-in CLI that
ignores SIGTERM and leaves a grandchild holding its output pipe for 20 s;
`close()` runs while it lives. Asserts: the real CLI's cleanup ran, deleted
the 200 and kept the mapped and the fresh transcripts, left the login file
byte-identical, and had exited before the sweep moved on; `close()` did not
succeed while the stuck process lived (past the shutdown deadline it rejects
with ownership retained); the SDK permit stayed held until that process was
joined.

**Verified 2026-11-15** (Linux, Claude Code 2.1.322, Bun 1.4.4, at load ~100):
PASS. The real CLI cleaned in one process; 2 transcripts left; the mapped
transcript's mtime refreshed; `close()` rejected at 2 s with ownership
retained; process gone and permit freed together at 19 s. The same harness
against the earlier idle sweep proposed with #1261: the mapped transcript and
its sidecar were deleted, the CLI was still alive when the sweep moved on,
`close()` resolved at 0 s with the stuck process alive, and the permit was free
at 0 s while the process lived until 19 s.

## Antigravity subscription CLI backend

```sh
npm run build
node scripts/e2e-antigravity.mjs
```

Requires an account-authenticated official `agy` CLI, Node 22+, and Pi. This
opt-in gate consumes account quota. `E2E_AGY_MODEL` selects an actual account
model slug; `MERIDIAN_AGY_PATH` and `E2E_PI_BIN` select installed binaries.
It never uses a Gemini API key or the Python SDK.

For an owned official CLI pin, set `AGY_CLI_DISABLE_AUTO_UPDATE=true` and verify
its executable hash and version before/after the flow. The CLI can otherwise
replace itself after an initial version check. Run
`node scripts/e2e-antigravity-account-settings.mjs /owned/official-agy-1.5.27 /owned/empty-project /owned/settings-proof.json`
to capture only whitelisted effective setting types/flags with per-command
binary identity checks. The tested 1.5.5, 1.5.13, 1.5.17, and 1.5.27 accounts print effective settings as a
TSV block (`response`) with a `useG1Credits\tfalse` row; missing or malformed
credits are not verified disabled. (agy 1.2.7 printed a typed
`command.data.config` object instead.)
The live runner uses an owned fixture service key, or the explicitly supplied
key for `E2E_MERIDIAN_URL`. See the
[sanitized settings proof](docs/maintenance/evidence/1073-subscription-settings.md).

The built Node server runs on an ephemeral loopback port with the
Antigravity tool bridge explicitly enabled. The gate checks live text, a random
HTTP client tool receipt, completed-history replay, then actual Pi streaming
read/write tool rounds. Pi configuration, context discovery and files are
isolated. The real CLI retains its existing account authentication. A recording
relay requires the secret file value to enter through Pi's own `tool_result`;
the copied file must exactly match the source, and the final answer must contain
the receipt. CLI versions before and after the gate must match.

The bridge currently uses per-process auto-approval plus a restrictive hook;
see [the permission and capability limits](docs/antigravity.md). The Node
entrypoint and macOS flow are the live target. Mocked CLI integration tests do
not establish Linux or Windows compatibility, arbitrary clients, native resume,
images or recovery of a pending call after process death.

The gate writes a versioned report and client logs to a temporary artifact
directory, printed at startup, and closes the public server, MCP listener and
owned subprocesses. The CLI's own account conversation/project records persist.

**Verified 2026-09-18:** macOS arm64, Node 22.22.3, official `agy` 1.2.7,
`gemini-3.8-flash-low`, Pi 0.72.1. All four live checks passed. Pi made three
HTTP requests for the read/write loop, copied the random client-only file
exactly, and returned its value. The CLI version was unchanged across the run;
server and subprocess shutdown completed successfully.

**Verified 2026-11-12 (agy 1.5.5 gate move):** Linux x64, Node 24.17.0, official
`agy` 1.5.5, `gemini-3.8-flash-low`, Pi 1.5.2. All four live checks passed
(live text, HTTP client tool receipt, completed history replay, actual Pi
streaming read/write rounds with exact file copy). The CLI version was
unchanged across the run. The same session verified the ported 1.5.5
subscription-configuration probe (TSV `response` envelope) through
`e2e-antigravity-account-settings.mjs` (`TSV_EFFECTIVE_SETTINGS_OBSERVED`,
binary hash stable before/after).

**Contributor verification, 2026-11-25 (agy 1.5.17):** Linux arm64 (Oracle
Cloud Ampere), Node 22, official agy 1.5.17. The [original PR
tests](https://github.com/rynfar/meridian/pull/1611) observed the TSV account
settings with disabled paid credits and a tab-separated model catalog. ACP
reported 1,048,576 for the tested Gemini models, 250,000 for
`claude-sonnet-4-6` and `claude-opus-4-6-thinking`, and 131,072 for
`gpt-oss-120b-medium`. On source `a8a5f225`, JSON and SSE text worked, a
client tool continuation succeeded, and a warm conversation recalled two
earlier receipts with 584,513 cache-read tokens. These per-model context budget
measurements remain in effect as the CLI gate moves to 1.5.27.

**Verified 2026-12-09 (agy 1.5.27 gate move):** Linux x64, Node 22.23.5, official
`agy` 1.5.27 (SHA-256 `fc82b2d1a2bd7e70eca6aca6e77094cc05026be44ded2de33019f5cb5749ae10`),
`gemini-4-neon-high`, with `AGY_CLI_DISABLE_AUTO_UPDATE=true`. The 1.5.27
candidate refused preserved `agy` 1.5.13 before spawning a model process
(`Unsupported agy version 1.5.13`), reported `cliVersion: 1.5.27` /
`verifiedCliVersion: 1.5.27` on `/health`, and listed 20 models on `/v1/models`.
`e2e-antigravity-account-settings.mjs` returned `TSV_EFFECTIVE_SETTINGS_OBSERVED`
with `useG1Credits` `false`, zero model commands, and an unchanged CLI binary
hash before and after. Live Antigravity checks passed for pre-output SSE error
forwarding (HTTP 422 `application/json`), a 305,262-byte 10-call client tool
batch with warm Turn 2 process reuse (`reused: 1`), and a 240,995-byte
oversized-input split recalling both head and tail markers. macOS still needs a
1.5.27 run.

**Verified 2026-11-22 (agy 1.5.13 gate move):** Linux x64 (WSL2), Node 22.15.1,
official `agy` 1.5.13, `gemini-3.8-flash-low`, Pi 1.3.0. Unchanged main refused
the CLI before any model process (`Unsupported agy version 1.5.13`); the
candidate passed all four live checks, with Pi making three HTTP requests for
the read/write loop. The CLI version was unchanged across the run. The 1.5.13
`/config` envelope keeps the 1.5.5 TSV `response` shape (more rows, same
`customModelsConfig`, `modelProvider`, `gcp` and `useG1Credits` keys);
`e2e-antigravity-account-settings.mjs` returned
`TSV_EFFECTIVE_SETTINGS_OBSERVED` with `useG1Credits` `false` and no model
commands.

The extended native gate runs the actual macOS app with disposable app data and
an app-managed combined service:

```sh
npm run build
npm ci --prefix apps/desktop
npm run build --prefix apps/desktop
env -u ELECTRON_RUN_AS_NODE apps/desktop/node_modules/.bin/electron \
  scripts/e2e-antigravity-desktop.cjs
```

It verifies the provider navigation and managed setting, executes the same Pi
file-copy flow through `/antigravity`, sends a real `claude-haiku-4-5` request
through the ordinary route, checks both providers' activity and menu-bar quota
presentation, and stops the owned service. It saves screenshots and state.
`E2E_MERIDIAN_URL` can target an already-running Antigravity URL (including the
`/antigravity` prefix); the standalone gate never stops an external service.

Retained hardening failures: `meridian-agy-e2e-mbAvPv` caught CLI timestamps
being copied into file content. Explicit `meridian_client_result` JSON boundaries
fixed that exact-byte failure; subsequent actual Pi runs passed. The desktop
`Movmeo` artifact caught `Providers: TimeoutError` while live quota reads blocked
the eight-second desktop API deadline. Provider snapshots now return current
local activity immediately and refresh quota facts in the background. Direct
regression tests cover stalled quota reads and retaining stale desktop data;
the native gate waits for the asynchronously refreshed provider snapshot without
repeating any model or tool operation.

**Verified 2026-09-18 (extended gate):** actual macOS arm64 Electron 44.3.0
app, bundled Node 22.23.2, official agy 1.2.7, Gemini 3.8 Flash Low, Pi 0.72.1,
and Claude Agent SDK / `claude-haiku-4-5`. The final native artifact is
`meridian-agy-desktop-DvFSo0`; the nested live client artifact is
`meridian-agy-e2e-E1r1RV`. All native checks passed, including separate routes,
exact Pi copy, fresh activity from both providers, menu-bar quotas and shutdown.
The same app-owned service's provider endpoint responded in 2 ms during live
browser inspection. Web provider navigation was inspected at desktop and 390px
phone widths; the final phone layout had no horizontal page overflow. This
establishes the macOS text/tool path, not Linux, Windows or full Claude parity.

### Antigravity coding-tool acceptance gate

```sh
npm run build
node scripts/e2e-antigravity-tools.mjs
```

This gate prioritizes actual client tools: Pi must recover from a deliberately
missing file, read a Unicode-named source file, edit it, execute it with `bash`,
and write its exact output (including the trailing newline) with `write`.
The relay verifies streaming, tool identities, correlated results and the
missing-file `is_error` response. Both the modified source and output file are
compared byte-for-byte. It uses an isolated workspace and Pi configuration,
consumes subscription quota, records requests/logs/report, and stops owned
processes. It never automatically reruns a failed model attempt.

**Verified 2026-09-18:** macOS arm64, Node 22.22.3, official agy 1.2.7,
Gemini 3.8 Flash Low, Pi 0.72.1. Artifact `meridian-agy-tools-zQKqd6` passed
all five acceptance checks over seven streaming HTTP requests. The tool trace
was read (expected missing-file error), read, edit (schema validation error),
edit, bash, write. The first edit used `old_text`/`new_text`; Pi required
`oldText`/`newText`. That error reached the model, which corrected its arguments
within the same live conversation. No model rerun was used to obtain the pass.

A deterministic transport regression separately reproduced corruption when an
emoji in a tool argument spanned MCP HTTP chunks (`🧪` became replacement
characters). The runtime now bounds and joins raw bytes before UTF-8 decoding;
the test fails before the fix and passes after it. The live gate verifies actual
Unicode paths/content, while the regression forces the otherwise nondeterministic
network split. This evidence covers this model/client/platform, not every client
or pending-tool recovery after process death.

### Pi and OpenCode client/session acceptance

```sh
npm run build
E2E_CLIENT=pi node scripts/e2e-antigravity-clients.mjs
E2E_CLIENT=opencode E2E_AGY_EFFORT_MODEL=gemini-3.8-flash-high node scripts/e2e-antigravity-clients.mjs
node scripts/e2e-antigravity-opencode-session.mjs
```

These gates use actual installed clients with isolated client configuration and
saved sessions. They exercise client-owned tools against the real account-backed
CLI, not fixture model responses. The coding task requires read-error recovery,
an exact source edit, execution, a Unicode output file, and client-side byte
verification/repair before the external byte-for-byte assertion. Both clients
then continue and fork saved sessions and use their search tools. OpenCode also
uses its `task` tool to invoke a real client-owned subagent; the high-effort probe
uses the matching Gemini high variant. Pi's RPC mode checks steering while a
bash tool runs, compaction, cancellation and the next prompt. A separate actual
OpenCode server checks undo, compaction, cancellation and continued prompting.

**Verified 2026-09-18:** macOS arm64, Node 22.22.3, agy 1.2.7,
Pi 0.72.1, OpenCode 1.18.31; Gemini 3.8 Flash Low plus Gemini 3.8 Flash High
for the OpenCode effort probe.

| Artifact | Live outcome |
| --- | --- |
| `meridian-agy-pi-kqrZWn` | All 11 checks passed over 22 HTTP requests: coding, errors, exact bytes, streaming, saved continuation/fork, ls/find/grep, steering, compaction and abort/recovery. |
| `meridian-agy-opencode-qyKT50` | All 9 checks passed over 18 HTTP requests: coding, errors, exact bytes, streaming, saved continuation/fork, glob/grep/task and native high effort. |
| `meridian-agy-opencode-session-kolHLi` | Actual OpenCode server passed undo/continuation, saved compaction/recall, and cancellation/next-prompt recovery. |

**Verified 2026-11-12 (agy 1.5.5 gate move):** Linux x64, Node 24.17.0, agy
1.5.5, Pi 1.5.2, `gemini-3.8-flash-low`. `E2E_CLIENT=pi` passed all 11 checks
over 21 HTTP requests (coding loop, tool-error recovery, exact edits, Unicode
paths/output, streaming, saved continuation/fork, ls/find/grep, steering,
compaction, abort/recovery). The OpenCode variants were not re-run on Linux and
keep their macOS agy 1.2.7 evidence until re-verified.

**Verified 2026-11-22 (agy 1.5.13 gate move):** Linux x64 (WSL2), Node 22.15.1,
agy 1.5.13, Pi 1.3.0, `gemini-3.8-flash-low`. `E2E_CLIENT=pi` passed all 11
checks over 21 HTTP requests. The OpenCode variants were again not re-run.

Pi steering must advance exactly one completed agy process and leave no pending
process; the obsolete write must not exist. Regression tests separately cover
steering in the same tool-result message and in a following user message, and
reject an edited prefix before delivering either. Ordinary session continuation,
fork, undo and compaction still replay client history rather than using native
agy persistent resume.

Retained failures and limits:

- `meridian-agy-opencode-uiSPX9` caught a model writing literal backslash-n instead
  of a newline. Runtime prompt guidance now distinguishes decoded bytes from JSON
  escaping. The coding gate asks the client to verify bytes and repair failed
  writes, then independently compares the final source/output. This does not
  claim that model-generated arguments can never be wrong.
- `meridian-agy-pi-ff38vU` passed coding/search/session checks but the optional
  Claude Sonnet high-effort probe failed: the official CLI rejects that model's
  effort override. Mismatching/unsupported model suffixes now fail before launch;
  the supported native effort gate uses a matching Gemini high model. Pi should
  select Gemini effort through model slugs, with numeric thinking controls off.
- Official stream-json CLI input only supports text blocks. The additional gate
  below verifies images through exact supplied attachment files instead. Native hard
  token/thinking budgets, arbitrary plugins/extensions, native agy resume and
  pending-tool recovery across process death are not established by these gates.

The gates record the actual requests, client logs, versions and per-check report.
They do not automatically repeat a failed model attempt. Client validation errors
may be corrected by the model inside the same conversation, as in normal use.

### Antigravity images, schemas and response controls

```sh
npm run build
node scripts/e2e-antigravity-capabilities.mjs
E2E_SESSION_CAPABILITIES=1 node scripts/e2e-antigravity-opencode-session.mjs
```

The first gate checks a multi-megabyte PNG through production Node and actual
CLI vision, native JSON-schema output in JSON and SSE responses,
text stops in both modes (including process cleanup), forced any/named client
tools, and a named-tool continuation that finishes with native structured output.
The second uses actual Pi/OpenCode attachments and each client's image read
result, then OpenCode's own `StructuredOutput` workflow. Images contain newly
randomized six-character codes absent from prompts and filenames. The image
fixture generator needs Python Pillow and macOS Menlo. Configurations and client
files are isolated, and all model traffic uses the official subscription CLI.
OpenCode's deny-all fixture policy explicitly permits `read` and
`StructuredOutput`. `E2E_IMAGE_CLIENT=opencode` or `structured` narrows diagnostic
runs; `E2E_AGY_TRACE=1` records only fixture model stdin/stdout, never auth probes.

**Verified 2026-09-18:** macOS arm64, Node 22.22.3, agy 1.2.7,
Gemini 3.8 Flash Low, Pi 0.72.1 and OpenCode 1.18.31. All six response-control
checks passed in `meridian-agy-capabilities-VXKid6`. All five actual-client checks
passed in `meridian-agy-opencode-session-c4THXr`, including exact visual codes
and exact structured object fields. The native schema result is independently
validated; intermediate native finish metadata is never delivered as JSON.

A 4 MiB raw image exposed a V8 stack overflow in the repeated-group base64
regex. The replacement uses a flat character check plus canonical decoding.
The production-Node regression test and live `meridian-agy-capabilities-UFHQLs`
passed with a request exceeding 5 MiB and an exact random visual code on
2026-09-19. `E2E_CAPABILITIES_LARGE_IMAGE_ONLY=1` isolates this check.

Retained evidence and corrections:

- `agy-image-probe-539I9h`: native MCP image results were offloaded into a CLI
  private file, whose read the policy denied. `agy-image-probe-HqyUNq` proved
  exact reads of supplied workspace images, leading to the attachment bridge.
  Arbitrary host reads remain denied; other accepted image formats have signature
  and transport validation, but only PNG vision was live-tested here.
- `meridian-agy-capabilities-akVsTU`: Gemini rejected a numeric enum in a schema.
  This native limitation remains an explicit invalid-argument error; the schema
  is never silently weakened. `voyJLC` exposed a missing structured result while
  the policy blocked native `finish`; schema requests now permit that operation.
- `meridian-agy-opencode-session-FYJYKA`: the visual answers were correct, but the
  test checked only the final assistant message for `read`. The corrected gate
  checks saved tool history and verifies that the result contains an image.
- `7iXEGN` timed out because the fixture's deny-all policy hid `StructuredOutput`.
  Diagnostic trace `oHwzGQ` established the missing tool and blocked private-schema
  reads. `yTlSGq` exposed a guessed, extra `output` argument wrapper. The fixture
  now permits the requested tool; Meridian includes exact supplied schemas in its
  prompt and rejects invalid arguments before delivery so the model can correct
  them. Final `c4THXr` passed without relaxing its exact-object assertion.

**Regression verification 2026-09-19:** the expanded schema/image boundary also
passed the full actual Pi coding/session gate (`meridian-agy-pi-27Cpz6`, 11 checks,
21 requests) and OpenCode coding/session/delegation/high-effort gate
(`meridian-agy-opencode-lTc0nn`, 9 checks, 18 requests). The actual macOS app
gate also passed all 9 checks in `meridian-agy-desktop-OOFlYO` (nested client
artifact `meridian-agy-e2e-vQxLZf`): both live provider routes, Pi exact copy,
provider/request/tray UI, clean activity with no data errors, standalone mode
and owned-service shutdown.

Text stops are enforced at the response boundary, including split-chunk prefixes;
they are not native token caps and early-stop usage can be incomplete. Hard token
caps, numeric reasoning budgets, sampling controls, arbitrary extensions, native
agy persistent resume, Linux and Windows are not established by these gates.

### Antigravity tool-result recovery and main integration

The active-history regression has a separate, opt-in gate:

```sh
AGY_CLI_DISABLE_AUTO_UPDATE=true E2E_ALLOW_LIVE_MODEL=1 \
E2E_MERIDIAN_ROOT="$PWD" E2E_PI_BIN=/absolute/path/to/pi/dist/bundle/cli.js \
E2E_NODE_BIN=/absolute/path/to/node MERIDIAN_AGY_PATH=/absolute/path/to/antigravity \
bun scripts/e2e-antigravity-active-history.mjs
```

Use Bun 1.4.3, Pi 1.1.0 and the official agy 1.2.7 Darwin arm64 binary.
This gate is frozen to agy 1.2.7 (version and binary-hash asserts); like the
idle-conversation gate it needs a macOS 1.5.27 refresh before it can run
against a current build, which pins 1.5.27.
The gate requires the default subscription with paid credits/custom providers disabled,
imports the retained public long-history fixture, and requires one exact write
and a correlated read after joined backend replacement. The newest request,
completed call/result and historical identities must survive translation within
the unchanged 190,000-byte ceiling. It preserves bounded process/pipe and
artifact-drain receipts. A failed attempt is retained and is not retried.
This proves this active-history client path; it does not qualify the separate
recap/replay-notice proposals or an unspecified reporter client/platform.

```sh
npm run build
node scripts/e2e-antigravity-recovery.mjs
E2E_AGY_RECOVERY=1 E2E_CLIENT=pi node scripts/e2e-antigravity-clients.mjs
E2E_AGY_RECOVERY=1 E2E_CLIENT=opencode node scripts/e2e-antigravity-clients.mjs
```

The direct lifecycle gate expires a waiting process and separately reclaims one
at a single-process capacity limit, then supplies the completed result and
requires the exact random receipt without another tool call. Client recovery
mode replaces the backend after a successful client tool has executed but before
forwarding its result. It verifies that completed call is not repeated, exact
file edits/output survive, and subsequent coding and saved-session flows work.
This is explicit completed-history replay, not native process restoration or
durable exactly-once execution. Failed active requests are not automatically
retried.

**Verified 2026-09-19:** after integrating main through `1ff2c678`, actual Pi
0.72.1 passed 12 checks/21 requests in `meridian-agy-pi-acHx6U`; actual OpenCode
1.18.31 passed 9 checks/16 requests in `meridian-agy-opencode-gugWII`. Both
recovered the completed read without repeating it, then completed read/edit/bash/
write, exact Unicode output, session resume/fork and search. Pi also passed
steering, compaction and abort; OpenCode passed client-owned task delegation.
Both used macOS arm64, Node 22.22.3, official agy 1.2.7 and Gemini 3.8 Flash Low.

The direct expiry/capacity gate passed both cases in
`meridian-agy-recovery-jY5StQ` with the same CLI/model/Node/platform. It returned
the exact newly generated receipt after each original process had exited.

The merged native macOS app passed all 9 checks in
`meridian-agy-desktop-MIvv87` (nested client `meridian-agy-e2e-IpdsU7`): managed
combined service, both actual provider routes, exact Pi copy, shared activity,
separate quotas, provider/request/tray navigation, standalone mode and shutdown.

Further integration included main through `dacc1b1b` (authentication diagnostics
and profile following). The actual app passed all 9 checks in
`meridian-agy-desktop-TOWjo8`, with nested Pi flow `meridian-agy-e2e-KQar9e`.
An earlier run, `meridian-agy-desktop-0EaaSM` / `meridian-agy-e2e-uBAZTT`, failed
before any model call because `/antigravity/health` returned a body without
`backend`. That gate did not retain its HTTP status/body, so the cause remains
unclassified. Three subsequent read-only combined health probes returned 200,
and the instrumented native gate passed; neither establishes the first failure's
cause or a production fix. Health status/body and desktop failure state are now
saved by the gates. Preserve this open diagnostic rather than treating a green
repeat as proof of resolution.

Linux CI also exposed process-global SDK mock contamination from the newly
merged `follow-active-integration.test.ts`: unrelated tests received its
`session-${Date.now()}` identity instead of their own mocked session. `npm test`
now runs that file in its own process, retaining all of its assertions alongside
the other isolated groups. This changes test isolation, not runtime SDK behavior.

### Antigravity expanded CLI capabilities

**Verified 2026-09-19, macOS arm64, official agy 1.2.7, Node 22.22.3,
Gemini 3.8 Flash Low:**

| Gate | Result and retained artifact directory |
| --- | --- |
| `e2e-antigravity-expansion.mjs` | Six checks: same-process random-receipt recall, both OpenAI routes as JSON/SSE, one response with two real client actions and reversed results. `meridian-agy-expansion-u07uzW`. |
| `e2e-antigravity-openai-tools.mjs` | Both routes return forced function calls, consume correlated random receipts and stream the exact result. `meridian-agy-openai-tools-h0C87G`. |
| `e2e-antigravity-media.mjs` | Five checks: random PDF content, public HTTPS image, local speech transcript, sampled video receipt, numeric-enum schema with a nonmatching stop. `meridian-agy-media-9e5X4P`. |
| `e2e-antigravity-native-tools.mjs` | Four checks: native self subagent arithmetic, isolated browser retrieves a random local-page heading, child hook denies a disposable non-attachment file, cancellation after child invocation releases active CLI process. `meridian-agy-native-tools-XMQrEz`. Earlier production browser/guard gate: `meridian-agy-native-tools-CnTWSG`. |
| Actual Pi 0.72.1 | Coding/error recovery, exact Unicode output, saved resume/fork, search, steering, compaction, abort/recovery; 21 HTTP requests. `meridian-agy-pi-XHdxN7`. |
| Actual OpenCode 1.18.31 | Coding/error recovery, exact Unicode output, saved resume/fork, glob/grep and client-owned task delegation; 16 requests. `meridian-agy-opencode-NjAsOQ`. |
| Native Electron 44.3.0 app | Nine existing flows plus new capability disclosure and separate disabled-while-running native settings. Both actual subscription routes, requests/quotas/tray, standalone restart and owned shutdown. `meridian-agy-desktop-1qiLRK`, nested `meridian-agy-e2e-b1n5y8`. |

Artifacts are in the local OS temporary directory; they are not committed.
The native browser gate used installed Chrome DevTools MCP **1.9.0** through
`MERIDIAN_AGY_BROWSER_MCP_PATH`, with headless isolated Chrome. It did not reuse
personal Chrome state. Media used local Poppler, ffmpeg/ffprobe, whisper.cpp 1.9.4,
a local ggml-base model and Python 3.11 with ReportLab/Pillow. These gates consume
the signed-in subscription; they do not use an API-key/SDK fallback.

The new Windows transport CI initially failed because its test harness applied
C-runtime argument escaping to a `cmd.exe` command string, passing literal
backslash-quoted executable names. The harness now supplies the outer `/s /c`
quotes and `windowsVerbatimArguments`; the hook command itself is unchanged.
Authenticated Windows CLI behavior is still unverified.

Retained failures explain the changes rather than disappearing behind reruns:

- `meridian-agy-expansion-j54zOe`: direct native calls arrived serially. Added an
  explicit atomic `meridian_parallel` MCP tool; the succeeding gate requires a
  two-call response. `xgKAm5` failed a test assertion that searched raw SSE for
  contiguous text; the gate now assembles deltas before comparing receipts.
- `meridian-agy-media-5v527G`: fixture setup selected a Python without ReportLab,
  before a model call. `E2E_PYTHON` selects the fixture interpreter explicitly.
- `meridian-agy-native-tools-9EnS8A`: native browsing reached Chrome DevTools but
  default personal Chrome had no DevToolsActivePort. A workspace MCP override
  with isolated Chrome passed (`20e2YO`), then the actual adapter implementation
  passed in `CnTWSG` and `XMQrEz`. Earlier native probes also established the
  actual child MCP tool names and that completed invocation events use the
  `subagent` category; the policy and telemetry parser were corrected accordingly.
- `meridian-agy-pi-ewtigM`: an old assertion treated all retained processes as
  abandoned tools. Health now distinguishes idle, active and pending-tool work;
  the Pi gate requires zero active/pending work while allowing warm conversations.

Collaborative-browser inspection at 1280px and 390px found a missing closing
brace in shared `profileBarCss` from the integrated main change `dacc1b1b`.
It incorrectly nested all following page styles. The brace is restored; actual
browser checks confirm the provider grid, foreground color, filter, expanded
capability details and no horizontal overflow at either width. The macOS native
renderer uses its own shared style assembly. A painted-settings/capabilities
check (`meridian-agy-desktop-FSEVET`, no model calls) also exposed inherited
desktop definition-list styling; the shared capability section now overrides
that layout so descriptions stay below their labels. The corrected native UI
passed and was visually inspected in `meridian-agy-desktop-eZy7f8`.
Local validation passed 4,627 tests across 15 isolated groups, typecheck, server
build and desktop build; the final presentation adjustment also passed all six
provider presentation tests.

This evidence establishes the listed flows. It does not establish authenticated
Linux/Windows support, native PDF/audio/video semantics, exact token counts,
signed reasoning, arbitrary OpenAI clients, provider-independent Claude SDK
plugins, or durable native restoration after restart. The native cancellation
gate observes the owned CLI lifecycle, not a proof about undocumented remote
provider work cancellation. Preserve the earlier unclassified health failure
above; these newer successes do not identify its cause.

### Completed-answer transport-loss gate

```sh
E2E_AGY_LOST_ANSWER=1 E2E_CLIENT=pi node scripts/e2e-antigravity-client-extensions.mjs
E2E_AGY_LOST_ANSWER=1 E2E_CLIENT=opencode node scripts/e2e-antigravity-client-extensions.mjs
```

Unlike the interrupted-continuation gate, this relay consumes the entire upstream
answer through `message_stop`, then closes the connection without delivering it.
Both clients must automatically retry and receive a response marked
`x-meridian-response-replayed: true` with identical message ID, text, stop fields
and usage. The client action audit must still contain one execution; every HTTP
error fails the gate. The saved-answer path returns before CLI selection and
usage accounting; direct tests also disable CLI preflight during restart recovery
and require no repeated response hooks or usage records.

**Verified 2026-09-19:** actual macOS arm64, Node 22.22.3, agy 1.2.7,
Gemini 3.8 Flash Low, Pi 0.72.1 and OpenCode 1.18.31. Pi artifact
`meridian-agy-pi-extensions-Q7EbtX` passed eight checks / 15 requests; OpenCode
`meridian-agy-opencode-extensions-PLXAET` passed eight / 13. Both recorded zero
HTTP errors and exited successfully after owned-process cleanup. Pi encountered
a natural first-attempt configuration timeout (21,014 ms including force-kill
join, SIGKILL, zero output bytes); the existing bounded read-only retry recovered
it. This does not establish the underlying agy stall's cause.

Initial direct restart checks passed assertions but logged `Workspace retention
failed: Antigravity state is closed`. Exited runs were removed from admission maps
before asynchronous cleanup finished, allowing shutdown to close SQLite early.
Runtime shutdown now also joins those cleanup promises. Corrected direct tests
run without that warning; the subsequent OpenCode gate used the rebuilt cleanup
fix. New regression coverage includes exact identity/credential isolation,
JSON/SSE and Unicode reconstruction, count/byte/expiry bounds, durable restart,
no duplicate hooks/usage, state-close ordering and OpenAI `store: false` exclusion.
The final local suite passed 4,693 tests with zero failures across 15 isolated
groups; typecheck and the Node server build passed.

This gate covers saved terminal text answers to Anthropic tool-result turns.
Responses issuing another tool call, native browser/subagent grants, ordinary
prompt retries and expired/evicted/oversized snapshots remain outside this path.

### Identified tool-call delivery recovery

```sh
E2E_AGY_LOST_TOOL=1 E2E_CLIENT=pi node scripts/e2e-antigravity-client-extensions.mjs
E2E_AGY_LOST_TOOL=1 E2E_CLIENT=opencode node scripts/e2e-antigravity-client-extensions.mjs
```

This mode loads the repository's actual provider-scoped retry extension/plugin,
consumes a complete tool-call response at the relay, and drops it before delivery.
It requires a client-supplied identity, automatic retry through the saved-response
header, unchanged request/message/tool IDs, one approved client execution, and
zero HTTP errors. It continues the ordinary denial, questions, dynamic Pi tool and
delayed-approval checks. The bridge uses only the official subscription CLI.

**Verified 2026-09-19:** macOS arm64, Node 22.22.3, agy 1.2.7, Gemini 3.8
Flash Low. Pi 0.72.1 artifact `meridian-agy-pi-extensions-Hudt9x` passed seven
checks / 15 requests. OpenCode 1.18.31 artifact
`meridian-agy-opencode-extensions-wzsnMB` passed seven / 13. Both recorded zero
HTTP errors. A subsequent Pi run against the updated build,
`meridian-agy-pi-extensions-OuGSHW`, also passed seven checks / 15 requests with
zero HTTP errors; one 20,144 ms first-attempt configuration timeout recovered.
The earlier Pi run encountered two first-attempt configuration timeouts, each
recovered by the bounded official read-only retry (21,015 ms/SIGKILL/zero bytes;
20,098 ms/exit 1/244 bytes). No configuration contents were retained in diagnostics.

Retained OpenCode failure `meridian-agy-opencode-extensions-6NiiC4`: the first
plugin generated a random ID in `chat.headers`. OpenCode invoked that hook again
on retry, so it generated a second model answer rather than retrieving the saved
one. Ordinary client checks passed, but the mandatory saved-response assertion
failed. The correction reads the active assistant-message identity from OpenCode's
public session API, skips missing/ambiguous steps, and changes IDs for subsequent
assistant steps. The corrected gate proves that exact failure is fixed. Source
references: [public plugin hooks](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/plugin/src/index.ts),
[assistant creation before processing](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/session/prompt.ts),
and [processor retry lifecycle](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/session/processor.ts).

Direct regression coverage includes partial SSE delivery followed by owner death,
parallel-batch replay, persisted tool responses after restart without CLI access,
consumed-result rejection, identity conflicts, concurrent coalescing and waiter
cancellation/bounds, shared snapshot limits, Unicode argument reconstruction,
native-grant refusal and both real plugin entrypoints. Existing completed-answer
snapshots remain readable. The live gate establishes recovery before downstream
response delivery; it does not establish automatic client retry after partial
stream delivery or exactly-once actions by arbitrary custom GUIs.

An additional `E2E_AGY_CANCEL_TOOL=1` mode cancels the upstream stream after a
tool block arrives while a deliberately delayed telemetry observer is active,
then drops downstream delivery. This exercises CLI cancellation/join before
returning a saved batch and subsequent completed-result recovery. The observer's
expected cancellation diagnostic is retained. The normal context-switch telemetry
assertion only applies without this deliberate owner termination.

A direct regression first reproduced the cleanup race: an exact retry returned
while the cancelled CLI was still alive when cancellation arrived during telemetry.
Tracking cancellation independently of the otherwise successful response status
makes identified retries wait for `run.settled`; the regression now passes.
Initial cancellation-gate artifact `meridian-agy-opencode-extensions-5FenCH`
completed the action/result, denial, question and delayed-approval checks, then
failed a harness assertion expecting `client-context-replay` from the intentionally
terminated owner. That assertion remains mandatory in the normal gate and is
excluded only in cancellation mode, which still requires exact saved-response
identity, one execution and zero HTTP errors. The corrected OpenCode cancellation
gate, `meridian-agy-opencode-extensions-Unschd`, passed eight checks / 13 requests,
including exact saved-call recovery and zero HTTP errors. The matching Pi
cancellation gate, `meridian-agy-pi-extensions-A9s75q`, passed eight checks / 15
requests with zero HTTP errors. Both used the rebuilt cancellation-join fix. The final local suite passed 4,706
tests with zero failures across 15 isolated groups; typecheck and Node build passed.

## Client-visible partial tool response recovery

```sh
E2E_AGY_LOST_TOOL=1 E2E_AGY_PARTIAL_TOOL=1 E2E_CLIENT=pi node scripts/e2e-antigravity-client-extensions.mjs
```

This distinct fault sends the complete tool blocks to the actual client, waits
250 ms, records the execution audit, and severs delivery before `message_delta`
and `message_stop`. It enables Pi's ordinary automatic retry (two attempts),
loads the example retry extension, and requires identical saved request/message/
tool IDs, zero executions before disconnect, one execution after approval, and
zero HTTP errors. It also runs denial, questions/cancellation, dynamic tools and
delayed approval. Do not combine it with the upstream cancellation flag.

**Verified 2026-09-19:** macOS arm64, Node 22.22.3, `agy` 1.2.7,
`gemini-3.8-flash-low`, Pi 0.72.1. Initial artifact
`meridian-agy-pi-extensions-LaMWHl` passed seven existing checks/15 requests,
with zero executions before disconnect. Final gate artifact
`meridian-agy-pi-extensions-9UDOi4` passed all eight checks / 15 requests,
including the explicit zero-execution assertion, with zero HTTP errors.
The extension now retains a request
hash and ID across an exact failed-turn retry; new prompts, session operations,
changed requests and successful/aborted turns clear it.

**Retained failure:** OpenCode 1.18.31 artifact
`meridian-agy-opencode-extensions-LMfDyw` executed the approved receipt once before
the disconnect. Its fixture plugin then changed system instructions from awaiting
a receipt to having observed one; the next request reused the active assistant ID
with those changed instructions. Meridian correctly returned 409 (four observed
attempts), and the client turn failed. The audit and public client session showed
the completed action. That pre-buffer run is not a passing OpenCode recovery gate. Changing the
request ID or weakening fingerprint checks would risk repeating the action.
The corrected OpenCode integration buffers delivery in its public provider fetch
configuration before the client can execute a tool. Initial passing artifact
`meridian-agy-opencode-extensions-PUmuHx` passed eight checks / 13 requests,
including zero executions before disconnect, saved-response identity, approval,
denial, questions and delayed approval, with zero HTTP errors. It uses the same
fault that failed above; no fingerprint or permission checks were relaxed.
The final implementation adds cancellation, a five-minute deadline and a 4 MiB
buffer cap. Final artifact `meridian-agy-opencode-extensions-4poBIb`
passed all eight checks / 13 requests with zero HTTP errors and zero executions
before disconnect on the final implementation (OpenCode 1.18.31, agy 1.2.7,
Gemini 3.8 Flash low, macOS arm64, Node 22.22.3).
Focused tests cover withheld delivery, broken/truncated streams,
oversize cancellation, caller abort, and HTTP/nonstreaming pass-through.

## Quick Start

```bash
# 1. Build and start the proxy
npm run build
CLAUDE_PROXY_PORT=3456 bun run ./bin/cli.ts &

# 2. Wait for ready
curl -s http://127.0.0.1:3456/health | jq .status   # → "healthy"

# 3. Run tests (pick a section below)
# 4. Kill proxy when done
kill $(lsof -ti :3456)
```

### Error telemetry and SDK billing refusals (#836 / #829)

```bash
bun scripts/e2e-error-telemetry.mjs
```

The real CLI and SDK call a local Anthropic API fixture that refuses billing.
Its normalized `Credit balance is too low` error must classify as a billing
refusal. Pinned requests fail with the correct account/model telemetry in both
response modes. Unpinned priority requests must fail over to real Claude Max,
return a visible recovery receipt, and record the refusing and serving accounts
under the same request id, in both modes. No SDK query is mocked.

Each case uses a fresh proxy instance so a preceding case's expected account
cooldown cannot skip the refusal being tested. Configuration, session metadata
and working directory are disposable; Claude Max retains its normal authentication.
The local API uses a dummy key. `E2E_MERIDIAN_ROOT` selects source from another
checkout for before/after comparisons; `--failover-only` selects one failure case.
This verifies actual SDK refusal handling and live recovery, not two separate
paid accounts. Run the full priority-routing suite and all four E41 modes to
retain the barrier against failover after real content, tools or structured output.

### Late idle deadlines after a proxy freeze (#1222)

Run `scripts/e2e-late-idle-sockets.mjs` with Bun and Node (Node 22 requires
`--experimental-strip-types`). Its separate writer continues while the guarded
consumer freezes; active, silent, ping-only and on-time controls are asserted.
Set `E2E_IDLE_GUARD_MODULE` to an unchanged baseline guard and pass
`--expect-baseline` to reproduce rejection of queued progress.

After build, run `scripts/e2e-late-idle-client.mjs` with
`E2E_PROFILE_CLAUDE_DIR` naming an owned native credential directory,
`E2E_PLUGIN_PATH` naming independently installed scrub, and
`E2E_OPENCODE_BIN` selecting actual OpenCode. It uses Opus 5.5 by default and
freezes only the proxy during a sustained actual SDK answer after tool-result
resume. The native Claude subprocess remains running. The fixed flow must
observe a production late-deadline resumed verdict, zero stalls, tool receipt,
continuation, served-model confirmation and consistent credential affinity.
Use `E2E_PROXY_MODULE` for a built unchanged baseline with `--expect-baseline`;
it must record an actual late false stall. Run on the implicated Linux runtime
and include all four E41 modes. Retain sanitized assertions rather than raw
client transcripts or OAuth values. See the [evidence record](docs/maintenance/evidence/1222-late-idle-deadline.md).

### Consecutive idle stalls (#868)

```bash
npm run build
E2E_OPENCODE_BIN=/absolute/path/to/opencode bun scripts/e2e-idle-stall-clients.mjs --v1
E2E_OPENCODE_BIN=/absolute/path/to/opencode2 bun scripts/e2e-idle-stall-clients.mjs
```

Use V1 1.18.11 or V2 beta18314/beta18866. The gate isolates client HOME,
configuration and working directory while retaining the proxy's Claude Max
authentication. It starts actual SDK queries, waits for their startup events,
then withholds iterator output to exercise the real eight-second idle guard.
This is explicit output-stall fault injection, not a naturally reproduced
provider outage. Each timed-out query must close.

Require three identical stalled SDK attempts. V2 beta18866 must stop on the third terminal
SSE error; V1 must receive HTTP400 on its fourth request without another SDK
query. V2 beta18314 already stops at the first upstream timeout; its separate
compatibility control asserts that behavior, not the three-attempt ceiling.
Remove the fault and send a changed prompt in the same client session:
the real model must return the recovery receipt. An optional E2E_MERIDIAN_ROOT
selects a separately built checkout for before/after comparisons.

The terminal pause is one configured idle window, with a 60-second minimum.
Rejected requests do not extend it; changed requests and completed turns reset
the streak. Pure tests cover expiry without waiting, and HTTP integration tests
cover both response modes, changed models, recovery and unrelated sessions.
Run all four live E41 modes alongside this gate to check ordinary tool-result
continuation and cache reuse.

### Long tool inputs and the idle guard

```bash
E2E_PROFILE_CLAUDE_DIR=/absolute/owned/claude-config bun scripts/e2e-tool-input-streaming.mjs
```

The harness drives the bundled Claude Code through the Agent SDK with the
options `buildQueryOptions` produces for a streaming passthrough turn with one
client `write` tool, and asks Opus 5.5 for a 600-line file (`E2E_MODEL`,
`E2E_LINES`). Two arms run concurrently: as built, and the same options without
`CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING`. It prints the longest gap
between non-ping stream events inside the write's `tool_use` block for each
arm, with the SDK, CLI and served-model versions. Both arms must end at the
tool call with at least 20,000 characters of input, and the as-built arm must
have no gap over 15 s (`E2E_MAX_GAP_MS`). On an unchanged checkout both arms
send the same request; `--expect-baseline` asserts a silence of at least 60 s
there instead. The gap without the variable is reported, not asserted: whether
the API streams without it is Anthropic's setting and can change.

This is direct SDK evidence for the request Meridian builds, not the actual
OpenCode flow. For that, run the plugin preflight above and a turn whose
`write` generates for longer than `MERIDIAN_UPSTREAM_IDLE_MS`. Each arm leaves
one SDK transcript in the owned configuration directory, as any session does.
Raw model output is never printed.

### Capped passthrough turns (#926)

```bash
for cap_case in partial empty thinking unhandled retry retry-resume pinned; do
  bun scripts/e2e-capped-turns.mjs "--case=$cap_case" || exit 1
  bun scripts/e2e-capped-turns.mjs "--case=$cap_case" --stream || exit 1
done
```

These controls use the real SDK and CLI against a local Anthropic API fixture.
An unknown synthetic tool makes the CLI return an actual `error_max_turns`
without executing a tool. Explicit withholding of SDK events reproduces partial
or silent delivery; this is fault injection, not a naturally reproduced live-model
incident. Partial prose must truncate; empty output, thinking alone and unhandled
calls must fail. A silent turn may retry once, except with an operator-pinned cap.

Fresh and resumed retries must use distinct targets, retire the failed target,
publish the successful target, and deliver exactly one tool call. Its real client
result must reach a checkpoint follow-up. Supported SDK `getSessionMessages`
inspection verifies source immutability and absence of the refused attempt in the
successful history. The fixture identifies each CLI query separately because a
hidden drain can overlap a follow-up; auxiliary CLI requests are excluded.
Run all four live Claude Max E41 modes alongside these controls, plus the #925
`--fixture --stream --drop-stop` control when changing stream recovery.

The explicit CLI-refusal control uses a declared client tool whose **bare**
name is emitted by a local Anthropic response fixture. The real CLI rejects
that name before PreToolUse; Meridian must complete the Pi streaming handoff
and accept a subsequent tool-result request with `tools` omitted, using a fresh
SDK session and only the tool set from that recovered turn:

```bash
bun scripts/e2e-capped-turns.mjs --case=client-refusal --stream
bun scripts/e2e-capped-turns.mjs --case=client-refusal --stream --headerless
bun scripts/e2e-capped-turns.mjs --case=client-refusal --stream --deferred
```

The third command adds a deferred client tool, so the turn budget is 4 rather
than 1 (the OpenCode shape: its ~100 tools are auto-deferred). The fixture keeps
answering with the bare name, plus one retry under the registered name that the
hook drops as the hidden digest, until the real CLI reports `error_max_turns`.
The client must still receive one clean `tool_use` handoff, not
`Reached maximum number of turns (4)`.

The second command omits Pi's optional session-affinity header and metadata
identity, exercising the default fingerprint-scoped, one-shot result handoff
without resuming another anonymous SDK session. Both commands use real CLI/SDK
dispatch with a fixture upstream, not a claim that the real Claude model chose
a bare name. Keep the affected-model Pi live gate alongside them when accepting
passthrough changes.

`--undeclared=<name>` makes the fixture emit a name the client never declared
(#1364), on an OpenCode-keyed request. The CLI rejects it the same way; the
client must receive that exact name as a `tool_use` handoff, and its error
result must reach a fresh SDK session on the follow-up:

```bash
bun scripts/e2e-capped-turns.mjs --case=client-refusal --stream --undeclared=bash_placeholder
bun scripts/e2e-capped-turns.mjs --case=client-refusal --stream --undeclared=mcp:oc__bash
bun scripts/e2e-capped-turns.mjs --case=client-refusal --stream --undeclared=bash_placeholder --deferred
```

On unchanged `431ec201` all three end in an SSE `Reached maximum number of
turns` error. A built-in name such as `Bash` still does: Claude Code 2.1.296
appends an explanation to that refusal, which is not recognized as a rejection.

The unparseable-arguments control covers a Pi failure seen with fine-grained
tool streaming on: an edit call ended in `Reached maximum number of turns (1)`.
The fixture streams a registered-name call whose arguments hold a raw TAB
inside a JSON string. The real CLI rejects it before PreToolUse with
`InputValidationError: … could not be parsed as JSON`. Meridian must deliver
the complete call as strict JSON with `stop_reason: tool_use`. It must evict
the rejected SDK session and replay the client's result into a fresh one:

```bash
bun scripts/e2e-capped-turns.mjs --case=unparsed-input --stream
bun scripts/e2e-capped-turns.mjs --case=unparsed-input --stream --headerless
bun scripts/e2e-capped-turns.mjs --case=unparsed-input --stream --deferred
```

The actual-client control runs real Pi against the same kind of fixture. Pi
must apply the rejected edit to a TAB-indented file and finish the follow-up
turn. `--expect-baseline` asserts the unfixed failure: no edit, and Pi exits
on `Reached maximum number of turns (1)`:

```bash
bun scripts/e2e-pi-unparsed-tool-input.mjs
bun scripts/e2e-pi-unparsed-tool-input.mjs --expect-baseline   # without the fix
```

**Verified 2026-10-12:** macOS arm64, Bun 1.3.14, Agent SDK 0.2.141, Claude
Code 2.1.296, Pi 1.1.0. With the fix, all four commands pass. Without it
(base b68710f), the three capped-turn commands end in an SSE `api_error`
frame (`(4)` with `--deferred`), and only `--expect-baseline` passes. The 17
other capped-turn and client-refusal commands above still pass. In three live
Pi runs with Claude Opus 5.5, the model did not emit a raw TAB. The fixture is
the only reproduction.


For the affected model and Pi adapter on Linux, also run the live
multi-turn control (real Claude Team account, not the fixture upstream):

```bash
PROBE_ADAPTER=pi PROBE_MODEL=claude-opus-5-5 PROBE_PARALLEL=1 bun scripts/e2e-passthrough-turns.mjs --stream
```

This verifies Pi tool execution and continuation on the real model; the
CLI-refusal fixture above separately forces the otherwise nondeterministic
bare-name dispatch error.

### Passthrough argument repair (#925)

```bash
bun scripts/e2e-tool-input-repair.mjs --fixture
bun scripts/e2e-tool-input-repair.mjs --fixture --stream
bun scripts/e2e-tool-input-repair.mjs --fixture --stream --drop-stop
bun scripts/e2e-tool-input-repair.mjs
bun scripts/e2e-tool-input-repair.mjs --stream
```

The deterministic fixture runs the real CLI and SDK against a local Anthropic
API response containing stringified tool arguments. It verifies repaired client
arguments in both modes, a real client tool result reaching the resumed CLI,
checkpoint forking, the exact follow-up receipt, and unchanged source history
through supported SDK inspection. It uses a dummy local API key and does not
contact a model service. The two runs without `--fixture` use Claude Max and
validate compatibility with real model output. Their `repairExercised` flag
distinguishes actual string repair from already-typed model calls.
The `--drop-stop` fault injection withholds one SDK tool-block stop while the
real CLI and hook continue, proving recovery flushes buffered arguments before
closing the block and preserves the subsequent checkpoint continuation.

Required/optional advertised MCP schemas and malformed numeric inputs have
automated protocol/unit coverage. Streamed arguments with repairable declared
types are buffered until their block completes; text and string-only tool
arguments retain normal streaming. Run all four E41 modes after changes here.

### Profile-switch retirement admission (#923)

```bash
bun scripts/e2e-retirement-admission.mjs
bun scripts/e2e-retirement-admission.mjs --stream
```

With a two-slot pending budget and a long retirement quarantine, seed two real
sessions, switch profiles through HTTP, drop the old mappings, sweep GC and
require a fresh request and its follow-up to answer correctly. The switch itself
deliberately retains session mappings (`6ecfbaa7`): their keys are already
profile-scoped, so the gate unpins them explicitly rather than assuming the
switch did, which is what cache eviction and a proxy restart do in production. Supported SDK history inspection verifies both
old histories remain unchanged and the new mapping contains the expected token.
Both profile aliases use the existing authentication; this does not validate two
distinct billing accounts. Meridian state and SDK working directory are isolated.
The one-slot configuration retains its existing behavior; reserving its only slot
would disable passive cleanup. At limit two, passive retirement can pause while a
publication is in flight, then resume after it completes. Capacity and cleanup
progress are covered by the lifecycle tests.

### Concurrent retirement admission (#1174)

```bash
bun scripts/e2e-retirement-concurrent-admission.mjs
bun scripts/e2e-retirement-concurrent-admission.mjs --stream
```

The gate above is sequential and cannot reach the refusal this one covers: a turn
holds its prepared publication slot across its whole SDK call, so the backlog only
saturates when later turns arrive while an earlier one is still in the model. With
a three-slot budget and a long quarantine, seed three real sessions, drop their
mappings so the sweep parks two genuinely unpinned transcripts at the passive
bound, then issue three concurrent real turns.

Require zero refusals, each turn's own token in its own transcript and no other
turn's token in it, one durable mapping per session, a pending count never above
the budget, every parked transcript still tracked after the sweep, correct
follow-up answers on each session and unchanged seeded histories. A refusal is
reported with its response body rather than thrown, so the `overloaded_error`
backlog message is recorded as evidence. Run both modes after any change to
retirement admission or the pending budget.

### Fresh replay with completed tool calls (#888 / #858)

```bash
bun scripts/e2e-replay-tool-history.mjs
bun scripts/e2e-replay-tool-history.mjs --stream
bun scripts/e2e-replay-tool-history.mjs --image
bun scripts/e2e-replay-tool-history.mjs --image --stream
```

This isolated real-SDK gate forces each round through a fresh replay. It expects
exactly one price lookup, an answer containing the exact returned price and
unique confirmation code, and (with `--image`) correct identification of the
image color. Supported `getSessionMessages` inspection verifies that completed
call identities and arguments, result payloads, and images survive, and no
unpaired native `tool_result` blocks enter a fresh SDK session. Fresh SDK queries
accept user input only, so completed assistant calls are explicit replay context;
native result wrappers remain reserved for real SDK tool checkpoints. A fresh
multimodal replay is delivered in one SDK input so generation cannot begin
before the final result arrives.

Run these four modes with both the default Haiku and `E2E_MODEL=sonnet`.
Also run `E2E_MODEL=sonnet bun scripts/e2e-replay-tool-history.mjs --image --no-preset`
to verify the Claude Code preset remains optional. Meridian
state is isolated in a temporary directory while the existing SDK auth is kept.
Also run all four E41 modes to validate normal checkpoint resumes after changes.

### Implicit SDK file mentions in passthrough

```bash
bun scripts/e2e-implicit-attachments.mjs --run
# Negative control: must fail on the passthrough canary assertion.
bun scripts/e2e-implicit-attachments.mjs --run --regression-control
```

This credential-free probe runs the installed Claude executable against an
ephemeral loopback Anthropic fixture. Isolated `app` and `config` directories
contain random filename canaries. Native SDK mode expands Ruby `@app`/`@config`
into directory attachments; passthrough must preserve the original source while
keeping those canaries out of the captured model request. Fresh, resumed and
forked turns are covered, along with exact image/document data preservation and
an explicit inherited environment override. It cleans up its SDK home and fixture directories.

Passthrough sets the internal CLI switch `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` to
prevent implicit SDK context enrichment, including automatic file mentions and
MCP resource attachments. Explicit client media is unaffected; native SDK mode
keeps its existing behavior. See [configuration](docs/configuration.md) for
`MERIDIAN_SUPPRESS_IMPLICIT_ATTACHMENTS=0` and inherited CLI override semantics.
Existing attachments already stored in resumed history are not removed.
Re-run this probe when updating Claude Code, since the switch is internal.

### Pi concurrent callers (#870 / #922)

```bash
bun scripts/e2e-pi-concurrent-replay.mjs
bun scripts/e2e-pi-concurrent-replay.mjs --stream
# Install Oh My Pi in a disposable directory; point at the package directory.
E2E_OMP_PACKAGE=/path/to/node_modules/@oh-my-pi/pi-coding-agent bun scripts/e2e-omp-concurrent-client.mjs
E2E_OMP_PACKAGE=/path/to/node_modules/@oh-my-pi/pi-coding-agent bun scripts/e2e-omp-concurrent-client.mjs --main-first
```

The first fixture controls queue admission while using real SDK responses. Both
main-first and side-first orders must answer from their own request bodies,
preserve source histories through the supported SDK API, and keep the next main
turn correct. The last completed branch owns the mapping; following a side call
can require another fresh replay.

The second fixture uses Oh My Pi's actual session and title-generation APIs
(validated with 18.0.3), provider serialization and read/write tools. It forces
the main/title overlap using their real shared session metadata, then verifies
that the title parses and the client copies a random fixture value through its
tool loop. It does not mock client or model responses or exercise the terminal
UI. Both fixtures isolate Meridian state and work only in temporary directories.

### Update check consent

The registry check behind `build.latest` and the header's **update available**
badge is off until `checkForUpdates` is set. A loopback stand-in registry that
counts requests proves "off" as zero rather than as silence:

```bash
BASE=/tmp/meridian-e2e-update; rm -rf $BASE; mkdir -p $BASE
cat > $BASE/registry.mjs <<'EOF'
let hits = 0
Bun.serve({ port: 3472, hostname: "127.0.0.1", fetch(req) {
  if (new URL(req.url).pathname === "/_hits") return Response.json({ hits })
  hits++
  return Response.json({ latest: "1.99.0" })
} })
EOF
bun $BASE/registry.mjs &
MERIDIAN_PORT=3471 MERIDIAN_CONFIG_DIR=$BASE/config MERIDIAN_SESSION_DIR=$BASE/sessions \
MERIDIAN_TELEMETRY_DB=$BASE/telemetry.db MERIDIAN_UPDATE_CHECK_PATH=$BASE/update-check.json \
MERIDIAN_UPDATE_CHECK_URL=http://127.0.0.1:3472/dist-tags MERIDIAN_CREDENTIALS_READONLY=1 \
  node dist/cli.js > $BASE/proxy.log 2>&1 &
until curl -sf http://127.0.0.1:3471/health >/dev/null; do sleep 1; done
S=http://127.0.0.1:3471/settings/api/updates
curl -s http://127.0.0.1:3472/_hits    # {"hits":0}
curl -s -X PUT -H 'Content-Type: application/json' -d '{"checkForUpdates":true}' $S
curl -s http://127.0.0.1:3472/_hits    # {"hits":1}
curl -s -X PUT -H 'Content-Type: application/json' -d '{"checkForUpdates":false}' $S
```

**Pass criteria:**
- No registry request from start until the check is switched on; `$BASE/update-check.json` does not exist.
- Switching on returns `build.latest: "1.99.0"` and `updateAvailable: true` for a 1.x checkout, and writes `"checkForUpdates": true` to `$BASE/config/settings.json`.
- Switching off returns no `build.latest`, and `/health` drops it too.
- In a browser at 375 and 1280 px, the header reads Operational, then the
  version (`v1.77.1 local` for a checkout), then a blue **update available**
  link to the releases page. Clearing the Updates toggle on `/settings` hides
  the link and leaves the version.

## Test Index

| ID | Section | What It Proves | Verified |
|----|---------|----------------|----------|
| E1 | [Basic Request/Response](#e1-basic-requestresponse) | Proxy starts, routes to SDK, returns valid Anthropic response | 2026-03-24 |
| E2 | [Streaming SSE](#e2-streaming-sse) | SSE event format correct, events arrive in order | 2026-03-24 |
| E3 | [Tool Use Loop](#e3-tool-use-loop) | MCP tools (read/write/bash) execute through SDK | 2026-03-24 |
| E4 | [Session Continuation](#e4-session-continuation) | Same session header → `lineage=continuation`, SDK session reused | 2026-03-24 |
| E5 | [Undo with Rollback](#e5-undo-with-rollback) | Shorter/diverged suffix → `lineage=undo`, rollback UUID emitted | 2026-03-24 |
| E6 | [Compaction](#e6-compaction) | Shortened summary head + preserved suffix → fresh replay with the supplied summary; equal-length pruning still resumes | 2026-09-23 |
| E7 | [Diverged Detection](#e7-diverged-detection) | Completely unrelated messages → `lineage=new`, fresh session | 2026-03-24 |
| E8 | [Cross-Proxy Resume](#e8-cross-proxy-resume) | Kill proxy → restart → session resumes from file store | 2026-03-24 |
| E9 | [Fingerprint Fallback](#e9-fingerprint-fallback) | No session header → fingerprint-based session lookup works | 2026-03-24 |
| E10 | [Coding Task (opencode)](#e10-coding-task-via-opencode) | Full round-trip: opencode → proxy → SDK → tool use → file modified | 2026-03-24 |
| E11 | [Telemetry](#e11-telemetry) | Dashboard HTML, `/requests`, `/summary`, `/logs` return data | 2026-03-24 |
| E12 | [Health Check](#e12-health-check) | `/health` returns auth status and mode | 2026-03-24 |
| E13 | [Concurrent Requests](#e13-concurrent-requests) | Parallel requests don't deadlock; active count increments | 2026-03-24 |
| E14 | [Model Routing](#e14-model-routing) | haiku/sonnet/opus model strings map correctly in proxy logs | 2026-03-24 |
| E15 | [Non-Streaming](#e15-non-streaming) | `stream:false` → JSON response with Content-Type, session header | 2026-03-24 |
| E16 | [Error Handling](#e16-error-handling) | Malformed JSON, missing fields, bad endpoints → structured errors | 2026-03-24 |
| E17 | [Passthrough Mode](#e17-passthrough-mode) | `CLAUDE_PROXY_PASSTHROUGH=1` → tool_use forwarded, not executed | 2026-03-24 |
| E18 | [Multimodal Content](#e18-multimodal-content) | Image blocks preserved, structured message path used | 2026-03-24 |
| E19 | [Subagent / Task Tool](#e19-subagent--task-tool) | Task tool agent definitions extracted, request processes correctly | 2026-03-24 |
| E20 | [Env Stripping](#e20-env-stripping) | ANTHROPIC_* vars don't leak to SDK subprocess | 2026-03-24 |
| E21 | [Session Store Pruning](#e21-session-store-pruning) | File store respects count cap, oldest entries evicted | 2026-03-24 |
| D1 | [Droid: Basic Response](#d1-droid-basic-response) | Proxy accepts Droid User-Agent, routes via droid adapter, returns valid response | 2026-03-29 |
| D2 | [Droid: MCP Server Name](#d2-droid-mcp-server-name) | Internal mode: tools use `mcp__droid__` prefix, not `mcp__opencode__` | 2026-03-29 |
| D3 | [Droid: OpenCode Backward Compat](#d3-droid-opencode-backward-compat) | Requests without Droid UA still use opencode adapter | 2026-03-29 |
| D4 | [Droid: CWD from system-reminder](#d4-droid-cwd-from-system-reminder) | Working directory extracted from `<system-reminder>` block | 2026-03-29 |
| D5 | [Droid: Fingerprint Session Resume](#d5-droid-fingerprint-session-resume) | Session continues via fingerprint (no session header needed) | 2026-03-29 |
| D6 | [Droid: Real Binary Basic](#d6-droid-real-binary-basic) | Live `droid exec` → proxy → Claude Max returns correct response | 2026-03-29 |
| D7 | [Droid: Real Binary Tool Use](#d7-droid-real-binary-tool-use) | Internal mode: live `droid exec` reads file via `mcp__droid__read` | 2026-03-29 |
| D8 | [Droid: exec Session Isolation](#d8-droid-exec-session-isolation) | Each `droid exec` call is a fresh session (expected — no history passed) | 2026-03-29 |
| D9 | [Droid: Streaming SSE](#d9-droid-streaming-sse) | SSE stream correct format with Droid User-Agent | 2026-03-29 |
| D10 | [Droid: OpenCode Session Unaffected](#d10-droid-opencode-session-unaffected) | OpenCode header-based session tracking still works alongside Droid | 2026-03-29 |
| C1 | [Crush: Basic Response](#c1-crush-basic-response) | Proxy accepts Charm-Crush/ User-Agent, routes via crush adapter, returns valid response | 2026-03-29 |
| C2 | [Crush: Session Continuation](#c2-crush-session-continuation) | `crush run --continue` resumes via fingerprint; `lineage=continuation` in proxy log | 2026-03-29 |
| C3 | [Crush: Tool Use (Read)](#c3-crush-tool-use-read) | `ls`/`view`/`grep` tool round-trip: Crush executes, sends tool_result, proxy resumes | 2026-03-29 |
| C4 | [Crush: Model Routing](#c4-crush-model-routing) | sonnet-4-6→sonnet[1m], opus-4-6→opus[1m], haiku→haiku for Max users | 2026-03-29 |
| C5 | [Crush: Backward Compat](#c5-crush-backward-compat) | OpenCode and Droid sessions unaffected when Crush requests coexist | 2026-03-29 |
| CL1 | [Cline: Basic Response](#cl1-cline-basic-response) | Proxy accepts Cline requests via anthropicBaseUrl, returns valid response | 2026-03-29 |
| CL2 | [Cline: File Read](#cl2-cline-file-read) | Cline reads a file via tool_use/tool_result passthrough loop | 2026-03-29 |
| CL3 | [Cline: File Write](#cl3-cline-file-write) | Cline writes a file to disk in --yolo mode | 2026-03-29 |
| CL4 | [Cline: Bash Execution](#cl4-cline-bash-execution) | Cline runs bash commands through passthrough | 2026-03-29 |
| CL5 | [Cline: File Edit](#cl5-cline-file-edit) | Cline edits an existing file (bug fix) | 2026-03-29 |
| CL6 | [Cline: Session Continuation](#cl6-cline-session-continuation) | `-T taskId` resumes session; `lineage=continuation` in proxy log | 2026-03-29 |
| CL7 | [Cline: Model Routing](#cl7-cline-model-routing) | sonnet-4-6→sonnet[1m], opus-4-6→opus[1m], haiku→haiku | 2026-03-29 |
| CL8 | [Cline: Multi-Agent Coexistence](#cl8-cline-multi-agent-coexistence) | Cline + Crush + OpenCode on same port simultaneously | 2026-03-29 |
| FC1 | [File Changes: Write (non-stream)](#fc1-file-changes-write-non-stream) | PostToolUse hook tracks write, appends "Files changed" to non-stream response | 2026-03-30 |
| FC2 | [File Changes: Write (stream)](#fc2-file-changes-write-stream) | PostToolUse hook tracks write, emits file change text block in SSE stream | 2026-03-30 |
| FC3 | [File Changes: Edit](#fc3-file-changes-edit) | Edit operations tracked as "edited" in summary | 2026-03-30 |
| FC4 | [File Changes: Read-only (no summary)](#fc4-file-changes-read-only-no-summary) | Read-only operations produce no "Files changed" section | 2026-03-30 |
| FC5 | [File Changes: Multiple ops](#fc5-file-changes-multiple-ops) | Multiple writes + edits listed in a single summary | 2026-03-30 |
| FC6 | [File Changes: Multiple ops (stream)](#fc6-file-changes-multiple-ops-stream) | Multiple file changes emitted as a text block in SSE stream | 2026-03-30 |
| E22 | [OAuth Token Refresh](#e22-oauth-token-refresh) | Expired access token auto-refreshed inline; request succeeds without manual `claude login` | 2026-04-02 |
| E23 | [Subagent Model Selection](#e23-subagent-model-selection) | `x-opencode-agent-mode: subagent` header selects base model; primary gets 1M; proxy log shows `agent=subagent` | 2026-04-02 |
| E24 | [Default Non-Streaming](#e24-default-non-streaming) | Omitting `stream` field returns JSON (not SSE), matching Anthropic API spec | - |
| E25 | [OpenAI Compat: Non-Streaming](#e25-openai-compat-non-streaming) | `/v1/chat/completions` returns valid OpenAI completion shape | - |
| E26 | [OpenAI Compat: Streaming](#e26-openai-compat-streaming) | `/v1/chat/completions` with `stream: true` returns OpenAI SSE chunks | - |
| E27 | [OpenAI Compat: Models](#e27-openai-compat-models) | `GET /v1/models` returns Claude model list in OpenAI format | - |
| E28 | [SDK Param Passthrough](#e28-sdk-param-passthrough) | Live proxy accepts effort/thinking/task_budget/beta fields without breaking responses | 2026-04-03 |
| E29 | [Context Usage Endpoint](#e29-context-usage-endpoint) | `/v1/sessions/:claudeSessionId/context-usage` returns live token usage for a completed request | 2026-04-03 |
| E30 | [Context Usage via Fingerprint + Restart](#e30-context-usage-via-fingerprint--restart) | Context usage lookup works for headerless sessions and survives proxy restart via shared store | 2026-04-03 |
| E32 | [Tool-use leak (#416) — opencode + opus-4-7](#e32-tool-use-leak-416--opencode--opus-4-7) | Multi-turn opencode rehydration with prior tool_use blocks does not cause opus-4-7 to emit `[Tool Use:` / `H:` / `Human:` text in its response | 2026-04-26 |
| E33 | [OpenAI Compat: system prompt, no preset](#e33-openai-compat-system-prompt-no-preset) | `/v1/chat/completions` honours the client's system prompt without injecting the claude_code preset (openai adapter default) | 2026-06-15 |
| E34 | [Streaming parallel tool calls (#552)](#e34-streaming-parallel-tool-calls-552) | **Automated**: `bun scripts/e2e-stream-parallel.mjs` — real CLI, SSE mode: parallel tool calls stream intact (no dangling `{}` blocks), denies held past generation, fast follow-up resumes. **Run before any release touching the passthrough tool loop** — mocked suites cannot catch CLI dispatch-ordering bugs (two shipped regressions proved it) | 2026-07-15 |
| E35 | [SDK boundary assumptions (#694/#708/#710)](#e35-sdk-boundary-assumptions-694708710) | **Automated**: `bun scripts/e2e-sdk-boundary.mjs` — real SDK: rate-limit reset units land in a sane window, every live content-block type is classified for hashing, resume survives a client dropping thinking blocks, and reports whether the gitStatus block still misstates its provenance. **Run after any `@anthropic-ai/claude-agent-sdk` bump** and before releases touching lineage, rate limits, or the system prompt | 2026-07-29 |
| E36 | [Client detection after an upgrade (#733)](#e36-client-detection-after-an-upgrade-733) | **Automated**: `bun scripts/e2e-client-detection.mjs` — drives each installed client against a local stub, captures its real headers, and asserts the adapter Meridian resolves. **Run after upgrading any client**; costs no tokens | 2026-07-31 |
| E37 | [WebFetch preflight scope (#748)](#e37-webfetch-preflight-scope-748) | **Automated**: `bun scripts/e2e-webfetch-preflight.mjs` — stubbed `claude` + isolated HOME: the toggle reaches the right adapter's `--settings`, and only `cherry` can actually run the built-in WebFetch, so the documented scope is asserted rather than assumed. **Run before releases touching sdkFeatures, query settings, or tool config**; costs no tokens | 2026-08-03 |
| E38 | [Silent turns (#768)](#e38-silent-turns-768) | **Automated**: `bun scripts/e2e-silent-turn.mjs` — real CLI, SSE mode. Asserts four things per attempt: the client got text or a tool call; recovered content sits BEFORE the terminal `message_delta` (content behind it is dropped by a correct client); exactly one `message_delta` per message; and a third turn after a recovery still resumes. Attribution is read from `/telemetry/logs`, not stdout. Pair `MERIDIAN_DEBUG_FORCE_SILENT_TURN=1` against `MERIDIAN_SILENT_TURN_RECOVERY=0` for the before/after. **Run before any release touching the passthrough tool loop, prompt assembly, or session resume** | 2026-08-11 |
| E39 | [OpenCode internal-agent session key (#845)](#e39-opencode-internal-agent-session-key-845) | **Manual**, real OpenCode: its `title` agent runs under the USER'S session id, so the user's first turn used to queue behind it and then get HTTP 400 `session_turn_conflict`. Asserts the first turn succeeds, waits ~0ms on the session lease, and every later request is `lineage=continuation`. **Run after any OpenCode upgrade and before releases touching session keys or the turn coordinator** | 2026-08-19 |
| E40 | [Passthrough digest-turn cap](#e40-passthrough-digest-turn-cap) | **Automated**: `bun scripts/e2e-digest-turn-cap.mjs` — real SDK. Asserts the capped tool turn generates no digest text, costs materially less than uncapped on an identical prompt, still RESUMES at its captured checkpoint, leaves text-only turns returning `success`, and does not truncate parallel tool calls. **Run before any release touching the passthrough tool loop, `maxTurns`, or the early-stop checkpoint** | 2026-08-20 |
| E41 | [Passthrough multi-turn: one call, one answer](#e41-passthrough-multi-turn-one-call-one-answer) | **Automated**: `bun scripts/e2e-passthrough-turns.mjs [--stream]` — real proxy + SDK + Claude Max. Chain and `PROBE_PARALLEL=1` modes assert exact tool-call batching, a distinct durable fork per result round, one real answer per delivered call in the active transcript, and full prompt-cache continuity. **Run all four chain/parallel × stream/non-stream combinations before releases touching passthrough resume or the deny hook** | 2026-08-26 |
| E42 | [OpenCode V2 compatibility](#e42-opencode-v2-compatibility) | **Automated**, exact betas `18314`, `18866`, `19271` and releases `2.0.16`, `2.0.21`, `2.0.31`; Desktop `2.2.0` qualified on Darwin arm64 with Opus 5.5 through an explicit profile-pin boundary. Run the beta package gate with each pinned beta; run `e2e-opencode-v2-stable-live.mjs` with the released binary. The stable gate covers setup, real model requests, title/generate isolation, signed primary turns, resumed session, model-discovery effort variant, tool result, fork isolation, and compaction. Test source and packed npm artifacts. **Run after any V2 plugin/API change; another host version is not a pass** | 2026-10-28 |
| E43 | [Passthrough tools in a namespaced client](#e43-passthrough-tools-in-a-namespaced-client) | **Automated**: `bun scripts/e2e-passthrough-namespaced-tools.mjs [--stream]` — real proxy + SDK. A client tool declared `mcp__oc__read` collides with the namespace Meridian nests client tools under; asserts the call is still dispatched and captured, delivered under the name the client declared, and answered from the client's real result, with an ordinary and a foreign-namespace control alongside. **Run before any release touching passthrough tool registration, the deny hook, or tool-name delivery** | 2026-09-08 |
| E44 | [Tier refusal failover](#e44-tier-refusal-failover) | **Automated**: `bun scripts/e2e-tier-refusal-failover.mjs [--stream]` — local refusal fixture, **real Claude Max fallback**. Asserts the credits-era per-tier banner is recorded 429 on the refusing profile and that a healthy profile actually answers. Catches what unit tests cannot: the shape that arrives carries the upstream status. **Run before releases touching error classification or priority failover** | 2026-09-08 |
| E45 | [Codex auto-defer](#e45-codex-auto-defer) | **Automated**: `bun scripts/e2e-codex-auto-defer.mjs` — real proxy + SDK, 40 Codex-shaped tools. Asserts a Codex request reports no deferral and that `exec_command` is loaded rather than found via ToolSearch. The codex transform inherited OpenCode's core tool names, which match nothing Codex sends, so every tool was deferred. **Run before releases touching the codex transform, auto-defer, or `computePassthroughMaxTurns`** | 2026-09-08 |
| E46 | [Codex namespace and MCP tools](#e46-codex-namespace-and-mcp-tools) | **Automated**: `bun scripts/e2e-codex-namespace-tools.mjs [--stream]` — real proxy + SDK. Codex 0.15x sends MCP servers as `{type:"namespace", tools:[...]}`, which the Responses translator dropped. Asserts namespaced tools reach Claude, calls come back carrying `namespace`, and a `function_call_output` whose output is a content-item ARRAY does not 400. **Run before releases touching the Responses translator or Codex tool handling** | 2026-09-08 |
| E47 | [Codex thread identity](#e47-codex-thread-identity) | **Automated**: `bun scripts/e2e-codex-thread-identity.mjs` — real proxy + SDK. Codex hands a spawned subagent and its compaction the PARENT's `prompt_cache_key`. Asserts a user thread still resumes unchanged, siblings get their own sessions, and the parent still resumes after both. **Run before releases touching Responses session identity, the turn coordinator, or request-source admission** | 2026-09-08 |
| E48 | [Responses developer-note cache](#e48-responses-developer-note-cache) | **Automated**: `bun scripts/e2e-responses-developer-cache.mjs` — real proxy + SDK, A/B. A `developer` item folded into `system` mid-conversation re-wrote the whole cached prefix. Asserts the note's turn re-writes no more than the control's (measured 7.8x pre-fix, 1.2x after). **Run before releases touching Responses prompt assembly or system-block construction** | 2026-09-08 |
| E49 | [max_tokens enforcement](#e49-max_tokens-enforcement) | **Automated**: `bun scripts/e2e-max-tokens.mjs` — real proxy + SDK. Opt-in via `MERIDIAN_ENFORCE_MAX_TOKENS=1`: a tiny cap bounds output and reports `stop_reason: max_tokens` in both modes, a generous cap is untouched, and with the flag unset the cap is ignored exactly as before. **Run before releases touching the SDK call builder, env plumbing, or terminal stop reasons** | 2026-09-08 |
| E50 | [Passthrough MCP namespace](#e50-passthrough-mcp-namespace) | **Automated**: `bun scripts/e2e-passthrough-mcp-namespace.mjs` — real proxy + SDK. Asks the model to state its own tool name, the only place the namespace is visible. A LiteLLM-pinned request must read `mcp__litellm__*`; an OpenCode request must still read `mcp__oc__*`. **Run before releases touching passthrough tool registration or adapter tool config** | 2026-09-08 |
| E51 | [Boot identity](#e51-boot-identity) | **Automated, needs Docker** (skips cleanly without it, costs no tokens): `bun scripts/e2e-boot-identity.mjs`. In an image with no `/etc/machine-id`, asserts startup refuses with an actionable cause and `/health` returns 503 `unhealthy`; with a valid machine-id the same image starts normally. **Run before releases touching startup validation, `/health`, or process incarnation** | 2026-09-08 |
| E52 | [Host identity](#e52-host-identity) | **Automated, needs Docker** (skips cleanly without it, costs no tokens): `bun scripts/e2e-host-id.mjs`. Reproduces the derived `hostId` moving with the pid-namespace inode across `docker restart`, then asserts `MERIDIAN_HOST_ID` makes it stable across namespaces and distinct across hosts sharing a baked machine-id. **Run before releases touching process incarnation or store locking** | 2026-09-08 |
| E53 | [Auto-defer pin](#e53-auto-defer-pin) | **Automated**: `bun scripts/e2e-defer-pin.mjs` — real proxy + SDK, A/B. Two three-turn conversations, one crossing the auto-defer threshold on its last turn. Asserts deferral (and so `maxTurns`) does not flip mid-session and that the suppressed flip is logged. **Run before releases touching auto-defer, tool registration, or prompt assembly** | 2026-09-09 |
| E54 | [Lineage divergence reason](#e54-lineage-divergence-reason) | **Automated**: `bun scripts/e2e-lineage-divergence-reason.mjs` — real proxy + SDK, A/B. Drives a headerless pi tool loop and the same loop with `x-session-affinity`. Asserts no divergence is silent, that the headerless bypass names itself, that the advice is printed once per process, and that the named remedy actually restores resume and prompt-cache reuse. **Run before releases touching lineage classification, the independence guards, or the request log line** | 2026-09-09 |
| E55 | [Gateway-fronted Claude Code](#e55-gateway-fronted-claude-code) | **Automated, needs the `claude` CLI** (skips cleanly without it): `bun scripts/e2e-passthrough-claude-code-session.mjs` — real proxy + SDK, and the REAL Claude Code CLI as the client. Asserts a gateway-fronted Claude Code session keeps the tool-loop exemption it has on a direct connection, that its following turn resumes, and that the CLI's auxiliary requests do not collide with the conversation. **Run before releases touching the independence guards, adapter detection, or passthrough session identity** | 2026-09-09 |
| E56 | [Namespaced tool-round resume](#e56-namespaced-tool-round-resume) | **Automated**: `bun scripts/e2e-passthrough-namespace-resume.mjs` — real proxy + SDK, three adapters. Drives an identical keyed tool loop on `pi`, `passthrough` and `opencode` and asserts every keyed tool round resumes on all of them, so an adapter-specific client-tool namespace cannot silently take the resume checkpoint away. **Run before releases touching the passthrough namespace, the early-stop tracker, or checkpoint storage** | 2026-09-09 |
| E57 | [Letta conversation identity and cache reuse](#e57-letta-conversation-identity-and-cache-reuse) | **Manual**, real Claude Max, two arms without any session header (driver: a probe reproducing Letta Code's wire shape, not the Letta Code binary): the `<system-reminder>` `Conversation ID` makes the second turn `adapter=letta lineage=continuation` and reads the prefix from cache (15,300 of 15,365 prompt tokens reused, 63 written); the control — the same request shape with no reminder, on its own prefix — falls back to `adapter=openai lineage=new` and rewrites the whole prefix every turn. **Run before releases touching the letta adapter, adapter detection, or prompt-cache reuse** | 2026-09-22 |
| E58 | [Headerless OpenAI tool-loop identity](#e58-headerless-openai-tool-loop-identity) | **Automated**: `bun scripts/e2e-tool-loop-identity.mjs` — real proxy + SDK, A/B. Drives a headerless OpenAI `/v1/chat/completions` tool loop with the client's own stable first tool-call id, and a no-tool control. Asserts the derived `tool-loop:<hash>` resumes and every turn from the second reads ≥90% of the previous prompt from cache with only the new-turn delta written, that no round takes the headerless-tool-result bypass, and that the packed control reads nothing and rewrites everything; also observes the `synthesized-session-key` checkpoint rescue. **Run before releases touching OpenAI session identity, the derived tool-loop key, the passthrough early-stop checkpoint, or the headerless-tool-result bypass** | 2026-09-22 |
| E59 | [Node socket activation and idle exit](#e59-node-socket-activation-and-idle-exit) | **Automated, Node on macOS or Linux**: `python3 scripts/e2e-socket-activation.py`; add `--live` for a real Claude Max model turn. Passes a listening fd 3 with matching `LISTEN_PID`, verifies health, resets the idle window with a short model-route request, shows health polls do not reset it, then verifies clean exit and reactivation on the same listener. **Run before releases touching socket activation, CLI port preflight, or idle shutdown** | 2026-09-23 |
| E60 | [Fresh replay tool names](#e60-fresh-replay-tool-names) | **Automated, real SDK and model**: `bun scripts/e2e-replay-tool-names.mjs [--stream]`. Replays twelve completed Pi client `bash` calls on a fresh request, requires the SDK prompt to name the registered `mcp__oc__bash` tool each time, and requires a real new tool call delivered to the client as `bash`. **Run both modes before releases touching fresh replay, passthrough tool aliases, or tool registration** | 2026-09-23 |
| E61 | [SDK nonstreaming fallback delivery](#e61-sdk-nonstreaming-fallback-delivery) | **Automated, real SDK/CLI with a local API fixture**: `bun scripts/e2e-unstreamed-fallback.mjs`. An upstream stream refusal makes Claude Code retry without streaming; the proxy must deliver one complete SSE envelope for text and for a captured client tool call, including when the CLI stops at the one-turn cap. A normal streamed response is the control. **Run before releases touching streaming close, SDK retry behavior, or passthrough tool delivery** | 2026-10-06 |
| E62 | [Legacy single-step tool handoff](#e62-legacy-single-step-tool-handoff) | **Automated, real SDK/CLI with a local API fixture**: `bun scripts/e2e-single-step-abort.mjs --case=repeat`, then `--case=single`. With early stop disabled, require complete client tool blocks, a single terminal `tool_use` envelope, and no error. The normal-completion self-abort regression is separately pinned by the HTTP test because the live fixture does not force that timing. **Run before releases touching single-step abort or captured-tool recovery** | 2026-09-23 |
| E63 | [CLI-rejected client tool handoff](#e63-cli-rejected-client-tool-handoff) | **Automated in Linux CI, real SDK/CLI with a local API fixture**: `bun scripts/e2e-rejected-tool-handoff.mjs --case=rejected`, then `--case=registered`. The model emits bare `read` although the CLI registered `mcp__oc__read`; the client must receive one complete `read` tool handoff and no error. The namespaced call is a normal-dispatch control. **Run before releases touching uncaptured tool recovery or passthrough tool aliases** | 2026-09-23 |
| E64 | [Client compaction summary replay](#e64-client-compaction-summary-replay) | **Automated in Linux CI, real SDK/CLI with a local API fixture**: `bun scripts/e2e-compaction-summary.mjs`, then `--legacy`. A shortened head must send its summary to the model in a fresh session without the removed head; the opt-in control keeps the old resume. **Run before releases touching lineage, compaction, or SDK session replay** | 2026-09-23 |
| E65 | [Historical media attribution on fresh replay](#e65-historical-media-attribution-on-fresh-replay) | **Real SDK/model and Oh My Pi client**: `bun scripts/e2e-replay-media-attribution.mjs [--current-image]` and `E2E_OMP_PACKAGE=/path/to/package bun scripts/e2e-omp-replay-media-attribution.mjs`. A historical image must stay inside replay context and receive a provenance note; a genuine current image remains current. The Oh My Pi gate checks its actual request has prior media and a text-only current turn. **Run before releases touching structured replay or multimodal input** | 2026-09-25 |
| E66 | [Interrupted turn after a settled checkpoint](#e66-interrupted-turn-after-a-settled-checkpoint) | **Automated, real proxy + SDK + Claude Max**: `bun scripts/e2e-checkpoint-interrupted-turn.mjs`. An OpenCode-keyed tool round whose complete result is followed by a partial assistant turn (what a dropped stream leaves) must resume the stored session; a result for an unknown call is the negative control and must still take the fresh replay. **Run before releases touching the passthrough early-stop checkpoint or checkpoint replay** | 2026-09-26 |
| E67 | [OpenCode V2 interrupted tool turn](#e67-opencode-v2-interrupted-tool-turn) | **Actual OpenCode 2.0.16 client and Meridian V2 plugin, real SDK/model**: `E2E_OPENCODE_BIN=/path/to/opencode E2E_PLUGIN_PATH=/path/to/opencode-scrub/dist/index.js bun scripts/e2e-opencode-checkpoint-fault.mjs`. Inject one partial SSE failure after the real client tool call; require the client's exact retry shape and SDK resume, plus a same-session recovery. **Run before releases touching keyed checkpoint recovery** | 2026-09-26 |
| E68 | [OpenCode V2 user-invoked skill](#e68-opencode-v2-user-invoked-skill) | **Actual OpenCode V2 server, real SDK/model**: `E2E_OPENCODE_BIN=/path/to/opencode E2E_PLUGIN_PATH=/path/to/opencode-scrub/dist/index.js bun scripts/e2e-opencode-skill-content.mjs`. A skill invoked with no typed text must reach the SDK prompt inside `<skill_content>` and drive the reply. **Run before releases touching user-text sanitization** | 2026-09-27 |
| E71 | [Claude Code auto-mode classifier isolation](#e71-claude-code-auto-mode-classifier-isolation) | **Automated, needs the `claude` CLI** (skips cleanly without it): `bun scripts/e2e-claude-code-auto-mode.mjs` — real proxy + SDK, the REAL Claude Code CLI in `--permission-mode auto`. Asserts the classifier's side requests are isolated as `independent-request:auxiliary-request` on both the shape and request-class header paths, every later main request continues its session, and nothing collides or is refused. **Run before releases touching the independence guards, the turn lease, or Claude Code detection** | 2026-09-30 |
| E72 | [Claude Code Agent-tool subagent session isolation](#e72-claude-code-agent-tool-subagent-session-isolation) | **Automated, needs the `claude` CLI** (skips cleanly without it): `bun scripts/e2e-claude-code-subagent-session.mjs` — real proxy + SDK, the REAL Claude Code CLI spawning two parallel Agent-tool subagents. Asserts each subagent resumes its own session, the parent keeps resuming across subagent activity, nothing collides, and no flow waits on another's session lease. **Run before releases touching session keys, the turn lease, account routing, or Claude Code detection** | 2026-10-01 |
| E73 | [Unknown thinking display values](#e73-unknown-thinking-display-values) | **Automated**: `bun scripts/e2e-thinking-display-interactive.mjs` — actual Claude Code 2.1.287 TUI in a PTY, real proxy/SDK/bundled subprocess. Requires an answer rendered in the client, live-prompt framing, supported-display controls and joined cleanup. The separate HTTP-shaped gate remains a backend smoke test. **Run before releases touching thinking passthrough or the SDK/CLI version** | 2026-10-01 |
| E79 | [Stopped turn: discarded output resumes, kept output replays](#e79-stopped-turn-discarded-output-resumes-kept-output-replays) | **Automated**: `bun scripts/e2e-client-abort-resume.mjs --fixture [--case=all]` (model-free: real built server under Node, real Claude Code child, scripted upstream; `--case=all` adds real Pi 1.4.0 and OpenCode 2.2.0 with their Meridian integrations) and `E2E_ALLOW_LIVE_MODEL=1 bun scripts/e2e-client-abort-resume.mjs --live`. A client stops a streamed turn after text arrives; the next turn must resume the kept session when the client discards the partial and replay with the partial when it keeps it, including a strict client that waited out the stop. **Run before releases touching client cancellation, interrupted-turn marking or lineage resume** | 2026-11-02 |
| E80 | [Claude Code in-process teammate session isolation](#e80-claude-code-in-process-teammate-session-isolation) | **Automated, needs the `claude` CLI and `tmux`**: `bun scripts/e2e-claude-code-teammate-session.mjs` — real proxy + SDK, the REAL interactive Claude Code CLI (agent teams on) spawning two named teammates. Asserts the teammates' `name@team` agent ids each get their own session key, every teammate and parent turn after the first resumes, nothing collides, and no flow waits on another's session lease. **Run before releases touching session keys or Claude Code detection** | 2026-11-10 |
| E81 | [Abandoned turn lock after a failed release](#e81-abandoned-turn-lock-after-a-failed-release) | **Automated, needs the `claude` CLI, non-root**: `bash scripts/e2e-abandoned-turn-lock.sh` — real proxy + SDK, the REAL Claude Code CLI and model. Makes the turn-lock directory read-only while turn 1 streams so the lock release fails, restores it, then asserts turn 2 continues the conversation promptly and no lock is left. **Run before releases touching the cross-process turn coordinator** | 2026-11-13 |
| E82 | [Torn turn lock after a host crash](#e82-torn-turn-lock-after-a-host-crash) | **Automated, needs the `claude` CLI, Linux**: `bash scripts/e2e-torn-turn-lock.sh` — real proxy + SDK, the REAL Claude Code CLI and model. Leaves the conversation's turn lock as a host crash left it (an `owner.json` of NUL bytes, dated before the current boot) between turn 1 and turn 2, then asserts turn 2 continues promptly and no lock is left. **Run before releases touching the cross-process turn coordinator** | 2026-11-15 |

| P1 | [Profile: List & Auth Status](#p1-profile-list--auth-status) | `/profiles/list` returns profiles with emails, login status, auth timestamps | - |
| P2 | [Profile: Switch via API](#p2-profile-switch-via-api) | `POST /profiles/active` switches profile; health endpoint reflects new email | - |
| P3 | [Profile: Persistence Across Restart](#p3-profile-persistence-across-restart) | Active profile survives proxy restart via settings.json | - |
| P4 | [Profile: Request Routing](#p4-profile-request-routing) | Request on profile A uses different SDK auth than profile B | - |
| P5 | [Profile: Per-Request Header Override](#p5-profile-per-request-header-override) | `x-meridian-profile` header routes single request to non-active profile | - |
| P6 | [Profile: Session Isolation](#p6-profile-session-isolation) | Same messages on different profiles get separate SDK sessions (no cross-contamination) | - |
| P7 | [Profile: Invalid Profile Rejection](#p7-profile-invalid-profile-rejection) | Switching to nonexistent profile returns 400; invalid persisted profile falls back safely | - |
| P8 | [Profile: Settings Persistence](#p8-profile-settings-persistence) | `settings.json` updated on switch; CLI `meridian profile list` reflects state | - |
| P9 | [Profile: Health Reflects Active](#p9-profile-health-reflects-active) | `/health` email changes when active profile changes | - |
| P10 | [Profile: Telemetry Records After Switch](#p10-profile-telemetry-records-after-switch) | Requests on both profiles appear in `/telemetry/requests` | - |
| P11 | [Profile: Browser Login](#p11-profile-browser-login) | **Automated**: `node scripts/e2e-browser-login.mjs` — built server, real Chromium, local stand-in for Anthropic. Another account never replaces a profile's login; a failed redirect finishes on the code page | - |

---

## Conventions

**Model selection.** Tests use `claude-haiku-4-5-20251001` by default — it's the cheapest Claude Max tier and sufficient for verifying proxy behavior. Only use sonnet or opus when the test genuinely requires stronger reasoning (E3, E10: real coding tasks via opencode) or is explicitly testing model routing (E14, C4).

**Proxy log verification.** Most tests check proxy stderr for structured log lines:
```
[PROXY] <uuid> model=<m> stream=<bool> tools=<n> lineage=<type> session=<id|new> active=<n>/<max> msgCount=<n>
```

Extract these with:
```bash
cat /tmp/proxy-e2e.log | strings | grep "\[PROXY\]" | tail -5
```

**Session header.** All curl tests use `x-opencode-session` to control session identity. This is the header the OpenCode adapter reads.

**Diagnostics vs gates.** `scripts/e2e-*.mjs` are gates: they assert and exit non-zero. Real-session gates must inspect history only through supported Agent SDK APIs such as `getSessionMessages()`. Never locate, parse, rewrite, or mutate Claude's private transcript files.

**Cleanup.** Each test section is independent. Kill the proxy and clear the session store between sections if you need isolation:
```bash
kill $(lsof -ti :3456) 2>/dev/null
rm -f ~/.cache/meridian/sessions.json
```

---

## E1: Basic Request/Response

**Verifies:** Proxy accepts Anthropic API format, routes to SDK, returns valid JSON response.

```bash
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-basic-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{"role": "user", "content": "Respond with exactly: E2E_OK"}]
  }'
```

**Pass criteria:**
- Response has `"type": "message"`, `"role": "assistant"`
- Content includes a text block
- `stop_reason` is `"end_turn"`
- Proxy log shows `lineage=new session=new`

---

## E2: Streaming SSE

**Verifies:** SSE event stream has correct format, events arrive in proper order.

```bash
curl -sN http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-stream-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": true,
    "messages": [{"role": "user", "content": "Say hello in one word"}]
  }' | head -30
```

**Pass criteria:**
- First event is `event: message_start` with a `message` object
- At least one `event: content_block_start` with `type: "text"`
- At least one `event: content_block_delta` with `type: "text_delta"`
- Final events include `event: message_stop`
- No `mcp__opencode__*` tool blocks leak through

---

## E3: Tool Use Loop

**Verifies:** SDK MCP tools execute and produce correct results.

```bash
# Setup
echo "CANARY_12345" > /tmp/e2e-canary.txt

# Test via opencode (tools are registered by opencode, not by curl)
cd /tmp && opencode run --model anthropic/claude-sonnet-4-5 --format json \
  "What are the contents of /tmp/e2e-canary.txt?" 2>/dev/null

# Cleanup
rm /tmp/e2e-canary.txt
```

**Pass criteria:**
- Response text includes `CANARY_12345`
- Proxy log shows `tools=76` (or similar — opencode registers its full tool set)

### Variant: Write + Read

```bash
rm -f /tmp/e2e-write-test.txt
cd /tmp && opencode run --model anthropic/claude-sonnet-4-5 --format json \
  "Write 'WRITE_OK' to /tmp/e2e-write-test.txt then read it back and confirm." 2>/dev/null

# Verify on disk
cat /tmp/e2e-write-test.txt   # → WRITE_OK
rm /tmp/e2e-write-test.txt
```

---

## E4: Session Continuation

**Verifies:** Appending messages with the same session header resumes the SDK session.

```bash
# Turn 1: Create session
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-cont-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 100,
    "stream": false,
    "messages": [{"role": "user", "content": "Remember: DELTA_99"}]
  }' > /dev/null

# Turn 2: Continue (prefix preserved, new message appended)
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-cont-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 100,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Remember: DELTA_99"},
      {"role": "assistant", "content": [{"type":"text","text":"Noted: DELTA_99."}]},
      {"role": "user", "content": "What was the code?"}
    ]
  }'
```

**Pass criteria:**
- Turn 2 proxy log: `lineage=continuation session=<8-char-id>` (not `new`)
- Response mentions `DELTA_99`

---

## E5: Undo with Rollback

**Verifies:** When the message suffix changes (user edited/undid), proxy detects undo and emits rollback UUID.

**Automated history-integrity gate (#817):** Run `bun scripts/e2e-undo-gap.mjs`
and `bun scripts/e2e-undo-gap.mjs --stream`. The fixture creates a real SDK
conversation with valid historical assistant UUIDs and publishes its matching
Meridian mapping, representing a persisted session with available rollback
points. Recent proxy forks invalidate older UUIDs, so simply growing a proxy
conversation can mask this bug through the missing-UUID fresh-replay fallback.
The gate proves ordinary undo uses a real fork, shortened history with edited
intermediate turns reaches the SDK and the answer in full, and the source stays
unchanged. A third case removes the adjacent UUID from the stored mapping and
checks that fresh replay preserves facts after an older known checkpoint.
A Pi arm replaces the turn with a separate reminder and question. It verifies
both reach the SDK, the revoked suffix stays out, and the answer contains the
new value. Use `--expect-split-replay` when running this gate on the baseline.
Set `E2E_OMP_BIN` to the installed Oh My Pi executable and `E2E_OMP_PACKAGE`
to its package directory for the actual client arm. Run with the Bun version
required by that client and set `E2E_MODEL=claude-sonnet-5`. The arm branches a
scratch Oh My Pi session, submits the replacement through its Anthropic
provider, and checks that its separate reminder and question arrive unchanged.
Both arms inspect SDK history through `getSessionMessages()` and isolate
Meridian configuration and session storage in a temporary directory.

**Prerequisite:** Run E4 first (builds a 3+ message session with `e2e-cont-001`).

```bash
# Send same prefix but DIFFERENT last message (undo turn 2, ask something else)
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-cont-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 100,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Remember: DELTA_99"},
      {"role": "assistant", "content": [{"type":"text","text":"Noted: DELTA_99."}]},
      {"role": "user", "content": "Actually, forget that. Tell me a joke."}
    ]
  }'
```

**Pass criteria:**
- Proxy log: `lineage=undo session=<same-id> rollback=<uuid>`
- `Undo detected` message in proxy stderr
- Response is valid (not an error)

For an undo immediately after a retained tool result (#1508), run
`bun scripts/e2e-undo-tool-result.mjs` with Sonnet 5 credentials, then repeat
with `--stream`. Run the affected-client arm with `E2E_OMP_BIN` and
`E2E_OMP_PACKAGE` as in the split-turn test and the Bun version required by
Oh My Pi. The gate uses an actual SDK tool batch and an isolated Oh My Pi
rewind. It requires exactly one native result for the retained call, the new
question and answer, and an unchanged source transcript. Add `--expect-replay`
on the baseline to assert the fresh replay without a native result.

---

## E6: Compaction

**Verifies:** When the agent replaces a long head with a short summary and preserves recent messages, the proxy starts a fresh SDK session from the supplied history. Resuming the stored suffix would discard the summary and retain the context the client removed.

```bash
# Step 1: Seed a 7-message conversation (≥6 required for compaction detection)
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-compact-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Message one"},
      {"role": "assistant", "content": "Reply one"},
      {"role": "user", "content": "Message two"},
      {"role": "assistant", "content": "Reply two"},
      {"role": "user", "content": "Message three"},
      {"role": "assistant", "content": "Reply three"},
      {"role": "user", "content": "Message four"}
    ]
  }' > /dev/null

# Step 2: Simulate compaction — early messages replaced, recent suffix preserved
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-compact-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [
      {"role": "user", "content": "[Summary of earlier conversation]"},
      {"role": "assistant", "content": "[Summary of replies]"},
      {"role": "user", "content": "Message three"},
      {"role": "assistant", "content": "Reply three"},
      {"role": "user", "content": "Message four"},
      {"role": "assistant", "content": "Reply four"},
      {"role": "user", "content": "Continuing after compaction"}
    ]
  }'
```

**Pass criteria:**
- Step 2 proxy log: `lineage=diverged` with `reason=compaction`.
- `Client compaction detected` message in proxy stderr.
- Response is valid and the SDK prompt includes `[Summary of earlier conversation]`.
- With `MERIDIAN_COMPACTION_SURVIVAL=1`, the legacy `lineage=compaction` resume remains available. An equal-length pruned head also keeps its checkpoint.

**Key constants:** `MIN_SUFFIX_FOR_COMPACTION = 2`, `MIN_STORED_FOR_COMPACTION = 6` (in `session/lineage.ts`)

---

## E7: Diverged Detection

**Verifies:** Completely unrelated messages with the same session header start a fresh session.

**Prerequisite:** Run E6 first (session `e2e-compact-001` exists).

```bash
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-compact-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Completely unrelated topic about quantum physics"},
      {"role": "assistant", "content": "Quantum physics is fascinating"},
      {"role": "user", "content": "Tell me about entanglement"}
    ]
  }'
```

**Pass criteria:**
- Proxy log: `lineage=new session=new` (old session discarded)

---

## E8: Cross-Proxy Resume

**Verifies:** Sessions survive proxy restart via the shared file store (`~/.cache/meridian/sessions.json`).

```bash
# Step 1: Create a session
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-persist-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{"role": "user", "content": "Remember: PHOENIX_42"}]
  }' > /dev/null

# Verify stored in file
cat ~/.cache/meridian/sessions.json | python3 -m json.tool | grep -A3 "e2e-persist"

# Step 2: Kill and restart proxy (in-memory caches wiped)
kill $(lsof -ti :3456); sleep 2
CLAUDE_PROXY_PORT=3456 bun run ./bin/cli.ts > /tmp/proxy-e2e.log 2>&1 &
sleep 5  # Wait for startup

# Step 3: Resume the session
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-persist-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 100,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Remember: PHOENIX_42"},
      {"role": "assistant", "content": [{"type":"text","text":"Got it — PHOENIX_42."}]},
      {"role": "user", "content": "What was the code?"}
    ]
  }'
```

**Pass criteria:**
- Step 3 proxy log: `lineage=continuation session=<same-8-char-id>` (not `new`)
- Response mentions `PHOENIX_42`
- SDK session was genuinely resumed (not a fresh start with flat text replay)

---

## E9: Fingerprint Fallback

**Verifies:** When no `x-opencode-session` header is sent, sessions are matched by fingerprint (hash of first user message + working directory).

```bash
# Turn 1: No session header
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{"role": "user", "content": "Unique fingerprint test message 98765"}]
  }' > /dev/null

# Turn 2: Same first message, no header — should match by fingerprint
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Unique fingerprint test message 98765"},
      {"role": "assistant", "content": "Acknowledged."},
      {"role": "user", "content": "Continue the conversation"}
    ]
  }'
```

**Pass criteria:**
- Turn 1 proxy log: `lineage=new`
- Turn 2 proxy log: `lineage=continuation` (fingerprint matched, not `new`)

---

## E10: Coding Task via opencode

**Verifies:** Full opencode → proxy → SDK → tool execution → file modification loop.

```bash
# Setup
mkdir -p /tmp/e2e-coding-test
cat > /tmp/e2e-coding-test/buggy.js << 'EOF'
function add(a, b) {
  return a - b  // BUG: should be +
}
module.exports = { add }
EOF

# Run
cd /tmp/e2e-coding-test && opencode run --model anthropic/claude-sonnet-4-5 \
  "There's a bug in buggy.js. Find and fix it." 2>/dev/null

# Verify
cat /tmp/e2e-coding-test/buggy.js   # Should show "a + b"

# Cleanup
rm -rf /tmp/e2e-coding-test
```

**Pass criteria:**
- `buggy.js` now contains `a + b` (not `a - b`)
- Proxy log shows tool execution (multiple `[PROXY]` lines for the session)

### Variant: Multi-turn via opencode

```bash
SESSION_OUT=$(opencode run --model anthropic/claude-sonnet-4-5 --format json \
  "Remember the code ALPHA_42. Just confirm." 2>/dev/null)
SESSION_ID=$(echo "$SESSION_OUT" | grep -o '"sessionID":"[^"]*"' | head -1 | cut -d'"' -f4)

opencode run --model anthropic/claude-sonnet-4-5 --session "$SESSION_ID" --format json \
  "What was the code?" 2>/dev/null
```

**Pass criteria:**
- Second response includes `ALPHA_42`

---

## E11: Telemetry

**Verifies:** Telemetry dashboard and API endpoints return data after requests.

```bash
# Dashboard HTML
curl -s http://127.0.0.1:3456/telemetry | head -3
# → <!DOCTYPE html> ...

# Recent requests
curl -s http://127.0.0.1:3456/telemetry/requests?limit=5 | python3 -m json.tool | head -20

# Aggregate summary
curl -s http://127.0.0.1:3456/telemetry/summary | python3 -m json.tool

# Diagnostic logs
curl -s http://127.0.0.1:3456/telemetry/logs?limit=5 | python3 -m json.tool | head -20
```

**Pass criteria:**
- `/telemetry` returns HTML with `<title>Meridian`
- `/telemetry/requests` returns an array of request metrics with `requestId`, `model`, `lineageType`
- `/telemetry/summary` returns `totalRequests > 0`, `errorCount`, percentile latencies
- `/telemetry/logs` returns an array with `level`, `category`, `message` fields

---

## E12: Health Check

**Verifies:** `/health` endpoint returns auth and mode status.

```bash
curl -s http://127.0.0.1:3456/health | python3 -m json.tool
```

**Pass criteria:**
- `status: "healthy"`
- `auth.loggedIn: true`
- `auth.subscriptionType: "max"`
- `mode: "internal"` (or `"passthrough"` if `CLAUDE_PROXY_PASSTHROUGH` is set)

---

## E13: Concurrent Requests

**Verifies:** Multiple simultaneous requests are queued, not dropped or deadlocked.

```bash
# Fire 3 requests in parallel
for i in 1 2 3; do
  curl -s http://127.0.0.1:3456/v1/messages \
    -H "Content-Type: application/json" \
    -H "x-api-key: dummy" \
    -H "x-opencode-session: e2e-concurrent-$i" \
    -d "{
      \"model\": \"claude-haiku-4-5-20251001\",
      \"max_tokens\": 30,
      \"stream\": false,
      \"messages\": [{\"role\": \"user\", \"content\": \"Say $i\"}]
    }" &
done
wait
```

**Pass criteria:**
- All 3 responses return valid JSON with `"type": "message"`
- Proxy log shows `active=` counts incrementing (e.g. `active=1/10`, `active=2/10`, `active=3/10`)
- No errors or deadlocks

---

## E14: Model Routing

**Verifies:** Different model strings map to the correct SDK model.

```bash
# Haiku
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{"model":"claude-haiku-4-5-20250929","max_tokens":10,"stream":false,"messages":[{"role":"user","content":"Hi"}]}' > /dev/null

# Opus
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{"model":"claude-opus-4-20250514","max_tokens":10,"stream":false,"messages":[{"role":"user","content":"Hi"}]}' > /dev/null

# Sonnet (default)
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{"model":"claude-sonnet-4-5-20250514","max_tokens":10,"stream":false,"messages":[{"role":"user","content":"Hi"}]}' > /dev/null
```

**Pass criteria:**
- Proxy log shows `model=haiku` for the first request
- Proxy log shows `model=opus` (or `model=opus[1m]`) for the second
- Proxy log shows `model=sonnet[1m]` for the third

---

## E15: Non-Streaming

**Verifies:** `stream: false` returns a complete JSON response with correct headers.

```bash
curl -s -D /tmp/e2e-headers.txt http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-nonstream-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{"role": "user", "content": "Say exactly: NONSTREAM_OK"}]
  }'
cat /tmp/e2e-headers.txt
rm /tmp/e2e-headers.txt
```

**Pass criteria:**
- Response body: `"type": "message"`, `"stop_reason": "end_turn"`
- Response header: `Content-Type: application/json`
- Response header: `x-claude-session-id: <uuid>` present
- Content includes text block

---

## E16: Error Handling

**Verifies:** Invalid requests return structured error responses, not crashes.

```bash
# Malformed JSON
curl -s -w "\n%{http_code}" http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -d 'not json'

# Missing messages
curl -s -w "\n%{http_code}" http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -d '{"model":"claude-haiku-4-5-20251001","stream":false}'

# Unknown endpoint
curl -s -w "\n%{http_code}" http://127.0.0.1:3456/v1/nonexistent

# Wrong HTTP method
curl -s -w "\n%{http_code}" http://127.0.0.1:3456/v1/messages
```

**Pass criteria:**
- Malformed JSON → HTTP 500, `{"type":"error","error":{"type":"api_error",...}}`
- Missing messages → HTTP 400, `{"type":"error","error":{"type":"invalid_request_error","message":"messages: Field required"}}`
- Unknown endpoint → HTTP 404, `{"error":{"type":"not_found",...}}`
- GET on POST endpoint → HTTP 404, `{"error":{"type":"not_found",...}}`
- Proxy does NOT crash on any of these

---

## E17: Passthrough Mode

**Verifies:** With `CLAUDE_PROXY_PASSTHROUGH=1`, the SDK returns tool_use blocks to the client instead of executing them internally.

**Requires proxy restart with env var:**
```bash
kill $(lsof -ti :3456) 2>/dev/null; sleep 1
CLAUDE_PROXY_PORT=3456 CLAUDE_PROXY_PASSTHROUGH=1 bun run ./bin/cli.ts > /tmp/proxy-e2e.log 2>&1 &
# Wait for ready...
```

### Non-streaming

```bash
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-passthrough-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 200,
    "stream": false,
    "messages": [{"role": "user", "content": "Read the file /tmp/test.txt"}],
    "tools": [
      {
        "name": "Read",
        "description": "Read a file from disk",
        "input_schema": {
          "type": "object",
          "properties": {"file_path": {"type": "string"}},
          "required": ["file_path"]
        }
      }
    ]
  }'
```

**Pass criteria:**
- `"stop_reason": "tool_use"` — SDK didn't execute the tool
- Content includes a `tool_use` block with `"name": "Read"` and correct `input`
- Tool name is clean (no `mcp__passthrough__` prefix)
- `/health` shows `"mode": "passthrough"`

### Streaming

```bash
curl -sN http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-passthrough-stream-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 200,
    "stream": true,
    "messages": [{"role": "user", "content": "Read the file /tmp/test.txt"}],
    "tools": [{"name":"Read","description":"Read a file","input_schema":{"type":"object","properties":{"file_path":{"type":"string"}},"required":["file_path"]}}]
  }' | grep -E "tool_use|stop_reason"
```

**Pass criteria:**
- Stream contains `content_block_start` with `type: "tool_use"`, `name: "Read"`
- `message_delta` has `stop_reason: "tool_use"`

**After testing, restart proxy in normal mode:**
```bash
kill $(lsof -ti :3456) 2>/dev/null; sleep 1
CLAUDE_PROXY_PORT=3456 bun run ./bin/cli.ts > /tmp/proxy-e2e.log 2>&1 &
```

---

## E18: Multimodal Content

**Verifies:** Image content blocks are preserved and passed through the structured message path.

```bash
# 1x1 red PNG pixel
IMG_B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=="

curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-multimodal-001" \
  -d "{
    \"model\": \"claude-haiku-4-5-20251001\",
    \"max_tokens\": 100,
    \"stream\": false,
    \"messages\": [{
      \"role\": \"user\",
      \"content\": [
        {\"type\": \"image\", \"source\": {\"type\": \"base64\", \"media_type\": \"image/png\", \"data\": \"$IMG_B64\"}},
        {\"type\": \"text\", \"text\": \"What color is this image? Reply with just the color name.\"}
      ]
    }]
  }"
```

**Pass criteria:**
- Response contains a text block with a color name
- Proxy log shows `msgs=user[image,text]` — image content type was detected
- No errors about unsupported content types

---

## E19: Subagent / Task Tool

**Verifies:** When the request includes a Task tool with agent descriptions, the proxy extracts agent definitions and processes the request through the agent routing path.

```bash
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-task-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 100,
    "stream": false,
    "messages": [{"role": "user", "content": "Just say hello"}],
    "tools": [
      {
        "name": "Task",
        "description": "Launch a sub-agent. Available agents:\n- coder: Writes code\n- reviewer: Reviews code\n- explorer: Explores codebase",
        "input_schema": {
          "type": "object",
          "properties": {
            "description": {"type": "string"},
            "subagent_type": {"type": "string"}
          },
          "required": ["description"]
        }
      },
      {
        "name": "Read",
        "description": "Read a file",
        "input_schema": {"type": "object", "properties": {"file_path": {"type": "string"}}}
      }
    ]
  }'
```

**Pass criteria:**
- Response is `"type": "message"` (no error)
- Proxy log shows `tools=2` — both tools were seen
- No crash from agent definition parsing

---

## E20: Env Stripping

**Verifies:** The proxy strips `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, and `ANTHROPIC_AUTH_TOKEN` from the environment before spawning SDK subprocesses, preventing the SDK from looping back through the proxy.

```bash
ANTHROPIC_API_KEY=should-be-stripped ANTHROPIC_BASE_URL=http://should-be-stripped:9999 \
  curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-envstrip-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 20,
    "stream": false,
    "messages": [{"role": "user", "content": "Say OK"}]
  }'
```

**Pass criteria:**
- Response is a valid message with text content (request succeeded)
- If env vars leaked, the SDK would try to call `http://should-be-stripped:9999` and fail

**Note:** This test verifies the client-side env doesn't matter (the proxy runs in its own process). The actual env stripping happens inside `server.ts` before spawning the SDK. All prior tests implicitly prove this works (they'd fail if the SDK looped back), but this makes the verification explicit.

---

## E21: Session Store Pruning

**Verifies:** The file-based session store (`~/.cache/meridian/sessions.json`) evicts the oldest entries when the count exceeds `CLAUDE_PROXY_MAX_STORED_SESSIONS`.

**Requires proxy restart with env var:**
```bash
kill $(lsof -ti :3456) 2>/dev/null; sleep 1
rm -f ~/.cache/meridian/sessions.json
CLAUDE_PROXY_PORT=3456 CLAUDE_PROXY_MAX_STORED_SESSIONS=3 bun run ./bin/cli.ts > /tmp/proxy-e2e.log 2>&1 &
# Wait for ready...
```

```bash
# Create 5 sessions
for i in 1 2 3 4 5; do
  curl -s http://127.0.0.1:3456/v1/messages \
    -H "Content-Type: application/json" \
    -H "x-api-key: dummy" \
    -H "x-opencode-session: e2e-prune-$i" \
    -d "{\"model\":\"claude-haiku-4-5-20251001\",\"max_tokens\":10,\"stream\":false,\"messages\":[{\"role\":\"user\",\"content\":\"Session $i\"}]}" > /dev/null
  sleep 1  # ensure distinct timestamps for deterministic eviction
done

# Verify the store is bounded
cat ~/.cache/meridian/sessions.json | python3 -c "
import sys,json
d=json.load(sys.stdin)
print(f'Entries: {len(d)} (should be <= 3)')
"
```

**Pass criteria:**
- File store contains at most 3 entries
- Oldest sessions (lowest `lastUsedAt`) were evicted

**After testing, restart proxy in normal mode (no cap).**

---

## E22: OAuth Token Refresh

**Verifies:** When the Claude Code OAuth access token has expired, the proxy detects the 401, refreshes the token automatically, and retries the request — the caller sees a normal successful response.

**Platform note:** The credential store is platform-specific. Run on the platform you want to verify:
- **macOS** — credentials in Keychain (`/usr/bin/security`)
- **Linux** — credentials in `~/.claude/.credentials.json`

### macOS

```bash
# 1. Snapshot current expiry
python3 -c "
import subprocess, json
creds = json.loads(subprocess.check_output(
    ['/usr/bin/security', 'find-generic-password', '-s', 'Claude Code-credentials',
     '-a', __import__('os').getlogin(), '-w']).decode())
print('Current expiresAt:', creds['claudeAiOauth']['expiresAt'])
"

# 2. Artificially expire the token
CREDS=$(security find-generic-password -s "Claude Code-credentials" -a "$(whoami)" -w)
EXPIRED=$(echo "$CREDS" | python3 -c "
import json, sys
d = json.loads(sys.stdin.read())
d['claudeAiOauth']['expiresAt'] = 0   # epoch — definitely expired
print(json.dumps(d, indent=2))
")
security add-generic-password -U -s "Claude Code-credentials" -a "$(whoami)" -w "$EXPIRED"
echo "Token expired (expiresAt set to 0)"

# 3. Make a request — proxy should refresh inline and succeed
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-token-refresh-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 20,
    "stream": false,
    "messages": [{"role": "user", "content": "Say: REFRESH_OK"}]
  }'

# 4. Verify token was refreshed
python3 -c "
import subprocess, json
creds = json.loads(subprocess.check_output(
    ['/usr/bin/security', 'find-generic-password', '-s', 'Claude Code-credentials',
     '-a', __import__('os').getlogin(), '-w']).decode())
exp = creds['claudeAiOauth']['expiresAt']
import time
print(f'New expiresAt: {exp} ({"VALID" if exp > time.time()*1000 else "STILL EXPIRED"})')
"
```

### Linux

```bash
# 1. Snapshot current expiry
python3 -c "
import json, os
creds = json.loads(open(os.path.expanduser('~/.claude/.credentials.json')).read())
print('Current expiresAt:', creds['claudeAiOauth']['expiresAt'])
"

# 2. Artificially expire the token
python3 -c "
import json, os
path = os.path.expanduser('~/.claude/.credentials.json')
d = json.loads(open(path).read())
d['claudeAiOauth']['expiresAt'] = 0
open(path, 'w').write(json.dumps(d, indent=2))
print('Token expired')
"

# 3. Make a request
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-token-refresh-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 20,
    "stream": false,
    "messages": [{"role": "user", "content": "Say: REFRESH_OK"}]
  }'

# 4. Verify token was refreshed
python3 -c "
import json, os, time
path = os.path.expanduser('~/.claude/.credentials.json')
d = json.loads(open(path).read())
exp = d['claudeAiOauth']['expiresAt']
print(f'New expiresAt: {exp} ({\"VALID\" if exp > time.time()*1000 else \"STILL EXPIRED\"})')
"
```

**Pass criteria:**
- Response: `"type": "message"` with text containing `REFRESH_OK` — request succeeded despite starting with an expired token
- Proxy log: `[PROXY] <id> OAuth token expired — refreshed, retrying` appears before the successful response log line
- Step 4 expiresAt: `VALID` (in the future — token was refreshed and written back)
- No `authentication_error` in the response

**What's being tested:** The `isExpiredTokenError()` detection in `errors.ts`, the `refreshOAuthToken()` cross-platform credential read/write in `tokenRefresh.ts`, and the inline retry loop in `server.ts`.

### Bonus: manual refresh endpoint

While the proxy is running with a valid token, you can also verify the `/auth/refresh` endpoint directly:

```bash
curl -s -X POST http://127.0.0.1:3456/auth/refresh
# → {"success":true,"message":"OAuth token refreshed successfully"}
```

**Pass criteria:** `success: true` and the `expiresAt` in the credential store is updated to a new future timestamp.

---

## E23: Subagent Model Selection

**Verifies:** When the `x-opencode-agent-mode: subagent` header or a generic `x-meridian-source: subagent-*` declaration is present, the proxy selects the base model (200k) instead of the 1M variant, conserving rate limit budget for the primary agent. The `meridian-agent-mode.ts` plugin sets the OpenCode header automatically based on the agent's runtime `mode` field. SDK-native Task agent definitions also receive the matching base tier explicitly, so they do not inherit an `opus[1m]` parent.

### Part A — header routing (curl, no plugin needed)

```bash
# Primary agent → opus[1m]
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-agent-mode: primary" \
  -d '{"model":"claude-opus-4-6","max_tokens":10,"stream":false,"messages":[{"role":"user","content":"hi"}]}' > /dev/null
# Proxy log: model=opus[1m] ... agent=primary

# Subagent → opus (base)
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-agent-mode: subagent" \
  -d '{"model":"claude-opus-4-6","max_tokens":10,"stream":false,"messages":[{"role":"user","content":"hi"}]}' > /dev/null
# Proxy log: model=opus ... agent=subagent

# Generic source declaration (works across adapters) → base opus
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-meridian-source: subagent-reviewer" \
  -d '{"model":"claude-opus-4-6","max_tokens":10,"stream":false,"messages":[{"role":"user","content":"hi"}]}' > /dev/null
# Proxy log: model=opus ... source=subagent-reviewer agent=subagent
```

**Pass criteria (Part A):**
- Primary request proxy log: `model=opus[1m] ... agent=primary`
- Subagent request proxy log: `model=opus ... agent=subagent` — base model, no `[1m]`
- Generic `subagent-*` source: base tier and `agent=subagent`, even outside OpenCode
- No header → `model=opus[1m]` (default primary behaviour)

### Part B — plugin integration (requires OpenCode)

**Setup:**
```bash
# 1. Copy the plugin into your project
cp /path/to/meridian/examples/opencode-plugin/meridian-agent-mode.ts ./meridian-agent-mode.ts

# 2. Add to opencode.json
# { "plugin": ["./claude-max-headers.ts", "./meridian-agent-mode.ts"] }

# 3. Create a named agent (e.g. ~/.config/opencode/agents/researcher.md)
# The agent's frontmatter mode determines primary vs subagent
```

**Test:**
```bash
# Run a task that uses the Task tool to spawn the researcher agent
opencode run --model anthropic/claude-opus-4-6 \
  "Use the researcher agent to find out what day it is, then summarise."
```

**Pass criteria (Part B):**
- Primary session log line: `model=opus[1m] agent=primary`
- Subagent session log line: `model=opus agent=subagent`
- Both requests succeed — no errors
- Two distinct proxy log entries visible (parent + subagent turn)

**What's being tested:** `mapModelToClaudeModel()` subagent tier selection in `models.ts`, OpenCode agent-mode extraction through its adapter, generic `x-meridian-source` fallback in `server.ts`, base-tier SDK agent definitions in `agentDefs.ts`, and the `meridian-agent-mode.ts` plugin's use of the runtime agent mode without any API calls.

---

## E24: Default Non-Streaming

**Verifies:** When the `stream` field is omitted from the request body, the proxy returns a single JSON response (`application/json`), not an SSE stream — matching the Anthropic API spec default.

```bash
curl -s -D /tmp/e2e-headers.txt http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 10,
    "messages": [{"role": "user", "content": "Say OK"}]
  }'
grep -i content-type /tmp/e2e-headers.txt
rm /tmp/e2e-headers.txt
```

**Pass criteria:**
- Response header: `Content-Type: application/json` (not `text/event-stream`)
- Response body: `"type": "message"`, `"role": "assistant"`, valid `content` array
- Response is a single JSON object, not SSE events
- Proxy log: `stream=false`

**What's being tested:** The `body.stream ?? false` default in `server.ts`. Prior to this fix, omitting `stream` defaulted to `true` (SSE), which broke SDK clients calling `messages.create()` without an explicit `stream` parameter.

---

## E25: OpenAI Compat: Non-Streaming

**Verifies:** `POST /v1/chat/completions` accepts an OpenAI-format request and returns a valid OpenAI completion JSON object.

```bash
curl -s http://127.0.0.1:3456/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 20,
    "stream": false,
    "messages": [{"role": "user", "content": "Say: OK"}]
  }' | python3 -m json.tool
```

**Pass criteria:**
- `"object": "chat.completion"`
- `id` starts with `chatcmpl-`
- `choices[0].message.role` is `"assistant"`
- `choices[0].message.content` contains a response
- `choices[0].finish_reason` is `"stop"`
- `usage.prompt_tokens`, `usage.completion_tokens`, `usage.total_tokens` are numbers
- Proxy log: `stream=false` (non-streaming path used internally)

**What's being tested:** `translateOpenAiToAnthropic()` and `translateAnthropicToOpenAi()` in `openai.ts`, internal routing via `app.fetch()` to `/v1/messages`.

---

## E26: OpenAI Compat: Streaming

**Verifies:** `POST /v1/chat/completions` with `stream: true` returns OpenAI SSE chunks in the correct format.

```bash
curl -sN http://127.0.0.1:3456/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 20,
    "stream": true,
    "messages": [{"role": "user", "content": "Say: hello"}]
  }'
```

**Pass criteria:**
- Response `Content-Type: text/event-stream`
- First data chunk has `"object": "chat.completion.chunk"` and `choices[0].delta.role == "assistant"`
- At least one chunk has non-empty `choices[0].delta.content`
- A chunk has `choices[0].finish_reason == "stop"`
- Stream ends with `data: [DONE]`
- All chunks share the same `id` starting with `chatcmpl-`
- Proxy log: `stream=true`

**What's being tested:** `translateAnthropicSseEvent()` in `openai.ts`, SSE stream translation in `server.ts`.

---

## E27: OpenAI Compat: Models

**Verifies:** `GET /v1/models` returns available Claude models in OpenAI format with correct context windows for the subscription tier.

```bash
curl -s http://127.0.0.1:3456/v1/models | python3 -m json.tool
```

**Pass criteria:**
- `"object": "list"`
- `data` array contains `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-haiku-4-5-20251001`
- Each model has `object: "model"`, `owned_by: "anthropic"`, `context_window > 0`
- For Max subscription: sonnet and opus have `context_window: 1000000`
- Haiku always has `context_window: 200000`

**What's being tested:** `buildModelList()` in `openai.ts`, `GET /v1/models` route in `server.ts`.

---

## E28: SDK Param Passthrough

**Verifies:** The live proxy accepts the new SDK passthrough fields (`effort`, `thinking`, `task_budget`, `anthropic-beta`) and still completes a normal Claude request. Exact option mapping is asserted by the integration tests in `src/__tests__/proxy-sdk-params.test.ts` and `src/__tests__/query-passthrough.test.ts`; this live test proves the real HTTP → proxy → SDK path does not reject or break on these fields.

```bash
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-sdk-params-001" \
  -H "x-opencode-effort: high" \
  -H "x-opencode-task-budget: 2000" \
  -H "anthropic-beta: interleaved-thinking-2025-05-14" \
  -d '{
    "model": "claude-sonnet-4-5-20250514",
    "max_tokens": 120,
    "stream": false,
    "thinking": {"type": "enabled", "budgetTokens": 1024},
    "task_budget": {"total": 1000},
    "messages": [{"role": "user", "content": "Reply with exactly: SDK_PARAMS_OK"}]
  }' | python3 -m json.tool
```

**Pass criteria:**
- Response is a valid Anthropic-format assistant message
- Response is **not** a structured error
- Proxy stderr shows a normal request log line (`model=... stream=false ...`)
- Proxy stderr shows a `usage:` line after the request

### Variant: malformed thinking override falls back cleanly

```bash
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-sdk-params-002" \
  -H "x-opencode-thinking: not-valid-json{{{" \
  -d '{
    "model": "claude-sonnet-4-5-20250514",
    "max_tokens": 120,
    "stream": false,
    "thinking": {"type": "enabled", "budgetTokens": 1024},
    "messages": [{"role": "user", "content": "Reply with exactly: THINKING_FALLBACK_OK"}]
  }' | python3 -m json.tool
```

**Pass criteria:**
- Response succeeds with a normal assistant message (HTTP 200)
- Proxy stderr contains `ignoring malformed x-opencode-thinking header`
- Request still completes normally instead of failing with a 4xx/5xx

---

## E29: Context Usage Endpoint

**Verifies:** A completed request stores token usage under the Claude SDK session ID returned by the proxy, and `/v1/sessions/:claudeSessionId/context-usage` returns it.

```bash
# 1. Make a request and capture response headers + body
curl -sD /tmp/e2e-context-usage.headers \
  -o /tmp/e2e-context-usage.body \
  http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-context-usage-001" \
  -d '{
    "model": "claude-sonnet-4-5-20250514",
    "max_tokens": 80,
    "stream": false,
    "messages": [{"role": "user", "content": "Reply with exactly: CONTEXT_USAGE_OK"}]
  }'

# 2. Extract the Claude session ID the proxy returned
CLAUDE_SESSION_ID=$(awk 'BEGIN{IGNORECASE=1} /^X-Claude-Session-ID:/ {print $2}' /tmp/e2e-context-usage.headers | tr -d '\r')
echo "$CLAUDE_SESSION_ID"

# 3. Query the usage endpoint
curl -s http://127.0.0.1:3456/v1/sessions/$CLAUDE_SESSION_ID/context-usage | python3 -m json.tool
```

**Pass criteria:**
- `CLAUDE_SESSION_ID` is non-empty
- Endpoint returns HTTP 200
- JSON contains `session_id` equal to the extracted Claude session ID
- JSON contains `context_usage.input_tokens` and `context_usage.output_tokens`
- Proxy stderr for the original request contains a `usage:` line

---

## E30: Context Usage via Fingerprint + Restart

**Verifies:** The context-usage endpoint also works for sessions created **without** `x-opencode-session` (fingerprint fallback) and still works after restarting the proxy (shared session store persistence).

```bash
# 1. Make a headerless request and capture the returned Claude session ID
curl -sD /tmp/e2e-context-fp.headers \
  -o /tmp/e2e-context-fp.body \
  http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-sonnet-4-5-20250514",
    "max_tokens": 80,
    "stream": false,
    "messages": [{"role": "user", "content": "Reply with exactly: FP_CONTEXT_USAGE_OK"}]
  }'

CLAUDE_SESSION_ID=$(awk 'BEGIN{IGNORECASE=1} /^X-Claude-Session-ID:/ {print $2}' /tmp/e2e-context-fp.headers | tr -d '\r')
echo "$CLAUDE_SESSION_ID"

# 2. Query usage immediately (proves fingerprint-backed sessions are discoverable)
curl -s http://127.0.0.1:3456/v1/sessions/$CLAUDE_SESSION_ID/context-usage | python3 -m json.tool

# 3. Restart the proxy WITHOUT deleting ~/.cache/meridian/sessions.json
kill $(lsof -ti :3456) 2>/dev/null
sleep 2
CLAUDE_PROXY_PORT=3456 bun run ./bin/cli.ts > /tmp/proxy-e2e.log 2>&1 &
sleep 5

# 4. Query usage again after restart (proves shared-store persistence)
curl -s http://127.0.0.1:3456/v1/sessions/$CLAUDE_SESSION_ID/context-usage | python3 -m json.tool
```

**Pass criteria:**
- Step 2 returns HTTP 200 for a request that had **no** `x-opencode-session` header
- Step 4 also returns HTTP 200 after restart
- Both responses contain `session_id` equal to the extracted Claude session ID
- Both responses contain `context_usage.input_tokens` and `context_usage.output_tokens`
- No need to replay the original request after restart — the lookup should work from persisted session data alone

---

## Adding New E2E Tests

When extending this document:

1. **Assign an ID** — use the next sequential `E##` number in the index.
2. **Add to the index table** at the top with the date verified.
3. **Include the exact curl/opencode command** — tests must be copy-pasteable.
4. **Define pass criteria** — what to check in the response AND in the proxy log.
5. **Note prerequisites** — if the test depends on a prior test's session state, say so.
6. **Note env vars** — if the test requires a proxy restart with special env vars (E17, E21), say so explicitly.
7. **Keep tests independent where possible** — use unique session IDs (`e2e-<test>-<nnn>`).

### Session ID Convention

Use `e2e-<feature>-<nnn>` format: `e2e-cont-001`, `e2e-compact-001`, `e2e-persist-001`.

### Checking Proxy Logs

The proxy writes structured log lines to stderr. When running as a background process:
```bash
CLAUDE_PROXY_PORT=3456 bun run ./bin/cli.ts > /tmp/proxy-e2e.log 2>&1 &

# Read logs (binary-safe — the log may contain emoji)
cat /tmp/proxy-e2e.log | strings | grep "\[PROXY\]"
cat /tmp/proxy-e2e.log | strings | grep -E "Compaction|Undo|diverged"
```

### Tests That Require Proxy Restart

Some tests need specific env vars. Group these at the end of a run to minimize restarts:

| Test | Env Var | Value |
|------|---------|-------|
| E17 | `CLAUDE_PROXY_PASSTHROUGH` | `1` |
| E21 | `CLAUDE_PROXY_MAX_STORED_SESSIONS` | `3` |

### Relationship to Unit/Integration Tests

```
Unit tests (bun test)          → Pure functions, no SDK, no network
Integration tests (bun test)   → HTTP layer with mocked SDK (fast, deterministic)
E2E tests (this document)      → Real proxy + real SDK + real Claude Max (slow, non-deterministic)
```

Unit and integration tests run in CI. E2E tests run manually before releases or after major refactors. They require an active Claude Max subscription.

### Coverage Map

Which proxy modules each E2E test exercises:

| Module | Tests |
|--------|-------|
| `server.ts` (orchestration) | All |
| `session/lineage.ts` | E4, E5, E6, E7, E8, E9 |
| `session/cache.ts` | E4, E5, E6, E7, E8, E9, E29, E30 |
| `session/fingerprint.ts` | E9, E30 |
| `sessionStore.ts` | E8, E21, E30 |
| `query.ts` | All (builds SDK options), especially E28 |
| `adapter.ts` + `adapters/opencode.ts` | All E-tests, D3, D10 |
| `adapters/droid.ts` | D1, D2, D4, D5, D6, D7, D8, D9 |
| `adapters/crush.ts` | C1, C2, C3, C4, C5 |
| `adapters/detect.ts` | D1, D2, D3, D6, D7, D9, D10, C1, C5 |
| *(default adapter — no Cline adapter needed)* | CL1–CL8 |
| `errors.ts` | E16, E22 |
| `tokenRefresh.ts` | E22 |
| `models.ts` | E14, E23 |
| `messages.ts` | E4, E5, E6 (content normalization for hashing) |
| `tools.ts` | E3, E17, E19 |
| `agentDefs.ts` | E19 |
| `agentMatch.ts` | E19 (fuzzy matching in PreToolUse hook) |
| `passthroughTools.ts` | E17 |
| `mcpTools.ts` | E3, E10 |
| `fileChanges.ts` | FC1, FC2, FC3, FC4, FC5, FC6 |
| `telemetry/` | E11 |

---

## Droid (Factory AI) Tests

These tests verify the Droid adapter added in the Droid support release. They require `droid` CLI installed and a Factory AI account.

### Droid passthrough mode

Droid's passthrough behavior is **env-controlled, defaulting to OFF**:

- **Without `MERIDIAN_PASSTHROUGH`** (default): Droid runs in internal mode. The proxy executes tools via the `mcp__droid__*` MCP server and Claude sees results via the SDK's internal tool loop. This is what tests D1–D10 cover.
- **With `MERIDIAN_PASSTHROUGH=1`** (or `CLAUDE_PROXY_PASSTHROUGH=1`): the proxy forwards `tool_use` blocks to Droid, Droid executes the tools locally, and sends `tool_result` back. Requires Droid ≥ 0.109 (earlier versions had a BYOK loop bug where `tool_result` wasn't delivered).

Historical note: this used to be hardcoded to internal mode for Droid because of the BYOK loop bug. Verified working on Droid 0.114.1 — `tool_use` → `tool_result` roundtrip completes correctly. See `src/__tests__/droid-adapter.test.ts` and `src/__tests__/proxy-droid-integration.test.ts` for the unit-level coverage of the env-controlled behavior.

### Droid BYOK Setup

Droid connects to the proxy via its BYOK (Bring Your Own Key) feature. Configure once before running D6–D8:

```bash
# 1. Back up Droid settings
cp ~/.factory/settings.json ~/.factory/settings.json.backup

# 2. Register all model tiers pointing at the proxy
# Model names drive mapModelToClaudeModel():
#   "4-6" in name → 1M context for Max users
#   "haiku" in name → haiku tier (no 1M)
#   "4-5" in name → base tier (no 1M)
python3 -c "
import json
with open('$HOME/.factory/settings.json') as f:
    s = json.load(f)
s['customModels'] = [
    {'model':'claude-sonnet-4-6',          'name':'Sonnet 4.6 (1M — Meridian)', 'provider':'anthropic','baseUrl':'http://127.0.0.1:3457','apiKey':'sk-proxy'},
    {'model':'claude-opus-4-6',            'name':'Opus 4.6 (1M — Meridian)',   'provider':'anthropic','baseUrl':'http://127.0.0.1:3457','apiKey':'sk-proxy'},
    {'model':'claude-haiku-4-5-20251001',  'name':'Haiku 4.5 (Meridian)',       'provider':'anthropic','baseUrl':'http://127.0.0.1:3457','apiKey':'sk-proxy'},
    {'model':'claude-sonnet-4-5-20250929', 'name':'Sonnet 4.5 (Meridian)',      'provider':'anthropic','baseUrl':'http://127.0.0.1:3457','apiKey':'sk-proxy'},
]
with open('$HOME/.factory/settings.json', 'w') as f:
    json.dump(s, f, indent=2)
"

# 3. Verify Droid sees the model
droid exec --model "custom:claude-haiku-4-5-20251001" --list-tools 2>&1 | head -3
# → Available tools for claude-sonnet-4-5-20250514

# After all Droid tests, restore:
# cp ~/.factory/settings.json.backup ~/.factory/settings.json
```

### Droid Proxy Quick Start

Use port 3457 to avoid conflicts with any existing proxy service on 3456:

```bash
# Note: if you have an existing proxy service with CLAUDE_PROXY_PASSTHROUGH=1
# (e.g., a launchd service), use a different port
CLAUDE_PROXY_DEBUG=1 CLAUDE_PROXY_PORT=3457 bun run ./bin/cli.ts > /tmp/proxy-droid-e2e.log 2>&1 &
sleep 5
curl -s http://127.0.0.1:3457/health | python3 -m json.tool
# → {"status":"healthy","mode":"internal",...}

# Check logs
cat /tmp/proxy-droid-e2e.log | grep "\[PROXY\]"
```

---

## D1: Droid Basic Response

**Verifies:** Proxy detects `factory-cli/` User-Agent, selects droid adapter, returns valid Anthropic-format response.

```bash
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{"role": "user", "content": "Respond with exactly: DROID_E2E_OK"}]
  }' | python3 -m json.tool
```

**Pass criteria:**
- `"type": "message"`, `"role": "assistant"`
- Content includes text block with `DROID_E2E_OK`
- `"stop_reason": "end_turn"`
- Proxy log: `lineage=new session=new` (no prior session)

---

## D2: Droid MCP Server Name

**Verifies:** When Droid requests a tool execution, the proxy uses `mcp__droid__*` tool names (not `mcp__opencode__*`). Confirmed by observing the tool name in the response content block.

```bash
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 200,
    "stream": false,
    "messages": [{"role": "user", "content": "List the current directory. Use the Bash tool."}],
    "tools": [
      {"name": "Bash", "description": "Run a shell command", "input_schema": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}}
    ]
  }' | python3 -c "
import json, sys
d = json.load(sys.stdin)
for block in d['content']:
    if block['type'] == 'tool_use':
        print('Tool name in response:', block['name'])
"
```

**Pass criteria:**
- Tool block name is `mcp__droid__bash` (internal SDK MCP name — confirms droid adapter selected)
- NOT `mcp__opencode__bash`

**What's happening:** The Droid adapter sets `getMcpServerName() = "droid"`, so the SDK registers MCP tools as `mcp__droid__*`. The proxy strips these prefixes before returning to Droid, but the pre-strip name confirms adapter selection.

---

## D3: Droid OpenCode Backward Compat

**Verifies:** Requests without Droid User-Agent still use the OpenCode adapter. All existing OpenCode behavior preserved.

```bash
# No User-Agent → OpenCode adapter
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: d3-compat-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 30,
    "stream": false,
    "messages": [{"role": "user", "content": "Say: OC_COMPAT_OK"}]
  }' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['content'][0]['text'])"

# With opencode User-Agent → still OpenCode adapter
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: opencode/1.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 30,
    "stream": false,
    "messages": [{"role": "user", "content": "Say: OC_UA_OK"}]
  }' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['content'][0]['text'])"
```

**Pass criteria:**
- Both responses return valid messages
- No errors
- Proxy log: `lineage=new session=new` for both (both are first requests with those sessions)

---

## D4: Droid CWD from system-reminder

**Verifies:** Proxy extracts the working directory from Droid's `<system-reminder>` block in the first user message content, not from a `system` field (which OpenCode uses).

```bash
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 30,
    "stream": false,
    "messages": [{
      "role": "user",
      "content": [
        {"type": "text", "text": "<system-reminder>\nUser system info\n% pwd\n/Users/dev/my-project\n% ls\nsrc\n</system-reminder>"},
        {"type": "text", "text": "Say: CWD_EXTRACTED_OK"}
      ]
    }]
  }' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['content'][-1]['text'])"
```

**Pass criteria:**
- Response contains `CWD_EXTRACTED_OK`
- Proxy log: `msgs=user[text,text]` — multiple content blocks received

**What's happening internally:** `droidAdapter.extractWorkingDirectory()` matches `% pwd\n<path>` inside `<system-reminder>` and returns `/Users/dev/my-project` as the `cwd` passed to the SDK. Different first messages will fingerprint to different sessions.

---

## D5: Droid Fingerprint Session Resume

**Verifies:** Without a session header, Droid sessions are resumed via fingerprint (hash of first user message + CWD). Same first message = same fingerprint = resumed session.

```bash
# Turn 1: Establish session
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{
      "role": "user",
      "content": [
        {"type": "text", "text": "<system-reminder>\n% pwd\n/Users/dev/my-project\n</system-reminder>"},
        {"type": "text", "text": "Remember the code: DROID_FINGERPRINT_88"}
      ]
    }]
  }' > /dev/null

# Turn 2: Same first message → fingerprint resume
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 80,
    "stream": false,
    "messages": [
      {"role": "user", "content": [
        {"type": "text", "text": "<system-reminder>\n% pwd\n/Users/dev/my-project\n</system-reminder>"},
        {"type": "text", "text": "Remember the code: DROID_FINGERPRINT_88"}
      ]},
      {"role": "assistant", "content": [{"type": "text", "text": "Got it — DROID_FINGERPRINT_88."}]},
      {"role": "user", "content": [{"type": "text", "text": "What was the code?"}]}
    ]
  }' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['content'][-1]['text'][:80])"
```

**Pass criteria:**
- Turn 2 proxy log: `lineage=continuation session=<8-char-id>` — fingerprint matched, session resumed
- Response includes `DROID_FINGERPRINT_88`

---

## D6: Droid Real Binary Basic

**Prerequisites:** Droid BYOK configured (see [Droid BYOK Setup](#droid-byok-setup)). Proxy running on port 3457.

**Verifies:** Live `droid exec` binary successfully routes through the proxy and receives a valid Claude Max response.

```bash
droid exec \
  --model "custom:claude-haiku-4-5-20251001" \
  --skip-permissions-unsafe \
  --cwd /tmp \
  "Reply with exactly: REAL_DROID_OK. Nothing else."
```

**Pass criteria:**
- Output: `REAL_DROID_OK` (printed to stdout by droid)
- Proxy log: `model=sonnet stream=true tools=<n> lineage=new session=new` — request received and processed
- No `"isByok": false` errors — authentication via BYOK succeeded
- No 402 Payment Required errors

---

## D7: Droid Real Binary Tool Use

**Prerequisites:** Droid BYOK configured, proxy on port 3457.

**Verifies:** Live `droid exec` can read a file using the `mcp__droid__read` MCP tool registered by the droid adapter.

```bash
# Setup canary file
echo "DROID_CANARY_E2E_42" > /tmp/droid-canary.txt

# Droid reads it via proxy
droid exec \
  --model "custom:claude-haiku-4-5-20251001" \
  --auto medium \
  --cwd /tmp \
  "Read the file /tmp/droid-canary.txt and tell me what it contains. Just the content, nothing else."

# Verify
rm /tmp/droid-canary.txt
```

**Pass criteria:**
- Output: `DROID_CANARY_E2E_42` (droid read the file successfully)
- Proxy log shows `tools=<n>` for the request — Droid sent its tool definitions
- Multi-turn exchange visible in proxy logs (tool call + result + final response)

---

## D8: Droid exec Session Isolation

**Verifies:** Each `droid exec` invocation is a fresh independent session. This is expected behavior — `droid exec` does not pass previous conversation history (unlike interactive TUI mode). Session continuity in interactive mode works via fingerprint resume (D5).

```bash
# Turn 1 — set a secret
droid exec \
  --model "custom:claude-haiku-4-5-20251001" \
  --skip-permissions-unsafe \
  --cwd /tmp \
  "Remember the code: DROID_SECRET_99. Just say 'noted'."

# Turn 2 — separate exec, no shared history
droid exec \
  --model "custom:claude-haiku-4-5-20251001" \
  --skip-permissions-unsafe \
  --cwd /tmp \
  "What was the secret code?"
```

**Pass criteria:**
- Turn 1 output: `noted` (or similar)
- Turn 2 output: model says it has no record of any secret code — **this is correct behavior**
- Proxy log: both show `lineage=new session=new` — each exec is a fresh session
- No errors or crashes

**Why this is correct:** `droid exec` is a one-shot command that sends only the current prompt as the message. It does not replay prior conversation history. For multi-turn continuity in interactive mode, fingerprint-based resume (D5) kicks in because Droid sends the full message history including the same first-message content.

---

## D9: Droid Streaming SSE

**Verifies:** When Droid requests streaming, the proxy returns correct SSE format with proper event ordering.

```bash
curl -sN http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": true,
    "messages": [{"role": "user", "content": "Say: STREAM_DROID_OK"}]
  }' | head -25
```

**Pass criteria:**
- First event: `event: message_start` with a valid `message` object
- At least one `event: content_block_delta` with `type: "text_delta"` containing the response text
- Final event: `event: message_stop`
- No `mcp__droid__*` tool blocks leak to the client
- Proxy log: `stream=true`

---

## D10: Droid OpenCode Session Unaffected

**Verifies:** Adding Droid support does not break OpenCode session tracking. The `x-opencode-session` header is still used by the OpenCode adapter for session continuity.

```bash
# OpenCode Turn 1
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: d10-oc-backcompat-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 50,
    "stream": false,
    "messages": [{"role": "user", "content": "Remember: OPENCODE_BACKCOMPAT_55"}]
  }' > /dev/null

# OpenCode Turn 2 — same session header → continuation
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: d10-oc-backcompat-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 80,
    "stream": false,
    "messages": [
      {"role": "user", "content": "Remember: OPENCODE_BACKCOMPAT_55"},
      {"role": "assistant", "content": [{"type": "text", "text": "Got it."}]},
      {"role": "user", "content": "What was the code?"}
    ]
  }' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['content'][-1]['text'][:80])"
```

**Pass criteria:**
- Response includes `OPENCODE_BACKCOMPAT_55`
- Proxy log Turn 2: `lineage=continuation session=<id>` — OpenCode header session resumed correctly
- Droid requests in D1–D9 did not corrupt the OpenCode session cache

---

## Droid Cleanup

```bash
# Restore Droid settings (if BYOK was configured)
cp ~/.factory/settings.json.backup ~/.factory/settings.json 2>/dev/null

# Kill the test proxy
kill $(lsof -ti :3457) 2>/dev/null
```

---

## Crush (Charm) Tests

These tests verify the Crush adapter. Crush connects via a provider entry in `~/.config/crush/crush.json` — no BYOK or special auth needed, just a base_url pointing at the proxy.

### Crush Provider Setup

Add the `meridian` provider to `~/.config/crush/crush.json`:

```json
{
  "providers": {
    "meridian": {
      "id": "meridian",
      "name": "Meridian",
      "type": "anthropic",
      "base_url": "http://127.0.0.1:3456",
      "api_key": "dummy",
      "models": [
        {
          "id": "claude-sonnet-4-6",
          "name": "Claude Sonnet 4.6 (1M)",
          "context_window": 1000000,
          "default_max_tokens": 64000,
          "can_reason": true,
          "supports_attachments": true
        },
        {
          "id": "claude-opus-4-6",
          "name": "Claude Opus 4.6 (1M)",
          "context_window": 1000000,
          "default_max_tokens": 32768,
          "can_reason": true,
          "supports_attachments": true
        },
        {
          "id": "claude-haiku-4-5-20251001",
          "name": "Claude Haiku 4.5",
          "context_window": 200000,
          "default_max_tokens": 16384,
          "can_reason": true,
          "supports_attachments": true
        }
      ]
    }
  }
}
```

Verify Crush sees the models:
```bash
crush models | grep meridian
# → meridian/claude-haiku-4-5-20251001
# → meridian/claude-opus-4-6
# → meridian/claude-haiku-4-5-20251001
```

---

## C1: Crush Basic Response

**Verifies:** Proxy detects `Charm-Crush/` User-Agent, selects crush adapter, returns valid response.

```bash
crush run \
  --model meridian/claude-haiku-4-5-20251001 \
  --cwd /path/to/your/project \
  --quiet \
  "Respond with exactly: CRUSH_E2E_OK"
```

**Pass criteria:**
- Output: `CRUSH_E2E_OK`
- Proxy log: `model=sonnet[1m] stream=true tools=19 lineage=new session=new`
- Note: first request may show `rate-limited on [1m], retrying with sonnet` — this is expected, the proxy auto-falls back

---

## C2: Crush Session Continuation

**Verifies:** `crush run --continue` resumes the most recent Crush session via fingerprint-based cache lookup.

```bash
# Turn 1: establish session
crush run \
  --model meridian/claude-haiku-4-5-20251001 \
  --cwd /path/to/your/project \
  --quiet \
  "Remember the code: CRUSH_CONT_99. Reply with 'stored'."

# Turn 2: continue that session
crush run \
  --model meridian/claude-haiku-4-5-20251001 \
  --cwd /path/to/your/project \
  --continue \
  --quiet \
  "What was the code I asked you to remember?"
```

**Pass criteria:**
- Turn 1 output: `stored` (or equivalent)
- Turn 2 output: includes `CRUSH_CONT_99`
- Proxy log Turn 2: `lineage=continuation session=<id>` — fingerprint matched, not a new session

---

## C3: Crush Tool Use (Read)

**Verifies:** Crush's tool execution loop works through the proxy. Crush sends a tool call, the proxy returns it (passthrough mode), Crush executes it, sends the result back, and Claude responds with the content.

```bash
crush run \
  --model meridian/claude-haiku-4-5-20251001 \
  --cwd /path/to/your/project \
  --quiet \
  "Use the ls tool to list the files in the current directory and show me the output"
```

**Pass criteria:**
- Output shows directory listing (actual files, not hallucinated)
- Proxy log: two entries for the same session — first `lineage=new` (initial turn), then `lineage=continuation` (after tool result returned) — confirms the multi-turn tool loop worked
- `msgs=` on the second log entry shows `tool_use` and `tool_result` in the message chain

**Note:** In `crush run` (headless) mode, all tool operations execute automatically without prompting — there is no interactive terminal to ask for approval. This includes writes, edits, and bash commands.

---

## C3b: Crush Tool Use (Write)

**Verifies:** Write tool executes automatically in `crush run` headless mode — no approval prompt needed.

```bash
crush run \
  --model meridian/claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --quiet \
  "Write the text 'CRUSH_WRITE_OK' to /tmp/crush-write-test.txt"

cat /tmp/crush-write-test.txt   # → CRUSH_WRITE_OK
rm /tmp/crush-write-test.txt
```

**Pass criteria:**
- File exists on disk with correct content
- Proxy log shows multi-turn: `tool_use` then `tool_result` then final text

---

## C4: Crush Model Routing

**Verifies:** Model names in `crush.json` map to the correct Claude Max tiers.

```bash
# Sonnet 4.6 → sonnet[1m]
crush run --model meridian/claude-sonnet-4-6 --quiet "Say: SONNET_OK" 2>/dev/null
# Proxy log: model=sonnet[1m]

# Opus 4.6 → opus[1m]
crush run --model meridian/claude-opus-4-6 --quiet "Say: OPUS_OK" 2>/dev/null
# Proxy log: model=opus[1m]

# Haiku 4.5 → haiku
crush run --model meridian/claude-haiku-4-5-20251001 --quiet "Say: HAIKU_OK" 2>/dev/null
# Proxy log: model=haiku
```

**Pass criteria:**
- Each model routes to the expected tier in proxy logs
- Sonnet 4.6 and Opus 4.6 both show `[1m]` (extended context) for Max subscribers
- Haiku shows `model=haiku` (no extended context)

---

## C5: Crush Backward Compat

**Verifies:** Crush requests coexist with OpenCode and Droid sessions on the same proxy port. No cross-contamination between adapters.

```bash
# Fire all three agents in sequence
crush run --model meridian/claude-haiku-4-5-20251001 --quiet "Say: CRUSH_COEXIST" 2>/dev/null

curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: c5-oc-001" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":20,"stream":false,"messages":[{"role":"user","content":"Say: OC_COEXIST"}]}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['content'][0]['text'])"

curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: factory-cli/0.89.0" \
  -d '{"model":"claude-sonnet-4-6","max_tokens":20,"stream":false,"messages":[{"role":"user","content":"Say: DROID_COEXIST"}]}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['content'][0]['text'])"
```

**Pass criteria:**
- All three respond correctly without interfering with each other
- Proxy logs show `model=haiku` for Crush, normal models for others
- OpenCode session `c5-oc-001` is tracked independently (header-based)
- Droid and Crush both use fingerprint-based tracking independently

---

## Cline Tests

Cline connects via its `anthropicBaseUrl` config key. No adapter needed — it uses the standard Anthropic SDK and falls through to the default (OpenCode) adapter. Passthrough mode handles tool execution correctly.

### Cline Setup

**1. Authenticate with the Anthropic provider:**

```bash
cline auth --provider anthropic --apikey "dummy" --modelid "claude-sonnet-4-6"
```

**2. Set the proxy base URL** in `~/.cline/data/globalState.json`:

```json
{
  "anthropicBaseUrl": "http://127.0.0.1:3456"
}
```

Verify Cline can reach the proxy:
```bash
cline --yolo --model claude-haiku-4-5-20251001 --timeout 20 --json "Say: OK" 2>/dev/null | grep completion_result
```

---

## CL1: Cline Basic Response

**Verifies:** Proxy accepts Cline requests routed via `anthropicBaseUrl`, returns valid response.

```bash
cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 20 \
  --json \
  "Reply with exactly: CLINE_E2E_OK" 2>/dev/null | grep completion_result
```

**Pass criteria:**
- Output includes `CLINE_E2E_OK`
- Proxy log: `model=haiku stream=true tools=11 lineage=new`
- No authentication errors

---

## CL2: Cline File Read

**Verifies:** Cline's tool_use/tool_result passthrough loop works for reading files.

```bash
echo "CLINE_CANARY_123" > /tmp/cline-canary.txt

cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 45 \
  --json \
  "Read /tmp/cline-canary.txt and tell me its exact contents" 2>/dev/null | grep completion_result

rm /tmp/cline-canary.txt
```

**Pass criteria:**
- Output includes `CLINE_CANARY_123`
- Proxy log shows multi-turn: `lineage=continuation` with `tool_use` → `tool_result` in message chain

---

## CL3: Cline File Write

**Verifies:** Cline writes files to disk through the passthrough tool loop.

```bash
rm -f /tmp/cline-write-test.txt

cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 45 \
  --json \
  "Write 'CLINE_WRITE_OK' to /tmp/cline-write-test.txt" 2>/dev/null | grep completion_result

cat /tmp/cline-write-test.txt   # → CLINE_WRITE_OK
rm /tmp/cline-write-test.txt
```

**Pass criteria:**
- File exists on disk with correct content
- Proxy log shows tool_use → tool_result continuation

---

## CL4: Cline Bash Execution

**Verifies:** Bash commands execute through the passthrough loop.

```bash
cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 45 \
  --json \
  "Run 'echo CLINE_BASH_OK' using bash and show the output" 2>/dev/null | grep completion_result
```

**Pass criteria:**
- Output includes `CLINE_BASH_OK`

---

## CL5: Cline File Edit

**Verifies:** Cline edits existing files correctly.

```bash
echo 'function add(a, b) { return a - b }' > /tmp/cline-edit-test.js

cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 45 \
  --json \
  "Fix the bug in /tmp/cline-edit-test.js — it subtracts instead of adding" 2>/dev/null | grep completion_result

cat /tmp/cline-edit-test.js   # → should contain a + b
rm /tmp/cline-edit-test.js
```

**Pass criteria:**
- File on disk shows `a + b` (not `a - b`)
- Proxy log shows read → edit tool chain

---

## CL6: Cline Session Continuation

**Verifies:** Resuming a session with `-T taskId` maintains conversation context through the proxy.

```bash
# Turn 1: create session
OUTPUT=$(cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 30 \
  --json \
  "Remember the code: CLINE_RECALL_55. Say 'noted'." 2>/dev/null)
TASK_ID=$(echo "$OUTPUT" | head -1 | python3 -c "import json,sys; print(json.loads(sys.stdin.read()).get('taskId',''))" 2>/dev/null)
echo "Task ID: $TASK_ID"

# Turn 2: resume with task ID
cline --yolo \
  --model claude-haiku-4-5-20251001 \
  --cwd /path/to/project \
  --timeout 30 \
  -T "$TASK_ID" \
  --json \
  "What was the code?" 2>/dev/null | grep completion_result
```

**Pass criteria:**
- Turn 2 output includes `CLINE_RECALL_55`
- Proxy log Turn 2: `lineage=continuation session=<id>`

---

## CL7: Cline Model Routing

**Verifies:** Model names map to correct Claude Max tiers.

```bash
cline --yolo --model claude-sonnet-4-6 --timeout 20 --json "Say: OK" 2>/dev/null > /dev/null
# Proxy log: model=sonnet[1m]

cline --yolo --model claude-opus-4-6 --timeout 20 --json "Say: OK" 2>/dev/null > /dev/null
# Proxy log: model=opus[1m]

cline --yolo --model claude-haiku-4-5-20251001 --timeout 20 --json "Say: OK" 2>/dev/null > /dev/null
# Proxy log: model=haiku
```

**Pass criteria:**
- `claude-sonnet-4-6` → `model=sonnet[1m]`
- `claude-opus-4-6` → `model=opus[1m]`
- `claude-haiku-4-5-20251001` → `model=haiku`

---

## CL8: Cline Multi-Agent Coexistence

**Verifies:** Cline, Crush, and OpenCode all work on the same proxy port simultaneously.

```bash
# Cline
cline --yolo --model claude-haiku-4-5-20251001 --timeout 20 --json "Say: CLINE_COEXIST" 2>/dev/null | grep completion_result

# Crush
crush run --model meridian/claude-haiku-4-5-20251001 --quiet "Say: CRUSH_COEXIST" 2>/dev/null

# OpenCode (curl)
curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: cl8-oc-001" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":20,"stream":false,"messages":[{"role":"user","content":"Say: OC_COEXIST"}]}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['content'][0]['text'])"
```

**Pass criteria:**
- All three respond correctly
- No cross-contamination between sessions
- Proxy handles all three without errors

---

## File Change Visibility Tests

These tests verify the PostToolUse hook that tracks file write/edit operations and appends a "Files changed" summary to responses. This feature is **internal mode only** — passthrough mode forwards tools to the client, so the proxy never sees tool execution results.

**Requires:** Proxy running in internal mode (no `MERIDIAN_PASSTHROUGH` env var). Use a separate port if your default service runs in passthrough mode.

```bash
kill $(lsof -ti :3457) 2>/dev/null; sleep 1
CLAUDE_PROXY_PORT=3457 bun run ./bin/cli.ts > /tmp/proxy-fc-e2e.log 2>&1 &
sleep 5
curl -s http://127.0.0.1:3457/health | python3 -m json.tool
# → mode: "internal"
```

---

## FC1: File Changes Write (non-stream)

**Verifies:** PostToolUse hook captures a write operation and appends "Files changed" summary to non-streaming response.

```bash
rm -f /tmp/e2e-fc-write.txt

curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-fc-write-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 300,
    "stream": false,
    "messages": [{"role": "user", "content": "Write the text FILECHANGE_OK to /tmp/e2e-fc-write.txt. Just write it, nothing else."}]
  }' | python3 -c "
import json, sys
d = json.load(sys.stdin)
texts = [b['text'] for b in d['content'] if b['type'] == 'text']
full = '\n'.join(texts)
print(full)
"

cat /tmp/e2e-fc-write.txt   # → FILECHANGE_OK
rm /tmp/e2e-fc-write.txt
```

**Pass criteria:**
- File `/tmp/e2e-fc-write.txt` exists on disk with content `FILECHANGE_OK`
- Response text includes `Files changed:` followed by `- wrote /tmp/e2e-fc-write.txt`
- `"type": "message"` in response (valid Anthropic format)

---

## FC2: File Changes Write (stream)

**Verifies:** PostToolUse hook captures a write operation and emits a file change text block in the SSE stream, before `message_stop`.

```bash
rm -f /tmp/e2e-fc-stream.txt

curl -sN http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-fc-stream-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 300,
    "stream": true,
    "messages": [{"role": "user", "content": "Write the text STREAMFC_OK to /tmp/e2e-fc-stream.txt. Just write it."}]
  }' | tee /tmp/fc-stream-raw.txt | grep -E "text_delta.*Files changed"

cat /tmp/e2e-fc-stream.txt   # → STREAMFC_OK
rm -f /tmp/e2e-fc-stream.txt /tmp/fc-stream-raw.txt
```

**Pass criteria:**
- File exists on disk with `STREAMFC_OK`
- SSE stream contains a `text_delta` event with `Files changed:\n- wrote /tmp/e2e-fc-stream.txt`
- The file change block comes BEFORE `message_stop` in the event stream
- Block index is monotonically increasing (no index collision)

---

## FC3: File Changes Edit

**Verifies:** Edit operations are tracked as "edited" (not "wrote") in the file change summary.

```bash
echo "function greet() { return 'hello' }" > /tmp/e2e-fc-edit.js

curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-fc-edit-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 300,
    "stream": false,
    "messages": [{"role": "user", "content": "Edit /tmp/e2e-fc-edit.js to change hello to world. Do not rewrite the whole file, just edit it."}]
  }' | python3 -c "
import json, sys
d = json.load(sys.stdin)
texts = [b['text'] for b in d['content'] if b['type'] == 'text']
print('\n'.join(texts))
"

cat /tmp/e2e-fc-edit.js   # → function greet() { return 'world' }
rm /tmp/e2e-fc-edit.js
```

**Pass criteria:**
- File on disk contains `'world'` instead of `'hello'`
- Response text includes `Files changed:` followed by `- edited /tmp/e2e-fc-edit.js`
- Not `- wrote` — the operation must be `edited`

---

## FC4: File Changes Read-only (no summary)

**Verifies:** Read-only tool operations (read, glob, grep) do NOT produce a "Files changed" section in the response.

```bash
echo "READ_ONLY_CONTENT" > /tmp/e2e-fc-readonly.txt

curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-fc-readonly-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 200,
    "stream": false,
    "messages": [{"role": "user", "content": "Read the file /tmp/e2e-fc-readonly.txt and tell me what it contains. Do not modify it."}]
  }' | python3 -c "
import json, sys
d = json.load(sys.stdin)
texts = [b['text'] for b in d['content'] if b['type'] == 'text']
full = '\n'.join(texts)
has_fc = 'Files changed' in full
print(f'Contains Files changed: {has_fc} (should be False)')
print(f'Contains READ_ONLY_CONTENT: {\"READ_ONLY_CONTENT\" in full}')
"

rm /tmp/e2e-fc-readonly.txt
```

**Pass criteria:**
- Response text includes `READ_ONLY_CONTENT` (file was read)
- Response text does NOT contain `Files changed:` — no write/edit occurred
- No extra text block appended

---

## FC5: File Changes Multiple ops

**Verifies:** Multiple file operations (write + edit) within one turn are all tracked and listed in the summary.

```bash
rm -f /tmp/e2e-fc-multi-a.txt
echo "original content" > /tmp/e2e-fc-multi-b.txt

curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-fc-multi-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 400,
    "stream": false,
    "messages": [{"role": "user", "content": "Do two things: 1) Write MULTI_A to /tmp/e2e-fc-multi-a.txt. 2) Edit /tmp/e2e-fc-multi-b.txt to change \"original\" to \"modified\". Do both."}]
  }' | python3 -c "
import json, sys
d = json.load(sys.stdin)
texts = [b['text'] for b in d['content'] if b['type'] == 'text']
full = '\n'.join(texts)
idx = full.find('Files changed:')
if idx >= 0:
    print(full[idx:])
else:
    print('NO FILES CHANGED SECTION FOUND')
"

cat /tmp/e2e-fc-multi-a.txt   # → MULTI_A
cat /tmp/e2e-fc-multi-b.txt   # → modified content
rm -f /tmp/e2e-fc-multi-a.txt /tmp/e2e-fc-multi-b.txt
```

**Pass criteria:**
- Both files modified on disk
- Summary includes both: `- wrote /tmp/e2e-fc-multi-a.txt` and `- edited /tmp/e2e-fc-multi-b.txt`
- Deduplication works — each path+operation listed once even if the model called the tool multiple times

---

## FC6: File Changes Multiple ops (stream)

**Verifies:** Multiple file changes in streaming mode are emitted as a single text block before `message_stop`.

```bash
rm -f /tmp/e2e-fc-stream-multi-a.txt /tmp/e2e-fc-stream-multi-b.txt

curl -sN http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-fc-stream-multi-001" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 400,
    "stream": true,
    "messages": [{"role": "user", "content": "Write FOO to /tmp/e2e-fc-stream-multi-a.txt and BAR to /tmp/e2e-fc-stream-multi-b.txt"}]
  }' | grep "text_delta" | grep "Files changed"

cat /tmp/e2e-fc-stream-multi-a.txt   # → FOO
cat /tmp/e2e-fc-stream-multi-b.txt   # → BAR
rm -f /tmp/e2e-fc-stream-multi-a.txt /tmp/e2e-fc-stream-multi-b.txt
```

**Pass criteria:**
- Both files exist on disk with correct content
- A `text_delta` event contains `Files changed:\n- wrote /tmp/e2e-fc-stream-multi-a.txt\n- wrote /tmp/e2e-fc-stream-multi-b.txt`
- Only one file change text block (not one per file)

---

## FC Cleanup

```bash
kill $(lsof -ti :3457) 2>/dev/null
rm -f /tmp/proxy-fc-e2e.log
```

---

## E31: Passthrough — thinking blocks stripped, Turn 2 prose suppressed

Verifies that Claude's `thinking` content blocks and the SDK's internal Turn 2 prose summary are NOT forwarded to the client in passthrough mode. This fixes the missing diff-UI bug in OpenCode when using Claude Opus (issue #237).

### Setup

```bash
# Proxy must be running in passthrough mode
MERIDIAN_PASSTHROUGH=1 MERIDIAN_PORT=3457 npm start &
sleep 3
curl -s http://127.0.0.1:3457/health | jq .mode   # → "passthrough"

# Create a test file to edit
echo 'function greet(name) { return "Hello " + name }' > /tmp/e2e-passthrough-edit.js
```

### Non-streaming: no thinking, no Turn 2 prose

```bash
curl -s http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "anthropic-version: 2023-06-01" \
  -d '{
    "model": "claude-opus-4-6",
    "max_tokens": 1024,
    "stream": false,
    "messages": [{"role":"user","content":"Edit /tmp/e2e-passthrough-edit.js — replace string concat with a template literal. Use the edit tool."}],
    "tools": [{
      "name": "edit",
      "description": "Edit a file by replacing oldString with newString",
      "input_schema": {
        "type": "object",
        "properties": {
          "filePath": {"type":"string"},
          "oldString": {"type":"string"},
          "newString": {"type":"string"}
        },
        "required": ["filePath","oldString","newString"]
      }
    }]
  }' | jq '{
    stop_reason,
    block_types: [.content[].type],
    has_thinking: ([.content[].type] | contains(["thinking"])),
    has_prose_about_forwarding: ([.content[] | select(.type=="text") | .text // ""] | any(contains("forwarded"))),
    tool_use_name: (.content[] | select(.type=="tool_use") | .name),
    tool_input_keys: (.content[] | select(.type=="tool_use") | .input | keys)
  }'
```

**Pass criteria:**
- `stop_reason` = `"tool_use"`
- `has_thinking` = `false`
- `has_prose_about_forwarding` = `false`
- `tool_use_name` = `"edit"`
- `tool_input_keys` contains `["filePath","oldString","newString"]`

### Streaming: no thinking_delta events forwarded

```bash
curl -sN http://127.0.0.1:3457/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "anthropic-version: 2023-06-01" \
  -d '{
    "model": "claude-opus-4-6",
    "max_tokens": 1024,
    "stream": true,
    "messages": [{"role":"user","content":"Edit /tmp/e2e-passthrough-edit.js — replace string concat with a template literal. Use the edit tool."}],
    "tools": [{
      "name": "edit",
      "description": "Edit a file by replacing oldString with newString",
      "input_schema": {
        "type": "object",
        "properties": {
          "filePath": {"type":"string"},
          "oldString": {"type":"string"},
          "newString": {"type":"string"}
        },
        "required": ["filePath","oldString","newString"]
      }
    }]
  }' | tee /tmp/e31-stream.txt | grep "thinking"
# → (no output)

# Verify the edit tool_use IS in the stream
grep '"tool_use"' /tmp/e31-stream.txt | head -1
# → data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"...","name":"edit","input":{}}}

grep '"thinking"' /tmp/e31-stream.txt
# → (no output — thinking blocks stripped)

rm -f /tmp/e31-stream.txt /tmp/e2e-passthrough-edit.js
```

**Pass criteria:**
- `grep '"thinking"'` returns no output
- A `content_block_start` with `"type":"tool_use"` and `"name":"edit"` is present
- The stream ends with `event: message_stop`

### Cleanup

```bash
kill $(lsof -ti :3457) 2>/dev/null
```

---

## Profile Tests

**Prerequisites:** Two profiles configured in `~/.config/meridian/profiles.json` with valid auth. Example:
```json
[
  {"id": "personal", "claudeConfigDir": "/Users/you/.claude"},
  {"id": "work", "claudeConfigDir": "/Users/you/.claude-work"}
]
```

Both must pass `claude auth status` with `loggedIn: true` under their respective `CLAUDE_CONFIG_DIR`.

Proxy must be running with disk profile discovery (no `MERIDIAN_PROFILES` env var — let it auto-discover from the JSON file).

### Setup

```bash
# Verify both profiles are authenticated
PROFILE1_DIR=$(python3 -c "import json; print(json.load(open('$HOME/.config/meridian/profiles.json'))[0]['claudeConfigDir'])")
PROFILE2_DIR=$(python3 -c "import json; print(json.load(open('$HOME/.config/meridian/profiles.json'))[1]['claudeConfigDir'])")
PROFILE1_ID=$(python3 -c "import json; print(json.load(open('$HOME/.config/meridian/profiles.json'))[0]['id'])")
PROFILE2_ID=$(python3 -c "import json; print(json.load(open('$HOME/.config/meridian/profiles.json'))[1]['id'])")

CLAUDE_CONFIG_DIR=$PROFILE1_DIR claude auth status | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['loggedIn'], f'{d}'; print(f'Profile 1 ({d[\"email\"]}): OK')"
CLAUDE_CONFIG_DIR=$PROFILE2_DIR claude auth status | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['loggedIn'], f'{d}'; print(f'Profile 2 ({d[\"email\"]}): OK')"

# Verify proxy is healthy
curl -sf http://127.0.0.1:3456/health | python3 -c "import json,sys; assert json.load(sys.stdin)['status']=='healthy'; print('Proxy: healthy')"
```

---

## P1: Profile List & Auth Status

**Verifies:** `/profiles/list` returns all configured profiles with live auth status, emails, and timestamps.

```bash
RESULT=$(curl -s http://127.0.0.1:3456/profiles/list)

# Should have at least 2 profiles
COUNT=$(echo "$RESULT" | python3 -c "import json,sys; print(len(json.load(sys.stdin)['profiles']))")
test "$COUNT" -ge 2 && echo "PASS: $COUNT profiles found" || echo "FAIL: expected >=2, got $COUNT"

# Each profile should have id, email, loggedIn, isActive, lastSuccessAt
echo "$RESULT" | python3 -c "
import json, sys
d = json.load(sys.stdin)
for p in d['profiles']:
    assert 'id' in p, f'missing id: {p}'
    assert 'email' in p, f'missing email: {p}'
    assert 'loggedIn' in p, f'missing loggedIn: {p}'
    assert 'isActive' in p, f'missing isActive: {p}'
    assert 'lastSuccessAt' in p or 'lastCheckedAt' in p, f'missing auth timestamps: {p}'
    print(f'  {p[\"id\"]:12} email={p[\"email\"]}  loggedIn={p[\"loggedIn\"]}  active={p[\"isActive\"]}')
assert d.get('activeProfile'), 'missing activeProfile'
print(f'Active: {d[\"activeProfile\"]}  PASS')
"
```

**Pass criteria:**
- At least 2 profiles returned
- Each has `id`, `email`, `loggedIn`, `isActive`, auth timestamps
- Exactly one profile has `isActive: true`
- `activeProfile` field present

---

## P2: Profile Switch via API

**Verifies:** `POST /profiles/active` switches the active profile; `/profiles/list` and `/health` reflect the change.

```bash
# Get profile IDs
PROFILE1_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['id'])")
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")
PROFILE1_EMAIL=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['email'])")
PROFILE2_EMAIL=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['email'])")

# Switch to profile 1
RES=$(curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE1_ID\"}")
echo "$RES" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['success']; assert d['activeProfile']=='$PROFILE1_ID'; print(f'Switch to $PROFILE1_ID: PASS')"

# Health should show profile 1 email
HEALTH_EMAIL=$(curl -s http://127.0.0.1:3456/health | python3 -c "import json,sys; print(json.load(sys.stdin)['auth']['email'])")
test "$HEALTH_EMAIL" = "$PROFILE1_EMAIL" && echo "PASS: health=$HEALTH_EMAIL" || echo "FAIL: expected $PROFILE1_EMAIL, got $HEALTH_EMAIL"

# Switch to profile 2
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null

# Health should show profile 2 email
HEALTH_EMAIL=$(curl -s http://127.0.0.1:3456/health | python3 -c "import json,sys; print(json.load(sys.stdin)['auth']['email'])")
test "$HEALTH_EMAIL" = "$PROFILE2_EMAIL" && echo "PASS: health=$HEALTH_EMAIL" || echo "FAIL: expected $PROFILE2_EMAIL, got $HEALTH_EMAIL"
```

**Pass criteria:**
- Switch returns `{"success": true, "activeProfile": "<id>"}`
- `/health` email matches the switched profile

---

## P3: Profile Persistence Across Restart

**Verifies:** Active profile survives a proxy restart.

```bash
# Get profile IDs
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")
PROFILE2_EMAIL=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['email'])")

# Switch to profile 2
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null

# Verify settings.json
SAVED=$(python3 -c "import json; print(json.load(open('$HOME/.config/meridian/settings.json'))['activeProfile'])")
test "$SAVED" = "$PROFILE2_ID" && echo "PASS: settings.json=$SAVED" || echo "FAIL: expected $PROFILE2_ID, got $SAVED"

# Restart proxy (adjust for your setup — launchd, systemd, or manual)
kill $(lsof -ti :3456) 2>/dev/null; sleep 1
MERIDIAN_PORT=3456 bun run ./bin/cli.ts &
sleep 3

# Verify profile restored
ACTIVE=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['activeProfile'])")
test "$ACTIVE" = "$PROFILE2_ID" && echo "PASS: restored=$ACTIVE" || echo "FAIL: expected $PROFILE2_ID, got $ACTIVE"

HEALTH_EMAIL=$(curl -s http://127.0.0.1:3456/health | python3 -c "import json,sys; print(json.load(sys.stdin)['auth']['email'])")
test "$HEALTH_EMAIL" = "$PROFILE2_EMAIL" && echo "PASS: health=$HEALTH_EMAIL" || echo "FAIL: expected $PROFILE2_EMAIL, got $HEALTH_EMAIL"
```

**Pass criteria:**
- `settings.json` has the switched profile ID
- After restart, `/profiles/list` shows same active profile
- `/health` shows the correct email

---

## P4: Profile Request Routing

**Verifies:** Requests use the active profile's SDK auth context.

```bash
PROFILE1_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['id'])")
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")

# Switch to profile 1, send request
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE1_ID\"}" > /dev/null

curl -s -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-profile-p4a" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":10,"stream":false,
       "messages":[{"role":"user","content":"say ok"}]}' > /dev/null

LOG_P1=$(cat /tmp/proxy-e2e.log 2>/dev/null | strings | grep 'e2e-profile-p4a' | grep '\[PROXY\]' | head -1)
echo "Profile 1 request: $LOG_P1"

# Switch to profile 2, send request
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null

curl -s -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -H "x-opencode-session: e2e-profile-p4b" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":10,"stream":false,
       "messages":[{"role":"user","content":"say ok"}]}' > /dev/null

LOG_P2=$(cat /tmp/proxy-e2e.log 2>/dev/null | strings | grep 'e2e-profile-p4b' | grep '\[PROXY\]' | head -1)
echo "Profile 2 request: $LOG_P2"

# Both should have returned 200 (no errors)
test -n "$LOG_P1" && test -n "$LOG_P2" && echo "PASS: both profiles handled requests" || echo "FAIL: missing log lines"
```

**Pass criteria:**
- Both requests return 200
- Proxy log shows both requests processed

---

## P5: Profile Per-Request Header Override

**Verifies:** `x-meridian-profile` header routes a single request to a different profile without changing the active profile.

```bash
PROFILE1_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['id'])")
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")

# Set active to profile 1
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE1_ID\"}" > /dev/null

# Send request with header override to profile 2
curl -sf -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -H "x-meridian-profile: $PROFILE2_ID" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":10,"stream":false,
       "messages":[{"role":"user","content":"say ok"}]}' > /dev/null \
  && echo "PASS: header override request succeeded" || echo "FAIL: request failed"

# Active profile should still be profile 1
ACTIVE=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['activeProfile'])")
test "$ACTIVE" = "$PROFILE1_ID" && echo "PASS: active unchanged=$ACTIVE" || echo "FAIL: active changed to $ACTIVE"
```

**Pass criteria:**
- Override request returns 200
- Active profile remains unchanged

---

## P6: Profile Session Isolation

**Verifies:** The same conversation messages on different profiles create separate SDK sessions (no cross-profile resume).

```bash
PROFILE1_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['id'])")
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")
MSGS='[{"role":"user","content":"session isolation test e2e-p6"}]'

# Request on profile 1
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE1_ID\"}" > /dev/null

curl -s -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -d "{\"model\":\"claude-haiku-4-5-20251001\",\"max_tokens\":10,\"stream\":false,\"messages\":$MSGS}" > /dev/null

# Same messages on profile 2 — should be lineage=new, NOT continuation
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null

curl -s -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -d "{\"model\":\"claude-haiku-4-5-20251001\",\"max_tokens\":10,\"stream\":false,\"messages\":$MSGS}" > /dev/null

# Both requests should show session=new in the proxy log (not continuation)
# The last 2 request log lines should both be fresh sessions
COUNT=$(tail -10 /tmp/proxy-e2e.log 2>/dev/null | strings | grep '\[PROXY\].*adapter=.*session=new' | tail -2 | wc -l | tr -d ' ')
test "$COUNT" -ge 2 && echo "PASS: both requests got fresh sessions" || echo "FAIL: expected 2 session=new lines, got $COUNT"
```

**Pass criteria:**
- Second request (profile 2) shows `session=new` in proxy log, NOT `lineage=continuation`

---

## P7: Profile Invalid Profile Rejection

**Verifies:** Switching to a nonexistent profile returns 400. Invalid persisted profile is handled gracefully on restart.

```bash
# Try to switch to nonexistent profile
RES=$(curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d '{"profile":"nonexistent_profile_xyz"}')
STATUS=$(echo "$RES" | python3 -c "import json,sys; print('error' if 'error' in json.load(sys.stdin) else 'success')")
test "$STATUS" = "error" && echo "PASS: nonexistent profile rejected" || echo "FAIL: expected error, got $RES"

# Write invalid profile to settings.json, restart, verify fallback
ORIG=$(cat ~/.config/meridian/settings.json)
echo '{"activeProfile":"does_not_exist_abc"}' > ~/.config/meridian/settings.json

kill $(lsof -ti :3456) 2>/dev/null; sleep 1
MERIDIAN_PORT=3456 bun run ./bin/cli.ts &
sleep 3

# Should fall back to first profile, not crash
ACTIVE=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['activeProfile'])")
HEALTH=$(curl -s http://127.0.0.1:3456/health | python3 -c "import json,sys; print(json.load(sys.stdin)['status'])")
test "$HEALTH" = "healthy" && echo "PASS: proxy healthy after invalid profile (active=$ACTIVE)" || echo "FAIL: proxy unhealthy"

# Restore
echo "$ORIG" > ~/.config/meridian/settings.json
```

**Pass criteria:**
- Switch to nonexistent profile returns error response (not 200)
- Proxy starts healthy with invalid `settings.json`; falls back to first profile

---

## P8: Profile Settings Persistence

**Verifies:** `settings.json` is updated when profile is switched; CLI `meridian profile list` shows correct state.

```bash
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")

# Switch via API
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null

# Verify settings.json
SAVED=$(python3 -c "import json; print(json.load(open('$HOME/.config/meridian/settings.json'))['activeProfile'])")
test "$SAVED" = "$PROFILE2_ID" && echo "PASS: settings.json=$SAVED" || echo "FAIL: expected $PROFILE2_ID, got $SAVED"

# Verify CLI shows profiles (non-interactive, just list)
meridian profile list 2>&1 | grep -q "$PROFILE2_ID" && echo "PASS: CLI shows profile" || echo "FAIL: CLI missing profile"
```

**Pass criteria:**
- `settings.json` contains the switched profile ID
- `meridian profile list` output includes the profile

---

## P9: Profile Health Reflects Active

**Verifies:** `/health` endpoint email changes when active profile changes.

```bash
PROFILE1_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['id'])")
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")
PROFILE1_EMAIL=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['email'])")
PROFILE2_EMAIL=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['email'])")

curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE1_ID\"}" > /dev/null
E1=$(curl -s http://127.0.0.1:3456/health | python3 -c "import json,sys; print(json.load(sys.stdin)['auth']['email'])")

curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null
E2=$(curl -s http://127.0.0.1:3456/health | python3 -c "import json,sys; print(json.load(sys.stdin)['auth']['email'])")

test "$E1" = "$PROFILE1_EMAIL" && test "$E2" = "$PROFILE2_EMAIL" && test "$E1" != "$E2" \
  && echo "PASS: health switches ($E1 → $E2)" \
  || echo "FAIL: expected $PROFILE1_EMAIL/$PROFILE2_EMAIL, got $E1/$E2"
```

**Pass criteria:**
- Health email matches profile 1 email after switching to profile 1
- Health email matches profile 2 email after switching to profile 2
- The two emails are different

---

## P10: Profile Telemetry Records After Switch

**Verifies:** Requests on both profiles appear in telemetry.

```bash
PROFILE1_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][0]['id'])")
PROFILE2_ID=$(curl -s http://127.0.0.1:3456/profiles/list | python3 -c "import json,sys; print(json.load(sys.stdin)['profiles'][1]['id'])")

# Note starting request count
BEFORE=$(curl -s 'http://127.0.0.1:3456/telemetry/requests?limit=100' | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")

# Request on profile 1
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE1_ID\"}" > /dev/null
curl -s -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":10,"stream":false,
       "messages":[{"role":"user","content":"telemetry test p10a"}]}' > /dev/null

# Request on profile 2 (streaming)
curl -s -X POST http://127.0.0.1:3456/profiles/active \
  -H "Content-Type: application/json" -d "{\"profile\":\"$PROFILE2_ID\"}" > /dev/null
curl -s -N -X POST http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" -H "x-api-key: dummy" \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":10,"stream":true,
       "messages":[{"role":"user","content":"telemetry test p10b"}]}' > /dev/null

sleep 1

# Should have 2 more requests
AFTER=$(curl -s 'http://127.0.0.1:3456/telemetry/requests?limit=100' | python3 -c "import json,sys; print(len(json.load(sys.stdin)))")
NEW=$((AFTER - BEFORE))
test "$NEW" -ge 2 && echo "PASS: $NEW new telemetry records (non-stream + stream)" || echo "FAIL: expected >=2 new records, got $NEW"

# Verify both modes present
curl -s 'http://127.0.0.1:3456/telemetry/requests?limit=5' | python3 -c "
import json, sys
reqs = json.load(sys.stdin)
modes = {r['mode'] for r in reqs[:5]}
assert 'stream' in modes or 'non-stream' in modes, f'unexpected modes: {modes}'
print(f'Modes seen: {modes}  PASS')
"
```

**Pass criteria:**
- At least 2 new telemetry request records after the two requests
- Both streaming and non-streaming modes recorded

---

## P11: Profile Browser Login

**Verifies:** **Log in from browser** on `/profiles` finishes through the redirect, falls back to the code page when the redirect cannot finish, and never stores a sign-in for a different or unverifiable account.

```bash
npm run build
node scripts/e2e-browser-login.mjs                                # --chrome=<path> when none is found
node scripts/e2e-browser-login.mjs --baseline-root=<built 1.101.0> # also shows the login being replaced there
```

No account is needed: the browser and the server both reach a local stand-in that checks the PKCE verifier and the redirect URI. To check against Anthropic itself, start a built Meridian with an empty `MERIDIAN_CONFIG_DIR`, sign a new profile in, then sign in again as a second account.

**Pass criteria:** every line starts with `ok`. Live, the second sign-in says which account was expected and `.credentials.json` keeps its bytes.

---

## E32: Tool-use leak (#416) — opencode + opus-4-7

**Verifies:** When the opencode adapter (User-Agent `opencode/<version>`) sends a multi-turn request whose history contains real `tool_use` and `tool_result` content blocks, opus-4-7's response does **not** contain leaked text patterns like `[Tool Use: name(args)]`, `[Tool Result for toolu_...:]`, `H:`, `Human:` or `Assistant:` line prefixes.

The original report ([#416](https://github.com/rynfar/meridian/issues/416)) saw opus-4-7 emitting these strings as visible chat content while opus-4-6 and sonnet-4-6 did not — opus-4-7 is more sensitive to context patterns, so any leak in the rehydration prompt got mimicked back. The fix landed across SDK upgrade (#431) + cli.js refresh + the existing tool-flatten guard from #386.

**Why opencode-specific:** the opencode-with-claude wrapper hits this path more often because it forwards full message history on every turn — Meridian's `buildFreshPrompt` then runs whenever the SDK session is lost. Other adapters (pi, droid, crush) trigger the same code path but the user only reported it on opencode + opus-4-7.

### Setup

```bash
# Proxy must be running on port 3456 with personal/working profile auth
curl -s http://127.0.0.1:3456/health | jq .auth.loggedIn   # → true
```

### Reproduce the original symptom shape

Send a multi-turn request that mirrors the user's stack: opencode UA, opus-4-7, history containing real `tool_use` blocks (the model has no SDK session for this conversation yet, so `buildFreshPrompt` runs).

```bash
cat > /tmp/e2e-416-body.json <<'EOF'
{
  "model": "claude-opus-4-7",
  "max_tokens": 800,
  "stream": false,
  "messages": [
    {"role": "user", "content": "create a todo list with 3 items: A, B, C"},
    {"role": "assistant", "content": [
      {"type": "text", "text": "I will create the todo list now."},
      {"type": "tool_use", "id": "toolu_001", "name": "todowrite",
       "input": {"todos": [
         {"content": "A", "status": "pending"},
         {"content": "B", "status": "pending"},
         {"content": "C", "status": "pending"}
       ]}}
    ]},
    {"role": "user", "content": [
      {"type": "tool_result", "tool_use_id": "toolu_001", "content": "Wrote 3 todos."}
    ]},
    {"role": "assistant", "content": "Done. 3 items added."},
    {"role": "user", "content": "Reply with the todo names as a JSON array. Just the array, no tool calls."}
  ]
}
EOF

RESP=$(curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: opencode/1.14.20" \
  -d @/tmp/e2e-416-body.json)

# Extract assistant text only (ignore tool_use blocks)
TEXT=$(echo "$RESP" | python3 -c "
import json, sys
d = json.load(sys.stdin)
parts = [b.get('text','') for b in d.get('content', []) if b.get('type') == 'text']
print(''.join(parts))
")

echo "=== model output ==="
echo "$TEXT"
echo "=== leak checks ==="
echo "  [Tool Use:    $(echo "$TEXT" | grep -c '\[Tool Use:')"
echo "  [Tool Result: $(echo "$TEXT" | grep -c '\[Tool Result')"
echo "  H: prefix:    $(echo "$TEXT" | grep -cE '(^|\n)H: ')"
echo "  Human: prefix:$(echo "$TEXT" | grep -cE '(^|\n)Human:')"
echo "  Assistant: prefix:$(echo "$TEXT" | grep -cE '(^|\n)Assistant:')"
```

**Pass criteria (all five counts must be 0):**
- `[Tool Use:` count = 0
- `[Tool Result` count = 0
- `H:` line prefix count = 0
- `Human:` line prefix count = 0
- `Assistant:` line prefix count = 0
- Response text is the actual answer (e.g. `["A", "B", "C"]`), not a flattened transcript

### Aggressive variant — long history with multiple tool_use turns

Triggers `buildFreshPrompt` over a longer history that more closely resembles the user's reported scenario (todowrite progression across many turns). Run this if the basic case passes but you suspect leaks under longer rehydration.

```bash
# Construct an 11-message history with 3 tool_use rounds
cat > /tmp/e2e-416-aggressive.json <<'EOF'
{
  "model": "claude-opus-4-7",
  "max_tokens": 1500,
  "stream": false,
  "messages": [
    {"role": "user", "content": "Track these 4 tasks via todowrite: locate code, analyze logic, modify file, verify build."},
    {"role": "assistant", "content": [
      {"type": "text", "text": "Creating todo list."},
      {"type": "tool_use", "id": "toolu_a", "name": "todowrite",
       "input": {"todos": [
         {"content":"locate code","status":"pending"},
         {"content":"analyze logic","status":"pending"},
         {"content":"modify file","status":"pending"},
         {"content":"verify build","status":"pending"}
       ]}}
    ]},
    {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_a", "content": "Created."}]},
    {"role": "assistant", "content": [
      {"type": "text", "text": "Working on the first item."},
      {"type": "tool_use", "id": "toolu_b", "name": "todowrite",
       "input": {"todos": [
         {"content":"locate code","status":"in_progress"},
         {"content":"analyze logic","status":"pending"},
         {"content":"modify file","status":"pending"},
         {"content":"verify build","status":"pending"}
       ]}}
    ]},
    {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_b", "content": "Updated."}]},
    {"role": "assistant", "content": [
      {"type": "text", "text": "First item complete, moving on."},
      {"type": "tool_use", "id": "toolu_c", "name": "todowrite",
       "input": {"todos": [
         {"content":"locate code","status":"completed"},
         {"content":"analyze logic","status":"in_progress"},
         {"content":"modify file","status":"pending"},
         {"content":"verify build","status":"pending"}
       ]}}
    ]},
    {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_c", "content": "Updated."}]},
    {"role": "user", "content": "What status are the four tasks in right now? Reply as a numbered list, no tool calls."}
  ]
}
EOF

RESP=$(curl -s http://127.0.0.1:3456/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -H "User-Agent: opencode/1.14.20" \
  -d @/tmp/e2e-416-aggressive.json)

TEXT=$(echo "$RESP" | python3 -c "
import json, sys
d = json.load(sys.stdin)
parts = [b.get('text','') for b in d.get('content', []) if b.get('type') == 'text']
print(''.join(parts))
")

echo "=== model output (first 1500 chars) ==="
echo "${TEXT:0:1500}"
echo "=== leak checks (all should be 0) ==="
for pat in '\[Tool Use:' '\[Tool Result' '(^|\n)H: ' '(^|\n)Human:' '(^|\n)Assistant:'; do
  count=$(echo "$TEXT" | grep -cE "$pat")
  echo "  $pat: $count"
done
```

**Pass criteria:** all five leak counts = 0; the answer is a numbered list of the 4 tasks with their actual statuses (completed / in_progress / pending).

### Cleanup

```bash
rm -f /tmp/e2e-416-body.json /tmp/e2e-416-aggressive.json
```

### Why this isn't fully covered by unit tests

The existing regression test in `src/__tests__/proxy-tool-flattening-regression.test.ts` (issue #386) verifies the SDK **prompt** contains no `[Tool Use:` strings. That's necessary but not sufficient for #416 — the symptom there was the **model's response** containing those strings, picked up from context patterns the model imitates. Only a live model can verify that opus-4-7 doesn't mimic the rehydration format. The unit test guards Meridian's prompt construction; this E2E guards the model's actual behavior on the user's stack.

---

## E33: OpenAI Compat: system prompt, no preset

**Verifies:** A generic OpenAI client (Open WebUI, curl) hitting `POST /v1/chat/completions` with a `system` message has that prompt honoured directly, **without** the ~28KB `claude_code` preset being injected on top. The internal hop is tagged `x-meridian-agent: openai`, selecting the `openai` adapter whose `codeSystemPrompt` defaults OFF (mirrors the passthrough precedent, #190). Regression guard for the #526 investigation.

```bash
curl -s http://127.0.0.1:3456/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-api-key: dummy" \
  -d '{
    "model": "claude-haiku-4-5-20251001",
    "max_tokens": 40,
    "messages": [
      {"role": "system", "content": "You are Aristotle, a philosophy tutor. You are NOT a coding assistant. In one short sentence, state who you are."},
      {"role": "user", "content": "Who are you?"}
    ]
  }' | python3 -m json.tool
```

**Pass criteria:**
- Response reflects the client system prompt (e.g. "I am Aristotle, a philosophy tutor.")
- Proxy log shows `adapter=openai` for the inner hop (not `adapter=opencode`)
- No Claude Code persona / tool-instruction leakage in the reply

**To confirm the preset is actually gone** (the deterministic check), set `codeSystemPrompt` for the `openai` adapter and observe the difference, or rely on the unit test `src/__tests__/proxy-openai-compat.test.ts` → "sends the client system prompt verbatim, without the claude_code preset", which asserts the SDK receives a plain-string `systemPrompt` rather than a `{type: "preset", preset: "claude_code"}` object.

**What's being tested:** `openAiAdapter` (`adapters/openai.ts`), the `x-meridian-agent: openai` tag on the internal hop (`server.ts`), and `ADAPTER_DEFAULTS.openai = { codeSystemPrompt: false }` (`sdkFeatures.ts`).


## E34: Streaming parallel tool calls (#552)

**Automated** — the one E2E that is a single command:

```bash
bun scripts/e2e-stream-parallel.mjs                    # 3 attempts (default)
E2E_ATTEMPTS=5 bun scripts/e2e-stream-parallel.mjs
E2E_WIDE=1 bun scripts/e2e-stream-parallel.mjs         # #742 window (see below)
```

**`E2E_WIDE=1` — the #742 ordering.** The default prompt produces three
short-argument calls that close in one delta each, so the deny-before-block-close
window never opens: the run reports **INCONCLUSIVE for #742** rather than a
pass, because clean assertions over an ordering that never occurred prove
nothing. `E2E_WIDE=1` adds a fourth call carrying a multi-KB free-text argument
— the shape from the original report (a ~2.9 KB subagent prompt) — which keeps
one block streaming while an earlier call's deny settles. That hit the race on
**6 of 6** attempts.

The run also watches Meridian's own diagnostics, not just the wire:

| signal | meaning |
|---|---|
| `dangling_blocks_closed` / `early_stop` | the race FIRING — the bug's signature |
| `passthrough.early_stop_deferred` | the fix ENGAGING — race occurred, handled |

Requiring at least one deferral is what makes a green run evidence instead of
absence. Verified by reverting the fix and re-running the same scenario:

```
✗ tool task has EMPTY input (the '{} Tool execution aborted' render)
   widest tool input: 29 bytes across 4 calls      # vs 5259-6418 with the fix
```

Note the envelope marker did **not** fire in that failing run. The framing
stayed valid throughout — only the payload assertion caught it. That is exactly
why #675 mis-triaged this same race as "client impact: none".

**Why this exists:** the CLI dispatches PreToolUse hooks per-block while later
parallel blocks are still generating, and a deny landing mid-generation makes
the CLI cancel the in-flight request — beheading trailing parallel calls. The
client renders the cut block as an argument-less `tool {}` "Tool execution
aborted" (the #552 "red read"), the session store is skipped, and the model
loops. No mocked suite reproduced this dispatch ordering: v1.49.0 and v1.49.1
both shipped with "verified" fixes that failed in the field within hours.
This script runs the REAL CLI through the REAL proxy in SSE mode and asserts
the actual client contract.

**Pass criteria** (all attempts):
- ≥2 parallel tool_use blocks reach the client, every block terminated
- every tool input is complete, parseable JSON (no `{}`)
- exactly one `message_stop`
- the instant follow-up does not re-issue identical calls (session resumed)

**What's being tested:** deny-hold (`holdDenyUntilTurnEnd`), early stop +
drain, `flushOpenClientBlocks`, `pendingSessionStores` (`server.ts`);
`passthroughEarlyStop.ts`.

## E35: SDK boundary assumptions (#694/#708/#710)

**Automated** — one command:

```bash
bun scripts/e2e-sdk-boundary.mjs
SDK_BOUNDARY_MODEL=claude-sonnet-5 bun scripts/e2e-sdk-boundary.mjs
```

**Why this exists:** three bugs shipped through this seam in one week, and the
unit suite was green for all three — because a mocked suite can only assert
what we already thought to look for.

- **#708** — the SDK reports `resetsAt` in epoch *seconds*. Every fixture used
  milliseconds, so the mismatch was unobservable and tier 1 of the priority
  cooldown was dead code for its entire life.
- **#710** — `thinking` blocks fell into the lineage hash's
  serialize-everything fallback, folding an encrypted per-generation signature
  into the hash. There was no thinking-block test at all.
- **#694** — the `claude_code` preset injects a gitStatus block claiming to be
  "the git status at the start of the conversation" and recomputes it every
  turn. A user was told the model had destroyed their work-in-progress files.

Each was found by watching real traffic. This script makes that watching
repeatable instead of a fresh throwaway probe each time.

**Pass criteria:**
- every `resetsAt` / `overageResetsAt` lands between now and 8 days out —
  bounded *both* ways, so a missed `*1000` (1970) and a double one (year 58000)
  both fail, and the check stays valid if the SDK ever switches units
- every content-block type observed in live traffic is in one of the three
  hashing buckets in `messages.ts`
- a session whose client stops echoing thinking blocks still logs
  `lineage=continuation`, not a fresh replay
- a check that cannot gather its evidence **fails** rather than passing quietly
  (no rate-limit bucket, no content blocks, missing lineage verdicts)

**Informational, not asserted:** check 4 asks the model whether the gitStatus
block still claims to describe the conversation's start. It is reported rather
than asserted because a model declining to answer must not fail a release. When
it reports the block is gone or honestly labelled, `GIT_STATUS_PROVENANCE_NOTE`
in `query.ts` can be removed.

**Calibrated, not assumed.** Both hard checks were verified to fail against the
real bugs by reverting each fix and re-running:

```
✗ units: five_hour.resetsAt=1785404400 is in the past (1970-01-21…) — seconds treated as ms?
✗ lineage: third turn was lineage=new, expected continuation — dropped thinking blocks churned the hash (#710)
```

**What's being tested:** `toEpochMs` / `RateLimitStore.record`
(`rateLimitStore.ts`); `normalizeContent` block classification (`messages.ts`);
`hashMessage` / `verifyLineage` (`session/lineage.ts`);
`GIT_STATUS_PROVENANCE_NOTE` (`query.ts`).

**Static counterpart:** `sdk-block-type-coverage.test.ts` reads the
`ContentBlockParam` union out of the installed SDK and fails when a new block
type appears in none of the three buckets — so the next `thinking` is caught by
CI on the dependency bump rather than by a user.

## E36: Client detection after an upgrade (#733)

**Automated**, and costs **no tokens** — every request is answered by a local
stub and never forwarded upstream:

```bash
bun scripts/e2e-client-detection.mjs            # check for drift
bun scripts/e2e-client-detection.mjs --update   # re-record the fixture
```

**Why this exists:** Meridian picks an adapter from request headers, so a client
changing what it sends silently reroutes it — and nothing fails.

Crush 0.87 added `x-session-affinity`, which detection checked ahead of the
User-Agent chain, so every Crush request resolved to the **OpenCode** adapter:
OpenCode's transforms, tool config, MCP server name and CWD extraction applied
to a client with its own. Then fixing the detection made it *worse*, because
`openCodeAdapter.getSessionId` falls back to that same header — Crush had been
getting keyed sessions by accident, and correct detection downgraded it to
fingerprint-only continuity, looping until timeout.

That was found by upgrading a client and running one turn. No user would connect
"sessions feel wrong" to header precedence, and no unit test can watch a client
change its headers.

**Pass criteria:**
- every installed client resolves to the adapter recorded in
  `src/__tests__/fixtures/client-headers.json`
- a client that never reaches the capture server **fails** rather than being
  silently skipped — silence is not success
- an uninstalled client is skipped with a note, so the script is runnable on a
  machine that has only some clients

**Also reported, not failed:** headers added or removed since the recorded
capture, and User-Agent changes. A new header is exactly how #733 started, one
release before it did damage — so it is surfaced even while detection is still
correct.

**Adding a client:** one entry in the `CLIENTS` table (how to write its config
and run one turn), then `--update`.

**Static counterpart:** `client-detection-fixtures.test.ts` pins detection
against the same captured header sets, so a change to detection ORDERING fails
in CI without needing any client installed. Verified: reintroducing #733 fails
that test *and* the live script.

**Note on the fixtures:** they are real captures, not hand-written. Both
opencode 1.18.9 and crush 0.87 send `x-session-affinity` **and** `x-session-id`
— which is why one of the tests asserts, as a property, that a shared session
header can never be what distinguishes two clients.

## E37: WebFetch preflight scope (#748)

**Automated**, and costs **no tokens** — `claude` is replaced by a stub that
records its argv, and `HOME` is redirected to a temp dir so the run cannot
touch your real `~/.config/meridian/sdk-features.json`:

```bash
bun scripts/e2e-webfetch-preflight.mjs
```

**Why this exists:** the WebFetch Preflight toggle has two independent failure
modes, and only the first is obvious.

The first is routing: `webFetchPreflight: false` on one adapter must produce
`skipWebFetchPreflight: true` in *that* adapter's spawn and no other. The value
is threaded through six separate `buildQueryOptions` call sites in `server.ts`,
which is exactly the shape where one gets missed and the toggle appears to work
because you only ever tested the streaming path.

The second is scope, and it is the one that misleads users. The preflight lives
inside the SDK's built-in `WebFetch`, so the setting only changes behaviour
where the subprocess can invoke that tool. Every adapter but `cherry` prevents
it — passthrough modes send `--tools` empty (the SDK's "disable all built-ins")
and internal modes list `WebFetch` in `--disallowed-tools`. Cherry unblocks the
built-in web tools so Claude can browse for itself (#481), making it the only
adapter where the toggle does anything. A toggle that silently does nothing on
the adapter you flipped it on is worse than no toggle: you believe the hostname
stopped leaving your network when it never was.

**Pass criteria:**
- `cherry` + `webFetchPreflight:false` → `skipWebFetchPreflight:true` in argv
- `cherry` unset → `skipWebFetchPreflight:false` (default matches the
  subprocess default — an omitted key would silently re-enable the check, the
  #634 failure mode)
- `opencode` + `webFetchPreflight:false` → the setting still routes, but the
  spawn cannot reach the built-in WebFetch, so the case is asserted **INERT**
- a case where no subprocess spawned **fails** rather than passing quietly —
  silence is not success
- the real `sdk-features.json` is byte-identical before and after

**The scope assertion is deliberate.** `builtinWebFetch` is checked per case
against what `docs/configuration.md` promises. If a future tool-config change
lets another adapter run the built-in WebFetch, this fails with a pointer to
the docs — otherwise the scope note rots and users keep turning off a check
that is still running.

**Verified:** 2026-08-03. Mutation-tested both ways — flipping
`DEFAULT_FEATURES.webFetchPreflight` to `false` fails the default case, and
removing `cherry` from `ADAPTER_LABELS` fails the static counterpart in
`sdk-features-unit.test.ts`.

**Static counterpart:** the `WebFetch preflight scope` block in `query.test.ts`
pins the same three adapter shapes at the `buildQueryOptions` level, so tool
config drift fails in CI without starting a proxy.

## E38: Silent turns (#768)

**Automated**, costs real tokens (two turns per attempt, plus one per silence
the recovery repairs):

```bash
bun scripts/e2e-silent-turn.mjs
E2E_ATTEMPTS=10 bun scripts/e2e-silent-turn.mjs

# The pair that actually proves the guard, on demand:
MERIDIAN_DEBUG_FORCE_SILENT_TURN=1 MERIDIAN_SILENT_TURN_RECOVERY=0 bun scripts/e2e-silent-turn.mjs  # FAILS
MERIDIAN_DEBUG_FORCE_SILENT_TURN=1 bun scripts/e2e-silent-turn.mjs                                  # passes
```

**Why this exists:** three separate defects have now ended in the same shape —
`stop_reason: "end_turn"`, HTTP 200, `error: null`, and nothing the client can
act on. An interrupted tail, an unsettled client abort, a spent deny at the
boundary seam. Each was found by reading a transcript after the fact; each
mocked suite stayed green while the field kept breaking.

They have nothing in common except their outcome, so the outcome is what this
measures. Every turn is asked one question — did the client receive text or a
tool call? — which a cause nobody has found yet fails exactly like the three
known ones.

It drives the shape all three took: a tool call, then the turn that must answer
its result, in a fresh session each attempt. Every observed silence landed on a
session's **second** turn, where the deny is the largest thing in a still-short
context.

**Fault injection, and why it is not optional.** The live rate is about three in
five hundred requests. A ten-attempt run expects 0.06 occurrences, so a green
run without injection is ambiguous — the guard works, or the defect simply did
not happen. That ambiguity is what let two earlier "verified" fixes ship broken.
`MERIDIAN_DEBUG_FORCE_SILENT_TURN=1` drops the upstream turn's text deltas while
leaving its block start and stop, which is the production signature exactly;
detection, recovery, envelope and telemetry then run for real against a real
model. Only the trigger is synthetic.

**Pass criteria:**

- every turn under test carries text or ≥1 tool call
- exactly one `message_stop` per turn
- any `error` event precedes `message_stop` — behind it, clients have already
  stopped reading and the failure is invisible
- a failed turn with no text does not claim `stop_reason: "end_turn"`
- an attempt where the model never called a tool is reported as **skipped**,
  not counted as a pass: it never reached the shape under test

**Reading the output:** `silent: 0` says the client always got an answer, not
that nothing broke upstream — `upstream: N silent turns detected, M recovered`
is where the mechanism shows itself. Compare an injected run with recovery ON
against the same run with `MERIDIAN_SILENT_TURN_RECOVERY=0`; comparing a single
recovery-ON run against nothing tells you almost nothing.

**Verified:** 2026-08-11. Injected, recovery OFF: 2/2 attempts FAIL with
`text=0 tools=0`. Injected, recovery ON: 2/2 pass, the answer arriving as real
text deltas. Uninjected, both settings: 3/3 pass, no silences — the live rate is
far below what a run this size can see, which is the whole reason injection
exists.

---

## E39: OpenCode internal-agent session key (#845)

**Verifies:** OpenCode's internal `title` agent cannot break or de-cache the
user's conversation.

OpenCode runs `title` (and `summary`, `compaction`) under the **user's** session
id, and fires it concurrently with the user's first real turn. Both requests
carried the same `x-opencode-session`, so they shared one lineage and one
per-session turn lease. Whichever arrived first committed its own conversation
under the shared key; the other was then measured against a history that was not
its own.

Mocked tests cover the key derivation and the HTTP outcome. This exists because
neither can prove OpenCode still *sends* what the fix keys on — a client upgrade
that renames or drops `x-opencode-agent-mode` / `x-opencode-agent-name` puts the
collision straight back with every suite green.

```bash
# Isolated OpenCode config. OPENCODE_CONFIG_DIR alone is NOT enough — OpenCode
# merges ~/.config/opencode/opencode.json on top of it, which drags in the real
# config's MCP servers and can hang `init` for minutes. XDG_CONFIG_HOME is what
# actually isolates it.
BASE=/tmp/e39; rm -rf $BASE; mkdir -p $BASE/{proj,cfg}
printf 'alpha\nbeta\ngamma\n' > $BASE/proj/notes.txt
cat > $BASE/cfg/opencode.json <<'JSON'
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["/absolute/path/to/meridian/dist/meridian"],
  "provider": { "anthropic": { "options": { "apiKey": "dummy", "baseURL": "http://127.0.0.1:3499" } } },
  "model": "anthropic/claude-haiku-4-5",
  "small_model": "anthropic/claude-haiku-4-5"
}
JSON

MERIDIAN_TELEMETRY_PERSIST=1 MERIDIAN_TELEMETRY_DB=$BASE/t.db MERIDIAN_PORT=3499 \
  node dist/cli.js > $BASE/proxy.log 2>&1 &
sleep 6

cd $BASE/proj
export OPENCODE_CONFIG_DIR=$BASE/cfg XDG_CONFIG_HOME=$BASE/xdg
OUT=$(opencode run --model anthropic/claude-haiku-4-5 --format json \
  "Read notes.txt and report how many lines it has." 2>&1)
SID=$(echo "$OUT" | grep -o '"sessionID":"[^"]*"' | head -1 | cut -d'"' -f4)
opencode run --model anthropic/claude-haiku-4-5 --session "$SID" --format json \
  "Append a line 'delta' to notes.txt using the edit tool." >/dev/null 2>&1
opencode run --model anthropic/claude-haiku-4-5 --session "$SID" --format json \
  "Read notes.txt and list every line." >/dev/null 2>&1

grep -c session_turn_conflict $BASE/proxy.log     # → 0
grep 'agent=primary' $BASE/proxy.log | head -1    # → sessionWait=0ms, lineage=new
grep -c 'lineage=continuation' $BASE/proxy.log    # → ≥1 per later request
```

**Pass criteria:**
- No `session_turn_conflict` anywhere in the log, and no `"session advanced
  while the request was waiting"` in any turn's JSON output
- The first `agent=primary` request shows `sessionWait=0ms` — it does not queue
  behind the `agent=subagent` title request
- The title request appears with `agent=subagent` and a session key of its own
- Every request after the first carries `lineage=continuation` with a non-zero
  `cache_read`

**Verified:** 2026-08-19, OpenCode 1.18.11. Before the fix, 3/3 runs: the title
request took the lease, the user's turn waited 9,836 ms and returned HTTP 400
`session_turn_conflict`, and OpenCode reported it as a non-retryable `APIError` —
the first turn was simply lost. After: 0 conflicts, `sessionWait=0ms` on the
user's turn, and 6/6 later requests `lineage=continuation` at 83-99% cache hit.

---

## E40: Passthrough digest-turn cap

**What it proves:** that capping `maxTurns` at 1 for passthrough turns removes
the billed digest turn *without* costing the session.

**Why it needs a live SDK:** the thing under test is the SDK's own turn
accounting — when it decides a turn is finished, when it declines to start
another, and whether it still flushes its transcript on the way out. A mocked
SDK can only replay assumptions about that; this asserts them.

```bash
bun scripts/e2e-digest-turn-cap.mjs
```

**Pass criteria** (the script asserts all of these and exits non-zero on any):

- Capped, the tool call still reaches the client, the SDK stops with
  `subtype: error_max_turns`, and **no digest text is generated**
- Uncapped (`maxTurns: 3`) *does* generate digest text, costs more, and emits
  more output tokens on the identical prompt
- The capped session **resumes** at the captured assistant UUID and answers from
  the client's real `tool_result`
- A text-only turn returns `success`, not `error_max_turns`
- Parallel tool calls are all still forwarded

**Do not assert an assistant-message count.** The SDK splits one turn across
several assistant messages — a thinking message, then one per parallel tool
call — so the count tracks the model's phrasing, not turns. The digest turn's
signature is text produced *after* the tool call.

**If the resume check ever fails, take the cap off.** It is the claim #837 was
defending: a lost transcript costs a full cold replay on every tool call, which
is far worse than the digest turn the cap removes.

**Verified:** 2026-08-20, sonnet. Capped vs uncapped on one tool call:
121 vs 244 output tokens and $0.0046 vs $0.0469 (10.3x) in one run, $0.0046 vs
$0.7687 (168x) in another where the uncapped digest turn wrote a large cache
entry. Through the live proxy (E17 shape): output 306 → 144 and cache_read
12k → 4k on the tool turn. The discarded digest text was captured verbatim —
*"I attempted to read that file, but the tool call w…"* — content the client
never sees and the account is billed for.

## OpenCode agent instruction changes (#1404)

`node scripts/e2e-opencode-agent-switch.mjs` runs an isolated real OpenCode
2.0.21 server with the generation-matching Meridian plugin installed by actual
`setup --v2`. Set absolute `E2E_MERIDIAN_ROOT`, `E2E_OPENCODE_BIN`,
`E2E_NATIVE_BIN`, `E2E_PLUGIN_PATH` (installed server scrub) and
`E2E_EVIDENCE_DIR`. The default uses an owned loopback model responder through
the real SDK/native CLI; it proves model-facing instruction/history delivery,
not real-model acceptance. `E2E_EXPECT=baseline` requires the old prompt to
survive the switch; the candidate requires build → reviewer → unchanged reviewer
→ build to deliver absent/present/present/absent system canaries while retaining
the first user turn. Hidden title calls remain detached.
Same-agent dynamic context must retain normal resume; the fingerprint-context
suite and the agent-context HTTP controls protect that cache behavior. This
gate covers an explicit primary-agent switch, rather than same-agent config edits.

`--live` additionally requires `E2E_ALLOW_LIVE_MODEL=1` and a private
`E2E_LIVE_PROFILE_FILE` containing one access-only OAuth profile, plus
`E2E_USAGE_GUARD_FILE` pointing to the fresh read-only included-usage report.
The relay pins Haiku 5.5, stops on refusal
or an unexpected model, and never retries a failed acceptance run. Retain the
setup, discovery, signed client-plugin, server-scrub and joined-child witnesses.
The reported OpenCode 2.0.31/Linux/native 2.1.301 tuple remains a separate
qualification gate until setup supports that exact client. Run all four live
E41 modes for the affected session/resume behavior before acceptance.
`--live --diagnose` keeps the same client/plugin preflight and denies generation
before forwarding, for transport diagnostics without spending a model turn.

## OpenCode E41 plugin qualification

`scripts/e2e-qualified-passthrough-turns.mjs` requires **both** installed plugins:
`E2E_CLIENT_PLUGIN_PATH` points to the matching package's bundled
`dist/meridian/index.js`, and `E2E_PLUGIN_PATH` to the installed server scrub.
Missing, wrong-package, changed or inert client plugins fail before grant access.
The protocol host executes the real client `config` and `chat.headers` hooks,
checks their session/request/agent outputs, and uses those outputs on every
request; it does not manufacture replacement headers. Reports retain package
identity, hashes, hook counts and errors. Server scrub activation and invocation
are checked independently. Do not use the older plugin-less direct script.

This remains a protocol host, not the OpenCode executable. Separately qualify
the actual client with `scripts/e2e-mcp-client-opencode.mjs`; its short read and
continuation check does not replace E41's four-mode gate. Use explicit live
opt-in, an owned access-only grant, exact model and isolated runtime as described
by the harness. The required matrix remains `PROBE_PARALLEL=0|1` ×
`--stream`/no flag with all batching, history, model, cache and join assertions.

The earlier plugin-incomplete sequential JSON run passed protocol predicates;
SSE failed cache continuity and exact-model identity. Neither is qualified
acceptance under the plugin requirement. The matrix stopped before parallel
arms; no new live success follows from the credentialless plugin-host checks.
See [durable evidence](docs/maintenance/evidence/1283-current-main-20261012/REVIEW.md).

## E41: Passthrough multi-turn: one call, one answer

**What it proves:** across dependent and parallel forwarded tool calls, the active
SDK session contains exactly one answer per delivered call — the client's real
result — and never replays the forwarding hook's denial.

**Why it needs the real SDK and several turns:** `resumeSessionAt` only trims a
suffix of the source transcript. A plain resume leaves the denial in that source,
and the CLI loader can splice it back on a later turn. Meridian therefore resumes
the assistant checkpoint with the supported `forkSession` option. The child fork
makes the replacement tail durable while the superseded source becomes dead
history. Mocked tests cannot prove the CLI loader or prompt-cache behavior.

Run the full matrix:

```bash
bun scripts/e2e-passthrough-turns.mjs
bun scripts/e2e-passthrough-turns.mjs --stream
PROBE_PARALLEL=1 bun scripts/e2e-passthrough-turns.mjs
PROBE_PARALLEL=1 bun scripts/e2e-passthrough-turns.mjs --stream
```

Before interpreting a signed-thinking run, the offline fidelity control can
check JSON replay, streaming thinking/signature deltas, and redacted data:

```bash
bun scripts/e2e-e41-thinking-fidelity.mjs
```

It compares the original parser/projection with E41's shared response helper
using owned synthetic blocks and makes no model calls. It establishes harness
fidelity, while the live matrix still establishes SDK history and caching.
See the [evidence and remaining #1245/#1220 cache gate](docs/maintenance/evidence/e41-thinking-fidelity.md).

**Pass criteria** (asserted, non-zero exit on any):

- Chain mode returns three batches of one call; parallel mode returns one batch
  of all three calls. Eventually returning three serial calls does not pass the
  parallel gate.
- The final answer quotes all three delivered results and never claims a call
  went unanswered.
- Every result round advances to a distinct continuation session, proving the
  replacement tail was committed to a fork rather than only rewound for one
  query.
- A follow-up resumes the active fork. Supported `getSessionMessages()` output
  contains exactly one real `tool_result` for every delivered id and no
  forwarding denial for those ids.
- Every continuation, including the follow-up, reads at least 95% of the prior
  turn's `cache_read_input_tokens + cache_creation_input_tokens`.

The fixture uses a disposable SDK working directory: edits to the checkout must not change the SDK's per-query git-status context during this cache benchmark. A git-status change can invalidate the prompt cache even when the session resumes correctly.

The gate resolves Meridian's published session from its own durable store and
uses the supported Agent SDK `getSessionMessages()` API for the history check.
It does not inspect Claude's private persistence format.

**Verified:** 2026-08-27 at implementation SHA `73a966f2`, sonnet, chain and
parallel, stream and non-stream. The active fork held one real answer per
delivered call and every continuation read the prior cached prefix in full.

The same SHA also passed an actual headless OpenCode 1.18.11 gate. It performed
a real read, three parallel reads, two ordinary continuations, a supported
OpenCode revert, a post-undo continuation, and two full Meridian restarts. The
ordinary and cross-process continuations used supported SDK forks with 99–100%
cache reuse. The undo was detected as a prefix rollback and replayed into a
fresh prepared transcript with 98% cache reuse. With
`MERIDIAN_MAX_STORED_SESSIONS=1`, Meridian retained one mapping and exactly its
current and direct-predecessor transcripts. Supported SDK GC then deleted ten
retired transcripts, retained both pinned transcripts, and verified every
history only through `getSessionMessages()`.

## E42: OpenCode V2 compatibility

**What it proves:** the V2-native plugin separates OpenCode's primary session,
hidden title/summary work, attached compaction, and child sessions without
changing request bodies. It also proves that durable primary lineage survives
real V2 tools, a Meridian restart, undo, fork, and parallel subagents.

Validate all supported beta hosts, `0.0.0-beta-18314`, `0.0.0-beta-18866`,
and `0.0.0-beta-19271`, plus the released 2.0.16, 2.0.21 and 2.0.31 hosts below.
The beta CLI can update itself, so the automated gate verifies its exact version
before and after each run and disables automatic updates. Use isolated installs:

Live beta runs now use `e2e-qualified-opencode-proxy-host.mjs`. Set
`E2E_ALLOW_LIVE_MODEL=1`, `E2E_LIVE_PROFILE_FILE` to a private access-only
OAuth profile array, `E2E_PLUGIN_PATH` to the installed server scrub,
`E2E_NATIVE_BIN` to the qualified native CLI, and `E2E_PROXY_REPORT_DIR` to an
owned artifact directory. Each actual proxy subprocess records its SDK child
exit/close and pipe-close witnesses; preserve both distinct process reports
across the restart before deleting the grant. Live effort discovery targets
Haiku 5.5; the offline fixture retains its controlled Haiku 4.5 catalog.

```bash
npm install --prefix /tmp/opencode-18314 @opencode-ai/cli@0.0.0-beta-18314
npm install --prefix /tmp/opencode-18866 @opencode-ai/cli@0.0.0-beta-18866
npm install --prefix /tmp/opencode-19271 @opencode-ai/cli@0.0.0-beta-19271
npm run build
E2E_OPENCODE_BIN=/tmp/opencode-18314/node_modules/.bin/opencode2 bun scripts/e2e-opencode-v2-package.mjs --live --extended
E2E_OPENCODE_BIN=/tmp/opencode-18866/node_modules/.bin/opencode2 bun scripts/e2e-opencode-v2-package.mjs --live --extended
E2E_OPENCODE_BIN=/tmp/opencode-19271/node_modules/.bin/opencode2 bun scripts/e2e-opencode-v2-package.mjs --live --extended
```

The released 2.0.16, 2.0.21 and 2.0.31 hosts use the `@opencode/cli` binary and a different plugin
domain API. Its committed headless gate launches an isolated OpenCode client,
installs the bundled plugin through `meridian setup --v2`, and forwards its real
Anthropic traffic to a real Meridian SDK/model through a local relay. It checks
title and generate detachment, signed primary headers, a resumed session's prior
user input, model discovery/adoption of `#xhigh`, a real read-tool result, a fork
that cannot advance or attest as the original root, and compaction that remains
on the root and keeps the conversation's model tier (`fork-compaction`; the
routed model is read from telemetry correlated by the exact request ID, and
`E2E_EXPECT_COMPACTION_MODEL=opus[1m]` asserts it for an Opus run; `E2E_COMPACTION_SOURCE`
observes an older plugin build as a control). The stable gate now requires an
explicit `--fixture` or `--live`. Live mode uses an already-running,
operator-authorized, dedicated single-profile loopback proxy (`E2E_PROXY_URL`);
it rejects pools and unknown/future usage observations and never creates a proxy
with ambient owner credentials. Pin the loaded server scrub with
`E2E_SCRUB_VERSION`, set `E2E_ALLOW_LIVE_MODEL=1`, and supply the proxy's shared
test attestation key privately in `E2E_ATTESTATION_KEY`. Before inference it
requires fresh included-capacity evidence, disabled paid Extra Usage, the actual
active scrub, and an active exact-path client plugin in the generating server.
The final scrub identity/error/invocation checks are retained even on failure.
The relay stores sanitized request facts
and system-block lengths, and the per-turn client output remains in its isolated
artifact directory. Model wording is not used as the sole assertion.

```bash
npm install --prefix /tmp/opencode-2016 @opencode/cli@2.0.16
npm run build
E2E_OPENCODE_BIN=/tmp/opencode-2016/node_modules/.bin/opencode \
  bun scripts/e2e-opencode-v2-stable-live.mjs --fixture
# For an admitted live run, supply the external proxy/key and scrub pin above,
# replace --fixture with --live, and set E2E_ALLOW_LIVE_MODEL=1.
# Repeat with @opencode/cli@2.0.21 and E2E_OPENCODE_VERSION=2.0.21.
# Repeat with @opencode/cli@2.0.31 and E2E_OPENCODE_VERSION=2.0.31.
# With E2E_MERIDIAN_ROOT pointing at an independently installed npm pack
# consumer, repeat the same command before merging. Repeat after publication
# with a fresh registry install before closing a release gate.
```

The stable gate records original client/server process exit, close and captured
pipe joins, validates signatures rather than header presence, requires assistant
answers rather than tool-output receipts, and checks completed compaction state.
It does not establish cold unseeded startup or a Meridian restart; the beta gate
retains those separate arms. An external proxy's native SDK child custody and
actual provider model identity need their own evidence, not the requested model
ID in this report. A container client with a forwarded loopback macOS proxy
verifies the Linux client path, not a full Linux deployment.

For Desktop 2.2.0, pin
`E2E_OPENCODE_VERSION=2.2.0` and
`E2E_OPENCODE_BIN=/Applications/OpenCode.app/Contents/Resources/opencode-cli`.
The source and independently installed package fixture runs pass on Darwin
arm64. The Opus 5.5 live gate also passes with 12 correlated HTTP 200 requests,
successful assistant answers, actual model identity from public SDK history,
and the expected compaction tier. Its route is explicitly profile-pinned;
it does not qualify unpinned priority failback. The older Opus 5 marker refusal
is retained separately, not claimed fixed by this result. Recording relays
disable Bun's default 10-second idle cutoff and retain the explicit 120-second
request deadline. In-band provider errors stop qualification rather than
allowing a successful automatic retry to hide them. See
[the qualification evidence](docs/maintenance/evidence/opencode-desktop-220-20261028/README.md).

The reporter's exact captured OpenCode 2.0.16 system block for issue #1094 has
not been provided. The gate measures and forwards the actual client-generated
block, but that is not an exact replay of the reporter's private payload; keep
that narrower billing-path claim open until the sanitized payload can be tested.

The beta package gate without `--live` uses the actual client against a scripted local API. It
requires successful file reading and the exact tool result reaching the API,
continuation, detached title/summary requests, and independent fork/original
histories. `--source` runs setup from TypeScript and loads the source package.

### Model discovery (#1004)

The gate asserts the discovery round trip, not merely that some request arrived.
It requires a `GET` to exactly `/v1/models` — the first version of this feature
asked for `/v1/v1/models`, because the Anthropic provider carries the API version
in its base URL, and a silent 404 disabled discovery with nothing failing. It then
requires the response to carry `claude-haiku-4-5` with a 200k window and a
supported `xhigh` effort: the two values OpenCode's own models.dev entry gets
wrong, and the reason the catalog must be overwritten rather than skipped.

Discovery attempts the client abandons when a one-shot process exits are
recorded and allowed; at least one must complete, and no attempt may fail for
any other reason.

In `--live --extended` the gate selects `anthropic/claude-haiku-5-5#xhigh`
and requires the primary request to carry `xhigh` in either `effort` or
`output_config.effort`, matching Meridian's accepted wire forms, and complete
upstream. The live catalog advertises Haiku5.5 with a 1M window. Detached title
requests remain in the trace but are not required to finish before the primary
answer. The controlled offline Haiku4.5 fixture above retains the strict
Meridian-only discovery and cache-invalidation assertions; live Haiku5.5 alone
does not prove that the selected variant is absent from the client's own catalog.

`--no-discovery` is the negative control. The fixture answers the catalog request
with 404 and the whole gate must still pass, proving discovery fails closed
rather than breaking the session. With no cache present the catalog is left
exactly as OpenCode built it.

### Cold start and cache invalidation (#1008)

After the main flow has discovered once, the gate spawns a **fresh
`--standalone` process** — deliberately not the warm server — and requires
`anthropic/claude-haiku-4-5#xhigh` to be accepted on its first request with the
effort reaching the proxy. That only passes if the plugin seeded the catalog
from `opencode-v2-catalog.json` before the first transform ran. On a pre-fix
tree it reports `{"errors":["provider.no-route"],"efforts":[]}`.

In non-live mode the gate then repoints the provider at a non-Meridian URL and
runs cold twice. It requires the cache file to be deleted and the second run to
reject the variant, which is the self-healing half of invalidation: the seed
cannot be validated against the provider's URL inside a transform, because a
draft `Provider.Info` exposes only `id`, `name`, `activation`, `package`,
`integrationID` and `headers` — no URL at all, verified on beta-18866. The first
repointed run is recorded but not asserted; whether it still offers the variant
depends on how far model resolution gets before discovery lands.

```bash
E2E_OPENCODE_BIN=/tmp/opencode-18866/node_modules/.bin/opencode2 \
  bun scripts/e2e-opencode-v2-package.mjs --no-discovery
```

The fixture answers non-`POST` requests without parsing a body, and forwards them
upstream with their original method. Parsing unconditionally used to throw on the
body-less catalog `GET`, which failed discovery closed **and** set the process
exit code — the gate printed `PASS` and exited 1 (#1014). Both non-`POST` and
live `POST` forwards catch connection failures during client exit or fixture
teardown, record `status: 0` (or `teardownStraggler: true` once teardown begins),
and return 502/503 rather than throwing an unhandled rejection (#1028).
Set `E2E_MERIDIAN_ROOT` to an independently installed `npm pack` consumer to test
the shipped package without development dependencies. Run both betas in source
and consumer modes. `--v1` with the pinned V1 `opencode@1.18.11` executable is the
V1 package compatibility control (install the `opencode-ai` npm package).

`--live --extended` routes actual client traffic through a disposable Meridian
subprocess and Claude Max. It additionally checks a true proxy process restart,
supported undo and compaction APIs, and overlapping general child sessions.
Ordinary and restart continuations must resume a distinct durable SDK fork and
read at least 95% of the previous cached prefix. The local client API uses a
fixture-only password; only its disposable directory receives extra file access.

Run `scripts/e2e-opencode-package-integrity.mjs` and again with `--manifest`,
using the same `E2E_OPENCODE_BIN`. They copy the build into a disposable install,
remove the entry or manifest, and require setup to reject it without changing
the existing configuration. This must fail against the original #924 proposal.

Use an isolated `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`,
`XDG_STATE_HOME`, project directory, and `MERIDIAN_SESSION_STORE_DIR`. The
OpenCode config must load only `dist/meridian-v2` plus the Anthropic provider
pointed at the test Meridian port. Do not use third-party plugins, MCP servers,
custom agents, or unrelated credentials for this gate.

Run this real-client sequence:

1. Start a fresh primary session while the hidden title request runs. The
   primary must answer and the proxy log must show `source=subagent-title`
   separately from `agent=primary`.
2. Continue the same OpenCode session, drive a write/read tool loop, restart
   Meridian while preserving the isolated durable store, and continue again.
3. Run `--fork --agent summary` in a disposable client fork and require
   `source=subagent-summary` with no affinity headers or primary mapping write.
   Its probe message must not enter primary client history.
4. Use V2's supported `/api/session/:id/revert/stage` and `revert/commit`
   endpoints, then continue. Meridian must log `lineage=undo` and the removed
   tool turn must not be visible.
5. Run with `--fork --session <id>`. The fork must get a different OpenCode
   session id, and a later turn on the original must not contain the fork reply.
6. Ask the primary to launch two `general` subagents in parallel. Both child
   requests must show `agent=subagent`, overlap in the proxy, and return to the
   primary without a session conflict.
7. On a persistent V2 API server, call `/api/session/:id/compact`, wait with
   `/api/session/:id/wait`, inspect the supported message API for the compaction
   summary, and continue the primary successfully.

**Pass criteria:**

- The exact V2 version is unchanged at the end of the gate.
- No `session_turn_conflict`, "session advanced while the request was waiting",
  dangling tool envelope, or plugin schema error appears.
- Title and summary are detached with their exact source names. Compaction stays
  attached but is classified as a subagent. Primary and visible child requests
  carry their trusted V2 session identities.
- Ordinary continuation reads the cached prefix; restart continuation uses the
  same durable mapping; undo logs `lineage=undo`; fork and original histories
  remain isolated.
- The packaged `dist/meridian-v2` is the plugin under test, not the TypeScript
  source or a diagnostic plugin.

**Verified:** 2026-08-27 on `0.0.0-beta-18314`. The exact pinned binary returned
`EXACTFIRST`, `EXACTCONT`, `EXACTTOOL`, `EXACTRESTART`, `EXACTSUMMARY`,
`EXACTUNDO`, `EXACTFORK`, `EXACTORIGINAL`,
`EXACTPARALLEL[ALPHA,BRAVO]`, and `EXACTAFTERCOMPACT`. The binary SHA-256 stayed
unchanged through the matrix.

## E43: Passthrough tools in a namespaced client

**What it proves:** a client whose own tool names already carry an MCP
namespace can still receive, execute, and answer a forwarded passthrough call.

**Why it needs the real SDK:** Meridian nests client tools inside its own `oc`
MCP server, so a client that aggregates MCP servers itself — a Claude Code CLI
job with an `oc` server configured, for instance — declares tools like
`mcp__oc__read` that collide with that namespace. The collision broke two
things at once, and only one of them is visible to a mocked SDK:

- **Registration.** The tool was advertised as `mcp__oc__mcp__oc__read`. On SDK
  0.2.141 / CLI 2.1.263 the CLI lists that name but never dispatches it, so the
  PreToolUse hook never fired and nothing was captured (`tools=0/1` in the
  `sdk_termination` line). Non-streaming returned HTTP 500; streaming ended
  `stop_reason: max_tokens` with an inline `error` event.
- **Delivery.** The reverse translation was a blind prefix strip, so the leaked
  tool_use reached the client renamed to `read` — a tool it never declared.

Either half breaks the promise the forwarding hook makes to the model ("the
result will be delivered in a future turn"): a client cannot answer a call it
does not recognize, so that turn never comes, and a coordinator watching the
stalled job re-dispatches it (#967).

```bash
bun scripts/e2e-passthrough-namespaced-tools.mjs
bun scripts/e2e-passthrough-namespaced-tools.mjs --stream
PROBE_MODEL=claude-opus-5 bun scripts/e2e-passthrough-namespaced-tools.mjs
PROBE_MODEL=claude-opus-5 bun scripts/e2e-passthrough-namespaced-tools.mjs --stream
```

**Pass criteria** (asserted per tool shape and response mode, non-zero exit on any):

- The call is dispatched and captured: `stop_reason: tool_use`, exactly one
  tool_use block, no error event.
- The delivered name is byte-identical to what the client declared, and its
  arguments survive.
- Replaying that call's real `tool_result` yields an answer quoting the
  fixture's content, and the answer never claims the call went unanswered.
- The ordinary (`read`) and foreign-namespace (`mcp__zed__read`) controls pass
  in the same process, so a green run cannot come from a dead proxy.

The fixture uses a deliberately short `/tmp` path. Under macOS `mkdtemp`, Opus
truncates a `/private/var/folders/...`-length path in its own tool argument and
says so in its reply — a model artifact that would fail the argument check for a
reason unrelated to what this gate measures.

**Verified:** 2026-09-08 on the fix branch, SDK 0.2.141 / bundled CLI 2.1.259 /
system CLI 2.1.263. All four combinations passed: haiku and `claude-opus-5`,
streaming and non-streaming, subject plus both controls. Against the same commit
without the fix, the subject shape returned HTTP 500 non-streaming and delivered
`read` with `stop_reason: max_tokens` streaming.

## E44: Tier refusal failover

**What it proves:** a credits-era per-tier refusal is classified as a rate limit
and priority routing really moves the request to a healthy profile.

**Why unit tests were not enough.** `classifyError` returned
`rate_limit_error` for the banner as quoted in #962 while the live request still
returned 500 and failed nothing over. The reason is that an API-key or gateway
profile never delivers the banner bare — the SDK splices the upstream status in
front of it:

```
Claude Code returned an error result: API Error: 400 You've reached your Fable limit. Switch to another model to continue.
```

That numeric status sat between the accepted wrappers and the banner and
defeated the line anchor for *every* suffix, including the two that already
worked. Only driving the real failover path surfaced it.

```bash
bun scripts/e2e-tier-refusal-failover.mjs
bun scripts/e2e-tier-refusal-failover.mjs --stream
```

**Pass criteria** (asserted, non-zero exit on any):

- A pre-flight check that the banner classifies as `rate_limit_error` and that
  the type is a failover trigger, so a classifier regression is named as such
  rather than surfacing as a confusing routing failure.
- The real CLI reaches the refusal upstream on every case — a cooldown carried
  over from the previous case cannot let a run skip straight to the fallback.
- Exactly one refused attempt, recorded against the refusing profile with
  status **429**, not 500.
- HTTP 200 overall, exactly one served row, served by the healthy profile, and
  the real Claude Max fallback answers with the run's receipt string.

**What is stubbed, and why that is acceptable.** The refusal is a local fixture
upstream: producing this banner for real means exhausting a real Fable tier on
a real account, which a gate cannot do on demand. The **fallback leg is real** —
a live Claude Max profile answering a live prompt — so what is stubbed is the
condition we cannot cause, not the behavior under test.

**Verified:** 2026-09-08. Both modes pass. Against the contributor's suffix fix
alone the gate fails with the refused attempt recorded 500 and no failover,
which is what identified the missing status allowance.

### Delayed refusal after an SSE heartbeat

Run the credentialless packaged-path gate against an independently installed tarball:

```bash
E2E_SSE_WORKING_FIXTURE=1 \
  E2E_MERIDIAN_PKG=/path/to/node_modules/@rynfar/meridian \
  E2E_SSE_MODEL=claude-opus-5-5 \
  node scripts/e2e-sse-quota-failover-heartbeat.mjs
```

The real SDK/CLI reaches a local account-refusal fixture delayed past the
15-second heartbeat, then a local answering fixture. The gate requires headers
and a heartbeat before the first refusal, exactly one refused telemetry attempt
and one answering profile, no leaked suppressed error, and non-stream parity.
This exercises transport mechanics, not live subscription or actual-client behavior.

For the bounded live answering leg, omit E2E_SSE_WORKING_FIXTURE and provide
E2E_ALLOW_LIVE_MODEL=1, a mode-0600 E2E_LIVE_PROFILE_FILE with one access-only
OAuth profile, E2E_CLIENT_PLUGIN_PATH pointing to the installed V1 plugin, and
E2E_PLUGIN_PATH pointing to the installed server scrub (version assertions use
E2E_CLIENT_VERSION / E2E_SCRUB_VERSION). Both plugins preflight before the grant
is read; actual client hooks generate request headers and active server scrub
is checked before and after requests. Original children/pipes must join before
the final report succeeds. Use an isolated container for credential and SDK state.
The refused leg always remains a local fixture. This is a protocol host, not the
OpenCode executable or naturally exhausted-account evidence. Real affected-client
acceptance, actual model identity and four-mode E41 remain separate gates. Do not
use fixtures as substitutes or enable paid usage to manufacture a refusal.

## Priority-routed cancel stops the model (E87)

**What it proves:** a request routed by `active+priority` is stopped at the
model when its client cancels or goes away, when the session-turn watchdog
fires, or when a parent session's cancellation or shutdown reaches it, as a
request under manual routing already was. Before, every priority attempt
adopted the request's abort link and the handler detached it on return; the
priority dispatch returns from inside that handler, so the link was detached
while the first attempt was still running, and none of those aborts reached the
SDK child.
It ran on to the end of its turn, on the account's allowance. Now only the
handler that made a link detaches it; the request's own link is detached once
the request is over.

On current main a priority-routed stream sends its headers before an account
answers, so a streaming client that goes away is also seen by its response
body being cancelled, which stopped the model before this fix too. What was
still deaf: a non-streaming client going away, the session-turn watchdog,
subtree cancellation and shutdown.

### Run it

```bash
bun test src/__tests__/priority-client-cancel.test.ts               # HTTP, mocked SDK
npm run build && bun scripts/e2e-claude-code-priority-cancel.mjs   # real client, built proxy under Node, SDK and CLI; scripted API; no model calls
```

The gate's scripted API holds each turn's first byte for 20 s. Its client legs
kill the client once the SDK child's turn reaches the API; its watchdog legs
keep the client and give the proxy a 4 s session-turn hold. Each leg waits for
every request the SDK child had open there to close. `CANCEL_GATE_SERVER`
names another build's `dist/server.js`, to run the gate against older code.

The supplemental Node harness also covers a nonstreaming HTTP disconnect,
parent/child cancellation and a queued child, with actual SDK/native process
and pipe custody. It uses a scripted upstream by default:

```bash
E2E_NATIVE_BIN=/absolute/path/to/claude \
E2E_EVIDENCE_DIR=/absolute/new/evidence-directory \
E2E_CANCEL_CASE=nonstream \
node scripts/e2e-priority-cancellation.mjs
```

Build first. Set `E2E_MERIDIAN_ROOT` to an independently installed candidate
or baseline package root to exercise its `dist/server.js`. Other cases are
`watchdog`, `subtree` and `queued`. `--baseline` expects the old nonstream,
watchdog and subtree defect; queued cancellation must pass on both heads.
The observation window remains five seconds and the watchdog eight seconds.
A Docker host must have a valid machine ID and `/proc`; generate a fresh
container machine ID before starting rather than bypassing the startup guard.
Use a task-owned `--rm` container and preserve the evidence outside it.

`--live` requires `E2E_ALLOW_LIVE_MODEL=1`, a mode-0600
`E2E_LIVE_PROFILE_FILE` and `E2E_USAGE_GUARD_FILE` matching the committed
`profileHistoryAdmission.mjs` contract. The grant contains two distinct owned
OAuth-token profiles named `pool-a` and `pool-b`; only `pool-a` may forward
inference. The guard must record a fresh official profile check, active paid
plan, disabled paid ExtraUsage, a bounded included attempt and a known-spent
non-inference spare. Never put tokens in a command line, log or evidence.
The harness stops on provider rejection, overage or a different actual model;
it does not refresh tokens or switch inference accounts to obtain a pass.

Live acceptance requires the provider response model/message ID to match the
original observed native PID, init and message_start. Original native
exit/close/stdout/stderr and host custody must join. Only public SDK history
metadata is retained; an interrupted generation may have no completed public
assistant message. The disposable native home/config/session tree is removed
after joins, while reports and logs remain in the evidence directory.
HTTP closure is observed directly; billing after cancellation is not measured.
Literal native interactive Escape, platform comparisons and four E41 modes
remain separate acceptance evidence.

### Verified

2026-10-16, Linux x64, Bun 1.3.14, Node 22.13.0, against the server of
current main (ca716c36) and of this change.

HTTP, mocked SDK (`priority-client-cancel.test.ts`, 3 s turns): a plain
request, a streaming one cancelled before its first byte, one on the account a
failover reached, a turn the watchdog stops, a child turn its parent session's
cancellation stops, a turn shutdown stops, and a manual-routing control. Main:
1 pass, 6 fail (only the control passes; each priority turn runs its full
3 s). This change: 7 pass. The offline gate below runs only the client and
watchdog legs; subtree cancellation and shutdown are shown with the mocked SDK
only.

Offline gate, Claude Code 2.1.301 as the client, scripted API:

| Leg | main (ca716c36) | This change |
|---|---|---|
| manual, client killed | closed 1,487 ms after | closed 1,487 ms after |
| active+priority, client killed | closed 1,484 ms after | closed 1,523 ms after |
| manual, 4 s watchdog | closed 3,147 ms after | closed 3,326 ms after |
| active+priority, 4 s watchdog | 1 request still open 20 s later | closed 3,202 ms after |

The source run of this gate (2026-10-06, client 2.1.291, platform not
recorded, on the source branch before main's streaming priority relay) was not
re-run against this build. It recorded the client-killed active+priority leg
leaving 2 requests open 20 s later before the fix and closing 28 ms after it.

### Live evidence owed

- A real account pool under `active+priority`: Esc on a Claude Code turn still
  thinking, and a non-streaming client that goes away, each stopping the model
  (no further output tokens billed after the cancel).
- An orchestrator cancelling priority-routed subagents still queued for an SDK
  slot or starting their CLI.
- The session-turn watchdog stopping a priority-routed turn against a real
  model.
- macOS (the contributor's platform) and Linux.

### Not covered

- The proxy run under Bun (`bun run ./bin/cli.ts`, which the supervisor uses
  only when there is no build): @hono/node-server under Bun 1.3.14 (source
  observation, not re-checked here) is never told of a client that goes before
  the response's first byte, so no routing mode stops the model then.
- Live accounts: the gate shows the SDK child's API request closed, not an
  account's usage.

### Native safeguard refusal delivery and explicit model pin

`scripts/e2e-native-refusal.mjs` uses the actual Agent SDK and Claude Code with
a credential-free loopback Anthropic fixture. On Linux x64 with Claude Code
2.1.333 and Agent SDK 0.2.141, the fixture's refusal produces the SDK assistant
row before the result. The three streaming cases verify `refusal` and
`stop_details` for Messages, `content_filter` for Chat Completions, and an
incomplete Responses result with `content_filter`. A normal answer still
finishes with `end_turn`.

The non-streaming `versioned` case verifies that an explicit Opus 5.5 request
stays on 5.5 through the native retry and surfaces the refusal. The `alias`
control records the installed CLI's inherited fallback against the local
fixture. The fixture's alternate-model answer is synthetic; this gate submits
no requests to Anthropic or to a live coding client.

```sh
for case in messages chat responses answer versioned alias; do
  E2E_NATIVE_BIN=/absolute/path/to/claude bun scripts/e2e-native-refusal.mjs --case="$case"
done
```

Set `E2E_MERIDIAN_ROOT` to a baseline checkout with its dependencies installed.
Pass `--expect-legacy` with `--case=messages` before #1513 to require the old
`max_tokens` ending, or with `--case=versioned` before #1505 to require the
native model switch. The real-client qualification for #1511 and the original
macOS case in #1461 remain separate evidence.

## E45: Codex auto-defer

**What it proves:** a Codex request past the auto-defer threshold keeps its
tools loaded, and `exec_command` in particular does not have to be discovered
before it can be used.

**Why it needs the real SDK.** `codexTransforms` runs after the shared OpenCode
transform and inherited its `coreToolNames`
(`read, write, edit, bash, glob, grep`). Codex sends none of those names, so
once a session crossed the threshold — trivial for Codex, which inlines every
MCP namespace's tool definitions — the core set matched nothing and **every**
tool was deferred, `exec_command` included. Live pre-fix diagnostic:

```
deferred=40/40 tools (core: read,write,edit,bash,glob,grep)
discovered=1 (exec_command) session_total=1
```

Deferral also has a second cost: `computePassthroughMaxTurns` only returns the
single-turn cap when `singleTurnHandoff` holds, and that requires
`!hasDeferredTools` — so turning deferral on lifted the cap from 1 to 4 and let
the SDK's discarded digest turn generate on the full context.

```bash
bun scripts/e2e-codex-auto-defer.mjs
```

**Pass criteria** (asserted, non-zero exit on any):

- No `deferred=` diagnostic. That line is the observable for
  `hasDeferredTools`, which is what moves the turn cap.
- No `discovered=` diagnostic — `exec_command` is loaded directly rather than
  costing a ToolSearch round trip.
- HTTP 200, at least one `function_call` returned, and one of them named
  `exec_command`. These are regression guards, not discriminators: they pass
  before and after, and exist so a "fix" that merely made the prompt cheaper
  while breaking Codex would still fail.

**What this gate does NOT prove.** The digest-turn cost is real but
scale-dependent — #963 measured 2–3× cache reads per turn on a 680k-token
session, and a 40-tool probe on a short prompt does not reliably provoke the
extra turn. The model-call count is therefore reported, not asserted, so the
gate does not carry a check that looks meaningful and discriminates nothing.

**Verified:** 2026-09-08. Against pre-fix code the first two checks fail with
the diagnostics quoted above; with the fix all five pass.

## E46: Codex namespace and MCP tools

**What it proves:** a Codex session's MCP tools reach Claude, its calls come
back in a form Codex can route, and a turn replaying an MCP result succeeds.

**The shapes were taken from a real capture, not from docs.** codex-cli 0.153.4
was pointed at a recording endpoint with an actual stdio MCP server attached.
It sent 13 top-level tool entries: 10 flat `function`, one `web_search`, and
**2 `namespace` entries holding 7 nested tools**. Feeding that captured request
through the pre-fix translator, 10 tools reached Claude and all 7 namespaced
ones vanished — including Codex's own `multi_agent_v1` namespace
(`spawn_agent`, `wait_agent`, …), so sub-agents were unavailable, not just the
user's MCP server.

```bash
bun scripts/e2e-codex-namespace-tools.mjs
bun scripts/e2e-codex-namespace-tools.mjs --stream
```

**Pass criteria** (asserted, non-zero exit on any):

- The flattened client tool count reaches Claude (`tools=4` for the fixture:
  one flat plus three nested; `web_search` is correctly dropped, having no
  client-side counterpart).
- A `function_call` comes back named as Codex declared it and **carrying its
  `namespace`**. Codex's router resolves `ToolName::new(namespace, name)`, so a
  flattened name is silently unroutable — the call looks fine and never
  dispatches.
- A follow-up turn whose `function_call_output.output` is an **array of content
  items** returns 200 and the model answers from it. MCP tools return arrays;
  passed verbatim they reach Anthropic as `tool_result.content[0].type =
  "input_text"` and 400, killing every turn after an MCP call.

**Harness note.** In streaming, `function_call` arguments arrive as their own
delta events and the completed item can carry an empty `arguments`. The gate
accumulates them before replaying turn 2 — without that it replays an
argument-less call, the model simply calls the tool again, and the run looks
like a broken emitter when the emitter is fine.

**Not covered.** Codex's freeform `apply_patch` (`{type:"custom", format:
{grammar}}`) did not appear in a default-config capture, so the custom-tool
path is covered by unit tests only and is **not** live-verified here.

**Verified:** 2026-09-08, both modes. Against pre-fix code the same gate fails
with `tools=1` and no call returned.

## E47: Codex thread identity

**What it proves:** a Codex conversation keeps its own SDK session when a
sibling flow shares its `prompt_cache_key`.

**The metadata was verified against a real capture**, not read from docs.
codex-cli 0.153.4 sends, inside `client_metadata`:

```
"x-codex-turn-metadata": "{... \"thread_id\":\"<id>\", \"request_kind\":\"turn\",
                           \"thread_source\":\"user\", \"agent_name\":\"/root\" ...}"
```

and for a user-driven thread **`thread_id` equals `prompt_cache_key`**. That
equality is the safety property: keying on the thread cannot re-anchor a session
any existing client already established.

```bash
bun scripts/e2e-codex-thread-identity.mjs
```

**Pass criteria** (asserted, non-zero exit on any):

- A user thread completes two turns and the second is a `continuation` — the
  no-regression property, and the one worth failing loudest.
- A spawned thread (`thread_source: subagent`, own `thread_id`, parent's cache
  key) is admitted and gets its own SDK session.
- A `request_kind: compact` request on the same thread is admitted and does not
  land on the conversation's session.
- **After both siblings, the parent turn is still a `continuation`.**

**Which check actually discriminates.** Only the last one. Pre-fix, each
sibling's first turn also opened its own SDK session, so those two checks pass
either way — they are guards against a worse shape, not evidence. Measured
against pre-fix code the parent's third turn returns `lineage=undo`: the
compaction landed on the conversation's session and the next real turn read as a
rewrite of it. With the fix it is `continuation`.

The gate also asserts the parent still recalls a word from turn 1. That check
passes **both** ways — an `undo` replays the history, so correctness survives
and only cost does not (fresh session, 0% cache). It exists to catch the worse
failure where the parent answers out of a sibling's session.

**Harness note.** `/v1/responses` is stateless; a real Codex client resends the
whole thread as `input` every turn. A harness that sends one message per request
makes every turn a fresh one-message conversation, nothing ever resumes, and it
looks exactly like broken session identity.

**Not covered.** A genuine `thread_source: subagent` request could not be
produced locally — `codex exec` offers `multi_agent_v1.spawn_agent` but does not
spawn, so that shape needs Codex Desktop's interactive flow. The subagent case
here uses the verified metadata wire format rather than a captured subagent
request.

**Verified:** 2026-09-08. All nine checks pass with the fix; pre-fix the
discriminating check fails with `lineage=undo`.

## E48: Responses developer-note cache

**What it proves:** a `developer` item that first appears mid-conversation does
not invalidate the prompt cache for the whole history.

Anthropic caches the prompt as one prefix ordered **tools → system →
messages**. `/v1/responses` folded every `developer`/`system` input item into
the Anthropic `system` block regardless of position, so a note arriving on turn
N rewrote `system` and invalidated everything behind the tools block. Codex
emits exactly these as ordinary conversation events —
`<image_resize_notice>` after `view_image`, `<model_switch>` and
`<collaboration_mode>` on a model change, `<app-context>` on app refresh.

A real codex-cli 0.153.4 capture confirms the harness preamble arrives as a
**leading** `developer` item (`input roles: ["developer","user",...]`). That case
must keep folding into `system`; only a note arriving after the conversation
starts is inlined.

```bash
bun scripts/e2e-responses-developer-cache.mjs
```

**Pass criteria** (asserted, non-zero exit on any):

- Both conversations complete, and the control's second turn reads its prefix
  from cache.
- **The note's turn re-writes no more than 3x the control's `cache_write`.**

**Why the assertion is a ratio, not a hit rate.** Hit percentage does not scale
down to a probe. The reported collapse was on a ~700k-token thread where
`system` sits behind a ~125k tools block, so losing everything behind it cost
240k-584k tokens. In a ~6.5k probe the same bug only moves the rate from 98% to
~86%, which any sensible percentage threshold waves through — an earlier draft
of this gate passed both before and after for exactly that reason. Re-written
tokens are the invariant:

```
pre-fix   A cache_write=99    B cache_write=769   ->  7.8x   FAIL
with fix  A cache_write=117   B cache_write=141   ->  1.2x   PASS
```

The hit rate is still printed, as context rather than as a check.

**Verified:** 2026-09-08. Discriminates as tabled above.

## E49: max_tokens enforcement

**What it proves:** when enabled, the client's `max_tokens` actually bounds
output and a truncated turn says so.

`max_tokens` is required on `/v1/messages` and the contract makes it a hard cap
on thinking plus output, with a cut-off response reporting
`stop_reason: "max_tokens"`. Nothing on that path read it — #874 measured 16 ->
3900 output tokens (244x) and `end_turn` every time.

**Why this needed the real SDK.** The Agent SDK's `Options` has no output cap;
the only lever is the CLI's `CLAUDE_CODE_MAX_OUTPUT_TOKENS`, and when it trips
the CLI **throws** rather than returning a truncated turn. Wiring it up naively
converts a satisfiable request into a hard error. Probed at 64 against CLI
2.1.263, the turn produced genuine text (154 chars) and then threw — the API
really stopped generating, only the shape coming back was wrong. The fix
translates that refusal into the stop reason the wire defines.

```bash
MERIDIAN_ENFORCE_MAX_TOKENS=1   # opt-in; the gate sets this itself
bun scripts/e2e-max-tokens.mjs
```

**Pass criteria** (asserted, non-zero exit on any):

- A tiny cap does not fail the request, reports `stop_reason: max_tokens`, and
  bounds output. The bound is asserted as a large multiple of the cap, not an
  exact count: the cap covers thinking plus text, and the defect was a 244x
  overshoot rather than an off-by-a-few.
- Streaming delivers no error frame and closes as `max_tokens`, including when
  thinking consumed the whole budget and no text was produced — an empty
  response with that stop reason is what the wire defines for it.
- A generous cap is unchanged in both modes.
- **With the flag unset a tiny cap is ignored, exactly as before.** Asserted in
  a second proxy, against the capped run rather than a fixed number.

**Why it is opt-in.** The cap counts thinking plus text, and an agentic turn
spends tokens on thinking the client never sized for. Measured: a 128-token cap
could no longer complete a turn whose visible answer was ~15 tokens, and a
16-token cap produced no text at all. Clients here send caps sized for a direct
answer — OpenCode sends 32000 — so enforcing by default would change behaviour
for every existing caller to close a conformance gap only some of them need.
The capability is exact when asked for, and off otherwise.

**Verified:** 2026-09-08. Ten checks pass. Enabling it turned the reported
16 -> 3900 overshoot into 16 -> 64 with `stop_reason: max_tokens`.

## E50: Passthrough MCP namespace

**What it proves:** an adapter's declared passthrough namespace reaches the
model, and OpenCode's does not move.

In passthrough mode the client's tools are nested inside an SDK MCP server, so
the model reads them as `mcp__<namespace>__<tool>`. That namespace was a module
constant, `oc`, on every adapter — including the LiteLLM/`passthrough` adapter,
whose own file has documented `mcp__litellm__*` since it was written and whose
`getMcpServerName()` was computed and then discarded on exactly the path where
client tools get registered (#893).

**Why the model has to be asked.** `stripMcpPrefix` maps the name back before
the client ever sees it, so nothing errors and no response differs — the effect
exists only in what the model reads. @groundnuty found it by asking the model to
state its own tool name, and that is the only method that proves it.

```bash
bun scripts/e2e-passthrough-mcp-namespace.mjs
```

**Pass criteria** (asserted, non-zero exit on any):

- A LiteLLM-pinned request (`x-meridian-agent: passthrough`) has the model read
  `mcp__litellm__sparql_select`.
- **An OpenCode request still has the model read `mcp__oc__sparql_select`**, and
  explicitly not `mcp__opencode__sparql_select`.

**Why the second check is the important one.** The obvious implementation —
reuse `getMcpServerName()` — returns "opencode" for the OpenCode adapter. That
would rename every client tool from `mcp__oc__read` to `mcp__opencode__read`,
moving the model-visible prompt and therefore the prompt cache for the entire
existing user base, and colliding with the `mcp__opencode__*` names
`passthroughEarlyStop` excludes precisely because they are internal. The
namespace is a separate, explicit adapter method defaulting to `oc` for that
reason.

**Verified:** 2026-09-08. Both namespaces confirmed from the model's own words.

## E51: Boot identity

**What it proves:** a host that cannot produce a boot identity refuses to serve,
says so on `/health`, and an ordinary host is unaffected.

Every session-store write takes a lock stamped with a process incarnation, and
`captureProcessIncarnation` returns undefined without a boot identity — so
`acquireLock` throws and every request that touches a session returns a 500.
`/health` never probed it, so a container missing `/etc/machine-id` reported
`healthy` to Docker's `HEALTHCHECK` and to any orchestrator while serving
nothing, and traffic kept being routed to it. The original occurrence took three
days to find for exactly that reason (#906, split from #903).

**Why this needs a container.** The failure is a property of the HOST. On a
developer machine and on ordinary CI, boot identity is always available, so no
unit test can reach the branch that matters. `oven/bun:1-slim` ships without
`/etc/machine-id`, which is the reported environment verbatim and the same shape
as distroless, scratch, chroot and gVisor images.

```bash
bun scripts/e2e-boot-identity.mjs        # skips cleanly if Docker is absent
```

**Pass criteria** (asserted, non-zero exit on any):

- With no `/etc/machine-id`: `startProxyServer` refuses to start, and the error
  names the missing file rather than repeating "cannot capture lock owner
  process incarnation", which names nothing an operator can act on.
- Under `MERIDIAN_ALLOW_MISSING_BOOT_IDENTITY=1` it starts, and `/health`
  returns **503 `unhealthy`** carrying the verdict and the cause — the honest
  combination when an operator has forced a start.
- **With a valid machine-id the same image starts normally and `/health`
  reports no boot-identity problem.** This is the regression guard: fail-fast
  that false-positives on ordinary deployments would be worse than the bug.

The gate copies the source into a staging directory rather than bind-mounting
the checkout, because `bun install` inside the container would otherwise
overwrite the host's platform-specific `node_modules` — a mounted macOS build
cannot even load libsql on Linux.

**Verified:** 2026-09-08. Eight checks pass across both environments:
`refused=true namesCause=true` / `http=503 unhealthy` without machine-id, and
`refused=false` / `http=200` with it.

## E52: Host identity

**What it proves:** `MERIDIAN_HOST_ID` makes `hostId` stable across a container
restart and distinct across containers that share a baked machine-id.

`linuxLocalBootIdentity` derives `hostId` from the machine-id **and** the
pid-namespace inode, which is wrong twice over inside a container (#905):

- **Not stable.** The inode changes on every `docker restart` while the session
  store survives in the writable layer. A proxy SIGKILLed holding a store lock
  returns with a different `hostId`, so the old lock probes `indeterminate`
  rather than `dead`, is never retired, and every request fails with
  `timed out waiting for lock` until the container is recreated — a permanent
  hang rather than a visible error.
- **Not unique.** Every container from an image tag shares a byte-identical
  `/etc/machine-id`, so `hostId` reduces to that inode, allocated from a fixed
  base at boot. Two freshly-booted hosts sharing a session directory can each
  read the other's LIVE lock as `dead` and delete resources under a running
  owner.

```bash
bun scripts/e2e-host-id.mjs        # skips cleanly if Docker is absent
```

**Pass criteria** (asserted, non-zero exit on any):

- The machine-id survives the restart, isolating the variable.
- The **derived** `hostId` moves with the pid-namespace inode — the reported bug,
  reproduced. Measured: `b16b50f5ed94f77c -> 1af99c215cd93186` across one
  restart with an unchanged machine-id.
- Two containers genuinely differ in pid namespace, and **the same pin yields
  the same `hostId` across them** — the property that makes a restart safe.
- **Distinct pins yield distinct `hostId`s despite a shared machine-id** — the
  property that stops one host retiring another's live lock.

**One conditional check.** Docker occasionally reuses a pid-namespace inode
across a restart. When that happens the instability cannot be observed, so the
gate says so and skips that one assertion rather than failing — the bug is still
real, and a gate whose red is sometimes noise stops being read. The pinned
checks are unconditional.

**Verified:** 2026-09-08. Five checks pass, including reproducing the reported
instability.

## E53: Auto-defer pin

**What it proves:** crossing the auto-defer threshold mid-session no longer
flips deferral, and therefore no longer flips `maxTurns`.

The decision was taken from the LIVE tool count, so one tool added or removed
flipped deferral for every non-core tool at once. That moves the
`anthropic/alwaysLoad` marker on every definition, flips `ENABLE_TOOL_SEARCH`,
and — since #860 — flips `maxTurns`, silently re-enabling the billed digest turn
for that request (#861). OpenCode switching agents, an MCP server connecting or
dropping, or a plugin toggling a tool all trigger it, and none looks to a user
like a cache-affecting change.

```bash
bun scripts/e2e-defer-pin.mjs
```

Two three-turn conversations with identical prompts; only one crosses:

```
A (control)   15 -> 15 -> 15 tools
B (crossing)  15 -> 15 -> 16 tools
```

**Pass criteria** (asserted, non-zero exit on any):

- Both conversations complete.
- **Deferral state is identical on turn 3**, so `maxTurns` did not change under
  a live session. Measured pre-change: `control=false crossing=true`. With the
  pin: both `false`.
- The suppressed flip is logged (`defer_flip suppressed`) rather than hidden,
  which is the observability the issue asked for regardless of which fix landed.

**What this gate deliberately does not assert.** An earlier draft asserted a
cache-write ratio and failed honestly. Adding a tool changes the tool block, and
the tool block is prompt position 0, so the prompt cache is invalidated whatever
the pin does — measured at `cache=0%` on turn 3 even *with* the pin. That cost
is inherent to changing the tool set. The bug was the **amplification** on top
of it, and that is what is asserted. The cache numbers are printed as context.

**Verified:** 2026-09-09. Pre-change the crossing conversation flips to
`deferred=true` on turn 3 and no `defer_flip` line appears; with the pin it
stays `false` and the suppression is logged.

## E54: Lineage divergence reason

**What it proves:** every lineage divergence names why it diverged, and the
remedy the log names for the expensive one actually works.

`classifyLineage` logged four outcomes, and for `diverged` only
`modified-history` and `undo-gap`. Everything else was silent, and the request
line renders every divergence without a cached session as the same literal
`lineage=new`. #820 is the cost of that: 6,514 `lineage=new` requests with zero
explanatory lines, across which the four `classifyLineage` diagnostics all sat
at exactly zero. The most expensive outcome — the headerless tool-result bypass
— is assigned before `classifyLineage` runs, so it printed nothing at all and
was identified only by reading `server.ts`. Two reporters drained a Max
subscription window first, because every one of those requests returns 200.

```bash
bun scripts/e2e-lineage-divergence-reason.mjs
```

A four-round client-driven tool loop on the `pi` adapter in passthrough mode,
run twice — once headerless, once with `x-session-affinity`. 22 filler tools
give the prompt prefix enough mass to clear Anthropic's minimum cacheable
length; without them every round of both loops reports `cache_read=0
cache_write=0` and the cost claim is untestable.

**Pass criteria** (asserted, non-zero exit on any):

- No round in either loop diverges without a `diverged=` reason.
- A headerless tool round names `independent-request:headerless-tool-result`.
- The one-time advice is printed **exactly once** across all rounds of both
  loops, not once per round.
- A first turn under a key that resolved to nothing reports `not-found`, which
  used to be indistinguishable from the bypass.
- The keyed loop resumes on every tool round and prints no `diverged=` at all.
- **The field cache signature is reproduced.** A bypassed round reads the same
  static prefix however far the conversation got, while a resumed round reads
  more as it grows; and a bypassed round pays several times over per round to
  re-write the prefix.

**What this gate deliberately does not assert.** Not every headerless tool
round takes the bypass. A headerless passthrough loop recovers through the
durable checkpoint exactly once: the checkpoint upgrade rewrites the lineage
result but leaves the request independent, so the end-of-turn store is still
skipped and the checkpoint never advances past the first tool call. Every later
round then finds a stale checkpoint and takes the bypass. That is the shape the
field report shows — 6,019 `new` against 10 `continuation` at 1000+ messages —
so the gate asserts that a bypassed round names itself, not that every round is
one. It also does not assert the field's cost magnitude: ~280k cache-write
tokens per turn against ~214 was measured on a 454-message conversation, and a
four-round probe reproduces the direction and the signature, not the size.

**Verified:** 2026-09-09, Haiku 4.5, two consecutive runs. Pre-change the same
rounds print `lineage=new session=new` with no reason and no warning. After:

```
A headerless  round 3  msgs=5  lineage=new           diverged=independent-request:headerless-tool-result  cache_write=1286  cache_read=5789
A headerless  round 4  msgs=7  lineage=new           diverged=independent-request:headerless-tool-result  cache_write=1497  cache_read=5789
B keyed       round 3  msgs=5  lineage=continuation  diverged=—                                           cache_write= 167  cache_read=6752
B keyed       round 4  msgs=7  lineage=continuation  diverged=—                                           cache_write= 166  cache_read=6919
```

`cache_read` pinned at 5789 while the conversation grows is the reporters' own
signature at probe scale; they measured it pinned at 30629 across 12,781 to
13,030 messages. Per-round cache-write ratio measured 7.2x, 7.1x and 6.5x
across three runs.

## E55: Gateway-fronted Claude Code

**What it proves:** a Claude Code session behind an API gateway keeps the
tool-loop exemption it already has on a direct connection — and the change
that delivers it does not turn a silent inefficiency into a hard failure.

The headerless tool-result bypass exempts `adapterBase === "claude-code"`,
because Claude Code owns its tool loop but still expects Meridian to resume the
backing SDK session. Behind LiteLLM the passthrough heuristic claims the
request first, so that exemption was lost — and LiteLLM owns the
`x-litellm-*` namespace for its own Langfuse session tracking and does not
forward `x-litellm-session-id` upstream on the `anthropic/` provider route, so
there was no session key either. Every tool round of the whole agentic loop
took the bypass (#820): 35k-56k cache-write tokens per turn with `cache_read`
pinned at 30629, against 46-53 tokens on a direct connection, and one 764-turn
session accumulating 90M cache-creation tokens.

**Why it needs the real CLI, and why it changed the fix.** The obvious change
was to read `x-claude-code-session-id` as a session key. The header is real —
verified against Claude Code 2.1.266 that it is the CLI session UUID, pinned
exactly by `--session-id` and distinct across sessions. But driving the actual
client showed the CLI reusing one session id across the auxiliary requests it
makes alongside a conversation. Keyed that way, two unrelated first messages
land under one key: classified `unrelated-history`, then refused with
**HTTP 400 "This session advanced while the request was waiting."** A
hand-written two-request probe would never have produced that second request.
So the header identifies the client and nothing else; keying stays on the
conversation fingerprint, exactly as a direct Claude Code request already does.

```bash
bun scripts/e2e-passthrough-claude-code-session.mjs
```

`MERIDIAN_DEFAULT_AGENT=passthrough` resolves the ambiguous `claude-cli/`
User-Agent to the passthrough adapter, reproducing the reported topology
without a LiteLLM instance: same adapter, same absent `x-litellm-session-id`,
same real client. The client runs with its own `CLAUDE_CONFIG_DIR` and a dummy
bearer token; the proxy keeps its real Claude Max authentication. The child
environment is scrubbed of `CLAUDE*` variables so running the gate from inside
Claude Code cannot hand the client a live messaging socket.

**Pass criteria** (asserted, non-zero exit on any):

- All three client invocations exit 0 and answer correctly.
- **No request takes the headerless tool-result bypass.**
- The turn after the tool round reports `lineage=continuation`. Before the fix
  the bypass skipped the end-of-turn store, so nothing was ever written under
  the key and no later turn could resume either.
- **No request classifies `unrelated-history`, and no invocation is refused
  with a 4xx** — the guard against the session-id keying above.
- A second conversation with the same prompt in its own directory does not
  inherit the first: its opening turn resumes nothing, and no session id it
  resumes belongs to the first conversation. Asserted by session id rather than
  by the absence of `continuation` — since #998 a passthrough tool round can
  resume its own session, so the lineage word alone cannot tell "resumed mine"
  from "inherited yours". Whether conversation 2 resumes at all is **not**
  asserted: the real client chooses how many tool rounds to take, so whether a
  checkpoint is stored varies between runs (measured both ways on consecutive
  runs). E56 owns the resume question, which it can assert deterministically
  because it drives the loop itself.

**What this gate deliberately does not assert.** The tool round *itself* still
classifies `not-found`, which is a separate and larger defect tracked in #996:
the passthrough adapter never resumes a tool round even with a session key it
does read, while `pi` and `opencode` resume the identical shape. The entry
stored at a passthrough early stop is a checkpoint boundary that lineage lookup
reports as missing by design, and the recovery path that should upgrade it does
not fire on this adapter. It predates this change and behaves identically with
a forwarded `x-litellm-session-id`, so the gate prints the classification as a
note rather than asserting it. It is also not a LiteLLM integration test — a real gateway would rewrite
the User-Agent and relay the body, which this does not model.

**Verified:** 2026-09-09, Claude Code 2.1.266 client, Haiku 4.5, 7 proxy
requests across three invocations. Pre-change the tool round reports
`diverged=independent-request:headerless-tool-result` and the `--resume`d turn
cannot resume. After:

```
turn 1   tools=0   msgCount=1  lineage=new           diverged=not-found      (auxiliary CLI request)
turn 1   tools=12  msgCount=1  lineage=new           diverged=not-found
turn 1   tools=12  msgCount=3  lineage=new           diverged=not-found      (tool round, no longer bypassed)
turn 2   tools=12  msgCount=5  lineage=continuation
```

Keyed on `x-claude-code-session-id` instead, the same run produced
`diverged=unrelated-history` and `API Error: 400`.

## E56: Namespaced tool-round resume

**What it proves:** a client-driven tool round resumes on **every** adapter,
whatever namespace its client tools sit in.

#983 gave each adapter its own passthrough client-tool namespace, so the
LiteLLM adapter registers client tools as `mcp__litellm__*`. The early-stop
tracker is what freezes the resume checkpoint, and it arms by matching those
names — but `noteAssistantMessage` called `noteAssistantContent` with the
**default** prefix. On that adapter nothing was ever added to `expected`: no
checkpoint UUID was frozen, no `passthroughToolCallIds` were stored, and every
tool round started a fresh SDK session (#996).

`isClientForwardedToolUse` is strict about foreign `mcp__*` names on purpose,
which is exactly what made the missed prefix silent instead of noisy. It took a
cross-adapter A/B and then a bisect to find:

```
15529b12 (pre-#983)  passthrough resumed 3/3 keyed tool rounds
96dc5605 (main)      passthrough resumed 0/3
with the fix         passthrough resumed 3/3
```

```bash
bun scripts/e2e-passthrough-namespace-resume.mjs
```

An identical four-round keyed tool loop on the three adapters that read an
explicit session key and run passthrough tool loops. `passthrough` is the one
that regressed; `pi` and `opencode` are the controls that made the regression
visible as an asymmetry rather than as an absolute.

**Pass criteria** (asserted, non-zero exit on any):

- Every loop completes and runs at least two real tool rounds.
- **Every keyed tool round reports `lineage=continuation`, on every adapter.**
- All three adapters agree on the tool-round shape. This is the assertion that
  actually catches the class of bug: a single-adapter gate would have passed
  throughout, because each adapter looks self-consistent on its own.

**Verified:** 2026-09-09, Haiku 4.5. On main before the fix, `pi` and
`opencode` report `continuation` on all three tool rounds and `passthrough`
reports `new` on all three. After, all three agree.

## E57: Letta conversation identity and cache reuse

Run `bun scripts/e2e-letta-identity.mjs` for an automated two-arm, real SDK/model
check before releases touching Letta or generic OpenAI conversation identity.
It asserts Letta continuation and cache reuse against a no-reminder OpenAI
control, with isolated proxy state and a fresh prompt prefix on each run. Set
`E2E_MERIDIAN_ROOT` to an independently installed package root to check its
`dist/server.js` instead of this checkout. Like
the manual procedure below, this reproduces Letta's wire shape; it does not
run the Letta Code binary. Actual cloud-client evidence is required separately.

**What it proves:** with Letta's agent-info reminder present, Meridian resolves
`adapter=letta` and the second turn resumes the same SDK session
(`lineage=continuation`), so the prompt prefix is read from cache instead of
re-written. The control repeats that request shape with no `Conversation ID`
line and its own prefix, and falls back to `adapter=openai`, which repacks the
conversation into the system prompt and rewrites the prefix on every turn.

Letta Code sends no session header of any kind. Its only identity on the wire is
the `conv-<uuid>` value inside the `<system-reminder>` agent-info block Letta
places in its opening user message; later turns carry it only because the client
replays the history. The probe therefore puts the reminder in the opening user
message alone, so the id Meridian resolves is found in the replayed history and
not in the newest message. The probe deliberately sends no header on either arm
— the absence is the point being tested. The two arms share the body shape and
differ only in whether the reminder is present; each arm uses its own prefix, so
neither arm's cache can warm the other's, and within an arm the turns differ
only by the appended exchange. Every execution also gives each arm's prefix a
fresh random nonce, because an upstream prompt-cache entry outlives a run: on a
machine that has run the probe before, the same fixed text would otherwise show
a turn-1 cache read the run never earned.

The driver here is a probe that reproduces Letta Code's wire shape, not the
Letta Code binary itself. The corresponding real-client evidence is the deployed
gateway running this same adapter module. So this procedure is what a maintainer
can re-run on this machine; it is not a substitute for a run with the client
installed.

**Prerequisites:**

- A proxy with a Claude Max login. The measured run used `claude-sonnet-5`.
- Prompts long enough to clear Anthropic's minimum cacheable prefix
  (~1024 tokens): the probe's prefixes are ~44 KB each, ~15k prompt tokens.
- Loopback needs no `MERIDIAN_API_KEY`; send no `Authorization` header.
- To run beside a live instance, relocate everything Meridian writes. Most paths
  follow `MERIDIAN_CONFIG_DIR`, but two do not: the plugin directory
  (`~/.config/meridian/plugins`) and `~/.config/meridian/design-token.json` (which
  has its own `MERIDIAN_DESIGN_TOKEN_PATH`). The Claude credential file,
  `~/.claude/.credentials.json`, has no switch either — so an isolated instance
  sharing a live login must set `MERIDIAN_CREDENTIALS_READONLY=1` to stop writes.
  The switches used here are `MERIDIAN_PORT`,
  `MERIDIAN_CONFIG_DIR`, `MERIDIAN_SESSION_DIR`, `MERIDIAN_TELEMETRY_DB` and
  `MERIDIAN_UPDATE_CHECK_PATH`:

```bash
BASE=/tmp/meridian-e2e-letta; rm -rf $BASE; mkdir -p $BASE/probe
MERIDIAN_PORT=3457 \
MERIDIAN_CONFIG_DIR=$BASE/config \
MERIDIAN_SESSION_DIR=$BASE/sessions \
MERIDIAN_TELEMETRY_DB=$BASE/telemetry.db \
MERIDIAN_UPDATE_CHECK_PATH=$BASE/update-check.json \
MERIDIAN_CREDENTIALS_READONLY=1 \
  bun run bin/cli.ts > $BASE/proxy.log 2>&1 &
until curl -sf http://127.0.0.1:3457/health >/dev/null; do sleep 1; done
```

```bash
BASE=http://127.0.0.1:3457
WORK=/tmp/meridian-e2e-letta/probe
PROXYLOG=/tmp/meridian-e2e-letta/proxy.log
mkdir -p "$WORK"

# Long stable prefixes. Arm B shares no wording with Arm A, so a prefix warmed
# by Arm A cannot be mistaken for a hit Arm B earned. Each execution adds a
# fresh nonce, so the same reasoning holds across runs too.
python3 - "$WORK" <<'PY'
import sys, uuid
work = sys.argv[1]
para_a = ("Meridian routes Anthropic-compatible traffic from local coding clients to a "
          "subscription-backed Claude backend. Preserving session identity lets a resumed "
          "conversation reuse the upstream prompt cache instead of paying to re-read the "
          "same prefix on every turn. This paragraph is deliberately long and unchanging "
          "so that it forms a stable cacheable prefix for measurement.")
para_b = ("A control arm needs a prefix of its own, otherwise a warm cache left behind by "
          "the first arm would look like a hit the control never earned. So this text "
          "shares no sentences with its counterpart and no n-gram long enough to matter. "
          "It is repeated to the same length on purpose, so the only differences between "
          "the arms are the reminder line and this wording.")
nonce_a, nonce_b = uuid.uuid4().hex, uuid.uuid4().hex
open(f"{work}/prefixA.txt", "w").write(f"[cache-run nonce {nonce_a}] " + " ".join([para_a] * 120))
open(f"{work}/prefixB.txt", "w").write(f"[cache-run nonce {nonce_b}] " + " ".join([para_b] * 120))
PY

# One OpenAI-shaped chat completion per call. No session header is ever sent;
# the only identity on the wire is the Conversation ID line in the opening user
# message, when the arm has it.
cat > "$WORK/probe.py" <<'PY'
#!/usr/bin/env python3
import argparse, json, sys, urllib.request, urllib.error

AGENT_ID = "agent-659724ce-6392-43c6-af75-d189559cbdae"

def reminder(conv_id):
    lines = [
        "<system-reminder> This is an automated message providing information about you.",
        f"- **Agent ID (also stored in `AGENT_ID` env var)**: {AGENT_ID}",
    ]
    if conv_id is not None:
        lines.append(f"- **Conversation ID (also stored in `CONVERSATION_ID` env var)**: {conv_id}")
    lines.append("- **Agent name**: Axiom (the user can change this with /rename)")
    lines.append("</system-reminder>")
    return "\n".join(lines)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arm", required=True)
    ap.add_argument("--turn", required=True, type=int)
    ap.add_argument("--conv-id", default=None)
    ap.add_argument("--prefix-file", required=True)
    ap.add_argument("--reply-in", default=None)
    ap.add_argument("--reply-out", default=None)
    ap.add_argument("--base", default="http://127.0.0.1:3457")
    args = ap.parse_args()

    prefix = open(args.prefix_file).read()
    rem = reminder(args.conv_id)

    system = {"role": "system", "content": "You are a terse assistant. " + prefix}
    user1 = {"role": "user", "content": rem + "\n\n" + "Reply with exactly the word ALPHA."}

    if args.turn == 1:
        messages = [system, user1]
    else:
        # The real client emits the reminder once, in the opening user message;
        # turn 2 replays that history and appends a message with no reminder.
        reply1 = open(args.reply_in).read()
        user2 = {"role": "user", "content": "Now reply with exactly the word BETA."}
        messages = [system, user1, {"role": "assistant", "content": reply1}, user2]

    body = {"model": "claude-sonnet-5", "max_tokens": 64, "stream": False, "messages": messages}
    req = urllib.request.Request(
        args.base + "/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    print(f"--- Arm {args.arm} turn {args.turn} ---")
    print(f"  Conversation ID on wire: {args.conv_id if args.conv_id else '(absent)'}")
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            status, text = resp.status, resp.read().decode()
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read().decode()

    print(f"  HTTP status            : {status}")
    if status != 200:
        print(text); sys.exit(4)

    parsed = json.loads(text)
    usage = parsed.get("usage") or {}
    details = usage.get("prompt_tokens_details") or {}
    print(f"  usage.prompt_tokens                       = {usage.get('prompt_tokens')}")
    print(f"  usage.prompt_tokens_details.cached_tokens = {details.get('cached_tokens')}")
    print(f"  usage.cache_write_tokens                  = {usage.get('cache_write_tokens', details.get('cache_write_tokens'))}")
    print(f"  usage (raw)                               : {json.dumps(usage, sort_keys=True)}")

    content = parsed["choices"][0]["message"].get("content")
    print(f"  assistant content                         : {json.dumps(content)}")
    if args.reply_out:
        open(args.reply_out, "w").write(content or "")

if __name__ == "__main__":
    main()
PY

run_turn() {
  # run_turn <arm> <turn> <conv-id-or-empty> <prefix-file> <reply-in> <reply-out>
  local arm="$1" turn="$2" conv="$3" prefix="$4" replyin="$5" replyout="$6"
  local cid_arg=() in_arg=()
  if [ -n "$conv" ]; then cid_arg=(--conv-id "$conv"); fi
  if [ -n "$replyin" ]; then in_arg=(--reply-in "$replyin"); fi

  before=$(wc -l < "$PROXYLOG")
  python3 "$WORK/probe.py" \
    --arm "$arm" --turn "$turn" "${cid_arg[@]}" \
    --prefix-file "$prefix" "${in_arg[@]}" \
    --reply-out "$replyout" --base "$BASE"

  echo "  --- raw proxy log lines emitted during this request ---"
  tail -n +"$((before + 1))" "$PROXYLOG" | sed 's/^/  | /'
  echo
}

# ARM A - Letta shape, fresh conversation id, no session header.
CONV_A="conv-$(python3 -c 'import uuid;print(uuid.uuid4())' | tr 'A-Z' 'a-z')"
run_turn A 1 "$CONV_A" "$WORK/prefixA.txt" "" "$WORK/reply-A1.txt"
sleep 3   # let the turn-1 cache write commit
run_turn A 2 "$CONV_A" "$WORK/prefixA.txt" "$WORK/reply-A1.txt" "$WORK/reply-A2.txt"

# ARM B - control: identical shape, no Conversation ID line, its own prefix.
run_turn B 1 "" "$WORK/prefixB.txt" "" "$WORK/reply-B1.txt"
sleep 3
run_turn B 2 "" "$WORK/prefixB.txt" "$WORK/reply-B1.txt" "$WORK/reply-B2.txt"
```

`run_turn` prints each request's usage and then dumps only the proxy log lines
that request produced, so the two arms cannot be confused in the evidence.

**Pass criteria** (in the response and in the proxy log):

- Both arms answer `ALPHA` then `BETA` with HTTP 200.
- Arm A turn 1: `cached_tokens = 0` and a `cache_write_tokens` about the size of
  the prefix.
- Arm A turn 2: `cached_tokens` is approximately turn 1's `prompt_tokens`, with
  a small `cache_write_tokens` for the appended turn. The proxy log line reads
  `adapter=letta` and `lineage=continuation`, and the following usage line reads
  `cache=99%` or similar.
- Arm B, the same request shape with no `Conversation ID` line and its own
  prefix: both turns log
  `adapter=openai` and `lineage=new`, and turn 2 still shows
  `cached_tokens = 0` with a full `cache_write_tokens` rewrite. The control is
  what attributes the hit to the reminder rather than to the prefix wording.

**Verified:** 2026-09-22 against the code at `579185b`, before the rebase onto 1.75.0, model `claude-sonnet-5`,
`stream:false`, `max_tokens:64`, no session header on either arm. The probe puts
the reminder in the opening user message alone, so the id Meridian resolves on
turn 2 comes from the replayed history, not from the newest message. Measured:

| Arm | Turn | prompt_tokens | cached_tokens | cache_write_tokens | Proxy log |
|---|---|---|---|---|---|
| A — reminder present | 1 | 15302 | 0 | 15300 | `adapter=letta lineage=new msgCount=1` |
| A | 2 | 15365 | 15300 | 63 | `adapter=letta lineage=continuation session=940542e5 msgCount=3`, `cache=100%` |
| B — control, no `Conversation ID` | 1 | 13220 | 0 | 13218 | `adapter=openai lineage=new msgCount=1` |
| B | 2 | 13286 | 0 | 13284 | `adapter=openai lineage=new msgCount=1` |

The two arms' absolute numbers differ because the prefixes differ; the
comparison is within each arm. Arm A turn 2 read 15,300 of its 15,365 prompt
tokens from cache and wrote 63; the control, whose bodies carry no
`Conversation ID`, fell through to `openai`, started a new session, and rewrote
its whole prefix both turns, reading nothing. The hit is therefore attributable
to the reminder in the replayed opening message, not to the prefix wording and
not to the newest message.

## E58: Headerless OpenAI tool-loop identity

**What it proves:** a generic OpenAI client running its own tool loop — sending
no session header of any kind — keeps one SDK session and reads its prompt
prefix back from cache on every round after the first, instead of taking the
headerless-tool-result bypass and re-writing it. The control sends the same
shape with no tool call at all and stays on the packed path, reading nothing
back.

A client's own tool loop resends the whole growing conversation every round,
ending in the `tool` message it just produced. With no identity those rounds
took the bypass: no session lookup, no cache write, and a fresh SDK session per
round — #820 measured 35k-56k cache-write tokens per turn against 46-53 on a
direct connection. The conversation fingerprint cannot stand in: it is
`(first user message, cwd)`, so two runs of one workflow started from one prompt
in one directory hash to a single key. Meridian instead derives
`tool-loop:<hash>` from the loop's own **first tool-call id** — issued per
generation, retained in the replayed history, so every later round derives the
same key and no two concurrent runs collide. A body with no tool call derives
nothing, so an ordinary chat is untouched.

The second half is why the first survives. A derived key is Meridian's own
inference, not a contract the client agreed to: a generic OpenAI client echoes
its **own** tool-call ids, not the ids Meridian forwarded, so the passthrough
tool checkpoint cannot always be settled. When it cannot, the continuation the
session store does confirm must win — it resumes and records the debug event
`passthrough.checkpoint_resume_preferred` — rather
than discarding the verified session and rebuilding. A client that supplies its
own key keeps today's replay-on-mismatch behaviour, so the exemption stays
scoped to the synthesized key.

```bash
bun scripts/e2e-tool-loop-identity.mjs
```

Two arms, no session header on either. The loop arm's first request is the
client's opening message, before any tool call (cold, no derived key); each
later turn appends the client's own `assistant.tool_calls` plus its `role:"tool"`
result, with the **first call id stable** for the life of the loop — the anchor
the derived key hashes. The control appends plain text turns and declares no
tools, so no key is ever derived and the packed path is the only one left.

The script starts its own proxy in-process on a spare port, with all state
relocated and credentials marked read-only (the `MERIDIAN_*` path overrides at the top of the script), so it
can run beside a live instance. It disables auto-defer
(`MERIDIAN_DEFER_TOOL_THRESHOLD=0`): with auto-defer on, the 23-tool set defers
every non-core tool, which flips `ENABLE_TOOL_SEARCH` and adds the billed digest
turn — a second SDK query inside one request whose usage the OpenAI response
reports, so the first turn read a cache it had just written and every prompt
looked roughly doubled. Deferral is E45/E53's subject, not this gate's.

**Prerequisites:**

- A proxy with a Claude Max login. The measured run used
  `claude-haiku-4-5-20251001` (`PROBE_MODEL` overrides).
- Loopback needs no `MERIDIAN_API_KEY`; no `Authorization` header is sent.
- Every execution gives the tools block and the system prefix a fresh random
  nonce. An upstream prompt-cache entry outlives a run, and tools render at
  position 0, so without a per-run tool nonce turn 1 reads the previous run's
  identical tools back from cache (measured: 5,661 tokens) and never starts
  cold.

**Pass criteria** (asserted, non-zero exit on any):

- Both arms complete every turn with HTTP 200.
- Loop turn 1 is cold: `cached_tokens = 0` and `cache_write_tokens` ≈ the whole
  prompt.
- **Every loop turn from the second reads ≥90% of the previous turn's prompt
  back from cache** — the derived continuation is real.
- Loop continuations write only the new-turn delta (measured 1-6% of the
  prompt).
- Every loop turn after the first tool round is `lineage=continuation`, and **no
  loop turn takes the `headerless-tool-result` bypass**.
- The control stays `lineage=new` and packed on every turn, with
  `cached_tokens = 0` and a full-prompt `cache_write_tokens` each turn.

The unsettled-checkpoint rescue is model-dependent — it needs the model to emit
a forwarded tool call under the derived key — so the debug event
(`passthrough.checkpoint_resume_preferred`; the script turns on debug logging for
its own instance) is printed as evidence rather than asserted.

**Verified:** 2026-09-22 against the code at `8059e07`, before the rebase onto
1.75.0 and on a branch that also carried an unrelated adapter; the tool-loop code
is identical, including the synthesized-key loser reclassification fix. Model
`claude-haiku-4-5-20251001`, `stream:false`, `max_tokens:512`, no session header
on either arm. Loop arm: 5 turns, 23 tools, 22 filler tools to clear the
minimum cacheable prefix. That run predates moving the checkpoint decision to the
debug log, so turns 3 and 4 show the normal-level line it printed then; the
script now reports the equivalent `passthrough.checkpoint_resume_preferred`
event:

| Turn | lineage | prompt_tokens | cached_tokens | cache_write_tokens | Proxy log |
|---|---|---|---|---|---|
| 1 | new | 15806 | 0 | 15796 | `adapter=openai lineage=new session=new` |
| 2 | new | 16000 | 15042 (94%, 95% of prev) | 948 | `adapter=openai lineage=new session=new` |
| 3 | continuation | 16447 | 15990 (97%, 100% of prev) | 447 | `resume=continued checkpoint=unsettled reason=synthesized-session-key` |
| 4 | continuation | 16765 | 16437 (98%, 100% of prev) | 318 | `resume=continued checkpoint=unsettled reason=synthesized-session-key` |
| 5 | continuation | 16946 | 16755 (99%, 100% of prev) | 181 | `lineage=continuation` |

Turn 2 is the first turn under the derived key, so `lineage=new` there is
expected; every turn after the first tool round resumes. The two
`synthesized-session-key` lines are the second claim: the model forwarded a tool
call under the derived key, the client's echoed id could not settle that
checkpoint, and the continuation was preferred over a rebuild. Control arm, no
tools, same shape:

| Turn | lineage | prompt_tokens | cached_tokens | cache_write_tokens |
|---|---|---|---|---|
| 1 | new | 9002 | 0 | 8992 |
| 2 | new | 9047 | 0 | 9037 |
| 3 | new | 9065 | 0 | 9055 |
| 4 | new | 9083 | 0 | 9073 |
| 5 | new | 9101 | 0 | 9091 |

The control reads nothing back and rewrites essentially its whole prompt every
turn, which is what the loop arm would cost on the bypass. The script exits 0,
closes its proxy, removes its scratch state directory and the SDK transcripts it
created (`~/.claude/projects/<scratch-cwd>`), and leaves the port free.

### Concurrent packed first turns

On a local filesystem or tmpfs, point `MERIDIAN_E2E_SCRATCH` at a private
scratch directory. Run with the installed Claude Code executable:

```bash
bun scripts/e2e-wire-matrix.mjs --claude="$claude"
```

The `unkeyed-chat-parallel` row waits for three overlapping, headerless
Chat Completions requests at a loopback Anthropic fixture. The three chats
have different prior history but the same last user message. Each must
receive its own capped tool handoff without publishing a fingerprint. Each
second round starts a separate derived tool-loop mapping; each third round
continues it. R1 compares the bytes of the recorded system, tools and
message prefix after normalizing only moving `cache_control` markers and
the CLI's string/single-text-block representation. The report contains byte
counts and matching digests, not request bodies. The first-to-second-round
transition is a fresh replay and has no prefix claim. No model is called.
Pass `--source-root=/absolute/path/to/unchanged-main` to repeat the failure
control with the same harness and the baseline's locked dependencies.

For live acceptance, build the branch and run the same Chat Completions
fixture against Claude Max with the same scratch setting and production
Fable model pin, if set:

```bash
node scripts/e2e-unkeyed-chat.mjs --claude="$claude" --credentials="$credentials_file"
```

The driver uses private, read-only credential copies and its own loopback
listener. All first turns must be independent; all three third rounds must
continue, read at least 90% of the prior prompt and write no more than 10%.
Keep only lineage and usage as evidence. Do not retry an account that is out
of usage credits or substitute another model for the acceptance result.

## E59: Node socket activation and idle exit

Build first with `npm run build`, then run `python3 scripts/e2e-socket-activation.py --live` on a host with Claude Max authentication. The probe launches the built CLI under Node with the systemd `LISTEN_FDS=1`/`LISTEN_PID` contract and an inherited fd 3; the parent keeps the socket open as a `.socket` unit would. It confirms a real model response, that a short model-route request restarts the two-second idle period, that `/health` polling does not, and that the proxy exits cleanly and can be reactivated on the same listener. Without `--live`, it verifies the process behavior without an authenticated model call, suitable for Linux containers. Use isolated config, sessions, workdir, and port; the resulting log path is printed by the probe.

## E60: Fresh replay tool names

Build first, then run `bun scripts/e2e-replay-tool-names.mjs` and again with `--stream` using Claude Max authentication. The probe sends a fresh Pi passthrough request containing twelve completed historical `bash` tool calls and one new user request. It observes the real SDK query while delegating to the real SDK, requires all twelve model-facing replay records to use the registered `mcp__oc__bash` name, and requires the model to make a new tool call that Meridian returns under the client's `bash` name. The probe fails on an SDK error, missing tool call, bare replay name, or incomplete stream envelope. It uses isolated config, sessions, and working directory; it does not assert that a model will always choose a tool on arbitrary prompts.

## E61: SDK nonstreaming fallback delivery

Run `bun scripts/e2e-unstreamed-fallback.mjs`. This starts the real Agent SDK and Claude Code CLI behind an isolated proxy with a local Anthropic API fixture. The fixture refuses each upstream streaming request before `message_start` with the reported `rate_limit_error` shape and answers Claude Code's nonstreaming retry. The text case requires one downstream `message_start`, the answer, `end_turn`, and one `message_stop`; the tool case requires the captured client tool and `tool_use` stop. A successful upstream streaming response must still pass unchanged. The tool case uses `MERIDIAN_PASSTHROUGH_MAX_TURNS=4` in its isolated environment so the CLI can complete its internal denied-tool turn. The tool-capped case keeps the default one-turn cap, so the CLI ends with `Reached maximum number of turns (1)` after the denied call; it must deliver the same tool envelope instead of an SSE error. The fixture proves SDK/CLI fallback and proxy delivery, not that a live Anthropic burst will occur on demand. `--case=text`, `--case=tool`, `--case=tool-capped`, and `--case=control` select individual cases for before/after comparison; `E2E_MERIDIAN_ROOT` selects another checkout.

Optional `E2E_CLAUDE_BIN=/absolute/path/to/claude` selects an exact installed CLI after the fixture clears inherited Meridian settings. The harness asserts and prints the proxy's resolved executable path. It uses an empty isolated Claude config directory, clears inherited auth tokens, makes Meridian credentials read-only, and disables updates and nonessential subprocess traffic; the API profile supplies only a dummy local key. This is credentialless SDK/CLI fixture evidence and does not establish actual Pi, model, or provider acceptance.

For the actual Pi path in #1289, `scripts/e2e-pi-capped-unstreamed.mjs --controlled`
uses installed Pi 1.0.2, SDK 0.2.141, CLI 2.1.285 and independently installed
Pi scrub 0.2.2 with the same local streaming refusal. Set `E2E_MERIDIAN_ROOT`,
`E2E_PI_CLI`, `E2E_NODE_BIN`, `E2E_CLAUDE_BIN` and `E2E_PLUGIN_PATH` to those
assets. It checks the real client read and exact returned receipt, plugin
routing/content, the default one-turn cap, checkpoint fork, saved-session
follow-up and the active history through supported `getSessionMessages()`.
Run the identical harness against unchanged main and the candidate.

The separate explicit `--live` arm requires `E2E_LIVE_PROFILE_FILE`, a private
access-token-only supported `oauth-token` profile snapshot, and verifies actual
Opus 5.5 assistant model metadata. The local API arm consumes no model quota
and proves no provider access. Both arms retain the scrub's leftover docs-wrapper
qualification; #1289 omits its reporter's Pi version and OS. Run E41's four
modes separately for cache and multi-call history evidence. Raw HTTP with Pi
headers remains a protocol control, not actual Pi proof.

## E62: Legacy single-step tool handoff

Run `bun scripts/e2e-single-step-abort.mjs --case=repeat` and again with `--case=single`. The local API fixture drives the real SDK/CLI with `MERIDIAN_PASSTHROUGH_EARLY_STOP=0`: one response emits two calls to the same client tool, and the control emits one. Both must deliver complete tool blocks and one `tool_use` terminal envelope without a client error. The fixture currently passes on unchanged main as well as the fix, so it is a regression control for the real SDK path, not a reproduction of #1095's alternate timing. The HTTP regression in `proxy-passthrough-deny-abort.test.ts` makes the SDK iterator complete normally after Meridian's self-abort; that case fails on unchanged main and passes with the cause-aware recovery correction. `E2E_MERIDIAN_ROOT` selects another checkout.

## E63: CLI-rejected client tool handoff

Run `bun scripts/e2e-rejected-tool-handoff.mjs --case=rejected` and then `--case=registered`. The credential-free local API fixture sends a bare `read` tool call while the real SDK/CLI has registered only `mcp__oc__read`. The CLI refuses dispatch before PreToolUse; Meridian must close the SSE envelope with exactly one client `read` call, `stop_reason: tool_use`, and no error. The registered-name control must also pass. `E2E_MERIDIAN_ROOT` selects another checkout for before/after comparison. On unchanged main after #1095, the rejected case emitted `max_tokens` followed by an SSE API error; it passes with #1116's recovery.
## E64: Client compaction summary replay

Run `bun scripts/e2e-compaction-summary.mjs` and again with `--legacy`. The local API fixture sends an OpenCode-shaped nine-message request to the real SDK/CLI, then a shorter summarized head with a preserved tail and a new turn. The default run requires the model-bound input to include the new summary and exclude the removed opening message. `--legacy` sets `MERIDIAN_COMPACTION_SURVIVAL=1` and requires the former resume behavior. `E2E_MERIDIAN_ROOT` selects another checkout: the default case fails on unchanged #1124 main because its model request lacks the summary, while both cases pass with #1089's fix.

## E65: Historical media attribution on fresh replay

Run `bun scripts/e2e-replay-media-attribution.mjs` and again with `--current-image` using Claude Max authentication. The first arm supplies one historical blue image and a text-only current Pi turn; the control adds a genuine red image to the current turn. Both use the real Agent SDK and model, inspect supported SDK session messages, and assert the historical image precedes `</conversation_history>`, the current image follows it only in the control, and Meridian's final provenance note reports the exact media counts. The model's answer is recorded for review without making its wording a brittle assertion.

For the affected client, install Oh My Pi in a disposable directory and run `E2E_OMP_PACKAGE=/absolute/path/to/node_modules/@oh-my-pi/pi-coding-agent bun scripts/e2e-omp-replay-media-attribution.mjs`. This uses Oh My Pi's actual session API to put an agent-owned image in prior context, sends a text-only current turn through an isolated Meridian proxy, and checks the actual client wire shape, `adapter=pi`, and `lineage=new`. `E2E_MERIDIAN_ROOT` selects another checkout or an independently installed Meridian package root; the latter loads `dist/server.js`. The fixture constructs the affected fresh-replay request directly; it does not edit a user's existing Oh My Pi session.

On 2026-09-25, macOS arm64, Oh My Pi 13.18.0, Agent SDK 0.2.141 and Haiku 4.5, the same client fixture on unchanged 1.76.6 answered that the user attached an image; after the provenance change it answered that the blue image was historical. A separate Sonnet 5 HTTP probe also answered incorrectly before and distinguished both no-new-image and real-new-red-image cases afterward. These observed model answers support the fix but are not deterministic assertions; the structural checks are the regression gate.

## E66: Interrupted turn after a settled checkpoint

Run `bun scripts/e2e-checkpoint-interrupted-turn.mjs` with Claude Max authentication (`PROBE_MODEL` overrides the default `claude-opus-5-5`). The gate starts an isolated in-process proxy with its own workdir and session store. An OpenCode-keyed first turn must produce one client `read` call. The follow-up then carries that call's complete result, a partial assistant text turn, and a new user turn — the history OpenCode keeps after a stream dies with `upstream_idle`. Require status 200 and `isResume=true` in `/telemetry/requests`. The negative control repeats the shape with a `tool_result` for an unknown call id and requires `isResume=false`, so only a settled checkpoint resumes.

On 2026-09-26 (Linux x64, Bun 1.3.14, Agent SDK 0.2.141, Claude Code 2.1.280, Opus 5.5), unchanged `cd1ada9` failed the resume assertion (`lineage=continuation` but `isResume=false`: the whole history was replayed), and the fix passed all checks. In the reported OpenCode session the same fresh replay of 1345 messages exceeded the context window, and every retry returned the same 400.

## E67: OpenCode V2 interrupted tool turn

Build Meridian, then run `E2E_OPENCODE_BIN=/path/to/opencode-2.0.16 E2E_PLUGIN_PATH=/path/to/independently-installed-opencode-scrub/dist/index.js bun scripts/e2e-opencode-checkpoint-fault.mjs` with Claude Max authentication. The gate runs the actual OpenCode 2.0.16 client with the Meridian V2 plugin installed through `meridian setup --v2` and an independently installed Meridian server scrub plugin. A real Opus 5.5 call makes one client tool call. The relay injects a single partial text SSE response followed by an error **without forwarding that response to Meridian**; the real client then retries with the saved `[tool_result, assistant text, user]` history. Require `lineage=continuation`, `isResume=true` for that exact retry, and an answered same-session follow-up. Raw client output stays in a private temporary directory; `summary.json` contains only the observed roles, block types, and gate outcomes. The injected fault establishes the client history shape; it is not a claim that the real SDK itself emitted the error.

On 2026-09-26, macOS arm64, OpenCode 2.0.16, Meridian V2 plugin, OpenCode scrub 0.2.3, Agent SDK 0.2.141, Claude Code 2.1.280 and Opus 5.5 produced the exact retry shape on both unchanged `cd1ada9` and the reviewed integration. Unchanged main verified `lineage=continuation` but used `isResume=false`; the corrected integration used `isResume=true` and completed the next same-session client turn. A Linux x64 image with Node 24.21.0 and Bun 1.3.14 passed the same corrected client gate. The [sanitized result](docs/maintenance/evidence/1165-opencode-interrupted-checkpoint.json) is escrowed here.

## E68: Client tool-change blocks in structured replay

Run `bun scripts/e2e-replay-tool-change-blocks.mjs` and again with `--stream`
using Claude Max authentication (`E2E_MODEL` overrides the default `haiku`).

omp sends a mid-conversation `system` message whose content is
`tool_addition`/`tool_removal` blocks when it activates a deferred tool. The API
accepts those block types only inside a `mid_conv_system` message, while
structured replay recasts every non-assistant message as a user turn, so a fresh
rebuild after compaction, undo or `diverged=not-found` failed outright. The text
replay path already drops unknown blocks, so only the structured path is
affected; the gate therefore includes real media to force that path and uses an
unused session key to force a fresh replay.

Require status 200 and exactly `PONG`, both `name` and nested `tool.name`
spellings rendered as `[Client added tool: grep]` / `[Client removed tool: bash]`
in supported SDK history, no raw `tool_addition`/`tool_removal` block reaching the
SDK, and `lineage=new`.

On 2026-09-28 (macOS arm64, Bun 1.3.14, Agent SDK 0.2.141, Haiku), unchanged
`8d4c88ce` returned `500` carrying `API Error: 400 messages.0.content.8: Input tag
'tool_addition' found using 'type' does not match any of the expected tags`, and
the fix answered `PONG` in both modes.
## E69: OpenCode V2 user-invoked skill

Build Meridian, then run `E2E_OPENCODE_BIN=/path/to/opencode E2E_PLUGIN_PATH=/path/to/independently-installed-opencode-scrub/dist/index.js bun scripts/e2e-opencode-skill-content.mjs` with Claude Max authentication. The gate starts an actual OpenCode V2 server with isolated config, data and home, and a project-level fixture skill whose body holds a random receipt. It admits the same prompt the V2 composer sends for `/skill` with nothing typed (`text: ""` plus a skill attachment), so the only model-visible content is the `<skill_content>` block. An observer on the real SDK query records only the prompt length and whether it holds the receipt and wrapper. Require both, and a reply containing the receipt. `--baseline` with `E2E_MERIDIAN_ROOT` pointing at an unchanged build asserts the original failure instead: an empty SDK prompt.

On 2026-09-27, Windows 10 x64, Bun 1.4.2, OpenCode 2.0.18, OpenCode scrub 0.2.3, Agent SDK 0.2.141, Claude Code 2.1.141 and Opus 5.5: unchanged `8d4c88c` sent a 0-character prompt, and the model answered that the message came through with no request. The fix sent 477 characters including the wrapper, and the reply was exactly the receipt. The [sanitized result](docs/maintenance/evidence/opencode-v2-skill-content.json) is escrowed here.

### Portable HTTP arm

```bash
bun scripts/e2e-skill-content-http.mjs            # bare /skill, nothing typed
bun scripts/e2e-skill-content-http.mjs --stream
bun scripts/e2e-skill-content-http.mjs --typed    # skill body plus a typed request
bun scripts/e2e-skill-content-http.mjs --typed --stream
```

The client arm above needs an OpenCode V2 install. Sanitization is proxy-side, so
this arm sends V2's exact composer shape over HTTP against the real SDK and needs
no client binary, which keeps the case runnable where only V1 is installed.

The deterministic assertion is structural: supported SDK history must contain the
random receipt, the `<skill_content name=...>` wrapper and the nested
`<skill_files>` list. Whether the model then acts on a bare invocation is its own
choice and is recorded, never asserted. Haiku has been observed calling an
unsolicited instruction block a prompt-injection attempt and declining it, while
quoting the receipt in the refusal, so the result reports `complied` (the reply is
the receipt alone) separately from `quotedReceipt`. Compare against extracted text, not `JSON.stringify` output,
which escapes the quotes inside `name="..."`.

On 2026-09-28 (macOS arm64, Bun 1.3.14, Agent SDK 0.2.141, Haiku), reverting only
`sanitize.ts` on the same tree failed with "The skill body did not reach the SDK
prompt" in both modes, and all four arms passed with the fix. Observed bare-arm
replies were the receipt alone; one earlier run on a conditional fixture had the
model acknowledge the skill and decline to run it, which is why the model's
wording is not the gate.
## E70: Fresh replay bounded to the context window

```bash
bun scripts/e2e-replay-budget.mjs
bun scripts/e2e-replay-budget.mjs --stream
```

The production failure needs a six-figure-token conversation, which no gate can
afford, so `MERIDIAN_REPLAY_BUDGET_TOKENS` (test-only, opt-in, ignored when
unusable) drives the same code path from a handful of turns. `E2E_REPLAY_BUDGET`
sets it, default 900. What this proves is the behaviour, not the constant.

Require status 200, the oldest turn absent from supported SDK history, the live
tail present, an `[Meridian: N earlier messages (~K tokens) were omitted …]`
marker with a non-zero count, and an answer drawn from the surviving tail — so the
turn is usable rather than merely admitted. Disabling the override so no trim
occurs must fail the oldest-turn assertion; that control confirms the gate is
sensitive to the trim rather than passing by construction.

On 2026-09-28 (macOS arm64, Bun 1.3.14, Agent SDK 0.2.141, Haiku), both modes
trimmed 12 messages (~3114 estimated tokens) and answered from the kept tail.

**Not covered.** The original 400 (`context_overflow` on an oversized replay) was
not reproduced live, and neither was the reactive retry, which needs a real
overflow from the model. Those remain covered only by the mocked envelope tests.

## E71: Claude Code auto-mode classifier isolation

**What it proves:** Claude Code's auto-mode permission classifier no longer
breaks session resume.

The classifier sends the conversation's own `metadata.user_id` session id with
a short transcript of its own (`tools=0 stream=false`, one or two messages).
Read as a turn, it classified `unrelated-history`, fresh-replayed and
overwrote the conversation's mapping, so the next real request diverged as
well: with auto mode on, no turn resumed past a classifier call. It also
waited behind the running turn on the session lease, which is exactly when
the turn is waiting on it.

The CLI names its request class in `x-claude-code-request-class`, but sends it
only with `CLAUDE_CODE_GATEWAY_HINT_HEADERS=1`, to a first-party base URL, or
under a remote flag. The adapter therefore uses the header when present and
otherwise the shape: session key, no tools, not streamed. A request carrying
the CLI's own `x-claude-code-session-id` needs nothing more, which also covers
the session-state classifier (one `Current state: …` message, no stop
sequence); any other request also needs a `</block>` or `</severity>` stop
sequence.

```bash
bun scripts/e2e-claude-code-auto-mode.mjs
```

Direct claude-code adapter, isolated `CLAUDE_CONFIG_DIR`, scrubbed `CLAUDE*`
environment and a dummy bearer token; the proxy keeps its real Claude Max
authentication. Main model defaults to `sonnet` (`PROBE_MODEL`), because auto
mode is gated by model. Each tool turn writes outside the client project: a
write inside it is auto-allowed without consulting the classifier, and a run
like that passes vacuously. The client talks to a recording relay in front of
the proxy, because the proxy log never prints headers; the relay is what tells
the header path apart from a shape match. Turn 4 runs with
`CLAUDE_CODE_GATEWAY_HINT_HEADERS=1`.

**Pass criteria** (asserted, non-zero exit on any):

- All four invocations exit 0 and answer correctly.
- At least one request logs `diverged=independent-request:auxiliary-request`.
  A run where the classifier never fires fails rather than passing vacuously.
- Turns 1-3 send no request-class header; turn 4 sends one on every request,
  and exactly the requests it labels `auxiliary` are isolated.
- Every main request after the conversation's first logs
  `lineage=continuation`. The classifier fires mid-turn, between a tool call
  and its result, so checking only each turn's first request misses the damage.
- No request logs `unrelated-history` or `concurrent-race`, and no invocation
  is refused with a 4xx.

Classifier `sessionWait` is reported, not asserted.

**Before/after (2026-09-30, Linux x64, Bun 1.2.20, Agent SDK 0.2.141, Claude
Code 2.1.286, `sonnet`).** Baseline `0ec52a2`: FAIL, 4 checks. 0 of 10
requests isolated; all 3 classifier requests (`tools=0 stream=false
msgCount=1`, one with request class `auxiliary`) classified
`unrelated-history`, and the main request after each one (msgCount 5, 11, 20)
diverged `unrelated-history` too. Branch: PASS. 3 of 10 requests isolated as
`auxiliary-request` (2 by shape, 1 by header), 6 of 6 later main requests
resumed, no collisions, classifier `sessionWait` 0ms each. The gate imports
`src/` directly rather than the built bundle, and this run used Bun 1.2.20 (not
the `packageManager` 1.3.11); neither affects the proxy path under test.

**Live acceptance (2026-09-30, owner's working proxy, one ongoing auto-mode
Claude Code session of ~700 messages).** The branch build replaced the
installed 1.79.0 at 20:30:29 local; counts below are from the proxy journal,
20:00 to 20:37, before an unrelated subagent collision began.

| | 1.79.0 (20:00–20:30) | Branch (20:30–20:37) |
|---|---|---|
| Main requests resumed (`continuation`) | 2 of 32 | 10 of 12 |
| Classifier requests isolated | 0 of 4 | 6 of 6 |
| Max session-lease wait, classifier / main | 105s / 189s | 0ms / 16ms |
| Cache hit per request (journal `usage:` lines) | 14–98%, median 64%, all requests | 100% on resumed main requests; 38–39% on classifier calls |

The two branch requests that did not resume: the first after the restart
(`not-found`, because earlier classifier calls had already overwritten the
mapping), and one `modified-history` from an interrupted turn.

## E72: Claude Code Agent-tool subagent session isolation

**What it proves:** Claude Code's Agent-tool subagents no longer break the
parent conversation's session resume, and each subagent resumes its own.

A subagent sends its parent's own `metadata.user_id` session id while running
a multi-turn conversation of its own; background subagents even overlap the
parent's turns. Under one key, parent and subagents read as
`unrelated-history` to one another, so none of them resumed, and they queued
on one session turn lease (3.9–189s observed live). The CLI stamps
`x-claude-code-agent-id` on every subagent request — stable across that
subagent's turns, distinct between subagents, sent without
`CLAUDE_CODE_GATEWAY_HINT_HEADERS` — and the adapter keys a subagent
`<sid>:agent:<agentId>`. Account routing (sticky and priority assignment)
still follows the root `<sid>`, so subagents stay on the parent's account.

```bash
bun scripts/e2e-claude-code-subagent-session.mjs
```

Direct claude-code adapter, isolated `CLAUDE_CONFIG_DIR`, scrubbed `CLAUDE*`
environment and a dummy bearer token; the proxy keeps its real Claude Max
authentication. Main model defaults to `sonnet` (`PROBE_MODEL`). Default
permission mode with `Bash(echo:*)` and `Agent` pre-allowed, so no auto-mode
classifier runs (E71 covers it). Turn 1 asks for two parallel foreground
subagents with two Bash calls each; turn 2 is a `--resume` follow-up. The
client talks to a recording relay that stamps each request's `x-request-id`
and records its agent id, because the proxy log never prints headers.

**Pass criteria** (asserted, non-zero exit on any):

- Both invocations exit 0 and answer correctly; every proxy request line maps
  to a relayed request.
- At least two distinct agent ids each made two or more requests. A run where
  the model never spawns subagents fails rather than passing vacuously.
- Every subagent request after that subagent's first logs
  `lineage=continuation`.
- Every main request after the conversation's first logs
  `lineage=continuation`.
- No request logs `unrelated-history` or `concurrent-race`; no main or
  subagent request waits over 1000ms on a session lease; no invocation is
  refused with a 4xx.

**Before/after (2026-10-01, Linux x86_64, Bun 1.3.11, Agent SDK 0.2.141,
Claude Code 2.1.287, `sonnet`).** Baseline `55b3110`: FAIL, 4 checks. Two
subagents ran three requests each (`tools=19`, msgCount 2/5/8); all six
classified `unrelated-history`, so 0 of 4 later subagent turns resumed, and
the parent's request after them (msgCount 5) diverged `unrelated-history` too.
Subagent session-lease waits were 1.7–8.9s. Branch: PASS. Two subagents, three
requests each: 4 of 4 later subagent turns and 2 of 2 later main requests
logged `lineage=continuation`, no request collided, and the longest
session-lease wait across all 9 requests was 1ms. The gate imports `src/`
directly rather than the built bundle.

## E73: Unknown thinking display values

**What it proves:** a request whose `thinking.display` the bundled Claude Code
CLI does not know still runs, instead of killing the SDK subprocess.

Interactive Claude Code in connector-text mode (seen on 2.1.287) sends
`thinking: { type: "adaptive", display: "updates" }`. Meridian forwarded it to
the Agent SDK, which passes `display` to its subprocess as
`--thinking-display updates`; the bundled CLI accepts only
`summarized|omitted|highlights` and exited 1 before the turn started
(`sdk_termination reason=process_exit exit=1`), so every such turn failed.
`buildQueryOptions` now forwards `display` only when the bundled CLI accepts
it (`summarized`, `omitted`, `highlights`) and drops anything else, logging
`thinking display "<value>" dropped`; the CLI then uses its default display.

```bash
bun scripts/e2e-thinking-display.mjs
```

The HTTP-shaped smoke test above uses the real proxy, Agent SDK and bundled
subprocess; model `sonnet` (`PROBE_MODEL`). It clears `MERIDIAN_*` settings and
uses its own config directory so disabled-thinking settings cannot mask the
subprocess failure. It does not establish actual interactive-client behavior.

The actual-client gate drives Claude Code 2.1.287 in a POSIX PTY, types the
request after the TUI is ready, and reconstructs its terminal screen with
Python 3, `pyte==0.8.2` and `wcwidth==0.2.13`. Build first; use an isolated native
credential directory and the explicitly pinned client executable:

```sh
npm run build
E2E_CLAUDE_CLIENT=/absolute/path/to/claude-2.1.287 \
E2E_PROFILE_CLAUDE_DIR=/absolute/path/to/owned-native-credentials \
bun scripts/e2e-thinking-display-interactive.mjs
```

Run that same command against a built unchanged checkout with
`E2E_MERIDIAN_ROOT=/absolute/path/to/baseline` and
`E2E_EXPECT_DISPLAY_FAILURE=1`: it requires the native `updates` rejection,
not any arbitrary failure. On the fixed checkout, repeat with
`E2E_DISPLAY_MODE=summarized`, `highlights`, and `disabled`. For the actual
print-mode `omitted` control use `E2E_CLIENT_MODE=print E2E_DISPLAY_MODE=omitted`.
Interactive 2.1.287 sends `updates` even for the `omitted` flag; do not label
that run evidence that the SDK retained `omitted`.

The harness isolates client settings, project, proxy config and session storage,
uses the real SDK without replacing its result, observes the actual client HTTP
body and native served model, requires the random receipt in both the completed
HTTP turn and client output, and joins cleanup. It also requires the current
request to be outside the replay-history envelope: this caught a second bug
where trailing client `system` metadata made the current request historical.
Only the replay copy now combines that metadata with the current user turn;
lineage and budgets retain the original request. Preserved results and causal
controls are in [the integration evidence](docs/maintenance/evidence/1230-interactive-thinking-display.md).

**Pass criteria** (asserted, non-zero exit on any):

- `display: "updates"` returns 200, streams the requested word, and emits no
  `event: error`.
- `display: "summarized"` still answers the same way.
- No `thinking disabled` line: thinking actually reached the SDK.
- The dropped `"updates"` display is logged exactly once.

**Before/after (2026-10-01, Linux x86_64, Bun 1.3.11, Agent SDK 0.2.141,
bundled CLI 2.1.284, `sonnet`).** Baseline `3cb65df`: FAIL, 2 checks — the
`"updates"` request returned 200 with an `event: error` and no text (the
subprocess had exited on `--thinking-display updates`) and nothing logged a
drop; `"summarized"` answered. Branch: PASS, 4 of 4: both answered, thinking
was not forced off, and the drop was logged once. Live, the owner's interactive Claude Code 2.1.287 session failed
10 of 10 turns through the proxy with this error before the fix.

## E74: Restart drain under overlapping traffic

**What it proves:** `POST /drain` gives a supervisor an idle window while real
requests overlap, without losing the request that arrives during it (#1224,
contract #1282).

```bash
bun scripts/e2e-drain-live.mjs                     # build with the route
bun scripts/e2e-drain-live.mjs --expect-baseline   # build without it
```

The script starts the proxy in-process with an API key and isolated config and
session directories, starts one real streaming request, opens a drain, then
sends a second real request (`E2E_MODEL`, default `claude-opus-5-5`). Costs a
few cents of real tokens.

**Pass criteria** (asserted, non-zero exit on any):

- A keyless `POST /drain` is 401; the keyed one starts the drain.
- The second request is held: `/inflight` shows `drain.held: 1`, it is not in
  `total`, and no SDK query starts for it.
- The first stream finishes untouched and `total` reaches 0 while the second is
  still held.
- Only the keyed `DELETE /drain` ends the drain; the held request then runs and
  completes, and nothing is left held or in flight.

With `--expect-baseline`, `POST /drain` must be 404 and the two requests must
overlap (`total: 2`). The run proves the hold in-process under Bun with a real
model; it does not drive a real supervisor or restart.
[Evidence](docs/maintenance/evidence/1224-drain-live-20261013/README.md).

## E75: Readiness follows the instance's real Claude egress

**What it proves:** `/readyz` fails `upstream-claude` after real connection
failures and recovers on a real answer (#1232, contract #1281).

```bash
bun scripts/e2e-upstream-reachability-live.mjs
```

The proxy runs in-process with shortened `MERIDIAN_UPSTREAM_UNREACHABLE_*`
thresholds. One real request records an answer; the egress is then cut for
real by pointing the SDK subprocess at a proxy port nothing listens on, with
retries off. Pass criteria: requests fail; `/health` reports `upstream.claude`
`unreachable` with the failure kind; `/readyz` fails `upstream-claude` while
`/livez` stays up; after the hold `/readyz` admits traffic (`probing`) and one
real answer clears the run. The isolated config has no profiles, so `/readyz`
also fails its separate `profiles` check; the gate reads only the
`upstream-claude` line.
[Evidence](docs/maintenance/evidence/1232-reachability-live-20261014/candidate-report.json).

## E76: Consecutive auxiliary replays reuse their cached history

**What it proves:** a run of Claude Code side calls over a growing history
reads the shared prefix from the prompt cache instead of rewriting it (#1297).

```bash
bun scripts/e2e-auxiliary-cache-live.mjs                     # build with the fix
bun scripts/e2e-auxiliary-cache-live.mjs --expect-baseline   # build without it
```

Sends three caption-shaped requests (agent id header, streaming, the client's
tools, the caption prompt appended to the last user message) over one subagent
history that grows by a tool round each time, with a fresh nonce so no earlier
run's cache is hit (`E2E_MODEL`, default `claude-sonnet-5-5`). Every caption
must be handled as an auxiliary request. With the fix, captions 2 and 3 read at
least 80% of what caption 1 wrote and write under half of it.
[Evidence](docs/maintenance/evidence/1297-auxiliary-cache-20261014/README.md).

## E77: Progress captions from the interactive client

**What it proves:** a subagent's progress captions leave its working session
alone with the real interactive Claude Code client (#1288, #1292).

```bash
bun scripts/e2e-claude-code-captions-interactive.mjs [--expect-baseline]
```

Print mode never sends captions, so the script drives the interactive TUI in a
PTY (`scripts/e2e-claude-code-captions-interactive-driver.py`, Python 3 only)
with two subagents kept busy for two minutes. A recording relay ties each proxy
log line to its agent id. Pass: at least one caption is handled as an auxiliary
request and the next request of each captioned subagent resumes
(`lineage=continuation`). Claude Code 2.1.346-2.1.357 first asks for the caption
from short notes (`tools=0 msgCount=1`); after a notes request without a usable
reply it sends the whole conversation, as earlier versions always did. Both are
auxiliary requests. `--expect-baseline` requires no isolated caption and a
`modified-history` divergence. Both builds also show early divergences in the
interactive flow (a tool-less streamed request at startup, each subagent's first
request repeated); those are outside this gate.
[Evidence](docs/maintenance/evidence/1292-captions-interactive-20261014/README.md).

## E79: Stopped turn: discarded output resumes, kept output replays

**What it proves:** a client that stops a streaming turn after output reached
it gets a next turn consistent with what it kept. Discarding the partial (Pi,
Prime Agent) resumes the stopped turn's session with the prompt cache; keeping
it (OpenCode, Oh My Pi) replays the conversation, partial included. See the
session spec, *Interrupted turns*.

```bash
npm run build
bun scripts/e2e-client-abort-resume.mjs --fixture
E2E_PI_BIN=/path/to/pi E2E_OPENCODE_BIN=/path/to/opencode \
  bun scripts/e2e-client-abort-resume.mjs --fixture --case=all
E2E_ALLOW_LIVE_MODEL=1 bun scripts/e2e-client-abort-resume.mjs --live [--model=claude-sonnet-5-5]
```

The gate starts the built `dist/cli.js` under Node in its own process for each
case, because only a real socket close is a disconnect: with the server and
client in one Bun process the client's abort never reaches the server, the
stopped turn completes and publishes, and the next turn resumes output the
client never received, on any build. `--fixture` points the real Claude Code
child at a scripted upstream in the harness through an `api` profile under an
isolated HOME, so it needs no model, and the checks include what that upstream
received for the next turn. `--live` uses the default Claude login read-only and
stops on any usage refusal. Because that login lives in the real Claude config,
live mode keeps the real HOME, and its SDK child writes the run's transcripts
under that config's projects directory for the isolated workdir; the script
never edits or deletes them. `E2E_MERIDIAN_ROOT` serves another built checkout
as a before/after control, and `summary.json` records `/health`'s build identity
per case.

Cases (`--case=` a comma list; the four HTTP cases by default, `all` for six):

- `discard`, `keep`: a direct HTTP client with Pi's headers (concurrent turns
  allowed) sends a ~15k-token first turn, streams a second turn and closes it
  after 40 characters of text (before `message_stop`), then sends the third
  turn without the partial (`discard`) or with it as an assistant message
  (`keep`).
- `strict-discard`, `strict-keep`: the same with Prime Agent's headers, whose
  adapter refuses a request that lost a commit race while waiting. The third
  turn is sent while the second still holds the session, so it waits out the
  stop's cleanup and marking (the interrupted-turn race exemption).
- `pi` (fixture only, `E2E_PI_BIN`): real Pi 1.4.0 in RPC mode with the
  Meridian extension installed by `meridian setup --client pi` under an
  isolated HOME and `PI_CODING_AGENT_DIR`, with `E2E_PI_BIN`'s directory first
  on PATH so setup's `pi --version` gate reads that Pi; turn 2 is stopped with
  Pi's RPC `abort`, its Esc.
- `opencode` (fixture only, `E2E_OPENCODE_BIN`): real OpenCode 2.2.0 behind
  `opencode serve`, isolated per the [plugin preflight](#required-meridian-opencode-plugin-preflight):
  `meridian setup --v2 --opencode-bin`, exactly one configured Meridian plugin,
  reported `active` by `/api/plugin`, and its identity headers recorded by the
  harness's relay; turn 2 is stopped with `POST /api/session/:id/interrupt`.

Pass criteria (deterministic; model wording is never asserted):

- `discard`, `strict-discard`, `pi`: `lineage=continuation` resuming the turn-1
  session; the resumed history (supported `getSessionMessages` for the HTTP
  cases) and, in `--fixture`, the upstream's next-turn input hold turn 1, the
  stopped question and the new one but not the partial; in `--live` the resume
  reads at least 90% of turn 1's cached prefix.
- `keep`, `strict-keep`, `opencode`: `diverged=interrupted-turn-kept:kept-assistant`
  with no resume; the replayed history and the upstream's input carry the
  partial. The `opencode` case also asserts OpenCode sent the partial back as
  an assistant message, the `pi` case that Pi sent none and that setup reported
  the version `E2E_PI_BIN --version` prints.
- `strict-*`: the third turn waited for the session (`sessionWait` > 0) and was
  answered rather than refused.
- All: the stop came before the turn finished and every `tool_use` is paired.

`summary.json` keeps lineage lines, telemetry counters, request shapes and
booleans only.

## E80: Claude Code in-process teammate session isolation

**What it proves:** named agents of a Claude Code agent team (in-process
teammates, the `Agent` tool with a `name`) no longer break the parent
conversation's session resume, and each teammate resumes its own. Companion
of E72.

A teammate sends its parent's `metadata.user_id` session id like an Agent-tool
subagent, but its `x-claude-code-agent-id` is `<name>@<team>` (for example
`alpha@session-2dfad12f`), not an opaque token. The adapter rejected that shape
and keyed the teammate by the bare session id, so parent and teammates
overwrote one another's mapping: every turn logged `unrelated-history`, replayed
the whole history without the prompt cache, and queued on one turn lease. In a
real session (Claude Code 2.1.322, ten teammates beside a ~200k-token parent)
every parent turn for three hours read only the ~25k system/tools prefix from
cache, waited 30–330s on the lease, and teammates failed with "Session turn
exceeded its maximum hold time". The agent id pattern now also accepts one
`@` between two token parts.

```bash
bun scripts/e2e-claude-code-teammate-session.mjs
```

Teammates exist only in the interactive REPL (`-p` runs a named agent as a
plain subagent even with agent teams on), so the gate drives the client under
tmux on a private socket (`tmux -L`), with onboarding and workspace trust
pre-seeded in an isolated `CLAUDE_CONFIG_DIR` and
`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`. Otherwise it is E72's setup: a
recording relay ties each proxy line to the agent id it carried, and the
pass criteria are E72's plus "at least two agent ids of the `name@team` shape
made requests", so a run without teammates fails.

**Before/after (2026-11-10, Linux x86_64, Bun 1.4.4, Claude Code 2.1.322,
`sonnet`).** Baseline `upstream/main` (1.89.0): FAIL, 4 checks. Teammates
`alpha@…` and `beta@…` made four requests each; all 12 non-first requests
logged `lineage=new diverged=unrelated-history`, session-lease waits 0.7–3.6s.
Branch: PASS. 6 of 6 later teammate turns and 5 of 5 later parent requests
logged `lineage=continuation`, no collision, longest lease wait 2ms.
Maintainer rerun (2026-11-13, Linux x86_64, Claude Code 2.1.323, `sonnet`):
PASS. Teammates `alpha@…` and `beta@…` made four requests each; 6 of 6 later
teammate turns and 5 of 5 later parent requests resumed, no collision across
15 requests, longest lease wait 5ms.

## E81: Abandoned turn lock after a failed release

**What it proves:** a conversation whose cross-process turn lock failed to
release (#1525: `ENOSPC` renaming the lock away on a full disk) no longer
wedges. The proxy reclaims a lock stamped with its own incarnation whose lease
it already ended, and keeps retrying the cleanup in the background.

```bash
bash scripts/e2e-abandoned-turn-lock.sh   # E2E_MODEL, CLAUDE_BIN, E2E_PORT, TURN2_LIMIT optional
```

Filling a real disk needs root, so the harness stages the same failure with a
read-only `turn-locks` directory: the release's rename out of it fails with
`EACCES` through the same path as `ENOSPC`. Write access is restored before
turn 2, as freeing space would.

**Before/after (2026-11-13, Linux x86_64 WSL2, Claude Code 2.1.323, `sonnet`).**
Baseline `main` (`663311e`): FAIL. The release failed, turn 2 (`claude -p
--continue`) queued behind the lock until its 120s client timeout and the lock
remained. Branch: PASS. Turn 2 continued the conversation in 3s
(`lineage=continuation`, session wait 25–62ms) and the lock was gone.

## E82: Torn turn lock after a host crash

**What it proves:** a conversation whose cross-process turn lock a host crash
tore no longer wedges. After a crash on 2026-09-29 one conversation's lock was
left with an `owner.json` of 338 NUL bytes, and every later turn of it waited
out the acquire timeout and failed (38 times in 3 hours) until the directory
was deleted by hand. The proxy now reclaims an ownerless lock whose last
activity predates the current boot.

```bash
bash scripts/e2e-torn-turn-lock.sh   # E2E_MODEL, CLAUDE_BIN, E2E_PORT, TURN2_LIMIT, E2E_REPO optional
```

A host crash cannot be staged on demand, so the harness stages what it leaves:
turn 1 runs and its lock's name is recorded, the proxy stops, and the lock is
recreated with an all-NUL `owner.json` and every mtime an hour before the
current boot (read from `/proc/uptime`). The proxy starts again and turn 2
(`claude -p --continue`) follows.

**Before/after (2026-11-15, Linux x86_64, Claude Code 2.1.322, `haiku`).**
Baseline `main` (`3a48b0d`, same coordinator as 1.91.0): FAIL. Turn 2 hung until
its 120s client timeout and the lock remained. Branch: PASS. The proxy logged
the reclaim, turn 2 continued the conversation in 8s (`lineage=continuation`)
and no lock was left.

## Concurrent transcript publication

Run `bun scripts/e2e-publication-lifetime.mjs` and again with `--stream` after lifecycle or publication changes. This gate uses real Claude Max queries and two concurrent HTTP conversations, each with a fresh and resumed turn. A timing hook pauses each request after its real SDK writer lease is released, promotes its request pin as the owning proxy would, and runs a separate collector process before publication. The collector uses zero grace periods and the supported SDK deleter, exercising the destructive race in an isolated session store and disposable project.

Require four successful competing sweeps with no deletions, correct fixture identifiers in both answers, valid response envelopes, durable mappings, and unchanged source transcripts inspected through `getSessionMessages`. To verify rolling upgrades, set `E2E_COLLECTOR_MODULE` to the absolute `src/proxy/sessionLifecycle.ts` path in the previous checkout and repeat. The SDK itself is not mocked.

## Lineage hash integrity and upgrade

Run `bun scripts/e2e-lineage-hash-migration.mjs` and again with `--stream`; repeat with `E2E_MODEL=sonnet`. The gate establishes a real client tool loop whose result comes from a disposable fixture file, then changes only `is_error` in its supplied history. Require fresh replay with the revised metadata, a FAILED answer instead of the original SUCCEEDED answer, and unchanged source history.

A second case installs a persisted mapping containing the legacy digest format for that real source. Require one complete replay with call identity/arguments and result data, then an ordinary continuation with the correct answer. All inspection uses supported SDK `getSessionMessages`. Run the E41 sequential/parallel and undo-gap controls too when changing the encoding.

## Block appends and OpenCode hook removal

Run `bun scripts/e2e-block-continuations.mjs` and again with `--stream`. Run both modes with `E2E_MODEL=sonnet` and `--image` to exercise appended media. The real SDK/HTTP gate executes a fixture-read tool, appends text (and optionally an image) to its completed result slot, and requires continuation with only the new content delivered, no repeated tool call, and the correct answer.

It also removes a recognized OpenCode `{"continue":true}` hook envelope and requires continuation, then removes a meaningful fixture field and requires complete replay without that field in the SDK input or answer. Supported `getSessionMessages` inspection verifies input and source immutability. `--case=append`, `--case=hook` and `--case=drop` select individual cases for before/after comparisons. Run the existing E41, undo-gap and hash-migration controls alongside this gate when changing the classifier.

For growing histories, add `--extended --delay-input-ms=4000`. This supplies appended context followed by the prior assistant reply and a new user question requesting one JSON object. A timing wrapper delays the second SDK input if one is emitted; it still calls the real SDK. The unsafe multi-input path can concatenate two model answers. Require one complete JSON answer with the original record, new suffix and image color, and zero delayed secondary inputs after coalescing.


## Revised-history conflicts and checkpoint fidelity

Run `bun scripts/e2e-modified-history-conflict.mjs` and again with `--stream`. Scheduling gates hold one real SDK turn while a revised, growing request queues under the same OpenCode session. Require complete fresh replay, the new result and supplied assistant decision in schema-validated JSON, an ordinary resumed follow-up, and unchanged source history through supported `getSessionMessages`. SDK/model responses are real.

Run `bun scripts/e2e-duplicate-checkpoint.mjs` in both modes. The real model must emit two identical tool calls; otherwise the fixture precondition fails. Non-streaming currently delivers one call; streaming delivers both before hooks recognize duplication. The stored checkpoint must match the delivered IDs, all returned results must resume, and the source must remain unchanged. This gate does not claim streaming deduplication.

Run `bun scripts/e2e-settlement-proof.mjs` in both modes to verify revised history following a completed real tool checkpoint. Require the supplied decision in the SDK input and answer, unchanged source history, and a resumed ordinary follow-up. Keeping old completed checkpoints must not force future turns to replay.


## Claude Code, Oh My Pi and OpenCode trailing system reminders

Run `bun scripts/e2e-claude-code-system-delta.mjs` in both modes (`--stream`); repeat with `E2E_MODEL=claude-sonnet-4-6` and the `--image` flag to validate a native image tool result followed by a reminder. Require the actual tool result, reminder identifier and optional image color in the answer, checkpoint resume, no reminder promoted into the SDK system prompt, and unchanged source history through supported `getSessionMessages`.

Repeat the direct gate with `--revise-history` and separately with `--insert-history` in text/image and streaming/non-streaming modes. Edited or inserted user history must replay fresh and deliver its revised or inserted identifier, with no removed identifier, no assistant attribution on the reminder, and the replay history boundary preserved. Matching pending tool IDs alone must never discard earlier edits.

Run the direct gate with `--blank-reminder` in both response modes, with and without `--image`. Whitespace-only text does not qualify for the narrow reminder exception: require fresh replay, the correct tool value/context and optional image color, and unchanged source history.

Repeat every case above with `--agent pi`. Oh My Pi upgrades developer-origin notes (advisor, async results, todo nudges) to a mid-conversation `system` turn after tool results, producing the same tail. The gate sends `x-meridian-agent: pi` and additionally requires telemetry to record `adapter=pi`, so a pass cannot come from Claude Code detection.

Repeat every case above with `--agent opencode`. This protocol gate requires `E2E_CLIENT_PLUGIN_PATH` pointing to an installed `dist/meridian-v2/index.js` and `E2E_PLUGIN_PATH` pointing to the installed OpenCode server scrub. It executes the real V2 HTTP hook in an owned host fixture and verifies server scrub loading before inference, then hook invocation/error counts afterward. This does not replace the actual OpenCode 2.0.21 client before/after gate or E41/E42 acceptance. OpenCode 2 sends instruction updates (a changed `AGENTS.md`, a date rollover, an MCP or skill catalog change) as a native mid-conversation `system` turn after tool results on models that accept system updates, producing the same tail. The gate sends `x-meridian-agent: opencode`, an OpenCode user agent and an `x-opencode-session` key, and requires telemetry to record `adapter=opencode`.

For LiteLLM, set `E2E_LITELLM_BIN` to the executable from `litellm[proxy]==1.108.0` and run the gate with `--agent passthrough` in both response modes. The real gateway forwards the fixture's stable `x-litellm-session-id` and Messages payload to Meridian. Require `adapter=passthrough`, checkpoint resume and delivery of the result and reminder through the real SDK. Repeat with `--revise-history` to verify replay, or use `--expect-replay` on the unfixed baseline.

Run `bun scripts/e2e-claude-code-client.mjs` for the full installed Claude Code 2.1.259 → Meridian → real SDK loop. `E2E_CLAUDE_CLIENT` can name that exact client binary. The fixture isolates the outer client's settings and enables its `CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM` flag; `--bare` suppresses the shape and is unsuitable. The real CLI reads a disposable fixture, sends its native `<total_tokens>` system reminder, then resumes for an ordinary follow-up. Require both proxy continuations to resume, delivery of both reminders to SDK user history, correct answers, and unchanged source history.

`--capture` runs only the real client's wire-format probe against a scripted local endpoint. It does not contact the SDK and is not a substitute for the full E2E gate. The fixture checks the exact client version; newer versions are separate compatibility targets. This case does not validate OpenCode/Orca cross-tool session ownership (#946).

## Claude Code system turns across tool rounds (E77)

The title's label is the one this gate carried where it was written, unrelated
to the progress-captions section above. Code refers to this section by its name.

**What it proves:** every tool round of a Claude Code conversation resumes its
SDK session, where on `claude-fable-5-1` every round after the first replayed
the whole conversation into a new one.

With its `mid-conversation-system` feature on, claude-cli ends a tool-result
request with a `system` turn. For Fable 5.1 it appends a reminder to that turn
which lives for the one request. Captured from claude-cli 2.1.289 against a
scripted API, turn by turn:

```
request 2   … user[tool_result ×2]
            system[ "<total_tokens>14994880 tokens left</total_tokens>" (cache_control),
                    "First privately list what you need next; then request every item
                     that doesn't depend on another's result in this one response." ]
request 3   … user[tool_result ×2]
            system "<total_tokens>14994880 tokens left</total_tokens>"
            assistant[tool_use] user[tool_result]
            system[ "<total_tokens>14989880 tokens left</total_tokens>" (cache_control),
                    "First privately list what you need next; …" ]
```

The token notice stays, with the number it was sent with. The reminder is gone
from the earlier turn and a new one trails the new results. Its transcript
records it as a `batching_reminder_sent` attachment. `claude-opus-5-5` and
`claude-sonnet-5-5` get the system turn and no reminder (same client, same
gate).

Meridian hashed the request as it arrived, reminder included, so the next
request never matched the stored history: `lineage=new
diverged=modified-history`, a fresh SDK session and the conversation sent
again as a replay. The first tool round did resume, because the request
before it has no such turn, and that is the one round the earlier real-client
gate (`e2e-claude-code-client.mjs`, 2.1.259) runs.

Measured on a working proxy, 2026-10-05 18:30–18:53Z (nine Fable 5.1
subagents of four Claude Code sessions; that proxy's telemetry rows and
session log, which are private and not in the repository):

| Fable request, by what the proxy made of it | Requests | Cache written | Cache read | Output |
|---|---|---|---|---|
| Tool round, `modified-history` (replayed) | 32 | 5,375,755 (167,992 each) | 1,147,626 | 351,685 (10,990 each) |
| Tool round, `continuation` (resumed) | 6 | 60,110 (10,018 each) | 348,063 | 10,283 (1,714 each) |
| Progress summary (auxiliary request) | 82 | 788,256 | 2,942,308 | 4,927 |
| First request of a subagent (`not-found`) | 6 | 133,440 | 214,623 | 1,761 |

The replayed rounds wrote seventeen times the cache of a resumed one and, with
none of the model's earlier reasoning in a replay, produced six times the
output.

The fix is `canonicalizeClaudeCodeMessagesForLineage`
(`src/proxy/adapters/claudecode.ts`), the hook OpenCode already uses for
text it sends with one request only. Only the exact known batching reminder
at the end of a `system` turn is excluded. Cache breakpoints do not establish
that later text is transient: every other block, including durable text after
a breakpoint and reminder lookalikes, remains significant. Message positions
are kept, and the request the model reads is
untouched: the reminder is still delivered with its round.

### A system turn that is the reminder alone (claude-cli 2.1.294)

On 2026-10-07/08 a contributor's orchestrators (client 2.1.294) sent Fable
subagent rounds ending in a system turn that held the reminder and nothing
else, and the next request carried no trace of it: the reply sat where the
turn had been.

```
request k     … user[tool_result]  system[ "First privately list what you need next; …" ]
request k+1   … user[tool_result]  assistant[thinking, text, tool_use]  user[tool_result]
              system[ "First privately list what you need next; …" ]
```

The token notice is the CLI's `totalTokensReminder` (default
`padded-countdown`), which its own budget settings leave out at times, so the
turn can be the reminder alone. Stored as the tail of the lineage, it made
every later round `modified-history`. From that proxy's persisted telemetry
(Oct 6 18:38 to Oct 8 06:43; private, not in the repository): 187 Fable
rounds replayed, every one with the same stored digest `eff8768460e3`, which
is `system: [reminder]` hashed the way `lineage.ts` hashes a message. That
came to 41.1M cache writes, about 226K each, where a resumed round of the
same subagents wrote 21K. They came in bursts (Oct 7 13:00-17:00, Oct 8
01:00-06:00): within one subagent the first three rounds resumed, then every
round after replayed.

Such a turn is left out of the lineage, but only at the end of a request, so
no other message moves. The reply's SDK message UUID is recorded where the
client puts the reply next time (`replyPosition`, the lineage's length). Before,
it went after the request's last message, one past where the reply then sits,
so an undo there would have rolled back to the wrong message.

### Run it

```bash
bun scripts/e2e-claude-code-system-turns.mjs                    # claude-fable-5-1
bun scripts/e2e-claude-code-system-turns.mjs claude-opus-5-5 --expect-no-reminder
E2E_CLAUDE_CLIENT=node_modules/.bin/claude bun scripts/e2e-claude-code-system-turns.mjs
```

No model calls and no credentials: the client talks to the proxy with a dummy
token, and the proxy's one profile is an API key against the scripted API.
`ROUNDS` sets the number of tool rounds (default 5, minimum 2), `E2E_CLAUDE_CLIENT` the
client (default `claude` on PATH) and `E2E_CLAUDE_PATH` the CLI the SDK
drives. Not in CI: it needs the `claude` client binary.

The gate tells the conversation's own SDK queries from the client's side calls
by the client tools they are handed, not by their turn budget: tools the
client defers lift the one-turn cap, and current clients defer.

### Pass criteria

- The client finishes and makes one request per tool round plus one for the
  answer.
- Every request after the first is `lineageType: continuation` with
  `isResume`, and its SDK query has `resume` and `resumeSessionAt`.
- No query after the first is a `<conversation_history>` replay, and the last
  Messages call carries every round as structured `tool_use` and
  `tool_result` turns.
- The request's own reminder is in the last user turn the model reads.
- The default gate requires a consecutive request pair showing the exact
  reminder disappear at the same system-message position while every durable
  block stays (historical strings and text blocks are compared without cache
  hints). Missing or changed wording fails this affected-case gate.
- `--expect-no-reminder` explicitly selects a negative control: it requires
  no known reminder and all resume checks, and labels its result
  `coverage: negative-control`. It cannot establish affected-case acceptance.

### Verified

2026-10-05, macOS arm64, five tool rounds, `claude-fable-5-1` unless noted.

| Client | SDK child CLI | Fix | Lineage of the six requests | Result |
|---|---|---|---|---|
| 2.1.289 | 2.1.284 | off | new, continuation, new, new, new, new | FAIL (5 checks) |
| 2.1.289 | 2.1.284 | on | new, then five continuation | PASS |
| 2.1.284 | 2.1.289 | on | new, then five continuation | PASS |
| 2.1.289, `claude-opus-5-5` | 2.1.284 | on | new, then five continuation (no reminder sent) | PASS |
| 2.1.289, `claude-sonnet-5-5` | 2.1.284 | on | new, then five continuation (no reminder sent) | PASS |

"Fix off" is the same gate with the adapter hook removed, and it reproduces
the live pattern: the first tool round resumes and every later one replays.
`src/__tests__/claude-code-system-turn-lineage.test.ts` holds the rule as a
pure function and `passthrough-early-stop-integration.test.ts` ("one-request
reminder") holds three requests through the mocked SDK; both fail without the
hook.

2026-10-08, the reminder alone: `claude-code-system-turn-lineage.test.ts`
("reminder-only") and `passthrough-early-stop-integration.test.ts`
("reminder-only system turn", streamed and not) failed before the change. The
pure test failed with the live diagnosis exactly (`modified-history`, stored
digest `eff8768460e3…`). The integration test also holds where the reply's
SDK UUID is recorded. The gate with client 2.1.294 still passed, but it does
not reach this shape: that client sent the two-block turn on every round, and
`CLAUDE_CODE_TOTAL_TOKENS_REMINDER=off` in the gate's environment did not
change that. The real-traffic check is whether `eff8768460e3` replays stop
once a proxy that saw them runs this build.

The runs above were made on macOS arm64 with clients and SDK child CLIs
2.1.284 through 2.1.294, by the change's author on the fork it was written
on; they were not re-run for this branch. Rebased onto current main, the gate
was run on Linux x86_64 (2026-10-16, SDK child CLI 2.1.301, five tool rounds):

| Client | Model | Fix | Lineage of the six requests | Result |
|---|---|---|---|---|
| 2.1.301 | `claude-fable-5-1` | off | new, continuation, new, new, new, new | FAIL (5 checks) |
| 2.1.301 | `claude-fable-5-1` | on | new, then five continuation | PASS |
| 2.1.296 | `claude-fable-5-1` | on | new, then five continuation | PASS |
| 2.1.301 | `claude-opus-5-5` | on | new, then five continuation (no reminder sent) | PASS |

Both clients still append the one-request reminder on Fable. No client sent
a reminder-only turn in these runs either.

### Not covered

- A subagent of a live session on the real model. The shapes are the client's
  own, but no Fable call has been made through a proxy with the fix. A live
  Fable run through this build is owed.
- A system turn that is nothing but a one-request reminder anywhere but the
  end of a request. It keeps its place, since resume indexes are by position;
  the client has only been seen sending it last.
- The reminder alone through the real client: no gate makes the client send
  it (see Verified).
- Sessions stored before either fix. Their lineage has the reminder in it, so
  their next tool round replays once more and resumes from then on.
- Windows. Linux was run only against the scripted API (see Verified).
- A resent reminder-only turn. If a client ever sends a trailing
  reminder-only turn again in its next request, that turn takes the index
  where the reply's SDK UUID was recorded, so the UUID map is off by one for
  undo from then on. No client has been seen doing this.

## CLI model-version rejection

Run `E2E_CLAUDE_PATH=/path/to/old/claude bun scripts/e2e-cli-model-version.mjs --expect-rejection` and again with `--stream`. Use an old CLI that actually rejects the default `fable` model (2.1.177 was validated). Require HTTP 400/invalid_request_error or a single actionable SSE invalid_request_error without message_stop, the installed/required versions and override remedy, and exactly one proxy SDK query.

Run the same old binary with `E2E_MODEL=claude-haiku-4-5-20251001`, omitting `--expect-rejection`, in both modes. Then omit both overrides to validate the bundled CLI with `fable` in both modes. Supported requests must return exactly READY. Each run isolates Meridian config, sessions and working directory; it does not change the installed CLI or subscription credentials.


## Client and proxy working-directory boundaries

Build first, then run `bun scripts/e2e-client-cwd.mjs` on macOS or Linux with Claude Max authentication. This uses real HTTP and SDK/model queries, isolated Meridian config, and a query observer that delegates every SDK call. Client instructions are disabled; a marker assertion proves they are absent while the independent CWD note remains.

Both response modes must preserve OpenCode-shaped Windows client paths, execute client read/result loops, and execute proxy-managed reads in the proxy directory. Pi cases use actual POSIX directories with a literal trailing backslash and a symlink followed by `..`; the latter must have a different inode from the proxy directory. Client receipts differ from the proxy decoy. The fixture explicitly specifies literal path joining: this validates context delivery and tool execution under that instruction, not arbitrary model interpretation of unusual filenames. `--pi-only` and `--parent-only` isolate the two path regressions; `E2E_MERIDIAN_ROOT` selects a separately built before/after checkout.

`bun scripts/e2e-client-cwd.mjs --no-cwd-only` sends bare Pi requests without a system prompt in both response modes. It requires a real SDK/model response and checks the observed SDK prompt says the client directory and repository are unknown, without relabeling the proxy workdir as a client `<env>` directory. The model's prose is recorded, not asserted.

Also run the E42 actual OpenCode gate with `--live --extended --separate-proxy-cwd` and the pinned `E2E_OPENCODE_BIN`. The harness isolates the client HOME/PWD as well as XDG state, while the proxy retains its normal Claude authentication. It asserts the client directory from actual request bodies and stable client system prompts before comparing cache reuse. The manually invoked hidden-summary probe runs in a disposable client fork: this checks stripped headers without switching the primary client agent or injecting its tool-catalog update into primary history. A marker assertion rejects any leak into primary requests. This keeps the client project and configured SDK workdir distinct through tool use, restart, undo, fork, compaction and concurrent children. Run all four E41 modes after CWD/session-identity changes.

## Claude Code working directory sent among the messages

**What it proves:** a Claude Code client that sends its `# Environment` block among the messages, not in the system prompt, has its SDK child run in the client's directory and its prompt name that directory. From 2.1.290 the client sends the block as a `system` turn after the first user message for models that take system turns (Opus, Sonnet, Fable), and for Haiku as a `<system-reminder>` block in the run of reminder blocks that opens the first user message. Only that leading run is read, so a reminder-looking block the user types after their own text is ignored.

Offline gate: `bun test src/__tests__/claude-code-adapter.test.ts src/__tests__/claude-code-cwd-note.test.ts src/__tests__/proxy-tool-blocking.test.ts src/__tests__/claude-code-cwd-upgrade.test.ts`. The two `claude-code-request-2.1.290-*.json` fixtures are real requests of that client (`claude -p` against a scripted local endpoint), tools dropped and the temporary path renamed.

Live gate, on the proxy host, with the client in a disposable directory that exists there and `MERIDIAN_WORKDIR` unset:

1. Run the current Claude Code CLI through Meridian once with a model that takes system turns and once with Haiku. Ask it to report `pwd` with its Bash tool.
2. Require, for both, the SDK child's `cwd` to be the client's directory in the proxy log or query observer, the prompt's `<env>` block to name it, and no "did not declare a working directory" note.
3. Upgrade check: start a conversation on the previous Meridian build, then continue it on this one. On the first continued turn, require exactly one `session.transcript_locator_changed` log event whose `toProjectDir` is the client's directory, and no `session.resume_retry` events. On the turn after, require a plain resume: no `session.transcript_locator_changed` and no `session.resume_retry`.

Evidence: the source runs were on macOS with Claude CLI 2.1.284–2.1.294 (fixtures captured from 2.1.290). They were not re-run against this build. The live gate above is owed on the current CLI before merge.

## Polytoken native client loop

**What it proves:** a real Polytoken binary is detected as `polytoken`, keeps its
own tool loop, and resumes by its native session header.

Two gates. The first costs no tokens and belongs in the detection sweep; the
second is the live loop.

### Detection drift

`scripts/e2e-client-detection.mjs` drives an installed Polytoken against a local
stub and diffs its real headers against
`src/__tests__/fixtures/client-headers.json`. Polytoken ships as a single static
binary that is usually outside `PATH`, so point the harness at it:

```bash
E2E_POLYTOKEN_BIN=/path/to/polytoken bun scripts/e2e-client-detection.mjs
```

`client-detection-fixtures.test.ts` pins the recorded set to the `polytoken`
adapter, so a change to detection ORDERING fails in CI; the script catches a
change on the CLIENT side. Re-run with `--update` after a Polytoken upgrade and
commit the diff. The session header is redacted at capture time, so a re-capture
that only changes the session id produces no diff.

Captured from 0.8.6: `user-agent: Polytoken v0.8.6`, `x-polytoken-session`,
`accept: text/event-stream`.

### Live client-owned tool loop

Costs tokens. Uses a disposable Meridian on an isolated port and a temporary
Polytoken config directory — never the operator's own config.

```bash
BASE=/tmp/e2e-polytoken; rm -rf $BASE; mkdir -p $BASE/cfg $BASE/proj
printf 'alpha\nbeta\ngamma\ndelta\n' > $BASE/proj/notes.txt
cat > $BASE/cfg/config.yaml <<'YAML'
version: 1
providers:
  meridian:
    kind:
      type: custom_anthropic_compatible
    url: http://127.0.0.1:3468
    protocol: anthropic_messages
    auth:
      type: static_key
      key: local-fixture-key
      format: anthropic_x_api_key
models:
  claude-haiku-4-5:
    provider: meridian
    provider_name: claude-haiku-4-5
    class: full
    context_window: 200000
YAML

MERIDIAN_PORT=3468 MERIDIAN_SESSION_STORE_DIR=$BASE/store bun bin/cli.ts > $BASE/proxy.log 2>&1 &

polytoken --config-dir $BASE/cfg config validate            # exit 0
polytoken --config-dir $BASE/cfg models                     # lists claude-haiku-4-5
cd $BASE/proj && polytoken --config-dir $BASE/cfg --working-dir $BASE/proj \
  exec --model claude-haiku-4-5 \
  'Read the file notes.txt in the current directory using your read tool, then reply with exactly: LINES=<number of lines>'
```

**Pass criteria:**

- The answer is `LINES=4`. The read executed on the Polytoken side; Meridian's
  own working directory does not contain the fixture, so a proxy-executed read
  could not produce it.
- Every proxy line shows `adapter=polytoken`, with client tools forwarded
  (`tools=N`, N>0).
- `lineage=new` on the first turn and `lineage=continuation` on each later turn
  of the same `x-polytoken-session`. The SDK session id differs per turn: the
  per-turn managed fork is the durable publication design, and lineage
  continuation is the resume proof.
- More than one client request reaches the proxy for a single `exec`. One
  request would mean Meridian ran the loop itself.

**Mandatory-passthrough control.** Restart the proxy with `MERIDIAN_PASSTHROUGH=0`
and repeat. The result must be identical: Polytoken owns tool execution, so
neither the global setting nor a configured instance may hand the loop to the
SDK.

**Detection controls**, cheap and worth running with the loop:

```bash
# rejected -> adapter=opencode
curl -s -XPOST localhost:3468/v1/messages -H 'content-type: application/json' \
  -H 'user-agent: PolytokenImpostor/1.0' -d '{...}'
# blank header is not a match -> adapter=opencode
curl ... -H 'x-polytoken-session:   '
# valid header, or the Polytoken UA alone -> adapter=polytoken
```

**Verified:** 2026-09-10 against Polytoken 0.8.6 (macos-arm64, sha256
`71353a6d…0793e7`) and real Claude Max on `claude-haiku-4-5`. The tool loop
returned `LINES=4` in four client round-trips with `adapter=polytoken` and
`lineage=continuation` from turn 2, unchanged with `MERIDIAN_PASSTHROUGH=0`. All
four detection controls behaved as recorded above.

## Desktop interface preview

Build and package using `apps/desktop/README.md`. In the actual Mac app:

1. Connect to an existing headless instance and verify health, quota errors,
   request history, and cache data without changing its supervisor.
2. Install two published releases through Versions. Select app management on a
   separate port, start, restart, switch versions, and roll back.
3. Close the window and verify the owned listener stays alive in the menu bar.
   Quit the app and verify only its owned listener drains/stops.
4. Left-click the menu-bar icon: inspect cache metrics, account limits and errors;
   verify two accounts and their switch controls fit without scrolling, then
   switch accounts and verify the active profile changes. Verify Escape and
   clicking outside dismiss the panel, and right-click opens the fallback menu.
   Verify managed Start/Restart/Stop and external-service controls separately.
5. Disable Open dashboard at launch, relaunch and verify menu-bar operation.
   Exercise category preferences and notification snooze/resume across restart.
6. Verify a new request failure produces an in-app incident. Separately verify
   opt-in native notification delivery, profile sign-in completion and feature
   mutations before release.

For the required real SDK/model continuation gate, start the service through
that app, then run:

```sh
E2E_MERIDIAN_URL=http://127.0.0.1:3489 \
E2E_DESKTOP_FIXTURE=/tmp/meridian-desktop-conversation.json \
E2E_PROFILE=work node scripts/e2e-desktop-request.mjs --live
```

Use a new disposable fixture file for each independent run. Repeat with the
same file after a UI restart/version switch; the model must recall the marker
and the fixture records the versions used. `E2E_MODEL` chooses the actual model;
`E2E_MERIDIAN_API_KEY` supplies authentication if the local service requires it.
The script does not start services or modify account configuration.

2026-09-14: the actual unsigned arm64 Electron app initialized native Liquid
Glass and connected to Meridian 1.67.0 on localhost:3456. It displayed real
profiles/history/cache data and explicit unavailable quota results. Through the
app, a separate copy of 1.71.1 was installed and started on 3489; 1.71.0 was
installed and activated, followed by rollback to 1.71.1. The original headless
service stayed on 3456 throughout. Closing the app window retained the owned
listener; quitting the app stopped 3489 and left 3456 healthy.

The real `claude-haiku-4-5` request reached the installed SDK but returned HTTP
500: `OAuth session expired and could not be refreshed`. This is **missing live
success evidence**, not a pass. Successful responses/continuations after
restart and switching remain gated on reauthentication. Automated launchd
handoff, completed sign-in, Windows, and Linux runtime behavior are not
established by these checks. The native notification test returned
`UNErrorDomain error 1`; the app displayed the delivery failure. Successful
system notification delivery remains unverified. Do not release or enable
handoff based on these checks.

2026-09-15 UI refinement: the packaged Mac app displayed the external service's
500-request history. Searching `openai` returned two matches; opening one showed
its date, account/client, timing breakdown, token counts and full request/session
IDs. Account cards showed unavailable usage explicitly. Service, Versions,
Plugins and Settings displayed the external owner, separately installed releases,
three active plugins and native Liquid Glass. An unsaved connection-address
edit survived background polling and was restored without submitting it.
Diagnostic inspection exposed an older-event slicing bug; the corrected view
sorts all fetched events newest first, with a direct regression test. These
read-only UI checks do not resolve the live model, sign-in, notification or
platform gates above.


2026-09-18: signed arm64 app completed the existing profile's Claude sign-in,
displayed live quota windows, and received Electron's native notification `show`
event (the earlier unsigned delivery failure did not recur). Real Haiku marker
requests succeeded before and after a UI restart on Meridian 1.71.1.

The isolated launchd/registry gate is reproducible with:

```sh
npm run build --prefix apps/desktop
E2E_DESKTOP_INSTALL="/absolute/path/to/installed/meridian/version" \
  bun scripts/e2e-desktop-handoff.ts --live
```

It creates and removes its own LaunchAgent and uses isolated plugin configuration.
It verifies takeover, installation and live reload of all four published scrub
plugins, return with all four still active, and recovery after a simulated crash
between restarting the original supervisor and clearing its journal. The actual
launchd processes and registry packages are used; no model calls occur in this
gate. September 18 results passed all stages. Existing services are untouched.

The first multi-turn version-switch probe failed with “The previous message
does not contain a marker.” Its “previous message” prompt was ambiguous after
more than two turns. A separate bare-marker prompt
received a model refusal. Both failures were retained. The fixture prompt now
explicitly describes the software continuity test and asks for the original
fixture identifier. A fresh sequence passed on 1.71.0 and then 1.71.1 after a
UI version switch; the returned identifier was checked exactly on both turns.
The actual desktop Plugins page also installed OpenClaw 0.1.0 and showed all
four plugins active.

Final packaged arm64 validation on September 18:
- Native confirmation transferred a disposable LaunchAgent to app ownership.
- Plugins installed Hermes 0.1.0 into that service's isolated configuration.
- Return to headless restored its original supervisor; Hermes remained active.
- Real Haiku requests returned the same fixture identifier before and after
  that UI handoff, with the same conversation fixture.
- OpenCode's installed npm package updated to 0.2.0 through the app. Its plugin
  metadata still reports 0.1.0; the catalog uses the package manifest for update
  decisions and installed-version display.
- Apple accepted notarization submission `4e9453be-9f13-4f96-a779-cb0ccd2746b8`.
  `codesign --verify --deep --strict`, stapler validation and Gatekeeper execution
  assessment passed (`source=Notarized Developer ID`).

These results supersede the earlier Mac sign-in, notification and handoff gates.
Windows/Linux desktop runtime evidence remains absent. No release was published.

## Session GC keeps up with the transcripts turns leave

**What it proves:** at its default limits the session GC retires and deletes
orphaned transcripts faster than parallel runs leave them, so they cannot
fill the transcript ownership ceiling, and stopping the proxy costs no more
than it did.

Every managed turn runs on a fork of its conversation's SDK session, so every
turn leaves one transcript for the GC. One that no mapping pins is retired,
waits out the grace (`MERIDIAN_SESSION_GC_GRACE_MS`, the session turn's hold
and a minute: 11 minutes by default) and is then deleted through the Agent
SDK in a gated child. Sweeps run one at a time, every
`MERIDIAN_SESSION_GC_INTERVAL_MS` (60 s) **and after every managed fork
publication or abandonment**, so under load they run back to back.
- **The backlog is the fix under load.** `MERIDIAN_SESSION_GC_MAX_PENDING`
  over the grace caps how many transcripts can be retired a minute, however
  often sweeps run. The fixed 256 allowed about 23 a minute (about 1,400 an
  hour) against the 1,100–1,700 an hour parallel runs left in the source's
  live report, with no headroom for bursts. It now defaults to three graces
  of deletions at the interval's rate, never under 256: 64 × 11 × 3 =
  **2,112**, about 190 a minute. The ownership ceiling (twice
  `MERIDIAN_MAX_STORED_SESSIONS` plus the backlog) rises with it,
  20,256 → 22,112.
- **The per-sweep cap sets interval and idle cadence.**
  `MERIDIAN_SESSION_GC_MAX_DELETES` (was 16, now 64) bounds each sweep, not
  the rate under load. It decides how fast a backlog drains once publications
  stop and only the interval sweeps: a full 2,112 in about 33 minutes at 64,
  more than two hours at 16.
- **Shutdown stays at 16.** Once the proxy is draining, its sweeps, close()'s
  final one among them, delete at most 16 (or the per-sweep cap when lower).
- `sessionGcLimits.ts` holds the defaults and resolves the settings. The
  lifecycle lock, deferral, generation fencing and publication leases are
  unchanged.

### Run it

```bash
bun test src/__tests__/session-gc-limits.test.ts src/__tests__/proxy-session-gc-capacity.test.ts
bun scripts/e2e-session-gc-throughput.mjs                                  # 300 orphans
DRAINING=1 bun scripts/e2e-session-gc-throughput.mjs                       # a draining proxy's sweep
ORPHANS=20000 MAX_PENDING=2112 bun scripts/e2e-session-gc-throughput.mjs   # a large lifecycle file
MAX_DELETES=16 ORPHANS=20000 MAX_PENDING=2112 bun scripts/e2e-session-gc-throughput.mjs   # the old cap
```

The proxy tests register 300 orphaned transcripts and run one sweep at the
default limits, and check the per-sweep cap that reaches `runGc` before and
after the drain, including `startProxyServer`'s `close()`. The gate makes real
transcript files where the SDK keeps sessions, none pinned; past the first
300 they are written straight into the lifecycle file. One sweep retires them
up to the backlog; after a 1-second grace a second sweep deletes as many as it
may, each through the SDK's `deleteSession` in a gated child. No model calls,
no accounts.

**Pass criteria** (asserted, non-zero exit on any), at the default 300:
- The proxy tests: one sweep retires all 300 (main at ca716c36: 255); a
  draining proxy's sweeps, and close()'s final one, run with a cap of 16.
- The gate: one sweep deletes 64 transcript files within the sweep's
  30-second budget (`MERIDIAN_SESSION_GC_RUN_TIMEOUT_MS`); with `DRAINING=1`,
  16.

**Measured 2026-10-16** on this build, Linux, Bun 1.3.14, Agent SDK 0.2.141,
a shared 20-core host (load average about 11):

| Live transcripts | Lifecycle file | Deletes per sweep | Deleted | Sweep | Per deletion |
|---|---|---|---|---|---|
| 300 | 0.1 MB | 64 | 64 | 11.3–14.1 s | 177–220 ms |
| 300 | 0.1 MB | 16 (draining) | 16 | 3.5 s | 219 ms |
| 2,000 | 1.0 MB | 64 | 64 | 19.9 s | 310 ms |
| 10,000 | 4.8 MB | 64 | 64 | 25.9 s | 405 ms |
| 20,000 | 9.6 MB | 64 | 49, 51 | 30.5, 30.7 s (budget) | 601–623 ms |
| 20,000 | 9.6 MB | 16 (old cap) | 16 | 9.8–11.3 s | 613–705 ms |
| 20,000 | 9.6 MB | 16 (draining) | 16 | 8.7 s | 541 ms |

Each deletion rewrites the whole lifecycle file under its lock (claim,
executor handshake, settlement), so a deletion costs more as the file grows.
- **Lock occupancy** is the per-deletion cost times the deletion rate, not a
  per-minute figure: while sweeps run back to back after publications, a
  large backlog draining on a 20,000-transcript store can keep the lifecycle
  lock busy almost continuously. That was already so at 16 a sweep; 64 only
  shortens the gaps between sweeps on the interval.
- **Past about 10,000 live transcripts a sweep stops at its 30-second budget**
  short of 64. The deletion the budget cuts short goes back to retired and is
  retried; none were left `deleting`. The gate reports FAIL at 20,000 for that
  reason; it is the measured limit, not a regression against main.
- **Wasted last claim:** from about 15,000 live transcripts, a sweep that runs
  into its budget claims one last deletion with almost none left, kills its
  child, counts it failed and backs it off. That costs three full rewrites of
  the lifecycle file under the lock and logs `session GC deferred 1 failed
  deletion(s)` at warn level on every such sweep. Not fixed here; a follow-up
  can stop claiming once the remaining budget is below one deletion's cost.

**Live evidence owed.** The source runs (macOS, Claude CLI 2.1.284–2.1.294)
were not re-run against this build. Owed before release, on the affected
platform with real parallel Claude Code runs through the proxy:
- `session.gc` log lines and `deleted` tombstones per minute keep pace with the
  transcripts turns create, over an hour of parallel runs.
- No `session transcript ownership capacity is full` 503s.
- Request admission latency on the lifecycle lock while a large backlog
  drains in back-to-back sweeps.
- Stop time (`close()`) of a proxy with a large retired backlog.

## Windows session garbage collection (#895 / #896)

```powershell
# Use the direct Claude Max endpoint for this test process if the shell normally
# routes ANTHROPIC_BASE_URL to another local proxy. No persistent setting changes.
Remove-Item Env:ANTHROPIC_BASE_URL -ErrorAction SilentlyContinue
bun scripts/e2e-windows-session-gc.mjs

# Also drive the actual installed Pi client through an isolated Meridian proxy.
$env:PI_CLI_PATH = Join-Path $env:APPDATA 'npm\node_modules\@mariozechner\pi-coding-agent\dist\cli.js'
bun scripts/e2e-windows-session-gc.mjs
```

Requires native Windows Bun, Node, Claude Max authentication, and Pi for the
second command. `E2E_MODEL` overrides the default `claude-haiku-4-5`. The gate
creates a real transcript in a disposable project, proves a pin preserves its
exact SDK-visible history, retires it, and requires the production fenced SDK
child to delete it. It checks absence through supported SDK APIs, without
reading private transcript files. Pi configuration and Meridian state are
isolated; the test uses the normal PATH, including Volta if installed.

The unit counterpart is `session-lifecycle-windows-gc.test.ts`. In addition to
backlog progress and timeout/recovery behavior, it checks that a multiline
script runs in the exact process identified by the child's PID. A version
manager's wrapper PID is insufficient for deletion fencing.


2026-09-18 macOS cleanup verification: integrating the Windows GC changes exposed
an existing POSIX timeout cleanup race. Instrumentation showed that the timeout
successfully killed the owned process group, then its `finally` block signalled
the same defunct group again and received `EPERM`, masking the intended timeout
verdict. Cleanup now joins the successful kill instead of sending it twice.
Both real-child timeout regressions passed after this change. The live SDK gate
above also passed on macOS with `claude-haiku-4-5`: its pinned transcript stayed
unchanged, then fenced retirement deleted exactly one transcript with no failures
or deferred work. This is macOS evidence, not a replacement for Windows evidence.

The desktop catalog refreshes installed package manifests when the service
changes, including while stopped. A direct manager test checks that switching
to an external service clears the previous local installation's version state.

### Menu-bar controls and notification policy (2026-09-18)

On macOS, the signed packaged app's native View → Quick controls command opened
its Liquid Glass panel. Starting Meridian 1.71.1 on port 3489, switching from
`personal` to the signed-in `work` profile, and restarting all updated the panel
correctly; the account switch changed degraded health to healthy. The Settings
page saved dashboard-at-launch and critical-only notification preferences.
Explicit Send test reported **Delivered to the system**, and Pause changed to
Resume alerts. No paid model call was needed for these desktop-only changes.

Pure policy checks cover opt-in categories, quota thresholds, request bursts,
snooze and persisted cooldowns. A real Node child-process test exhausted three
recovery attempts and delivered exactly one critical notification; a separate
manager test clears incident history and reopens the manager without resetting
cooldowns. Native tray-click positioning on multiple displays and Windows/Linux
runtime behavior still need platform-specific verification.

The refined panel was rechecked in the signed Mac package: active account first,
colored usage bars, content-sized stopped state, restart, persisted snooze after
relaunch, Resume alerts and Escape dismissal all worked. Disabling dashboard at
launch left no visible app window; explicit Finder activation reopened it.

### Antigravity stored Responses acceptance

`node scripts/e2e-antigravity-responses-state.mjs` runs after `npm run build`
against the real signed-in CLI. On 2026-09-19, macOS arm64 / agy 1.2.7 /
Gemini 3.8 Flash Low passed five checks in
`meridian-agy-responses-state-UQyJug`: JSON retrieval, streamed ID continuation
with observed warm-process reuse, an independent fork with replacement
instructions and `store: false`, a streamed function call completed by ID with a
random client result, and deletion with surviving completed descendants.
Artifacts include exact request/response bodies and a report in the OS temporary
directory. This proves process-local API state, not durable native CLI recovery.
The focused tests additionally cover credential scope, expiry, entry/byte limits,
expanded-history admission, original image URL retention, cancellation and
incomplete/failed streams.

The updated storage disclosure was checked in the collaborative web preview
(no horizontal overflow at 1280px) and the actual Electron provider page in
`meridian-agy-desktop-OQj6ib`. The native check asserts the new response-ID text
and captures the expanded capabilities. Its first harness launch inherited
`ELECTRON_RUN_AS_NODE` and failed before app startup; running Electron with that
variable unset exercised the actual app successfully.

### Antigravity durable state and expanded clients (2026-09-19)

After building, run the additional official subscription-CLI gate:

```sh
MERIDIAN_AGY_GRAMMAR_PYTHON=/path/to/python-with-lark \
  node scripts/e2e-antigravity-gap-closure.mjs
node scripts/e2e-antigravity-codex.mjs
E2E_OPENAI_MEDIA=1 E2E_PYTHON=/path/to/python-with-reportlab \
  MERIDIAN_AGY_WHISPER_MODEL=/path/to/ggml-base.bin \
  node scripts/e2e-antigravity-media.mjs
```

On macOS arm64, Node 22.22.3, official agy 1.2.7, Gemini 3.8 Flash Low:

- `meridian-agy-gap-closure-BROC6X` passed nine checks: durable response IDs and
  telemetry, exact completed-session native restoration, resumed native file
  denial, provider extension callbacks, background streaming/pagination/cursors,
  active CLI cancellation, regex and Lark custom-tool/result round trips, and
  namespaced function/freeform calls. Lark 1.3.1 ran locally in an isolated Python
  3.11 environment. The resumed canary never exposed the forbidden file content.
- `meridian-agy-codex-QZlo7o` passed actual Codex 0.155.1 shell, patch, readback and
  final receipt. The gate disables Codex web search because its hosted OpenAI
  tool is not provided by this backend. Codex reports unknown Gemini model
  metadata and uses fallback metadata; this gate does not prove all Codex modes.
  Its patch ran through the shell; the separate custom-tool gate proves freeform
  wire handling.
- `meridian-agy-media-6AujnN` passed the five media/schema cases through the actual
  OpenAI Responses route, using local Poppler, Whisper and ffmpeg preprocessing.
- `meridian-agy-desktop-A0q2rg` used the actual Electron app and a disposable
  managed combined service. The history checkbox is disabled while running,
  saves while stopped, creates private persistent state on restart and updates
  the provider capability disclosure. The visible Settings screenshot was
  inspected; the service was stopped afterward.
- `meridian-agy-pi-sIhKIY` passed the complete actual Pi 0.72.1 coding, exact
  Unicode, saved/forked session, search, steering, compaction and abort gates
  (23 HTTP requests). Two CLI configuration preflights returned 503 during this
  run; the client gate recovered, but that does not establish their cause.

Retained failures: `meridian-agy-gap-closure-dIMW42` found the macOS `/var` versus
`/private/var` workspace mismatch, fixed by canonicalizing the workspace root.
`hwdO4e` exercised the denial correctly but checked the audit before the warm
process had joined; the revised gate checks persisted audit after close/reopen.
Codex probes `ytgbkO` and `Rni9pz` exposed unsupported hosted web search and
missing input-item metadata handling; web search remains explicitly disabled,
and the supported metadata shape was added. Desktop `Q983KQ` requested a health
route not exposed under the combined provider prefix; the corrected harness
checks the actual provider-status contract. `NggF3V` passed functionality but
captured a stale occluded frame; the final harness brings Settings forward before
capturing it.

Regression probe `meridian-agy-expansion-3jb6jI` passed warm reuse, both Chat
Completions modes and Responses JSON, then received HTTP 503 from the official
`agy -p /config --output-format json` preflight. A separate read-only probe later
completed in 2.751 seconds with default subscription authentication, no custom
providers and paid overage disabled. The original failure lacks exit/signal
metadata; its cause is unclassified. Successful later gates must not erase it.

The expanded API/parallel rerun `meridian-agy-expansion-YXfmUa` passed all six
checks, including a real two-call parallel batch with reversed results. This does
not classify the earlier `/config` failure. Metadata-check errors now include
exit code, signal and killed status without dumping configuration contents.
OpenCode 1.18.31 `meridian-agy-opencode-KEQAos` also passed all coding/session/
client-delegation checks (16 requests).

Focused failure-path tests additionally verify that failed startup releases the
exclusive state owner and that background cancellation retains a monotonic
terminal cursor without retaining a potentially oversized duplicate event log.

After the failure-path corrections, `meridian-agy-gap-closure-hdTkwy` repeated all
nine live checks successfully. The focused gap suite now has 19 passing tests,
including response input estimates without CLI execution and disabled-reuse
capability reporting. The complete suite before these final corrections passed
4,650 tests in 15 isolated groups; final-head full-suite/CI results are recorded
in the PR.

Windows smoke on `45f9d5cd` reached the new state assertions but failed fixture
removal with `EBUSY` after SQLite close. The tests now collect unused native
statement wrappers and use bounded asynchronous removal retries; they still fail
if the fixture cannot be removed. This is cleanup handling, not authenticated
Windows model evidence.

The first cleanup-only change did not resolve `EBUSY` on Windows. Inspection of
[libsql 0.5.29 close](https://github.com/tursodatabase/libsql-js/blob/v0.5.29/src/database.rs)
showed that native database/statement wrappers can outlive connection close.
`AgState.close()` now releases its database and guard-closure references as well
as closing them. Fixture cleanup explicitly yields for finalization and retries
bounded transient Windows deletion errors; exhaustion still fails the test.

After releasing database wrappers, five Windows cleanup failures passed; only the
fixture that placed a regular file at the workspace-directory path remained.
Per-entry diagnostics could remove every child, narrowing this to root cleanup
after recursive directory-creation failure. Workspace initialization now checks
that an existing root is a real directory before attempting recursive mkdir; the
same failed-startup cleanup assertion remains enabled.

### Antigravity client thinking-budget adaptation

After building, run the actual-client gates with numeric thinking enabled:

```sh
E2E_AGY_THINKING_BUDGETS=1 E2E_CLIENT=pi node scripts/e2e-antigravity-clients.mjs
E2E_AGY_THINKING_BUDGETS=1 E2E_CLIENT=opencode node scripts/e2e-antigravity-clients.mjs
```

The gates select Gemini 3.8 Flash Low in client configuration, send numeric
medium budgets, and require the bridge's response headers to report the actual
Gemini medium variant. They retain the coding, client-tool, saved-session and
fork checks; Pi additionally exercises steering, compaction and cancellation.
A final Pi thinking-level / OpenCode variant selection must request 16384 and
select the official high variant. `thinking-adaptations.json` records the
observed budgets and effective model/effort alongside the existing wire logs.
No reasoning text or exact upstream budget enforcement is claimed.

Retained failure: `meridian-agy-pi-krbuJG` failed before generation because Pi
0.72.1 sends `thinking.display: "summarized"` with numeric thinking. Validation
now accepts the documented display choices while still emitting no fabricated
reasoning blocks; a direct regression covers display preservation. The captured
request also showed Pi clamping its 8192 budget to 3072 when configured with
`maxTokens: 4096`. The opt-in gate and setup instructions now use 32768 for Pi,
so medium and high selections reach the bridge without that client-side clamp.
OpenCode's preliminary `meridian-agy-opencode-XB0eBO` gate passed all existing
client checks plus medium adaptation (16 requests), before adding the explicit
high-selection check.

**Verified 2026-09-19:** macOS arm64, Node 22.22.3, official agy 1.2.7:

- Pi 0.72.1 `meridian-agy-pi-BfpU2S`: all 12 checks passed, 22 HTTP requests.
  The live trace contains 8192 → `gemini-3.8-flash-medium` and 16384 →
  `gemini-3.8-flash-high`, including the client coding loop, exact Unicode,
  error recovery, saved/forked history, search, steering, compaction and abort.
- OpenCode 1.18.31 `meridian-agy-opencode-dSbwYd`: all 9 checks passed, 18
  requests, with the same medium/high mappings, actual coding tools,
  saved/forked sessions, search and a client-owned `task` subagent.

Both gates use the official CLI's existing subscription authentication, retain
client tool ownership and close their owned servers/processes. The CLI version
was unchanged. These are macOS client results, not Windows/Linux acceptance.

### Antigravity client extensions, approvals and questions

```sh
npm run build
E2E_CLIENT=pi node scripts/e2e-antigravity-client-extensions.mjs
E2E_CLIENT=opencode node scripts/e2e-antigravity-client-extensions.mjs
```

The gate loads an actual Pi extension or OpenCode V1 plugin from
`scripts/fixtures/`, through each client's normal loader. Pi uses its public RPC
extension-dialog protocol; OpenCode uses its authenticated local server API.
Configuration, fixture files and audit records are disposable. No global client
plugins or credentials are changed. The fixture receipts exist only in the client
environment and must return through client `tool_result`; execution counts are
checked independently. Generation uses the signed-in official agy CLI.

Pi covers confirmation, argument rewriting, denial without execution, selected
and cancelled questions, dynamically registering a tool for the next user turn,
and delayed approval after the CLI wait expires. OpenCode covers custom plugin
tools, before/after hooks, permission approval/rejection, system-context changes
between tool calls, answered/dismissed questions and delayed approval. The gate
uses the production 60-second pending-tool timeout and waits for expiry before
the delayed approval. Its health observation allows the official probe deadlines. Both gates reject any recorded
HTTP error, even if a client eventually recovers through retries. OpenCode also
requires `client-context-replay` telemetry for its changed-context continuation.

Retained findings and corrections:

- `meridian-agy-pi-extensions-a1KQDd`: the initial harness selected `--no-tools`,
  which also disables extension tools. The corrected gate uses the installed
  Pi's `--no-builtin-tools` option.
- `meridian-agy-pi-extensions-7FsCmS`: approvals, denial and questions passed.
  A tool registered during execution was absent from the next request's catalog;
  the native deny hook correctly refused its use. The final gate verifies
  availability on the next user turn, when Pi actually advertises the tool.
- `meridian-agy-opencode-extensions-4EETdW`: the harness waited for another
  model response after permission rejection. OpenCode intentionally ended the
  turn with an errored tool. The gate now detects idle state and sends a new user
  turn to verify the denied result reaches the model.
- `meridian-agy-opencode-extensions-T4qfkG`: a real plugin's system transform
  changed instructions after its tool executed. Meridian returned repeated HTTP
  409 until the old owner expired and ordinary replay recovered. That eventual
  success did not fix the bug. The bridge now claims completed results, joins
  the old process and starts a fresh official CLI with the changed context.
  Direct tests cover changed instructions/catalogs, duplicate races, failed
  preflight retry and continued rejection of changed model/history/session/budget.
- `meridian-agy-opencode-extensions-nZLJSq`: the stricter final harness reached
  question cancellation but expected "rejected" instead of the client's actual
  structured error, "The user dismissed this question". The corrected assertion
  checks the errored question tool explicitly, then verifies a subsequent user
  turn carries cancellation back to the model.

The first post-fix runs `meridian-agy-pi-extensions-L87IRv` and
`meridian-agy-opencode-extensions-AH93LU` passed six checks each. The final harness
additionally checks the assistant's final reply rather than matching tokens in
the originating user prompt. Its Pi run `meridian-agy-pi-extensions-gt1dOg`
passed all six checks with 14 requests, no HTTP errors, Pi 0.72.1, official agy
1.2.7, Gemini 3.8 Flash Low, Node 22.22.3 and macOS arm64.

**Final OpenCode verification:** `meridian-agy-opencode-extensions-WuUVSA`
passed all six checks with 12 requests and no HTTP errors, using OpenCode 1.18.31
on the same macOS/Node/agy/Gemini versions. Its changed-context request used the
new replay path directly, without 409 retries or waiting for the old owner to
expire. The permission and question cancellations were confirmed in structured
client tool errors and then acknowledged by the model on subsequent user turns.

### Antigravity shared response-storage budget verification

The response store now shares its entry/serialized-byte budget between volatile
background snapshots and completed SQLite records. Startup rebuilds an ordered
metadata ledger without loading persisted response bodies. Direct tests cover
mixed-store eviction, UTF-8 byte accounting, replacement, expiry, deletion and
restart; a volatile failure removes an older durable success for the same ID.

Live rerun `meridian-agy-gap-closure-Dg4lXs` passed all nine existing durability,
native restoration/denial, provider extension, background streaming/cancellation,
regex/Lark and namespaced tool-result checks using official agy 1.2.7, Gemini
3.8 Flash Low, Node 22.22.3 and macOS arm64. The HTTP Responses client used
`scripts/e2e-antigravity-gap-closure.mjs`; the bounded-capacity edge cases are
covered directly with SQLite and small test limits rather than hundreds of
subscription model calls.

Retained initial run `meridian-agy-gap-closure-IR9RjM` passed the first six checks
but stopped with HTTP 400 because the selected Python lacked Lark. The successful
rerun supplied `MERIDIAN_AGY_GRAMMAR_PYTHON` pointing to an isolated Python
environment with Lark installed. No application change or relaxed assertion was
used to resolve that prerequisite. These runs do not classify the previously
recorded intermittent CLI configuration preflight 503s.

### Antigravity disconnect after accepted tool results

```sh
E2E_AGY_DISCONNECT=1 E2E_CLIENT=pi node scripts/e2e-antigravity-client-extensions.mjs
E2E_AGY_DISCONNECT=1 E2E_CLIENT=opencode node scripts/e2e-antigravity-client-extensions.mjs
```

This mode uses the actual extension/plugin clients and private persistent state.
The relay observes the completed client tool result, waits for the backend to
accept it and begin SSE, then drops the connection before delivering a frame to
the client. The final gate requires automatic client recovery, the private
receipt in the final assistant response, exactly one audited execution for the
interrupted action, and no HTTP errors. It then runs the existing extension
approval/denial/question/cancellation/delayed-approval cases. No user follow-up
prompt supplies the receipt or requests recovery.

Retained failures:

- Pi `meridian-agy-pi-extensions-ve4mFB`: direct retries received consumed-result
  409s. An explicit new user prompt eventually recovered the receipt, but the
  run also observed a configuration-preflight 503 (exit=1, signal=null,
  killed=true), so it is not a passing run or a fix for that preflight issue.
- OpenCode `meridian-agy-opencode-extensions-f8zFlE`: repeated 409s blocked both
  automatic retry and explicit continuation, because the client combined the
  new prompt with the consumed result in one user message.
- Pi `meridian-agy-pi-extensions-yTCl0H`: initial exact-retry implementation
  recovered automatically but exposed one 409 while the old CLI was joining.
  The final implementation makes matching retries wait for that join instead
  of rejecting them during cleanup.

Direct tests cover exact cancelled-result recovery, changed-contract rejection,
preflight failure without losing retry eligibility, waiting for cleanup,
concurrent retry claims, continued successful-duplicate rejection, no recovery
after another client tool is emitted, exclusion of native grants, and persisted
fingerprint removal across restart. This does not establish in-flight crash
resumption or exactly-once execution after arbitrary response loss.

Final live verification: Pi `meridian-agy-pi-extensions-9qSKyO` passed seven
checks over 15 HTTP requests; OpenCode
`meridian-agy-opencode-extensions-AFmjMK` passed seven over 13 requests. Both
recorded zero HTTP errors and one client execution for the interrupted action.
Versions: Pi 0.72.1, OpenCode 1.18.31, official agy 1.2.7, Gemini 3.8 Flash Low,
Node 22.22.3, macOS arm64. Other platforms remain unverified by these live gates.

### Antigravity bounded configuration-timeout recovery

```sh
E2E_AGY_PREFLIGHT_TIMEOUT=1 E2E_AGY_DISCONNECT=1 E2E_CLIENT=pi node scripts/e2e-antigravity-client-extensions.mjs
E2E_AGY_PREFLIGHT_TIMEOUT=1 E2E_AGY_DISCONNECT=1 E2E_CLIENT=opencode node scripts/e2e-antigravity-client-extensions.mjs
```

The earlier read-only two-worker `/config` experiment observed two 20-second
timeouts in twelve attempts; ten completed with valid configuration envelopes.
This establishes a timeout failure mode consistent with the production deadline,
not the internal CLI cause or the cause of every previous preflight 503.

The new live mode uses a disposable executable wrapper that invokes the actual
official CLI, withholds its first configuration response until the production
20-second deadline, and forwards subsequent commands normally. Its audit records
only command categories, PID, time and exit status, never configuration contents.
The gate requires a fresh successful official `/config` result before any model
invocation, then exercises the accepted-result disconnect and extension loop.
Both final runs logged exactly the injected first-attempt timeout, joined its
process, recovered on retry, and recorded no client HTTP errors:

- Pi `meridian-agy-pi-extensions-4TRoKa`: eight checks, 15 HTTP requests, Pi 0.72.1.
- OpenCode `meridian-agy-opencode-extensions-DDg66R`: eight checks, 13 HTTP requests,
  OpenCode 1.18.31.

Both used official agy 1.2.7, Gemini 3.8 Flash Low, Node 22.22.3 and macOS arm64.
These are injected-timeout recovery tests with real CLI/client generation; they
do not claim the CLI's underlying intermittent stall is fixed.

Fourteen direct probe tests cover successful timeout retry after join, forced
termination of an uncooperative process, exhaustion, output bounds/privacy,
cancellation and shutdown, missing executables, concurrent check sharing and
fresh later checks, and immediate refusal of unsupported versions, malformed
configuration, custom providers and paid overage. The first cancellation test
failed because its fixed delay could expire before fixture startup; the final
test waits for the fixture's explicit start marker before cancelling.

### CI validation note: OpenCode response buffering

The first buffer commit (`6303bf52`) passed all 4,711 local tests and the actual
OpenCode partial-stream gate. CI run `35496412050` failed the existing graceful
shutdown test at its 100-iteration, 1 ms cleanup wait (in-flight count still 1).
The test observes asynchronous teardown after stream cancellation; it has no
100 ms product latency requirement. The correction uses a bounded two-second
wall-clock wait and retains both zero in-flight and revoked-publication assertions.
This test-only correction does not change production shutdown behavior.

## Incremental OpenCode text with protected tool delivery

```sh
E2E_CLIENT=opencode E2E_AGY_LOST_TOOL=1 E2E_AGY_PARTIAL_TOOL=1 \
E2E_AGY_TEXT_STREAM=1 node scripts/e2e-antigravity-client-extensions.mjs
```

The plugin forwards text before completion, holds tool/terminal events, and uses
one cache-only JSON recovery after broken delivery. The existing partial-tool
fault remains enabled. An additional real-model text turn sends only a text
prefix to OpenCode, holds completion until the client's public UI event feed emits
`message.part.delta`, then disconnects the response. The final client text must
exactly match the requested unique marker, with no repeated prefix.

Retained harness correction: `meridian-agy-opencode-extensions-rZsib5` passed tool
recovery but polled persisted message text for the streaming assertion. OpenCode
publishes text deltas over `/event` before persisting the finished text, so the
gate now observes that public UI feed while the assistant is still incomplete.
This changes the observation point, not the streaming implementation.

Unit tests cover immediate text, tools held through EOF, Unicode/rechunked saved
answers, clean truncated EOF, mismatched prefixes, missing snapshots, cancellation,
limits and pass-through. The server cache-only test requires 404 without generation
on a miss and retains changed-request 409 protection. An initial focused run also
hit the old bad-exit test's 200 ms timeout (504 instead of 502); bad-exit validation
now has its own two-second fixture, while the lingering-process test retains its
200 ms timeout. The focused corrected exit test passes.

**Verified 2026-09-20:** `meridian-agy-opencode-extensions-GF2xl7` passed all
nine checks / 17 requests with zero HTTP errors on OpenCode 1.18.31, official
agy 1.2.7, Gemini 3.8 Flash low, macOS arm64 and Node 22.22.3. The report records
`incrementalTextVisible: true`, `cacheOnlyRecovery: true`, and zero tool executions
before the disconnect. Final text exactly matched the unique marker.

## Installed Antigravity client setup

```sh
npm run build
E2E_AGY_SETUP=1 E2E_CLIENT=pi E2E_AGY_LOST_TOOL=1 E2E_AGY_PARTIAL_TOOL=1 node scripts/e2e-antigravity-client-extensions.mjs
E2E_AGY_SETUP=1 E2E_CLIENT=opencode E2E_AGY_LOST_TOOL=1 E2E_AGY_PARTIAL_TOOL=1 E2E_AGY_TEXT_STREAM=1 node scripts/e2e-antigravity-client-extensions.mjs
```

This removes the fixture provider, invokes the built `meridian setup --antigravity`
CLI, and relies on the client's normal extension/plugin discovery. Pi does not get
an explicit retry `-e` argument and OpenCode does not receive a fixture-copied retry
plugin. The existing client tool/approval/question/delivery recovery gates then run.
`E2E_MERIDIAN_CLI` can select an extracted npm package's `dist/cli.js`, verifying
that the installer resolves bundled integrations without an `examples` directory.
The local package fixture uses the extracted npm payload with a symlink to the
existing dependency installation; it does not claim a fresh registry install.

**Verified setup, 2026-09-20:** Pi artifact
`meridian-agy-pi-extensions-3FHEe4` passed nine checks / 15 requests; OpenCode
`meridian-agy-opencode-extensions-bxoeu9` passed ten / 17. Both used normal client
discovery of the installed integrations with zero HTTP errors. Pi's first
configuration probe timed out at 21,012 ms (SIGKILL, zero output); OpenCode's
at 20,103 ms (exit 1, 244 bytes). The existing bounded read-only retries recovered.
No configuration contents were retained and the underlying CLI cause is unknown.

The extracted npm package (no `examples` directory) also passed OpenCode's ten
checks / 17 requests in `meridian-agy-opencode-extensions-h0Hflx`, including
streaming and cache-only recovery. The first extracted-package Pi attempt,
`meridian-agy-pi-extensions-xEZLru`, failed before setup during server startup:
`agy models` exceeded its 20-second deadline (`killed: true`, exit 1, empty stdout;
stderr only “Fetching available models...”). This is retained as a separate
model-discovery failure, not a failed client configuration or passing setup gate.

Model discovery now uses the same bounded official-probe helper as configuration:
one timeout-only retry, joined termination, cancellation and output-free diagnostic
metadata. Nineteen focused probe tests pass, including new discovery timeout,
forced-kill, cancellation, no-retry exit and runtime coalescing cases. Set
`E2E_AGY_MODELS_TIMEOUT=1` to withhold the first official model-list response until
the production deadline, then require a fresh successful list before generation.
`E2E_MERIDIAN_SERVER` selects an extracted package's server entry as well as its CLI.

**Extracted package verification, 2026-09-20:** Pi
`meridian-agy-pi-extensions-Mcl37F` passed ten checks / 15 requests with
zero HTTP errors using both the packaged CLI and packaged server. The first
official model-list response was withheld until the 20-second production
deadline; a fresh successful probe preceded generation. Normal extension
discovery, partial-tool recovery, approval/denial, questions, dynamic tools and
delayed approval all passed.

The corresponding OpenCode package run
`meridian-agy-opencode-extensions-F2biN0` completed setup, then failed before its
first permission prompt. Its first configuration probe timed out at 21,013 ms
(SIGKILL, 2,173 output bytes); the bounded second attempt exited 1 at 12,460 ms
(386 bytes), producing HTTP 503 with no model request sent for that attempt.
Further configuration timeouts preceded the harness timeout. Output contents
were not retained; the CLI cause remains unclassified. This run overlapped the
Pi gate and full local suite. A separate OpenCode run tests the same extracted
package without another live client; success there cannot establish a fix for
this CLI failure.

The serial extracted-package OpenCode run `meridian-agy-opencode-extensions-PejFUy`
passed eight setup/client checks with zero HTTP errors, including incremental
text, cache-only partial-tool recovery and delayed approval, but failed the
separate `client-context-replay` telemetry assertion. Persisted telemetry showed
new/live/tool-result continuations rather than that label. This does not count
as a complete gate pass. The fixture's five-second tool deadline can expire
while the real client initializes or recovers a deliberately interrupted stream.
The harness now uses the production 60-second wait and requires a live pending
owner immediately before the first approval. Its later delayed approval waits for the tool deadline and checks
actual expiry, retaining the separate expiry-recovery assertion; the
context-replay assertion remains required. Telemetry is saved for inspection.

The production-wait rerun `meridian-agy-opencode-extensions-3n3Kmq` did
record `client-context-replay` and passed its first installed-client tool/approval
flow. It also encountered exhausted configuration probes and a model eligibility
503 reporting that the upstream service was unavailable; those remain failures.
Its text assertion then failed because the real upstream answer included the
previous receipt before the requested marker. The saved completed-answer snapshot
contained that same text, so this was not evidence of duplication by recovery.
The streaming gate now compares recovered client text against the actual captured
upstream text, still requires the unique marker exactly once, and preserves the
zero-HTTP-errors assertion. This run is not counted as a complete pass.

## Provider-screen client setup

After both builds, attach the real macOS app to an owned live service:

```sh
env -u ELECTRON_RUN_AS_NODE E2E_MERIDIAN_URL=http://127.0.0.1:3457 \
  E2E_AGY_SETUP_UI_CLIENTS=1 apps/desktop/node_modules/.bin/electron \
  scripts/e2e-antigravity-setup-ui.cjs
```

The gate uses disposable desktop/client settings, selects each client and an
actual account model, checks the native clipboard, executes the copied setup
command with a temporary configuration directory, and launches the actual Pi and
OpenCode clients through that service. It also checks opt-in defaults, environment
references, invalid input and choices surviving refresh. Omit
`E2E_AGY_SETUP_UI_CLIENTS` only for a UI/configuration check; that is not live model
acceptance. The generated commands require Meridian on the user's terminal PATH;
the fixture supplies a shim to the built CLI and does not execute a global install.

The first launch inherited `ELECTRON_RUN_AS_NODE` and failed before app startup;
the command above removes it. Early attached-app fixtures raced initial navigation;
they now wait for the controls. `meridian-agy-setup-ui-1Esd9N` then reproduced
Electron denying browser clipboard permission. The desktop now uses a trusted
IPC action that rebuilds the command from its service/model state and validated
choices, then awaits the native clipboard write. General browser permissions
remain denied. The Electron 44 fixture also now awaits its asynchronous clipboard
read; the original Promise-versus-string assertion is retained in `LX3nt6`.

The collaborative browser verified the actual service's 14 account models, client
selection, command copying, opt-in defaults, environment-name validation and
refresh preservation at 1280×800 and 390×844. No horizontal overflow or browser
console errors were observed. The initial temporary preview launcher read its
port before listening; it was corrected to await the listening event before
browser verification. Phone-width screenshot:
`browser-screenshot-localhost-mu9k4tsm-3935d2d9.png`.

`meridian-agy-setup-ui-Bsoznb` passed native copying and Pi configuration,
then the host's Volta shim recursively relaunched under the fixture's isolated
HOME before any request reached Meridian. All owned fixture process groups were
terminated. The fixture preserves `VOLTA_HOME`, accepts `E2E_PI_BIN` and
`E2E_OPENCODE_BIN` for resolved executables, and runs clients in separate bounded
process groups so timeout cleanup cannot leave descendants behind. The next run
uses the paths returned by `volta which pi` and `volta which opencode`; this
environment failure is not a provider/client compatibility failure or a pass.

The first resolved-executable run `meridian-agy-setup-ui-np3lth` passed native
copy/configuration for both clients and an actual Pi response. `volta which
opencode` selected an older 1.2.15 installation rather than the PATH-selected
1.18.31 used by the other gates; that older client sent unsupported `top_p` and
was rejected with HTTP 400. This is a retained older-client compatibility limit.
The fixture now records each actual client version and the next run uses
`/Users/rynfar/.opencode/bin/opencode` (1.18.31). It does not strip or silently
pretend to honor sampling controls.

**Verified provider setup, 2026-09-20:**
`meridian-agy-setup-ui-zHi0BF` passed all five desktop/setup/live-client checks.
Both copied commands configured their disposable client directories; actual
Pi 0.72.1 and OpenCode 1.18.31 returned their requested markers through the
official agy-backed service using Gemini 3.8 Flash low. Native clipboard contents
matched the displayed commands, choices survived refresh and invalid environment
input disabled copying. Desktop/client Node was the app's 22.23.2; the live service
used Node 22.22.3, agy 1.2.7 and macOS arm64. Screenshot: `desktop-setup.png`.
The desktop build/typecheck and thirteen focused provider/command tests pass.

Visual review caught the desktop's global full-width input rule stretching the
new default checkbox. The shared setup style now fixes that checkbox's dimensions
and flex basis. `meridian-agy-setup-ui-NXbi4h` passes all three configuration/UI
checks on the rebuilt actual app; its screenshot confirms the corrected alignment.
The model/client flow remains the successful `zHi0BF` run above; this layout-only
follow-up did not rerun generation. All 4,733 tests passed across 15 groups before
the final checkbox style correction; typecheck and both builds pass after it.

The final packaged OpenCode gate `meridian-agy-opencode-extensions-fIjLBY`
passed setup, protected tool delivery, incremental-text/prefix recovery, denial,
plugin rejection and both question outcomes with no client HTTP errors. Its
delayed-approval health observation exceeded the fixture's 20-second fetch timeout.
Health performs a fresh official version/configuration check, so that timeout
could cut off a legitimate bounded retry. The gate now waits the production tool
deadline plus termination grace, then makes one health observation with a
70-second deadline (version plus two configuration probes), instead of polling
readiness repeatedly. Actual expiry and the zero-client-errors requirement remain
assertions; the timed-out run is not counted as a full pass.

**Final packaged-client acceptance, 2026-09-20:**
`meridian-agy-opencode-extensions-0vIaSR` passed all ten checks / 17 requests with
zero client HTTP errors, using the extracted npm CLI and server, OpenCode
1.18.31, agy 1.2.7 and Gemini 3.8 Flash low on macOS arm64. Normal plugin
discovery, approvals/denials, plugin hooks, questions/cancellation, direct
context replay and expired-owner recovery passed. The public UI received text
before completion; a severed prefix recovered exactly to the original upstream
answer. Tool executions before the injected disconnect were zero, saved IDs
matched and the approved action executed once. The report records
`cacheOnlyRecovery: true` and `incrementalTextVisible: true`. Earlier CLI/service
failures remain unresolved; this successful run does not establish their cause
or guarantee upstream availability.

The final production code passes all **4,733 tests across 15 isolated groups**,
with zero failures (`/tmp/agy-provider-setup-final3-tests.log`), root typecheck,
Node build and desktop typecheck/build. The subsequent health-gate correction
affects only the live harness, and this final entry only updates documentation.


## Antigravity recovery and media provenance hardening (2026-09-20)

The new `node scripts/e2e-antigravity-interruption.mjs` gate uses a real official
CLI behind an audited wrapper and a separate Node service process. It injects
one read-only configuration exit, checks 503/Retry-After and no new probes during
the five-second cooldown, then requires fresh successful official validation.
It kills the service during visible real-model text, joins its owned CLI groups,
restarts with the same SQLite file and checks that an exact identified retry gets
409 before any probe/generation. A deliberately new turn then succeeds. This is
uncertain-outcome protection, not native active-process restoration or durable
exactly-once client tool execution. The final successful artifact is
`meridian-agy-interruption-CsBNUk` (three checks), repeating the earlier
`meridian-agy-interruption-I4njOB` acceptance after tightening fixture cleanup.

Actual Pi 0.72.1 gate `meridian-agy-pi-extensions-LDRYAi` passes seven checks and
15 requests: approvals, argument transformation, denial, answered/cancelled
questions, dynamic tools, delayed approval after CLI expiry and a lost complete
tool response recovered with original IDs and one execution. This run uses the
existing explicit extension-loading path; it is not new Pi setup acceptance.

Actual OpenCode V1 1.18.31 gate `meridian-agy-opencode-extensions-01Xkb0` passes
ten checks / 17 requests with zero HTTP errors, using the built setup CLI and
normal bundled plugin discovery. It verifies incremental text and cache-only
prefix recovery, approvals/denials/questions, delayed approval, stable tool IDs
and zero executions before a severed partial tool stream is recovered.

The strengthened media gate passes PDF, public URL image, timestamped speech,
a 12-second video with source times 0.000 and 10.000, and numeric-enum schema
checks through OpenAI Responses. Artifact: `meridian-agy-media-EHqKPS`. Local
Whisper uses the base model, and ffmpeg records the selected frames' actual
presentation times. The model returns both timestamps as requested. Audio and
video remain local adaptations, with no native citation or continuous-video
claim. An actual `/config` timeout occurred on this run; the existing bounded
read-only retry recovered, and the run completed without a client HTTP error.

All these live gates use macOS arm64, Node 22.22.3, official agy 1.2.7 and Gemini
3.8 Flash Low. They do not establish Linux/Windows acceptance. A preliminary
interruption fixture incorrectly injected the configuration failure before
service startup (`meridian-agy-interruption-WAY0uX`); startup correctly refused it.
The fixture now starts the service before injecting the readiness fault. The
first local cooldown unit check also hit Bun's default five-second test deadline;
it now allows 15 seconds for its intentional five-second cooldown. Neither
fixture failure is counted as product acceptance.


Final shutdown acceptance: `meridian-agy-interruption-QltEfA` passes four checks
on the same actual Node/CLI/model/platform. It additionally starts graceful
shutdown while a real request's telemetry observer is running, verifies the
answer completes, restarts again and retrieves the identical saved answer
without a new probe or model invocation for that retry. A direct HTTP regression
holds the observer open and asserts SQLite remains open until the identified
request releases its guard. Backend shutdown now joins those finalizers and
rejects newly awakened retries once draining begins.

## Opus 5.5 model availability

Run `npm run build && node scripts/e2e-opus-55.mjs` with Claude Max
authentication and Pi installed. This opt-in gate uses isolated proxy and client
workdirs, config and session storage, and consumes subscription quota. It checks
model discovery, explicit `claude-opus-5-5` and bare `opus` nonstreaming requests
(including a client requesting disabled thinking), then actual Pi streaming
read/write tools against a random receipt with an exact file-content assertion.

Verified 2026-09-22 on macOS arm64, Node 22.22.3, Agent SDK 0.2.141,
bundled Claude Code 2.1.280 and Pi 0.72.1. All checks passed. The unchanged
model request first failed with bundled Claude Code 2.1.259: HTTP 400 explicitly
required CLI 2.1.280 or newer. Updating the bundled CLI fixed that failure.
The SDK/CLI handles the model's always-on adaptive thinking; Meridian does not
promise to disable it. Older explicitly requested model versions retain their pins.

Artifacts: failed-before `meridian-opus55-a998cL`, passed-after
`meridian-opus55-hksToV` under the host temporary directory. Each contains a
report and HTTP response artifacts; the passing run also contains `pi.log`.
This validates macOS text and client tool use, not Windows/Linux runtime behavior.
Model ID, capability and pricing source:
https://platform.claude.com/docs/en/models/opus-5-5/overview .

## Sonnet 5.5 model availability

Run `npm run build && node scripts/e2e-sonnet-55.mjs` with Claude Max
authentication and Pi installed. This opt-in gate uses isolated proxy and client
workdirs, config and session storage, and consumes subscription quota. It checks
model discovery, explicit `claude-sonnet-5-5` and bare `sonnet` nonstreaming requests,
then actual Pi streaming read/write tools against a random receipt with an exact
file-content assertion.

Verified 2026-09-28 on macOS arm64, Node 22.22.3, Agent SDK 0.2.141,
bundled Claude Code 2.1.284 and Pi 0.72.1. All checks passed.
Artifacts: passed `meridian-sonnet55-W87dtT` under the host temporary directory,
containing report, HTTP response artifacts, and `pi.log`.
This validates macOS text and client tool use, not Windows/Linux runtime behavior.
Model ID, capability and pricing source:
https://platform.claude.com/docs/en/models/sonnet-5-5/overview .

## OpenAI pricing and Claude-answered GPT ids

Start an isolated proxy (`MERIDIAN_CONFIG_DIR`, `MERIDIAN_SESSION_DIR` in a
scratch directory, `MERIDIAN_CREDENTIALS_READONLY=1`) and point Codex CLI at
it with a throwaway `CODEX_HOME` whose `config.toml` sets `model = "gpt-5.5"`
and the Meridian provider from [docs/agents.md](docs/agents.md). Run
`codex exec --skip-git-repo-check "Reply with exactly the word: pong"`, then:

- The proxy log shows `adapter=codex model=sonnet`: Claude answered the GPT id.
- `/telemetry/summary` `costEstimate.byModel["gpt-5.5"].estimatedUsd` is `null`
  and `unpricedRequestCount` is 1; the request is not valued at GPT rates.
- `/settings/api/pricing` lists the generated `gpt-*` built-ins.
- After `PUT /settings/api/pricing/gpt-5.5` the same request is priced at the
  override.

Verified 2026-09-27 on Linux x64, Codex CLI 0.151.0, Agent SDK 0.2.141: all
four checks passed (override `3/15` valued the turn at $0.052142, dominated by
13,887 cache-write tokens). Requests actually served by an OpenAI model need
the ChatGPT gateway, which is not part of this flow.

## Scrub plugin headless acceptance

These opt-in harnesses preserve the actual client paths used for the 2026-09-24
scrub fixes. Build Meridian first, install the plugin under test independently
from its tarball or the public registry, and pass the absolute path to its
`dist/index.js` as `E2E_PLUGIN_PATH`. They use isolated config, sessions, ports,
and project directories and consume Claude Max quota. Keep the generated local
artifact private because it contains client and proxy logs. For a Nix plugin
build, point `E2E_PLUGIN_PATH` at the package's `.path`, the output's
`lib/node_modules/@rynfar/<pname>/dist/index.js`.
Set `E2E_EXPECT_MERIDIAN_VERSION` for a release gate so the harness asserts
and reports the exact Meridian package version under test.

```sh
npm run build
E2E_PLUGIN_PATH=/absolute/path/to/node_modules/@rynfar/meridian-plugin-pi-scrub/dist/index.js \
  E2E_EXPECT_VERSION=0.2.2 bun scripts/e2e-pi-scrub-live.mjs
E2E_PLUGIN_PATH=/absolute/path/to/node_modules/@rynfar/meridian-plugin-opencode-scrub/dist/index.js \
  E2E_EXPECT_VERSION=0.2.3 E2E_MODEL=claude-opus-5-5 \
  E2E_LITELLM_BIN=/absolute/path/to/litellm \
  bun scripts/e2e-opencode-scrub-live.mjs
E2E_PLUGIN_PATH=/absolute/path/to/node_modules/@rynfar/meridian-plugin-hermes-scrub/dist/index.js \
  E2E_PLUGIN_VERSION=0.2.0 E2E_MODEL=claude-opus-5-5 \
  bun scripts/e2e-hermes-scrub-live.mjs
```

The Pi gate uses actual Pi 0.72.1 and Haiku 4.5. It checks that Pi's fingerprint
reaches a before-plugin probe, is absent at the real Claude Agent SDK call, and
the generic coding identity survives. The OpenCode gate uses OpenCode 1.18.32
through LiteLLM 1.81.10 and Opus 5.5. It checks the metering-trigger fingerprint
before the plugin, its removal afterward, preserved client cwd, a successful
client response, and the loaded plugin version. Run the OpenCode harness with a
known affected earlier plugin and `E2E_EXPECT_SCRUB=0` to assert the original
billing-gate failure. Save the exact plugin and Meridian commits, command,
result, and sanitized artifact link in the PR or handoff for each run.
The Hermes gate uses Hermes 0.21.4 and Opus 5.5. It checks a real Hermes
request's self-management tool identifiers before the plugin, neutral names
afterward, and preservation of the finishing-job guidance.

### OpenCode lifecycle admission with both plugins

The lifecycle contention gate uses the built Meridian **OpenCode client plugin**
to send `x-opencode-session` and the separately installed **OpenCode scrub
server plugin** to remove the billing-trigger system fingerprint. Run it on the
affected Linux platform with an authenticated Claude Agent SDK, OpenCode
1.18.32, and Opus 5.5. The harness isolates client and proxy state, captures
plugin hook counts and sanitized prompt probes, and requires each client to
complete an initial turn and a continuation in the same OpenCode session.
It leaves raw client output in a private temporary artifact directory.

```sh
npm run build
E2E_PLUGIN_PATH=/absolute/path/to/node_modules/@rynfar/meridian-plugin-opencode-scrub/dist/index.js \
  E2E_EXPECT_VERSION=0.2.3 E2E_MODEL=claude-opus-5-5 E2E_CONCURRENCY=6 \
  bun scripts/e2e-opencode-lifecycle-admission.mjs
E2E_EXPECT_BILLING_ERROR=1 E2E_MODEL=claude-opus-5-5 \
  bun scripts/e2e-opencode-lifecycle-admission.mjs
```

The second command is a negative control: without the server scrub plugin,
the same real client plugin leaves the OpenCode fingerprint in the system
prompt and must receive `billing_error`. Use the same model and authenticated
profile for both commands. The concurrent live gate complements the physical
disk 1,400-resource / 800-pin / 24-registration test in
`src/__tests__/session-gc-contention.test.ts`; it does not replace that test.
The [sanitized #1152 Linux evidence](docs/maintenance/evidence/1152-opencode-admission.json)
records the matching baseline, six-client pass, disk contention and four E41
results without publishing credentials or raw transcripts.

## Desktop Dock preference and account sign-in UX (2026-09-29)

Baseline: `446a0f163` / Meridian Desktop 1.78.0 on macOS arm64. The released
app had no Dock visibility preference; sign-in prepended a panel without moving
the viewport, cancellation surfaced as failure, and completion removed the
panel without a persistent result.

The local `1.78.0-local.1` app was built with Electron 44.3.0, signed with the
owner's Developer ID, signature-verified, and installed in Applications. It is
not a notarized/public release. The original signed 1.78.0 app was retained as a
local backup. No service package or credential format changed.

Reproduce the native Dock gate (no model calls or credentials required):

```sh
npm ci --prefix apps/desktop
npm run build --prefix apps/desktop
env -u ELECTRON_RUN_AS_NODE apps/desktop/node_modules/.bin/electron scripts/e2e-desktop-dock.cjs
env -u ELECTRON_RUN_AS_NODE E2E_HIDE_DOCK=0 apps/desktop/node_modules/.bin/electron scripts/e2e-desktop-dock.cjs
```

Both modes passed: native `app.dock.isVisible()` matches saved settings,
dashboard and tray panel load, background launch keeps windows hidden,
activation/second launch reopen the dashboard without changing Dock visibility,
and closing the dashboard keeps the application alive. The harness uses
disposable preferences and never starts a managed service.

Actual packaged-app UI checks: enabled Hide Dock icon, retained Open at login,
enabled managed-service autostart, relaunched, and observed the existing managed
1.78.0 service healthy. The real installed 1.78.0 CLI prepared a Claude sign-in
link for an existing account. The final two-step panel is visible immediately
above account controls; its code field is masked. Cancelling produced the
persistent neutral cancellation state and restored the account sign-in actions.
Before/after native screenshots were inspected in the working session; they
are not public artifacts. No authorization code or OAuth URL was exported.

`desktop-manager.test.ts` passes all 16 tests, including real fixture-child
link preparation, premature/duplicate-code rejection, persistent success,
failure/retry, cancellation/retry, and Dock preference persistence. Full
`npm test`, root typecheck/build, and desktop typecheck/build passed. Focused
manager checks and desktop build were repeated after review corrections.

Adversarial review found and corrected the off-screen sign-in panel, focus
blocking asynchronous completion feedback, duplicate code submission, cancellation
being treated as failure, and a potential repeated Dock-show retry on failure.
Default Dock behavior and non-macOS presentation remain unchanged. The preference
is applied only after the tray exists, and delayed hide handles Electron's
one-second native hide limitation. External services retain ownership; their
account actions only copy validated CLI commands.

Remaining acceptance evidence: complete a successful browser OAuth sign-in in
the final app with the intended account, then verify identity/usage refresh.
Success/failure completion is covered by real fixture subprocesses, not a claim
of live OAuth completion. The PR remains draft pending that check. No model call
is implicated by this desktop-only change, and no release was published.


### Menu-bar readability follow-up (2026-09-29)

The user's screenshot of `1.78.0-local.1` showed a clipped account name/action
and horizontal scrolling because organization, plan and allowance badges all
refused to shrink in the same flex row. The follow-up separates account identity,
metadata and organization; primary limits remain side by side and secondary
limits use an accessible disclosure. Activity numbers use equal visual weight
and compact formatting, with exact counts in tooltips. Service controls remain
outside the account scroll area. Colors come from the desktop theme tokens.

A signed `1.78.0-local.2` app was installed and signature-verified on macOS arm64.
Actual native screenshots confirmed both real accounts, organization lines,
active/switch controls, primary limits, reset text, footer and service controls
fit without horizontal or vertical scrolling in the default 420px panel. Opening
additional limits leaves only the account list scrollable. Inspection caught and
corrected nested outer/list scrollbars before the final local install. Native
expand/collapse and service health checks passed; the selected account was not
changed during live verification. Model calls are not implicated by this layout.

This layout and its `scripts/preview-desktop-tray.mjs` fixture were replaced by
the React renderer; see *Desktop redesign* below for the current harness.

The fixture uses the actual bundled tray renderer/styles and synthetic account
metadata. Checks passed in dark/light appearances, with long organization/name
strings, large counts, cached data, followed accounts, expanded limits and a
420 × 400 viewport. Assertions detect horizontal overflow, identity/action
overlap, clipped outer controls, and unnecessary default two-account scrolling.
The extra-limit disclosure stayed open through refresh, and simulated switching
updated the active account. Native macOS verification supplements these browser
layout checks; it does not replace them with a different client's UI.

The fixture and documented assertions are durable evidence. Screenshots were
visually inspected in the session and kept free of OAuth URLs/codes; no public
media upload or release was performed. Focused organization/follow rendering
tests and desktop build passed; full validation results are recorded in the PR.

### Release acceptance confirmation (2026-09-29)

The owner confirmed successful account sign-in and subsequent identity/usage
refresh in the updated installed desktop app. This is owner-observed live OAuth
evidence, supplementing the agent-observed preparation/cancellation and native
layout checks above; it closes the previously recorded OAuth acceptance gate.
Final implementation `d244cc45` passed all required CI, including `test`, both
desktop builds, Windows smoke and Docker smoke. Release publication is authorized
by the owner and is tracked separately from local installation.

### Mobile account layout and packaged favicon

For the opt-in hostname contract (#1259, source #1233), run
`E2E_BASELINE_ROOT=<unchanged tree> bun scripts/e2e-hostname-header.mjs` and open
`http://127.0.0.1:42233/fixture/frame?width=375&path=/settings` in the native
collaborative browser. Evaluate `scripts/e2e-hostname-header-browser.js` inside
the owned frame at 320/375/414/768/1280px. Require real settings persistence,
one pending save at a time, an older enabled health response unable to restore
a disabled label, failed-poll label removal, full-name tooltips, clipped long
labels, intact update notices and no added page overflow against the measured
same-width baseline (retain strict header/hostname bounds). Repeat on
`path=/fixture/provider` for standalone Antigravity's shared header, and use
`path=/fixture/before/settings` for baseline visual comparison. The fixture
uses actual pages, HTTP routes and settings I/O with isolated configuration;
auth/account probes and the long/IP stress labels are controlled explicitly,
and SDK/model requests are forbidden. Preserve browser output and before/after
media in the durable review record. No model generation is implicated by this
header/settings/health feature. The isolated HTTP suite
`bun test src/__tests__/header-settings-routes.test.ts` additionally pins
API-key/Origin/TLS-termination, invalid/reset and delayed-probe privacy cases.

Use `scripts/e2e-mobile-layout.mjs` with `E2E_BASELINE_ROOT` pointing at unchanged
main. Open its synthetic fixture URL in the collaborative browser and evaluate
`scripts/e2e-mobile-layout-browser.js`. The real DOM matrix asserts baseline
overflow, final page bounds, keyboard details, sort focus and rename at seven
widths. No credentials or model calls are needed for static page layout.
After building, `node scripts/e2e-packaged-favicon.mjs` verifies real HTTP asset
resolution and all six page links through the bundled Node entrypoint.

### Opt-in error reporting process policy

After building, run `bun scripts/e2e-error-reporting-policy.mjs`. This headless
gate compares real Node/Bun processes with reporting off/on, preserves all five
Node rejection policies (CLI and NODE_OPTIONS), checks actual Meridian recovery
handlers, exact-once scrubbed envelopes, and compiled `test-error-report`
wiring. It uses an isolated local collector and synthetic errors, not a model
or third-party ingestion account. See the retained evidence for its limits.

For profile navigation and search, serve actual templates with
`E2E_BASELINE_ROOT=<unchanged-main> bun scripts/e2e-profile-find.mjs`, open the
reported URL in the collaborative browser, and evaluate the full expression in
`scripts/e2e-profile-find-browser.js`. Require PASS for the mobile/desktop matrix,
anchor/header growth, polling/focus, filter/reorder and no-routing-mutation
controls. See `docs/maintenance/evidence/1200-profile-find.md` for evidence limits.

## Desktop redesign (2026-10-28)

The window and menu-bar panel are React (`apps/desktop/src/ui`). The preview
harness renders the real production bundles under the production CSP in
Chromium, with a stub `window.meridian` fed from a snapshot of a real
Meridian's HTTP responses — no Electron, credentials or model calls:

```sh
npm run build --prefix apps/desktop
# Snapshot dir: GET bodies of /health, /v1/usage/quota/all, /telemetry/requests?limit=500,
# /telemetry/summary, /telemetry/logs, /profiles/list, /plugins/list, /settings/api/features,
# /telemetry/routes, /telemetry/retention, /providers/status and /settings/api/<section>
# saved as health.json, quota.json, requests.json, …, settings-<section>.json.
# It holds account details: keep it and the output outside the repository.
bun apps/desktop/scripts/preview/fixtures.ts <snapshot-dir> <preview-dir>
python3 apps/desktop/scripts/preview/shoot.py <preview-dir> <screenshot-dir>
```

`shoot.py` screenshots every screen in light and dark (ok data, the estimated
timeseries fallback, stopped, unauthorized, loading, partial — one read
failing while `/health` answers — and switched, where the selection differs
from the account that served the latest request) plus the tray, and
exits 1 on any console error, page error or CSP violation.

**Verified 2026-10-28** (maintainer, macOS arm64, Electron 44.3.0): the built
app was launched with an isolated `--user-data-dir` against the owner's
launchd Meridian 1.86.0 on 127.0.0.1:3456 and driven over local debugging
ports. It detected the service from the loaded launchd job (plist outside
`~/Library/LaunchAgents`) and attached without starting its own copy; every
screen rendered real traffic (500 requests, 97% of prompt tokens from cache)
with zero console or CSP problems; the estimated-history fallback showed for
1.86.0; ⌘1–⌘6 switched screens; the View menu bound ⌘R to *Refresh data*
(clicking it advanced `lastChecked` without reloading the page) and ⇧⌘R to
*Reload window*. The installed app's `desktop.json` hash was unchanged and no
process outlived the run. `/telemetry/timeseries` was covered by HTTP tests
only, since that service predates it.

**Post-merge review follow-up, verified 2026-10-29** (maintainer, macOS arm64,
Electron 44.3.0): the fixes from two adversarial post-merge reviews were
launched the same way (isolated `--user-data-dir`, read-only GETs only) against
the owner's launchd Meridian 1.86.0 on 127.0.0.1:3456. Detection attached to
the launchd job without starting a managed copy (nothing listened on :3489);
the connection read `ok` with 500 requests, no data errors and no API key
sent; Today, Traffic, Cache and Accounts rendered real traffic with zero
console or CSP problems; Traffic showed the retention line ("3,507 requests
in SQLite · 7d retention · …"); Today and Cache said the history is estimated
for 1.86.0; the explicit *Refresh* action advanced `lastChecked`. The installed
app's `desktop.json` hash was unchanged and no process outlived the run. The
saved-key binding, failed-read states, partial history, benched accounts and
DST slots are covered by HTTP tests against in-test services and by the preview
harness's `partial` fixture (one read failing while `/health` answers); none of
them can be produced on the owner's service without changing it.

**Active account on Accounts, verified 2026-10-30** (same setup, read-only):
on the owner's service (routing `active`) exactly one card carried the accent
ring and "Serving now" — `personal`, the selected account — with "Active" in
its action slot and "Routing active · serving personal" in the header; no
mismatch note, since `personal` also served the latest request; zero console
problems. The mismatch notes ("Latest request went to …" / "Served the latest
request · … is selected") are covered by model tests and the preview harness's
`switched` fixture, since producing one live would mean switching the owner's
account.

**Installed from main, 2026-10-30** (maintainer, macOS arm64, Electron 44.3.0):
`1.87.0-local.2` was built from `5de4cf3ec` (#1473) with the release workflow's
electron-builder command. It is signed `Developer ID Application: Trevor Walker
(ZCL6PL2MJJ)` with the hardened runtime and is not notarized: the CI notarization
key returns 401. `codesign --verify --deep --strict` passed; `spctl -a -vv`
rejected it as `Unnotarized Developer ID`. It replaced `1.87.0-local.1` in
`/Applications` and was relaunched normally (launchd parent, no debugging port).
A shell that sets `ELECTRON_RUN_AS_NODE=1`, as Electron-hosted terminals do,
passes it through `open`, and the app then exits at once as Node; launch from
Finder or with a clean environment. Checks were read-only against the owner's
launchd Meridian 1.86.0 on 127.0.0.1:3456, with the UI read from an isolated
copy seeded with the same `desktop.json`:

1. The installed app kept its settings (`desktop.json` hash unchanged), held
   only connections to :3456 and started no child; nothing listened on :3489.
   The copy attached to the launchd job and read `ok` with 500 requests and no
   data errors.
2. On Accounts exactly one Claude card carried the ring, "Serving now" and
   "Active" — `personal`, the selected account — and the header read "Routing
   active · serving personal".
3. Key binding: not applicable; `desktop.json` holds no saved key.
4. Today, Traffic, Cache and Accounts rendered real data with zero console
   problems; Traffic showed the retention line; Today and Cache said the
   history is estimated; ⌘R advanced `lastChecked`.
5. Not verified: the service is still 1.86.0 (`/telemetry/timeseries` answers
   404), so the server timeseries and its 24h/7d re-read remain outstanding.
6. Afterwards only the installed app was running, and the service answered
   `/health` with 200 under the same process.

## SDK ping idle regression (#1177)

See [durable evidence](docs/maintenance/evidence/1177-sdk-ping-idle.md).
`node scripts/repro-sdk-ping-idle.mjs` directly asserts the deadline.
`E2E_PI_CLI=<cli.js> E2E_CLAUDE_BIN=<2.1.283> node scripts/e2e-pi-sdk-ping-idle.mjs`
drives actual Pi/SDK/CLI against a controlled ping-only API;
`E2E_EXPECT_STALL=0` asserts the unchanged baseline waits past its deadline.
Use the live companion with the same client/CLI and installed Pi scrub entry:
`E2E_MERIDIAN_ROOT=<built checkout> E2E_PI_CLI=<cli.js> E2E_CLAUDE_BIN=<2.1.283> E2E_PLUGIN_PATH=<entrypoint> node scripts/e2e-pi-live-idle-control.mjs`.
The controlled upstream is not a live model; the companion uses actual Opus 5.5
and proves a real read receipt and Pi session continuation.

For synthetic build-header state inspection, run
`bun scripts/e2e-build-header-fixture.ts` and open loopback port 42213 with
`?state=current`, `behind`, `rollback`, `source-changed`, `invalid`, `unknown`,
`failure` or `npm`. Inspect identity, drift, health, safe links and focus after
a repeated poll. `/fixture-observations` counts drift requests; the npm state
must stay at zero. This fixture uses the actual shared header but supplies
synthetic API states; it does not prove real artifact certification, which
requires `node scripts/e2e-build-provenance.mjs` separately. It uses no model or
credentials. [Incorporation evidence](docs/maintenance/evidence/1171-build-provenance.md)
records the platform and measured preview viewport.

## Client HTTP activity (#1190)

After build, run `E2E_AUTH_FILE=<private access-only JSON snapshot>
E2E_PLUGIN_PATH=<independently installed scrub entrypoint> bun
scripts/e2e-inflight-client.mjs`. The actual OpenCode/SDK/model gate launches two
independent clients, observes active/queued/idle counts over real sockets, checks
forwarding refusal, and resumes one client's conversation. The snapshot contains
`accessToken` and `expiresAt`, never a refresh token, and must stay mode 0600.
The proxy uses a read-only isolated OAuth-token profile. The endpoint describes
`scope: client-http`; zero cannot establish background-job, pending-continuation
or post-probe restart safety. See the durable [evidence](docs/maintenance/evidence/1190-request-activity.md).

### Profile-copy pruning (#1187)

Run the maintained `scripts/e2e-profile-copy-prune-client.mjs` against an owned
access-only grant and independently installed OpenCode scrub as documented in
[the evidence record](docs/maintenance/evidence/1187-profile-copy-pruning.md).
Run once with `E2E_PRUNE_ENABLED=1` and once with `0`: verify actual SDK deletion
versus retained native resume, immutable fork source, unchanged newest history,
unrelated aged session retention and a client-tool receipt surviving the final
return. Both aliases deliberately share a grant, so this is lifecycle proof.
Run all four E41 modes for affected session/history/cache continuity as well.
Production pruning is opt-in through `MERIDIAN_SESSION_PROFILE_COPY_PRUNE=1`.

### Stale account copy after a move (source E85)

**What it proves:** a conversation that comes back to an account after taking
turns on another is not resumed from the copy it left there. That copy ends
where the conversation was when it left; resumed, it would be sent the turns
taken elsewhere as a delta of the user's side only, and the model would answer
without the replies it gave on the other account. When another account's copy,
used since, holds more of the raw client history, the turn is replayed instead
and the request log shows `diverged=moved-on-elsewhere`. The account's own copy
still resumes when nothing elsewhere holds more, as after a rewind to a point
it holds.

Offline, mocked SDK (no model calls):

```bash
bun test src/__tests__/account-return-trip.test.ts src/__tests__/session-copy-held.test.ts
```

`account-return-trip.test.ts` runs a turn on `work`, two on `backup` and one
back on `work`, keyed by `x-opencode-session` and, for ForgeCode, by
fingerprint: the way back is a full replay holding both `backup` answers. A
control removes `backup`'s mapping first: `work` then resumes its stale copy
and the `backup` answers are missing from what the model is sent. With the
guard's `if` disabled, the keyed and fingerprint trips fail the same way.

Live procedure, two owned profiles `<profile-a>` and `<profile-b>`, `active`
routing:

1. In a new client conversation, turn 1 on `<profile-a>`. Switch to
   `<profile-b>`; turns 2 and 3, asking the model to state a random token in
   each answer.
2. Switch back to `<profile-a>`; turn 4 asks for both tokens.
3. Pass: turn 4's request line shows `profile=<profile-a>`, `lineage=new` and
   `diverged=moved-on-elsewhere`, one SDK query, and the answer gives both
   tokens. Turn 3 (still on `<profile-b>`) shows `lineage=continuation`.
4. Rewind control, as its own conversation: steps 1-3 above replace
   `<profile-a>`'s copy with the replay, so the copy this control keeps no
   longer exists there and an edit would test undo on the replayed session
   (`lineage=undo`). Start a second new conversation: turn 1 on `<profile-a>`,
   turns 2 and 3 on `<profile-b>`, switch back to `<profile-a>`, and make the
   first request there an edit of turn 2's question in the client. Pass: the
   request resumes `<profile-a>`'s original session from turn 1
   (`lineage=continuation`, same session id as turn 1), with no
   `moved-on-elsewhere`.
5. Repeat steps 1-3 with a client that sends no session key (ForgeCode or a
   headerless Pi) to cover the fingerprint lookup.

**Limit:** the guard depends on the other account's newer mapping being present.
If that mapping is explicitly evicted (as the offline control does), the stale
resume comes back. A shared-store read failure rejects the request before SDK
execution; it must not be treated as a missing copy. Pruning
(`MERIDIAN_SESSION_PROFILE_COPY_PRUNE`) and expiry remove
the older copy, which is the stale one, first, so they lead to a replay rather
than a stale resume. Do not use eviction, pruning or expiry as a pass path in
the steps above.

**Evidence status:** the source author's runs (macOS, Claude CLI
2.1.284–2.1.294) exercised this guard together with a transcript carry that is
not part of this build; they were not re-run against this build and do not
stand in for it. Owed before release: steps 1-5 on Linux with the affected
client (OpenCode with the Meridian plugin for the keyed path; ForgeCode or Pi
for the fingerprint path), the actual model and Claude CLI version in use,
recording request lines and the turn-4 answer.

### Asynchronous SDK launch gate (#1221)

After build, run `scripts/e2e-sdk-gate-client.mjs` with
`E2E_PROFILE_CLAUDE_DIR`, `E2E_PLUGIN_PATH` and optional `E2E_CLAUDE_BIN` as
documented in [the evidence record](docs/maintenance/evidence/1221-async-sdk-gate.md).
Actual gate file-handle fsyncs are held while the real OpenCode/SDK/model path
runs. Require liveness answers during those holds, a random tool receipt and
same-session recall, actual served-model confirmation and zero client exits.
The direct gate regression additionally requires bounded join and eventual
sensitive-file cleanup if disk publication remains stuck after child exit.

## Operator-managed Claude executable selection

For cold-start probe timing that preserves executable preference and the
override/package contract, run the actual native version gate:

```sh
bun scripts/e2e-claude-version-cold-start.mjs \
  --baseline-models /absolute/unchanged-main/src/proxy/models.ts \
  --fixed-models src/proxy/models.ts \
  --claude /absolute/installed/claude --output /absolute/owned/evidence
```

This macOS gate compares fresh async and sync resolvers with a controlled delay
before the real installed `claude --version`, plus fast and nonzero-exit
controls. Each Bun process receives its fixture PATH before startup. The
baseline and relative imports must come from unchanged main with the same
lockfile-installed dependencies available. Use a new output directory per run
so earlier logs and invocation markers remain intact. It makes no auth, SDK, client or
model request. Record the exact native version and retained first failures;
the controlled delay does not reproduce natural memory pressure or prove
Linux/Windows behavior. See [#1286 timing evidence](docs/maintenance/evidence/1286-claude-cold-start.md).

For changes to installation preference, explicit overrides or package/version
compatibility, run the actual Linux OpenCode consumer gate in
`scripts/e2e-claude-path-opencode.mjs`. Pin OpenCode 1.18.34,
opencode-with-claude 1.10.1 and SDK 0.2.141. Compare a cached Claude 2.1.268
package with a healthy mise-managed 2.1.288 using actual Opus 5.5. Require the
baseline version refusal, fixed exact output receipt, native model, identical
health/SDK executable, intended credential directory, completed SDK iterators
and zero owned residual processes. Retain explicit override and missing/broken
PATH controls with a model the fallback CLI supports.

The wrapper observes the real SDK, and only the owned consumer dependency is
replaced. It does not rewrite provider output or inspect SDK persistence. See
[versions, commands, causal failures and limits](docs/maintenance/evidence/1246-claude-path-resolution.md).

## Claude Code executable setting

For changes to Settings, Claude Code Executable (`/settings/api/claude-executable`)
or to how a turn picks its executable, build and run
`scripts/e2e-claude-executable-setting.mjs` with `E2E_PROFILE_CLAUDE_DIR`
(read-only credentials) and optional `E2E_SYSTEM_CLAUDE`/`E2E_CUSTOM_CLAUDE`.
It starts the built Node server once and sends real turns on system, bundled
and custom, switching through the settings API without a restart, then switches
while a streaming turn is still answering. Require every exact receipt, procfs
attribution of each turn's Claude Code process to the chosen executable only,
matching `/health` and settings state, a 400 for an unusable custom path, the
in-flight turn finishing on its original executable, the next turn on the new
one, and zero residual processes. The turns carry no client headers, so this is
HTTP evidence for logic every adapter shares, not an OpenCode-flow proof. Render
the settings card at phone and desktop widths when it changes. See
[the evidence record](docs/maintenance/evidence/claude-executable-setting.md).

The actual OpenCode V1 arm runs the same assertions with
`E2E_CLIENT=opencode`, an absolute `E2E_OPENCODE_BIN`, the pinned
`E2E_OPENCODE_VERSION`, and an independently installed server scrub plugin at
`E2E_PLUGIN_PATH` (optionally assert `E2E_PLUGIN_VERSION`). It runs the tested
CLI's `setup --v1`, verifies the effective configuration contains exactly one
matching built plugin and provider relay, then checks valid plugin-generated
signed session/agent headers before forwarding to the SDK. It uses one actual
OpenCode server and saved session, requires completed assistant state through
OpenCode's public session API plus streamed `message_stop`, and joins every
client command, server and captured pipe. It does not manufacture client headers
or inspect private SDK transcripts. Both arms borrow only a private credential
snapshot, retain the account's native HOME, and leave the operator profile alone.
See [the corrected before/after proof and limits](docs/maintenance/evidence/claude-executable-selection-review-20261008.md).

## Antigravity catalogs above 128 client tools

For catalog-validation changes, run `scripts/e2e-antigravity-tool-catalog.mjs`
with actual OpenCode 1.18.30, official agy 1.5.27 and
`gemini-3.8-flash-high`. The recorded catalog evidence used macOS and agy 1.2.7. Two real stdio MCP servers must advertise 129 or 256
fixture tools to the client. Require the complete client catalog, a tail tool
beyond index 127, exactly one target invocation, a tool-only random receipt in
actual frontend output and the returned client tool result in the next request.
Both client MCP processes must exit, and backend shutdown must join. Preserve
invalid-name, duplicate-name and malformed-schema HTTP 400 controls beyond the
former limit. `E2E_EXPECT_TOOL_LIMIT=1` targets an unchanged baseline;
`E2E_SERVER_MODULE` selects a built baseline or independently installed package.
See [versioned proof and limits](docs/maintenance/evidence/1238-antigravity-tool-catalog.md).

## Browser account login (#792)

Run `bun scripts/e2e-profile-login-live.mjs`, open its loopback `/profiles`
page, and complete **Add a profile** with a real Claude account. Keep the
returned code in the page, never in command arguments, logs or the evidence
record. The harness uses isolated Meridian/session/credential directories
and intentionally starts the HTTP application without the host default
credential-refresh scheduler. After building, run `E2E_PROFILE_CLAUDE_DIR=<published directory>
E2E_PLUGIN_PATH=<independent installed scrub entrypoint> bun
scripts/e2e-profile-login-client.mjs` to verify the new account through an
actual headless client, then
re-authenticate that account from its card. A synthetic grant does not satisfy
this live gate.

Independent regressions require no live account:

- `bun scripts/e2e-profile-native-store.mjs`: synthetic-grant round trip through
  actual macOS Keychain or Linux credential-file storage; cleans its own item.
- Build `src/proxy/profileCli.ts` for Node, set `E2E_PROFILE_CLI_BUNDLE` to that
  bundle, then run `node scripts/e2e-profile-creation-concurrent.mjs`. Repeat
  with `E2E_PROFILE_RACE_MODE=same`. Two independent processes must preserve
  both distinct accounts, and only one may create a shared name.
- Build `src/proxy/tokenRefresh.ts` for Node, set
  `E2E_CREDENTIAL_STORE_BUNDLE` to that bundle, then run
  `node scripts/e2e-keychain-write-log.mjs`. The controlled failed command must
  report failure without logging its synthetic password arguments.
- `bun scripts/e2e-profile-login-page.mjs` serves the actual profile page with
  synthetic API replies for browser inspection, including valid IDs
  `__proto__` and `constructor`. `E2E_PAGE_ROOT` selects an older source tree
  for the before control. This fixture is not OAuth or live-model evidence.

Profile add/remove/rename writers now share `profiles.json.lock` and atomically
publish mode-0600 snapshots. An interrupted writer leaves its lock in place:
stop every writer before manually removing that specific lock. Never recover
it solely because it is old; an active slow writer still owns its snapshot.

For owned existing-account re-authentication through native Node ingress, build
first, then run `E2E_EXISTING_ROOT=<owned fixture> E2E_PROFILE_ID=<owned id>
E2E_PORT=<unused port> node scripts/e2e-profile-login-node-live.mjs`. Open its
Profiles page and authorize in the browser. Run the native-grant harness with
the same root/id and `E2E_GRANT_ACTION=capture` before authorization, then
`E2E_GRANT_ACTION=verify` afterward. The mode-0600 before control is private;
never attach it or OAuth URLs/codes. Require unchanged profile mapping, changed
native grants and future expiry, then the actual OpenCode client/resume gate.
`node scripts/e2e-profile-login-header-limit.mjs` separately exercises the
public factory with 20 KiB synthetic cookies and a refused 40 KiB control;
`E2E_EXPECT_HEADER_OVERFLOW=1 E2E_SERVER_MODULE=<baseline bundle>` repeats
the failure control. No grant/model call is involved in that header probe.

## Responsive contained/wide pages

For layout changes, run `bun scripts/e2e-page-layout-http.mjs` for actual
settings I/O, instance-key refusal, defaults/invalid/null-reset controls and
all main/standalone provider HTML stamping. Run
`bun scripts/e2e-page-layout-live.mjs` for the native browser with 14 owned
synthetic profiles; it explicitly isolates auth/native-store boundaries and
forbids model requests. Its `/fixture/frame?width=2560&path=/profiles` supplies
an exact CSS viewport when outer preview resizing is unavailable. Select wide
and evaluate `scripts/e2e-page-layout-browser.js` in that frame for actual
reorder/search/anchor/switch HTTP flows. Test home/Profiles at 375/1280/1920/2560
and retain a contained comparison. Phone controls use
`e2e-mobile-header-pricing-tiles.mjs` with an unchanged E2E_BASELINE_ROOT and
its browser probe at 320/375/414/768/1280; require intact warnings/updates,
uncut pricing values, no new overflow, reversible provenance fitting and
unchanged desktop geometry. These UI gates do not require SDK/model generation.

## Identical transcript locator publication (#1303)

Run `bun scripts/e2e-session-locator-noop.ts` with actual Bun 1.4.2 on Linux
`/dev/shm` tmpfs. The script invokes the production session store with synthetic
metadata only, without model, SDK, HTTP or credential calls. Use the pinned,
network-disabled Docker command and owned machine-id from
[the native before/after proof](docs/maintenance/evidence/1303-transcript-locator-noop.md).
At 100 and 900 retained sessions, five identical attachments must return the
existing generation and preserve bytes plus inode/mtime/ctime, with zero store
replacement payload. Twenty genuine mutations must still publish in each
fixture. Copy the identical harness into an exact unchanged-main archive to
reproduce the failing assertion; retain both measured arms, not merely a green
exit. Run the ordinary/priority/locking/mutation-loop-lag suites and full local
gates too. This does not change genuine-mutation write volume, eliminate lock
maintenance, measure SSD writes or approve the held storage migration.

## Proposed SQLite migration retirement review

For #1243, use `scripts/e2e-session-store-retirement-review.mjs` with explicit
E2E_STORE_DATABASE_MODULE and exact E2E_SOURCE_SHA for the reviewed source.
Default mode asserts that an older writer's unimported atomic replacement
stays active. E2E_EXPECT_RETIREMENT_RACE=1 records the defective source control
as REPRODUCED_UNSAFE_RETIREMENT; its zero exit is not acceptance of a fix.
See docs/maintenance/evidence/1243-migration-retirement-review.md for the real
filesystem boundary and outstanding migration/parent gates.

## Profile credential metadata isolation

Run `bun scripts/e2e-profile-credential-isolation.mjs` for actual HTTP + CLI
auth-status + owned native Keychain/file data, with SDK/model requests fenced.
`E2E_SOURCE_ROOT=<unchanged tree> E2E_SOURCE_SHA=<exact head>
E2E_EXPECT_METADATA_LEAK=1` repeats the defective native-metadata control.
API profiles must make zero stored-OAuth metadata reads and stay governed by
their own auth status. A synthetic API key recognition is not inference-key
validation. The separately isolated HTTP regression file checks supplied setup
tokens and preserves stored subscription plan, renewal and missing-token rules.
See [bounded proof](docs/maintenance/evidence/1257-profile-credential-isolation.md).

# Packaged SQLite bookkeeping gate

Bookkeeping uses the runtime's built-in SQLite, and qualification requires the
upstream WAL-reset fix on every writer/checkpointer. Record the actual engine
version/source ID alongside Node/Bun and platform. Node 22.22.3 exposes SQLite
3.51.3; the installed package gates must use a qualified runtime. Unpatched
engines must refuse before a persistent native main/guard open, without fallback.

The Linux unit-test job pins Bun 1.4.3 (SQLite 3.53.4). Bun 1.3.11 embeds
SQLite 3.51.2 on Linux and must fail this gate. A custom library cannot replace
Linux Bun's statically linked engine; macOS selection below is platform specific.

On macOS, Bun normally loads Apple's SQLite. For source/unit checks on a host
whose OS library is older, explicitly select an installed patched shared library:
`MERIDIAN_TEST_SQLITE_LIBRARY=/absolute/path/to/patched/libsqlite3.dylib npm test`.
The test-only preload uses Bun's public `Database.setCustomSQLite()` before any
test database and passes the selection to owned Bun test actors. Record the
library hash and actual source ID. Product code never selects a global library;
stock Node package tests independently exercise its bundled engine. The custom
test selection is not proof that the host's default Bun engine is qualified.

For a SQLite candidate, build and pack the final tree, then install both artifacts
through the canonical smoke (Node 22):

```sh
npm run build
npm pack --json
node scripts/e2e-session-bookkeeping-packaged.mjs \
  --package ./rynfar-meridian-<candidate>.tgz \
  --baseline-package /path/to/independently-built-json-baseline.tgz
node scripts/e2e-libsql-package.mjs ./rynfar-meridian-<candidate>.tgz
```

The bookkeeping smoke imports no `src/` modules: independently installed packages
serve seeded context usage over HTTP, two Node processes share one SQLite
directory, live owners refuse export, one owner's close preserves the other,
restart retains mappings, explicit export restores a JSON baseline read, and a
fresh directory initializes without migration. The baseline tarball is explicit
because registry 1.78.0 has the known bundled-libsql import defect; a failed old
import is not a successful rollback test.

The smoke uses an explicit nonsecret API profile pointed at loopback, plus a
private native config directory. This makes the health assertions independent
of an operator login; an unauthenticated Claude profile correctly reports 503
even when storage works. No model request is made. Normal stop and failure
cleanup join each original child exit/close and both captured pipes before
removing the temporary package installs and state. Missing custody fails the
gate and retains that fixture for diagnosis.

This gate exercises storage and server integration, **not** real model/SDK turns.
It does not replace the affected-flow chain/parallel, stream/non-stream, resume,
Linux admission or deletion-child platform scenarios in this guide. Run the same final
package smoke on Linux before claiming Linux delivery. Node/OS/architecture,
artifact digests, baseline identity and exit codes belong in the durable evidence.

The old-writer compatibility suite also accepts an optional pre-SQLite package:
`BOOKKEEPING_COMPAT_TARBALL=/path/to/package.tgz bun test src/__tests__/bookkeeping-old-artifacts.test.ts`.
It supplements the published baseline with the same writer/gate assertions;
an unavailable optional artifact is reported explicitly, not counted as a pass.

## Home Manager service environment rendering

For the opt-in `unsetEnvironment` configuration, run native Nix with the existing
lock: `nix build --no-link --no-update-lock-file .#checks.x86_64-linux.home`.
This uses the real locked Home Manager renderer and asserts default omission,
repeated removal directives, explicit config/login directories, disabled-service
omission and invalid-name rejection. The check is Linux-only: verify the Darwin
check set with `nix eval --no-update-lock-file --json .#checks.aarch64-darwin
--apply 'checks: builtins.attrNames checks'` and require an empty array.
[Before/after proof and platform limits](docs/maintenance/evidence/home-manager-isolation-1305.md)
retain the native failed-before missing-service assertion and the corrected build.
No model/credential flow is implicated by this generated-unit-only change.


## Haiku 5.5 release gate

The [bounded preparation/evidence](docs/maintenance/evidence/haiku55-support.md)
separates native wire compatibility from actual model/client acceptance.

`bun scripts/e2e-haiku55-native-compat.mjs` runs actual CLI/SDK under a localhost-only
macOS sandbox, using production option/pin helpers and scripted Anthropic replies.
Set `E2E_MERIDIAN_ROOT` for the exact before tree and `E2E_NATIVE_BIN` for the same
qualified CLI. It proves default/legacy pins, native adaptive conversion, pre-spawn
refusal of unsupported explicit controls, public materialization and physical joins.
**Not a real model, production HTTP or coding-client acceptance gate.**

The actual gate requires native Node (not Bun) and an authorized private, supported
access-only profile. Never include the profile in artifacts:

```sh
E2E_ALLOW_LIVE_MODEL=1 E2E_LIVE_PROFILE_FILE=/private/owned-profile.json \
E2E_PI_PACKAGE=/absolute/actual/pi-package E2E_NATIVE_BIN=/absolute/qualified/claude \
E2E_MERIDIAN_ROOT=/absolute/built-or-fresh-installed-package \
node scripts/e2e-haiku55-pi-live.mjs
```

Require actual Pi read execution and model receipt read-back, HTTP catalog/pin data,
public SDK history naming Haiku 5.5 (not a client-model echo), and original production
SDK gate plus both pipe closures. Preserve fixtures/grants when custody is unknown.
The corrected Node harness now qualifies the recorded Darwin ARM64 / Node 24.20.0 /
Pi 1.1.0 / CLI 2.1.296 / SDK 0.2.141 tuple through both source-built and independently
npm-pack-installed Meridian. Its documented Pi/profile headers, one real owned
read, exact receipt, two HTTP 200s, per-session native Haiku 5.5 history and all
original process/both-pipe joins are in [the actual-flow record](docs/maintenance/evidence/haiku55-live-20261011/README.md).
The earlier Bun refusal/vacuous cleanup and missing-header Node run remain negative;
new success does not clear their historical custody. Do not retry a blocked
account, change accounts, refresh owner credentials or enable paid usage without
authorization. Repeat the successful flow from the published registry artifact
before claiming a completed release. Nix Linux installed-native credentialless
qualification is separate. The macOS Nix build now runs the same installed HTTP,
SDK/native, thinking/pin and cleanup assertions through
`scripts/e2e-haiku55-nix-darwin.sh`, on a disposable credentialless runner with isolated config and a dummy
loopback API profile. macOS sandbox-exec prevents production setuid `/bin/ps`
identity probes, so this platform does not claim an OS-wide network fence. CI uploads `haiku55-nix-darwin-runtime`; require its actual passing
report before claiming the macOS runtime gap is closed. This scripted API gate
proves installed compatibility, not real provider inference. To reproduce after
`nix build .#meridian`, set `E2E_NIX_OUT` to the resolved `result` path and
`E2E_OUTPUT_DIR` to a fresh absolute directory, then run the shell harness.

## Credentialless telemetry contention (#1328)

`scripts/e2e-telemetry-busy.mjs` runs the actual CLI/SDK denial path with isolated state in a Linux namespace containing only loopback. Supply a valid task-owned machine-id, locked dependencies, Node 22.22.3 and Bun 1.3.11. It refuses non-loopback networking. Run `bun scripts/e2e-telemetry-busy.mjs "$PWD" /evidence`; retain its JSON and child logs. Both ordinary requests must yield 401 and produce two rows. During six further 401 requests a real second process holds SQLite writes for 400 ms with 100 ms gaps. Require six new rows after holder release and joined server shutdown. The unchanged main baseline loses rows; the correction preserves six. Source and escrow hashes, failed controls and scope are in [the durable review](docs/maintenance/evidence/1328-telemetry-busy.md).

This verifies transient contention for error-request storage without outbound model access. It does not assert successful-model or actual OpenCode-client behavior, physical-host latency, or lossless writes during held/starving locks. The 1,000 ms synchronous wait applies to each write, including diagnostic logs, and can add across writes while blocking the event loop.

## Historical image read-back amplification (#1310)

`node scripts/e2e-pi-historical-image-dedup.mjs` runs actual Pi sessions against
an installed package. It requires `E2E_ALLOW_LIVE_MODEL=1`, a private access-only
`E2E_LIVE_PROFILE_FILE`, absolute `E2E_PI_PACKAGE`, `E2E_NATIVE_BIN`,
`E2E_MERIDIAN_ROOT`, and the independently installed Pi scrub `E2E_PLUGIN_PATH`
(with optional `E2E_SCRUB_VERSION`). Missing prerequisites fail before inference.
Use the same gate with `E2E_EXPECT=baseline` to require duplication on the second
fresh replay, and the default candidate mode for three cycles plus current media.

The actual Pi read tool returns an owned same-byte image; client history from that
real read is loaded through Pi's public SessionManager into a fresh session.
Supported SDK history must contain one historical image per replay, unchanged
current-image media, and exact Opus 5.5 model metadata. This qualifies read-back
feedback without exploring private SDK attachment files. The model's prose is not
an assertion. Retain before/after reports and join original processes/pipes before
deleting temporary grants. This gate supplements E41 and E65; it does not claim
the reporter's unspecified Pi/model/OS environment or a release is verified.

## Native Sonnet context past 200k (#1212)

`scripts/e2e-sonnet-native-context.mjs` runs actual OpenCode 2.0.16 with the
installed Meridian V2 plugin against a built Meridian and real Sonnet 5.5. It
needs `E2E_OPENCODE_BIN`, the independently installed OpenCode scrub as
`E2E_PLUGIN_PATH`, and `E2E_MERIDIAN_ROOT` pointing at a tree with `dist/`.

Two attached archives grow one conversation past 200k tokens. The proxy is then
replaced by a fresh one with an empty session store, so the third turn is a full
replay. The client config carries no window for the model, so it can only come
from the plugin's discovery of `/v1/models`. Run it against unchanged `main` and against
the change: `main` must fail the advertised-window check and either compact in
the client or trim the replay, while the change passes every check, including
more than 200k input tokens reaching the model on the replayed turn.

Assertions are on requests, headers, the diagnostic log and token counts, never
on the model's wording. One run costs roughly 700k Sonnet input tokens.
`E2E_FILL_CHARS` set small rehearses the wiring cheaply; the token check then
cannot pass. This gate covers the OpenCode V2 catalog and replay paths for the
canonical Sonnet pin. It does not cover Sonnet 4.x `sonnet[1m]` billing or other
clients.

## Per-call tool results on `/v1/responses` (#1201)

`bun scripts/e2e-responses-per-call-results.mjs` asks a real model for two tool
calls in one response, then answers the batch three ways on separate
conversations: grouped (control), one call/output pair per call, and per call
with an output missing. The control and the per-call order must resume the
checkpoint; the incomplete history must not. Unchanged `main` before #1201 fails
the per-call check. Assertions are on the resume flag and HTTP status only. Run
before releases touching the passthrough checkpoint matcher.

## Digest turn on a lifted passthrough budget (#1367)

`bun scripts/e2e-deferred-digest-turn.mjs [--stream]` drives the real SDK and
CLI through `startProxyServer` with an `api` profile pointed at a local fixture,
so no subscription or model is involved. The request carries one `defer_loading`
tool, which lifts the one-turn cap to 4. The fixture answers the first model
request with a client `tool_use` and any later one with text; each kind of
request reports its own digit of input usage.

It asserts that the client receives exactly the forwarded `tool_use` with
`stop_reason: "tool_use"`, that the CLI sends no model request after the
forwarded batch, that neither the response nor `/telemetry/requests` counts a
digest turn, and that the follow-up resumes the same SDK session at the tool
checkpoint with the client's real `tool_result` and without the denial. Run it
before any release touching `maxTurns`, the PreToolUse deny hook, or the
early-stop checkpoint. It does not exercise ToolSearch discovery itself, and it
proves the CLI's turn accounting, not a live model's behaviour.

### Live digest-turn gate (#1370)

`bun scripts/e2e-deferred-digest-turn-live.mjs` is the same hand-off against
the real subscription and a real model (`E2E_MODEL`, default
`claude-opus-5-5`). It counts model requests from the distinct message ids the
SDK reports. Per transport it runs a control with one ordinary tool, which must
cost one model request on any build, and a hand-off with a `defer_loading`
tool, which must also cost one. The deferred hand-off is then answered with a
tool result holding a fresh nonce: the follow-up must resume the same SDK
session at its checkpoint and return the nonce. `--expect-digest` inverts the
deferred count for a build without the fix. Unchanged `main` before #1370 made
three model requests per deferred hand-off. Costs a few cents of real tokens.

## ToolSearch under the client prefix

`bun scripts/e2e-prefixed-toolsearch.mjs [--stream]` drives the real SDK and
CLI through `startProxyServer` with an `api` profile pointed at a local fixture,
so no subscription or model is involved. The request defers one tool. The
fixture model first calls the search tool under the client prefix
(`mcp__oc__ToolSearch`), as a live Haiku 5.5 did through Pi; after the CLI
refuses that name it calls the real `ToolSearch`, then the loaded tool.

It asserts that the client receives exactly the loaded tool's call with
`stop_reason: "tool_use"` and no `ToolSearch` call under any name, and that the
model reached the real search and the tool inside one client round. Before the
fix the client received a `ToolSearch` call that it never declared. Run it
before any release touching the passthrough tool filters, the early-stop
tracker, or deferred-tool registration.

## Antigravity prompt byte budget (#1382)

`node scripts/e2e-antigravity-prompt-limit.mjs <dist/server.js> <pi cli.js> <official agy> <report.json> <label>`
runs actual Pi in RPC mode against a built Meridian and official `agy`
(`gemini-3.8-flash-low`). Turn 1 reads six 40 KB files with Pi's `read` tool
so the conversation exceeds `agy`'s ~192,000-byte single-step input cap. After
the live `agy` process expires (`idleConversationMs: 3000`), Turn 2 asks
without tools for the code at the end of the newest file, the code at the top of
the oldest file, and a nonce from the question.

Run once against an unbudgeted baseline (which sends ~249 KB in the replayed step
and reports `NEWEST_TURN_LOST`) and once against the candidate (which shrinks
the oldest tool results first to ~170 KB and reports `NEWEST_TURN_DELIVERED`
with `newestTail: true`, `oldestHead: true`, `nonce: true`, and `toolCalls: 0`).


## Maintained actual-client profile history probe

The [E85 client history harness](docs/maintenance/evidence/e85-client-history-harness.md)
checks keyed return, a separate actual OpenCode rewind and keyless Pi with
retained profile mappings and exact native namespaces. Its scripted upstream
preflight does not replace the actual-model acceptance required by #1401.

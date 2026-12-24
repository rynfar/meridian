---
id: proxy-core
type: module-design
status: active
title: Proxy core (HTTP orchestration and Claude request path)
parent: architecture
depends-on: [adapters, session, profiles-routing, plugins, antigravity-backend, chatgpt-backend, telemetry-ui]
references: [api-contract]
---

## Responsibility

The server and the default Claude request path:

- `server.ts` — owns the public listener and route registration (it mounts the
  Hono sub-app built in `telemetry/routes.ts`; adapters and `auth` use Hono's
  `Context` type only), backend selection
  (`claude` / `antigravity` / `combined`), request orchestration, SSE
  streaming, health/readiness, settings and operator routes;
- the Claude turn: SDK query options (`query.ts`), model mapping (`models.ts`),
  content normalization and sanitizing, passthrough tool forwarding, replay
  rendering, structured output, idle/stall guards;
- admission and lifecycle: concurrency semaphore, generation admission and the
  `/drain` hold, per-request abort, `sessionTree.ts` subtree cancellation,
  shutdown drain, upstream reachability;
- errors and throttling (`errors.ts`, `retryAfter.ts`, `sseFailureSniff.ts`);
- protocol translation (`openai.ts`, `openaiResponses.ts`) and build
  provenance / update check (`build*.ts`, `updateCheck.ts`, and
  `pluginUpdateCheck.ts` for loaded plugins' npm packages in the same opt-in
  pass — see [`plugins`](plugins/SPEC.md));
- process-level services beside it: settings/config (`src/settings.ts`,
  `src/configDir.ts`, `src/headerSettings.ts`, `src/sameOrigin.ts`), logging,
  MCP tool definitions (`src/mcpTools.ts`) and opt-in crash reporting
  (`src/errorReporting/`, off without a DSN and never changes whether the
  process dies).

## Boundary

- `server.ts` **orchestrates**; route handlers stay thin and delegate to
  extracted modules. New pure logic becomes a new leaf module with unit tests.
- Leaf modules (`errors`, `retryAfter`, `toolChanges`, `toolInputJson`, `toolResultLimits`, `compactionNote`, `models`, `tools`,
  `messages`, `profiles`, `profileCli`, `buildInfo`, `updateCheck`,
  `pluginUpdateCheck`, `sseFailureSniff`) never import `server.ts`, `session/` or `adapter.ts`;
  `buildInfo`, `retryAfter`, `toolChanges`, `toolInputJson`, `toolResultLimits`, `compactionNote` are additionally pure.
- `query.ts` builds SDK options **through the adapter interface**, never from
  tool constants directly.
- No `as any`, `@ts-ignore`, `@ts-expect-error` or empty catch blocks.

The full file-level rules, throttling and cancellation contracts are in
[`architecture`](../../ARCHITECTURE.md) → *Dependency Rules*, *Throttling
Contract*, *Cancellation Contract*; public routes and headers are in
[`api-contract`](../../.agents/references/api-contract.md).

## Decisions

- **Advertise Opus and Sonnet 5.6 as explicit native 1M models.** Both are
  subject to the existing context opt-out; bare `opus` and `sonnet` aliases
  stay on 5.5. Both `server.ts` and `buildQueryOptions` share
  `thinkingCompatibilityError` in `haikuCompatibility.ts`, rejecting disabled or
  manual thinking before SDK dispatch for these adaptive-only models rather than
  silently changing the requested behaviour. Sonnet 5.6 list pricing uses its
  0.05× cache read rate ($0.10/MTok) instead of Sonnet 5.5's 0.10× rate.

- **Build provenance reads never refresh the checkout's Git index on disk.** Git status still detects staged and working-tree changes, but a killed provenance reader cannot leave an optional index lock behind for other Git operations.

- **Checkpoint resumes retain a single trailing tool reminder.** Claude Code,
  Oh My Pi, OpenCode, and LiteLLM can send a final text `system` message after
  tool results. With a validated history prefix and one echo of the exact
  pending tool IDs, the SDK receives the results followed by the reminder as
  ordinary user text. Changed history or an incomplete batch still requires
  fresh replay.

- **Streaming failure events describe unrecovered turns.** After SDK error
  classification, a usable captured/uncaptured tool handoff or capped-turn
  truncation logs `upstream.completed` with the normal streaming fields plus
  `sdkTermination` and `recovery` (`tool_use`, `tool_use_uncaptured`, or
  `max_tokens`), not `upstream.failed` / `proxy.anthropic.error`. Other exits,
  including failed recovery publication, retain both failure events exactly
  once with their original classification and stderr. This changes no recovery,
  telemetry, idle-streak or wire behavior. See
  [exit audit and live log evidence](../../docs/maintenance/PASSTHROUGH_HANDOFF_LOGGING.md).

- **CLI-rejected unparseable tool JSON under `maxTurns=1` surfaces a retryable
  502 `api_error` without leaking the turn-cap string.** When a single-turn
  passthrough query fails with `max_turns` and zero captured calls, and every
  tool call was explicitly rejected by CLI dispatch (matched by exact ID and
  resolved name, at least one with `InputValidationError: … could not be parsed
  as JSON`), Meridian keeps the error path (preserving the #552 invariant that
  an already-streamed broken `tool_use` block is never authorized as `tool_use`
  or masked behind `max_tokens`), keeps the `uncaptured_veto=incomplete_json`
  diagnostic on streaming turns (refusing `unclosed`/`unforwarded` blocks), and
  abandons any unpublished fork so the prior session mapping stays intact.
  When the error would otherwise fall through to the default 500 `api_error`,
  both streaming and non-streaming replace the raw `Reached maximum number of
  turns (1)` error and subprocess stderr with a retryable 502 `api_error`
  naming the rejected tool(s). Global auth, billing, rate-limit,
  context-overflow, and CLI-version classifications retain precedence, and
  `MERIDIAN_PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY=0` keeps the kill-switch
  behavior unchanged.

- **Externally stopped Claude Code processes are transient.** SDK exits 143
  (SIGTERM) and 137 (SIGKILL), including the SDK's null-code `terminated by
  signal SIGTERM/SIGKILL` form, return 503 `api_error` with “Service temporarily
  unavailable” and retry advice, not login advice. A null-code signal name
  comes only from the SDK text before `Subprocess stderr:`, never quoted stderr.
  Earlier global auth, entitlement, quota and request-error classification
  keeps precedence. This
  does not enable account failover (only quota/billing classes do that).
  Shutdown still drains admitted work before its deadline; deadline expiry
  force-closes sockets rather than promising delivery of an SSE error. See
  [signal/drain evidence](../../docs/maintenance/SIGNAL_EXIT_TRANSIENT.md).

- **OpenAI Responses (`/v1/responses`) for Codex** is pure translation
  forwarded in-process to `/v1/messages`, reusing auth, model mapping, sessions
  and the tool loop.
  - The Claude translation path rejects malformed JSON before forwarding. It matches the Messages 400 status, `invalid_request_error` type and `Request body must be valid JSON` message, but uses the OpenAI `{"error":{"type":...,"message":...,"code":null}}` envelope.
    Bodies must be JSON objects. A non-null `input` must be a string or array,
    and a non-null `tools` field must be an array. Shape errors use the same
    400 envelope and are rejected before SDK dispatch.
  - Only developer messages **before** the conversation starts fold into
    `system`; later ones stay in history, because rewriting `system` invalidated
    the whole prompt cache (observed 14/14 collapses).
  - Incoming reasoning items are dropped; when reasoning is requested an empty
    placeholder reasoning item is emitted, because Codex 0.144 hangs without
    one. Cross-turn thinking comes from SDK session resume, one session per
    Codex thread: turn metadata comes from the `x-codex-turn-metadata` header,
    else the body's `client_metadata`; the key is its `thread_id`, else
    `prompt_cache_key`. Spawned subagent threads (which inherit the parent's
    `prompt_cache_key`) and side requests such as `compact` or `title` get
    keys of their own, because keying them on the thread alone made them
    rewrite the live conversation's session.
  - A mid-stream upstream error emits `response.failed` so Codex does not hang.
  - Codex is a tool-driving client, so this path always runs in passthrough.
- **OpenAI Chat Completions:** unkeyed clients get prior turns packed into one
  history block (full history every turn would otherwise read as undo or
  divergence); clients with a recognized session key keep real history so
  lineage can resume.
  - Malformed JSON and non-object bodies receive HTTP 400 before translation
    or SDK dispatch. The route uses its existing Anthropic-shaped
    `invalid_request_error` envelope for these input errors.
  - Content parts map to Claude blocks: `text` and assistant `refusal` to
    text, data-URL `image_url` to image, a base64 PDF data URL in `file` to
    document, through the same `parseDataUrlImage` / `parseDataUrlPdf` the
    Responses adapter uses. In user, assistant and tool messages a part that
    cannot be delivered (remote image URL, `file_id`, another file type,
    `input_audio`, an unknown type) becomes a bracketed omission note, never a
    silent drop (#1482): a dropped part let the request succeed while Claude
    never saw the input and nothing said so. System messages are flattened to
    text. Packed history renders an earlier turn's images and documents as
    `[Image attached]` / `[Document attached]`, so unkeyed, only the latest
    turn's media reaches the model (media nested in a packed tool result is
    still dropped).
  - `tool_choice` maps to Anthropic's shape only when translated `tools` is
    non-empty (#1666): `"auto"` → `{ type: "auto" }`, `"required"` →
    `{ type: "any" }`, and `{ type: "function", function: { name } }`
    (non-empty string name) → `{ type: "tool", name }` (enabling
    forced-single-tool capture on `/v1/messages`). `"none"`, unknown or
    malformed values, and requests without tools leave `tool_choice` unset.
  - Packed requests neither look up nor publish a fingerprint mapping. Their
    translated first user message can be the latest turn shared by otherwise
    unrelated conversations. An echoed tool-call ID still derives a key for
    later rounds that preserve full history.
- **Explicit Claude versions disable refusal model switching.** The existing
  per-request family pin also sets `CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK=1`
  for recognized versioned Claude IDs. Native refusal fallback can otherwise
  change the model after initial alias resolution. Bare aliases keep their
  inherited behavior. Refusals and same-model refusal retries are unchanged;
  an independently configured SDK `fallbackModel` remains outside this switch.
- **Per-model 1M override.** `[1m]` stays the default for Opus and Fable;
  `MERIDIAN_OPUS_MODEL=opus` / `MERIDIAN_FABLE_MODEL=fable` opt a tier out
  (Mythos follows Fable). Values are normalized; an unrecognized value warns
  once and keeps the default, because with Extra Usage enabled a silent 1M
  choice is silently billed. A generic multi-tier switch was rejected.
- **Mid-conversation tool changes (`toolChanges.ts`, beta
  `inline-tools-2026-09-15`).** Only `role: "system"` array entries are
  inspected, without mutating `body.tools` or `body.messages` (so lineage and
  SDK UUID mappings stay intact). Valid `tool_addition` blocks require
  `tool: { type: "tool_definition", definition }` with a trimmed non-empty
  `name`, optional string `description`, and `input_schema` object with
  `type: "object"` (optional record `properties` and string-array `required`).
  Valid `tool_removal` blocks require `tool: { type: "tool_reference", name }`
  with a trimmed non-empty `name`; malformed wrappers and blocks in
  `user`/`assistant` messages are ignored without changing the tool list.
  `server.ts` folds changes **after** `sessionToolCache` recovery/inheritance
  restoration so removing every tool on a continued session clears the set
  without resurrecting cached tools, and omitting `tools` with a
  `tool_addition` preserves cached tools and folds the addition on top.
- **Passthrough tool sets are shared by content, never by lifetime.** Sessions
  sending identical tools share one built definition set (#1410) and one raw
  tool list (#1444), found through process-wide indexes keyed by a digest of
  the exact bytes (tool, key and schema property order included) and held by
  `WeakRef`: an index never keeps anything alive, so the session caches alone
  bound memory. Measured with a 230-tool OpenCode list in isolated harnesses
  (not whole-server memory): built sets from about 20 MiB per session to one
  shared set; the remaining per-session heap from about 1 MiB to about 80 KiB. Shared values are read-only; each query still
  builds its own MCP server from them.
- **A client that defers tools is never auto-deferred; one that also brings
  its own `ToolSearch` gets the only search path.** The session pin holds the
  auto-defer answer (#861), so a threshold crossing cannot flip the tool
  block, `ENABLE_TOOL_SEARCH` or `maxTurns` mid-session. With a client
  `ToolSearch` (Claude Code): eager tools stay registered, a deferred tool
  joins them eagerly once referenced, unreferenced ones stay unregistered,
  Meridian adds no inner ToolSearch, `tool_reference` blocks reach the model
  as text naming the registered tool (a copied client name is undispatchable,
  #1107), and each discovery re-primes the prompt cache by changing the
  registered set. Other client-deferral keeps the inner ToolSearch and maps
  `tool_reference` names to the registered names at a checkpoint.
- **A search call under the client prefix is the SDK's when Meridian owns the
  search.** The deferred-tools note lists `mcp__oc__*` names, and a model can
  call `mcp__oc__ToolSearch`. With deferred tools and no client tool behind
  that name, it is filtered like the bare `ToolSearch` and never arms the
  early-stop tracker, so the CLI's refusal stays inside the SDK and the model
  retries with the real search. Known limit, the same as for the bare name: a
  turn whose budget runs out on repeated refusals ends as a max-turns error.
- **JSON passthrough groups assistant fragments by model-response identity.**
  One response can arrive as separate SDK assistant fragments for parallel
  calls. Counting fragments as turns dropped later CLI-refused calls: those
  calls never reached the PreToolUse hook, so the captured-call merge could
  not restore them. Once a fragment adds a `tool_use` to the JSON response,
  accept later content and stop reasons only when their nonempty Anthropic
  `message.id` matches that first tool-bearing response. Missing, empty or
  different IDs fail closed for the entire later fragment, including text,
  thinking and new calls. Tracker growth, settlement, its kill switch and SDK
  fragment UUIDs do not prove response membership.
  - The client assistant UUID follows the same response once a client-forwarded
    call is visible, including clearing it for an accepted UUID-less fragment.
    Internal tools such as `StructuredOutput` do not freeze this map: a schema
    retry must still record the successful attempt's UUID.
  - Same-response refused batches preserve IDs, inputs and order, matching SSE.
    Hidden digest content, stop reasons and UUIDs stay internal. This changes
    neither SSE delivery, checkpoint eligibility nor max-turns error recovery.
    HTTP regressions are in `passthrough-early-stop-integration.test.ts`.
  - When `tool_choice` forces a single tool (`type: "tool"` or
    `disable_parallel_tool_use: true`), the JSON merge caps the response to
    the first non-dropped `tool_use` block even when overflow calls skipped
    the PreToolUse hook (such as CLI-refused parallel calls), removes any
    dropped IDs from `capturedToolUses`, and marks the turn as a
    forced-single overflow so its diverging SDK transcript is not stored for
    resume. Omitted captured `tool_use` blocks are inserted at their
    first-seen causal position (`content_block_start`, `PreToolUse` capture,
    or assistant fragment arrival) relative to existing `tool_use` blocks
    rather than appended at the tail, so a later refused call present in
    `contentBlocks` cannot displace an earlier omitted captured call.
- **Transcript retention is opt-in and delegated to Claude Code (#1261,
  owner decision 2026-10-27).** Meridian's empty `settingSources` (#490/#634)
  also skips Claude Code's retention cleanup, so transcripts Meridian's own GC
  no longer tracks accumulate. `MERIDIAN_TRANSCRIPT_RETENTION_DAYS` /
  `transcriptRetentionDays` (1-3650; env `0` pins off) pass `cleanupPeriodDays`
  as a flag setting to request children; unset passes nothing, so an
  unconfigured instance sends exactly what it did before. `0` is never sent:
  Claude Code validates the key as a positive integer and older versions read
  `0` as "write no transcripts".
  - *Why opt-in:* the cleanup deletes every file of its kind older than the
    period in the whole config directory (file history, plans, tasks, uploads,
    shell snapshots, debug logs, backups…), by mtime only. That is a
    data-deletion choice for the operator.
  - *Transcripts Meridian still needs survive it.* Before a child whose
    cleanup is due (`.last-cleanup` a day old) starts, every transcript the
    session store maps or a request has pinned in that root, and that the
    cleanup could reach, gets a current mtime, its sidecar directory included
    (`transcriptSweep.ts` → `protectPinnedTranscripts`). Files are found by
    session id under `projects/`; roots are compared after resolving
    symlinks. If any pinned file cannot be read or touched (other than being
    gone), the request child runs without a period and the idle sweep skips
    the root, so the cleanup never runs unprotected. Cost: one walk of
    `projects/` per root per day, at most once an hour.
  - *Idle sweep* (`transcriptSweep.ts`, only where retention is on). The
    cleanup runs only inside a CLI process, so a root that serves no requests,
    or only requests shorter than ~5 s, is never cleaned. Every three hours
    (`MERIDIAN_TRANSCRIPT_SWEEP_INTERVAL_MS`, `0` off) Meridian starts one
    promptless, network-less CLI process per due root, one root at a time, and
    stops it once `.last-cleanup` advances (10-minute cap). Its custody:
    - the child runs on the same gated path as a request (SDK process gate,
      close-and-join) without the stall guard or reachability tracking, and
      takes only a free SDK permit that leaves one for a client turn;
    - the permit is released only once the exact process is joined; a child
      that outlives the join budget keeps it until it does exit;
    - `close()` stops the child before draining and joins it before the
      backend closes, so it never succeeds with the child alive (past the
      shutdown deadline it rejects with ownership retained);
    - the root is reserved before its login is read and kept until the join;
      request admission refuses the reservation while a request runs there and
      preempts it when one arrives, so the child is stopped, never started;
    - every outbound connection goes to a loopback proxy that refuses it, a
      login due for refresh within 30 minutes is skipped, and
      `MERIDIAN_CREDENTIALS_READONLY` starts nothing;
    - an instance under `MERIDIAN_FOLLOW_ACTIVE` sweeps nothing: it shares
      the followed instance's directories, whose pins live in that store;
    - the stored login is compared before and after; a login that is usable
      and expires no earlier afterwards was renewed elsewhere (the child has
      no network) and is logged, any other change stops the sweep until
      restart.
    The sweep is internal: neither `ProxyServer` nor `ProxyInstance` carries
    it (`proxy-server-no-transcript-sweep` test); `startProxyServer` finds it
    in a module-level `WeakMap`, so embedders using `createProxyServer().app`
    get none.
  - Settings writes are same-origin only (`transcriptRetentionSettings.ts`).
- **`max_tokens` is not enforced by default:** the Agent SDK exposes no output
  cap, and the CLI's cap counts thinking plus text, so an answer-sized cap can
  leave no room for an answer. `MERIDIAN_ENFORCE_MAX_TOKENS=1` honors it exactly.
- **Per-request cache lifetime** (`cacheTtl.ts`, #1618).
  On the three Claude generation routes, `x-meridian-cache-ttl: 5m` sets
  `FORCE_PROMPT_CACHING_5M=1` on that request's Claude Code subprocess.
  Auxiliary requests retain their existing pin, except a side-call fork over
  a conversation whose durable mapping was last used more than an hour ago
  (`PROMPT_CACHE_TTL_MS`, logged `auxiliary=fork:cold`).
  - *Cold fork.* Such a fork finds the conversation's one-hour cache expired
    and writes the whole history. Written at five minutes, that entry did not
    serve the conversation's next turn, which looks it up at the one-hour
    tier and wrote the history again (2026-12-02, `opus[1m]` on Max: 33k
    rewritten; evidence `omp-cold-fork-cache-tier-20261202`). At the CLI's
    default tier the next turn reads it. A warm fork writes only its own
    tail, which no later turn reads, so it keeps the cheaper pin. The age is
    the durable mapping's `lastUsedAt`, which only a published turn moves:
    further side calls before the next turn, or a conversation a keepalive
    kept warm, also count as cold and write their small tail at the default
    tier. The pin is dropped only once the fork is certain to resume; a fork
    turned into a fresh replay, before or after the SDK starts, keeps it.
  - Interactive and short-lived batch callers can share a Claude profile
    while choosing the cache write tier that fits each workload. The
    override follows the request through translation and profile failover.
  - The token `5m` is case-insensitive. Surrounding whitespace is ignored.
    Absent or blank uses the CLI default. Other values get a 400 before
    generation.
  - Existing entries retain their lifetime. A turn that makes a five-minute
    write stops keepalive tracking for its session.
- **Prompt-cache keepalive** (#1193, contributed by @XInTheDark, redesigned
  with the owner 2026-10-26; `cacheKeepalive.ts` schedules, pure;
  `cacheKeepaliveRunner.ts` sends one beat).
  - *Measured TTL.* On the owner's Max account through the Agent SDK, turn 1
    wrote 42,663 tokens to the one-hour tier (`ephemeral_1h_input_tokens`,
    `ephemeral_5m_input_tokens: 0`) and turn 2, after 7 idle minutes, read all
    of them from cache (evidence `1193-cache-ttl-20261026`). The contributor's
    five-minute model therefore beat subscription sessions twelve times an
    hour for nothing; the benefit is only for idles longer than an hour.
  - *Operator switch, no header.* Off by default; `MERIDIAN_CACHE_KEEPALIVE`
    (wins) or the `cacheKeepalive` setting, re-read per turn and per tick. A
    beat is billed background traffic, so the operator decides; the
    contributor's `x-meridian-cache-keepalive` header was dropped rather than
    added to the public contract.
  - *Eligibility from usage.* Only a real turn of a keyed passthrough session
    on a `claude-max` profile is tracked, and only while its latest turn wrote
    the one-hour tier (any five-minute write, no tier breakdown, or a failed
    turn stops tracking; a pure cache read keeps the current period). A
    five-minute prefix would expire long before a beat.
  - *55 minutes, 3 beats.* One beat 55 minutes after the latest real turn
    started, and 55 minutes after each reached beat: five minutes of margin
    under the hour for tick jitter (10 s), the 15 s settle after a new
    mapping, a retry, and SDK start-up. At most three per idle period (≈3 h;
    `MERIDIAN_CACHE_KEEPALIVE_MAX_BEATS` changes it) bounds the cost of a session that never comes back. A real turn ends the
    period (and no beat runs while one is running); auxiliary/independent
    requests never touch the schedule.
  - *Main conversations only.* Subagent and one-shot requests (OpenCode's
    title and summary, delegated children) are never tracked: the live A/B
    showed OpenCode's title request keyed apart and carrying the full prefix,
    so a beat on it cost as much as the useful one for a conversation never
    resumed. They do not forget the key either, because an older V2 plugin
    sends compaction as a subagent source under the primary key.
  - *Measured* (2026-10-27, OpenCode 1.18.34, Sonnet 5.5, Max account, ~90k
    token unique prefix, 65 min idle): without keepalive the next turn
    rewrote 86,385 tokens; with it, one beat at 55.3 min read 90,018 and the
    next turn read 90,018 and wrote 340, about 89% cheaper in input-token
    equivalents net of the beat.
  - *Client mode* (deploy-only). `MERIDIAN_CACHE_KEEPALIVE=client` tracks the
    same sessions but starts no beat on its own; `POST
    /v1/sessions/:key/cache-beat` runs one now and answers with its outcome.
    Only the operator chooses this mode; otherwise the endpoint answers
    `disabled`. A client that knows whether its user is coming back picks the
    time, within the same per-period cap (`MERIDIAN_CACHE_KEEPALIVE_MAX_BEATS`,
    default 3) and no sooner than 20 minutes after the latest turn or beat;
    eligibility, the account rules, the in-flight cap and "never refresh an
    expired prefix" still apply. The key must match the session key exactly.
  - *Never on someone's money or an exhausted window.* No beat on API-key or
    token profiles, while any live window reports `isUsingOverage`, a
    rejected or fully used window, priority cooldown, a spent refusal, or a
    `[1m]` bench for the session's model. A beat always uses the profile the
    mapping was published under (the mapping key is profile-scoped) and never
    routes or fails over; a blocked beat retries 30 s later.
  - *Same lifecycle as a turn.* Beats run through `runGatedSdkQuery`, the
    gated, joined core of `runSdkQueryAttempt`: process gate, close and join,
    permit released only after the join. A beat takes no writer lease (it
    writes nothing and must not refuse a real turn on the same transcript);
    it pins the source transcript against GC until joined. Beats count in
    `getInFlightCount`, `beginDrain` aborts them, and `closeBackend` waits for
    them, so no CLI child is orphaned.
  - *Never ahead of real turns.* A beat takes an SDK permit only with
    `tryAcquire(1)`: never queued, never ahead of a waiter, never the last free
    permit; otherwise it is skipped and retried. A global in-flight cap
    (default 1, at most 2) bounds beats across sessions.
  - *Read-only.* `forkSession: true`, `persistSession: false`, `maxTurns: 1`,
    `DISABLE_AUTO_COMPACT`, stopped at `message_start`: no transcript, mapping
    or lineage change. A beat that read nothing (cache already gone) or wrote
    the five-minute tier stops tracking instead of paying again.
  - *The tier is a fact of the request upstream received.* A turn's tier is
    read from the usage it reported, whatever ended it: a tool-boundary stop
    (the single-turn cap's `max_turns`, the single-step abort) keeps the
    session tracked, since an agent waiting at a tool call is the main case.
    Only a client abort drops tracking. It usually evicts the session too; a
    session it keeps behind the interrupted-turn check (see `session` →
    *Interrupted turns*) stays untracked until a later turn writes the
    one-hour tier.
- **Opt-in net usage (`netUsage.ts`).** Off by default; `MERIDIAN_NET_USAGE`
  is an integer or `auto`, re-read per request.
  - *Why.* The SDK and Meridian put a fixed prefix in front of every request
    and upstream counts it. A gateway that bills its callers per token from
    the returned `usage` charges them for that prefix.
  - *Only the response is net.* The subtraction is applied where `usage` is
    written to the client (`/v1/messages` JSON, `message_start`,
    `message_delta`, and the synthesized `message_start` frames); the OpenAI
    routes inherit it through the inner hop. `lastUsage`, the log line,
    telemetry and stored context usage stay as upstream reported, because
    they describe what the account spent.
  - *Order.* Cache reads, then cache writes (five-minute before one-hour),
    then uncached input, never below zero: the prefix is the start of the
    prompt, so it is the first thing read from or written to the cache. A
    `message_delta` is reduced against the merged usage of its stream, so it
    loses the same amounts as its `message_start` even when it repeats only
    some counters.
  - *Measured, not computed.* Meridian cannot count the prefix: the CLI child
    assembles the wire request, and tokenizers differ per model. `auto` asks
    upstream instead, with one one-word request per profile, adapter, model
    and prompt configuration through the public route
    (`x-meridian-source: fork-net-usage-calibration`, an independent flow that
    never resumes or publishes a session), and keeps the result for the
    process lifetime.
  - *Never waits.* The measurement runs in the background and requests that
    arrive before it lands report raw usage. Waiting would put a second model
    call in front of the first reply and could deadlock an instance limited
    to one concurrent request.
  - *Errs toward the client's side.* A 16-token allowance for the probe's own
    turn is left in, and a turn made of several internal model calls has the
    prefix subtracted once.

- **Opt-in client tool result bounds (`toolResultLimits.ts`).** Disabled by
  default when `MERIDIAN_MAX_TOOL_RESULT_PCT`, `MERIDIAN_MAX_TURN_RESULTS_PCT`,
  and `MERIDIAN_MAX_TOOL_RESULT_BYTES` are unset (`0` or non-numeric/negative
  values leave a bound at `Infinity`). When enabled, every turn (partitioned by
  `assistant` messages so fresh replays enforce the exact same per-result and
  per-turn allowances on historical turns as on live turns while giving each
  turn its own full budget) charges UTF-8 bytes of BOTH text and non-text/media
  blocks (plus emitted notices) against the turn allowance (tokens estimated at
  2 bytes each). Any result exceeding its per-result limit or remaining turn
  budget has its entire `tool_result.content` replaced with a code-point/UTF-8-safe
  bounded `is_error` notice (`sliceUtf8Safe`) sizing at most the remaining
  budget. Every primary-attempt cut (live or historical) emits out-of-band
  `x-meridian-tool-results-withheld`, `x-meridian-tool-results-withheld-live`,
  and `x-meridian-tool-results-withheld-tools` response headers on
  `/v1/messages`, `/v1/chat/completions`, and `/v1/responses` (JSON and SSE)
  without mutating assistant prose; fallback-replay cuts are logged as
  `session.tool_result_withheld`. Inline assistant `[meridian] Withheld …` notes
  are opt-in (`MERIDIAN_TOOL_RESULT_NOTE=1`, overridden off by
  `MERIDIAN_NO_TOOL_RESULT_NOTE=1`), emitted only for live-turn cuts by
  prepending to the first real non-empty assistant text block, and suppressed on
  structured output (including `/v1/responses` `text.format` and
  `/v1/chat/completions` `response_format` alongside tools), auxiliary/keyless
  one-shots (e.g. Zed title/summary via `adapter.isAuxiliaryRequest`),
  tool-only turns, and silent/empty turns. For every resumed delta (including
  append-only tool-result continuations, consecutive user messages, single-echo
  or alternating `[assistant A, user A, assistant B, user B]` checkpoint
  resumes, and tool-result undos), `capClientToolResults` runs on the
  uncoalesced delta seeded by `priorSameTurnPrefix` BEFORE
  `coalesceCompleteToolResultContinuation` collapses tool-call echoes, so every
  resumed path and fresh/fallback replay apply identical assistant-partition
  turn budgets. The cap runs once per request on the
  prompt messages before replay budgeting and lineage-neutral rendering, and
  inside `buildFreshPrompt` for fallback replays; lineage and SDK UUID mappings
  retain the client's original messages.
- **Compaction observability and opt-in notes (`compactionNote.ts`).** Every
  SDK `system`/`compact_boundary` message is logged (`context_compacted` in
  `/telemetry/logs`, `session.context_compacted` in structured logs) and exposed
  on non-stream JSON responses (`/v1/messages`, `/v1/chat/completions`, and
  `/v1/responses`) via out-of-band `x-meridian-context-compacted` and
  `x-meridian-context-compacted-trigger` headers (SSE HTTP headers flush before
  in-turn compaction arrives). Inline `[meridian] Claude Code compacted …`
  assistant notes are **opt-in and disabled by default** (`MERIDIAN_COMPACTION_NOTE=1`,
  overridden off by `MERIDIAN_NO_COMPACTION_NOTE=1`). When opted in, notes
  inject cleanly before the first real non-empty `text_delta` (or first real
  text block non-stream), inside a clean closed trailing text block on a
  pure-prose stream (`openClientBlocks.size === 0`), or as the turn's answer on
  a compaction-only turn (such as manual `/compact`) — never nested inside open
  SSE blocks and suppressed on tool-only turns, auxiliary/keyless requests (e.g.
  Zed title/summary via `adapter.isAuxiliaryRequest`), and structured outputs
  (including `/v1/responses` `text.format` and `/v1/chat/completions`
  `response_format` alongside tools). Non-stream and unstreamed-envelope
  responses observe the full turn before writing, so `result.is_error` and
  `stop_reason: "refusal"` suppress all compaction notes even when assistant text
  is present; on live SSE streams, `result.is_error` and `stop_reason: "refusal"`
  suppress unemitted, compaction-only, trailing, and subsequent notes (a note
  already flushed before streamed `text_delta` cannot be retracted retroactively).

## Zed Chat Completions

- **Zed's thinking switch is authoritative for its request.** Zed's Chat
  Completions client sends `reasoning_effort: "none"` with thinking off. The
  adapter disables SDK thinking for that turn and omits effort. A supported
  effort stays explicit and an omitted effort uses the adapter default.
  Chat Completions selects Zed by its User-Agent or the explicit adapter tag.

## Codex Responses wire contract

Captured from real Codex 0.143 traffic; a stand-in server emitting exactly these
events drove a clean Codex turn. Tests mirror these shapes.

```
request  model, instructions (~21KB), input[ message(developer|user|assistant,
         input_text|output_text) | function_call | function_call_output |
         reasoning ], tools[function, strict, parameters], tool_choice:"auto",
         parallel_tool_calls:true, reasoning{effort}, text{verbosity},
         stream:true, store:false, include:["reasoning.encrypted_content"],
         prompt_cache_key, client_metadata (carries the x-codex-turn-metadata
         fallback used for thread keying)
response response.created → response.in_progress → output_item.added →
         content_part.added → output_text.delta* → output_text.done →
         content_part.done → output_item.done → response.completed{usage}
         tool call: output_item.added(function_call) →
         function_call_arguments.delta*/.done → output_item.done
```

## Known limitations

- **Keepalive needs two SDK slots.** A beat never takes the last free permit,
  so with `MERIDIAN_MAX_CONCURRENT=1` keepalive never runs.
- **Keepalive tracking is unbounded in count.** Each tracked session holds its
  latest request recipe (system prompt, tool definitions) for up to about
  three idle hours; a busy shared instance with keepalive on holds one per
  active session.
- **Bun misses early disconnects:** under Bun the HTTP server does not notice a
  client that leaves before the first byte (a startup warning says so).
- **Anthropic server tools** (`web_search_*`, `web_fetch_*`) cannot be produced
  through the subscription path and are rejected with a 400.
- **Implicit SDK attachments** in passthrough are suppressed by default
  (`CLAUDE_CODE_DISABLE_ATTACHMENTS=1`), which also bypasses the CLI's
  kept-deferred-tools optimization.
- **No proxy-side compaction in passthrough:** the CLI's auto-compaction is
  off (`DISABLE_AUTO_COMPACT=1`) because the client owns the history. A turn
  over the context window fails with the canonical prompt-too-long error
  (400 `invalid_request_error`), which the client answers by compacting.
  Inherited env or profile `envOverrides` may set another value.
- **Passthrough turns default to `maxTurns=1`** to stop at the tool boundary;
  the client must send another request after executing tools.

Further user-visible limitations: `docs/configuration.md` → *Known
limitations*.

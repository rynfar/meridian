---
id: antigravity-backend
type: module-design
status: active
title: Antigravity backend
parent: architecture
references: [api-contract]
depends-on: [telemetry-ui]
---

## Responsibility

Serve Anthropic Messages, OpenAI Chat Completions and a documented OpenAI
Responses subset through Google's official, signed-in `agy` CLI (preview):
subprocess lifecycle, the loopback MCP tool bridge for client-owned tools,
warm-process reuse and history replay, attachments/media adaptation, bounded
saved-answer and tool-ID recovery, optional private SQLite state, read-only
account/quota probes, provider status, and explicit Pi/OpenCode client setup.

Selected by `backend: "antigravity"` (standalone) or `"combined"` (mounted at
`/antigravity/*` beside Claude, with independent admission, processes, quotas
and shutdown).

Code: `src/proxy/backends/antigravity*.ts`, `providerStatus.ts`, and
`src/proxy/antigravitySetup.ts`. (`backends/chatgpt*.ts` in the same directory
belong to [`chatgpt-backend`](../chatgpt/SPEC.md).)

## Boundary

- Chosen at the public server entrypoint **before** Claude authentication,
  sessions, plugins or background maintenance start; the client-facing
  `AgentAdapter` is not reused as a backend selector.
- **Never imports Claude `session/` or cache modules**; Claude session-cache
  ownership is untouched in combined mode. Account identities and quota
  percentages are never mixed with Claude's.
- Does not import Hono; it adapts standard `Request`/`Response`, and only
  `server.ts` binds the listener. It may use the pure OpenAI translators, `auth`,
  `buildRuntime`, `headerSettings` and shared `telemetry-ui` presentation.
- Generation runs only through the official CLI — no Google API key or model-SDK
  fallback, and private CLI transcripts are never read.
- Client tools execute with the **client's** permissions via
  `MERIDIAN_AGY_ALLOW_TOOL_BRIDGE`; native browser/subagent capabilities need a
  separate explicit operator grant.
- The native attachment viewer accepts only exact paths staged by Meridian.
  The hook checks `read_file` against `Path` and `view_file` against
  `AbsolutePath`. Both viewers are disabled during history priming.
- Client tool results that exceed the inline MCP budget use exact files in the
  active run's private workspace. Text stays text and structured blocks stay a
  JSON array. Meridian publishes the allow-list before returning a file pointer.
  Concurrent file publications are serialized per run and identical results
  share one staged file. The existing attachment byte cap includes spilled
  client result and followup files. A result that a pending live call accepts
  reaches agy only as that call's MCP reply, within the inline limit or as a
  file pointer; a `meridian_parallel` batch returns one combined reply under
  the same rule. So agy's input-step limit does not apply to a live
  tool-result batch within the HTTP request size limit, the estimated context
  budget, and the 32 MiB conversation attachment cap. Meridian stages any
  spilled result and followup files (including a `meridian_parallel` aggregate
  file) before resolving any pending call, so context-budget or attachment-cap
  refusals fail atomically before any call is marked consumed or delivered.
  Replayed history (a lost owner, a retry, a retired warm process) still renders
  results into stdin under the step guards in *Input and context budgets*.
- Client setup writes where the client itself reads: Pi's directory is resolved
  by the shared `piAgentDirectory()` (`PI_CODING_AGENT_DIR` with Pi's own `~`
  expansion), the same as `meridian setup --client pi`.
- Persistence (`statePath`) is opt-in and bounded; Antigravity plugins
  (`antigravityPlugins.ts`) are separate from Claude user plugins.

The full runtime, replay, recovery and persistence contract is in
[`architecture`](../../../ARCHITECTURE.md) → *Antigravity runtime and combined
provider service*; public routes and headers are in
[`api-contract`](../../../.agents/references/api-contract.md); feature status in
`docs/antigravity-support.md`.

## Durable state journal

Private libsql state prefers a rollback journal (`journal_mode = DELETE`) to avoid the bundled SQLite engine's [WAL-reset bug](https://sqlite.org/wal.html#walresetbug). Opening the state converts an inactive WAL database in place. Only `SQLITE_BUSY` from the mode switch defers conversion to a later open; other failures reject initialization. The separate single-owner guard is unchanged, so a second Meridian service still cannot open the same `statePath`.

## Completed-history recovery

This deliberately relaxes #1074's rule that a changed delivered history/batch
must keep the pending process and return 409. Production Claude Code stream loss
left complete client histories stuck behind that rule. Owner-approved 2026-11-22
(#1561), on the condition that Meridian never re-executes a client tool. A validated complete
history with known completed results is authoritative for the narrow joined
replay below; active or uncertain client actions retain their existing guards.

With native capabilities disabled, a complete validated tool history that changes
one idle pending owner's delivered prefix or batch retires and joins that owner
before cold replay. Model, session and execution controls must still match.
Mixed owners and active HTTP responses remain conflicts. Replay sends the supplied
results as history; it never invokes the old pending client calls.

Exact completed-result continuations interrupted by cancellation or retryable
failure (401, 408, 429, 499 or 5xx) can retry only after the failed process joins
and before another client tool was emitted. Other deterministic failures retain
the consumed-result conflict. Failure to record the recovery fingerprint logs an
error but cannot replace the original response status or Retry-After. Successful
result duplicate guards and response snapshots remain in force; native-capability work is never made replayable this way.

## History identity

`historyKey` (`antigravityProtocol.ts`) decides whether a request continues a
pending tool turn, reuses a warm process, restores a saved conversation or
matches a saved answer. It compares roles and blocks exactly, except that
assistant text blocks are compared with leading and trailing whitespace
trimmed. Some clients trim the assistant narration they send back, typically a
trailing newline before a tool call. Compared exactly, that read as a changed
history: with native grants off the warm process was retired and the whole
history replayed cold (`history-replay`); with native grants on the request
returned 409. Whitespace around text the model already produced does not change
what the conversation said, so the process continues. Only the comparison
trims; the history Meridian keeps, renders and replays is unchanged. Inner
whitespace, user and system text, tool calls and tool results stay exact.

Durable answers, native session prefixes and interrupted retry permits written
before normalization remain readable through an exact lookup with the previous
key. New records use the normalized key. Exact unfinished request guards are
still recognized as uncertain after an upgrade, and using a retry permit
clears both key forms for the request. The original scopes and expiry apply.

## Input and context budgets

Keep the existing byte guard and apply a separate estimated token guard to
submitted inputs. The count endpoint and the guard use a conservative estimate
that charges ASCII at `bytes / 4` (`0.25` tokens/char), 2-byte UTF-8 code
points (`U+0080`–`U+07FF`: Latin Extended, Greek, Cyrillic, Armenian, Hebrew,
Arabic, and related alphabetic scripts) at `0.75` tokens/char (`0.375` per
byte), and 3+/4-byte UTF-8 code points (CJK, emoji, and other dense scripts) at
`1` token per UTF-8 byte. Neither supplies the provider tokenizer. Empirical
`agy 1.6.1` measurements on realistic prose put Cyrillic at ~0.23 tokens/char on
Gemini 4 Neon and ~0.38 on Claude Sonnet 5.5, while Hebrew/Arabic reached
~0.68–0.71 tokens/char on Claude Sonnet 5.5; `0.75` removes the former
2-token/char overestimation on Cyrillic without allowing a 180 KB Arabic/Hebrew
step past the ~64,000-token single-step cutoff on Claude.
This estimate can still reject dense 3+/4-byte Unicode inputs that fit the
former byte-only guard; the 52,000 step budget is a safety margin, not a
measured cutoff.
A separate estimated context budget reserves output space for the next input.
It charges the larger of two baselines:

- Local: every input Meridian wrote to the process (prompts, tool-result
  batches and image charges) plus all parent `agent_response` output `agy`
  reported for this conversation. This is the only baseline before `agy`
  reports any parent usage, for example on a fresh or restored process.
- Observed: the input, cache-read and output tokens of the latest parent
  `agent_response` model call `agy` reported for this conversation (including
  history priming calls), plus the writes that call cannot have seen. `agy`'s
  `input_tokens` excludes cache reads, so the observed baseline adds them. It
  does not add earlier outputs, because the next call's input already contains
  them. It also captures `agy`'s own system prompt, tool catalog and native
  file reads, which the local baseline cannot see. On single-step runs,
  non-parent child reports (`tool`, `subagent`, or a `conversation_id` that does
  not match an `init`/restored parent ID; frames omitting `conversation_id`
  follow `step_type`) do not replace the applied report or inflate local
  `outputTokens`; frames carrying a non-matching `conversation_id` also do not
  set `activitySinceReport` or block terminal write credit. Multi-step history
  loading and split replay (`acceptReplayFrame`) reject any `conversation_id`
  differing from an established parent ID (native subagents use the
  single-input policy).

Within a turn, Meridian holds the newest round of tool results on top of the
latest applied report. A round is the tool-result batches accepted between two
applied reports. When a report arrives after new writes, its round becomes the
held round. A report with no new writes keeps the round that was already held. The observed baseline is the reported
call's total, plus every write after that report, plus the held round. A stdin
prompt drops results that are not yet held from the count, because every call
after the prompt reads them.

A reported call cannot be credited with everything written before it, for
three reasons seen in live agy 1.5.13 traces:

- A large result is spilled to a file. The call after the tool step sees only
  the file pointer and reads the file in later steps, sometimes after it has
  reported.
- A report can arrive before the read it covers. In one live loop the order
  was: requesting call's report, client tool DONE, reading call's report,
  `read_file` DONE, then the report of the call after the read. That last
  report brings no new writes, so it keeps the round held.
- agy can split one model call's tool calls into several client round trips,
  so one call's results arrive as several batches. Holding only the newest
  batch undercharged a replayed live loop by a whole spilled result.

The rule does not track reads, so these gaps are accepted:

- A spilled result that agy reads only after a later round arrives, or a paged
  read of an older spill interleaved with client tool calls, is charged only
  through the local baseline once its round is replaced.
- A spill read that runs in parallel with the next client call is charged only
  through the local baseline when that call reports after its own result
  arrives. Late reports of this kind were not observed live (0 of 29 spills).
- After the last client round, that round stays held through native-only steps
  until another round arrives or the terminal-result credit below applies.

A report is applied only when its index is above the latest applied report's
index. A late report from an older call must not lower the charge, so a report
that is not applied changes neither the observed baseline, the held round nor
the record of activity since the report. Once an indexed report has been
applied, a report without `step_index` is not applied either. When no report
carries an index, every report is applied. Every report of an input arrives
before that input's terminal result, so this comparison, and the activity
indexes used by the terminal-result credit, restart with each stdin input.

At a successful terminal result no client tool is pending. When agy reported a
call after its last activity (a stdin input, an accepted result batch, or any
response, tool or subagent step, with or without text), that reported call is
the final one and has read every write, so the held round is released. When
agy produced activity after its latest report, the round stays held. An input
that ends without an applied report, such as an empty result, therefore leaves
the previous input's round held. Indexed frames
decide this by index: the latest applied report's index must be at least the
highest index of any parent activity frame. A requesting call's late report
that arrives after the final call's text therefore does not release the round,
even though it is the last frame before the result.

A priming report that leaves no room for the next history or request part
stops the load with the 400 `prompt is too long` error before Meridian writes
that part.

Reused processes take only new messages or results. A user message sent to a reused or restored
conversation describes the JSON as the new input and directs the backend to
use earlier answers and completed tool calls from the same conversation. The
warm admission estimate includes this prompt text and the native tool catalog,
but it renders attachments as placeholders, so it is only a pre-check. The
rendered continuation is checked again before Meridian writes it. When either
check finds that a continuation would exceed the budget, retire the cached
process and start a bounded fresh replay in the same request. A live client
tool-result batch is charged at its full text, with the image surcharge,
although agy receives it as bounded MCP replies, because agy reads spilled
files into its context within the same turn. A batch that would exceed the
context budget returns 400 `prompt is too long` before any of its results
resolves a pending call; Meridian never resolves part of a batch.

Gemini 3.8 Flash and the Gemini 4 Argon, Carbon, Hydrogen, and Neon variants
use 1,000,000 estimated tokens against their reported 1,048,576-token
window. The measured Claude 4.6 slugs (`claude-sonnet-4-6` and
`claude-opus-4-6-thinking`) use 230,000 against 250,000. The measured
`gpt-oss-120b-medium` uses 120,000 against 131,072. Claude 5.5, Gemini
orchestrators, and other model IDs retain the 480,000-token fallback.
An explicit startup override can be at most 1,048,576 and applies to all IDs.
By default, Meridian asks agy to delay auto-compaction until the full model
window so that its warm passthrough history can extend beyond agy's default
checkpoint. An explicit `AGY_CLI_AUTO_COMPACT_OVERRIDE` takes precedence.

Cold replay defaults to one bounded input. It retains the latest user request
and intact retained tool pairs, using middle omission and, when necessary,
dropping older completed units. The operator can opt into multi-step history
loading with `MERIDIAN_AGY_CHUNKED_HISTORY=1`. This experimental path submits complete historical units, denies
actions during priming, requires a new indexed input marker for each step and
does not expose priming text or usage as the final answer. Structured output
and native capability grants use the single-input policy. Explicit
`MERIDIAN_AGY_CHUNKED_HISTORY=0` also keeps the single-input policy (disabling
both opt-in chunked history and the `#1649` lossless multi-step split on fresh,
warm-overflow, and restored paths); leaving `MERIDIAN_AGY_CHUNKED_HISTORY` unset
or empty keeps opt-in chunked history off while allowing `#1649` lossless
splitting when a single input cannot fit. Live MCP tool-result batches (`#1656`)
are unaffected by `MERIDIAN_AGY_CHUNKED_HISTORY=0`. Priming failures do
not retry automatically; a normally completed priming step need not emit a
visible acknowledgement. The final input carries, in conversation order, the
newest unit, every complete unit that contains synthetic steering, and, when
the newest unit has no typed goal, the unit with the latest typed user goal if
the newest unit carries tool results or attachment-rendered text or no plain
assistant answer (nonblank text without a tool call) has followed that goal. Steering is never packed into a history loading
step. Attachment-rendered reference text (images, documents, media) is not a
typed goal.

agy silently truncates one input step, so raising the per-step guards is not a
fix for a newest unit or client contract that cannot fit one step. When the
single-input plan and cold trim end in `prompt is too long`, an eligible
request uses a default lossless split (`planAgSplit`). With opt-in chunking, a
chunked plan that fails tries the split next; if the split also fails, the
chunked error is returned and cold trim does not run. New
conversations plan the full request, restored processes and warm resumes plan
only their delta with continuation wording, in the same live process. A
continuation already holds the client system text (*Continuation contract*
below), so its split moves only current request text and, when the
continuation must resend them, the permitted tool definitions. Steps run
in the order contract, history, current-request parts, final. Complete
historical units are primed as in opt-in chunking. Then, only until the final
step fits, the largest remaining component moves into labeled earlier steps:
the tool definitions (whole definitions per step, a single oversized
definition as indexed text fragments, with the parallel batch tool), the
client system text, or a current user text block (typed or
attachment-rendered), split raw at code-point boundaries. Synthetic steering
blocks from client `system`-role messages are not the typed goal
(`latestTypedRequest`, also used by cold trim); every unit that contains them
stays whole and verbatim in the final step, even when it precedes the goal. The
final step references the primed contract instead of inlining it
(`contractPrimed` render option) and replaces each primed text with its marker
naming the parts, between a head and tail of 1000, then 250, then 0
characters. Every contract and request loading step ends with an end-of-part
reminder (`AG_PART_END`: do not act, call no tools, reply ACK), counted in its
size; when such steps exist, the final step says loading is complete, that an
earlier denial was only because the request was still loading, and, last so it
governs, to follow the tool permissions and tool choice for this response. Those
steps carry live client text, so the model can attempt a tool early: the
history-loading hook still denies it and nothing executes before the final
step, but the run tolerates that tool frame and a successful result listing
the denial, and moves to the next step. During a history loading step any
attempt still aborts, and any priming result with a non-success status or an
error aborts. Each anchor tier is planned from scratch: when the final step still
does not fit after every candidate has moved, or the parts exceed the step cap,
planning restarts with nothing primed at the next smaller tier, and only a
failure at the 0-character tier is returned (the step-cap error when the cap
caused it, otherwise the final-step size error). A restored process tries the
single step first and plans the split when that step or its context check
fails. Tool calls, tool results and system steering are never split, so a
newest unit whose results alone exceed a step and steering that alone keeps
the final step too large still return 400; the
error's size breakdown adds a steering entry when the final step carries
steering. When multi-step cold replay (opt-in chunked history or default
lossless split) packs an older completed historical unit that alone exceeds one
input step—for example, a large parallel tool-result batch accepted live—it
shortens oversized historical tool results, arguments and text within that unit
to fit one history loading step while keeping all tool pairs intact; the step
count limit and newest-unit limits still apply. Cold trim never starts past a
complete unit that carries steering
after the current typed request: when keeping it does not fit, cold trim fails
with `prompt is too long` and the request goes to the split (or returns 400 when
`MERIDIAN_AGY_CHUNKED_HISTORY=0` disables splitting). Structured output, native
capability grants, and explicit `MERIDIAN_AGY_CHUNKED_HISTORY=0` are not
eligible. The plan checks every serialized step, the existing
`MERIDIAN_AGY_HISTORY_MAX_STEPS` cap and the estimated context budget, with the
per-image surcharge of the planned messages (also applied to an opt-in chunked
plan), before any input is written; its errors give sanitized component sizes.
The single-input admissions (the unsplit request, cold trim and a restored
single step) reserve the same surcharge from the context budget, not from the
per-step text limit, because agy reads images later through `view_file`. Single-step
requests render byte-identically.
The final rendered step and client tool-result batch both retain this surcharge
in the running context estimate, including for later turns on the same process.

### Continuation contract

A warm resume or a restored native snapshot continues an agy conversation that
already received this client's system instructions and tool definitions. Both
reuse paths require an identical `contractKey` (system, tools, grammars, model,
session and output controls), and a restored agy conversation keeps its earlier
steps. So a continuation input refers to that contract instead of resending it.
Before this rule, each continuation resent the system text and the full tool
JSON, byte-identical to the copies already in the conversation. For a client
with 53 tools, each continuation of a 1,000 to 5,000-token message added about
66,000 to 72,000 tokens (issue #1659, measured with agy 1.5.13).

- `renderAgPrompt` with `continuation` set replaces the "Client system
  instructions" block with a sentence saying the instructions given earlier
  still apply. `continuation` is the tool delivery for that input: `earlier`
  references the definitions, `inline` sends the permitted definitions. One
  decision (`continuationFor`) feeds the written input, the warm admission
  estimate (`fitsContinuation`) and a pending turn's tool-choice follow-up, so
  the estimate and the written input make the same contract-delivery decision.
  The estimate still renders attachments as placeholders.
- Everything that varies per turn stays inline: the tool-choice instruction,
  the `max_tokens` line, native-tool text, the prompt suffix and the
  `meridian_parallel` definition. `tool_choice` and
  `disable_parallel_tool_use` are outside `contractKey`, and they decide
  whether the batch tool exists and which names its enum lists.
- agy lists MCP tools to the model by name only, so the model sees a schema
  only in Meridian's input. A run records the names of the client tools whose
  definitions an input step delivered (`deliveredTools`; `availableAgTools`
  applies `tool_choice`). A continuation that permits a tool outside that set
  uses `inline`: the input carries the current permitted definitions and the
  set grows. When they do not fit the final step, the split moves them into
  contract loading steps as on a cold split; the system text never moves on a
  continuation. A `tool_choice` change inside a pending turn reaches agy as a
  `meridian_client_followup`, which may be a file pointer that agy never reads,
  so it uses the same decision but does not grow the set; the next continuation
  sends the definitions again. The completed native snapshot stores the set. A
  snapshot without it, written by an earlier version, sends the definitions on
  its first restored input.
- agy can compact a long conversation on its own: the agy 1.5.13 binary
  contains compaction and trajectory-trim step types. Meridian sets
  `AGY_CLI_AUTO_COMPACT_OVERRIDE` to `100%` by default (*Input and context
  budgets* above), so agy should not auto-compact before its full reported model
  window, which the context budget normally stays below. The guard remains a
  precaution: an operator value for that variable passes through unchanged
  and can bring compaction back, and agy context that Meridian cannot see can
  still reach the window. No observed agy 1.5.13 transcript, up to 461,000
  tokens, showed a context drop. A compacted conversation may no longer hold
  the contract. Within one
  conversation each parent model call reads everything before it, so its input
  plus cache reads does not shrink in normal use. The applied parent report
  keeps that read (`report.read`). A run is marked compacted when an applied
  parent report's read is lower than the previous one by more than 10,000
  tokens and by more than 10%. The completed native snapshot stores the latest read
  (`contextRead`), so the first report after a restore is compared with the
  read before it; a snapshot without the field cannot detect a compaction
  before that first report. A compacted run no longer matches a warm
  continuation and saves no native snapshot, so the next turn replays cold with
  the full contract. In a pending turn's follow-up, a compacted run inlines the
  permitted tool definitions instead of referring to earlier ones. Both floors ignore ordinary variation between calls, such as an
  earlier call of the same input that read a few thousand tokens more than the
  final call. The mark does not change the context-budget admission above.

New conversations, cold replays (single input, cold trim, chunked history and
the cold split) and a changed contract render the full contract as before.

## Request normalization

Before strict schema validation (`antigravityProtocol.ts`), Anthropic requests
undergo bounded compatibility normalization:
- Mid-conversation and late `role: "system"` messages are rendered in-place as
  `[system]`-tagged `role: "user"` messages (a system entry whose content carries
  unknown non-media announcement blocks, such as Claude Code's replayed
  `tool_addition`/`tool_removal` entries, narrates only those unknown blocks into
  the same steering text instead of returning 400; known non-text blocks such as
  `image`, `document`, `audio`, `video`, `tool_use`, `tool_result`, `thinking`,
  and `redacted_thinking`, as well as malformed `text` or non-block entries, are
  never narrated, truncated, or silently dropped and are rejected with 400),
  preserving message order,
  top-level `system`, and `contractKey` (so late system steering can warm-reuse
  without replaying old turns). Prompt compaction keeps the latest actual user
  instruction and subsequent tagged steering text intact without protecting whole
  adjacent tool-result messages from compaction. Steering provenance is tracked out-of-band on parsed text blocks; a literal user `[system]` prefix remains ordinary user text. Current instructions and subsequent steering that cannot fit one input use the default split (*Input and context budgets*) when eligible; otherwise they still return 400. Inline placement preserves content order even
  when synthetic `[system]` blocks coalesce into the immediately following `user`
  message to keep `tool_use`/`tool_result` pairing intact.
- Historical `thinking` and `redacted_thinking` blocks are dropped; `assistant`
  messages and historical `user` messages left empty after thinking removal are
  dropped, and a final `user`
  message that is empty after normalization is rejected (400). Trailing system steering may itself form the final user message; coalescing a non-empty system message with an otherwise empty user message is also valid.
- Unknown content blocks (such as `tool_reference`, `server_tool_use`,
  `web_search_tool_result`) are rendered as descriptive text while malformed
  known blocks remain strictly rejected. Each complete description is capped at 20,000 UTF-16 code units plus a truncation marker without splitting a surrogate pair. Unrepresentably deep unknown data returns 400.
- Hosted server tools without `input_schema` (`web_search_*`, `web_fetch_*`,
  `code_execution_*`, `advisor_*`, `tool_search_tool*`) with valid ASCII names (1-64 characters) and string descriptions are dropped; descriptions need no additional length bound because they are not forwarded. MCP tools (`mcp__*`) without `input_schema` keep their definition with a closed no-argument object schema (`{ type: "object", properties: {}, additionalProperties: false }`) because the MCP specification allows omitting it and invented arguments must be rejected. Retained tool schemas get a bounded (depth 32) JSON-Schema-aware recursive backfill over schema-valued keywords (`properties`, `patternProperties`, `additionalProperties`, `items`, `additionalItems`, `unevaluatedProperties`, `unevaluatedItems`, `contains`, `propertyNames`, `not`, `if`, `then`, `else`, `anyOf`, `oneOf`, `allOf`, `prefixItems`, `$defs`, `definitions`, `dependentSchemas`) without mutating literal data keywords (`const`, `enum`, `default`, `examples`): an `array`-typed schema without `items` gains unconstrained `items: {}` (Gemini rejects array properties lacking `items`). A valid `tool_choice` targeting only a dropped tool becomes `auto`, retaining `disable_parallel_tool_use`; malformed choices remain rejected. Dropped tools are exposed via the
  `x-meridian-dropped-tools` response header (first 16 names, comma-separated),
  with the number of distinct dropped names in `x-meridian-dropped-tools-count`, and logged once
  per request; client-executed Anthropic tools (`bash_*`, `text_editor_*`,
  `computer_*`, `memory_*`) without `input_schema` and malformed tool
  definitions remain rejected (400).
- Numeric `temperature`, `top_p`, and `top_k` are accepted and ignored (not
  forwarded to `agy`).

## Turn deadlines

`turnTimeoutMs` bounds each model and preprocessing phase independently. Delivering
client tools pauses the phase clock; accepting a complete result batch starts a
new phase with the full allowance. This lets long client-tool loops continue when
each model phase is healthy, even if their combined model time exceeds one budget.
`pendingToolTimeoutMs` independently limits each client wait. `turnMaxDurationMs`
is an absolute per-turn cap including all phases and waits (default two hours),
also passed as the CLI print timeout. It is not reset on tool-result acceptance.
Successful completion clears both clocks; a warm user turn starts fresh clocks.
Timer replacement clears the prior handle first, and the phase deadline is
validated before the absolute cap so invalid phase settings name the right option.

## Response usage

`agy` reports usage once for each model call it finishes, and one HTTP response
can contain several model calls. For example, a client tool result larger than
the inline MCP limit makes the model spend an extra `read_file` call before it
answers. The top-level `usage` of a Messages response (JSON body, streamed
`message_delta`, `onResponse`, the saved answer, and OpenAI Chat Completions /
Responses translations) is the
`input_tokens`/`cache_read_input_tokens`/`output_tokens` tuple of the latest
parent `agent_response` model call that response consumed. All three fields come
from that one call, so they describe the context size of the latest prompt.
Child `tool` or `subagent` usage frames—and any frame carrying a
`conversation_id` when no matching `init` or restored parent ID is established—do
not overwrite response `usage` (frames omitting `conversation_id` count as
parent when `step_type` is `agent_response`).

When a response consumes no parent model call, for example a second queued tool
call delivered on its own or a stop sequence reached before `agy` reports usage,
it repeats the latest parent call observed in the current turn. A new warm turn
clears that state before running, so a turn (or fresh run) that has observed no
parent call reports zeros. `cache_creation_input_tokens` is always 0.

Anthropic's convention sums all model calls (iterations) at the top level.
Meridian departs from it because clients such as OpenCode read top-level usage
as the current context size; summing doubled the reported context whenever
`agy` made an extra call. For the same reason the response carries no
per-iteration array, which those clients would sum again.

Telemetry keeps spend: each request's record (`/telemetry`, `onTelemetry`,
totals) sums every emitted model-call usage frame that response consumed
(including `tool`, `subagent`, and single-step child `conversation_id`
frames) plus the emitted usage of history priming steps. Multi-step history
loading and split replay (`acceptReplayFrame`) reject any `conversation_id`
differing from an established parent ID rather than accumulating it. Any call
whose usage `agy` never emitted or that was not consumed before termination is
outside that sum.
Saved-answer replay returns the stored usage unchanged and records no new spend.

## Client-tool allowance

The live conversation's cumulative client-tool count and MCP request replay
ledger are bounded by `MERIDIAN_AGY_MAX_TOOL_CALLS` (default 256, integer
1–65536, captured at runtime construction). Invalid explicit values fail
construction. Sequential and parallel calls share this allowance; an excessive
batch fails before any call is dispatched, and duplicate MCP request IDs replay
their original result without spending another call. The independent limits of
32 outstanding client calls and 16 calls per parallel batch remain unchanged.
This is Meridian's bridge allowance; native CLI/provider limits are unchanged;
raising it retains more conversation/replay data until that run is retired.
The existing completed-conversation reuse cutoff (128 client calls) is unchanged.
A restored live process starts a fresh counter; this is not a persistent native
conversation lifetime ledger. Model/turn and pending-tool deadlines remain
independent of the allowance.

## Streaming response hold

Streaming Messages responses hold committing HTTP `200 text/event-stream` until
the first validated deliverable output arrives (`text` chunk after stop-sequence
buffering, validated `tool_use` batch after `tool_choice` checks, or valid empty
completion after `forcedAgTool` validation) or `MERIDIAN_AGY_STREAM_HOLD_MS`
elapses. Usage events, discarded forced-tool text, and pre-validation errors
(such as 401/429/502/503 or 422 structured-output stop collisions) never commit
the stream; failures before commitment return their real HTTP status and
`Retry-After` as JSON so upstream gateways can fail over.

`MERIDIAN_AGY_STREAM_HOLD_MS` defaults to `45000`, caps at `90000`, and treats
`0` as disabled (immediate commit); trimmed strings that are empty or not
non-negative base-10 integer literals fall back to `45000`. No SSE `ping`
heartbeats emit during the hold; once `200` commits (on validated output or
timeout), `message_start` and 10-second `ping` heartbeats begin and any later
failure is delivered inside SSE `event: error`. Foreground OpenAI streaming
routes (`/v1/chat/completions`, `/v1/responses`) propagate pre-commit statuses,
while already-queued background Responses jobs record failures in the job object.

## Known limitations

- **Platform verification.** Authenticated acceptance exists on macOS arm64
  (agy 1.2.7, Pi 0.72.1, OpenCode V1 1.18.31) and, for the core, Pi-client and
  account-settings gates, on Linux x64 (agy 1.5.5, Pi 1.5.2, 2026-11-12; agy
  1.5.13, Pi 1.3.0, 2026-11-22; agy 1.5.27, 2026-12-09). The compatibility
  gate pins agy 1.5.27, with Linux x64 evidence (and earlier 1.5.17 Linux
  arm64 verification). The frozen macOS gates pinning the 1.2.7 binary hash
  await a 1.5.27 re-run on that platform. Windows remains
  unverified.
- **Active-task reattachment** after a restart and **automatic reconciliation of
  uncertain tool outcomes** are unfinished; an unclean restart returns 409 with
  recovery guidance instead.
- **Background jobs are not restart-resumable.**
- **CLI-exposed controls only.** No exact output-token caps, numeric thinking
  budgets (opt-in approximate mapping via `MERIDIAN_AGY_ADAPT_THINKING_BUDGETS=1`
  to the closest discovered Gemini effort variant, preferring `-high` over `-low`
  when `-medium` is absent; without numeric thinking, explicit
  `-low`/`-medium`/`-high`/`-xhigh` suffixes remain authoritative over
  `output_config.effort`, while unsuffixed explicit effort clamping/Gemini slug
  selection remains active and emits `x-meridian-effective-model` /
  `x-meridian-effective-effort` when rewritten), sampling controls (numeric `temperature`/`top_p`/`top_k` are accepted and ignored) or native
  media APIs; documents/speech/video go through local conversion.
- Some provider-specific plugins, hosted-tool/file contracts and client versions
  still need adapters and acceptance tests.

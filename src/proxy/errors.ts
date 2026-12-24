/**
 * Error classification for SDK errors.
 * Maps raw error messages to structured HTTP error responses.
 */

import type { AbortCauseSnapshot } from "./requestAbort"
import { parseToolInputObject } from "./toolInputJson"

export interface ClassifiedError {
  status: number
  type: string
  message: string
}

/**
 * Remediation advice for a rate limit hit on an extended-context request.
 *
 * `model` is the resolved variant (`opus[1m]`, `fable`, `sonnet`, …). The advice
 * has to name the tier that actually failed: the three per-tier variables have
 * opposite polarity, because Sonnet 1M costs Extra Usage on every plan while
 * Fable and Opus 1M are included on Max/Team (#717). So Sonnet opts *in* to 1M
 * and the other two opt *out* of it.
 *
 * Returns "" rather than guessing when there is nothing useful to say:
 *
 *  - The request did not use extended context. Suggesting a 1M variable is
 *    irrelevant, and for Sonnet — which is 200k by default — the old advice
 *    was a literal no-op: the user set the variable to the value it already
 *    had, saw no change, and reasonably concluded Meridian was broken (#716).
 *  - The tier is unrecognized, where the global switch is the only safe advice.
 */
export function extendedContextHint(model?: string): string {
  const advise = (v: string) =>
    ` If you're frequently hitting this, set ${v} to use the 200k model instead.`

  // No model resolved — the outer catch can fire before `model` is assigned.
  // The global switch is correct for every tier, so it's the safe fallback.
  if (!model) return advise("MERIDIAN_1M_CONTEXT_SUPPORT=0")

  const lower = model.toLowerCase()
  if (!lower.includes("[1m]")) return ""
  if (lower.includes("fable") || lower.includes("mythos")) return advise("MERIDIAN_FABLE_MODEL=fable")
  if (lower.includes("opus")) return advise("MERIDIAN_OPUS_MODEL=opus")
  if (lower.includes("sonnet")) return advise("MERIDIAN_SONNET_MODEL=sonnet")
  return advise("MERIDIAN_1M_CONTEXT_SUPPORT=0")
}

/** Phrases that actually indicate a billing or subscription refusal.
 *
 *  `\b402\b` excludes a `:digits` suffix so a stack frame like
 *  `handler.js:402:15` cannot be read as a payment-required status. */
const BILLING_SIGNALS: readonly RegExp[] = [
  /\b402\b(?!:\d)/,
  /billing[_ ](?:error|issue|problem|failure)/,
  /subscription (?:is |has )?(?:inactive|expired|lapsed|cancell?ed|ended|invalid|not active)/,
  /(?:expired|inactive|lapsed|invalid|no active|cancell?ed) subscription/,
  /payment (?:method|required|failed|declined|details|info)/,
  /update your payment/,
  /(?:out of|draw from|draws from)(?: your)? extra usage/,
  /insufficient (?:credit|funds|balance)/,
  // The real CLI shortens an API billing refusal to this exact sentence.
  // Anchor the whole line so incidental tool output does not exhaust a profile.
  /^\s*(?:(?:error|api error|claude code returned an error result):\s*)*credit balance is too low[.!]?\s*$/m,
  // The credits-era entitlement cap: "Your group's usage limit is set to $0 ·
  // run /usage-credits to ask your admin for a higher limit" (#909, verbatim in
  // the CLI). billing_error rather than rate_limit_error: a provisioned cap is
  // not a spent window, so isQuotaRefusal must not send the cooldown looking up
  // a five-hour reset that will never arrive.
  //
  // This only disambiguates the wordings that name the cap. The CLI's refusal
  // builder returns the identical "You've reached your <tier> limit." text for
  // group/member/seat_tier zero-credit caps as for a genuinely spent window, so
  // those still classify 429 and still take the five-hour cooldown. Telling
  // them apart needs a signal the message does not carry.
  //
  // Line-anchored for the reason given above: this branch can mark every
  // profile in a pool exhausted (#796), so an MCP server or an assistant turn
  // echoing the sentence mid-line must not trigger it.
  /^\s*(?:(?:error|api error|claude code returned an error result|subprocess stderr):\s*)*your (?:group|organization|org)(?:'|’)s usage limit is set to \$\d/m,
]

const EXTRA_USAGE_REFUSAL = /^(?:(?:you(?:'|’)re|you are) out of(?: your)? extra usage\b|third-party apps(?: now)? draws? from(?: your)? extra usage\b)/i
const ERROR_WRAPPERS = /^\s*(?:(?:error|api error|claude code returned an error result|subprocess stderr):\s*)*(?:\d{3}\s+)?/i
const MAX_QUOTED_REFUSAL = 300

/** Anthropic's own sentence for an Extra Usage refusal, without the SDK's
 *  wrappers, or null when the error is some other billing refusal.
 *
 *  These refusals ("You're out of extra usage", "Third-party apps now draw
 *  from extra usage, not plan limits") say which pool a request was charged
 *  to and what to do about it. Answered with the generic subscription text,
 *  they read as a lapsed subscription on an account that is in good standing. */
function extraUsageRefusal(errMsg: string): string | null {
  // Only the primary recognized refusal supplies client-facing provider text.
  // A different billing failure can include tool output or diagnostic context
  // that merely mentions Extra Usage; none of that establishes its cause.
  const sentence = errMsg.replace(ERROR_WRAPPERS, "").trimStart().split(/\r?\n/, 1)[0]!.trim()
  if (!EXTRA_USAGE_REFUSAL.test(sentence)) return null
  return sentence.length > MAX_QUOTED_REFUSAL ? `${sentence.slice(0, MAX_QUOTED_REFUSAL)}…` : sentence
}

/** The org-admin entitlement switch: "Your organization has disabled Claude
 *  subscription access for Claude Code · Use an Anthropic API key instead, or
 *  ask your admin to enable access". Observed live on a Max profile that
 *  returned 500 on every request while a Pro profile in the same priority pool
 *  served the identical request from the same container.
 *
 *  It names no limit and no payment method, so nothing above matched it: the
 *  refusal fell through to a generic api_error, isAccountFailoverError said no,
 *  and priority routing kept handing requests to an account that could not
 *  serve any of them. In the stderr shape it was worse than a missed failover —
 *  a bare code-1 exit reads as an auth failure, so the operator was told to run
 *  `claude login` for an entitlement an admin has to restore.
 *
 *  Line-anchored after the known SDK wrappers, like the banners above and for
 *  the same reason: this classification can pull a profile out of a pool, so a
 *  runbook or an MCP server quoting the sentence mid-line must not trigger it.
 *  An optional three-digit status covers the API-key/gateway shape, where the
 *  SDK prefixes the upstream status ("API Error: 403 Your organization ...").
 *
 *  On that gateway path the CLI also interposes a bare "Failed to authenticate."
 *  between its own wrapper and the upstream status, so the real string is
 *  "Claude Code returned an error result: Failed to authenticate. API Error: 403
 *  Your organization has disabled ...". That clause ends in a period rather than
 *  a colon, so it is alternated into the wrapper group instead of being a
 *  wrapper itself. Without it the API-key shape still fell through to api_error
 *  and did not fail over — caught by driving a real refusal through the
 *  error-telemetry failover harness, not by the string in the bug report. */
const SUBSCRIPTION_ACCESS_DISABLED = /^\s*(?:(?:error|api error|claude code returned an error result|subprocess stderr):\s*|failed to authenticate\.\s*)*(?:\d{3} )?your (?:organization|org) has disabled claude subscription access/m

/** "hit your limit", "hit your session limit", "hit your weekly limit", and any
 *  future single-word qualifier the CLI adopts. Anchored on both sides so it
 *  can't drift into unrelated text that happens to contain "limit". */
const HIT_YOUR_LIMIT = /hit your (?:[\w-]+ )?limit/

/** The multi-word spend/usage variants: "You've hit your org's monthly spend
 *  limit · ask your admin to raise it at claude.ai/settings/usage" was observed
 *  live and matched none of the single-word shapes above, so the profile was
 *  never marked exhausted and priority routing never failed over — the pool
 *  sat on a dead account while a healthy one waited behind it.
 *
 *  Widening HIT_YOUR_LIMIT to a multi-word wildcard is not safe: it would also
 *  swallow "you have hit your configured tool call depth limit", which is not a
 *  quota refusal. Anchor on the limit's *kind* instead — "spend" or "usage" —
 *  so any number of qualifier words is allowed without matching unrelated
 *  limits. Apostrophes are included for the possessive ("org's").
 *
 *  Anchored to the start of the message, like OUT_OF_USAGE_CREDITS below and
 *  for the same reason. Allowing four qualifier words is a much wider net than
 *  HIT_YOUR_LIMIT's single word, and unanchored it matched negated and quoted
 *  prose — "you have not hit your monthly spend limit yet", or the phrase
 *  merely quoted inside MCP stderr. Each of those would mark a healthy profile
 *  exhausted and pull it out of a priority pool: the exact failure this fix
 *  exists to prevent, in the opposite direction. Requiring the possessive
 *  "you've hit your" at the start of the message (after the known SDK error
 *  wrappers) keeps every live wording while rejecting all of them.
 *
 *  `subprocess stderr` is in the wrapper list and the anchor is per-line (`m`)
 *  because the CLI often surfaces a limit banner by exiting and appending it to
 *  stderr. Anchoring to the start of the whole message missed that shape, and
 *  the fall-through was not merely a missed failover: a bare code-1 exit reads
 *  as an auth failure, so the operator was told to run `claude login` for a
 *  quota refusal. The unanchored HIT_YOUR_LIMIT still matched there, so the
 *  session-limit banner classified correctly while the spend-limit banner in
 *  the identical shape returned 401.
 *
 *  Known boundary: a message that genuinely *begins* "you've hit your <...>
 *  spend limit" from some unrelated billing tool would still match. Tightening
 *  further means enumerating qualifiers, which is what missed the org wording
 *  in the first place. */
const HIT_YOUR_SPEND_LIMIT = /^\s*(?:(?:error|api error|claude code returned an error result|subprocess stderr):\s*)*you(?:'|’)ve hit your (?:[\w'’-]+ ){0,4}(?:spend|usage) limit/m

/** Credits-era per-tier banner uses "reached", not the "hit" wording from
 * #764 and #787. Enumerate tiers rather than wildcarding the qualifier: the
 * CLI also emits "reached your specified/configured ..." prose that is not
 * account quota exhaustion (#909). A numeric version suffix accepts real tier
 * versions without arbitrary words, and only known CLI suffixes are
 * accepted: a false positive exhausts a healthy profile pool-wide, so the
 * banner must occupy its whole line rather than merely open one. New tier
 * names must be added to the enumeration.
 *
 * An API-key or gateway profile does not deliver the banner bare: the SDK
 * prefixes the upstream status, so the line arrives as "... error result: API
 * Error: 400 You've reached your Fable limit. ...". That numeric status sat
 * between the accepted wrappers and the banner and defeated the anchor for
 * EVERY suffix, including the two that were already supported — found by
 * driving the real failover path rather than by reading the pattern. Exactly
 * three digits are allowed, immediately before the banner, so a 4-digit
 * lookalike or a "Retried 3 times:" preamble still falls through.
 *
 * Not every accepted suffix is a slash command. The credits-era banner also
 * ends in plain prose — "Switch to another model to continue." — which is the
 * shape a Claude Max pool receives today, observed live through a gateway on
 * 1.66.0 and still unmatched by this pattern as released in 1.68.0. It is
 * enumerated like the others rather than admitted as a wildcard tail, because
 * the negative cases below turn on exactly that distinction: a documentation
 * sentence continuing past the banner must not exhaust a healthy profile.
 *
 * When usage credits can be bought, the CLI splices a link into that prose:
 * "Switch to another model, or manage usage credits at <url>, to continue."
 * (Claude Code 2.1.322; the URL is claude.ai/settings/usage for personal
 * plans and claude.ai/admin-settings/usage for team/enterprise). Only a
 * claude.ai URL is accepted in that slot, for the same reason.
 *
 * The bound is the LINE, not the message — `/m`, like HIT_YOUR_SPEND_LIMIT
 * above and CONTEXT_OVERFLOW_SIGNALS below. `server.ts` appends captured
 * stderr to `Error.message` before classification, so a message-final anchor
 * is unreachable in production; and because `stderrLines.join("\n")` labels
 * only its FIRST line with `Subprocess stderr:`, requiring a labelled line
 * missed the banner whenever anything preceded it — which on Team plans is
 * always, the harmless "custom betas" warning being emitted first. Both shapes
 * then fell through to the code-1 branch, which tells the operator to run
 * `claude login` for what is actually a quota refusal. */
const REACHED_YOUR_TIER_LIMIT = /^[ \t]*(?:(?:error|api[ _]error|claude code returned an error result|subprocess stderr):[ \t]*)*(?:\d{3}[ \t]+)?you(?:'|’)ve reached your (?:claude )?(?:fable|mythos|opus|sonnet|haiku)(?: \d+(?:\.\d+)*)? limit(?:(?:[.!][ \t]+|[ \t]+)(?:(?:run[ \t]+)?\/usage-credits(?:[ \t]+to[ \t]+continue)?(?:[ \t]+or[ \t]+switch[ \t]+models[ \t]+with[ \t]+\/model)?|\/model[ \t]+to[ \t]+switch[ \t]+models|switch[ \t]+to[ \t]+another[ \t]+model(?:,[ \t]+or[ \t]+manage[ \t]+usage[ \t]+credits[ \t]+at[ \t]+https:\/\/claude\.ai\/[^\s,]+,)?(?:[ \t]+to[ \t]+continue)?)\.?|[.!]?)[ \t\r]*$/m

/**
 * The CLI's refusal when a turn hit the output-token maximum.
 *
 * `max_tokens` on `/v1/messages` is a hard cap on output, and a response cut
 * short is supposed to report `stop_reason: "max_tokens"` (#874). The Agent
 * SDK's `Options` has no output cap at all — the only lever is the CLI's
 * `CLAUDE_CODE_MAX_OUTPUT_TOKENS`, and when that trips the CLI does NOT return
 * a truncated turn: it throws this. Verified against CLI 2.1.263 with a cap of
 * 64, which produced real assistant text and then this error.
 *
 * So the cap works — the API genuinely stops generating — and the only thing
 * wrong is the shape it comes back in. Recognising it lets the recovery paths
 * deliver the content that did arrive under the stop reason the wire expects,
 * instead of a 500.
 *
 * Anchored on the distinctive phrase and a digit count so it cannot collide
 * with the context-window refusal above, which is about INPUT length.
 */
const OUTPUT_TOKEN_MAXIMUM = /response exceeded the \d+ output token maximum/i

/** True when a turn failed only because it hit the client's output cap. */
export function isOutputTokenCapExceeded(message: string | undefined | null): boolean {
  return typeof message === "string" && OUTPUT_TOKEN_MAXIMUM.test(message)
}

/** Canonical Claude Code usage-credit banner. Anchor on the raw message or the
 * known SDK wrappers so quoted docs, MCP stderr, and negated/incidental prose
 * cannot exhaust every profile in a priority pool. The CLI ends it either with
 * "/model to switch models." or, like REACHED_YOUR_TIER_LIMIT, with "Switch to
 * another model[, or manage usage credits at <claude.ai url>,] to continue."
 * Only those enumerated tails and a claude.ai URL are accepted. */
const OUT_OF_USAGE_CREDITS = /^\s*(?:(?:error|api error|claude code returned an error result):\s*)*you(?:'|’)re out of usage credits(?:[.!]\s*)?(?:\/model to switch models\.?|switch to another model(?:, or manage usage credits at https:\/\/claude\.ai\/[^\s,]+,)? to continue\.?)?\s*$/

/** Bare HTTP codes are useful SDK signals only when they are not embedded in
 * an opaque hexadecimal identity. Managed transcript errors include random
 * UUIDs, so substring matching (for example `includes("503")`) made their HTTP
 * classification random whenever a UUID happened to contain those digits.
 * The `:\d` exclusion also avoids treating a source `:line:column` as a
 * status code. */
const HTTP_401 = /(?:^|[^0-9a-f])401(?![0-9a-f]|:\d)/
const HTTP_429 = /(?:^|[^0-9a-f])429(?![0-9a-f]|:\d)/
const HTTP_500 = /(?:^|[^0-9a-f])500(?![0-9a-f]|:\d)/
const HTTP_503 = /(?:^|[^0-9a-f])503(?![0-9a-f]|:\d)/
/** A request whose input exceeds the model's context window.
 *
 *  Distinct from a rate limit in the one way that matters to a caller: waiting
 *  does not fix it. An identical retry burns a whole upstream turn to fail
 *  identically, so this must not classify as a 5xx — see the branch in
 *  classifyError for why the status code is the actual fix.
 *
 *  Wordings: the CLI's bare "Prompt is too long", the API's fuller
 *  "prompt is too long: N tokens > M maximum" (same prefix), its max_tokens
 *  phrasing (backtick-quoted upstream, matched loosely here), and the
 *  OpenAI-compatible code the openai adapter can surface.
 *
 *  Anchored per-line, tolerating the wrapper prefixes the CLI and SDK prepend —
 *  the same shape as HIT_YOUR_SPEND_LIMIT above, for the same reason. Unanchored
 *  these matched their own strings quoted inside arbitrary text: an assistant
 *  turn discussing the error, a tool_result echoing a grep hit, and a plainly
 *  negated sentence all classified as 400 before the anchor was added.
 *
 *  The asymmetry matters here more than it does for a quota refusal. A false 400
 *  tells the client the request itself is unfixable, so the retry is abandoned
 *  and legitimate work is silently dropped; a false 5xx only costs a retry.
 *
 *  `subprocess stderr` is in the wrapper list because the CLI surfaces an
 *  oversized prompt by exiting and appending it to stderr — and without this
 *  branch that shape reads as a bare code-1 exit, which the process-crash branch
 *  below reports as an auth failure telling the operator to run `claude login`. */
const OVERFLOW_PHRASES = [
  String.raw`prompt is too long`,
  String.raw`input length and .?max_tokens.? exceed context limit`,
  String.raw`context[_ ]length[_ ]exceeded`,
]

/** The resolved CLI is older than the model that was asked for. Observed
 *  verbatim from claude-code 2.1.198 asked for `claude-fable-5-1`:
 *  `API Error: 400 Claude Code 2.1.198 does not support this model; version
 *  2.1.251 or newer is required. Run 'claude update', ...`
 *
 *  Version-agnostic by design — pinning the observed pair would stop matching
 *  at the next floor bump, which is the same trap #764/#787 sprang on the
 *  rate-limit literals. `Claude Code` must sit adjacent to the phrase so that
 *  an unsupported *tool* or *flag* ("this tool does not support streaming
 *  input") cannot take the branch: that is a different failure with a
 *  different remedy. */
// Require an error-message opening, after only known SDK/CLI wrappers. A
// quoted phrase in a tool error or overload diagnostic is not this rejection:
// falsely returning 400 would prevent a legitimate retry. Only the observed
// 400 wrapper is admitted. A bare phrase on a later diagnostic line is not
// an error opening; only the server's explicit stderr marker reopens one.
const CLI_MODEL_UNSUPPORTED = new RegExp(
  String.raw`(?:^\s*|\r?\n[ \t]*subprocess stderr:\s*)`
  + String.raw`(?:(?:error|api error|claude code returned an error result|subprocess stderr):\s*(?:400\s+)?)*`
  + String.raw`claude code(?: \d[\w.+-]*)? does not support this model\b`,
)

/** Either the phrase opens a line (after the known SDK/CLI wrappers), or it
 *  opens the `message` value of an API error envelope — `API Error: 400
 *  {"type":"invalid_request_error","message":"prompt is too long: ..."}`, which
 *  is a real upstream shape and not line-anchored. Requiring the phrase to start
 *  the message value is what separates it from the same words merely quoted
 *  somewhere inside arbitrary prose. */
const CONTEXT_OVERFLOW_SIGNALS: readonly RegExp[] = OVERFLOW_PHRASES.map(
  phrase => new RegExp(
    String.raw`(?:^\s*(?:(?:error|api error|claude code returned an error result|subprocess stderr):\s*)*|"message"\s*:\s*")`
    + phrase,
    "m",
  ),
)

/**
 * Detect specific SDK errors and return helpful messages to the client.
 *
 * `model` is the resolved variant for this request, used only to target the
 * extended-context remediation hint. Optional because the outer error handler
 * may not have assigned it yet when a request fails early.
 */
export function classifyError(errMsg: string, model?: string): ClassifiedError {
  const lower = errMsg.toLowerCase()

  // Expired OAuth token (more specific than the generic auth check below)
  if (
    lower.includes("oauth token has expired")
    || lower.includes("oauth access token has expired")
    || lower.includes("not logged in")
  ) {
    return {
      status: 401,
      type: "authentication_error",
      message: "Claude OAuth token has expired and could not be refreshed automatically. Run 'claude login' in your terminal to re-authenticate."
    }
  }

  // Org-level entitlement, checked before the auth branches below: the stderr
  // shape of this refusal ends in a code-1 exit, which those branches read as
  // an expired login. billing_error rather than rate_limit_error — an access
  // switch an admin has to flip is not a spent window, so isQuotaRefusal must
  // not send the cooldown looking up a five-hour reset that never arrives —
  // and failover-eligible, because another profile in the pool may well be on
  // an organization that still allows it.
  if (SUBSCRIPTION_ACCESS_DISABLED.test(lower)) {
    return {
      status: 402,
      type: "billing_error",
      message: "This account's organization has disabled Claude subscription access for Claude Code. Ask the organization admin to re-enable it, or serve this request from an API-key profile — an identical retry on this account fails the same way."
    }
  }

  // Authentication failures
  if (HTTP_401.test(lower) || lower.includes("authentication") || lower.includes("invalid auth") || lower.includes("credentials")) {
    return {
      status: 401,
      type: "authentication_error",
      message: "Claude authentication expired or invalid. Run 'claude login' in your terminal to re-authenticate, then restart the proxy."
    }
  }

  if (REACHED_YOUR_TIER_LIMIT.test(lower)) {
    return {
      status: 429,
      type: "rate_limit_error",
      message: "Claude reported a model usage limit. Switch to another model or manage usage credits."
    }
  }

  // Rate limiting. All quota exhaustion must classify as rate_limit_error
  // (429), not generic api_error: clients back off correctly and priority
  // routing's failover keys off this class. Misclassifying costs a 500 and a
  // profile that never fails over.
  //
  // The CLI's phrasing is a moving target — "You've hit your session limit ·
  // resets <time>", the shorter "You've hit your limit", and "You've hit your
  // weekly limit" have all been observed live, each arriving as its own bug
  // report after the previous literal stopped matching (#764, #787). Match the
  // shape instead of enumerating: "hit your <anything> limit" covers the
  // variants seen so far and the daily/monthly/5-hour ones that would
  // otherwise be the next report.
  if (HTTP_429.test(lower) || lower.includes("rate limit") || lower.includes("too many requests")
    || HIT_YOUR_LIMIT.test(lower) || HIT_YOUR_SPEND_LIMIT.test(lower)
    || lower.includes("usage limit reached")
    || OUT_OF_USAGE_CREDITS.test(lower)) {
    const hint = lower.includes("1m") || lower.includes("context")
      ? extendedContextHint(model)
      : ""
    return {
      status: 429,
      type: "rate_limit_error",
      message: `Claude Max rate limit reached. Wait a moment and try again.${hint}`
    }
  }

  // Billing / subscription. Matched on phrases rather than bare tokens: an
  // error mentioning `subscription.ts`, a path under `src/billing/`, or a URL
  // containing `/payment/` is not a billing problem, and this branch runs
  // BEFORE the process-crash and max-turns branches, so it wins on any message
  // that merely contains the word. That was a wrong status code until
  // isAccountFailoverError started keying on it (#796) — at which point an
  // MCP server's stderr could mark every profile in the pool exhausted.
  if (BILLING_SIGNALS.some(rx => rx.test(lower))) {
    const extraUsage = extraUsageRefusal(errMsg)
    if (extraUsage) {
      return {
        status: 402,
        type: "billing_error",
        message: `Claude returned an Extra Usage refusal: "${extraUsage}"`
      }
    }
    return {
      status: 402,
      type: "billing_error",
      message: "Claude Max subscription issue. Check your subscription status at https://claude.ai/settings/subscription"
    }
  }

  // Context overflow. Ordered before the process-crash branch deliberately:
  // when the CLI surfaces an oversized prompt by exiting rather than returning
  // a result, that branch reads a bare code-1 exit as an auth failure and tells
  // the operator to run `claude login` — advice that cannot work and that hides
  // the real cause.
  //
  // The status code is the fix, not the wording. The default 500 reads as
  // "transient, try again" to every client retry policy, so an overflow that
  // can only ever fail identically gets replayed at full upstream cost. 400
  // says the request itself is the problem.
  // Keep Anthropic's canonical "prompt is too long" signal: clients such as
  // OpenCode use it to distinguish overflow from other invalid requests and
  // compact reactively, even below their advertised context-window threshold.
  if (CONTEXT_OVERFLOW_SIGNALS.some(rx => rx.test(lower))) {
    return {
      status: 400,
      type: "invalid_request_error",
      message: "Prompt is too long for the model's context window. Compact or trim the conversation before retrying — an identical retry fails the same way."
    }
  }

  // The resolved CLI predates the requested model. A correct package.json floor
  // does not prevent this: the floor governs only the bundled binary, and the
  // resolver may run another - the `claude` on PATH (the default), a path
  // chosen in Settings, or MERIDIAN_CLAUDE_PATH, which outranks both (#932).
  //
  // 400 for the same reason as context overflow above — upgrading the CLI is
  // the only fix, so every retry fails identically, and the default 500 reads
  // as "transient" to every client retry policy. Placed before the crash
  // branch so the same error arriving as a code-1 exit with stderr attached
  // does not get answered with `claude login`, which cannot help here.
  //
  // The CLI names both the installed and the required version; that is the
  // only actionable part of the message, so it is carried through rather than
  // replaced with generic prose.
  if (CLI_MODEL_UNSUPPORTED.test(lower)) {
    return {
      status: 400,
      type: "invalid_request_error",
      message: `${errMsg.trim()} (Meridian: the Claude Code CLI it resolved is older than the requested model. Update that installation, or choose a newer one under Settings, Claude Code Executable. MERIDIAN_CLAUDE_PATH, when set, overrides that choice.)`
    }
  }

  // SDK process crash
  // Only the SDK's own termination line names the signal, never text quoted in
  // appended subprocess stderr.
  const stoppedSignal = (errMsg.split(/subprocess stderr:/i)[0] ?? "").match(/process terminated by signal (SIGTERM|SIGKILL)\b/)?.[1]
  if (lower.includes("exited with code") || lower.includes("process exited") || stoppedSignal) {
    const codeMatch = errMsg.match(/exited with code (\d+)/)
    const code = codeMatch ? codeMatch[1] : "unknown"

    // External stops (restart or OOM kill) are transient, not expired logins.
    if (code === "143" || code === "137" || stoppedSignal) {
      const reason = stoppedSignal ? `signal ${stoppedSignal}` : `exit code ${code}`
      return {
        status: 503,
        type: "api_error",
        message: `Service temporarily unavailable: the Claude Code process serving this request was stopped by a signal (${reason}), as happens when Meridian restarts or the process is killed for memory. Retry the request.`
      }
    }

    // If stderr was captured it will be appended to the message — use it for classification
    const hasStderr = lower.includes("subprocess stderr:")
    const stderrContent = hasStderr ? lower.split("subprocess stderr:")[1]?.trim() ?? "" : ""

    // Explicit auth signal in stderr takes priority
    if (stderrContent.includes("authentication") || stderrContent.includes("401") || stderrContent.includes("oauth")) {
      return {
        status: 401,
        type: "authentication_error",
        message: "Claude authentication expired or invalid. Run 'claude login' in your terminal to re-authenticate, then restart the proxy."
      }
    }

    // Code 1 + no stderr: could be auth, but could also be a bad flag combination
    // or an environment issue. Give a less confident message and include stderr if present.
    if (code === "1" && !lower.includes("tool") && !lower.includes("mcp")) {
      const stderrHint = stderrContent ? ` Subprocess output: ${stderrContent.slice(0, 200)}` : " Run with CLAUDE_PROXY_DEBUG=1 for more detail."
      return {
        status: 401,
        type: "authentication_error",
        message: `Claude Code process exited (code 1). This is often an authentication issue — try 'claude login' and restart the proxy.${stderrHint}`
      }
    }

    return {
      status: 502,
      type: "api_error",
      message: `Claude Code process exited unexpectedly (code ${code}). Check proxy logs for details. If this persists, try 'claude login' to refresh authentication.`
    }
  }

  // The proxy's own bookkeeping locks and limits. They carry "timed out", so
  // the generic timeout branch below would answer them as a request timeout and
  // send the operator to shrink a context that has nothing to do with it. The
  // raw text names absolute host paths, so only the reason reaches the client.
  if (
    (lower.includes("timed out waiting for") && lower.includes(".lock"))
    || lower.includes("ownership backlog is full")
    || lower.includes("ownership capacity is full")
    || lower.includes("lifecycle queue capacity reached")
    || lower.includes("active lifecycle holder stalled")
  ) {
    const reason = lower.includes("ownership backlog is full")
      ? "the retirement backlog is full"
      : lower.includes("ownership capacity is full")
        ? "the ownership capacity is full"
        : lower.includes("lifecycle queue capacity reached")
          ? "the bookkeeping queue is full"
          : lower.includes("active lifecycle holder stalled")
            ? "an active bookkeeping transaction has stalled"
            : "a bookkeeping lock is busy"
    return {
      status: 503,
      type: "overloaded_error",
      message: `Meridian's session bookkeeping is saturated: ${reason}. This is proxy load, not the request; retry shortly.`
    }
  }

  // Timeout
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return {
      status: 504,
      type: "timeout_error",
      message: "Request timed out. The operation may have been too complex. Try a simpler request."
    }
  }

  // Server errors from Anthropic
  if (HTTP_500.test(lower) || lower.includes("server error") || lower.includes("internal error")) {
    return {
      status: 502,
      type: "api_error",
      message: "Claude API returned a server error. This is usually temporary — try again in a moment."
    }
  }

  // Overloaded
  if (HTTP_503.test(lower) || lower.includes("overloaded")) {
    return {
      status: 503,
      type: "overloaded_error",
      message: "Claude is temporarily overloaded. Try again in a few seconds."
    }
  }

  // Default
  return {
    status: 500,
    type: "api_error",
    message: errMsg || "Unknown error"
  }
}

/**
 * Detect errors caused by an expired or missing OAuth access token.
 * Triggers an inline token refresh + retry in server.ts.
 *
 * Patterns, in order of specificity:
 *   - "OAuth token has expired" / "OAuth access token has expired" / "Not
 *     logged in" — CLI-emitted (subprocess either got 401 with this wording
 *     from Anthropic or detected expiry locally before sending).
 *   - "invalid_token" / "token_expired" — RFC 6750 resource-server errors that
 *     can appear in the API response body.
 *   - "401" + ("authentication" | "unauthorized" | "invalid") — generic 401
 *     wrapping. Anthropic's API does not always echo the CLI-specific wording,
 *     so without this branch a stale access token returns a generic 401 to the
 *     proxy and refresh-and-retry never fires (caller sees the 401).
 *
 * False positives only cost one OAuth round-trip — the refresh is single-shot
 * per request (gated by `tokenRefreshed` in server.ts) and surfaces the
 * original error if it doesn't help.
 */
export function isExpiredTokenError(errMsg: string): boolean {
  const lower = errMsg.toLowerCase()
  if (
    lower.includes("oauth token has expired")
    || lower.includes("oauth access token has expired")
    || lower.includes("not logged in")
  ) return true
  if (lower.includes("invalid_token") || lower.includes("token_expired")) return true
  if (lower.includes("401") && (lower.includes("authentication") || lower.includes("unauthorized") || lower.includes("invalid"))) return true
  return false
}

/**
 * Why the CLI refused a --resume, as far as the refusal itself can tell:
 *
 * - "busy": the session exists and is registered as a running agent. It can
 *   be branched, so a caller out of retries may fork it.
 * - "unresumable": the session as a whole could not be opened. This is not
 *   proof that it is gone — a --resume landing while the session's previous
 *   subprocess is still exiting is refused although the session is intact —
 *   so a caller must retry before giving up on it, and has nothing to fork.
 * - "missing-message": one message inside the session is gone, so an
 *   identical attempt fails identically. Retrying is pointless.
 *
 * The three carry different recoveries, which is the whole reason they are
 * one verdict rather than scattered text matches at each call site.
 */
export type ResumeRefusal = "busy" | "unresumable" | "missing-message"

/**
 * Classify a resume failure. Returns undefined for anything that is not a
 * refusal of the resume itself (rate limits, auth, upstream faults), which
 * the caller handles on its own paths.
 *
 * The busy refusal text arrives on stderr — the SDK error itself only carries
 * the exit code — so captured stderr is part of the input.
 */
export function classifyResumeRefusal(error: unknown, stderr?: string): ResumeRefusal | undefined {
  if (isBusySessionError(error, stderr)) return "busy"
  if (stderr?.includes("No message found with message.uuid")) return "missing-message"
  if (!(error instanceof Error)) return undefined
  const msg = error.message
  if (msg.includes("No message found with message.uuid")) return "missing-message"
  if (
    msg.includes("No conversation found with session ID") ||
    msg.includes("No conversation found to continue") ||
    msg.includes("No conversations found to resume")
  ) {
    return "unresumable"
  }
  return undefined
}

/**
 * Detect the CLI's bg-agent resume refusal (#630). With
 * CLAUDE_CODE_SESSION_KIND=bg (#628 scratchpad suppression) every SDK
 * session is registered as a running background agent; a --resume spawned
 * while the previous subprocess for that session is still exiting is
 * refused with exit 1. The refusal text arrives on stderr — the SDK error
 * itself only carries the exit code — so callers pass captured stderr too.
 */
export function isBusySessionError(error: unknown, stderr?: string): boolean {
  const needle = "is currently running as a background agent"
  const msg = error instanceof Error ? error.message : String(error)
  return msg.includes(needle) || (stderr?.includes(needle) ?? false)
}

/**
 * Quick check whether an error message indicates a rate limit.
 * Used by server.ts to decide whether to retry with a smaller context window.
 */
export function isRateLimitError(errMsg: string): boolean {
  const lower = errMsg.toLowerCase()
  return lower.includes("429") || lower.includes("rate limit") || lower.includes("too many requests")
}

/**
 * Error types that exhaust the CURRENT account while leaving the rest of the
 * pool viable — priority routing's cue to try the next candidate instead of
 * handing the failure to the client.
 *
 * `rate_limit_error` is a spent quota window; `billing_error` is a lapsed
 * subscription or a declined payment method. Both are properties of the one
 * account that raised them and neither can succeed on a retry there, which is
 * exactly what makes another account worth trying.
 *
 * Deliberately absent: `authentication_error`, which the token refresh already
 * recovers in place, and the account-blind failures (`api_error`,
 * `overloaded_error`, `timeout_error`) — those say nothing about entitlement,
 * and failing over on them would spend the whole pool on one upstream hiccup
 * and leave every account marked exhausted for something none of them did.
 */
const ACCOUNT_FAILOVER_ERROR_TYPES: ReadonlySet<string> = new Set([
  "rate_limit_error",
  "billing_error",
])

/**
 * Whether a classified error type means "this account cannot serve the
 * request, another one might". Used by priority routing to decide failover.
 */
export function isAccountFailoverError(errorType: string | null | undefined): errorType is string {
  return typeof errorType === "string" && ACCOUNT_FAILOVER_ERROR_TYPES.has(errorType)
}

/**
 * Whether the refusal is the quota kind, which names its own reset — the two
 * cooldown tiers read the account's five-hour window, and only this kind has
 * anything to look up there. Lives beside the set so the type name stays
 * owned by one module: a rename that missed a caller in the orchestrator would
 * not break failover loudly, it would silently downgrade every quota cooldown
 * to the conservative default.
 */
export function isQuotaRefusal(errorType: string | null | undefined): boolean {
  return errorType === "rate_limit_error"
}

/**
 * Detect errors caused by the 1M context window requiring Extra Usage.
 * Max subscribers without Extra Usage enabled get this error when using
 * sonnet[1m] or opus[1m]. The fix is to fall back to the base model.
 */
export function isExtraUsageRequiredError(errMsg: string): boolean {
  const lower = errMsg.toLowerCase()
  return (lower.includes("extra usage") && lower.includes("1m")) || lower.includes("out of extra usage")
}

/**
 * Structured SDK-termination metadata extracted from raw error text.
 * Used by diagnosticLog to surface why the SDK subprocess ended (max_turns,
 * exit, abort) plus the captured stderr tail — info that classifyError
 * collapses into a generic api_error.
 */
export interface SdkTermination {
  reason: "max_turns" | "process_exit" | "aborted" | "upstream_idle" | "context_overflow" | "unknown"
  /** Turn count when reason=max_turns and parseable. */
  turns?: number
  /** Exit code when reason=process_exit and parseable. */
  exitCode?: number
  /** Milliseconds the upstream was silent, when reason=upstream_idle. */
  idleMs?: number
  /** Captured "Subprocess stderr: …" tail (truncated). */
  stderrTail?: string
  /** Truncated raw error message — set only when reason="unknown" so the log
   *  line stays self-contained for unrecognized SDK errors (e.g. so we can
   *  add a new pattern next time). */
  rawTail?: string
}

const STDERR_TAIL_MAX = 500
const RAW_TAIL_MAX = 300

function extractStderrTail(errMsg: string): string | undefined {
  const marker = "Subprocess stderr:"
  const idx = errMsg.indexOf(marker)
  if (idx < 0) return undefined
  const tail = errMsg.slice(idx + marker.length).trim()
  if (!tail) return undefined
  return tail.length > STDERR_TAIL_MAX ? tail.slice(0, STDERR_TAIL_MAX) : tail
}

function makeRawTail(errMsg: string): string | undefined {
  // Strip the stderr appendix; we already log it separately as stderrTail.
  const marker = "Subprocess stderr:"
  const idx = errMsg.indexOf(marker)
  const head = (idx >= 0 ? errMsg.slice(0, idx) : errMsg).trim()
  if (!head) return undefined
  return head.length > RAW_TAIL_MAX ? head.slice(0, RAW_TAIL_MAX) : head
}

/**
 * Parse the raw error message thrown by the Claude Agent SDK into structured
 * termination metadata. Pure function — no I/O.
 *
 * Returns reason="unknown" when the message doesn't match any recognized
 * pattern; callers can still log it with whatever surrounding context they have.
 */
/**
 * Can a failed passthrough turn still be delivered as a tool-use response?
 *
 * When the PreToolUse hook already captured tool calls, the client has
 * everything it needs to run them and drive the next turn — so a terminated
 * turn can end as a normal `stop_reason: "tool_use"` instead of a 500 with the
 * calls thrown away.
 *
 * `upstream_idle` qualifies for exactly the same reason as `max_turns` (#770):
 * the stall killed the stream, not the work already captured. Dropping those
 * calls is what leaves the model resuming against its own unfulfilled promise
 * and reporting that it "forgot".
 *
 * `abortIsOurs` exists because the two call sites disagree, deliberately: the
 * streaming path accepts an abort only when meridian raised it (a duplicate
 * tool_use or an early stop), since a client disconnect must never be recorded
 * as a recovered success. The non-streaming path has no client-disconnect abort
 * to distinguish and passes true.
 */
export function canRecoverCapturedToolUses(input: {
  reason: SdkTermination["reason"]
  passthrough: boolean
  capturedToolUses: number
  abortIsOurs: boolean
}): boolean {
  if (!input.passthrough) return false
  if (input.capturedToolUses <= 0) return false
  switch (input.reason) {
    case "max_turns":
    case "upstream_idle":
      return true
    case "aborted":
      return input.abortIsOurs
    default:
      return false
  }
}

/**
 * Per-block completeness record for a tool_use the client received on the
 * wire (uncaptured-recovery tracker). Populated only by real forwarding;
 * `naturalStop` is set exclusively when the block's own content_block_stop
 * was enqueued — a synthetic flush closure never counts, because a dangling
 * block's arguments may be incomplete.
 */
export interface StreamedToolBlockRecord {
  id: string
  name: string
  /** Accumulated input_json_delta partials (plus any inline start input). */
  json: string
  /** True when the block carried an inline input object at start (no deltas). */
  startedInputObject: boolean
  forwardedStart: boolean
  naturalStop: boolean
}

export interface AssistantRefusal {
  readonly stopDetails: object | null
}

/** Reads Claude Code's structured refusal row; its error text changes wording between versions. */
export function assistantRefusalOf(row: {
  readonly parent_tool_use_id?: string | null
  readonly message: { readonly stop_reason?: string | null; readonly stop_details?: unknown }
}): AssistantRefusal | null {
  if (row.parent_tool_use_id || row.message.stop_reason !== "refusal") return null
  const details = row.message.stop_details
  return { stopDetails: typeof details === "object" ? details : null }
}

/** Why a streamed-but-uncaptured tool call is not complete and executable. */
export type StreamedToolBlockVeto = "unforwarded" | "unclosed" | "incomplete_json"

/**
 * Which completeness condition a streamed-but-uncaptured tool call fails,
 * or undefined when it is complete and executable. Pure function — no I/O.
 *
 * The arguments may hold raw control characters or invalid escapes inside
 * string literals: fine-grained tool streaming passes model JSON through
 * unvalidated, and the client repairs those defects the same way
 * (see toolInputJson.ts). Truncated JSON and non-object roots still fail.
 */
export function streamedToolBlockVeto(
  record: StreamedToolBlockRecord,
): StreamedToolBlockVeto | undefined {
  if (!record.forwardedStart) return "unforwarded"
  if (!record.naturalStop) return "unclosed"
  // A block_start may carry `{}` before its actual JSON deltas. If deltas
  // arrived, validate them rather than treating that placeholder as input.
  if (!record.json.trim()) return record.startedInputObject ? undefined : "incomplete_json"
  return parseToolInputObject(record.json) ? undefined : "incomplete_json"
}

/** Is a streamed-but-uncaptured tool call complete and executable? */
export function isStreamedToolBlockComplete(
  record: StreamedToolBlockRecord,
): boolean {
  return streamedToolBlockVeto(record) === undefined
}

export type CliToolRejectionReason = "unavailable" | "unparseable_json"

export interface CliRejectedToolResult {
  id: string
  name: string
  reason: CliToolRejectionReason
}

// Claude Code refuses these calls before PreToolUse and before execution, so
// each proves the call never ran. Name dispatch: the model used a bare client
// name. Unparseable input: fine-grained streaming delivered arguments that the
// CLI could not parse (for example a raw tab inside a string). Schema
// validation failures are deliberately absent: their input parsed, so the
// call is not merely undelivered but wrong, and the model must correct it.
const CLI_REJECTION_RULES: ReadonlyArray<{ reason: CliToolRejectionReason; pattern: RegExp }> = [
  {
    reason: "unavailable",
    pattern: /^<tool_use_error>Error: No such tool available: ([^<>]+)<\/tool_use_error>$/,
  },
  {
    reason: "unparseable_json",
    pattern: /^<tool_use_error>InputValidationError: ([^\s<>]+) was called with input that could not be parsed as JSON\.\n[\s\S]*<\/tool_use_error>$/,
  },
]

/** CLI dispatch rejection with its parsed reason, keyed by the exact tool-use
 * id and name. A generic failed tool_result is not evidence that a call was
 * never executed. */
export function cliRejectedToolResultDetails(content: unknown): CliRejectedToolResult[] {
  if (!Array.isArray(content)) return []
  const rejected: CliRejectedToolResult[] = []
  for (const block of content) {
    if (!block || typeof block !== "object" || block.type !== "tool_result" ||
      block.is_error !== true || typeof block.tool_use_id !== "string" ||
      typeof block.content !== "string") continue
    for (const rule of CLI_REJECTION_RULES) {
      const name = rule.pattern.exec(block.content)?.[1]
      if (name) {
        rejected.push({ id: block.tool_use_id, name, reason: rule.reason })
        break
      }
    }
  }
  return rejected
}

/** CLI dispatch rejection, keyed by the exact tool-use id and name. A generic
 * failed tool_result is not evidence that a call was never executed. */
export function cliRejectedToolResults(content: unknown): Array<{ id: string; name: string }> {
  return cliRejectedToolResultDetails(content).map(({ id, name }) => ({ id, name }))
}

/** Carries a retryable 502 classification for a CLI-rejected unparseable tool
 * call while keeping the raw SDK termination string on `message` for logs. */
export class UnparseableToolJsonError extends Error {
  readonly classified: { status: 502; type: "api_error"; message: string }
  readonly diagnosticSuffix: string

  constructor(
    classified: { status: 502; type: "api_error"; message: string },
    upstreamMessage: string,
    diagnosticSuffix: string,
  ) {
    super(upstreamMessage)
    this.name = "UnparseableToolJsonError"
    this.classified = classified
    this.diagnosticSuffix = diagnosticSuffix
  }
}

export interface UnparseableToolJsonRejectionInput {
  reason: SdkTermination["reason"]
  passthrough: boolean
  attemptedMaxTurns: number | undefined
  capturedToolUses: number
  toolCalls: readonly { id: string; name: string }[]
  streamedBlocks?: readonly StreamedToolBlockRecord[]
  cliRejections: ReadonlyMap<string, { name: string; reason: CliToolRejectionReason }>
  uncapturedVeto?: UncapturedDeliveryVeto
  requireIncompleteJsonVeto: boolean
  classifiedError: { status: number; type: string; message: string }
}

/**
 * Replaces the generic 500 `Reached maximum number of turns (1)` fallback when
 * a single-turn passthrough query captured nothing and every tool call was
 * explicitly rejected by CLI dispatch with at least one unparseable-JSON
 * rejection. Leaves auth, billing, rate-limit, overflow, and other classified
 * errors untouched, and refuses unclosed or unforwarded streamed blocks.
 */
export function unparseableToolJsonRejectionError(
  input: UnparseableToolJsonRejectionInput,
): { status: 502; type: "api_error"; message: string } | undefined {
  if (!input.passthrough || input.reason !== "max_turns" || input.attemptedMaxTurns !== 1) return undefined
  if (input.capturedToolUses > 0 || input.toolCalls.length === 0) return undefined
  if (input.classifiedError.status !== 500 || input.classifiedError.type !== "api_error") return undefined

  if (input.requireIncompleteJsonVeto) {
    if (input.uncapturedVeto !== "incomplete_json") return undefined
    if (!input.streamedBlocks || input.streamedBlocks.length === 0) return undefined
  }

  if (input.streamedBlocks && input.streamedBlocks.length > 0) {
    let sawIncompleteJson = false
    for (const block of input.streamedBlocks) {
      const veto = streamedToolBlockVeto(block)
      if (veto === "unforwarded" || veto === "unclosed") return undefined
      if (veto === "incomplete_json") sawIncompleteJson = true
    }
    if (input.requireIncompleteJsonVeto && !sawIncompleteJson) return undefined
  }

  const unparseableNames: string[] = []
  const seenNames = new Set<string>()
  for (const call of input.toolCalls) {
    const rejection = input.cliRejections.get(call.id)
    if (!rejection || rejection.name !== call.name) return undefined
    if (rejection.reason === "unparseable_json" && !seenNames.has(call.name)) {
      seenNames.add(call.name)
      unparseableNames.push(call.name)
    }
  }
  if (unparseableNames.length === 0) return undefined

  const quoted = unparseableNames.map(name => JSON.stringify(name))
  const message = quoted.length === 1
    ? `The model called tool ${quoted[0]} with arguments that could not be parsed as JSON, so the call was rejected before execution. Retry the request.`
    : `The model called tools ${quoted.join(", ")} with arguments that could not be parsed as JSON, so the calls were rejected before execution. Retry the request.`
  return { status: 502, type: "api_error", message }
}

/**
 * Can a failed passthrough turn whose tool_use blocks fully streamed but
 * were NEVER captured by the PreToolUse hook still be delivered as a
 * tool-use response?
 *
 * Two distinct cases: a CLI dispatch rejection ("No such tool available" or
 * unparseable input, see cliRejectedToolResults) for every streamed call
 * proves none executed, even if its error results
 * settled the early-stop tracker. Separately, the opt-in abort-window path
 * covers calls that fully streamed but produced no hook or rejection result.
 * Neither case can reuse the SDK's rejected transcript; callers evict it
 * before authorizing the client to execute the tools.
 *
 * The explicit rejection holds at any turn budget this proxy set. With
 * deferred tools the budget is above one, so after the rejection the SDK
 * keeps going: the model retries under the registered name (dropped as the
 * hidden digest) or the bare name again (rejected again) until the budget
 * runs out. Neither retry reached the client or ran, and a drop can only come
 * from a call the hook saw — never from one of the rejected, forwarded calls —
 * so drops do not veto a confirmed rejection. The opt-in path has no such
 * proof and stays at the one-turn cap with no drops.
 *
 * Callers must also verify no cancellation, an open envelope and complete
 * blocks. The opt-in path additionally requires names the client declared;
 * a confirmed rejection does not, because the client answers an unknown name
 * itself and the rejection already proves the call ran nowhere.
 */
export function canRecoverUncapturedToolUses(input: UncapturedRecoveryInput): boolean {
  return uncapturedRecoveryVeto(input) === undefined
}

export type UncapturedRecoveryVeto =
  | "disabled"
  | "not_passthrough"
  | "not_max_turns"
  | "turn_budget"
  | "captured"
  | "nothing_streamed"
  | "dropped"
  | "duplicate"
  | "forced_single"
  | "early_stop"

/** Every condition the streaming caller can name in the `uncaptured_veto=`
 * log field: the predicate's vetoes, a block's vetoes, and the envelope and
 * declaration checks the caller makes itself. */
export type UncapturedDeliveryVeto =
  | UncapturedRecoveryVeto
  | StreamedToolBlockVeto
  | "envelope_unopened"
  | "stream_closed"
  | "terminal_delta"
  | "durable_writes_revoked"
  | "aborted"
  | "undeclared_tool"
  | "untracked_block"

export interface UncapturedRecoveryInput {
  reason: SdkTermination["reason"]
  passthrough: boolean
  capturedToolUses: number
  streamedToolUses: number
  droppedToolUseIds: number
  sawDuplicateToolUse: boolean
  forceSingleToolUse: boolean
  earlyStopFired: boolean
  uncapturedRecoveryEnabled: boolean
  /** Every forwarded call was explicitly rejected by CLI dispatch
   * (cliRejectedToolResults), so none of them ran. */
  confirmedToolUnavailable: boolean
  attemptedMaxTurns: number | undefined
}

/**
 * The first condition that keeps canRecoverUncapturedToolUses from
 * recovering, or undefined when it may. The name goes into the failure log,
 * so an unrecovered turn can be diagnosed from telemetry alone.
 */
export function uncapturedRecoveryVeto(input: UncapturedRecoveryInput): UncapturedRecoveryVeto | undefined {
  if (!input.uncapturedRecoveryEnabled && !input.confirmedToolUnavailable) return "disabled"
  if (!input.passthrough) return "not_passthrough"
  if (input.reason !== "max_turns") return "not_max_turns"
  if (input.attemptedMaxTurns === undefined) return "turn_budget"
  // Without an explicit rejection, only a turn this proxy capped at 1
  // qualifies; an uncapped budget that ran out is a different failure, and a
  // cap-lifted reissue is already a second attempt at recovery.
  if (!input.confirmedToolUnavailable && input.attemptedMaxTurns !== 1) return "turn_budget"
  if (input.capturedToolUses > 0) return "captured"
  if (input.streamedToolUses <= 0) return "nothing_streamed"
  if (input.droppedToolUseIds > 0 && !input.confirmedToolUnavailable) return "dropped"
  if (input.sawDuplicateToolUse) return "duplicate"
  if (input.forceSingleToolUse) return "forced_single"
  if (input.earlyStopFired && !input.confirmedToolUnavailable) return "early_stop"
  return undefined
}

export function extractSdkTermination(errMsg: string): SdkTermination {
  const stderrTail = extractStderrTail(errMsg)

  // Look at both the wrapper text and the stderr tail when classifying
  // (the SDK sometimes emits the operative phrase only into stderr).
  const haystack = `${errMsg}\n${stderrTail ?? ""}`
  const lower = haystack.toLowerCase()

  // Meridian's own terminations, not the SDK's. guardUpstreamIdle raises this
  // when the model stream goes quiet past the limit; the message matches none
  // of the SDK needles below, so it used to land on "unknown" — which excludes
  // it from canRecoverAsToolUse and silently DISCARDS any tool_use blocks the
  // PreToolUse hook had already captured (#770). The client then never sees the
  // calls, and the next turn resumes against a history where the model promised
  // work it never appears to have requested.
  if (lower.includes("upstream idle for")) {
    const m = haystack.match(/upstream idle for (\d+)ms/i)
    return {
      reason: "upstream_idle",
      ...(m ? { idleMs: Number(m[1]) } : {}),
      ...(stderrTail ? { stderrTail } : {}),
    }
  }

  if (lower.includes("reached maximum number of turns")) {
    const m = haystack.match(/Reached maximum number of turns \((\d+)\)/i)
    return {
      reason: "max_turns",
      ...(m ? { turns: Number(m[1]) } : {}),
      ...(stderrTail ? { stderrTail } : {}),
    }
  }

  // Same ordering rationale as classifyError: an oversized prompt that arrives
  // as a process exit must name the overflow, not the exit, or the diagnostic
  // log points at the wrong thing.
  if (CONTEXT_OVERFLOW_SIGNALS.some(rx => rx.test(lower))) {
    return {
      reason: "context_overflow",
      ...(stderrTail ? { stderrTail } : {}),
    }
  }

  if (lower.includes("exited with code") || lower.includes("process exited")) {
    const m = haystack.match(/exited with code (\d+)/i)
    return {
      reason: "process_exit",
      ...(m ? { exitCode: Number(m[1]) } : {}),
      ...(stderrTail ? { stderrTail } : {}),
    }
  }

  if (lower.includes("aborterror") || /\baborted\b/.test(lower)) {
    return {
      reason: "aborted",
      ...(stderrTail ? { stderrTail } : {}),
    }
  }

  const rawTail = makeRawTail(errMsg)
  return {
    reason: "unknown",
    ...(stderrTail ? { stderrTail } : {}),
    ...(rawTail ? { rawTail } : {}),
  }
}

/**
 * Render an SdkTermination plus request context as a single greppable log line.
 * Matches the key=value style used by token-health diagnostic messages so all
 * /telemetry/logs entries are uniform.
 *
 * Session IDs are truncated to 8 chars to keep lines short — full IDs are
 * already on the parent telemetry record.
 */
export function formatSdkTermination(
  t: SdkTermination,
  ctx: {
    model?: string
    requestSource?: string
    isResume?: boolean
    hasDeferredTools?: boolean
    sdkSessionId?: string
    /** Abort-cause snapshot: which Meridian-linked producer fired, if any. */
    abort?: AbortCauseSnapshot
  },
): string {
  const parts: string[] = [`reason=${t.reason}`]
  if (t.turns !== undefined) parts.push(`turns=${t.turns}`)
  if (t.exitCode !== undefined) parts.push(`exit=${t.exitCode}`)
  if (ctx.model) parts.push(`model=${ctx.model}`)
  if (ctx.requestSource) parts.push(`source=${ctx.requestSource}`)
  if (ctx.isResume !== undefined) parts.push(`resume=${ctx.isResume}`)
  if (ctx.hasDeferredTools !== undefined) parts.push(`deferred=${ctx.hasDeferredTools}`)
  if (ctx.sdkSessionId) parts.push(`session=${ctx.sdkSessionId.slice(0, 8)}`)
  if (ctx.abort) {
    // `none` means no Meridian-linked abort fired — the marker that
    // discriminates the uncaptured-tool-turn incident from a genuine client
    // or watchdog cancellation. It is NOT proof the CLI never aborted.
    parts.push(`abort=${ctx.abort.cause}`)
  }
  if (t.rawTail) parts.push(`raw=${JSON.stringify(t.rawTail)}`)
  if (t.stderrTail) parts.push(`stderr=${JSON.stringify(t.stderrTail)}`)
  return `sdk_termination ${parts.join(" ")}`
}

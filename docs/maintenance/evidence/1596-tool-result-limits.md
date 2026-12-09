# PR #1596 Verification Record (`split/tool-result-limits`)

- **Summary:** Client `tool_result` size limits are opt-in and disabled by default (`unset` `MERIDIAN_MAX_TOOL_RESULT_PCT`, `MERIDIAN_MAX_TURN_RESULTS_PCT`, and `MERIDIAN_MAX_TOOL_RESULT_BYTES`). When configured, Meridian enforces strict per-result and per-turn UTF-8 byte bounds across text, non-text/media blocks, and emitted notices using code-point/UTF-8-safe slicing (`sliceUtf8Safe`), maintains byte-for-byte resume/fresh-replay parity across append-only continuations, consecutive user turns, and pre-coalesced checkpoint batches (`priorSameTurnPrefix` + uncoalesced checkpoint capping), emits out-of-band `x-meridian-tool-results-withheld*` response headers across `/v1/messages`, `/v1/chat/completions`, and `/v1/responses`, and gates inline `[meridian] Withheld …` prose notes behind `MERIDIAN_TOOL_RESULT_NOTE=1` with suppression on structured output, auxiliary/keyless calls, tool-only turns, and `MERIDIAN_NO_TOOL_RESULT_NOTE=1`.
- **Escrowed Harness:** [`scripts/e2e-zed-client.mjs`](../../../scripts/e2e-zed-client.mjs)
- **Tested Code Commit:** `aa70b28150b53596a3d8ad396787944a11d59285` (built `dist/server.js`, clean source against PR baseline `f5ccb72449f908a8d1abe1bbc98353b1ffe3abb6`)
- **Runtime / Toolchain Tuple:** Node `v22.23.5`, Bun `1.4.3`, `@anthropic-ai/claude-agent-sdk` `^0.2.141`, model `claude-sonnet-5`

## Isolated Live Model Run (`scripts/e2e-zed-client.mjs`)

Executed under an isolated `HOME` / `TMPDIR` / `XDG_*` / `CLAUDE_CONFIG_DIR` sandbox with a read-only (`MERIDIAN_CREDENTIALS_READONLY=1`), access-token-only OAuth snapshot (`refreshToken: ""`, scratch removed immediately on exit):

```bash
node scripts/e2e-zed-client.mjs
```

Result: **`pass: true`** (`adapter: "zed"`, thread `thread-928eb986-26cc-49f2-b4e3-7c08a849f972`, root session `c785ea7b-9771-4637-a130-0505eb5e4d78`, entrypoint `dist/server.js`).

| Step | Lineage | Cached tokens | Finish | Withheld headers (`count` / `live` / `tools`) | Outcome |
|---|---|---:|---|---|---|
| `turn-1` (limits off) | `new` | 0 | `stop` | `null` | Answered `ALPHA`; created isolated workdir |
| `title-one-shot` (limits off) | `new` | 0 | `stop` | `null` | Separate session `268d3883-89b9-45b9-b9d8-17ef72faedf7` (no resume) |
| `turn-2-tool-call` (limits off) | `continuation` | 13442 | `tool_calls` | `null` | Called `terminal` (`echo hi`, numeric `timeout_ms: 5000`) |
| `turn-3-tool-result` (limits off) | `continuation` | 13496 | `stop` | `null` | Returned `hi` |
| `turn-4-tool-call` | `continuation` | 13618 | `tool_calls` | `null` | Called `terminal` (`cat build.log`) |
| `turn-4-oversized-result` (`PCT=5`, `NOTE=1`, 300 KB result) | `continuation` | 13661 | `tool_calls` | `1` / `1` / `terminal` | Proxy withheld 300 KB result (> 100 KB limit), emitted `x-meridian-tool-results-withheld*` headers; Claude narrowed retry to `tail -c 2000 build.log` |
| `turn-4-narrowed-result` | `continuation` | 15884 | `stop` | `null` | Narrowed `"last line: build ok"` passed untouched with warm cache reuse and answered in prose |
| `turn-5-opt-in-note` (`PCT=5`, `NOTE=1`, no tools) | `new` | 0 | `stop` | `1` / `1` / `terminal` | Streamed prose started with `[meridian] Withheld 1 tool result before they reached the model: terminal 300 KB. Limit: 100 KB per result (` |

## Local Verification Checks

- `npm run typecheck`: passed (`exit 0`)
- `bun test src/__tests__/tool-result-limits.test.ts src/__tests__/proxy-zed-tool-result-limits.test.ts src/__tests__/passthrough-early-stop.test.ts src/__tests__/zed-adapter.test.ts src/__tests__/replay-budget.test.ts src/__tests__/openai-responses.test.ts src/__tests__/session-lineage.test.ts`: **224 pass, 0 fail** (`1001 expect()` calls)
- `npm run build`: passed (certified build for `dist/server.js`)

# PR #1597 Verification Record (`split/compaction-note`)

- **Summary:** SDK `system`/`compact_boundary` compactions are always logged (`context_compacted` in `/telemetry/logs`, `session.context_compacted` in structured logs) and exposed via out-of-band `x-meridian-context-compacted` and `x-meridian-context-compacted-trigger` headers on non-stream JSON responses (`/v1/messages`, `/v1/chat/completions`, `/v1/responses`). Inline `[meridian] Claude Code compacted …` notes are **opt-in and disabled by default** (`MERIDIAN_COMPACTION_NOTE=1`, overridden off by `MERIDIAN_NO_COMPACTION_NOTE=1`), buffered cleanly so they never split open SSE content blocks or pollute tool-only turns, skipped on failed `result.is_error` and `stop_reason: "refusal"` turns (completely on non-stream/unstreamed paths; unemitted/trailing/compaction-only on live streams) and retried attempts, and suppressed on structured output, auxiliary/keyless requests, and tool-only turns.
- **Escrowed Harness:** [`scripts/e2e-zed-client.mjs`](../../../scripts/e2e-zed-client.mjs) (headless adapter/wire-protocol live gate driving `Zed/1.25.3` Chat Completions requests through the built proxy and installed SDK)
- **Tested Code Commit:** `5f084d912000ee18fd7a5d82d5b02735de2448ad` (`build.sourceHash: 2bd3edac9ec2ab97404b9f1bd88288d5c6a0f08e600a909198ad24db2d3c53d8`, `certification: verified`; `dirty: true` solely from pre-existing untracked `node_modules` symlink) against `origin/main` `dad8ae356e1398ce17d46df4211e797a37dcfaee`
- **Runtime / Toolchain Tuple:** Node `v22.23.5`, Bun `1.4.3`, installed `@anthropic-ai/claude-agent-sdk` `0.2.141` (declared `^0.2.141`), model `claude-sonnet-5`

## Isolated Headless Live Model Run (`scripts/e2e-zed-client.mjs`)

Executed under an isolated `HOME` / `TMPDIR` / `XDG_*` / `CLAUDE_CONFIG_DIR` sandbox with a read-only (`MERIDIAN_CREDENTIALS_READONLY=1`), access-token-only OAuth snapshot (`refreshToken: ""`, scratch removed immediately on exit):

```bash
node scripts/e2e-zed-client.mjs
```

Result: **`pass: true`** (`adapter: "zed"`, `node: "v22.23.5"`, `sdk: "0.2.141"`, `sdkDeclared: "^0.2.141"`, `build.sha: "5f084d912000ee18fd7a5d82d5b02735de2448ad"`, `build.sourceHash: "2bd3edac9ec2ab97404b9f1bd88288d5c6a0f08e600a909198ad24db2d3c53d8"`, thread `thread-fe12420b-7af7-4e42-a07d-86209d8429b2`, root session `69f252dd-686d-46a1-814b-debd4d79c0ab`, entrypoint `dist/server.js`).

| Step | Lineage | Cached tokens | Finish | Compaction headers (`count` / `trigger`) | Outcome |
|---|---|---:|---|---|---|
| `turn-1` (defaults off) | `new` | 0 | `stop` | `null` | Answered `ALPHA`; created isolated workdir |
| `title-one-shot` (defaults off) | `new` | 0 | `stop` | `null` | Separate session `7f5fe56a-70d9-4262-ab13-25ac04f395e7` (`Reply ALPHA Request`) |
| `turn-2-tool-call` (defaults off) | `continuation` | 13442 | `tool_calls` | `null` | Called `terminal` (`echo hi`, numeric `timeout_ms: 5000`) |
| `turn-3-tool-result` (defaults off) | `continuation` | 13496 | `stop` | `null` | Returned `` `hi` `` |
| `turn-4-tool-call` | `continuation` | 13706 | `tool_calls` | `null` | Called `terminal` (`cat build.log`) |
| `turn-4-oversized-result` (`PCT=5`, `NOTE=1`) | `continuation` | 13751 | `tool_calls` | `null` | Withheld `300 KB` (`withheld: 1/1/terminal`); Claude narrowed to `wc -l build.log && tail -c 2000 build.log` |
| `turn-4-narrowed-result` | `continuation` | 15974 | `stop` | `null` | Narrowed output passed cleanly with warm cache |
| `turn-5-opt-in-note` (`PCT=5`, `NOTE=1`) | `new` | 0 | `stop` | `null` | Deterministic `[meridian] Withheld 1 tool result …` + headers |
| `turn-6-compact` (`MERIDIAN_COMPACTION_NOTE=1`, stream) | `continuation` | 0 | `stop` | `null` *(SSE)* | `/compact` emitted `[meridian] Claude Code compacted this conversation's context on request: 16,175 tokens before, 2,478 tokens after.` with `finish_reason: "stop"` |
| `turn-7-after-compaction` | `continuation` | 12740 | `stop` | `null` | Compacted thread recalled `ALPHA` with warm cache |
| `turn-8-seed` (fresh off-thread) | `new` | 12227 | `stop` | `null` | Answered `BETA` |
| `turn-8-compact-default-off` (`MERIDIAN_COMPACTION_NOTE` unset, non-stream) | `continuation` | 0 | `stop` | `1` / `manual` | Out-of-band `x-meridian-context-compacted: 1` + `x-meridian-context-compacted-trigger: manual`; zero `[meridian]` prose |

## Scope & Remaining Missing Evidence

- **What this run establishes:** End-to-end Meridian `dist/server.js`, `adapters/zed.ts`, installed Claude Agent SDK `0.2.141`, and live `claude-sonnet-5` behavior under Zed `Zed/1.25.3` Chat Completions requests on Linux (including live `/compact` `compact_boundary` streaming, opt-in note formatting, `ALPHA` recall across compaction, and default-OFF silence + out-of-band headers).
- **Explicit missing interactive GUI evidence:** Interactive desktop Zed GUI rendering (`Zed.exe` UI panel on Windows) was not executed in this headless Linux review environment and remains explicitly unverified at the desktop GUI layer. Default-OFF behavior ensures interactive clients are unchanged unless `MERIDIAN_COMPACTION_NOTE=1` is opted in.

## Local Verification Checks

- `npm run typecheck`: passed (`exit 0`)
- `bun test src/__tests__/compaction-note.test.ts src/__tests__/proxy-zed-compaction-note.test.ts src/__tests__/tool-result-limits.test.ts src/__tests__/proxy-zed-tool-result-limits.test.ts src/__tests__/zed-adapter.test.ts src/__tests__/openai-responses.test.ts`: **122 pass, 0 fail** (`881 expect()` calls)
- `npm run build`: passed (`Certified local build 3` for `dist/server.js`)
- `git diff --check origin/main..HEAD`: passed (`exit 0`)

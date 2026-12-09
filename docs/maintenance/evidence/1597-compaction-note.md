# PR #1597 Verification Record (`split/compaction-note`)

- **Summary:** SDK `system`/`compact_boundary` compactions are always logged (`context_compacted` in `/telemetry/logs`, `session.context_compacted` in structured logs) and exposed via out-of-band `x-meridian-context-compacted` and `x-meridian-context-compacted-trigger` headers on non-stream JSON responses (`/v1/messages`, `/v1/chat/completions`, `/v1/responses`). Inline `[meridian] Claude Code compacted …` notes are **opt-in and disabled by default** (`MERIDIAN_COMPACTION_NOTE=1`, overridden off by `MERIDIAN_NO_COMPACTION_NOTE=1`), buffered cleanly so they never split open SSE content blocks or pollute tool-only turns, skipped on failed `result.is_error` turns and retried attempts, and suppressed on structured output, auxiliary/keyless requests, and tool-only turns.
- **Escrowed Harness:** [`scripts/e2e-zed-client.mjs`](../../../scripts/e2e-zed-client.mjs)
- **Tested Code Commit:** `54fd27f9a91fae000e20e1260e6022b01e01e582` (`build.sourceHash: c7ede37fc152055968b58f14e12f5fb31af7c3baf1b4bd9638fb2cb6809317c2`, `certification: verified`; `dirty: true` solely from pre-existing untracked `node_modules` symlink) against `origin/main` `dad8ae356e1398ce17d46df4211e797a37dcfaee`
- **Runtime / Toolchain Tuple:** Node `v22.23.5`, Bun `1.4.3`, `@anthropic-ai/claude-agent-sdk` `^0.2.141`, model `claude-sonnet-5`

## Isolated Live Model Run (`scripts/e2e-zed-client.mjs`)

Executed under an isolated `HOME` / `TMPDIR` / `XDG_*` / `CLAUDE_CONFIG_DIR` sandbox with a read-only (`MERIDIAN_CREDENTIALS_READONLY=1`), access-token-only OAuth snapshot (`refreshToken: ""`, scratch removed immediately on exit):

```bash
node scripts/e2e-zed-client.mjs
```

Result: **`pass: true`** (`adapter: "zed"`, `node: "v22.23.5"`, `sdk: "^0.2.141"`, `build.sha: "54fd27f9a91fae000e20e1260e6022b01e01e582"`, `build.sourceHash: "c7ede37fc152055968b58f14e12f5fb31af7c3baf1b4bd9638fb2cb6809317c2"`, thread `thread-ef00ac9f-6029-48c8-a679-163714bbc82e`, root session `3e04dd2e-55ac-4a28-878f-02988402694f`, entrypoint `dist/server.js`).

| Step | Lineage | Cached tokens | Finish | Compaction headers (`count` / `trigger`) | Outcome |
|---|---|---:|---|---|---|
| `turn-1` (defaults off) | `new` | 0 | `stop` | `null` | Answered `ALPHA`; created isolated workdir |
| `title-one-shot` (defaults off) | `new` | 0 | `stop` | `null` | Separate session `4169fa9f-609f-417d-86e7-d9eaf52195b0` (`Reply Alpha Request`) |
| `turn-2-tool-call` (defaults off) | `continuation` | 13436 | `tool_calls` | `null` | Called `terminal` (`echo hi`, numeric `timeout_ms: 5000`) |
| `turn-3-tool-result` (defaults off) | `continuation` | 13490 | `stop` | `null` | Returned `` Output: `hi` `` |
| `turn-4-tool-call` | `continuation` | 13612 | `tool_calls` | `null` | Called `terminal` (`cat build.log`) |
| `turn-4-oversized-result` (`PCT=5`, `NOTE=1`) | `continuation` | 13660 | `tool_calls` | `null` | Withheld `300 KB` (`withheld: 1/1/terminal`); Claude narrowed to `grep -niE "error\|warn\|fail" build.log \| head -50` |
| `turn-4-narrowed-result` | `continuation` | 15883 | `stop` | `null` | Narrowed output passed cleanly with warm cache |
| `turn-5-opt-in-note` (`PCT=5`, `NOTE=1`) | `new` | 0 | `stop` | `null` | Deterministic `[meridian] Withheld 1 tool result …` + headers |
| `turn-6-compact` (`MERIDIAN_COMPACTION_NOTE=1`, stream) | `continuation` | 0 | `stop` | `null` *(SSE)* | `/compact` emitted `[meridian] Claude Code compacted this conversation's context on request: 16,129 tokens before, 2,451 tokens after.` with `finish_reason: "stop"` |
| `turn-7-after-compaction` | `continuation` | 12735 | `stop` | `null` | Compacted thread recalled `ALPHA` with warm cache |
| `turn-8-seed` (fresh off-thread) | `new` | 12222 | `stop` | `null` | Answered `BETA` |
| `turn-8-compact-default-off` (`MERIDIAN_COMPACTION_NOTE` unset, non-stream) | `continuation` | 0 | `stop` | `1` / `manual` | Out-of-band `x-meridian-context-compacted: 1` + `x-meridian-context-compacted-trigger: manual`; zero `[meridian]` prose |

## Local Verification Checks

- `npm run typecheck`: passed (`exit 0`)
- `bun test src/__tests__/compaction-note.test.ts src/__tests__/proxy-zed-compaction-note.test.ts src/__tests__/tool-result-limits.test.ts src/__tests__/proxy-zed-tool-result-limits.test.ts src/__tests__/zed-adapter.test.ts src/__tests__/openai-responses.test.ts`: **122 pass, 0 fail** (`873 expect()` calls)
- `npm run build`: passed (`Certified local build 2` for `dist/server.js`)
- `git diff --check origin/main..HEAD`: passed (`exit 0`)

# A cold Oh My Pi side-call fork writes at the default cache tier

Live runs on 2026-12-02, Linux x64, Node 24.22.3, omp 19.4.1, Claude Code
2.1.322, model `opus[1m]` (`anthropic/claude-opus-5-5`), one Claude Max
profile pinned with `x-meridian-profile`. Two isolated Meridians ran side by
side, each with its own `MERIDIAN_CONFIG_DIR` and `MERIDIAN_SESSION_DIR` and
`MERIDIAN_CREDENTIALS_READONLY=1`: upstream main `4c345af6` on 3792
(`before-*`) and this branch on 3791 (`after-*`).

Each instance got the same sequence through the real omp client:

1. 12:27:39, `omp -p`: a first turn with a ~33k-token unique prompt.
2. 13:30:00, 62 minutes later, so the conversation's one-hour cache and the
   mapping's `lastUsedAt` are both past an hour: `omp -p -c` with a hook that
   sends a side call through `runEphemeralTurn` from `before_agent_start`,
   then the turn itself.
3. Seconds later, the same again: a side call over a warm conversation.

| Request | main `4c345af6` | this branch |
|---|---|---|
| 1. first turn | read 10k, wrote 32k | read 10k, wrote 33k |
| 2. side call, cold | `auxiliary=fork`, wrote 43k, 0% | `auxiliary=fork:cold`, wrote 43k, 0% |
| 2. turn after it | **read 10k, wrote 33k** | **read 42k, wrote 581** |
| 3. side call, warm | `auxiliary=fork`, read 43k, wrote 128 | `auxiliary=fork`, read 43k, wrote 127 |
| 3. turn after it | read 43k, wrote 25 | read 43k, wrote 24 |

On main the cold fork wrote the history at the 5-minute tier and the turn
after it, at the one-hour tier, read only the system prompt and tools and
wrote the conversation again. With the change the cold fork writes at the
CLI's default tier and the turn reads it. A warm fork still runs with the
5-minute pin and reads the conversation's cache on both builds.

Both side calls answered omp on both builds (`*-side-calls.jsonl`). The logs
hold Meridian's request and usage lines for the conversation's requests only,
with the concurrency counters removed. No credentials appear in them.

`final-*` is the same sequence on the branch's final head, after review fixes
moved the pin decision behind the final resume check (first turn 13:35:48,
side call 14:37:50): `auxiliary=fork:cold` wrote 43k, the turn after it read
42k and wrote 581, the warm side call read 43k and wrote 128, the turn after
it read 43k and wrote 25.

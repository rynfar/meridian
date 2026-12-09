import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { clearOAuthUsageForProfile, fetchOAuthUsageResult, resetOAuthUsageCache } from "../proxy/oauthUsage"
import type { CredentialStore } from "../proxy/tokenRefresh"

describe("OAuth usage 429 cooldown", () => {
  let now: number
  let calls: number
  let respond: () => Response
  let clock: ReturnType<typeof spyOn<typeof Date, "now">>
  let random: ReturnType<typeof spyOn<typeof Math, "random">>
  let diagnostics: ReturnType<typeof spyOn<typeof console, "error">>
  const store: CredentialStore = {
    async read() {
      return { claudeAiOauth: {
        accessToken: "fake-access", refreshToken: "fake-refresh", expiresAt: now + 3_600_000,
      } }
    },
    async write() { return false },
  }
  const opts = {
    force: true,
    profileId: "limited",
    store,
    refreshImpl: async () => false,
    fetchImpl: async () => { calls += 1; return respond() },
  }
  const usage = { seven_day: { utilization: 12, resets_at: null } }

  beforeEach(() => {
    resetOAuthUsageCache()
    now = 1_700_000_000_000
    calls = 0
    respond = () => new Response("rate limited", { status: 429 })
    clock = spyOn(Date, "now").mockImplementation(() => now)
    random = spyOn(Math, "random").mockReturnValue(0.5)
    diagnostics = spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    clock.mockRestore()
    random.mockRestore()
    diagnostics.mockRestore()
    resetOAuthUsageCache()
  })

  test.each(["3600", "31536000"])("caps Retry-After of %s seconds at 15 minutes without jitter", async (hint) => {
    respond = () => calls === 1
      ? new Response("rate limited", { status: 429, headers: { "Retry-After": hint } })
      : Response.json(usage)
    await fetchOAuthUsageResult(opts)
    now += 15 * 60_000 - 1
    expect((await fetchOAuthUsageResult(opts)).error).toBe("rate_limited")
    expect(calls).toBe(1)
    now += 1
    expect((await fetchOAuthUsageResult(opts)).snapshot?.windows[0]?.utilization).toBe(0.12)
    expect(calls).toBe(2)
    expect(random).not.toHaveBeenCalled()
  })

  test("honours an HTTP-date Retry-After", async () => {
    // Given the alternate valid header form.
    const retryAt = now + 10 * 60_000
    respond = () => calls === 1
      ? new Response("rate limited", { status: 429, headers: { "Retry-After": new Date(retryAt).toUTCString() } })
      : Response.json(usage)
    await fetchOAuthUsageResult(opts)
    // When one millisecond remains, the request is suppressed.
    now = retryAt - 1
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(1)
    // Then the date boundary permits one fresh reading.
    now += 1
    expect((await fetchOAuthUsageResult(opts)).snapshot).not.toBeNull()
    expect(calls).toBe(2)
  })

  test.each([undefined, "invalid", "0"])("escalates without a usable Retry-After (%s)", async (hint) => {
    // Given repeated 429s and midpoint jitter (the nominal delay).
    respond = () => new Response("rate limited", {
      status: 429, headers: hint === undefined ? {} : { "Retry-After": hint },
    })
    await fetchOAuthUsageResult(opts)
    // When each cooldown elapses, the next no-hint delay doubles to its cap.
    for (const [index, wait] of [60_000, 120_000, 240_000, 480_000, 900_000, 900_000].entries()) {
      now += wait - 1
      await fetchOAuthUsageResult(opts)
      await fetchOAuthUsageResult({ ...opts, force: false })
      // Then suppressed polls add neither upstream calls nor escalation.
      expect(calls).toBe(index + 1)
      now += 1
      expect((await fetchOAuthUsageResult(opts)).error).toBe("rate_limited")
      expect(calls).toBe(index + 2)
    }
  })

  test.each([
    { sample: 0, waits: [60_000, 96_000, 192_000, 384_000, 720_000] },
    { sample: 0.5, waits: [60_000, 120_000, 240_000, 480_000, 900_000] },
    { sample: 1, waits: [72_000, 144_000, 288_000, 576_000, 900_000] },
  ])("bounds jitter at random sample $sample", async ({ sample, waits }) => {
    // Given the lower, midpoint or upper random bound.
    random.mockReturnValue(sample)
    await fetchOAuthUsageResult(opts)
    // When retrying successive 429s, jitter does not compound or cross caps.
    for (const [index, wait] of waits.entries()) {
      now += wait - 1
      await fetchOAuthUsageResult(opts)
      // Then each observed boundary is inside [floor, cap] and +/-20% of nominal.
      expect(calls).toBe(index + 1)
      now += 1
      await fetchOAuthUsageResult(opts)
      expect(calls).toBe(index + 2)
    }
  })

  test("resets escalation after success", async () => {
    // Given two consecutive no-hint refusals.
    await fetchOAuthUsageResult(opts)
    now += 60_000
    await fetchOAuthUsageResult(opts)
    now += 120_000
    // When a reading succeeds before another refusal.
    respond = () => Response.json(usage)
    expect((await fetchOAuthUsageResult(opts)).failure).toBeNull()
    respond = () => new Response("rate limited", { status: 429 })
    expect((await fetchOAuthUsageResult(opts)).failure?.consecutiveFailures).toBe(1)
    // Then the next wait is the initial 60s, not the previous doubled wait.
    now += 60_000 - 1
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(4)
    now += 1
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(5)
  })

  test("keeps escalation independent per profile", async () => {
    // Given one profile already on its second refusal.
    await fetchOAuthUsageResult(opts)
    now += 60_000
    await fetchOAuthUsageResult(opts)
    const other = { ...opts, profileId: "other" }
    // When a second profile receives its first refusal.
    await fetchOAuthUsageResult(other)
    now += 60_000
    // Then only that profile can retry at its initial delay.
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(3)
    await fetchOAuthUsageResult(other)
    expect(calls).toBe(4)
    now += 60_000
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(5)
  })

  test("clearing a profile resets its escalation", async () => {
    await fetchOAuthUsageResult(opts)
    now += 60_000
    await fetchOAuthUsageResult(opts)
    clearOAuthUsageForProfile("limited")
    await fetchOAuthUsageResult(opts)
    now += 60_000 - 1
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(3)
    now += 1
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(4)
  })

  test("caps no-hint exponential backoff at configured staleMaxMs while preserving a cached snapshot", async () => {
    // Given a last-good snapshot and a 90s stale window with 60s floor.
    respond = () => Response.json(usage)
    const seeded = await fetchOAuthUsageResult(opts)
    expect(seeded.snapshot?.windows[0]?.utilization).toBe(0.12)

    // Even at maximum positive jitter (+20%), no-hint escalation must stay <= 90s.
    random.mockReturnValue(1)
    respond = () => new Response("rate limited", { status: 429 })
    const shortOpts = { ...opts, staleMaxMs: 90_000, rateLimitBackoffMs: 60_000 }

    // 1st 429: 60s nominal * 1.2 = 72s (< 90s)
    const r1 = await fetchOAuthUsageResult(shortOpts)
    expect(r1.snapshot?.windows[0]?.utilization).toBe(0.12)
    now += 72_000 - 1
    await fetchOAuthUsageResult(shortOpts)
    expect(calls).toBe(2)

    // 2nd 429: min(90s, 144s) = 90s, not 144s; retry is unlocked at the 90s cap boundary.
    now += 1
    await fetchOAuthUsageResult(shortOpts)
    expect(calls).toBe(3)
    now += 90_000 - 1
    await fetchOAuthUsageResult(shortOpts)
    expect(calls).toBe(3)

    now += 1
    respond = () => Response.json({ seven_day: { utilization: 25, resets_at: null } })
    const recovered = await fetchOAuthUsageResult(shortOpts)
    expect(recovered.snapshot?.windows[0]?.utilization).toBe(0.25)
    expect(calls).toBe(4)
  })

  test("prefers configured floor above staleMaxMs and caps floors above 15 minutes", async () => {
    random.mockReturnValue(1)

    // Floor > staleMaxMs: both hinted and unhinted 429s wait at least the floor (60s).
    const floorWins = { ...opts, profileId: "floor-wins", staleMaxMs: 30_000, rateLimitBackoffMs: 60_000 }
    await fetchOAuthUsageResult(floorWins)
    now += 60_000 - 1
    await fetchOAuthUsageResult(floorWins)
    expect(calls).toBe(1)
    now += 1
    respond = () => new Response("rate limited", { status: 429, headers: { "Retry-After": "120" } })
    await fetchOAuthUsageResult(floorWins)
    expect(calls).toBe(2)
    now += 60_000 - 1
    await fetchOAuthUsageResult(floorWins)
    expect(calls).toBe(2)
    now += 1
    await fetchOAuthUsageResult(floorWins)
    expect(calls).toBe(3)

    // Floor > 15m: both unhinted and hinted 429s clamp at 15 minutes.
    const capWins = { ...opts, profileId: "cap-wins", rateLimitBackoffMs: 3_600_000 }
    respond = () => new Response("rate limited", { status: 429 })
    await fetchOAuthUsageResult(capWins)
    now += 15 * 60_000 - 1
    await fetchOAuthUsageResult(capWins)
    expect(calls).toBe(4)
    now += 1
    respond = () => new Response("rate limited", { status: 429, headers: { "Retry-After": "3600" } })
    await fetchOAuthUsageResult(capWins)
    expect(calls).toBe(5)
    now += 15 * 60_000 - 1
    await fetchOAuthUsageResult(capWins)
    expect(calls).toBe(5)
    now += 1
    await fetchOAuthUsageResult(capWins)
    expect(calls).toBe(6)
  })

  test("rateLimitBackoffMs: 0 disables unhinted throttling while honoring Retry-After up to cap", async () => {
    const zeroFloor = { ...opts, profileId: "zero-floor", rateLimitBackoffMs: 0, staleMaxMs: 120_000 }
    await fetchOAuthUsageResult(zeroFloor)
    await fetchOAuthUsageResult(zeroFloor)
    expect(calls).toBe(2)

    respond = () => new Response("rate limited", { status: 429, headers: { "Retry-After": "300" } })
    await fetchOAuthUsageResult(zeroFloor)
    expect(calls).toBe(3)
    now += 120_000 - 1
    await fetchOAuthUsageResult(zeroFloor)
    expect(calls).toBe(3)
    now += 1
    await fetchOAuthUsageResult(zeroFloor)
    expect(calls).toBe(4)
  })

  test.each([
    { label: "negative", rateLimitBackoffMs: -5000, staleMaxMs: -1 },
    { label: "NaN", rateLimitBackoffMs: Number.NaN, staleMaxMs: Number.NaN },
  ])("$label options fall back to defaults without disabling throttling", async ({ rateLimitBackoffMs, staleMaxMs }) => {
    const invalidOpts = { ...opts, profileId: `invalid-${rateLimitBackoffMs}`, rateLimitBackoffMs, staleMaxMs }
    await fetchOAuthUsageResult(invalidOpts)
    now += 60_000 - 1
    await fetchOAuthUsageResult(invalidOpts)
    expect(calls).toBe(1)
    now += 1
    respond = () => new Response("rate limited", { status: 429, headers: { "Retry-After": "3600" } })
    await fetchOAuthUsageResult(invalidOpts)
    expect(calls).toBe(2)
    now += 15 * 60_000 - 1
    await fetchOAuthUsageResult(invalidOpts)
    expect(calls).toBe(2)
    now += 1
    await fetchOAuthUsageResult(invalidOpts)
    expect(calls).toBe(3)
  })

  test("preserves no-hint escalation across hinted 429s and non-429 errors until 200", async () => {
    await fetchOAuthUsageResult(opts) // backoff becomes 60s
    now += 60_000
    respond = () => new Response("rate limited", { status: 429, headers: { "Retry-After": "90" } })
    await fetchOAuthUsageResult(opts) // hinted wait 90s; escalation stays at 60s
    now += 90_000
    respond = () => new Response("server error", { status: 500 })
    expect((await fetchOAuthUsageResult(opts)).error).toBe("upstream_error") // non-429 does not reset 429 escalation
    respond = () => new Response("rate limited", { status: 429 })
    await fetchOAuthUsageResult(opts) // resumes at 120s, not 60s
    now += 120_000 - 1
    await fetchOAuthUsageResult(opts)
    expect(calls).toBe(4)
    now += 1
    respond = () => Response.json(usage)
    expect((await fetchOAuthUsageResult(opts)).failure).toBeNull()
    expect(calls).toBe(5)
  })
})

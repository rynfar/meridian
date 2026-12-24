/**
 * Unit tests for sticky session-to-profile routing — pure functions, no mocks.
 *
 * Design (#383, proposed by @ShreeMulay): sessions are assigned to profiles
 * via rendezvous (highest-random-weight) hashing — deterministic and
 * stateless, so stickiness survives proxy restarts with no persisted map,
 * and adding/removing a profile only reassigns the sessions that belonged
 * to the removed arm (minimal cache disruption).
 */
import { describe, it, expect } from "bun:test"
import {
  pickStickyProfile,
  getRoutingMode,
  getPriorityFailbackPolicy,
  shouldPromotePriorityAssignment,
  resolvePriorityOrder,
  choosePriorityProfile,
  chooseActivePriorityCandidates,
  lastMappedProfile,
  ProfileExhaustion,
  RENDEZVOUS_STABLE_GUARD,
  AssignmentStore,
  resolveCooldownUntil,
  cooldownCapMs,
  type PriorityAssignment,
  perModelBucketFamily,
  perModelRefusalFamily,
  findModelCooldownReset,
  canClearQuotaMarkFromUsage,
  eligibleBenchedRefreshIds,
  type PriorityPromotionInput,
} from "../proxy/routing"

const PROFILES = ["personal", "work"]
const WORK_ASSIGNMENT: PriorityAssignment = { profileId: "work", requestId: "request-1" }
const PERSONAL_ASSIGNMENT: PriorityAssignment = { profileId: "personal", requestId: "request-1" }

describe("pickStickyProfile", () => {
  it("is deterministic: same session always maps to the same profile", () => {
    for (const key of ["sess-a", "sess-b", "ses-123", "x"]) {
      const first = pickStickyProfile(key, PROFILES)
      for (let i = 0; i < 5; i++) {
        expect(pickStickyProfile(key, PROFILES)).toBe(first!)
      }
    }
  })

  it("distributes sessions across profiles (not all on one arm)", () => {
    const counts: Record<string, number> = {}
    for (let i = 0; i < 200; i++) {
      const p = pickStickyProfile(`session-${i}`, PROFILES)!
      counts[p] = (counts[p] ?? 0) + 1
    }
    // With 200 sessions over 2 arms, each arm should get a healthy share.
    expect(counts["personal"]!).toBeGreaterThan(50)
    expect(counts["work"]!).toBeGreaterThan(50)
  })

  it("adding a profile only moves sessions to the new arm (rendezvous property)", () => {
    const before = new Map<string, string>()
    for (let i = 0; i < 100; i++) before.set(`s-${i}`, pickStickyProfile(`s-${i}`, PROFILES)!)

    const after = new Map<string, string>()
    for (let i = 0; i < 100; i++) after.set(`s-${i}`, pickStickyProfile(`s-${i}`, [...PROFILES, "third"])!)

    for (const [key, oldProfile] of before) {
      const newProfile = after.get(key)!
      // A session either stays where it was, or moves to the NEW arm —
      // never shuffles between existing arms (that would cold-cache it
      // for no reason).
      if (newProfile !== oldProfile) expect(newProfile).toBe("third")
    }
  })

  it("removing a profile only reassigns that arm's sessions", () => {
    const three = [...PROFILES, "third"]
    const before = new Map<string, string>()
    for (let i = 0; i < 100; i++) before.set(`s-${i}`, pickStickyProfile(`s-${i}`, three)!)

    for (const [key, oldProfile] of before) {
      const newProfile = pickStickyProfile(key, PROFILES)!
      if (oldProfile !== "third") {
        expect(newProfile).toBe(oldProfile) // survivors stay put
      } else {
        expect(PROFILES).toContain(newProfile)
      }
    }
  })

  it("profile order does not matter (set semantics)", () => {
    for (let i = 0; i < 20; i++) {
      expect(pickStickyProfile(`s-${i}`, ["a", "b", "c"])).toBe(pickStickyProfile(`s-${i}`, ["c", "a", "b"])!)
    }
  })

  it("returns undefined for empty inputs", () => {
    expect(pickStickyProfile("sess", [])).toBeUndefined()
    expect(pickStickyProfile("", PROFILES)).toBeUndefined()
  })

  it("single profile always wins", () => {
    expect(pickStickyProfile("anything", ["only"])).toBe("only")
  })

  it("hash outputs are pinned (stickiness must survive upgrades)", () => {
    // If this test breaks, the hash changed — every user's sessions would
    // silently reshuffle onto different accounts (cold caches) on upgrade.
    // Do NOT update these expectations without a migration note.
    expect(RENDEZVOUS_STABLE_GUARD.every(([key, profiles, want]) =>
      pickStickyProfile(key, profiles) === want
    )).toBe(true)
  })
})

describe("getRoutingMode", () => {
  it("defaults to 'active' (current behavior) when unset", () => {
    expect(getRoutingMode(undefined)).toBe("active")
    expect(getRoutingMode("")).toBe("active")
  })

  it("accepts 'sticky'", () => {
    expect(getRoutingMode("sticky")).toBe("sticky")
  })

  it("falls back to 'active' for unknown values (never crashes routing)", () => {
    expect(getRoutingMode("round-robin")).toBe("active")
    expect(getRoutingMode("STICKY")).toBe("sticky") // case-insensitive
  })
})

describe("priority routing (#priority-spec)", () => {
  it("getRoutingMode accepts 'priority'", () => {
    expect(getRoutingMode("priority")).toBe("priority")
    expect(getRoutingMode("PRIORITY")).toBe("priority")
  })

  it("resolvePriorityOrder honors the configured order and appends unlisted profiles", () => {
    const { order, unknown } = resolvePriorityOrder(["personal", "work", "ci"], ["work", "personal"])
    expect(order).toEqual(["work", "personal", "ci"])
    expect(unknown).toEqual([])
  })

  it("resolvePriorityOrder reports unknown ids and ignores them", () => {
    const { order, unknown } = resolvePriorityOrder(["personal", "work"], ["work", "ghost"])
    expect(order).toEqual(["work", "personal"])
    expect(unknown).toEqual(["ghost"])
  })

  it("resolvePriorityOrder without a setting uses config order", () => {
    const { order } = resolvePriorityOrder(["personal", "work"], undefined)
    expect(order).toEqual(["personal", "work"])
  })

  it("choosePriorityProfile picks the first non-exhausted profile", () => {
    const pick = choosePriorityProfile(["work", "personal"], (id) => id === "work")
    expect(pick).toEqual({ id: "personal", allExhausted: false })
  })

  it("choosePriorityProfile returns the preferred profile when all are exhausted", () => {
    const pick = choosePriorityProfile(["work", "personal"], () => true)
    expect(pick).toEqual({ id: "work", allExhausted: true })
  })

  it("choosePriorityProfile handles an empty pool", () => {
    expect(choosePriorityProfile([], () => false)).toBeUndefined()
  })
})

describe("priority failback policy", () => {
  it("resolves unset and invalid values to new-conversation and accepts next-user-turn", () => {
    // Given
    const values = [undefined, "eventually", "next-user-turn"]

    // When
    const actual = values.map(getPriorityFailbackPolicy)

    // Then
    expect(actual).toEqual(["new-conversation", "new-conversation", "next-user-turn"])
  })

  it("promotes only for a changed human request under next-user-turn", () => {
    // Given
    const assignment = { profileId: "personal", requestId: "request-1" }
    const cases: readonly PriorityPromotionInput[] = [
      { policy: "new-conversation", requestId: "request-2", requestKind: "human", assignment },
      { policy: "next-user-turn", requestId: "request-1", requestKind: "human", assignment },
      { policy: "next-user-turn", requestId: "request-2", requestKind: "human", assignment },
      { policy: "next-user-turn", requestId: "request-2", requestKind: "synthetic", assignment },
      { policy: "next-user-turn", requestId: "request-2", requestKind: "unknown", assignment },
      { policy: "next-user-turn", requestId: "request-2", requestKind: undefined, assignment },
    ]

    // When
    const actual = cases.map(shouldPromotePriorityAssignment)

    // Then
    expect(actual).toEqual([false, false, true, false, false, false])
  })
})

describe("ProfileExhaustion tracker", () => {
  const T0 = 1_800_000_000_000

  it("marks and reports exhaustion until expiry", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.mark("work", T0 + 60_000, "rate_limit_error")
    expect(ex.isExhausted("work")).toBe(true)
    expect(ex.isExhausted("personal")).toBe(false)
  })

  it("expires marks and self-heals", () => {
    let now = T0
    const ex = new ProfileExhaustion(() => now)
    ex.mark("work", T0 + 60_000, "rate_limit_error")
    now = T0 + 60_001
    expect(ex.isExhausted("work")).toBe(false)
    expect(ex.snapshot()).toEqual([])
  })

  it("snapshot exposes entries for observability", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.mark("work", T0 + 120_000, "rate_limit_error")
    expect(ex.snapshot()).toEqual([{ id: "work", until: T0 + 120_000, reason: "rate_limit_error" }])
  })

  it("a later mark extends but an earlier one never shortens", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.mark("work", T0 + 120_000, "rate_limit_error")
    ex.mark("work", T0 + 30_000, "rate_limit_error")
    expect(ex.snapshot()[0]!.until).toBe(T0 + 120_000)
  })
})

describe("ProfileExhaustion model marks", () => {
  const T0 = 1_800_000_000_000

  it("benches a profile only for the marked model family", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.markModel("work", "fable", T0 + 60_000, "rate_limit_error")
    expect(ex.isExhausted("work", "fable")).toBe(true)
    expect(ex.isExhausted("work", "opus")).toBe(false)
    expect(ex.isExhausted("work", "sonnet")).toBe(false)
    expect(ex.isExhausted("work")).toBe(false)
    expect(ex.isExhausted("personal", "fable")).toBe(false)
  })

  it("a profile-wide mark still benches every model", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.mark("work", T0 + 60_000, "rate_limit_error")
    expect(ex.isExhausted("work", "opus")).toBe(true)
    expect(ex.isExhausted("work", "fable")).toBe(true)
  })

  it("lasts until its own reset, then self-heals", () => {
    let now = T0
    const ex = new ProfileExhaustion(() => now)
    const reset = T0 + 3 * 24 * 60 * 60_000
    ex.markModel("work", "fable", reset, "rate_limit_error")
    now = reset - 1
    expect(ex.isExhausted("work", "fable")).toBe(true)
    now = reset
    expect(ex.isExhausted("work", "fable")).toBe(false)
    expect(ex.modelSnapshot()).toEqual([])
  })

  it("reports model marks apart from profile-wide ones", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.markModel("work", "fable", T0 + 120_000, "rate_limit_error")
    ex.markModel("work", "fable", T0 + 30_000, "rate_limit_error")
    expect(ex.snapshot()).toEqual([])
    expect(ex.modelSnapshot()).toEqual([{ id: "work", modelFamily: "fable", until: T0 + 120_000, reason: "rate_limit_error" }])
  })

  it("forgets one family or the whole profile", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.markModel("work", "fable", T0 + 60_000, "rate_limit_error")
    ex.markModel("work", "opus", T0 + 60_000, "rate_limit_error")
    ex.forgetModel("work", "fable")
    expect(ex.modelSnapshot().map(e => e.modelFamily)).toEqual(["opus"])
    ex.forget("work")
    expect(ex.modelSnapshot()).toEqual([])
  })
})

describe("per-model weekly buckets", () => {
  const NOW = 1_800_000_000_000
  const WEEK_CAP = cooldownCapMs("seven_day")

  it("maps only per-model weekly buckets to a family", () => {
    expect(perModelBucketFamily("seven_day_fable")).toBe("fable")
    expect(perModelBucketFamily("seven_day_opus")).toBe("opus")
    expect(perModelBucketFamily("seven_day_sonnet")).toBe("sonnet")
    for (const bucket of ["five_hour", "seven_day", "seven_day_oauth_apps", "seven_day_cowork", "constructor", "", null, undefined]) {
      expect(perModelBucketFamily(bucket)).toBeNull()
    }
  })

  it("scopes a refusal to a model only when Anthropic named that model's bucket", () => {
    expect(perModelRefusalFamily({ bucket: "seven_day_fable", reported: true }, "fable")).toBe("fable")
    // A cached-usage guess keeps the profile-wide bench.
    expect(perModelRefusalFamily({ bucket: "seven_day_fable", reported: false }, "fable")).toBeNull()
    // Another family's budget cannot explain this request's refusal.
    expect(perModelRefusalFamily({ bucket: "seven_day_fable", reported: true }, "opus")).toBeNull()
    expect(perModelRefusalFamily({ bucket: "seven_day", reported: true }, "fable")).toBeNull()
    expect(perModelRefusalFamily({ bucket: null, reported: false }, "fable")).toBeNull()
    expect(perModelRefusalFamily(undefined, "fable")).toBeNull()
  })

  it("prefers the named reset, then the bucket's own exhausted window, capped at the weekly cap", () => {
    const named = NOW + 2 * 24 * 60 * 60_000
    const observed = NOW + 4 * 24 * 60 * 60_000
    const windows = [
      { type: "seven_day", resetsAt: NOW + 6 * 24 * 60 * 60_000, exhausted: false },
      { type: "seven_day_fable", resetsAt: observed, exhausted: true },
    ]
    expect(findModelCooldownReset("seven_day_fable", named, windows, NOW)).toBe(named)
    expect(findModelCooldownReset("seven_day_fable", null, windows, NOW)).toBe(observed)
    expect(findModelCooldownReset("seven_day_fable", NOW - 1, windows, NOW)).toBe(observed)
    expect(findModelCooldownReset("seven_day_fable", NOW + 30 * 24 * 60 * 60_000, [], NOW)).toBe(NOW + WEEK_CAP)
  })

  it("returns null when nothing says when the bucket reopens", () => {
    const healthy = [{ type: "seven_day_fable", resetsAt: NOW + 60_000, exhausted: false }]
    expect(findModelCooldownReset("seven_day_fable", null, healthy, NOW)).toBeNull()
    expect(findModelCooldownReset("seven_day_fable", null, [{ type: "seven_day_opus", resetsAt: NOW + 60_000, exhausted: true }], NOW)).toBeNull()
  })
})

describe("AssignmentStore", () => {
  it("stores and returns assignments", () => {
    const store = new AssignmentStore(10)
    store.set("a", WORK_ASSIGNMENT)
    expect(store.get("a")).toEqual(WORK_ASSIGNMENT)
    expect(store.get("missing")).toBeUndefined()
    expect(store.size).toBe(1)
  })

  it("overwrites an existing key without growing", () => {
    const store = new AssignmentStore(10)
    store.set("a", WORK_ASSIGNMENT)
    store.set("a", PERSONAL_ASSIGNMENT)
    expect(store.get("a")).toEqual(PERSONAL_ASSIGNMENT)
    expect(store.size).toBe(1)
  })

  it("rejects a stale compare-and-set after a newer assignment wins", () => {
    const store = new AssignmentStore(10)
    store.set("a", PERSONAL_ASSIGNMENT)
    const stale = store.get("a")
    expect(stale).toEqual(PERSONAL_ASSIGNMENT)
    if (stale === undefined) return
    const preferred = { profileId: "work", requestId: "request-2" }

    expect(store.compareAndSet("a", stale, preferred)).toBe(true)
    expect(store.compareAndSet("a", stale, PERSONAL_ASSIGNMENT)).toBe(false)
    expect(store.get("a")).toEqual(preferred)
  })

  it("evicts the oldest entry once over capacity", () => {
    const store = new AssignmentStore(2)
    store.set("a", WORK_ASSIGNMENT)
    store.set("b", WORK_ASSIGNMENT)
    store.set("c", WORK_ASSIGNMENT)
    expect(store.size).toBe(2)
    expect(store.get("a")).toBeUndefined()
    expect(store.get("b")).toEqual(WORK_ASSIGNMENT)
    expect(store.get("c")).toEqual(WORK_ASSIGNMENT)
  })

  it("refreshes recency on WRITE so a re-assigned key is not evicted first", () => {
    // The FIFO bug: a bare Map.set() on an existing key does not reorder it,
    // so "a" would still be evicted despite being the most recently written.
    const store = new AssignmentStore(2)
    store.set("a", WORK_ASSIGNMENT)
    store.set("b", WORK_ASSIGNMENT)
    store.set("a", PERSONAL_ASSIGNMENT)
    store.set("c", WORK_ASSIGNMENT)
    expect(store.get("a")).toEqual(PERSONAL_ASSIGNMENT)
    expect(store.get("b")).toBeUndefined()
  })

  it("refreshes recency on READ so an actively used key is not evicted first", () => {
    const store = new AssignmentStore(2)
    store.set("a", WORK_ASSIGNMENT)
    store.set("b", WORK_ASSIGNMENT)
    expect(store.get("a")).toEqual(WORK_ASSIGNMENT) // "a" is in active use
    store.set("c", WORK_ASSIGNMENT)
    expect(store.get("a")).toEqual(WORK_ASSIGNMENT)
    expect(store.get("b")).toBeUndefined()
  })

  it("does not refresh recency for a missing key", () => {
    const store = new AssignmentStore(2)
    store.set("a", WORK_ASSIGNMENT)
    store.set("b", WORK_ASSIGNMENT)
    expect(store.get("nope")).toBeUndefined()
    store.set("c", WORK_ASSIGNMENT)
    expect(store.get("a")).toBeUndefined()
    expect(store.get("b")).toEqual(WORK_ASSIGNMENT)
  })

  it("with max 0, an entry is evicted immediately after being written", () => {
    const store = new AssignmentStore(0)
    store.set("a", WORK_ASSIGNMENT)
    expect(store.size).toBe(0)
    expect(store.get("a")).toBeUndefined()
  })

  it("with max 1, only the newest entry survives", () => {
    const store = new AssignmentStore(1)
    store.set("a", WORK_ASSIGNMENT)
    store.set("b", PERSONAL_ASSIGNMENT)
    expect(store.size).toBe(1)
    expect(store.get("a")).toBeUndefined()
    expect(store.get("b")).toEqual(PERSONAL_ASSIGNMENT)
  })
})

// #790: a weekly-capped profile matched no `five_hour` entry, fell through to
// the 10-minute default, and was re-probed every 10 minutes — with a real
// failing upstream request on the request path — for the rest of the weekly
// window. These pin the reset actually chosen and, just as importantly, the
// per-window cap: a single 6-hour bound silently flattens a weekly reset and
// recreates the same loop at a slower interval.
describe("resolveCooldownUntil (#790)", () => {
  const NOW = 1_700_000_000_000
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR
  const DEFAULT_MS = 10 * MIN

  it("benches to the weekly reset when the weekly window is exhausted", () => {
    const until = resolveCooldownUntil(
      [{ type: "seven_day", resetsAt: NOW + 3 * DAY, exhausted: true }],
      NOW, DEFAULT_MS,
    )
    expect(until).toBe(NOW + 3 * DAY)
  })

  it("does not flatten a weekly reset to the five-hour cap", () => {
    // The trap: with one 6-hour cap this returns NOW + 6h and the profile is
    // re-probed every six hours for days instead of every ten minutes.
    const until = resolveCooldownUntil(
      [{ type: "seven_day", resetsAt: NOW + 5 * DAY, exhausted: true }],
      NOW, DEFAULT_MS,
    )
    expect(until).toBeGreaterThan(NOW + 6 * HOUR)
    expect(until).toBe(NOW + 5 * DAY)
  })

  it("prefers the weekly reset when both windows are exhausted", () => {
    // Inside a weekly cap the account stays unusable after the five-hour
    // window rolls over, so benching to the shorter reset resumes probing a
    // still-capped account.
    const until = resolveCooldownUntil([
      { type: "five_hour", resetsAt: NOW + 2 * HOUR, exhausted: true },
      { type: "seven_day", resetsAt: NOW + 4 * DAY, exhausted: true },
    ], NOW, DEFAULT_MS)
    expect(until).toBe(NOW + 4 * DAY)
  })

  it("keeps five-hour behaviour unchanged", () => {
    const until = resolveCooldownUntil(
      [{ type: "five_hour", resetsAt: NOW + 2 * HOUR, exhausted: true }],
      NOW, DEFAULT_MS,
    )
    expect(until).toBe(NOW + 2 * HOUR)
  })

  it("still bounds an absurd reset, per window", () => {
    expect(resolveCooldownUntil(
      [{ type: "five_hour", resetsAt: NOW + 400 * DAY, exhausted: true }], NOW, DEFAULT_MS,
    )).toBe(NOW + cooldownCapMs("five_hour"))
    expect(resolveCooldownUntil(
      [{ type: "seven_day", resetsAt: NOW + 400 * DAY, exhausted: true }], NOW, DEFAULT_MS,
    )).toBe(NOW + cooldownCapMs("seven_day"))
  })

  it("treats a present-but-healthy window as no evidence", () => {
    // A healthy account always carries both windows with future resets, so
    // presence alone must never bench a profile.
    const until = resolveCooldownUntil([
      { type: "five_hour", resetsAt: NOW + 2 * HOUR, exhausted: false },
      { type: "seven_day", resetsAt: NOW + 3 * DAY, exhausted: false },
    ], NOW, DEFAULT_MS)
    expect(until).toBe(NOW + DEFAULT_MS)
  })

  it("ignores a past or missing reset", () => {
    expect(resolveCooldownUntil(
      [{ type: "seven_day", resetsAt: NOW - HOUR, exhausted: true }], NOW, DEFAULT_MS,
    )).toBe(NOW + DEFAULT_MS)
    expect(resolveCooldownUntil(
      [{ type: "seven_day", resetsAt: null, exhausted: true }], NOW, DEFAULT_MS,
    )).toBe(NOW + DEFAULT_MS)
  })

  it("does not bench a whole profile for a per-model weekly cap", () => {
    // Deliberate: sidelining an account for days because one model's budget ran
    // out would be worse than the bug. Documented as a known remainder.
    const until = resolveCooldownUntil([
      { type: "seven_day_opus", resetsAt: NOW + 3 * DAY, exhausted: true },
      { type: "seven_day_fable", resetsAt: NOW + 3 * DAY, exhausted: true },
    ], NOW, DEFAULT_MS)
    expect(until).toBe(NOW + DEFAULT_MS)
  })
})

describe("getRoutingMode: active+priority", () => {
  it("parses the canonical spelling", () => {
    expect(getRoutingMode("active+priority")).toBe("active+priority")
    expect(getRoutingMode("ACTIVE+PRIORITY")).toBe("active+priority")
  })

  it("accepts the separator variants a shell or query string may produce", () => {
    // The canonical spelling carries a `+`, which a query string decodes to a
    // space. Being strict there would silently route everything to the active
    // profile with no failover - the exact failure the mode exists to prevent.
    for (const raw of ["active-priority", "active_priority", "active priority", "activepriority"]) {
      expect(getRoutingMode(raw)).toBe("active+priority")
    }
  })

  it("leaves the pre-existing fallback behavior exactly as it was", () => {
    for (const raw of [undefined, "", "nonsense", "stick-y", "priorit", "activepriorityx"]) {
      expect(getRoutingMode(raw)).toBe("active")
    }
    expect(getRoutingMode("sticky")).toBe("sticky")
    expect(getRoutingMode("priority")).toBe("priority")
  })
})

describe("chooseActivePriorityCandidates", () => {
  const none = () => false
  const exhausted = (...ids: string[]) => (id: string) => ids.includes(id)

  it("puts the active profile first and the pool order behind it", () => {
    const order = ["corp1", "corp2", "corp3"]
    expect(chooseActivePriorityCandidates("corp3", order, none)).toEqual(["corp3", "corp1", "corp2"])
  })

  it("keeps the active profile first even when a session is assigned elsewhere", () => {
    // The decision that separates this mode from `priority`: switching the
    // active profile has to move conversations already under way, because
    // moving them is the reason a human or supervisor switched it.
    const order = ["corp1", "corp2"]
    expect(chooseActivePriorityCandidates("corp1", order, none, "corp2")).toEqual(["corp1", "corp2"])
  })

  it("returns to the session's previous fallback while the active profile is refusing", () => {
    // Affinity still applies BELOW the active profile: during an outage a
    // conversation must not be re-picked every turn and pay a cold cache each
    // time.
    const order = ["corp1", "corp2", "corp3"]
    const candidates = chooseActivePriorityCandidates("corp1", order, exhausted("corp1"), "corp3")
    expect(candidates[0]).toBe("corp3")
  })

  it("takes the highest-priority healthy profile when the active one is out and there is no assignment", () => {
    const order = ["corp1", "corp2", "corp3"]
    expect(chooseActivePriorityCandidates("corp2", order, exhausted("corp2"), undefined)[0]).toBe("corp1")
  })

  it("ignores an assignment that is itself exhausted", () => {
    const order = ["corp1", "corp2", "corp3"]
    expect(chooseActivePriorityCandidates("corp1", order, exhausted("corp1", "corp3"), "corp3")[0]).toBe("corp2")
  })

  it("drops exhausted profiles from the fallback tail", () => {
    const order = ["corp1", "corp2", "corp3"]
    expect(chooseActivePriorityCandidates("corp1", order, exhausted("corp2"))).toEqual(["corp1", "corp3"])
  })

  it("still attempts the active profile when every profile is marked out, since marks may be stale", () => {
    const order = ["corp1", "corp2"]
    expect(chooseActivePriorityCandidates("corp1", order, () => true)).toEqual(["corp1"])
  })

  it("includes an active profile missing from the configured order", () => {
    expect(chooseActivePriorityCandidates("corp9", ["corp1"], none)).toEqual(["corp9", "corp1"])
  })

  it("never lists a profile twice", () => {
    const order = ["corp1", "corp2", "corp1"]
    const candidates = chooseActivePriorityCandidates("corp2", order, none)
    expect(new Set(candidates).size).toBe(candidates.length)
  })
})

describe("lastMappedProfile", () => {
  it("returns the profile whose mapping was used last, not the first one in the order", () => {
    const lastUsed: Record<string, number> = { work: 1_000, personal: 2_000 }
    expect(lastMappedProfile(["work", "personal"], id => lastUsed[id])).toBe("personal")
  })

  it("returns undefined when no profile holds a mapping of the session", () => {
    expect(lastMappedProfile(["work", "personal"], () => undefined)).toBeUndefined()
  })
})

describe("quota mark recovery metadata and eligibility (#1632)", () => {
  const T0 = 1_800_000_000_000
  const DAY = 24 * 60 * 60_000

  it("keeps snapshot() and modelSnapshot() free of internal recovery fields", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.mark("work", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.markModel("work", "sonnet", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day_sonnet"], quota: true })
    expect(ex.snapshot()).toEqual([{ id: "work", until: T0 + 3 * DAY, reason: "rate_limit_error" }])
    expect(ex.modelSnapshot()).toEqual([{ id: "work", modelFamily: "sonnet", until: T0 + 3 * DAY, reason: "rate_limit_error" }])
  })

  it("merges buckets, advances markedAt on confirming quota refusals, and forgets profile-wide without dropping model marks", () => {
    let now = T0
    const ex = new ProfileExhaustion(() => now)
    ex.mark("work", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.markModel("work", "fable", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day_fable"], quota: true })
    now = T0 + 5_000
    ex.mark("work", T0 + 2 * 60 * 60_000, "rate_limit_error", { markedAt: now, buckets: ["five_hour"], quota: true })
    expect(ex.detailSnapshot()[0]).toMatchObject({
      until: T0 + 3 * DAY,
      reason: "rate_limit_error",
      markedAt: T0 + 5_000,
      buckets: ["seven_day", "five_hour"],
      quota: true,
      nonQuotaUntil: null,
      unidentifiedQuotaUntil: null,
    })
    ex.forgetProfileWide("work")
    expect(ex.snapshot()).toEqual([])
    expect(ex.modelSnapshot()).toEqual([{ id: "work", modelFamily: "fable", until: T0 + 3 * DAY, reason: "rate_limit_error" }])
  })

  it("tracks overlapping non-quota refusals in both orders and resets metadata after expiry", () => {
    let now = T0
    const ex = new ProfileExhaustion(() => now)
    // Quota first, then shorter billing refusal
    ex.mark("work", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.mark("work", T0 + 10 * 60_000, "billing_error", { markedAt: T0 + 1_000, quota: false })
    expect(ex.detailSnapshot()[0]).toMatchObject({
      reason: "rate_limit_error",
      nonQuotaUntil: T0 + 10 * 60_000,
    })

    // Non-quota first, then longer quota refusal
    ex.mark("personal", T0 + 10 * 60_000, "billing_error", { markedAt: T0, quota: false })
    ex.mark("personal", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0 + 1_000, buckets: ["seven_day"], quota: true })
    expect(ex.detailSnapshot().find(e => e.id === "personal")).toMatchObject({
      reason: "rate_limit_error",
      nonQuotaUntil: T0 + 10 * 60_000,
    })

    // After expiry, a new quota mark starts fresh with no carried buckets or nonQuotaUntil
    now = T0 + 3 * DAY + 1
    ex.mark("work", now + 2 * 60 * 60_000, "rate_limit_error", { markedAt: now, buckets: ["five_hour"], quota: true })
    expect(ex.detailSnapshot().find(e => e.id === "work")).toMatchObject({
      buckets: ["five_hour"],
      nonQuotaUntil: null,
    })
  })

  const weeklyMark = {
    until: T0 + 3 * DAY,
    reason: "rate_limit_error",
    markedAt: T0,
    buckets: ["seven_day"],
    quota: true,
    nonQuotaUntil: null,
    unidentifiedQuotaUntil: null,
  }

  it("clears a weekly mark on a fresh post-mark reading below 100% even with unchanged resetsAt", () => {
    expect(canClearQuotaMarkFromUsage({
      mark: weeklyMark,
      modelScoped: false,
      windows: [{ type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY }],
      observedAt: T0 + 1,
      sdkEntries: [{ rateLimitType: "seven_day", status: "rejected", utilization: 1, resetsAt: T0 + 3 * DAY, observedAt: T0 }],
      now: T0 + 10_000,
    })).toBe(true)
  })

  it("rejects pre-mark, equal-timestamp, stale, non-quota, overlapping non-quota, and unidentified marks", () => {
    const recoveredWindows = [{ type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY }]
    const base = { mark: weeklyMark, modelScoped: false, windows: recoveredWindows, sdkEntries: [], now: T0 + 10_000 }
    expect(canClearQuotaMarkFromUsage({ ...base, observedAt: T0 - 1 })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, observedAt: T0 })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, observedAt: T0 + 1_000, stale: true })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, observedAt: T0 + 1_000, mark: { ...weeklyMark, quota: false } })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, observedAt: T0 + 1_000, mark: { ...weeklyMark, nonQuotaUntil: T0 + 20_000 } })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, observedAt: T0 + 1_000, mark: { ...weeklyMark, buckets: [] } })).toBe(false)
  })

  it("enforces bucket exhaustion, missing/null utilization, and cross-bucket isolation", () => {
    const now = T0 + 10_000
    const base = { modelScoped: false, observedAt: T0 + 5_000, sdkEntries: [], now }
    // Offending bucket >= 1, null, or missing
    expect(canClearQuotaMarkFromUsage({ ...base, mark: weeklyMark, windows: [{ type: "seven_day", utilization: 1, resetsAt: T0 + 3 * DAY }] })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, mark: weeklyMark, windows: [{ type: "seven_day", utilization: null, resetsAt: T0 + 3 * DAY }] })).toBe(false)
    expect(canClearQuotaMarkFromUsage({ ...base, mark: weeklyMark, windows: [{ type: "five_hour", utilization: 0, resetsAt: T0 + 3600_000 }] })).toBe(false)

    // 5h mark must not clear based solely on low 7d
    const fiveHourMark = { ...weeklyMark, buckets: ["five_hour"] }
    expect(canClearQuotaMarkFromUsage({
      ...base,
      mark: fiveHourMark,
      windows: [
        { type: "seven_day", utilization: 0.05, resetsAt: T0 + 3 * DAY },
        { type: "five_hour", utilization: 1, resetsAt: T0 + 3600_000 },
      ],
    })).toBe(false)

    // Dual mark requires both buckets recovered
    const dualMark = { ...weeklyMark, buckets: ["seven_day", "five_hour"] }
    expect(canClearQuotaMarkFromUsage({
      ...base,
      mark: dualMark,
      windows: [
        { type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY },
        { type: "five_hour", utilization: 1, resetsAt: T0 + 3600_000 },
      ],
    })).toBe(false)
    expect(canClearQuotaMarkFromUsage({
      ...base,
      mark: dualMark,
      windows: [
        { type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY },
        { type: "five_hour", utilization: 0.2, resetsAt: T0 + 3600_000 },
      ],
    })).toBe(true)

    // Another live account-wide window exhausted blocks profile-wide recovery
    expect(canClearQuotaMarkFromUsage({
      ...base,
      mark: weeklyMark,
      windows: [
        { type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY },
        { type: "five_hour", utilization: 1, resetsAt: T0 + 3600_000 },
      ],
    })).toBe(false)

    // Model-scoped mark clears independently of account-wide five_hour exhaustion
    const modelMark = { ...weeklyMark, buckets: ["seven_day_sonnet"] }
    expect(canClearQuotaMarkFromUsage({
      ...base,
      mark: modelMark,
      modelScoped: true,
      windows: [
        { type: "seven_day_sonnet", utilization: 0.1, resetsAt: T0 + 3 * DAY },
        { type: "five_hour", utilization: 1, resetsAt: T0 + 3600_000 },
      ],
    })).toBe(true)
    expect(canClearQuotaMarkFromUsage({
      ...base,
      mark: modelMark,
      modelScoped: true,
      windows: [{ type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY }],
    })).toBe(false)
  })

  it("enforces weeklyReserve on seven_day marks and blocks on newer/unrelated/overage SDK rejections", () => {
    const now = T0 + 10_000
    const observedAt = T0 + 5_000
    const base = { mark: weeklyMark, modelScoped: false, observedAt, sdkEntries: [], now }
    expect(canClearQuotaMarkFromUsage({
      ...base,
      weeklyReservePercent: 20,
      windows: [{ type: "seven_day", utilization: 0.85, resetsAt: T0 + 3 * DAY }],
    })).toBe(false)
    expect(canClearQuotaMarkFromUsage({
      ...base,
      weeklyReservePercent: 20,
      windows: [{ type: "seven_day", utilization: 0.8, resetsAt: T0 + 3 * DAY }],
    })).toBe(false)
    expect(canClearQuotaMarkFromUsage({
      ...base,
      weeklyReservePercent: 20,
      windows: [{ type: "seven_day", utilization: 0.79, resetsAt: T0 + 3 * DAY }],
    })).toBe(true)

    const windows = [{ type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY }]
    // Newer SDK rejection on the same bucket blocks
    expect(canClearQuotaMarkFromUsage({
      ...base,
      windows,
      sdkEntries: [{ rateLimitType: "seven_day", status: "rejected", utilization: 1, resetsAt: T0 + 3 * DAY, observedAt }],
    })).toBe(false)
    // Unrelated live SDK rejection blocks profile-wide mark
    expect(canClearQuotaMarkFromUsage({
      ...base,
      windows,
      sdkEntries: [{ rateLimitType: "five_hour", status: "rejected", utilization: 1, resetsAt: T0 + 3600_000, observedAt: T0 }],
    })).toBe(false)
    // Live overage rejection blocks profile-wide mark
    expect(canClearQuotaMarkFromUsage({
      ...base,
      windows,
      sdkEntries: [{ rateLimitType: "seven_day", status: "allowed", overageStatus: "rejected", overageResetsAt: T0 + 3 * DAY, observedAt: T0 }],
    })).toBe(false)
    // Expired SDK rejection is ignored
    expect(canClearQuotaMarkFromUsage({
      ...base,
      windows,
      sdkEntries: [{ rateLimitType: "five_hour", status: "rejected", utilization: 1, resetsAt: T0 + 1_000, observedAt: T0 }],
    })).toBe(true)
  })

  it("selects only old-enough, identified quota-benched profiles for low-rate background refresh", () => {
    const minAge = 15 * 60_000
    const now = T0 + 20 * 60_000
    const ex = new ProfileExhaustion(() => now)
    ex.mark("eligible", now + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.markModel("model-only", "opus", now + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day_opus"], quota: true })
    ex.mark("too-young", now + 3 * DAY, "rate_limit_error", { markedAt: now - 5 * 60_000, buckets: ["seven_day"], quota: true })
    ex.mark("expiring-soon", now + 30_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    ex.mark("billing", now + 3 * DAY, "billing_error", { markedAt: T0, quota: false })
    ex.mark("unknown-bucket", now + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: [], quota: true })
    ex.mark("recently-polled", now + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.mark("overlapping-billing", now + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.mark("overlapping-billing", now + 10 * 60_000, "billing_error", { markedAt: T0 + 1_000, quota: false })
    const lastAttempt = new Map<string, number>([["recently-polled", now - 2 * 60_000]])
    expect(eligibleBenchedRefreshIds(ex, now, minAge, lastAttempt).sort()).toEqual(["eligible", "model-only"])
  })

  it("preserves overlapping unidentified quota refusals in both merge orders until expiry", () => {
    const minAge = 15 * 60_000
    let now = T0
    const ex = new ProfileExhaustion(() => now)

    // Identified first, then shorter unidentified quota refusal.
    ex.mark("id-then-unid", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    ex.mark("id-then-unid", T0 + 30 * 60_000, "rate_limit_error", { markedAt: T0 + 1_000, buckets: [], quota: true })

    // Unidentified first, then longer identified quota refusal.
    ex.mark("unid-then-id", T0 + 30 * 60_000, "rate_limit_error", { markedAt: T0, buckets: [], quota: true })
    ex.mark("unid-then-id", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0 + 1_000, buckets: ["seven_day"], quota: true })

    // Identified first, then longer unidentified quota refusal.
    ex.mark("id-then-longer-unid", T0 + 20 * 60_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    ex.mark("id-then-longer-unid", T0 + 3 * DAY, "rate_limit_error", { markedAt: T0 + 1_000, buckets: [], quota: true })

    // Active unidentifiedQuotaUntil blocks both clearing and background refresh.
    now = T0 + 20 * 60_000
    const recoveredWindows = [
      { type: "seven_day", utilization: 0, resetsAt: T0 + 3 * DAY },
      { type: "five_hour", utilization: 0, resetsAt: T0 + 60 * 60_000 },
    ]
    for (const id of ["id-then-unid", "unid-then-id", "id-then-longer-unid"]) {
      const mark = ex.detailSnapshot().find(entry => entry.id === id)!
      expect(mark.unidentifiedQuotaUntil).toBe(id === "id-then-longer-unid" ? T0 + 3 * DAY : T0 + 30 * 60_000)
      expect(canClearQuotaMarkFromUsage({
        mark,
        modelScoped: false,
        windows: recoveredWindows,
        observedAt: now,
        sdkEntries: [],
        now,
      })).toBe(false)
    }
    expect(eligibleBenchedRefreshIds(ex, now, minAge, new Map())).toEqual([])

    // Once unidentifiedQuotaUntil expires, identified marks become eligible and clear cleanly.
    now = T0 + 30 * 60_000
    expect(eligibleBenchedRefreshIds(ex, now, minAge, new Map()).sort()).toEqual(["id-then-unid", "unid-then-id"])
    for (const id of ["id-then-unid", "unid-then-id"]) {
      const mark = ex.detailSnapshot().find(entry => entry.id === id)!
      expect(canClearQuotaMarkFromUsage({
        mark,
        modelScoped: false,
        windows: recoveredWindows,
        observedAt: now,
        sdkEntries: [],
        now,
      })).toBe(true)
    }
    const stillBlocked = ex.detailSnapshot().find(entry => entry.id === "id-then-longer-unid")!
    expect(canClearQuotaMarkFromUsage({
      mark: stillBlocked,
      modelScoped: false,
      windows: recoveredWindows,
      observedAt: now,
      sdkEntries: [],
      now,
    })).toBe(false)
  })

  it("matches mark identity by generation token and markedAt before refining", () => {
    const ex = new ProfileExhaustion(() => T0)
    ex.mark("work", T0 + 60_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    const initial = ex.markIdentity("work")!
    expect(ex.markIfMatching("work", initial, T0 + 120_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(true)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 120_000)

    // Clearing prevents a stale refinement from re-benching.
    ex.forgetProfileWide("work")
    expect(ex.markIfMatching("work", initial, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(false)
    expect(ex.snapshot()).toEqual([])

    // Re-marking at the exact same markedAt gets a new generation token.
    ex.mark("work", T0 + 60_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    expect(ex.markIfMatching("work", initial, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(false)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 60_000)

    // A newer refusal advancing markedAt also rejects the earlier identity.
    const second = ex.markIdentity("work")!
    ex.mark("work", T0 + 90_000, "rate_limit_error", { markedAt: T0 + 1_000, buckets: ["five_hour"], quota: true })
    expect(ex.markIfMatching("work", second, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(false)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 90_000)

    // Model-scoped marks follow the same generation check.
    ex.markModel("work", "fable", T0 + 60_000, "rate_limit_error", { markedAt: T0, buckets: ["seven_day_fable"], quota: true })
    const modelInitial = ex.modelMarkIdentity("work", "fable")!
    ex.forgetModel("work", "fable")
    ex.markModel("work", "fable", T0 + 60_000, "rate_limit_error", { markedAt: T0, buckets: ["seven_day_fable"], quota: true })
    expect(ex.markModelIfMatching("work", "fable", modelInitial, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["seven_day_fable"], quota: true })).toBe(false)
    expect(ex.modelSnapshot()[0]?.until).toBe(T0 + 60_000)

    // A shorter newer non-quota refusal bumps token so an earlier refinement is rejected.
    ex.forgetProfileWide("work")
    ex.mark("work", T0 + 120_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    const beforeNonQuota = ex.markIdentity("work")!
    ex.mark("work", T0 + 30_000, "billing_error", { markedAt: T0 + 1_000, quota: false })
    expect(ex.markIdentity("work")?.token).not.toBe(beforeNonQuota.token)
    expect(ex.markIfMatching("work", beforeNonQuota, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(false)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 120_000)

    // A same-millisecond second quota refusal (shorter or longer) bumps token too.
    ex.forgetProfileWide("work")
    ex.mark("work", T0 + 120_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    const beforeSameMsShorter = ex.markIdentity("work")!
    ex.mark("work", T0 + 60_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })
    expect(ex.markIdentity("work")?.token).not.toBe(beforeSameMsShorter.token)
    expect(ex.markIfMatching("work", beforeSameMsShorter, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(false)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 120_000)

    const beforeSameMsLonger = ex.markIdentity("work")!
    ex.mark("work", T0 + 180_000, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })
    expect(ex.markIdentity("work")?.token).not.toBe(beforeSameMsLonger.token)
    expect(ex.markIfMatching("work", beforeSameMsLonger, T0 + 300_000, "rate_limit_error", { markedAt: T0, buckets: ["seven_day"], quota: true })).toBe(false)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 180_000)

    // expected === null writes only when no active profile-wide mark exists.
    ex.forgetProfileWide("work")
    expect(ex.markIfMatching("work", null, T0 + 90_000, "rate_limit_error", { markedAt: T0, buckets: ["five_hour"], quota: true })).toBe(true)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 90_000)
    expect(ex.markIfMatching("work", null, T0 + 300_000, "rate_limit_error", { markedAt: T0 + 1_000, buckets: ["seven_day"], quota: true })).toBe(false)
    expect(ex.snapshot()[0]?.until).toBe(T0 + 90_000)
  })
})

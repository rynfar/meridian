/**
 * Sticky session-to-profile routing (#383, design by @ShreeMulay).
 *
 * With multiple profiles configured, `routing = "sticky"` distributes
 * sessions across profiles while preserving session affinity — Anthropic's
 * prompt caching is per-account, so a session that flip-flops between
 * accounts pays a cold cache (full context re-creation) on every flip.
 *
 * Assignment uses rendezvous (highest-random-weight) hashing:
 *   - deterministic and stateless — stickiness survives proxy restarts with
 *     no persisted session→profile map to lose or corrupt
 *   - minimal disruption — adding an arm only moves the sessions that hash
 *     to the new arm; removing an arm only reassigns that arm's sessions
 *
 * Resolution priority (see resolveProfile): explicit x-meridian-profile
 * header > sticky assignment > active profile > config default > first.
 * Default mode is "active" (the pre-#383 chain) — existing setups are
 * byte-identical unless routing is explicitly enabled.
 *
 * This is a leaf module — no I/O. Most functions here are pure; the
 * exhaustion/assignment trackers below hold mutable in-memory state (by
 * design — see their own doc comments) but still perform no I/O.
 */

import { createHash } from "node:crypto"
import type { RouteKind } from "../telemetry/types"
import type { ClaudeModelFamily } from "./models"

export type RoutingMode = "active" | "sticky" | "priority" | "active+priority"

export const ACTIVE_PRIORITY = "active+priority" as const

/**
 * Every selectable mode, in the order the settings UI offers them. Single
 * source of truth: the mode list was previously written out again inside the
 * settings route's validator and a third time in the page's `<select>`, so a
 * new mode parsed correctly and still could not be selected.
 */
export const ROUTING_MODES: readonly RoutingMode[] = ["active", "sticky", "priority", ACTIVE_PRIORITY]

export type PriorityFailbackPolicy = "new-conversation" | "next-user-turn"

export type PriorityAssignment = {
  readonly profileId: string
  readonly requestId: string | undefined
}

export type PriorityPromotionInput = {
  readonly policy: PriorityFailbackPolicy
  readonly assignment: PriorityAssignment
  readonly requestId: string | undefined
  readonly requestKind: string | undefined
}

/**
 * Parse a routing mode string (from settings or MERIDIAN_ROUTING).
 * Unknown values fall back to "active" — a typo must never change
 * routing behavior into something surprising.
 *
 * The three original branches stay exact-match, so every value that falls back
 * to "active" today still does. Only the new mode accepts separator variants
 * ("active-priority", "active_priority", "active priority"): its canonical
 * spelling carries a `+`, which a query string decodes to a space, and being
 * strict there would turn one plausible transport detail into silently routing
 * all traffic to the active profile with no failover.
 */
export function getRoutingMode(raw: string | undefined): RoutingMode {
  const lower = raw?.toLowerCase()
  if (lower === "sticky") return "sticky"
  if (lower === "priority") return "priority"
  if (lower && lower.replace(/[\s+_-]/g, "") === "activepriority") return ACTIVE_PRIORITY
  return "active"
}

export function isPoolRouting(mode: RoutingMode): boolean {
  return mode === "priority" || mode === ACTIVE_PRIORITY
}

export function getPriorityFailbackPolicy(raw: string | undefined): PriorityFailbackPolicy {
  return raw?.toLowerCase() === "next-user-turn" ? "next-user-turn" : "new-conversation"
}

export function shouldPromotePriorityAssignment(input: PriorityPromotionInput): boolean {
  // Request ID equality, not kind alone, keeps same-turn tool continuations on fallback.
  return input.policy === "next-user-turn"
    && input.requestKind === "human"
    && input.requestId !== undefined
    && input.requestId !== input.assignment.requestId
}

/**
 * Classify how the serving profile was chosen, from values the caller already
 * holds. Runs per request, so it may never do I/O or read settings of its own.
 *
 * Undefined when the routing mode isn't known (the outer catch records before
 * routing resolves): the pin and the hop flag still prove
 * `pinned`/`priority-hop`, but "active" would be a guess, and a guess on an
 * attribution dashboard is worse than a blank.
 */
export function classifyRouteKind(input: {
  pinnedProfileHeader?: string | undefined
  /**
   * One internal hop of a pool dispatch. A flag rather than a header because
   * the failover re-enters the handler directly, so there is no second HTTP
   * request for a header to travel on.
   */
  priorityHop?: boolean | undefined
  routingMode?: RoutingMode | undefined
}): RouteKind | undefined {
  // Checked before the pin, even though every hop carries one: a hop IS pinned,
  // so testing the header first would report the mechanism instead of the
  // reason and make every failover attempt read as a deliberate pin.
  if (input.priorityHop) return input.routingMode === ACTIVE_PRIORITY ? "active+priority-hop" : "priority-hop"
  if (input.pinnedProfileHeader) return "pinned"
  if (input.routingMode === "sticky") return "sticky"
  if (input.routingMode === "priority") return "priority"
  if (input.routingMode === ACTIVE_PRIORITY) return ACTIVE_PRIORITY
  if (input.routingMode === "active") return "active"
  return undefined
}

/**
 * Rendezvous score for a (session, profile) pair: first 8 bytes of
 * sha256("<session>\0<profile>") as an unsigned bigint. sha256 is stable
 * across platforms and Node versions, so assignments never reshuffle on
 * upgrade (see the pinned-hash test).
 */
function rendezvousScore(sessionKey: string, profileId: string): bigint {
  const digest = createHash("sha256").update(`${sessionKey}\0${profileId}`).digest()
  return digest.readBigUInt64BE(0)
}

/**
 * Pick the sticky profile for a session: the profile with the highest
 * rendezvous score. Returns undefined when there is nothing to pick
 * (no session identity or no profiles) — callers fall through to the
 * normal resolution chain.
 */
export function pickStickyProfile(sessionKey: string, profileIds: readonly string[]): string | undefined {
  if (!sessionKey || profileIds.length === 0) return undefined
  let best: string | undefined
  let bestScore = -1n
  for (const id of profileIds) {
    const score = rendezvousScore(sessionKey, id)
    if (score > bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}

/**
 * Pinned (sessionKey, profiles, expected) triples guarding hash stability.
 * If an implementation change breaks these, every user's sessions would
 * silently reshuffle onto different accounts (cold caches) on upgrade —
 * treat that as a breaking change requiring a migration note, not a test
 * to update casually.
 */
export const RENDEZVOUS_STABLE_GUARD: ReadonlyArray<readonly [string, readonly string[], string]> = [
  // Hard-pinned literals computed once from sha256 — NOT derived from
  // pickStickyProfile, so the guard actually detects hash drift.
  ["sess-a", ["personal", "work"], "work"],
  ["sess-b", ["personal", "work"], "personal"],
  ["opencode-3f2a", ["a", "b", "c"], "b"],
]

// ---------------------------------------------------------------------------
// Priority routing (opt-in, routing="priority") — ordered pool with failover.
// Pure helpers + an injectable-clock exhaustion tracker; still no I/O.
// ---------------------------------------------------------------------------

/**
 * Resolve the effective pool order: the configured order (settings
 * "profileOrder" / MERIDIAN_PROFILE_ORDER) filtered to profiles that exist,
 * with unlisted profiles appended in config order. Unknown ids are returned
 * for a startup warning — a typo must never silently drop an account.
 */
export function resolvePriorityOrder(
  configuredIds: readonly string[],
  orderSetting: readonly string[] | undefined,
): { order: string[]; unknown: string[] } {
  const existing = new Set(configuredIds)
  const order: string[] = []
  const unknown: string[] = []
  for (const id of orderSetting ?? []) {
    if (!existing.has(id)) { unknown.push(id); continue }
    if (!order.includes(id)) order.push(id)
  }
  for (const id of configuredIds) if (!order.includes(id)) order.push(id)
  return { order, unknown }
}

/**
 * Pick the highest-priority profile that isn't exhausted. When every pool
 * member is exhausted, return the preferred (first) profile with the flag
 * set — callers still attempt it (marks may be stale), and per the design
 * decision the LAST tried profile's error is what ultimately surfaces.
 */
export function choosePriorityProfile(
  order: readonly string[],
  isExhausted: (id: string) => boolean,
): { id: string; allExhausted: boolean } | undefined {
  const preferred = order[0]
  if (preferred === undefined) return undefined
  for (const id of order) {
    if (!isExhausted(id)) return { id, allExhausted: false }
  }
  return { id: preferred, allExhausted: true }
}

/**
 * The pool profile that served a client session last, read from the session
 * mappings each profile keeps durably for it. A process-local assignment is
 * lost on restart; this recovers it, so a conversation with a warm prompt cache
 * on one account does not move to the head of the order and replay its whole
 * history on another. `lastUsedAt` returns undefined for a profile without a
 * mapping of the session.
 */
export function lastMappedProfile(
  order: readonly string[],
  lastUsedAt: (id: string) => number | undefined,
): string | undefined {
  let latest: { id: string; at: number } | undefined
  for (const id of order) {
    const at = lastUsedAt(id)
    if (at !== undefined && (latest === undefined || at > latest.at)) latest = { id, at }
  }
  return latest?.id
}

/**
 * Candidate order for `active+priority`: the active profile first, then the
 * priority order behind it as fallbacks.
 *
 * The active profile OUTRANKS an existing session assignment, which is the one
 * place this mode deliberately disagrees with `priority`. In `priority` the
 * pool head moves on its own (a cooldown expires) and affinity protects a
 * conversation from being dragged along - worth protecting, since a live
 * request here showed a 441k-token cache read at a 99.8% hit rate, all of which
 * is thrown away by a move. In `active+priority` the head only ever moves
 * because a human or a supervisor moved it, and moving running conversations is
 * precisely what they moved it FOR. Honouring the old assignment would mean
 * switching the active profile changed nothing for any conversation already
 * under way, which is every conversation that matters and leaves the mode
 * indistinguishable from plain `priority`.
 *
 * Affinity still applies BELOW the active profile: while the active profile is
 * refusing, a session returns to the same fallback it used last time rather
 * than being re-picked each turn, so an outage costs one cold cache instead of
 * one per turn.
 */
export function chooseActivePriorityCandidates(
  activeId: string,
  order: readonly string[],
  isExhausted: (id: string) => boolean,
  assigned?: string,
): string[] {
  // Deduped because a repeated id would make the dispatcher attempt the same
  // account twice, breaking its "each profile at most once per request" rule.
  const pool = [...new Set(order.includes(activeId) ? order : [activeId, ...order])]
  let first: string
  if (!isExhausted(activeId)) {
    first = activeId
  } else if (assigned && assigned !== activeId && pool.includes(assigned) && !isExhausted(assigned)) {
    first = assigned
  } else {
    first = pool.find(id => !isExhausted(id)) ?? activeId
  }
  return [first, ...pool.filter(id => id !== first && !isExhausted(id))]
}

export interface ExhaustionEntry {
  id: string
  until: number
  reason: string
}

/** A bench that applies only to requests for one model family. */
export interface ModelExhaustionEntry extends ExhaustionEntry {
  modelFamily: ClaudeModelFamily
}

export interface ExhaustionMarkOptions {
  /** When the refusal/exhaustion behind this mark was observed (epoch ms). Defaults to tracker clock. */
  markedAt?: number
  /** Known offending usage bucket(s) (e.g. ["seven_day"], ["five_hour"], ["seven_day_fable"]). Empty means unknown. */
  buckets?: readonly string[]
  /** True only when the mark comes from a quota refusal eligible for usage-based recovery. */
  quota?: boolean
}

export interface ExhaustionMarkIdentity {
  readonly token: number
  readonly markedAt: number
}

export interface ExhaustionMarkDetail extends ExhaustionEntry {
  markedAt: number
  buckets: readonly string[]
  quota: boolean
  /** Latest expiry of any overlapping non-quota refusal recorded while this mark was live. */
  nonQuotaUntil: number | null
  /** Latest expiry of any overlapping unidentified quota refusal (empty buckets) recorded while this mark was live. */
  unidentifiedQuotaUntil: number | null
}

export interface ModelExhaustionMarkDetail extends ExhaustionMarkDetail {
  modelFamily: ClaudeModelFamily
}

type Mark = {
  token: number
  until: number
  reason: string
  markedAt: number
  buckets: string[]
  quota: boolean
  nonQuotaUntil: number | null
  unidentifiedQuotaUntil: number | null
}

/**
 * In-memory per-profile exhaustion marks with expiry. Deliberately not
 * persisted: this is routing hygiene, not durable truth — after a restart
 * the first failing request re-marks. A later mark may extend an entry but
 * an earlier one never shortens it (two concurrent failures shouldn't
 * un-learn the longer reset).
 *
 * A profile-wide mark benches the profile for every request. A model mark
 * (`markModel`) benches it only for requests of that model family, for a
 * refusal from a per-model weekly budget such as `seven_day_fable`.
 */
export class ProfileExhaustion {
  private readonly marks = new Map<string, Mark>()
  private readonly modelMarks = new Map<string, Map<ClaudeModelFamily, Mark>>()
  private nextToken = 0
  constructor(private readonly now: () => number = Date.now) {}

  mark(id: string, until: number, reason: string, opts?: ExhaustionMarkOptions): void {
    this.marks.set(id, this.mergeMark(this.marks.get(id), until, reason, opts))
  }

  markModel(id: string, family: ClaudeModelFamily, until: number, reason: string, opts?: ExhaustionMarkOptions): void {
    let families = this.modelMarks.get(id)
    if (!families) {
      families = new Map()
      this.modelMarks.set(id, families)
    }
    families.set(family, this.mergeMark(families.get(family), until, reason, opts))
  }

  /** Identity of the live profile-wide mark, if any. Never exposed on HTTP routes. */
  markIdentity(id: string): ExhaustionMarkIdentity | undefined {
    if (!this.live(this.marks, id)) return undefined
    const entry = this.marks.get(id)!
    return { token: entry.token, markedAt: entry.markedAt }
  }

  /** Identity of the live model-scoped mark, if any. Never exposed on HTTP routes. */
  modelMarkIdentity(id: string, family: ClaudeModelFamily): ExhaustionMarkIdentity | undefined {
    const families = this.modelMarks.get(id)
    if (!families || !this.live(families, family)) return undefined
    const entry = families.get(family)!
    return { token: entry.token, markedAt: entry.markedAt }
  }

  /** Refine a profile-wide mark only if the exact captured mark is still live, or absent when `expected` is `null`. */
  markIfMatching(
    id: string,
    expected: ExhaustionMarkIdentity | null,
    until: number,
    reason: string,
    opts?: ExhaustionMarkOptions,
  ): boolean {
    const current = this.markIdentity(id)
    if (expected === null) {
      if (current) return false
    } else if (!current || current.token !== expected.token || current.markedAt !== expected.markedAt) {
      return false
    }
    this.mark(id, until, reason, opts)
    return true
  }

  /** Refine a model-scoped mark only if the exact captured mark is still live. */
  markModelIfMatching(
    id: string,
    family: ClaudeModelFamily,
    expected: ExhaustionMarkIdentity,
    until: number,
    reason: string,
    opts?: ExhaustionMarkOptions,
  ): boolean {
    const current = this.modelMarkIdentity(id, family)
    if (!current || current.token !== expected.token || current.markedAt !== expected.markedAt) return false
    this.markModel(id, family, until, reason, opts)
    return true
  }

  /** Whether a request for `family` must skip this profile. Without a family only profile-wide marks count. */
  isExhausted(id: string, family?: ClaudeModelFamily): boolean {
    if (this.live(this.marks, id)) return true
    if (family === undefined) return false
    const families = this.modelMarks.get(id)
    if (!families) return false
    const benched = this.live(families, family)
    if (families.size === 0) this.modelMarks.delete(id)
    return benched
  }

  forget(id: string): void {
    this.marks.delete(id)
    this.modelMarks.delete(id)
  }

  /** Clear only the profile-wide mark, preserving independent per-model marks. */
  forgetProfileWide(id: string): void {
    this.marks.delete(id)
  }

  forgetModel(id: string, family: ClaudeModelFamily): void {
    const families = this.modelMarks.get(id)
    families?.delete(family)
    if (families?.size === 0) this.modelMarks.delete(id)
  }

  /** Live profile-wide entries only — expired marks are dropped on read. */
  snapshot(): ExhaustionEntry[] {
    const out: ExhaustionEntry[] = []
    for (const [id, entry] of this.marks) {
      if (entry.until <= this.now()) { this.marks.delete(id); continue }
      out.push({ id, until: entry.until, reason: entry.reason })
    }
    return out
  }

  /** Live model-scoped entries only — expired marks are dropped on read. */
  modelSnapshot(): ModelExhaustionEntry[] {
    const out: ModelExhaustionEntry[] = []
    for (const [id, families] of this.modelMarks) {
      for (const [modelFamily, entry] of families) {
        if (entry.until <= this.now()) { families.delete(modelFamily); continue }
        out.push({ id, modelFamily, until: entry.until, reason: entry.reason })
      }
      if (families.size === 0) this.modelMarks.delete(id)
    }
    return out
  }

  /** Live profile-wide marks with internal recovery metadata. Never exposed on HTTP routes. */
  detailSnapshot(): ExhaustionMarkDetail[] {
    const out: ExhaustionMarkDetail[] = []
    for (const [id, entry] of this.marks) {
      if (entry.until <= this.now()) { this.marks.delete(id); continue }
      out.push({
        id,
        until: entry.until,
        reason: entry.reason,
        markedAt: entry.markedAt,
        buckets: [...entry.buckets],
        quota: entry.quota,
        nonQuotaUntil: entry.nonQuotaUntil,
        unidentifiedQuotaUntil: entry.unidentifiedQuotaUntil,
      })
    }
    return out
  }

  /** Live model-scoped marks with internal recovery metadata. Never exposed on HTTP routes. */
  modelDetailSnapshot(): ModelExhaustionMarkDetail[] {
    const out: ModelExhaustionMarkDetail[] = []
    for (const [id, families] of this.modelMarks) {
      for (const [modelFamily, entry] of families) {
        if (entry.until <= this.now()) { families.delete(modelFamily); continue }
        out.push({
          id,
          modelFamily,
          until: entry.until,
          reason: entry.reason,
          markedAt: entry.markedAt,
          buckets: [...entry.buckets],
          quota: entry.quota,
          nonQuotaUntil: entry.nonQuotaUntil,
          unidentifiedQuotaUntil: entry.unidentifiedQuotaUntil,
        })
      }
      if (families.size === 0) this.modelMarks.delete(id)
    }
    return out
  }

  private mergeMark(existing: Mark | undefined, until: number, reason: string, opts?: ExhaustionMarkOptions): Mark {
    const now = this.now()
    const live = existing && existing.until > now ? existing : undefined
    const markedAt = opts?.markedAt ?? now
    const quota = opts?.quota ?? false
    const buckets = opts?.buckets ? [...new Set(opts.buckets.filter(Boolean))] : []
    const isUnidentifiedQuota = quota && buckets.length === 0
    const liveNonQuotaUntil = live?.nonQuotaUntil !== null && live?.nonQuotaUntil !== undefined && live.nonQuotaUntil > now
      ? live.nonQuotaUntil
      : null
    const nonQuotaUntil = quota
      ? liveNonQuotaUntil
      : Math.max(liveNonQuotaUntil ?? 0, until)
    const liveUnidentifiedQuotaUntil = live?.unidentifiedQuotaUntil !== null
      && live?.unidentifiedQuotaUntil !== undefined
      && live.unidentifiedQuotaUntil > now
      ? live.unidentifiedQuotaUntil
      : null
    const unidentifiedQuotaUntil = isUnidentifiedQuota
      ? Math.max(liveUnidentifiedQuotaUntil ?? 0, until)
      : liveUnidentifiedQuotaUntil
    if (live && live.until >= until) {
      const mergedBuckets = live.quota && quota && buckets.length > 0
        ? [...new Set([...live.buckets, ...buckets])]
        : live.buckets
      const nextMarkedAt = live.quota && quota && opts?.markedAt !== undefined
        ? Math.max(live.markedAt, markedAt)
        : live.markedAt
      return {
        ...live,
        token: ++this.nextToken,
        markedAt: nextMarkedAt,
        buckets: mergedBuckets,
        nonQuotaUntil,
        unidentifiedQuotaUntil,
      }
    }
    const mergedBuckets = live?.quota && quota && live.buckets.length > 0
      ? [...new Set([...live.buckets, ...buckets])]
      : buckets
    const nextMarkedAt = live?.quota && quota
      ? Math.max(live.markedAt, markedAt)
      : markedAt
    return {
      token: ++this.nextToken,
      until,
      reason,
      markedAt: nextMarkedAt,
      buckets: quota ? mergedBuckets : [],
      quota,
      nonQuotaUntil,
      unidentifiedQuotaUntil,
    }
  }

  private live<K>(marks: Map<K, Mark>, key: K): boolean {
    const entry = marks.get(key)
    if (!entry) return false
    if (entry.until <= this.now()) {
      marks.delete(key)
      return false
    }
    return true
  }
}

export interface QuotaRecoveryWindow {
  type: string
  utilization: number | null
  resetsAt: number | null
}

export interface QuotaRecoverySdkEntry {
  rateLimitType?: string
  status?: string
  utilization?: number | null
  resetsAt?: number
  overageStatus?: string
  overageResetsAt?: number
  observedAt: number
}

export interface QuotaMarkRecoveryInput {
  mark: Pick<
    ExhaustionMarkDetail,
    "until" | "reason" | "markedAt" | "buckets" | "quota" | "nonQuotaUntil" | "unidentifiedQuotaUntil"
  >
  /** True for a per-model weekly mark; false for a profile-wide mark. */
  modelScoped: boolean
  windows: readonly QuotaRecoveryWindow[]
  /** Observation timestamp of the fresh OAuth reading (epoch ms). */
  observedAt: number
  stale?: boolean
  weeklyReservePercent?: number
  sdkEntries: readonly QuotaRecoverySdkEntry[]
  now: number
}

const ACCOUNT_WIDE_QUOTA_WINDOWS: readonly string[] = ["five_hour", "seven_day"]
const BENCHED_REFRESH_EXPIRY_MARGIN_MS = 60_000

/**
 * Whether a fresh OAuth usage reading proves a live quota bench mark has
 * recovered — even when `resetsAt` did not change (e.g. an external reset).
 * Pure.
 */
export function canClearQuotaMarkFromUsage(input: QuotaMarkRecoveryInput): boolean {
  const { mark, modelScoped, windows, observedAt, stale, weeklyReservePercent, sdkEntries, now } = input
  if (stale) return false
  if (!mark.quota) return false
  if (mark.until <= now) return false
  if (mark.nonQuotaUntil !== null && mark.nonQuotaUntil > now) return false
  if (mark.unidentifiedQuotaUntil !== null && mark.unidentifiedQuotaUntil > now) return false
  if (mark.buckets.length === 0) return false
  if (!Number.isFinite(observedAt) || observedAt <= mark.markedAt) return false

  const byType = new Map<string, QuotaRecoveryWindow>()
  for (const w of windows) byType.set(w.type, w)

  for (const bucket of mark.buckets) {
    const w = byType.get(bucket)
    if (!w || typeof w.utilization !== "number" || !Number.isFinite(w.utilization) || w.utilization >= 1) {
      return false
    }
    if (
      bucket === WEEKLY_RESERVE_WINDOW
      && typeof weeklyReservePercent === "number"
      && Number.isFinite(weeklyReservePercent)
      && weeklyReservePercent > 0
      && weeklyReservePercent < 100
    ) {
      const limit = 1 - weeklyReservePercent / 100
      if (w.utilization >= limit) return false
    }
  }

  if (!modelScoped) {
    for (const windowType of ACCOUNT_WIDE_QUOTA_WINDOWS) {
      const w = byType.get(windowType)
      if (!w || typeof w.utilization !== "number" || !Number.isFinite(w.utilization)) continue
      if (w.utilization >= 1 && (w.resetsAt === null || w.resetsAt > now)) return false
    }
  }

  for (const entry of sdkEntries) {
    const entryType = entry.rateLimitType
    const isMarkedBucket = entryType !== undefined && mark.buckets.includes(entryType)
    const liveWindowRejection = (entry.status === "rejected" || (entry.utilization ?? 0) >= 1)
      && (entry.resetsAt === undefined || entry.resetsAt > now)
    const liveOverageRejection = entry.overageStatus === "rejected"
      && (entry.overageResetsAt === undefined || entry.overageResetsAt > now)
    if (modelScoped) {
      if (isMarkedBucket && liveWindowRejection && entry.observedAt >= observedAt) return false
      continue
    }
    if (liveOverageRejection) return false
    if (!liveWindowRejection) continue
    if (!isMarkedBucket || entry.observedAt >= observedAt) return false
  }

  return true
}

/**
 * Profiles with a live, identified quota bench mark old enough to warrant a
 * low-rate background usage refresh. Pure.
 */
export function eligibleBenchedRefreshIds(
  exhaustion: ProfileExhaustion,
  now: number,
  minAgeMs: number,
  lastAttemptAt: ReadonlyMap<string, number>,
): string[] {
  const eligible = new Set<string>()
  const consider = (mark: ExhaustionMarkDetail) => {
    if (!mark.quota) return
    if (mark.nonQuotaUntil !== null && mark.nonQuotaUntil > now) return
    if (mark.unidentifiedQuotaUntil !== null && mark.unidentifiedQuotaUntil > now) return
    if (mark.buckets.length === 0) return
    if (mark.until <= now + BENCHED_REFRESH_EXPIRY_MARGIN_MS) return
    if (now - mark.markedAt < minAgeMs) return
    const last = lastAttemptAt.get(mark.id)
    if (last !== undefined && now - last < minAgeMs) return
    eligible.add(mark.id)
  }
  for (const mark of exhaustion.detailSnapshot()) consider(mark)
  for (const mark of exhaustion.modelDetailSnapshot()) consider(mark)
  return [...eligible]
}

/**
 * Session-to-profile assignments with LRU eviction.
 *
 * A JS Map preserves insertion order and a bare `set()` on an EXISTING key
 * does not reorder it — so a plain map evicts first-inserted, which drops a
 * long-lived active conversation ahead of a newer idle one. Both read and
 * write therefore delete-then-set to refresh recency.
 *
 * Deliberately not persisted: this is routing hygiene, not durable truth.
 * After a restart the next request re-establishes the assignment.
 */
export class AssignmentStore {
  private readonly entries = new Map<string, PriorityAssignment>()

  constructor(private readonly max: number) {}

  /** Read an assignment, marking it most-recently-used. */
  get(key: string): PriorityAssignment | undefined {
    const value = this.entries.get(key)
    if (value === undefined) return undefined
    this.entries.delete(key)
    this.entries.set(key, value)
    return value
  }

  /** Write an assignment, marking it most-recently-used and evicting if over capacity. */
  set(key: string, value: PriorityAssignment): void {
    this.entries.delete(key)
    this.entries.set(key, value)
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
  }

  compareAndSet(
    key: string,
    expected: PriorityAssignment | undefined,
    value: PriorityAssignment,
  ): boolean {
    if (this.entries.get(key) !== expected) return false
    this.set(key, value)
    return true
  }

  get size(): number {
    return this.entries.size
  }
}

/**
 * How long a profile stays benched when a usage window is exhausted (#790).
 *
 * Meridian benches a failing profile until its quota window resets. Reading
 * that reset only from the `five_hour` window meant a weekly-capped profile
 * matched nothing and fell through to the 10-minute default — so it was
 * re-probed every 10 minutes, with a real failing upstream request on the
 * request path, for however many days the weekly window had left.
 *
 * Only the ACCOUNT-WIDE windows bench a profile for every model. Anthropic also
 * reports per-model weekly budgets (`seven_day_opus`, `seven_day_fable`, …),
 * and an exhausted one of those does not mean the account is unusable —
 * sidelining a profile for days because a single model's budget ran out would
 * be worse than the bug this fixes. A reported per-model refusal instead
 * benches the profile for that model family alone, until that bucket resets
 * (`perModelRefusalFamily`, `findModelCooldownReset`).
 */
export type CooldownWindowType = "five_hour" | "seven_day"

/** Account-wide windows, longest first — the order preference relies on it. */
const COOLDOWN_WINDOWS: readonly CooldownWindowType[] = ["seven_day", "five_hour"]

/**
 * Upper bound on a reset for each window, guarding against a garbage value
 * from upstream.
 *
 * This is per-window rather than one constant precisely because a single
 * constant is how the fix fails silently: a 6-hour cap applied to a weekly
 * reset flattens "resets in three days" to "resets in six hours" and quietly
 * recreates the re-probe loop at a slower interval. A `five_hour` window
 * cannot legitimately reset more than ~5h out; a `seven_day` one can reset up
 * to 7 days out, so 8 days covers it with room for clock skew.
 */
const COOLDOWN_CAP_MS: Record<CooldownWindowType, number> = {
  five_hour: 6 * 60 * 60_000,
  seven_day: 8 * 24 * 60 * 60_000,
}

export function cooldownCapMs(type: CooldownWindowType): number {
  return COOLDOWN_CAP_MS[type]
}

/** A usage window, normalized from either the rate-limit store or the OAuth snapshot. */
export interface CooldownWindow {
  type: string
  resetsAt: number | null | undefined
  /**
   * Whether this window is actually spent. Presence proves nothing — a healthy
   * account always carries both windows with future resets — so only genuine
   * exhaustion may set this.
   */
  exhausted: boolean
}

/**
 * The timestamp to bench a profile until, given its usage windows.
 *
 * Prefers the LONGEST exhausted account-wide window: a profile inside its
 * weekly cap stays unusable even once the five-hour window rolls over, so
 * benching only to the five-hour reset would resume probing a still-capped
 * account. Falls back to `now + defaultMs` when nothing is exhausted, which
 * keeps the conservative self-healing default for a mis-mark.
 *
 * Pure. Never returns a time in the past.
 */
export function resolveCooldownUntil(
  windows: readonly CooldownWindow[],
  now: number,
  defaultMs: number,
): number {
  return findCooldownReset(windows, now) ?? now + defaultMs
}

/**
 * The capped reset of the longest genuinely exhausted window, or null when
 * nothing here proves a window is spent.
 *
 * Split out of `resolveCooldownUntil` so a caller can tell "the account told us
 * when it frees up" from "we invented a conservative default" — a distinction
 * `resolveCooldownUntil` erases by design. `Retry-After` needs it (#901): a
 * real reset is worth sending, a fabricated one dressed as an observation is
 * not.
 */
export function findCooldownReset(
  windows: readonly CooldownWindow[],
  now: number,
): number | null {
  for (const type of COOLDOWN_WINDOWS) {
    const match = windows.find(w => w.type === type && w.exhausted && (w.resetsAt ?? 0) > now)
    if (match?.resetsAt) {
      return Math.min(match.resetsAt, now + cooldownCapMs(type))
    }
  }
  return null
}

/** A model family Anthropic reports its own weekly budget for. */
export type WeeklyModelFamily = "opus" | "sonnet" | "fable"

/** Per-model weekly buckets, keyed by Anthropic's window name. */
const PER_MODEL_BUCKETS: Record<string, WeeklyModelFamily> = {
  seven_day_opus: "opus",
  seven_day_sonnet: "sonnet",
  seven_day_fable: "fable",
}

/** The model family a per-model weekly bucket limits, or null for any other bucket. */
export function perModelBucketFamily(bucket: string | null | undefined): WeeklyModelFamily | null {
  return bucket && Object.hasOwn(PER_MODEL_BUCKETS, bucket) ? PER_MODEL_BUCKETS[bucket]! : null
}

/**
 * The model family a quota refusal benches on its own, or null when it must
 * bench the whole profile.
 *
 * Only a bucket Anthropic named (`reported`) qualifies. A `cached_usage`
 * guess picks whichever window looked hottest, and a wrong per-model guess
 * would keep sending every other model's requests into an account that
 * refuses them all. The bucket must also limit the refused request's own
 * family: a fable budget cannot be why an opus request was refused, so that
 * diagnosis describes some earlier refusal, not this one.
 */
export function perModelRefusalFamily(
  diagnosis: { bucket: string | null; reported: boolean } | undefined,
  requestFamily: ClaudeModelFamily,
): WeeklyModelFamily | null {
  if (!diagnosis?.reported) return null
  const family = perModelBucketFamily(diagnosis.bucket)
  return family === requestFamily ? family : null
}

/**
 * When a per-model weekly bucket reopens: Anthropic's named reset first, then
 * the profile's own exhausted window for that bucket, or null when neither
 * says. Capped like the account-wide weekly window. Pure.
 */
export function findModelCooldownReset(
  bucket: string,
  namedReset: number | null | undefined,
  windows: readonly CooldownWindow[],
  now: number,
): number | null {
  const cap = now + cooldownCapMs("seven_day")
  if (namedReset && namedReset > now) return Math.min(namedReset, cap)
  const match = windows.find(w => w.type === bucket && w.exhausted && (w.resetsAt ?? 0) > now)
  return match?.resetsAt ? Math.min(match.resetsAt, cap) : null
}

// ---------------------------------------------------------------------------
// Weekly reserve (opt-in, pool routing). See profiles-routing.spec.md.
// ---------------------------------------------------------------------------

/** The account-wide weekly window the reserve is measured against. */
export const WEEKLY_RESERVE_WINDOW = "seven_day"

/** How long a reading with no reset time may keep a profile held. */
export const WEEKLY_RESERVE_UNKNOWN_RESET_MAX_AGE_MS = 60 * 60_000

/** One observation of a profile's weekly window, from any source. */
export interface WeeklyUsageReading {
  /** 0..1, or absent when the source did not report it. */
  utilization: number | null | undefined
  /** Epoch ms of the window's reset, or absent when unknown. */
  resetsAt: number | null | undefined
  /** Epoch ms the reading was taken. */
  observedAt: number
}

export interface WeeklyReserveHold {
  utilization: number
  /** When the hold lifts on its own (the window's reset), if known. */
  until: number | undefined
}

/**
 * Parse reserve percentages from `MERIDIAN_WEEKLY_RESERVE`
 * (`personal=20,work=10`), which takes precedence, or the `weeklyReserve`
 * setting. Values must be in (0, 100); anything else is returned as invalid.
 */
export function parseWeeklyReserves(
  env: string | undefined,
  setting: Readonly<Record<string, unknown>> | undefined,
): { reserves: Map<string, number>; invalid: string[] } {
  const reserves = new Map<string, number>()
  const invalid: string[] = []
  const accept = (id: string, value: unknown, label: string) => {
    const pct = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN
    if (id && Number.isFinite(pct) && pct > 0 && pct < 100) reserves.set(id, pct)
    else invalid.push(label)
  }
  if (env && env.trim()) {
    for (const part of env.split(",")) {
      const entry = part.trim()
      if (!entry) continue
      const eq = entry.indexOf("=")
      if (eq <= 0) { invalid.push(entry); continue }
      accept(entry.slice(0, eq).trim(), entry.slice(eq + 1).trim(), entry)
    }
    return { reserves, invalid }
  }
  if (setting && typeof setting === "object") {
    for (const [id, value] of Object.entries(setting)) accept(id.trim(), value, `${id}=${String(value)}`)
  }
  return { reserves, invalid }
}

/**
 * Whether a profile is holding its weekly reserve, from the newest reading
 * that still describes the current window: a reading past its reset, or one
 * with no reset older than WEEKLY_RESERVE_UNKNOWN_RESET_MAX_AGE_MS, is
 * ignored. No usable reading means no hold.
 */
export function weeklyReserveHold(
  reservePercent: number,
  readings: readonly WeeklyUsageReading[],
  now: number,
): WeeklyReserveHold | undefined {
  let newest: WeeklyUsageReading | undefined
  for (const reading of readings) {
    if (typeof reading.utilization !== "number" || !Number.isFinite(reading.utilization)) continue
    if (typeof reading.resetsAt === "number") {
      if (reading.resetsAt <= now) continue
    } else if (now - reading.observedAt > WEEKLY_RESERVE_UNKNOWN_RESET_MAX_AGE_MS) {
      continue
    }
    if (!newest || reading.observedAt > newest.observedAt) newest = reading
  }
  if (!newest || typeof newest.utilization !== "number") return undefined
  const limit = 1 - reservePercent / 100
  if (newest.utilization < limit) return undefined
  return {
    utilization: newest.utilization,
    until: typeof newest.resetsAt === "number" ? newest.resetsAt : undefined,
  }
}

/** Holds for every profile in `ids` that has a reserve and has reached it. */
export function weeklyReserveHolds(
  ids: readonly string[],
  reserves: ReadonlyMap<string, number>,
  readingsFor: (id: string) => readonly WeeklyUsageReading[],
  now: number,
): Map<string, WeeklyReserveHold> {
  const holds = new Map<string, WeeklyReserveHold>()
  if (reserves.size === 0) return holds
  for (const id of ids) {
    const pct = reserves.get(id)
    if (pct === undefined) continue
    const hold = weeklyReserveHold(pct, readingsFor(id), now)
    if (hold) holds.set(id, hold)
  }
  return holds
}

export type WeeklyReserveEvent =
  | { event: "priority.weekly_reserve_held"; data: { profile: string; utilization: number; until: number | undefined } }
  | { event: "priority.weekly_reserve_released"; data: { profile: string } }
  | { event: "priority.weekly_reserve_invalid"; data: { invalid: string[] } }
  | { event: "priority.weekly_reserve_unknown_ids"; data: { unknown: string[] } }

/**
 * Per-instance reserve state: which profiles are held, plus log events for
 * transitions and for configuration problems (each distinct problem once).
 */
export class WeeklyReserveTracker {
  private readonly held = new Set<string>()
  private lastInvalid = ""
  private lastUnknown = ""

  evaluate(input: {
    ids: readonly string[]
    /** Every Claude profile id, for reporting reserves naming no profile. */
    knownIds: readonly string[]
    parsed: { reserves: ReadonlyMap<string, number>; invalid: readonly string[] }
    readingsFor: (id: string) => readonly WeeklyUsageReading[]
    now: number
  }): { holds: Map<string, WeeklyReserveHold>; events: WeeklyReserveEvent[] } {
    const events: WeeklyReserveEvent[] = []
    const invalidKey = input.parsed.invalid.join(",")
    if (invalidKey && invalidKey !== this.lastInvalid) {
      events.push({ event: "priority.weekly_reserve_invalid", data: { invalid: [...input.parsed.invalid] } })
    }
    this.lastInvalid = invalidKey
    const known = new Set(input.knownIds)
    const unknown = [...input.parsed.reserves.keys()].filter(id => !known.has(id))
    const unknownKey = unknown.join(",")
    if (unknownKey && unknownKey !== this.lastUnknown) {
      events.push({ event: "priority.weekly_reserve_unknown_ids", data: { unknown } })
    }
    this.lastUnknown = unknownKey

    const holds = weeklyReserveHolds(input.ids, input.parsed.reserves, input.readingsFor, input.now)
    for (const [id, hold] of holds) {
      if (this.held.has(id)) continue
      this.held.add(id)
      events.push({ event: "priority.weekly_reserve_held", data: { profile: id, utilization: hold.utilization, until: hold.until } })
    }
    for (const id of input.ids) {
      if (holds.has(id) || !this.held.has(id)) continue
      this.held.delete(id)
      events.push({ event: "priority.weekly_reserve_released", data: { profile: id } })
    }
    return { holds, events }
  }
}

// ---------------------------------------------------------------------------
// Extra Usage as a last resort (pool routing). See profiles-routing.spec.md.
// ---------------------------------------------------------------------------

/**
 * When pool routing may send work to an account that pays for it with Extra
 * Usage: `reserve` (default) only once no account has plan allowance left,
 * `never` not at all, `immediately` in normal order (no special treatment).
 * The same three words the ChatGPT side uses for Codex credits.
 */
export type ClaudeExtraUsagePolicy = "never" | "reserve" | "immediately"

export const CLAUDE_EXTRA_USAGE_POLICIES: readonly ClaudeExtraUsagePolicy[] = ["never", "reserve", "immediately"]

/** Unknown values fall back to `reserve`: a typo must not start spending money. */
export function getClaudeExtraUsagePolicy(raw: string | undefined): ClaudeExtraUsagePolicy {
  const lower = raw?.trim().toLowerCase()
  return lower === "never" || lower === "immediately" ? lower : "reserve"
}

/** Account-wide plan windows; a spent per-model bucket does not put a turn on Extra Usage. */
const PLAN_WINDOWS: readonly string[] = ["five_hour", "seven_day"]

/** SDK buckets whose `isUsingOverage` speaks for the whole account. */
const SDK_ACCOUNT_BUCKETS: readonly string[] = [...PLAN_WINDOWS, "default", "overage"]

/** What has been observed about one account, from either source. Never fetches. */
export interface ExtraUsageEvidence {
  /** SDK rate-limit events: `isUsingOverage` says whether the last turn drew Extra Usage. */
  sdk: ReadonlyArray<{ rateLimitType?: string; isUsingOverage?: boolean; resetsAt?: number; observedAt: number }>
  /** The cached OAuth usage snapshot, when there is one. */
  oauth?: {
    fetchedAt: number
    windows: ReadonlyArray<{ type: string; utilization: number | null; resetsAt: number | null }>
  }
}

/**
 * Whether the account's next turn would be paid for with Extra Usage: the
 * newest observation says so. An SDK event from an account-wide bucket names
 * it directly; a per-model bucket says nothing about other models (#1524). An
 * OAuth snapshot implies it when an account-wide plan window is spent. Its
 * `extra_usage.is_enabled` is not consulted: Team seats can report it off
 * while organisation overage serves them (#1347).
 * A reading past its window's reset, or one with no reset older than an hour,
 * says nothing about now.
 */
export function drawsExtraUsage(evidence: ExtraUsageEvidence, now: number): boolean {
  let newest: { at: number; drawing: boolean } | undefined
  const consider = (at: number, drawing: boolean) => {
    if (!newest || at > newest.at) newest = { at, drawing }
  }
  for (const entry of evidence.sdk) {
    if (typeof entry.isUsingOverage !== "boolean") continue
    if (entry.rateLimitType !== undefined && !SDK_ACCOUNT_BUCKETS.includes(entry.rateLimitType)) continue
    const live = typeof entry.resetsAt === "number"
      ? entry.resetsAt > now
      : now - entry.observedAt <= WEEKLY_RESERVE_UNKNOWN_RESET_MAX_AGE_MS
    if (live) consider(entry.observedAt, entry.isUsingOverage)
  }
  const oauth = evidence.oauth
  if (oauth) {
    const planSpent = oauth.windows.some(w => PLAN_WINDOWS.includes(w.type)
      && typeof w.utilization === "number" && w.utilization >= 1
      && typeof w.resetsAt === "number" && w.resetsAt > now)
    consider(oauth.fetchedAt, planSpent)
  }
  return newest?.drawing ?? false
}

export interface ExtraUsageOrder {
  /** The pool order to route with. */
  order: string[]
  /** Accounts moved behind every account with plan allowance; not a home for a session. */
  lastResort: Set<string>
  /** `never` left no account to route to; `order` is then the input order. */
  refused: boolean
}

/**
 * Apply the policy to a pool order. `available` says whether an account can
 * take work at all (not benched); an account on Extra Usage only gives way to
 * one that can, so a pool whose other members are benched still gets served.
 */
export function orderForExtraUsage(
  order: readonly string[],
  policy: ClaudeExtraUsagePolicy,
  drawing: (id: string) => boolean,
  available: (id: string) => boolean,
): ExtraUsageOrder {
  const onExtraUsage = policy === "immediately" ? [] : order.filter(drawing)
  if (onExtraUsage.length === 0) return { order: [...order], lastResort: new Set(), refused: false }
  const onPlan = order.filter(id => !onExtraUsage.includes(id))
  // A refused pool keeps its order so the caller still reaches its refusal
  // path; a retained route may still need to resume on its account.
  if (policy === "never") return { order: onPlan.length > 0 ? onPlan : [...order], lastResort: new Set(), refused: onPlan.length === 0 }
  if (!onPlan.some(available)) return { order: [...order], lastResort: new Set(), refused: false }
  return { order: [...onPlan, ...onExtraUsage], lastResort: new Set(onExtraUsage), refused: false }
}

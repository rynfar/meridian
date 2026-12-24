import { describe, expect, test } from "bun:test"
import { SessionTurnCoordinator } from "../proxy/session/turnCoordinator"
import type { CrossProcessTurnLease } from "../proxy/session/crossProcessTurnCoordinator"
import { SessionLifecycleLockError } from "../proxy/session/lifecycleErrors"
import { BookkeepingCommitUncertainError } from "../proxy/session/bookkeeping/database"
import {
  TurnFenceRecoveryRegistry,
  classifyFenceError,
  classifyMappingCleanupState,
  classifyPriorityCleanupState,
  computeTurnFenceRetryDelayMs,
  describeMappingCleanupMismatch,
  formatFenceErrorDetail,
  formatTurnFenceDiagnostic,
  sanitizeFenceCause,
  sanitizeFenceDetail,
  type PriorityCleanupExpectation,
  type SessionTurnFenceCleanupOutcome,
} from "../proxy/session/turnFenceRecovery"
import type {
  DurablePriorityAssignment,
  PriorityRecoveryStateLookupResult,
  SharedSessionLookupResult,
  StoredSession,
} from "../proxy/sessionStore"

function fakeCrossProcessLease() {
  let released = 0
  let heartbeatsStopped = 0
  let failReleaseWith: Error | undefined
  const lease: CrossProcessTurnLease = {
    waitedMs: 0,
    stopHeartbeat: () => {
      heartbeatsStopped++
    },
    release: async () => {
      released++
      if (failReleaseWith) throw failReleaseWith
    },
  }
  return {
    lease,
    released: () => released,
    heartbeatsStopped: () => heartbeatsStopped,
    failRelease: (error: Error) => { failReleaseWith = error },
  }
}

function fakeStoredSession(claudeSessionId = "sdk-1"): StoredSession {
  return {
    claudeSessionId,
    createdAt: 1,
    lastUsedAt: 1,
    messageCount: 2,
    lineageHash: "hash",
  }
}

function fakeAssignment(overrides: Partial<DurablePriorityAssignment> = {}): DurablePriorityAssignment {
  return {
    profileId: "work",
    lastHumanTurnDigest: "a".repeat(43),
    lastHumanTurnIssuedAt: 100,
    mappingKey: "work:sess-1",
    mappingGeneration: "gen-1",
    generationId: "assign-gen-1",
    updatedAt: 1,
    ...overrides,
  }
}

function waitFor(predicate: () => boolean, timeoutMs = 1_500): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      if (predicate()) return resolve()
      if (Date.now() - started > timeoutMs) return reject(new Error("Timed out waiting for condition"))
      setTimeout(check, 5)
    }
    check()
  })
}

const SECRET_TOKEN = "sk-ant-oat01-SENSITIVE_SECRET_12345"
const SECRET_PROMPT = "confidential user prompt snippet about payroll"

describe("turnFenceRecovery helpers", () => {
  test("computes bounded exponential backoff without overflow", () => {
    expect(computeTurnFenceRetryDelayMs(0, 100, 500)).toBe(100)
    expect(computeTurnFenceRetryDelayMs(1, 100, 500)).toBe(200)
    expect(computeTurnFenceRetryDelayMs(2, 100, 500)).toBe(400)
    expect(computeTurnFenceRetryDelayMs(3, 100, 500)).toBe(500)
    expect(computeTurnFenceRetryDelayMs(100, 100, 500)).toBe(500)
    expect(computeTurnFenceRetryDelayMs(-2, 100, 500)).toBe(100)
  })

  test("enforces strict controlled allowlist for error classes, codes, and reason tags", () => {
    const codedError = Object.assign(
      new Error(`failed with ${SECRET_TOKEN} ${SECRET_PROMPT} /home/user/.env`),
      { code: "ENOSPC" },
    )
    expect(classifyFenceError(codedError)).toBe("Error(ENOSPC)")
    expect(formatFenceErrorDetail("store_lookup_failed", codedError)).toBe("store_lookup_failed:Error(ENOSPC)")

    const nestedSqliteError = new BookkeepingCommitUncertainError(`unknown ${SECRET_TOKEN}`, {
      cause: Object.assign(new Error(SECRET_PROMPT), { code: "SQLITE_IOERR" }),
    })
    expect(classifyFenceError(nestedSqliteError)).toBe("BookkeepingCommitUncertainError(SQLITE_IOERR)")
    expect(formatFenceErrorDetail("publication_commit_uncertain", nestedSqliteError))
      .toBe("publication_commit_uncertain:BookkeepingCommitUncertainError(SQLITE_IOERR)")

    const lockError = new SessionLifecycleLockError(`lock contended ${SECRET_TOKEN}`)
    expect(classifyFenceError(lockError)).toBe("SessionLifecycleLockError")

    expect(classifyFenceError(new TypeError(SECRET_PROMPT))).toBe("TypeError")
    expect(classifyFenceError(Object.assign(new Error(SECRET_TOKEN), { name: "ArbitrarySecretError" }))).toBe("Error")
    expect(classifyFenceError(Object.assign(new Error(SECRET_TOKEN), { code: SECRET_TOKEN }))).toBe("Error")
    expect(classifyFenceError(`raw string ${SECRET_TOKEN} ${SECRET_PROMPT}`)).toBe("unknown_error")

    expect(sanitizeFenceDetail("expected_generation_mismatch")).toBe("expected_generation_mismatch")
    expect(sanitizeFenceDetail("rollback_transcript_identity_unavailable")).toBe("rollback_transcript_identity_unavailable")
    expect(sanitizeFenceDetail("store_lookup_failed:Error(EACCES)")).toBe("store_lookup_failed:Error(EACCES)")
    expect(sanitizeFenceDetail("BookkeepingCommitUncertainError(SQLITE_BUSY)")).toBe("BookkeepingCommitUncertainError(SQLITE_BUSY)")
    expect(sanitizeFenceDetail(`   ${SECRET_TOKEN}\n${SECRET_PROMPT}  `)).toBe("unknown_error")
    expect(sanitizeFenceDetail("expected generation mismatch (expected=gen-1, actual=gen-2)")).toBe("unknown_error")
    expect(sanitizeFenceDetail("   \n\t  ")).toBe("unknown_error")

    expect(sanitizeFenceCause("evict_session_failed")).toBe("evict_session_failed")
    expect(sanitizeFenceCause(`bogus_${SECRET_TOKEN}`)).toBe("unknown_error")
  })

  test("formats diagnostic metadata with deduplicated causes and allowlisted detail", () => {
    const noop = async (): Promise<SessionTurnFenceCleanupOutcome> => ({ state: "cleaned" })
    const diag = formatTurnFenceDiagnostic([
      {
        cause: "publication_commit_uncertain",
        detail: `raw ${SECRET_TOKEN}`,
        key: "sess-1",
        expectedGeneration: "gen-1",
        retryCleanup: noop,
      },
      {
        cause: "evict_session_exception",
        detail: "Error(ENOSPC)",
        retryCleanup: noop,
      },
      {
        cause: "publication_commit_uncertain",
        detail: "unknown_error",
        retryCleanup: noop,
      },
    ])
    expect(diag).toEqual({
      cause: "publication_commit_uncertain",
      causes: ["publication_commit_uncertain", "evict_session_exception"],
      detail: "unknown_error",
      key: "sess-1",
      expectedGeneration: "gen-1",
    })
  })

  test("classifies mapping cleanup by transcript identity rather than generation alone", () => {
    const absent: SharedSessionLookupResult = { status: "missing", generation: "missing:1" }
    expect(classifyMappingCleanupState(absent, "gen-1", "sdk-1")).toEqual({ state: "already_gone" })
    expect(describeMappingCleanupMismatch(absent, "gen-1", "sdk-1")).toBe("mapping_absent")

    const legacySame: SharedSessionLookupResult = { status: "missing", existing: fakeStoredSession("sdk-1"), generation: "gen-1" }
    expect(classifyMappingCleanupState(legacySame, "gen-1", "sdk-1")).toEqual({
      state: "still_blocked",
      detail: "legacy_mapping_still_present",
    })
    expect(describeMappingCleanupMismatch(legacySame, "gen-1", "sdk-1")).toBe("legacy_mapping_still_present")

    // Generation incremented while keeping the SAME poisoned transcript identity -> MUST stay fenced.
    const legacySameNewGen: SharedSessionLookupResult = { status: "missing", existing: fakeStoredSession("sdk-1"), generation: "gen-2" }
    expect(classifyMappingCleanupState(legacySameNewGen, "gen-1", "sdk-1")).toEqual({
      state: "still_blocked",
      detail: "same_transcript_generation_changed",
    })
    expect(describeMappingCleanupMismatch(legacySameNewGen, "gen-1", "sdk-1")).toBe("same_transcript_generation_changed")

    const legacyDistinct: SharedSessionLookupResult = { status: "missing", existing: fakeStoredSession("sdk-2"), generation: "gen-2" }
    expect(classifyMappingCleanupState(legacyDistinct, "gen-1", "sdk-1")).toEqual({ state: "superseded" })
    expect(describeMappingCleanupMismatch(legacyDistinct, "gen-1", "sdk-1")).toBe("expected_generation_mismatch")

    const foundSame: SharedSessionLookupResult = { status: "found", session: fakeStoredSession("sdk-1"), generation: "gen-1" }
    expect(classifyMappingCleanupState(foundSame, "gen-1", "sdk-1")).toEqual({
      state: "still_blocked",
      detail: "mapping_still_present",
    })
    expect(classifyMappingCleanupState(foundSame, undefined, "sdk-1").state).toBe("still_blocked")
    expect(describeMappingCleanupMismatch(foundSame, "gen-1", "sdk-1")).toBe("mapping_still_present")

    // High #2: metadata update bumps generation on the same poisoned claudeSessionId -> MUST stay fenced.
    const foundSameNewGen: SharedSessionLookupResult = { status: "found", session: fakeStoredSession("sdk-1"), generation: "gen-2" }
    expect(classifyMappingCleanupState(foundSameNewGen, "gen-1", "sdk-1")).toEqual({
      state: "still_blocked",
      detail: "same_transcript_generation_changed",
    })
    expect(describeMappingCleanupMismatch(foundSameNewGen, "gen-1", "sdk-1")).toBe("same_transcript_generation_changed")

    // Unknown poisoned transcript identity fails closed on any present row.
    expect(classifyMappingCleanupState(foundSameNewGen, "gen-1", undefined)).toEqual({
      state: "still_blocked",
      detail: "mapping_still_present",
    })

    // Distinct SDK transcript replaces the poisoned one -> safely superseded.
    const foundDistinct: SharedSessionLookupResult = { status: "found", session: fakeStoredSession("sdk-2"), generation: "gen-2" }
    expect(classifyMappingCleanupState(foundDistinct, "gen-1", "sdk-1")).toEqual({ state: "superseded" })
    expect(describeMappingCleanupMismatch(foundDistinct, "gen-1", "sdk-1")).toBe("expected_generation_mismatch")

    const readError: SharedSessionLookupResult = {
      status: "error",
      error: Object.assign(new Error(`EACCES ${SECRET_TOKEN} ${SECRET_PROMPT}`), { code: "EACCES" }),
    }
    expect(classifyMappingCleanupState(readError, "gen-1", "sdk-1")).toEqual({
      state: "still_blocked",
      detail: "store_lookup_failed:Error(EACCES)",
    })
    expect(describeMappingCleanupMismatch(readError, "gen-1", "sdk-1")).toBe("store_lookup_failed:Error(EACCES)")
  })

  test("classifyPriorityCleanupState verifies mapping, assignment, rollback protection, and attempt together", () => {
    const previousAssignment = fakeAssignment({
      profileId: "spare",
      mappingKey: "spare:sess-1",
      mappingGeneration: "old-gen",
      lastHumanTurnDigest: "b".repeat(43),
      lastHumanTurnIssuedAt: 50,
    })
    const expectation: PriorityCleanupExpectation = {
      key: "work:sess-1",
      routeKey: "route:sess-1",
      attemptOwnerToken: "11111111-1111-4111-8111-111111111111",
      publishedMappingGeneration: "pub-map-gen",
      poisonedClaudeSessionId: "sdk-poisoned",
      publishedAssignmentGeneration: "pub-assign-gen",
      publishedTurnDigest: "a".repeat(43),
      publishedTurnIssuedAt: 100,
      previousMapping: null,
      previousAssignment,
      previousRollbackClaudeSessionId: "sdk-spare",
      expectedRestoredRollbackMarker: null,
    }
    const cleanBase: Extract<PriorityRecoveryStateLookupResult, { status: "ok" }> = {
      status: "ok",
      mapping: { status: "missing", generation: "missing:1" },
      rollbackMapping: { status: "found", session: fakeStoredSession("sdk-spare"), generation: "old-gen" },
      assignment: {
        status: "found",
        assignment: previousAssignment,
        generation: "restored-assign-gen",
        attempt: {
          blocked: true,
          blockedTurnDigest: "a".repeat(43),
          blockedTurnIssuedAt: 100,
          pendingTurnDigest: null,
          pendingTurnIssuedAt: null,
          ownerToken: null,
          generationId: "attempt-gen-2",
          updatedAt: 2,
        },
      },
      rollbackMarker: null,
      mappingRollbackProtected: false,
    }

    // All 4 durable records restored/absent/blocked -> safe to release.
    expect(classifyPriorityCleanupState(cleanBase, expectation)).toEqual({ state: "superseded" })

    // Mapping absent + assignment absent + no marker + no attempt -> already_gone.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      assignment: { status: "missing", generation: "a:route:1" },
    }, expectation)).toEqual({ state: "already_gone" })

    // Mapping absent, but assignment is still the published route authority -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      assignment: {
        status: "found",
        assignment: fakeAssignment({ mappingKey: "work:sess-1", mappingGeneration: "pub-map-gen" }),
        generation: "pub-assign-gen",
      },
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_assignment_still_published" })

    // Assignment refreshed to a newer mappingGeneration on the same poisoned turn -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      assignment: {
        status: "found",
        assignment: fakeAssignment({ mappingKey: "work:sess-1", mappingGeneration: "refreshed-gen" }),
        generation: "refreshed-assign-gen",
      },
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_assignment_still_published" })

    // Mapping still holds poisoned transcript at a new generation -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      mapping: { status: "found", session: fakeStoredSession("sdk-poisoned"), generation: "new-map-gen" },
    }, expectation)).toEqual({ state: "still_blocked", detail: "same_transcript_generation_changed" })

    // Rollback marker still present -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      rollbackMarker: { mappingKey: "spare:sess-1", mappingGeneration: "old-gen" },
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_rollback_marker_present" })

    // Poisoned mapping still rollback-protected by any route -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      mappingRollbackProtected: true,
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_rollback_protected" })

    // Pending attempt still holds our ownerToken -> MUST stay fenced.
    if (cleanBase.assignment.status === "error") throw new Error("expected ok assignment")
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      assignment: {
        ...cleanBase.assignment,
        attempt: {
          blocked: false,
          blockedTurnDigest: null,
          blockedTurnIssuedAt: null,
          pendingTurnDigest: "a".repeat(43),
          pendingTurnIssuedAt: 100,
          ownerToken: expectation.attemptOwnerToken,
          generationId: "attempt-gen-1",
          updatedAt: 1,
        },
      },
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_attempt_pending" })

    // Foreign live ownerToken when assignment was only restored (not superseded by newer turn) -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      assignment: {
        ...cleanBase.assignment,
        attempt: {
          blocked: false,
          blockedTurnDigest: null,
          blockedTurnIssuedAt: null,
          pendingTurnDigest: "c".repeat(43),
          pendingTurnIssuedAt: 200,
          ownerToken: "22222222-2222-4222-8222-222222222222",
          generationId: "attempt-gen-2",
          updatedAt: 2,
        },
      },
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_attempt_foreign_owner" })

    // Distinct newer turn superseded mapping, assignment, and attempt with unrelated rollback marker -> safe.
    expect(classifyPriorityCleanupState({
      status: "ok",
      mapping: { status: "found", session: fakeStoredSession("sdk-newer"), generation: "newer-map-gen" },
      assignment: {
        status: "found",
        assignment: fakeAssignment({
          profileId: "other",
          mappingKey: "other:sess-1",
          mappingGeneration: "newer-other-gen",
          lastHumanTurnDigest: "d".repeat(43),
          lastHumanTurnIssuedAt: 300,
        }),
        generation: "newer-assign-gen",
        attempt: {
          blocked: false,
          blockedTurnDigest: null,
          blockedTurnIssuedAt: null,
          pendingTurnDigest: "d".repeat(43),
          pendingTurnIssuedAt: 300,
          ownerToken: "33333333-3333-4333-8333-333333333333",
          generationId: "newer-attempt-gen",
          updatedAt: 3,
        },
      },
      rollbackMarker: { mappingKey: "third:sess-1", mappingGeneration: "third-gen" },
      mappingRollbackProtected: false,
    }, expectation)).toEqual({ state: "superseded" })

    // Any lookup error across any record -> MUST stay fenced without leaking error.message.
    const lookupErr = Object.assign(new Error(SECRET_TOKEN), { code: "SQLITE_BUSY" })
    expect(classifyPriorityCleanupState({ status: "error", error: lookupErr }, expectation)).toEqual({
      state: "still_blocked",
      detail: "store_lookup_failed:Error(SQLITE_BUSY)",
    })
    expect(classifyPriorityCleanupState({
      ...cleanBase,
      rollbackMapping: { status: "error", error: lookupErr },
    }, expectation)).toEqual({
      state: "still_blocked",
      detail: "store_lookup_failed:Error(SQLITE_BUSY)",
    })
  })

  test("classifyPriorityCleanupState never treats a still-published same-identity assignment as restored", () => {
    const sharedDigest = "e".repeat(43)
    const previousMapping = fakeStoredSession("sdk-old")
    const previousAssignment = fakeAssignment({
      profileId: "work",
      mappingKey: "work:sess-1",
      mappingGeneration: "old-map-gen",
      generationId: "old-assign-id",
      lastHumanTurnDigest: sharedDigest,
      lastHumanTurnIssuedAt: 100,
    })
    const stillPublished = fakeAssignment({
      profileId: "work",
      mappingKey: "work:sess-1",
      mappingGeneration: "pub-map-gen",
      generationId: "pub-assign-id",
      lastHumanTurnDigest: sharedDigest,
      lastHumanTurnIssuedAt: 100,
    })
    const expectation: PriorityCleanupExpectation = {
      key: "work:sess-1",
      routeKey: "route:sess-1",
      attemptOwnerToken: "11111111-1111-4111-8111-111111111111",
      publishedMappingGeneration: "pub-map-gen",
      poisonedClaudeSessionId: "sdk-poisoned",
      publishedAssignmentGeneration: "pub-assign-gen",
      publishedTurnDigest: sharedDigest,
      publishedTurnIssuedAt: 100,
      previousMapping,
      previousAssignment,
      expectedRestoredRollbackMarker: null,
    }

    // Mapping deleted, but published assignment still active with identical profile, mappingKey, and turn identity.
    expect(classifyPriorityCleanupState({
      status: "ok",
      mapping: { status: "missing", generation: "missing:2" },
      assignment: {
        status: "found",
        assignment: stillPublished,
        generation: "pub-assign-gen",
      },
      rollbackMarker: null,
      mappingRollbackProtected: false,
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_assignment_still_published" })

    // Even when publishedAssignmentGeneration is omitted, published mappingGeneration still blocks release.
    expect(classifyPriorityCleanupState({
      status: "ok",
      mapping: { status: "found", session: fakeStoredSession("sdk-other"), generation: "other-map-gen" },
      assignment: {
        status: "found",
        assignment: stillPublished,
        generation: "refreshed-assign-gen",
      },
      rollbackMarker: null,
      mappingRollbackProtected: false,
    }, { ...expectation, publishedAssignmentGeneration: undefined }))
      .toEqual({ state: "still_blocked", detail: "priority_assignment_still_published" })

    // Even when both published generations match old-map-gen / are omitted, a matching mappingGeneration
    // cannot be called restored when the mapping itself is absent or replaced.
    expect(classifyPriorityCleanupState({
      status: "ok",
      mapping: { status: "missing", generation: "missing:3" },
      assignment: {
        status: "found",
        assignment: previousAssignment,
        generation: "pub-assign-gen",
      },
      rollbackMarker: null,
      mappingRollbackProtected: false,
    }, expectation)).toEqual({ state: "still_blocked", detail: "priority_assignment_still_published" })

    // Genuine same-key rollback restores previousMapping with a new matching generation -> allowed.
    expect(classifyPriorityCleanupState({
      status: "ok",
      mapping: { status: "found", session: previousMapping, generation: "restored-map-gen" },
      assignment: {
        status: "found",
        assignment: fakeAssignment({
          ...previousAssignment,
          mappingGeneration: "restored-map-gen",
          generationId: "restored-assign-id",
        }),
        generation: "restored-assign-gen",
      },
      rollbackMarker: null,
      mappingRollbackProtected: false,
    }, expectation)).toEqual({ state: "superseded" })
  })

  test("classifyPriorityCleanupState requires distinct rollbackMapping to exist and match previousAssignment", () => {
    const previousAssignment = fakeAssignment({
      profileId: "spare",
      mappingKey: "spare:sess-1",
      mappingGeneration: "old-spare-gen",
      lastHumanTurnDigest: "b".repeat(43),
      lastHumanTurnIssuedAt: 50,
    })
    const expectation: PriorityCleanupExpectation = {
      key: "work:sess-1",
      routeKey: "route:sess-1",
      attemptOwnerToken: "11111111-1111-4111-8111-111111111111",
      publishedMappingGeneration: "pub-map-gen",
      poisonedClaudeSessionId: "sdk-poisoned",
      publishedAssignmentGeneration: "pub-assign-gen",
      publishedTurnDigest: "a".repeat(43),
      publishedTurnIssuedAt: 100,
      previousMapping: null,
      previousAssignment,
      previousRollbackClaudeSessionId: "sdk-spare",
      expectedRestoredRollbackMarker: null,
    }
    const baseState: Extract<PriorityRecoveryStateLookupResult, { status: "ok" }> = {
      status: "ok",
      mapping: { status: "missing", generation: "missing:1" },
      assignment: {
        status: "found",
        assignment: previousAssignment,
        generation: "restored-assign-gen",
      },
      rollbackMarker: null,
      mappingRollbackProtected: false,
    }

    // Rollback mapping not inspected -> MUST stay fenced.
    expect(classifyPriorityCleanupState(baseState, expectation)).toEqual({
      state: "still_blocked",
      detail: "priority_recovery_incomplete",
    })

    // Rollback mapping deleted -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...baseState,
      rollbackMapping: { status: "missing", generation: "missing:2" },
    }, expectation)).toEqual({
      state: "still_blocked",
      detail: "mapping_absent",
    })

    // Rollback mapping replaced by a legacy denied row -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...baseState,
      rollbackMapping: { status: "missing", existing: fakeStoredSession("sdk-spare"), generation: "old-spare-gen" },
    }, expectation)).toEqual({
      state: "still_blocked",
      detail: "legacy_mapping_still_present",
    })

    // Rollback mapping generation bumped/mismatched -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...baseState,
      rollbackMapping: { status: "found", session: fakeStoredSession("sdk-spare"), generation: "other-spare-gen" },
    }, expectation)).toEqual({
      state: "still_blocked",
      detail: "expected_generation_mismatch",
    })

    // Rollback mapping transcript claudeSessionId mismatches expected rollback transcript -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...baseState,
      rollbackMapping: { status: "found", session: fakeStoredSession("sdk-wrong"), generation: "old-spare-gen" },
    }, expectation)).toEqual({
      state: "still_blocked",
      detail: "expected_generation_mismatch",
    })

    // Assignment mappingGeneration mismatches previousAssignment -> MUST stay fenced.
    expect(classifyPriorityCleanupState({
      ...baseState,
      assignment: {
        status: "found",
        assignment: fakeAssignment({ ...previousAssignment, mappingGeneration: "drifted-spare-gen" }),
        generation: "restored-assign-gen",
      },
      rollbackMapping: { status: "found", session: fakeStoredSession("sdk-spare"), generation: "old-spare-gen" },
    }, expectation)).toEqual({
      state: "still_blocked",
      detail: "expected_generation_mismatch",
    })

    // Missing expected rollback transcript ID -> MUST fail closed even when generation matches.
    expect(classifyPriorityCleanupState({
      ...baseState,
      rollbackMapping: { status: "found", session: fakeStoredSession("sdk-spare"), generation: "old-spare-gen" },
    }, { ...expectation, previousRollbackClaudeSessionId: undefined })).toEqual({
      state: "still_blocked",
      detail: "rollback_transcript_identity_unavailable",
    })

    // Present rollback mapping matching both generation and expected transcript -> safe to release.
    expect(classifyPriorityCleanupState({
      ...baseState,
      rollbackMapping: { status: "found", session: fakeStoredSession("sdk-spare"), generation: "old-spare-gen" },
    }, expectation)).toEqual({ state: "superseded" })
  })
})

describe("TurnFenceRecoveryRegistry", () => {
  test("keeps leases held while failing, strips secrets from thrown errors, and releases only after all cleanups succeed", async () => {
    const coordinator = new SessionTurnCoordinator()
    const lease = await coordinator.acquire("session:recover")
    const cross = fakeCrossProcessLease()
    const events: string[] = []
    let firstCalls = 0
    let secondCalls = 0

    const registry = new TurnFenceRecoveryRegistry({
      initialDelayMs: 10,
      maxDelayMs: 25,
      onFenced: ({ diagnostic }) => events.push(`fenced:${diagnostic.cause}:${diagnostic.detail}`),
      onRetryFailed: ({ attempt, cause, detail }) => events.push(`retry_failed:${attempt}:${cause}:${detail}`),
      onRecovered: ({ attempts, outcomes }) => events.push(`recovered:${attempts}:${outcomes.join(",")}`),
    })

    registry.retain({
      requestId: "req-1",
      turnKey: "session:recover",
      sessionTurnLease: lease,
      crossProcessTurnLease: cross.lease,
      records: [
        {
          cause: "evict_session_exception",
          detail: "Error(ENOSPC)",
          retryCleanup: async () => {
            firstCalls++
            if (firstCalls === 1) {
              throw Object.assign(new Error(`disk full ${SECRET_TOKEN} ${SECRET_PROMPT}`), { code: "ENOSPC" })
            }
            return { state: "cleaned" }
          },
        },
        {
          cause: "publication_commit_uncertain",
          detail: "publication_commit_uncertain",
          retryCleanup: async () => {
            secondCalls++
            if (secondCalls < 3) return { state: "still_blocked", detail: "store_lookup_failed:Error(SQLITE_BUSY)" }
            return { state: "already_gone" }
          },
        },
      ],
    })

    expect(coordinator.getFenceReason("session:recover")).toBe("evict_session_exception")
    expect(registry.activeCount).toBe(1)

    await waitFor(() => registry.activeCount === 0)
    expect(firstCalls).toBe(2)
    expect(secondCalls).toBe(3)
    expect(coordinator.getFenceReason("session:recover")).toBeUndefined()
    expect(cross.released()).toBe(1)
    expect(events[0]).toBe("fenced:evict_session_exception:Error(ENOSPC)")
    expect(events.some(e => e.startsWith("retry_failed:1:evict_session_exception:Error(ENOSPC)"))).toBe(true)
    expect(events.join("\n")).not.toContain(SECRET_TOKEN)
    expect(events.join("\n")).not.toContain(SECRET_PROMPT)
    expect(events.at(-1)).toBe("recovered:3:evict_session_exception:cleaned,publication_commit_uncertain:already_gone")
    await registry.close()
  })

  test("close aborts timers, stops heartbeat without releasing, and joins in-flight retry", async () => {
    const coordinator = new SessionTurnCoordinator()
    const lease = await coordinator.acquire("session:close")
    const cross = fakeCrossProcessLease()
    let finishAttempt!: (value: SessionTurnFenceCleanupOutcome) => void
    let attemptStarted!: () => void
    const started = new Promise<void>(resolve => { attemptStarted = resolve })
    let calls = 0

    const registry = new TurnFenceRecoveryRegistry({
      initialDelayMs: 10,
      maxDelayMs: 20,
    })

    registry.retain({
      requestId: "req-close",
      turnKey: "session:close",
      sessionTurnLease: lease,
      crossProcessTurnLease: cross.lease,
      records: [
        {
          cause: "evict_session_failed",
          detail: "priority_rollback_protected",
          retryCleanup: () => {
            calls++
            attemptStarted()
            return new Promise<SessionTurnFenceCleanupOutcome>(resolve => { finishAttempt = resolve })
          },
        },
      ],
    })

    await started
    const closePromise = registry.close()
    expect(registry.close()).toBe(closePromise)
    expect(cross.heartbeatsStopped()).toBe(1)
    expect(cross.released()).toBe(0)
    expect(coordinator.getFenceReason("session:close")).toBe("evict_session_failed")

    finishAttempt({ state: "still_blocked", detail: "mapping_still_present" })
    await closePromise

    await new Promise(resolve => setTimeout(resolve, 60))
    expect(calls).toBe(1)
    expect(cross.released()).toBe(0)
    expect(coordinator.getFenceReason("session:close")).toBe("evict_session_failed")
    lease.release()
  })

  test("retain after close fences synchronously, stops heartbeat, and schedules no retry", async () => {
    const coordinator = new SessionTurnCoordinator()
    const lease = await coordinator.acquire("session:after-close")
    const cross = fakeCrossProcessLease()
    let calls = 0
    const registry = new TurnFenceRecoveryRegistry({ initialDelayMs: 5, maxDelayMs: 10 })
    await registry.close()

    registry.retain({
      requestId: "req-after-close",
      turnKey: "session:after-close",
      sessionTurnLease: lease,
      crossProcessTurnLease: cross.lease,
      records: [{
        cause: "priority_rollback_failed",
        detail: "expected_generation_mismatch",
        retryCleanup: async () => {
          calls++
          return { state: "cleaned" }
        },
      }],
    })

    expect(coordinator.getFenceReason("session:after-close")).toBe("priority_rollback_failed")
    expect(cross.heartbeatsStopped()).toBe(1)
    expect(registry.activeCount).toBe(0)
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(calls).toBe(0)
    expect(cross.released()).toBe(0)
    lease.release()
  })

  test("classifies cross-process lease release rejection without leaking error messages", async () => {
    const coordinator = new SessionTurnCoordinator()
    const lease = await coordinator.acquire("session:xp-err")
    const cross = fakeCrossProcessLease()
    cross.failRelease(Object.assign(new Error(`rename failed ${SECRET_TOKEN} ${SECRET_PROMPT}`), { code: "ENOSPC" }))
    let reportedError: string | undefined

    const registry = new TurnFenceRecoveryRegistry({
      initialDelayMs: 5,
      maxDelayMs: 10,
      onCrossProcessReleaseFailed: ({ error }) => { reportedError = error },
    })

    registry.retain({
      requestId: "req-xp-err",
      turnKey: "session:xp-err",
      sessionTurnLease: lease,
      crossProcessTurnLease: cross.lease,
      records: [{
        cause: "evict_session_exception",
        detail: "Error(SQLITE_BUSY)",
        retryCleanup: async () => ({ state: "cleaned" }),
      }],
    })

    await waitFor(() => reportedError !== undefined)
    expect(reportedError).toBe("Error(ENOSPC)")
    expect(reportedError).not.toContain(SECRET_TOKEN)
    expect(reportedError).not.toContain(SECRET_PROMPT)
    expect(coordinator.getFenceReason("session:xp-err")).toBeUndefined()
    await registry.close()
  })
})

import { describe, expect, test } from "bun:test"
import { SessionTurnCoordinator } from "../proxy/session/turnCoordinator"
import type { CrossProcessTurnLease } from "../proxy/session/crossProcessTurnCoordinator"
import {
  TurnFenceRecoveryRegistry,
  classifyMappingCleanupState,
  computeTurnFenceRetryDelayMs,
  describeMappingCleanupMismatch,
  formatTurnFenceDiagnostic,
  sanitizeFenceDetail,
  type SessionTurnFenceCleanupOutcome,
} from "../proxy/session/turnFenceRecovery"
import type { SharedSessionLookupResult, StoredSession } from "../proxy/sessionStore"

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

function fakeStoredSession(): StoredSession {
  return {
    claudeSessionId: "sdk-1",
    createdAt: 1,
    lastUsedAt: 1,
    messageCount: 2,
    lineageHash: "hash",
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

describe("turnFenceRecovery helpers", () => {
  test("computes bounded exponential backoff without overflow", () => {
    expect(computeTurnFenceRetryDelayMs(0, 100, 500)).toBe(100)
    expect(computeTurnFenceRetryDelayMs(1, 100, 500)).toBe(200)
    expect(computeTurnFenceRetryDelayMs(2, 100, 500)).toBe(400)
    expect(computeTurnFenceRetryDelayMs(3, 100, 500)).toBe(500)
    expect(computeTurnFenceRetryDelayMs(100, 100, 500)).toBe(500)
    expect(computeTurnFenceRetryDelayMs(-2, 100, 500)).toBe(100)
  })

  test("sanitizes multiline and oversized details", () => {
    expect(sanitizeFenceDetail("   \n\t  ")).toBe("unspecified error")
    expect(sanitizeFenceDetail("line 1\n  line 2\tline 3")).toBe("line 1 line 2 line 3")
    const long = sanitizeFenceDetail("x".repeat(400))
    expect(long.length).toBe(240)
    expect(long.endsWith("...")).toBe(true)
  })

  test("formats diagnostic metadata with deduplicated causes", () => {
    const noop = async (): Promise<SessionTurnFenceCleanupOutcome> => ({ state: "cleaned" })
    const diag = formatTurnFenceDiagnostic([
      {
        cause: "publication_commit_uncertain",
        detail: "commit\nunknown",
        key: "sess-1",
        expectedGeneration: "gen-1",
        retryCleanup: noop,
      },
      {
        cause: "evict_session_exception",
        detail: "disk full",
        retryCleanup: noop,
      },
      {
        cause: "publication_commit_uncertain",
        detail: "duplicate",
        retryCleanup: noop,
      },
    ])
    expect(diag).toEqual({
      cause: "publication_commit_uncertain",
      causes: ["publication_commit_uncertain", "evict_session_exception"],
      detail: "commit unknown",
      key: "sess-1",
      expectedGeneration: "gen-1",
    })
  })

  test("classifies and describes durable mapping lookup states safely", () => {
    const absent: SharedSessionLookupResult = { status: "missing", generation: "missing:1" }
    expect(classifyMappingCleanupState(absent, "gen-1")).toEqual({ state: "already_gone" })
    expect(describeMappingCleanupMismatch(absent, "gen-1")).toBe("mapping absent")

    const legacySame: SharedSessionLookupResult = { status: "missing", existing: fakeStoredSession(), generation: "gen-1" }
    expect(classifyMappingCleanupState(legacySame, "gen-1").state).toBe("still_blocked")
    expect(describeMappingCleanupMismatch(legacySame, "gen-1")).toContain("legacy mapping present")

    const legacySuperseded: SharedSessionLookupResult = { status: "missing", existing: fakeStoredSession(), generation: "gen-2" }
    expect(classifyMappingCleanupState(legacySuperseded, "gen-1")).toEqual({ state: "superseded" })

    const foundSame: SharedSessionLookupResult = { status: "found", session: fakeStoredSession(), generation: "gen-1" }
    expect(classifyMappingCleanupState(foundSame, "gen-1").state).toBe("still_blocked")
    expect(classifyMappingCleanupState(foundSame, undefined).state).toBe("still_blocked")
    expect(describeMappingCleanupMismatch(foundSame, "gen-1")).toContain("still present at expected generation gen-1")

    const foundDiff: SharedSessionLookupResult = { status: "found", session: fakeStoredSession(), generation: "gen-2" }
    expect(classifyMappingCleanupState(foundDiff, "gen-1")).toEqual({ state: "superseded" })
    expect(describeMappingCleanupMismatch(foundDiff, "gen-1")).toBe("expected generation mismatch (expected=gen-1, actual=gen-2)")

    const readError: SharedSessionLookupResult = { status: "error", error: new Error("EACCES\npermission denied") }
    expect(classifyMappingCleanupState(readError, "gen-1")).toEqual({
      state: "still_blocked",
      detail: "store lookup failed: EACCES permission denied",
    })
    expect(describeMappingCleanupMismatch(readError, "gen-1")).toBe("store lookup failed: EACCES permission denied")
  })
})

describe("TurnFenceRecoveryRegistry", () => {
  test("keeps leases held while failing and releases only after all cleanups succeed", async () => {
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
      onRetryFailed: ({ attempt, cause }) => events.push(`retry_failed:${attempt}:${cause}`),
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
          detail: "ENOSPC",
          retryCleanup: async () => {
            firstCalls++
            if (firstCalls === 1) throw new Error("still full")
            return { state: "cleaned" }
          },
        },
        {
          cause: "publication_commit_uncertain",
          detail: "commit unknown",
          retryCleanup: async () => {
            secondCalls++
            if (secondCalls < 3) return { state: "still_blocked", detail: "still locked" }
            return { state: "already_gone" }
          },
        },
      ],
    })

    // Synchronously fenced before return.
    expect(coordinator.getFenceReason("session:recover")).toBe("evict_session_exception")
    expect(registry.activeCount).toBe(1)

    await waitFor(() => registry.activeCount === 0)
    expect(firstCalls).toBe(2)
    expect(secondCalls).toBe(3)
    expect(coordinator.getFenceReason("session:recover")).toBeUndefined()
    expect(cross.released()).toBe(1)
    expect(events[0]).toBe("fenced:evict_session_exception:ENOSPC")
    expect(events.some(e => e.startsWith("retry_failed:1:"))).toBe(true)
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
          detail: "rollback-protected",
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
    // Idempotent second call returns the same promise.
    expect(registry.close()).toBe(closePromise)
    expect(cross.heartbeatsStopped()).toBe(1)
    // Must not release early while cleanup has not succeeded.
    expect(cross.released()).toBe(0)
    expect(coordinator.getFenceReason("session:close")).toBe("evict_session_failed")

    finishAttempt({ state: "still_blocked", detail: "still blocked" })
    await closePromise

    await new Promise(resolve => setTimeout(resolve, 60))
    expect(calls).toBe(1)
    expect(cross.released()).toBe(0)
    expect(coordinator.getFenceReason("session:close")).toBe("evict_session_failed")

    // Cleanup for test hygiene.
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
        detail: "expected generation mismatch",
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

  test("catches cross-process lease release rejection via callback", async () => {
    const coordinator = new SessionTurnCoordinator()
    const lease = await coordinator.acquire("session:xp-err")
    const cross = fakeCrossProcessLease()
    cross.failRelease(new Error("ENOSPC on rename"))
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
        detail: "transient lock",
        retryCleanup: async () => ({ state: "cleaned" }),
      }],
    })

    await waitFor(() => reportedError !== undefined)
    expect(reportedError).toBe("ENOSPC on rename")
    expect(coordinator.getFenceReason("session:xp-err")).toBeUndefined()
    await registry.close()
  })
})

import { describe, expect, test } from "bun:test"
import { SessionTurnCoordinator, SessionTurnFencedError } from "../proxy/session/turnCoordinator"

describe("session turn coordinator", () => {
  test("serializes the same key but not different keys", async () => {
    const coordinator = new SessionTurnCoordinator()
    const first = await coordinator.acquire("id:a")
    let sameResolved = false
    const sameP = coordinator.acquire("id:a").then(lease => { sameResolved = true; return lease })
    const other = await coordinator.acquire("id:b")
    await Promise.resolve()
    expect(sameResolved).toBe(false)
    other.release()
    first.release()
    const same = await sameP
    same.release()
  })

  test("reports advancement only after a preceding committed turn", async () => {
    const coordinator = new SessionTurnCoordinator()
    const first = await coordinator.acquire("id:a")
    const secondP = coordinator.acquire("id:a")
    // Twice on purpose: silent-turn recovery re-stores the same turn, which
    // must count as one advancement, not two.
    first.markCommitted("work:a")
    first.markCommitted("work:a")
    first.release()
    const second = await secondP
    expect(second.advancedWhileWaiting("work:a")).toBe(true)
    second.release()

    const failed = await coordinator.acquire("id:a")
    const afterFailureP = coordinator.acquire("id:a")
    failed.release()
    const afterFailure = await afterFailureP
    expect(afterFailure.advancedWhileWaiting("work:a")).toBe(false)
    afterFailure.release()
  })

  test("does not report advancement after the holder exactly rolls its commit back", async () => {
    const coordinator = new SessionTurnCoordinator()
    const first = await coordinator.acquire("id:a")
    const secondP = coordinator.acquire("id:a")
    first.markCommitted("work:a")
    first.markRolledBack("work:a")
    // Repeated rollback is a no-op and cannot decrement another turn.
    first.markRolledBack("work:a")
    first.release()

    const second = await secondP
    expect(second.advancedWhileWaiting("work:a")).toBe(false)
    second.release()
  })

  test("reports advancement per scope, not across scopes", async () => {
    // One client session id backing two profiles is two independent
    // conversations: a commit under one must not invalidate the other.
    const coordinator = new SessionTurnCoordinator()
    const first = await coordinator.acquire("id:a")
    const secondP = coordinator.acquire("id:a")
    first.markCommitted("work:a")
    first.release()

    const second = await secondP
    expect(second.advancedWhileWaiting("work:a")).toBe(true)
    expect(second.advancedWhileWaiting("personal:a")).toBe(false)
    second.release()
  })

  test("cancelled waiter does not block following waiter and state is cleaned", async () => {
    const coordinator = new SessionTurnCoordinator()
    const first = await coordinator.acquire("id:a")
    const controller = new AbortController()
    const cancelled = coordinator.acquire("id:a", controller.signal)
    const nextP = coordinator.acquire("id:a")
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" })
    first.release()
    const next = await nextP
    next.release()
    expect(coordinator.size).toBe(0)
  })

  test("fencing rejects queued and new waiters immediately, preserves other keys, and clears on release", async () => {
    const coordinator = new SessionTurnCoordinator()
    const first = await coordinator.acquire("id:a")
    const abortController = new AbortController()
    const queued = coordinator.acquire("id:a", abortController.signal)

    first.fence("evict_session_exception")
    // Subsequent fence calls preserve the original cause.
    first.fence("evict_session_failed")

    expect(coordinator.isActive("id:a")).toBe(true)
    expect(coordinator.getFenceReason("id:a")).toBe("evict_session_exception")

    await expect(queued).rejects.toBeInstanceOf(SessionTurnFencedError)
    await expect(queued).rejects.toMatchObject({ reason: "evict_session_exception" })

    // Aborting the already-rejected waiter's signal must be a harmless no-op.
    abortController.abort()

    // New requests fail fast with the same fenced error.
    await expect(coordinator.acquire("id:a")).rejects.toMatchObject({
      name: "SessionTurnFencedError",
      reason: "evict_session_exception",
    })

    // Already-aborted callers still surface AbortError even while fenced.
    const alreadyAborted = new AbortController()
    alreadyAborted.abort()
    await expect(coordinator.acquire("id:a", alreadyAborted.signal)).rejects.toMatchObject({ name: "AbortError" })

    // Other session keys remain unaffected.
    const other = await coordinator.acquire("id:b")
    other.release()

    // Releasing after cleanup clears the fence and removes idle state.
    first.release()
    expect(coordinator.getFenceReason("id:a")).toBeUndefined()
    expect(coordinator.isActive("id:a")).toBe(false)
    expect(coordinator.size).toBe(0)

    const recovered = await coordinator.acquire("id:a")
    recovered.release()
    // Fencing an already-released lease is a no-op.
    recovered.fence("evict_session_failed")
    expect(coordinator.getFenceReason("id:a")).toBeUndefined()
  })
})

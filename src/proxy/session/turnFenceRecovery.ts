import { setTimeout as delay } from "node:timers/promises"

/** Retry an exact cleanup while its turn is fenced. False means the fence must stay. */
export async function retryFencedTurnCleanup(
  cleanup: () => Promise<boolean>,
  signal: AbortSignal,
  recover: () => void,
  report: (error: unknown) => void,
): Promise<void> {
  let backoffMs = 500
  while (!signal.aborted) {
    await delay(backoffMs, undefined, { ref: false, signal }).catch((error) => {
      if (!signal.aborted) throw error
    })
    if (signal.aborted) return
    let cleaned: boolean
    try {
      cleaned = await cleanup()
    } catch (error) {
      if (signal.aborted) return
      report(error)
      backoffMs = Math.min(30_000, backoffMs * 2)
      continue
    }
    if (cleaned) recover()
    return
  }
}

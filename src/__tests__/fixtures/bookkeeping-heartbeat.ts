import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"

export interface AdmissionHeartbeat {
  budgetMs: number
  elapsedMs: number
  ticks: number[]
  maxGapMs: number
}

/** Include both edges: a completely starved timer cannot hide behind an empty sample array. */
export async function measureAdmissionHeartbeat(budgetMs: number, wait: () => Promise<void>): Promise<AdmissionHeartbeat> {
  const start = performance.now(), ticks: number[] = []
  const timer = setInterval(() => ticks.push(performance.now() - start), 5)
  try {
    await wait()
    const elapsedMs = performance.now() - start
    const edges = [0, ...ticks, elapsedMs]
    return { budgetMs, elapsedMs, ticks,
      maxGapMs: Math.max(...edges.slice(1).map((value, i) => value - edges[i]!)) }
  } finally { clearInterval(timer) }
}

export function assertAdmissionNotEarly(sample: Pick<AdmissionHeartbeat, "elapsedMs" | "budgetMs">): void {
  assert(sample.elapsedMs >= sample.budgetMs, `early expiry: ${sample.elapsedMs} < ${sample.budgetMs}`)
}

export function assertAdmissionHeartbeat(sample: AdmissionHeartbeat): void {
  assertAdmissionNotEarly(sample)
  assert(sample.elapsedMs < sample.budgetMs + 50, `late expiry: ${sample.elapsedMs}`)
  // The requested interval does not guarantee callback cadence. The existing
  // gap bound measures responsiveness; require a real callback as well.
  assert(sample.ticks.length > 0, "timer starved: no callbacks")
  assert(sample.maxGapMs <= 25, `timer gap ${sample.maxGapMs} > 25 ms`)
}

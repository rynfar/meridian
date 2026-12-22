/** Stable internal failure classification shared by provenance leaves. */
export class BuildProvenanceError extends Error {
  constructor(readonly reason: "git" | "git-interrupted" | "inputs-changed" | "invalid" | "building" | "gate") {
    super(`Build provenance unavailable: ${reason}`)
  }
}

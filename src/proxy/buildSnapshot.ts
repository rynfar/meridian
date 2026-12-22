import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { lstatSync, readlinkSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import { compareVersions } from "./buildInfo"
import { repositoryLinks } from "./localBuildInfo"

import { BuildProvenanceError } from "./buildProvenanceError"
import { fingerprintBudget, hashFileInto, readProvenanceText, RUNTIME_PROVENANCE_TIMEOUT_MS, type ProvenanceRead } from "./buildFingerprint"
export { BuildProvenanceError } from "./buildProvenanceError"

const BUILD_GIT_TIMEOUT_MS = 30_000

export function gitOutput(root: string, args: readonly string[], limit: number | "build" = RUNTIME_PROVENANCE_TIMEOUT_MS): string {
  const timeout = limit === "build" ? BUILD_GIT_TIMEOUT_MS : limit
  if (!Number.isFinite(timeout) || timeout <= 0) throw new BuildProvenanceError("git")
  // spawnSync joins the direct child and captured pipes before returning. Use
  // KILL rather than its default TERM: a TERM-resistant Git must not extend the
  // deadline and its eventual clean exit must not turn ETIMEDOUT into success.
  // This is not a process-tree or real-time scheduling guarantee.
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout, killSignal: "SIGKILL", maxBuffer: 2 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] })
  const code = result.error && "code" in result.error ? result.error.code : undefined
  if (limit === "build" && (result.signal || code === "ETIMEDOUT")) throw new BuildProvenanceError("git-interrupted")
  if (result.error || result.status !== 0) throw new BuildProvenanceError("git")
  return result.stdout.trimEnd()
}

/** The commit a source tree runs, without its content fingerprint: what a
 *  runtime still reports when the fingerprint does not fit its two-second
 *  budget, as on a heavily loaded host. Not comparable, since a sha alone
 *  cannot tell an edited tree from the one that started. */
export function sourceIdentity(root: string) {
  // One fresh recovery budget, not five independent two-second timeouts.
  // Establish the canonical root and SHA first; optional facts get at most
  // 250ms each so a repeated expensive status cannot monopolize recovery.
  const deadline = performance.now() + 2000
  const git = (args: readonly string[], maximum = 2000) => {
    const remaining = Math.floor(deadline - performance.now())
    if (remaining <= 0) throw new BuildProvenanceError("git")
    return gitOutput(root, args, Math.min(maximum, remaining))
  }
  if (realpathSync(git(["rev-parse", "--show-toplevel"])) !== realpathSync(root)) throw new BuildProvenanceError("invalid")
  const sha = git(["rev-parse", "HEAD"])
  const optional = (args: readonly string[]) => {
    try { return git(args, 250) }
    catch (error) {
      if (!(error instanceof BuildProvenanceError)) throw error
      return undefined
    }
  }
  const branch = optional(["rev-parse", "--abbrev-ref", "HEAD"])
  const status = optional(["status", "--porcelain=v1", "--untracked-files=all"])
  const dirty = status === undefined ? undefined : status.length > 0
  const remote = optional(["config", "--get", "remote.origin.url"]) ?? ""
  return {
    sha, ...(branch && branch !== "HEAD" ? { branch } : {}), ...(dirty !== undefined ? { dirty } : {}),
    ...repositoryLinks(remote, branch !== "HEAD" ? branch : undefined, sha),
  }
}

export function snapshotSource(root: string, read: ProvenanceRead = "runtime") {
  const budget = fingerprintBudget(read)
  const git = (args: readonly string[]) => gitOutput(root, args, read === "build" ? "build" : Math.min(RUNTIME_PROVENANCE_TIMEOUT_MS, budget.remainingMs()))
  if (realpathSync(git(["rev-parse", "--show-toplevel"])) !== realpathSync(root)) throw new BuildProvenanceError("invalid")
  const version = z.object({ version: z.string() }).parse(JSON.parse(readProvenanceText(join(root, "package.json"), 1024 * 1024, read))).version
  const sha = git(["rev-parse", "HEAD"])
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"])
  const status = git(["status", "--porcelain=v1", "--untracked-files=all"])
  const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean).sort()
  const hash = createHash("sha256").update(sha).update("\0").update(branch).update("\0").update(status)
  for (const file of new Set(files)) {
    budget.entry()
    hash.update("\0").update(file).update("\0")
    try {
      const path = join(root, file)
      const stat = lstatSync(path)
      hash.update(String(stat.mode)).update("\0")
      if (stat.isSymbolicLink()) hash.update(readlinkSync(path))
      else if (stat.isFile()) hashFileInto(hash, path, budget)
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") hash.update("deleted")
      else throw error
    }
  }
  let remote = ""
  let releaseVersion: string | undefined
  const optionalGitFailure = (error: unknown) => error instanceof BuildProvenanceError && (read === "runtime" || error.reason === "git")
  try { remote = git(["config", "--get", "remote.origin.url"]) }
  catch (error) { if (!optionalGitFailure(error)) throw error }
  try {
    const tag = git(["describe", "--tags", "--abbrev=0", "--match", "meridian-v[0-9]*", "--match", "v[0-9]*"])
    const tagVersion = /^(?:meridian-)?v(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.exec(tag)?.[1]
    // The release commit bumps package.json, so a reachable tag older than it
    // means newer tags were never fetched, not that the tree descends from it.
    if (tagVersion && compareVersions(tagVersion, version) >= 0) releaseVersion = tagVersion
  } catch (error) { if (!optionalGitFailure(error)) throw error }
  return {
    version, sha, ...(branch !== "HEAD" ? { branch } : {}), dirty: status.length > 0,
    sourceHash: hash.digest("hex"), ...(releaseVersion ? { releaseVersion } : {}),
    ...repositoryLinks(remote, branch !== "HEAD" ? branch : undefined, sha),
  }
}

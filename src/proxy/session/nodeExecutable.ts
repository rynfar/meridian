import { spawnSync } from "node:child_process"
import { realpathSync, statSync } from "node:fs"
import { isAbsolute } from "node:path"

let resolved: string | undefined

/**
 * The real Node binary for helper processes, also when Meridian runs under an
 * embedded Bun, whose process.execPath is Bun itself.
 *
 * PATH may select a version-manager shim rather than Node. Volta on Windows
 * loses multiline --eval arguments, and its PID identifies the shim instead of
 * the executor we need to fence. Use a short single-line probe, then spawn the
 * actual Node binary directly. An upgrade can remove the binary while Meridian
 * runs, so a missing one is looked up again. Any other error on its path is
 * reported: it does not prove an upgrade, and is no reason to switch
 * interpreters.
 */
export function resolveNodeExecutable(): string {
  if (typeof process.versions.bun !== "string") return process.execPath
  if (resolved !== undefined) {
    if (statSync(resolved, { throwIfNoEntry: false })) return resolved
    resolved = undefined
  }
  const probe = spawnSync("node", ["-p", "process.execPath"], {
    encoding: "utf8",
    timeout: 5_000,
    maxBuffer: 16 * 1024,
    windowsHide: true,
  })
  if (probe.error) throw probe.error
  const executable = probe.stdout?.trim()
  if (probe.status !== 0 || !executable || !isAbsolute(executable)) {
    throw new Error(`node on PATH did not name its executable (exit ${probe.status ?? probe.signal})`)
  }
  resolved = realpathSync(executable)
  return resolved
}

/**
 * The Node to try once more after `failed` ended before it ran any of our
 * code: Homebrew keeps an old Node whose libraries it has already removed.
 * Null when PATH still leads to `failed`, or to no working Node.
 */
export function otherNodeExecutable(failed: string): string | null {
  if (resolved === failed) resolved = undefined
  try {
    const other = resolveNodeExecutable()
    return other === failed ? null : other
  } catch {
    // The caller reports the failed start, and its next one looks Node up again.
    return null
  }
}

import { realpathSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { withFileLock } from "./lockedFile"
import type { CredentialStore } from "./tokenRefresh"

const BUSY = "Claude credential publication lock is unavailable. An interrupted writer's lock requires cleanup while all writers are stopped."
const localPublications = new Set<string | CredentialStore>()

export class ClaudeCredentialPublicationError extends Error {
  override readonly name = "ClaudeCredentialPublicationError"
  constructor(options?: ErrorOptions) { super(BUSY, options) }
}

export function canonicalCredentialPath(file: string): string {
  try {
    return realpathSync(file)
  } catch (error) {
    const parent = dirname(file)
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT") || parent === file) throw error
    return join(canonicalCredentialPath(parent), basename(file))
  }
}

export async function withClaudeCredentialPublication<T>(store: CredentialStore, operation: () => Promise<T>): Promise<T> {
  if (store.publicationLockTarget) {
    let acquired = false
    try {
      return await withFileLock(store.publicationLockTarget(), BUSY, () => {
        acquired = true
        return operation()
      })
    } catch (error) {
      if (acquired) throw error
      throw new ClaudeCredentialPublicationError({ cause: error })
    }
  }

  const key = store.refreshKey ?? store
  const deadline = performance.now() + 5_000
  while (localPublications.has(key)) {
    if (performance.now() >= deadline) throw new ClaudeCredentialPublicationError()
    await new Promise<void>(resolve => setTimeout(resolve, 10))
  }
  localPublications.add(key)
  try { return await operation() } finally { localPublications.delete(key) }
}

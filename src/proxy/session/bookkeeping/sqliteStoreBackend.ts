import type { SessionStoreBackend } from "./storeBackend"
import { lookupSharedSessionResult, lookupSharedSessionByClaudeIdResult } from "./storeMappingsSql"
import { lookupPriorityAssignmentResult, lookupPriorityRecoveryState } from "./storePrioritySql"
import { readSessionStoreSnapshot, readSessionStoreGenerationSnapshot, readSessionTranscriptPins,
  lookupSessionRecovery, listStoredSessions } from "./storeMaintenanceSql"
import { storeSharedSession } from "./storeWriteSql"
import { claimPriorityAttempt, releasePriorityAttempt, blockPriorityAttempt } from "./storeAttemptsSql"
import { storeSharedSessionAndPriorityAssignment } from "./storePublicationSql"
import { finalizeSharedSessionAndPriorityAssignment, rollbackSharedSessionAndPriorityAssignment,
  recoverPriorityPublicationRollback } from "./storeSettlementSql"
import { attachSharedTranscriptLocator, evictSharedSession, clearSharedSessions } from "./storeMaintenanceWriteSql"
import { listSupersededProfileConversations, pruneSupersededProfileCopies } from "./storeProfileCopiesSql"

/** Explicit installation only; importing the JSON facade never activates or loads this backend. */
export const sqliteSessionStoreBackend: SessionStoreBackend = {
  lookupSharedSessionResult, lookupSharedSessionByClaudeIdResult, lookupPriorityAssignmentResult,
  lookupPriorityRecoveryState,
  readSessionStoreSnapshot, readSessionStoreGenerationSnapshot, readSessionTranscriptPins,
  lookupSessionRecovery, listStoredSessions, storeSharedSession,
  claimPriorityAttempt, releasePriorityAttempt, blockPriorityAttempt,
  storeSharedSessionAndPriorityAssignment, finalizeSharedSessionAndPriorityAssignment,
  rollbackSharedSessionAndPriorityAssignment, recoverPriorityPublicationRollback,
  attachSharedTranscriptLocator, evictSharedSession, clearSharedSessions,
  listSupersededProfileConversations, pruneSupersededProfileCopies,
}

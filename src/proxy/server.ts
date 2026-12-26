import { mapStoreMutation } from "./session/storeMutationResult"
import { effectiveClientTools } from "./toolChanges"
import { providerPageHtml } from '../telemetry/providerPage'
import { providerOverview, isProviderFilter } from '../telemetry/providerView'
import { PAGE_LAYOUTS, isPageLayout, resolvePageLayout, withSavedLayout } from '../telemetry/pageLayout'
import { ClaudeProviderFacts, disabledProvider, providerSnapshot } from './backends/providerStatus'
import { chatGptProvider, CHATGPT_ADAPTER } from './backends/chatgptStatus'
import { chatGptVerdict, combineBackendVerdicts, type BackendStatus } from './chatgpt/health'
import { createChatGptBackend, type ChatGptSeatCreditState, type ChatGptSeatRefusal, type ChatGptTurnEvent, type ObservedSeatLimits } from './backends/chatgpt'
import { resolveChatGptSource } from './chatgpt/config'
import { startRenewalSchedule } from './chatgpt/owned'
import { ChatGptTurnLedger, chatGptTokenFields, createChatGptAdmission, createChatGptParityBackend, createUnpricedModelWarning, decorateChatGptTurn, type ChatGptTurnNotes } from './chatgpt/parity'
import { BURN_SPARSE_WINDOW_MS, creditBurn } from './chatgpt/creditRates'
import { chatGptFeatureCapabilities, effectiveCreditsPolicy, forcedReasoningSummary, getChatGptFeatures, resetChatGptFeatures, updateChatGptFeatures, validateChatGptFeatureUpdate } from './chatgpt/features'
import { resolveModelPricing } from '../telemetry/pricing'
import { getPricingOverrides } from '../telemetry/pricingStore'
import { computeSummary } from '../telemetry/percentiles'
import { CATALOG_CLIENT_VERSION, chatGptModelList, createChatGptModelCatalog, type CatalogModel } from './chatgpt/catalog'
import { createCodexClientVersion } from './chatgpt/clientVersion'
import { chatGptRefusalDiagnosis, createChatGptProfileSurface } from './chatgpt/profileSurface'
import { chatGptNameProblem, type ChatGptProfile } from './chatgpt/profiles'
import { applyChatGptRemoval, applyChatGptRename } from './chatgpt/seatOps'
import { getCodexUsage } from './codex/service'
import type { CodexUsageResponse } from './codex/types'
import { createUpstreamRegistry, isImageEndpoint, UnknownProviderError, type UpstreamEndpoint } from './upstream/backend'
import { createClaudeBackend } from './upstream/claude'
import { providerForModel } from './upstream/provider'
import { completeUpstreamResponse } from './upstream/completion'
import { Hono } from "hono"
import { cors } from "hono/cors"
import { stream } from "hono/streaming"
import { serve, createAdaptorServer } from "@hono/node-server"
import { getConnInfo } from "@hono/node-server/conninfo"
import { socketActivationFd, parseIdleExitSeconds, isModelRequestPath } from "./socketActivation"
import type { Server } from "node:http"
import { join } from "node:path"
import { configPath } from "../configDir"
import { query } from "@anthropic-ai/claude-agent-sdk"
import { rateLimitStore } from "./rateLimitStore"
import { guardUpstreamIdle, UpstreamIdleError, type LateIdleDeadline } from "./streamIdleGuard"
import { IdleStallCeilingError, IdleStallTracker, idleStallRequestKey } from "./idleStallCeiling"
import { resolveSessionGcLimits } from "./sessionGcLimits"
import { isClientStop, linkRequestAbort, type RequestAbortLink } from "./requestAbort"
import { processSessionTree, truncateSessionKey, type SessionTreeRegistration } from "./sessionTree"
import {
  CacheKeepaliveScheduler,
  cacheKeepaliveAccountBlock,
  PROMPT_CACHE_TTL_MS,
  classifyCacheTier,
  resolveCacheKeepaliveMode,
  resolveCacheKeepaliveMaxBeats,
  resolveCacheKeepaliveMaxInFlight,
  type CacheTierUsage,
} from "./cacheKeepalive"
import {
  cacheKeepaliveOptions,
  cacheTierUsageOf,
  createCacheKeepaliveRunner,
  currentCacheKeepaliveSessionId,
  type CacheKeepaliveRecipe,
} from "./cacheKeepaliveRunner"
import { AbortableSemaphore, getProcessSdkSemaphore, type SemaphoreLease } from "./concurrency"
import { InflightRegistry, isLoopbackPeer, onResponseDone, type InflightHandle } from "./inflight"
import { plog, setProxyDiagnosticSink, setProxyLogSilent } from "./operationalLog"
import { AdmissionHold, parseDrainOptions, type AdmissionReservation } from "./admissionHold"
import { DrainBodyError, readDrainBody } from "./drainBody"
import { isGenerationSubmission, onGenerationResponseSettled } from "./generationAdmission"
import { closeServerWithGracePeriod, joinShutdownCleanup, ShutdownProgress, trackServerConnections, waitForShutdownIdle, withShutdownDeadline } from "./shutdown"
import { fetchOAuthUsage, fetchOAuthUsageResult, toUsageEntry, peekOAuthUsage, clearOAuthUsageForProfile, quotaResetBody, redeemOAuthQuotaResetOnce, type OAuthUsageSnapshot } from "./oauthUsage"
import { isSameOriginRequest, isSameOriginCookieWrite, isSecureCookieRequest } from "../sameOrigin"
import { resolveSdkWorkingDirectory } from "./cwd"
import type { Context } from "hono"
import { DEFAULT_PROXY_CONFIG, resolveBackendConfig } from "./types"
import { createAntigravityServer } from "./backends/antigravity"
import { env, envBool, envInt, envIntValue, envVarSource } from "../env"
import { installErrorReporter } from "../errorReporting"
import type { ProxyConfig, ProxyInstance, ProxyServer } from "./types"
export type { ProxyConfig, ProxyInstance, ProxyServer }
// Public plugin-authoring types. Plugins import these to type their
// onRequest / onResponse / onTelemetry hooks against.
export type {
  Transform,
  RequestContext,
  ResponseContext,
  TelemetryContext,
  SessionContext,
  ToolUseContext,
  ToolResultContext,
  ErrorContext,
  TransformHook,
  ObserveHook,
} from "./transform"
// Public plugin-authoring runtime helpers. Plugin authors typically don't
// need these (just call your onRequest function directly in tests), but
// they're exposed for integration-style tests that want to chain multiple
// transforms through the same runner meridian uses internally.
export { runTransformHook, runObserveHook, buildPipeline, createRequestContext } from "./transform"
import { claudeLog } from "../logger"
import { contextWindowFor, replayBudgetFor, trimReplayHistory } from "./replayBudget"
import {
  capClientToolResults,
  formatBytes,
  formatWithheldHeaders,
  formatWithheldNote,
  isToolResultLimitsActive,
  isToolResultNoteEnabled,
  priorSameTurnPrefix,
  resolveToolResultLimits,
  TOOL_RESULTS_WITHHELD_HEADER,
  TOOL_RESULTS_WITHHELD_LIVE_HEADER,
  TOOL_RESULTS_WITHHELD_TOOLS_HEADER,
  type ToolResultCut,
  type ToolResultLimits,
} from "./toolResultLimits"
import {
  COMPACTION_HEADER,
  COMPACTION_TRIGGER_HEADER,
  describeCompaction,
  extractCompaction,
  formatCompactionHeaders,
  formatCompactionNote,
  isCompactionNoteEnabled,
  type Compaction,
} from "./compactionNote"
import { thinkingCompatibilityError } from "./haikuCompatibility"
import { PASSTHROUGH_DENY_REASON } from "./passthroughDenial"
import { exec as execCallback } from "child_process"
import { promisify } from "util"
import { randomUUID } from "crypto"
import { withClaudeLogContext } from "../logger"
import { parseToolInputObject } from "./toolInputJson"
import { createPassthroughMcpServer, sharedPassthroughMcpServer, sharedToolList, createPassthroughReplayToolNameRenderer, resolveClientToolName, normalizeToolInput, hasRepairableToolInput, computeToolSetKey, toolUseSignature, PASSTHROUGH_MCP_NAME, PASSTHROUGH_MCP_PREFIX, passthroughMcpPrefix, resolveAutoDeferDecision, clientOwnsToolSearch, sdkOwnsPrefixedToolSearch, referencedToolNames, clientSearchRegistrationTools } from "./passthroughTools"
import { describeLocalBootIdentity } from "./session/processIncarnation"
import { openCodePrimaryAgentContextHash, requiresOpenCodeAgentReplay } from "./adapters/opencodeAgentContext"
import { getOpenCodeSourceFeatureOverrides } from "./adapters/opencodeSourceFeatures"
import { detectServerTools, serverToolErrorMessage } from "./tools"
import { isSdkToolSearchCall, clientAbortDisposition, coalesceCompleteToolResultContinuation, createEarlyStopTracker, isClientForwardedToolUse, noteAssistantMessage, noteUserContent, settledToolCallAssistantUuid, settlesCheckpointThenContinues, shouldEarlyStop, toolResultUndoPlan, trackerCoversStreamedCalls } from "./passthroughEarlyStop"
import { checkEmptyToolInputs, checkUndeliveredToolUses, type EnvelopeViolation } from "./envelopeIntegrity"
import { classifyTurnOutcome, createRecoveryLifter, hasTruncatableText, shouldAttemptRecovery, shouldInjectSilentTurn, SILENT_TURN_NUDGE } from "./turnOutcome"
import { resolveAgentAlias } from "./agentMatch"
import { LRUMap } from "../utils/lruMap"

import { telemetryStore, diagnosticLog, createTelemetryRoutes, landingHtml, renderPrometheusMetrics, resolveTelemetryConfig, telemetryEnvSources, diagnosticLogCapacity } from "../telemetry"
import { detectSupervision } from "./supervision"
import type { RequestMetric } from "../telemetry"
import { assistantRefusalOf, type AssistantRefusal, canRecoverCapturedToolUses, uncapturedRecoveryVeto, streamedToolBlockVeto, cliRejectedToolResultDetails, unparseableToolJsonRejectionError, UnparseableToolJsonError, type CliToolRejectionReason, type StreamedToolBlockRecord, type UncapturedDeliveryVeto, classifyError, extractSdkTermination, formatSdkTermination, classifyResumeRefusal, isRateLimitError, isExtraUsageRequiredError, isExpiredTokenError, isAccountFailoverError, isQuotaRefusal, isOutputTokenCapExceeded } from "./errors"
import { createSseRelayStream, relayStreamAttempt } from "./sseFailureSniff"
import { refreshOAuthToken, ensureFreshToken, startBackgroundRefresh, stopBackgroundRefresh, createPlatformCredentialStore, readStoredCredentialSnapshot, getAuthRenewalStatus, getStoredPlanFields, renewalStatusFor, resolveRenewalWarnDays, type CredentialStore, type StoredPlanFields } from "./tokenRefresh"
import { authLifecycleLoggedOut, describeAuthLifecycleEvent, observeCredentialInBackground, onAuthLifecycleTransition, type AuthLifecycleTransition } from "./authLifecycle"
import { planAllowance } from "./planAllowance"
import { isCredentialsReadOnly, logCredentialsModeBanner } from "./credentialsMode"
import { runtimeCancelWarning } from "./runtimeCancelWarning"
import {
  createFileDesignTokenStore,
  createDesignLogin,
  getDesignAccessToken,
  resolveDesignAuthHeaders,
  buildDesignForwardHeaders,
  filterUpstreamResponseHeaders,
  isDesignAuthFailure,
  DESIGN_UPSTREAM_ORIGIN,
} from "./design"
import { checkPluginConfigured, isPluginlessOpenCodeRequest, notePluginlessOpenCodeRequest } from "./setup"
import { checkPiExtensionConfigured, noteMissingPiScrubRequest, notePluginlessPiRequest } from "./piSetup"
import { describeBuildDrift } from "./buildInfo"
import { buildRuntime } from "./buildRuntime"
import { checkPluginsNow, getLatestVersion, isUpdateCheckEnabled, startUpdateCheck, stopUpdateCheck } from "./updateCheck"
import { getPluginUpdates, trackPlugins } from "./pluginUpdateCheck"
import { createAuthStatusOwner } from "./authStatusOwnership"
import { mapModelToClaudeModel, claudeModelFamily, type ClaudeModelFamily, resolveClaudeExecutableAsync, resolveSdkModelDefaults, explicitModelPin, CANONICAL_SONNET_MODEL, isClosedControllerError, getClaudeAuthStatusAsync, getAuthCacheInfo, expireAuthStatusCache, getResolvedClaudeExecutableInfo, hasExtendedContext, stripExtendedContext, recordExtendedContextUnavailable, recordExtendedContextRateLimited, isExtendedContextKnownUnavailable, subscriptionIncludesExtendedContext } from "./models"
import { livenessReport, readinessReport, renderProbe } from "./probes"
import { UpstreamReachability, DEFAULT_OVERRIDE_TTL_MS, MAX_OVERRIDE_TTL_MS, unreachableDetail, withReachability } from "./upstreamReachability"
import { resolveReachabilityThresholds } from "./upstreamReachabilityConfig"
import type { AnthropicSseEvent } from "./openai"
import { translateOpenAiToAnthropic, translateAnthropicToOpenAi, buildModelList, createSseTranslator, translateAnthropicSseError } from "./openai"
import { normalizeJcodeSessionId } from "./adapters/jcode"
import { extractLettaConversationId, LETTA_CONVERSATION_HEADER } from "./adapters/letta"
import { extractZedSessionId, isZedUserAgent, ZED_SESSION_HEADER } from "./adapters/zed"
import { isClaudeCodeClient } from "./adapters/claudecode"
import { openAiAdapter, deriveToolLoopSessionId, SYNTHESIZED_SESSION_HEADER } from "./adapters/openai"
import { translateResponsesToAnthropic, translateAnthropicToResponses, createResponsesSseTranslator, reasoningRequested, buildResponsesToolAliases, resolveCodexThreadIdentity, type ResponsesRequest, type AnthropicSseEvent as ResponsesAnthropicSseEvent } from "./openaiResponses"
import { flattenAssistantContent, normalizeStructuredUserContent, replayToolResultHeader, frameStructuredReplay, coalesceStructuredUserMessages, coalesceTrailingSystemReminders, layoutReplayBlocks, type ReplayPart } from "./replay"
import { unstreamedAssistantBlockFrames } from "./unstreamedAssistant"
import { extractAdvisorModel, extractSystemText, getLastUserMessage, stripAdvisorTools, stripNonStandardStreamFields, MULTIMODAL_TYPES, buildToolUseIndex, frameReplayTurns } from "./messages"
import {
  requireAuth,
  authEnabled,
  keyMatches,
  loginCookieOptions,
  logoutCookieOptions,
  LOGIN_COOKIE,
  createAdminSessionStore,
  createAdminAuthMiddleware,
  hasValidAdminAuth,
  safeNextPath,
} from "./auth"
import { setCookie, deleteCookie } from "hono/cookie"
import { detectAdapter } from "./adapters/detect"
import { rootSessionIdOf } from "./adapter"
import { buildQueryOptions, isCliThinkingDisplay, promptCachingDisabled, passthroughThinking, resolveQueryConfigDir, singleTurnCapLiftRaisesBudget, type QueryContext } from "./query"
import { resolveTranscriptRetention } from "./transcriptRetention"
import {
  canonicalConfigDir,
  cleanupDue,
  createTranscriptSweep,
  DEFAULT_TRANSCRIPT_SWEEP_INTERVAL_MS,
  idleSweepQuery,
  idleTranscriptSweeps,
  listSweepRoots,
  openRefusingProxy,
  protectPinnedTranscripts,
  type IdleChildOutcome,
  type RefusingProxy,
  type RootReservation,
} from "./transcriptSweep"
import { transcriptRetentionSettingsResponse } from "./transcriptRetentionSettings"
import { normalizeEffort } from "./effort"
import { parseOutputFormat, structuredOutputText } from "./structuredOutput"
import { runTransformHook, buildPipeline, createRequestContext } from "./transform"
import { inspectExecutionHistory } from "./executionHistory"
import { getAdapterTransforms } from "./transforms/registry"
import { loadPlugins, getActiveTransforms } from "./plugins/loader"
import type { LoadedPlugin } from "./plugins/types"
import { CACHE_TTL_HEADER, cacheTtlFromHeader, invalidCacheTtlResponse } from "./cacheTtl"
import { authKeepaliveTargets, resolveProfile, unknownPinnedProfile, unknownProfileResponse, listProfiles, setActiveProfile, getActiveProfileId, resolveActiveProfileId, getEffectiveProfiles, hasProfiles, restoreActiveProfile, invalidateDiskProfileCache, shareableCredentialDir, type ResolvedProfile } from "./profiles"
import { applyProfileRemove } from "./profileRemove"
import { adoptedProfiles, followStatus, isFollowEnabled, startFollowPolling, stopFollowPolling, logFollowBanner, FOLLOW_POLL_INTERVAL_MS } from "./followActive"
import { startFollowUsagePolling, stopFollowUsagePolling } from "./followUsage"
import { createChatGptLogin } from "./chatgpt/login"
import { renderLoginCallbackPage } from "../telemetry/loginCallbackPage"
import { organizationNames, organizationNeedsRefresh, organizationRecordCurrent, organizationLookupEnabled, refreshOrganizationNameSoon, refreshOrganizationNow, type OrganizationRecord } from "./organizationName"
import { findDuplicateProfiles, type IdentifiedProfile } from "./duplicateProfiles"
import { ProfileFactsRefresh } from "./profileFactsRefresh"
import {
  getRoutingMode,
  classifyRouteKind,
  getPriorityFailbackPolicy,
  shouldPromotePriorityAssignment,
  resolvePriorityOrder,
  choosePriorityProfile,
  chooseActivePriorityCandidates,
  lastMappedProfile,
  isPoolRouting,
  ACTIVE_PRIORITY,
  ROUTING_MODES,
  ProfileExhaustion,
  type ExhaustionMarkIdentity,
  AssignmentStore,
  resolveCooldownUntil,
  cooldownCapMs,
  findCooldownReset,
  findModelCooldownReset,
  perModelRefusalFamily,
  parseWeeklyReserves,
  WeeklyReserveTracker,
  drawsExtraUsage,
  getClaudeExtraUsagePolicy,
  orderForExtraUsage,
  canClearQuotaMarkFromUsage,
  eligibleBenchedRefreshIds,
  WEEKLY_RESERVE_WINDOW,
  type CooldownWindow,
  type PriorityAssignment,
  type RoutingMode,
  type WeeklyReserveHold,
  type WeeklyUsageReading,
} from "./routing"
import { diagnoseLimit, type LimitDiagnosis } from "./limitDetection"
import { SpentStore, FailoverEventLog } from "./profileHealth"
import {
  retryAfterSeconds,
  retryAfterHeaders,
  retryAfterBodyFields,
  OVERLOADED_RETRY_AFTER_SECONDS,
} from "./retryAfter"
import { getSetting, setSetting, TELEMETRY_SETTING_LIMITS } from "../settings" 
import { headerSettingsResponse, healthHostname, permitsLocalBrowserWrite } from "../headerSettings"
import { claudeExecutableSettingsResponse } from "./claudeExecutableSettings"
import { createClaudeProbeOwner } from "./claudeProbeOwnership"
import { startProfileLogin, completeProfileLogin, completeProfileLoginFromCallback, getProfileLoginStatus } from "./profileLogin"
import { startProfileAdd, completeProfileAdd } from "./profileAdd"
import { profileStartBody, profileLoginCompleteBody, profileAddCompleteBody } from "./profileOAuthBody"
import { filterBetasForProfile, getBetaPolicyFromEnv } from "./betas"
import { createFileChangeHook, extractFileChangesFromMessages, formatFileChangeSummary, type FileChange } from "./fileChanges"
import { SessionDeletionCleanupOwner } from "./session/deletionCleanup"
import { detectTokenAnomalies, formatAnomalyAlerts, type TokenSnapshot } from "./tokenHealth"
import { computeCacheHitRate, formatUsageSummary } from "./tokenUsage"
import { sanitizeTextContent } from "./sanitize"
import {
  computeLineageHash,
  matchesStoredLineagePrefix,
  hashMessage,
  computeMessageHashes,
  normalizeContextUsage,
  withClientAssistantUuid,
  reconcileReturnedSessionUuids,
  inheritSdkUuids,
  independentRequestCause,
  auxiliaryLineage,
  formatDivergence,
  type LineageResult,
  type TokenUsageIteration,
  type TokenUsage,
} from "./session/lineage"
import { getConversationFingerprint, getPriorityAssignmentKey } from "./session/fingerprint"
// Re-export for backwards compatibility (existing tests import from here)

import {
  lookupSession,
  copyElsewhereHoldingMore,
  messagesHeld,
  storeSession,
  rollbackPrioritySessionPublication,
  recoverPrioritySessionPublicationRollback,
  finalizePrioritySessionPublication,
  clearSessionCache,
  getMaxSessionsLimit,
  evictSession as evictCachedSession,
  getSessionByClaudeId,
  warnHeaderlessToolLoopOnce,
  markSessionInterrupted,
  takeInterruptedTurn,
  type PrioritySessionPublication,
} from "./session/cache"
import {
  forkStillCopiesCandidate,
  interruptCandidateOf,
  interruptedMappingAction,
  resolveInterruptedTurn,
  waitedOutOwnInterruption,
} from "./session/interruptedTurn"
import { processSessionTurns, SessionTurnFencedError, type SessionTurnLease } from "./session/turnCoordinator"
import {
  DEFAULT_TURN_FENCE_RETRY_INITIAL_MS,
  DEFAULT_TURN_FENCE_RETRY_MAX_MS,
  TurnFenceRecoveryRegistry,
  classifyFenceError,
  classifyMappingCleanupState,
  classifyPriorityCleanupState,
  describeMappingCleanupMismatch,
  formatFenceErrorDetail,
  sanitizeFenceCause,
  sanitizeFenceDetail,
  type PriorityCleanupExpectation,
  type SessionTurnFenceCleanupOutcome,
  type SessionTurnFenceRecord,
} from "./session/turnFenceRecovery"
import {
  CrossProcessTurnAcquireTimeoutError,
  CrossProcessTurnCoordinator,
  type CrossProcessTurnLease,
} from "./session/crossProcessTurnCoordinator"
import {
  attachSharedTranscriptLocator,
  getSessionStoreDir,
  lookupSessionRecovery,
  lookupSharedSession,
  lookupSharedSessionResult,
  lookupPriorityAssignmentResult,
  lookupPriorityRecoveryState,
  claimPriorityAttempt,
  releasePriorityAttempt,
  blockPriorityAttempt,
  listStoredSessions,
  readSessionTranscriptPins,
  readSessionStoreGenerationSnapshot,
  sessionStoreWritesSettled,
  type StoredSessionGeneration,
  DEFAULT_PROFILE_COPY_GRACE_MS,
} from "./sessionStore"
import {
  abandonFork,
  acquireActiveTranscriptLease,
  attachActiveTranscriptExecutor,
  attachPinnedTranscript,
  commitFork,
  canonicalizeTranscriptLocator,
  ensureTranscriptJournaled,
  prepareForkForPublication,
  publishPinnedTranscript as publishTranscript,
  registerLiveTranscript,
  releaseJoinedTranscriptLease,
  releaseSupersededProfileCopies,
  runGc as runSessionGc,
  getTranscriptResourceKey,
  SessionLifecycleError,
  type SessionLifecycleOptions,
  type TranscriptLocator,
} from "./sessionLifecycle"
import { createSdkProcessGate } from "./session/sdkProcessGate"
import {
  admitSessionStoreWrite, bookkeepingMode, checkpointProxyBookkeeping,
  initializeProxyBookkeeping as initializeProxyBookkeepingRuntime, retainProxyBookkeeping, closeProxyBookkeepingWhenSettled,
} from "./session/bookkeeping/runtime"
import { BookkeepingBusyError, BookkeepingCommitUncertainError } from "./session/bookkeeping/database"
import { SessionLifecycleLockError, SessionLifecycleQueueCapacityError, SessionLifecycleQueueStalledError } from "./session/lifecycleErrors"
setProxyDiagnosticSink((message) => diagnosticLog.session(message))
export { initializeProxyBookkeeping } from "./session/bookkeeping/embedding"
export type { ProxyBookkeepingHandle } from "./session/bookkeeping/embedding"
// Re-export for backwards compatibility (existing tests import from here)
export { computeLineageHash, hashMessage, computeMessageHashes }
export { clearSessionCache, getMaxSessionsLimit }
export type { LineageResult }











const exec = promisify(execCallback)
/** Abort reason of the passthrough single-step stop: a normal tool-boundary end, not a client abort. */
const PASSTHROUGH_SINGLE_STEP_ABORT_REASON = "passthrough single-step complete"

// Max gap between real upstream messages before we treat the stream as stalled.
// Must be > slowest legitimate TTFB / server-side thinking pause, and < the
// "feels dead" threshold. Pylon's turn watchdog (120s warn / 180s abort) is the
// looser backstop, so this fires first.
//
// Overridable via MERIDIAN_UPSTREAM_IDLE_MS because the 90s default is not
// always above the "slowest legitimate thinking pause" it assumes: a deep
// agentic turn that reasons for a long stretch before emitting anything gets
// killed mid-turn, and the kill reaches the client as a finished-but-empty
// message (termination reason is `unknown`, so the tool_use recovery path
// cannot fire). The default is left at 90s so upstream behaviour is unchanged;
// keep any override BELOW Pylon's STALL_ABORT_MS (180s), or the two layers race
// to abort the same hung model — see the coordination contract in
// streamIdleGuard.ts.
const UPSTREAM_IDLE_MS = envInt("UPSTREAM_IDLE_MS", 90_000)
/** runGatedSdkQuery's mode for the idle transcript sweep's child. */
const TRANSCRIPT_SWEEP_MODE = "transcript_sweep"
/** Each further join budget for a sweep child that outlived the first. */
const SWEEP_JOIN_RETRY_MS = 30_000

// How long a held passthrough deny may wait for the turn-generation boundary
// while the turn produces nothing. Derived from UPSTREAM_IDLE_MS, never a
// standalone number, because this is the same coordination contract:
// guardUpstreamIdle owns model-stream liveness, so every other timer must sit
// ABOVE it and let it decide.
//
// The hazard this guards is a CLI version that serialises hook-then-stream, in
// which case a held deny blocks generation forever. That case is already
// covered by the layer that owns it: no upstream messages flow, so
// guardUpstreamIdle throws UpstreamIdleError and the turn fails loudly. A
// shorter timer here would only pre-empt that with a WORSE outcome — releasing
// mid-generation lets the CLI cancel the in-flight request, which beheads every
// parallel call still generating and hands the client a truncated tool set
// under a 200 (measured: 1 of 3 calls delivered).
//
// An override BELOW UPSTREAM_IDLE_MS deliberately re-enables that race for
// regression tests; production defaults must remain above the upstream guard.
const DENY_HOLD_TIMEOUT_MS = envInt("DENY_HOLD_TIMEOUT_MS", UPSTREAM_IDLE_MS + 30_000)
// Consecutive stalls for the same request/session before its 504 becomes terminal.
// A 5xx tells every client retry policy "transient, try again", so a session
// that stalls deterministically is replayed forever at full upstream cost. 3
// absorbs a genuine one-off stall (and the odd second one) while capping the
// waste at three idle windows instead of an afternoon. 0 disables the ceiling
// and restores the pre-ceiling behaviour exactly.
const UPSTREAM_IDLE_MAX_CONSECUTIVE = envInt("UPSTREAM_IDLE_MAX_CONSECUTIVE", 3)

// Bounds how long ProxyInstance.close() waits for in-flight /v1/messages
// requests to finish (after beginDrain() stops admitting new ones) before it
// closes the HTTP server anyway. Plugins that already call close() for
// graceful shutdown (see the Stable API Contract) get this drain for free.
const SHUTDOWN_GRACE_MS = envInt("SHUTDOWN_GRACE_MS", 30_000)
// Cleanup after the HTTP drain (GC sweep, backend close, ChatGPT release) does
// fsyncs and joins child processes, which take seconds on a loaded host; two
// seconds made a busy instance exit 1 on every restart. The slow report keeps
// that time visible without failing the shutdown.
const SHUTDOWN_CLEANUP_DEADLINE_MS = Math.max(1, envInt("SHUTDOWN_CLEANUP_DEADLINE_MS", 10_000))
const SHUTDOWN_CLEANUP_SLOW_MS = 2_000

interface RequestMeta {
  requestId: string
  endpoint: string
  queueEnteredAt: number
  sessionQueueWaitMs: number
  sdkQueueWaitMs: number
  sdkActiveDurationMs: number
  /** Start of the SDK attempt currently running — the TTFB anchor. */
  currentSdkStartedAt?: number
  /**
   * Captured against the attempt that actually produced the first chunk, not
   * against the request's first attempt: a fresh-replay or failover retry must
   * not report the abandoned attempt's runtime as time-to-first-byte.
   */
  ttfbMs?: number
  sessionTurnLease?: SessionTurnLease
  /** Durable revisions observed before cross-process turn acquisition. */
  sharedSessionRevisionsAtArrival?: Record<string, string | null>
  /** Verified before queueing so attestation freshness cannot expire while waiting. */
  routingTurnIdentity?: {
    readonly kind: "human"
    readonly turnId: string
    readonly issuedAt: number
  }
  /** Keep a held request's tree/lease and execution under one adapter identity. */
  admissionAdapter?: ReturnType<typeof detectAdapter>
  /** Retain the session lease and schedule recovery when mandatory durable cleanup fails. */
  retainSessionTurnFence?: (record: SessionTurnFenceRecord) => void
  /** This request's `GET /inflight` entry; shared by every failover attempt. */
  inflight?: InflightHandle
  /**
   * Cancel this request's live session subtree (see `sessionTree.ts`).
   *
   * Present only for a keyed request. Called from the abort paths a CLIENT can
   * reach — a request-signal abort and a cancelled response body — never from a
   * turn that merely completed. Latches after the first call, so one client
   * teardown that trips both paths propagates once.
   */
  cascadeSubtreeCancel?: (source: string) => void
  /**
   * Which attempt of a priority failover this is, 1-based, and set only on
   * one. `forkAttemptMeta` carries `requestId` across every attempt, so that
   * id is what groups the hops back together on the read path - this says
   * where in the chain a hop sits, and that it is one at all.
   */
  routeAttempt?: number
  /**
   * The adapter declared this a side call sharing the conversation's session
   * key (`AgentIdentity.isAuxiliaryRequest`). Decided once, before the turn
   * lease, so skipping the lease and skipping session lookup cannot disagree.
   */
  auxiliaryRequest?: boolean
  /** Set on a real turn of a session prompt-cache keepalive may track. */
  cacheKeepalive?: CacheKeepaliveRegistration
}

interface CacheKeepaliveRegistration {
  key: string
  recipe: Omit<CacheKeepaliveRecipe, "options" | "extendedContext">
}

interface PriorityAttemptExposure {
  committed: boolean
  reason?: string
  /** Explicit local validation refusal before this hop reaches the SDK. */
  rejectedBeforeSdk?: boolean
}

interface HandleMessagesOptions {
  body: any
  forcedProfileId?: string
  turnWatchdogSignal?: AbortSignal
  /**
   * The request-wide abort link created by the outer handler. Adopted (not
   * recreated) here so the single cause registry spans queue retries and
   * profile-failover re-entries of this handler, and so outer producers —
   * client disconnect, body cancel, watchdog, subtree cancel, process
   * shutdown — label the same registry the SDK query sees.
   */
  requestAbortLink?: RequestAbortLink
  forceFreshPriorityReplay?: boolean
  priorityPublication?: PrioritySessionPublication
  priorityAttemptExposure?: PriorityAttemptExposure
}

function totalQueueWaitMs(meta: RequestMeta): number {
  return meta.sessionQueueWaitMs + meta.sdkQueueWaitMs
}

/**
 * Derive an independent telemetry identity for one failover candidate.
 *
 * Each candidate is its own upstream attempt: sharing the caller's meta would
 * make every attempt inherit the previous one's accumulated SDK timings, so
 * the surviving row would bill the winner for every account that refused
 * first. The session-turn lease is deliberately shared by reference — the
 * request holds exactly one turn no matter how many accounts it tries.
 *
 * `requestId` is deliberately NOT forked. Both telemetry backends append
 * (SQLite always INSERTs against a non-unique `request_id`; the memory store
 * is a ring buffer), so distinct ids were never needed to keep the rows — and
 * rewriting a caller-supplied `x-request-id` to `<id>.1` silently breaks the
 * client's ability to correlate its own request with the row that served it.
 * Attempts stay distinguishable without it: the served row carries `profileId`
 * plus a 2xx status, the refusals carry the failure in `error`/`status`.
 * (The refusal row does not yet record which profile refused — a pre-existing
 * gap on the error path, unrelated to the id.)
 */
function forkAttemptMeta(meta: RequestMeta, attempt: number): RequestMeta {
  if (attempt === 0) return meta
  return {
    ...meta,
    queueEnteredAt: Date.now(),
    // The wait happened once, before the first attempt; re-reporting it on
    // every row would multiply one queue delay across the whole failover.
    sessionQueueWaitMs: 0,
    sdkQueueWaitMs: 0,
    sdkActiveDurationMs: 0,
    currentSdkStartedAt: undefined,
    ttfbMs: undefined,
  }
}

function credentialStoreForProfile(profile: ResolvedProfile): CredentialStore | undefined {
  if (profile.type !== "claude-max") return undefined
  return createPlatformCredentialStore(
    profile.env.CLAUDE_CONFIG_DIR ? { claudeConfigDir: profile.env.CLAUDE_CONFIG_DIR } : undefined
  )
}

function profileIdsForCredentialKey(config: ProxyConfig, key: string): string[] {
  const profiles = getEffectiveProfiles(config.profiles)
  if (profiles.length === 0) return createPlatformCredentialStore().refreshKey === key ? ["default"] : []
  return profiles
    .map(profile => resolveProfile(config.profiles, config.defaultProfile, profile.id))
    .filter(resolved => credentialStoreForProfile(resolved)?.refreshKey === key)
    .map(resolved => resolved.id)
}

async function ensureFreshTokenForProfiles(config: ProxyConfig): Promise<void> {
  const profiles = getEffectiveProfiles(config.profiles)
  if (profiles.length === 0) {
    await ensureFreshToken(undefined, undefined, true).catch(() => {})
    return
  }

  // A profile adopted from a followed instance is that instance's to maintain;
  // its plan is re-read there.
  const adopted = new Set(adoptedProfiles().map(p => p.id))
  for (const profile of profiles) {
    const resolved = resolveProfile(config.profiles, config.defaultProfile, profile.id)
    const store = credentialStoreForProfile(resolved)
    if (store) await ensureFreshToken(store, undefined, !adopted.has(profile.id)).catch(() => {})
  }
}

function hasMultimodalContent(content: any): boolean {
  if (!Array.isArray(content)) return false
  return content.some((block: any) => {
    if (!block || typeof block !== "object") return false
    if (MULTIMODAL_TYPES.has(block.type)) return true
    if (block.type === "tool_result") return hasMultimodalContent(block.content)
    return false
  })
}

function stripCacheControlDeep(content: any): any {
  if (!Array.isArray(content)) return content
  return content.map((block: any) => {
    if (!block || typeof block !== "object") return block
    const { cache_control, ...rest } = block
    if (block.type === "tool_result" && Array.isArray(block.content)) {
      return {
        ...rest,
        content: stripCacheControlDeep(block.content),
      }
    }
    return rest
  })
}

/**
 * Flatten a user message's content to plain text for replay.
 *
 * Unwraps tool_result blocks — emit the raw result content so the model sees
 * a natural "here's the output" user turn instead of verbose
 * `[Tool Result for toolu_xxx: ...]` noise (issue #111, #386). When a
 * toolIndex is provided, each result is prefixed with a compact
 * `[name target]` attribution alongside the exact assistant call records,
 * so the model can connect results to the completed calls in replay context.
 * Exact call identity and error status accompany that compact attribution.
 */
function flattenUserContent(
  content: any,
  sanitizeOpts: import("./sanitize").SanitizeOptions = {},
  toolIndex?: Map<string, import("./messages").ToolCallInfo>,
  renderToolName?: (name: string) => string,
): string {
  return flattenUserContentParts(content, sanitizeOpts, toolIndex, renderToolName).map((part) => part.text).join("\n")
}

/** flattenUserContent, one part per non-empty content block. */
function flattenUserContentParts(
  content: any,
  sanitizeOpts: import("./sanitize").SanitizeOptions = {},
  toolIndex?: Map<string, import("./messages").ToolCallInfo>,
  renderToolName?: (name: string) => string,
): ReplayPart[] {
  if (typeof content === "string") return [{ text: sanitizeTextContent(content, sanitizeOpts), clientMarked: false }]
  if (!Array.isArray(content)) return [{ text: String(content ?? ""), clientMarked: false }]
  return content
    .map((b: any): ReplayPart => ({ text: renderUserBlock(b), clientMarked: Boolean(b?.cache_control) }))
    .filter((part) => part.text)

  function renderUserBlock(b: any): string {
    if (b?.type === "text" && b.text) return sanitizeTextContent(b.text, sanitizeOpts)
    if (b?.type === "tool_result") {
      const info = toolIndex?.get(b.tool_use_id)
      const label = replayToolResultHeader(b, info)
      const inner = b.content
      let flat = ""
      if (typeof inner === "string") flat = inner
      else if (Array.isArray(inner)) {
        flat = inner
          .map((ib: any) => {
            if (ib?.type === "text" && ib.text) return ib.text
            if (ib?.type === "tool_reference" && typeof ib.tool_name === "string") {
              return `[Tool reference: ${renderToolName ? renderToolName(ib.tool_name) : ib.tool_name}]`
            }
            return ""
          })
          .filter(Boolean)
          .join("\n")
      }
      if (label) return flat ? `${label}:\n${flat}` : label
      return flat
    }
    if (b?.type === "image") return "[Image attached]"
    if (b?.type === "document") return "[Document attached]"
    if (b?.type === "file") return "[File attached]"
    return ""
  }
}


/**
 * Build a prompt from all messages for a fresh (non-resume) session.
 * Used when retrying after a stale session UUID error.
 */
function buildFreshPrompt(
  messages: Array<{ role: string; content: any }>,
  sanitizeOpts: import("./sanitize").SanitizeOptions = {},
  renderToolName?: (name: string) => string,
  budget?: number,
  attempt = "fallback",
  toolResultLimits?: ToolResultLimits,
): string | AsyncIterable<any> {
  if (toolResultLimits && isToolResultLimitsActive(toolResultLimits)) {
    // Bound client tool results before the replay budget estimates them: a
    // result the model will never see must not drop history to make room.
    const capped = capClientToolResults(messages, toolResultLimits, buildToolUseIndex(messages))
    messages = capped.messages
    for (const cut of capped.cuts) {
      claudeLog("session.tool_result_withheld", { ...cut, windowTokens: toolResultLimits.windowTokens, attempt })
    }
  }
  if (budget !== undefined) {
    const trimmed = trimReplayHistory(messages, budget)
    messages = trimmed.messages
    if (trimmed.omittedMessages > 0) claudeLog("session.replay_trimmed", {
      omittedMessages: trimmed.omittedMessages, omittedTokens: trimmed.omittedTokens, budget, attempt,
    })
  }
  messages = coalesceTrailingSystemReminders(messages)
  const hasMultimodal = messages.some((m) => hasMultimodalContent(m.content))
  const toolIndex = buildToolUseIndex(messages)

  if (hasMultimodal) {
    const structured: Array<{ type: "user"; message: { role: string; content: any }; parent_tool_use_id: null }> = []
    for (const m of messages) {
      // Match text replay: only assistant turns carry assistant attribution.
      // In-message reminders remain ordinary input, never SDK system prompts.
      if (m.role !== "assistant") {
        structured.push({
          type: "user" as const,
          message: { role: "user" as const, content: normalizeStructuredUserContent(stripCacheControlDeep(m.content), false, undefined, renderToolName) },
          parent_tool_use_id: null,
        })
      } else {
        // Preserve assistant text and completed tool calls as replay context.
        const assistantText = flattenAssistantContent(m.content, renderToolName)
        if (assistantText) {
          structured.push({
            type: "user" as const,
            message: { role: "user" as const, content: `[Assistant: ${assistantText}]` },
            parent_tool_use_id: null,
          })
        }
      }
    }
    // One SDK input keeps historical media visible; frame its provenance
    // before the live user turn (#553, #1155).
    const prompt = frameStructuredReplay(structured, messages.at(-1)?.role === "user")
    return (async function* () { for (const msg of prompt) yield msg })()
  }

  // Same anti-imitation convention as the structured branch above and the
  // main prompt builder: user turns plain, assistant turns bracketed.
  // 'Human:'/'Assistant:' transcript lines teach the model to complete the
  // transcript itself (#496 self-talk). frameReplayTurns then wraps the
  // history in the #619 context-only envelope with the live user message
  // separated as the actual prompt.
  return frameReplayTurns(
    messages.map((m) => {
      if (m.role === "assistant") {
        const assistantText = flattenAssistantContent(m.content, renderToolName)
        return { role: "assistant", text: assistantText ? `[Assistant: ${assistantText}]` : "" }
      }
      return { role: m.role, text: flattenUserContent(m.content, sanitizeOpts, toolIndex, renderToolName) }
    })
  )
}

/** Log every client tool result the proxy replaced while building a prompt. */
function logToolResultCuts(cuts: readonly ToolResultCut[], limits: ToolResultLimits, requestId: string): void {
  for (const cut of cuts) {
    const scope = cut.reason === "result" ? "per-result" : "per-turn"
    const message = `${requestId} tool_result_withheld: ${cut.tool} result of ${formatBytes(cut.originalBytes)} exceeds the ${scope} limit of ${formatBytes(cut.limitBytes)} (${limits.windowTokens.toLocaleString("en-US")}-token window)`
    plog(`[PROXY] ${message}`)
    diagnosticLog.log({ level: "warn", category: "token", message, requestId })
    claudeLog("session.tool_result_withheld", { ...cut, windowTokens: limits.windowTokens, attempt: "primary" })
  }
}

function copyHeaders(from: Headers, names: readonly string[]): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const name of names) {
    const value = from.get(name)
    if (value !== null) headers[name] = value
  }
  return headers
}

function copyWithheldHeaders(from: Headers): Record<string, string> {
  return copyHeaders(from, [
    TOOL_RESULTS_WITHHELD_HEADER,
    TOOL_RESULTS_WITHHELD_LIVE_HEADER,
    TOOL_RESULTS_WITHHELD_TOOLS_HEADER,
  ])
}

function copyCompactionHeaders(from: Headers): Record<string, string> {
  return copyHeaders(from, [
    COMPACTION_HEADER,
    COMPACTION_TRIGGER_HEADER,
  ])
}

/** Log a compaction Claude Code ran inside this request's session. */
function logCompaction(compaction: Compaction, requestId: string): void {
  const message = `${requestId} ${describeCompaction(compaction)}`
  plog(`[PROXY] ${message}`)
  diagnosticLog.log({ level: "info", category: "token", message, requestId })
}

function logLateIdleDeadline(mode: string): (late: LateIdleDeadline) => void {
  return ({ lateMs, sinceLastMs, resumed }) => {
    plog(`[PROXY] upstream idle deadline fired ${lateMs}ms late (sinceLastMs=${sinceLastMs}, limit=${UPSTREAM_IDLE_MS}ms): ${resumed ? "upstream progress or completion was waiting" : "no model progress observed after yielding"}`)
    claudeLog("upstream.idle_deadline_late", { mode, lateMs, sinceLastMs, resumed })
  }
}

function logUsage(requestId: string, usage: TokenUsage): void {
  plog(`[PROXY] ${requestId} usage: ${formatUsageSummary(usage)}`)
}

function checkTokenHealth(
  requestId: string,
  sdkSessionId: string | undefined,
  usage: TokenUsage | undefined,
  turnNumber: number,
  isResume: boolean,
  isPassthrough: boolean
): void {
  if (!usage || !sdkSessionId) return

  const cacheHitRate = computeCacheHitRate(usage) ?? 0
  const current: TokenSnapshot = {
    requestId,
    turnNumber,
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cacheReadInputTokens: usage.cache_read_input_tokens ?? 0,
    cacheCreationInputTokens: usage.cache_creation_input_tokens ?? 0,
    cacheHitRate,
    isResume,
    isPassthrough,
  }

  const prevMetric = telemetryStore.getLastForSession(sdkSessionId)
  const previous: TokenSnapshot | undefined = prevMetric ? {
    requestId: prevMetric.requestId,
    turnNumber: turnNumber - 1,
    inputTokens: prevMetric.inputTokens ?? 0,
    outputTokens: prevMetric.outputTokens ?? 0,
    cacheReadInputTokens: prevMetric.cacheReadInputTokens ?? 0,
    cacheCreationInputTokens: prevMetric.cacheCreationInputTokens ?? 0,
    cacheHitRate: prevMetric.cacheHitRate ?? 0,
    isResume: prevMetric.isResume,
    isPassthrough: prevMetric.isPassthrough,
  } : undefined

  const anomalies = detectTokenAnomalies(current, previous)
  if (anomalies.length > 0) {
    const alerts = formatAnomalyAlerts(requestId, anomalies)
    for (const line of alerts) {
      plog(line)
    }
    for (const a of anomalies) {
      diagnosticLog.log({
        level: a.severity === "critical" ? "error" : "warn",
        category: "token",
        message: `${requestId} ${a.type}: ${a.detail}`,
        requestId,
      })
    }
  }
}

type PriorityDispatchOptions = {
  readonly context: Context
  readonly body: any
  readonly requestMeta: RequestMeta
  readonly candidateIds: readonly string[]
  readonly sessionKey: string | null
  readonly wantsStream: boolean
  readonly currentProfileId: string | undefined
  readonly routing?: RoutingMode
  /** The requested model's tier: a per-model weekly bench skips a profile only for this family. */
  readonly modelFamily: ClaudeModelFamily
  readonly turnWatchdogSignal?: AbortSignal
  readonly requestAbortLink?: RequestAbortLink
  readonly publicationTurn?: {
    readonly turnId: string
    readonly issuedAt: number
  }
  /** Independently verified current request turn, never stored retention metadata. */
  readonly claimTurn?: {
    readonly turnId: string
    readonly issuedAt: number
  }
  readonly durableRoute?: {
    readonly routeKey: string
    readonly expectedGeneration: string
    /** The stored route no longer proves the current mapping generation. */
    readonly forceFreshReplay?: boolean
  }
}

function classifyBookkeepingFailure(error: unknown, message: string, model?: string) {
  return error instanceof SessionLifecycleLockError || error instanceof BookkeepingCommitUncertainError
    ? { status: 503, type: "overloaded_error", message: "Session bookkeeping is unavailable; retry shortly." }
    : classifyError(message, model)
}

/**
 * Begin the daily registry check, if the operator has asked for one.
 *
 * Module scope because two callers need the same banner: the owned server
 * lifecycle at startup, and the settings route when the toggle is switched on.
 * Starting is idempotent, and a no-op while the setting is off.
 */
function beginUpdateCheck(config: { silent?: boolean; version?: string }): Promise<void> {
  return startUpdateCheck({
    onResolved: (latest) => {
      if (config.silent) return
      const build = buildRuntime.info(config.version ?? "unknown", latest)
      if (!build.updateAvailable) return
      console.log(`\n[meridian] Update available: ${build.version} → ${latest}`)
      // A checkout cannot follow "npm install -g"; it pulls and rebuilds instead.
      if (build.source === "npm") console.log(`  npm install -g @rynfar/meridian@latest`)
    },
  })
}

const BENCHED_USAGE_REFRESH_INTERVAL_MS = 15 * 60_000
const benchedQuotaRefreshers = new WeakMap<ProxyServer, { tick: () => Promise<void>; stop: () => void }>()

export function createProxyServer(config: Partial<ProxyConfig> = {}): ProxyServer {
  return createProxyServerWithAuthOwner(config, createAuthStatusOwner())
}

function createProxyServerWithAuthOwner(config: Partial<ProxyConfig>, authOwner: ReturnType<typeof createAuthStatusOwner>): ProxyServer {
  const executableProbeOwner = createClaudeProbeOwner()
  if (resolveBackendConfig(config).backend === "antigravity") return createAntigravityServer(resolveBackendConfig(config))
  const getInstanceAuthStatus = (profileId?: string, envOverrides?: Record<string, string>) =>
    authOwner.run(() => getClaudeAuthStatusAsync(profileId, envOverrides))
  const finalConfig = resolveBackendConfig(config)
  const claudeProviderFacts = new ClaudeProviderFacts()
  const antigravity = finalConfig.backend === "combined" ? createAntigravityServer({ ...finalConfig, profiles: undefined, defaultProfile: undefined }) : undefined
  // Decided once per instance. Absent means GPT model names keep meaning
  // Claude, exactly as before ChatGPT support existed.
  const chatGptSource = resolveChatGptSource()
  setProxyLogSilent(finalConfig.silent)
  const serverVersion = finalConfig.version ?? "unknown"

  const currentBuild = () =>
    buildRuntime.info(serverVersion, getLatestVersion())

  // Restore persisted active profile from last session
  restoreActiveProfile(finalConfig.profiles)

  // Track cumulative discovered tools per SDK session (survives across requests)
  // Bounded for the same reason as sessionMcpCache below: this is per-session
  // state on a long-lived process, so an unbounded map is a slow leak whose
  // eventual restart costs every live conversation a cold prompt cache.
  const sessionDiscoveredTools = new LRUMap<string, Set<string>>(getMaxSessionsLimit())

  // Cache last-seen tool definitions per agent session to prevent prompt cache
  // invalidation when clients intermittently omit tools on continuation requests.
  // SDK checkpoint eviction after a recovered tool-use refusal permits one
  // matching tool-result continuation to reuse the declared tool definitions.
  // Entries hold the shared list for their content (sharedToolList), not a
  // copy per session.
  const sessionToolCache = new LRUMap<string, {
    sdkSessionId: string
    tools: Parameters<typeof createPassthroughMcpServer>[0]
    recovery?: { prefixHashes: string[]; toolIds: string[] }
  }>(getMaxSessionsLimit())
  // Cache the passthrough tool definitions per session. Reusing the same
  // definitions across turns (when the tool set is unchanged) avoids subtle
  // prompt-cache invalidation from rebuilding them. Key hashes tool name +
  // schema so silently-updated tool definitions force a rebuild. Only the
  // definitions are shared: each query builds its own server from them.
  const sessionMcpCache = new LRUMap<string, { key: string; mcp: ReturnType<typeof createPassthroughMcpServer> }>(getMaxSessionsLimit())

  // The auto-defer decision, pinned for the session's lifetime (#861).
  //
  // Taken from the LIVE tool count, one tool added or removed flipped deferral
  // for every non-core tool at once. Tools render at position 0 of the prompt,
  // so that moves the `alwaysLoad` marker on every definition, and it also
  // flipped `maxTurns` — silently re-enabling the billed digest turn.
  //
  // Pinned rather than hysteresis-damped: hysteresis only helps a client
  // oscillating AT the boundary, not one that swings wide, which is what
  // OpenCode does when it switches agents. Bounded like its neighbours.
  const sessionDeferPin = new LRUMap<string, boolean>(getMaxSessionsLimit())

  // Consecutive upstream-idle stalls per session, for the retry ceiling.
  const idleStalls = new IdleStallTracker(UPSTREAM_IDLE_MAX_CONSECUTIVE, getMaxSessionsLimit())

  // A --resume spawned while the session's previous subprocess is still
  // exiting is refused, in two wordings: "currently running as a background
  // agent" (#630, a consequence of #628's CLAUDE_CODE_SESSION_KIND=bg) and
  // "No conversation found …". Neither means the session is gone — the stale
  // process exits within ~a second — so retry the same resume with linear
  // backoff, and fork only what can be branched. Delay is overridable so
  // tests don't sleep for real.
  const RESUME_REFUSAL_MAX_RETRIES = 3
  // The env name predates the wider refusal set and stays as it is: renaming it
  // would silently drop anyone's existing override.
  const RESUME_REFUSAL_RETRY_DELAY_MS = parseInt(process.env.MERIDIAN_BUSY_RETRY_DELAY_MS ?? "500", 10)
  /** A conversation's copy on an account is kept under the client's key scoped to that account. */
  const mappingKeyOn = (profileId: string, sessionId: string): string =>
    profileId !== "default" ? `${profileId}:${sessionId}` : sessionId

  // Hard ceiling on how long one turn may hold its session lease. The lease is
  // released when the request finishes, which for a stream means when the body
  // completes — so any path that leaves that promise unsettled would wedge the
  // session for the lifetime of the process. On timeout the session degrades to
  // pre-coordination behavior (concurrent turns, possibly a replay), which is
  // recoverable; a permanent deadlock is not. Read per instance (like the busy
  // retry delay above) so tests don't have to wait out the real ceiling.
  const SESSION_TURN_MAX_HOLD_MS = envInt("SESSION_TURN_MAX_HOLD_MS", 600_000)
  // The in-memory coordinator prevents overlap only inside this process. Most
  // Meridian deployments run one proxy per terminal, so the same OpenCode
  // session must also be serialized through the shared session directory.
  const crossProcessTurnStaleMs = Math.max(1_000, envInt("SESSION_TURN_STALE_MS", 30_000))
  // Turn locks and transcript bookkeeping stay in the store this instance was
  // created for. Work a response leaves running (fork abandonment, the sweep
  // after it) must not follow a later setSessionStoreDir into another store.
  const sessionStoreDir = getSessionStoreDir()
  const crossProcessSessionTurns = new CrossProcessTurnCoordinator(
    join(sessionStoreDir, "turn-locks"),
    {
      acquireTimeoutMs: Math.max(
        1_000,
        envInt("SESSION_TURN_ACQUIRE_TIMEOUT_MS", SESSION_TURN_MAX_HOLD_MS + 30_000),
      ),
      staleAfterMs: crossProcessTurnStaleMs,
      heartbeatIntervalMs: Math.max(1, Math.floor(crossProcessTurnStaleMs / 3)),
      retryDelayMs: Math.max(1, envInt("SESSION_TURN_RETRY_MS", 25)),
    },
  )
  const turnFenceRetryInitialMs = Math.max(
    1,
    envInt("SESSION_TURN_FENCE_RETRY_MS", DEFAULT_TURN_FENCE_RETRY_INITIAL_MS),
  )
  const turnFenceRetryMaxMs = Math.max(
    turnFenceRetryInitialMs,
    envInt("SESSION_TURN_FENCE_RETRY_MAX_MS", DEFAULT_TURN_FENCE_RETRY_MAX_MS),
  )
  const turnFenceRecovery = new TurnFenceRecoveryRegistry({
    initialDelayMs: turnFenceRetryInitialMs,
    maxDelayMs: turnFenceRetryMaxMs,
    onFenced: ({ requestId, diagnostic }) => {
      const safeCause = sanitizeFenceCause(diagnostic.cause)
      const safeCauses = diagnostic.causes.map(sanitizeFenceCause)
      const safeDetail = sanitizeFenceDetail(diagnostic.detail)
      const keyField = diagnostic.key ? ` key=${truncateSessionKey(diagnostic.key)}` : ""
      const genField = diagnostic.expectedGeneration ? ` expectedGeneration=${diagnostic.expectedGeneration}` : ""
      const causesField = safeCauses.length > 1 ? ` causes=${safeCauses.join(",")}` : ""
      claudeLog("session.turn_fenced_after_cleanup_failure", {
        requestId,
        cause: safeCause,
        causes: safeCauses,
        detail: safeDetail,
        ...(diagnostic.key ? { sessionKey: truncateSessionKey(diagnostic.key) } : {}),
        ...(diagnostic.expectedGeneration ? { expectedGeneration: diagnostic.expectedGeneration } : {}),
      })
      plog(
        `[PROXY] ${requestId} retaining session turn fence after mandatory durable cleanup failed`
        + ` cause=${safeCause}${causesField}${keyField}${genField} detail=${safeDetail}`,
      )
    },
    onRetryFailed: ({ requestId, attempt, nextDelayMs, cause, detail }) => {
      const safeCause = sanitizeFenceCause(cause)
      const safeDetail = sanitizeFenceDetail(detail)
      claudeLog("session.turn_fence_retry_failed", {
        requestId,
        attempt,
        nextDelayMs,
        cause: safeCause,
        detail: safeDetail,
      })
      plog(
        `[PROXY] ${requestId} session turn fence cleanup retry ${attempt} failed`
        + ` cause=${safeCause} nextRetryMs=${nextDelayMs} detail=${safeDetail}`,
      )
    },
    onRecovered: ({ requestId, attempts, outcomes }) => {
      claudeLog("session.turn_fence_recovered", { requestId, attempts, outcomes })
      plog(
        `[PROXY] ${requestId} session turn fence released after durable cleanup recovery`
        + ` attempts=${attempts} outcomes=${outcomes.join(",")}`,
      )
    },
    onCrossProcessReleaseFailed: ({ requestId, error }) => {
      const safeError = sanitizeFenceDetail(error)
      claudeLog("session.cross_process_release_failed", { requestId, error: safeError })
      plog(`[PROXY] ${requestId} cross-process session lease release failed: ${safeError}`)
    },
  })
  // The backlog follows the grace, so a longer turn hold cannot throttle
  // retirement below the deletion rate (sessionGcLimits.ts).
  const sessionGcLimits = resolveSessionGcLimits(envInt, SESSION_TURN_MAX_HOLD_MS)
  const sessionGcOptions: SessionLifecycleOptions = {
    storeDir: sessionStoreDir,
    maxPending: sessionGcLimits.maxPending,
    maxDeletesPerRun: sessionGcLimits.maxDeletesPerRun,
    // Also reaches a sweep already running when beginDrain flips the state.
    // The lifecycle lowers remaining work only between joined transactions.
    maxRemainingDeletes: () => draining
      ? sessionGcLimits.shutdownMaxDeletesPerRun
      : sessionGcLimits.maxDeletesPerRun,
    // A prepared fork is an active write lease. Never age it out before the
    // request watchdog plus a drain margin, even if an unsafe lower value is configured.
    preparedGraceMs: Math.max(
      SESSION_TURN_MAX_HOLD_MS + 60_000,
      envInt("SESSION_GC_PREPARED_GRACE_MS", SESSION_TURN_MAX_HOLD_MS + 60_000),
    ),
    retiredGraceMs: sessionGcLimits.retiredGraceMs,
    // JSON budgets external acquisition at the FIFO head. SQLite uses the shared
    // admission deadline from enqueue, including local FIFO wait.
    ...(bookkeepingMode() === "json"
      ? { lockWaitMs: Math.max(100, envInt("SESSION_GC_LOCK_WAIT_MS", 2_000)) }
      : {}),
    // No lease a live request holds can outlive the turn watchdog.
    unarmedLeaseTtlMs: SESSION_TURN_MAX_HOLD_MS + 60_000,
    deletionTimeoutMs: Math.max(1_000, envInt("SESSION_GC_DELETE_TIMEOUT_MS", 30_000)),
    // Executor handshake (durable attach under the sidecar lock) gets its own
    // budget so a FIFO wait can never eat the deletion budget it fences.
    deletionHandshakeTimeoutMs: Math.max(1_000, envInt("SESSION_GC_HANDSHAKE_TIMEOUT_MS", 30_000)),
    runTimeoutMs: Math.max(1_000, envInt("SESSION_GC_RUN_TIMEOUT_MS", 30_000)),
  }
  let sessionGcRunning: Promise<void> | undefined
  const sessionDeletionOwner = new SessionDeletionCleanupOwner()

  const activeSessionGcPins = new Map<string, { locator: TranscriptLocator; refs: number }>()
  const pinActiveSessionGcLocators = (...locators: TranscriptLocator[]): (() => void) => {
    const keys: string[] = []
    for (const locator of locators) {
      const key = getTranscriptResourceKey(locator)
      const existing = activeSessionGcPins.get(key)
      if (existing) existing.refs++
      else activeSessionGcPins.set(key, { locator, refs: 1 })
      keys.push(key)
    }
    let released = false
    return () => {
      if (released) return
      released = true
      for (const key of keys) {
        const existing = activeSessionGcPins.get(key)
        if (!existing) continue
        if (existing.refs <= 1) activeSessionGcPins.delete(key)
        else existing.refs--
      }
    }
  }

  const collectSessionGcPins = (): TranscriptLocator[] => {
    const pins: TranscriptLocator[] = [...activeSessionGcPins.values()].map((entry) => entry.locator)
    if (!bookkeepingHandle) pins.push(...readSessionTranscriptPins())
    return pins
  }
  sessionGcOptions.pinProvider = collectSessionGcPins

  // Transcripts Meridian still needs, whichever store holds the mappings:
  // what Claude Code's mtime-only retention cleanup must not delete.
  const transcriptPinsNow = (): TranscriptLocator[] => [
    ...[...activeSessionGcPins.values()].map((entry) => entry.locator),
    ...readSessionTranscriptPins(),
  ]
  // Before a child that runs Claude Code's cleanup (at most once a day per
  // root), give those transcripts a current mtime (transcriptSweep.ts). At
  // most once an hour per root. False when it failed: that child then gets no
  // retention period, so the cleanup cannot run unprotected.
  const pinsProtectedAt = new Map<string, number>()
  const protectPinsBeforeCleanup = async (configDir: string, retentionDays: number): Promise<boolean> => {
    const now = Date.now()
    if (!cleanupDue(configDir, now) || now - (pinsProtectedAt.get(configDir) ?? 0) < 60 * 60_000) return true
    try {
      const refreshed = await protectPinnedTranscripts(configDir, transcriptPinsNow(), retentionDays, now)
      pinsProtectedAt.set(configDir, now)
      if (refreshed > 0) claudeLog("transcript_retention.pins_protected", { refreshed })
      return true
    } catch (error) {
      claudeLog("transcript_retention.pins_protect_failed", { error: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  const profileCopyPruningEnabled = envBool("SESSION_PROFILE_COPY_PRUNE")
  const profileCopyGraceMs = Math.max(0, envInt("SESSION_PROFILE_COPY_GRACE_MS", DEFAULT_PROFILE_COPY_GRACE_MS))
  const pruneSupersededProfileCopies = async (): Promise<void> => {
    try {
      const pruned = await releaseSupersededProfileCopies({
        profileIds: getEffectiveProfiles(finalConfig.profiles).map((profile) => profile.id),
        graceMs: profileCopyGraceMs,
        // In this process, a request snapshots every profile's mapping
        // generation and registers its turn in one synchronous step, so no
        // local request can see a copy vanish under it. Another process sharing
        // the store is fenced by maintenance leases acquired by the lifecycle.
        isConversationActive: (conversationId) => {
          const turnKey = `session:${conversationId}`
          return processSessionTurns.isActive(turnKey)
        },
      }, sessionGcOptions, crossProcessSessionTurns)
      if (pruned > 0) claudeLog("session.profile_copies_pruned", { pruned })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      claudeLog("session.profile_copy_prune_failed", { error: message })
    }
  }

  const sweepSessionGc = (): Promise<void> => {
    if (sessionGcRunning) return sessionGcRunning
    sessionGcRunning = (async () => {
      if (profileCopyPruningEnabled) await pruneSupersededProfileCopies()
      // New draining sweeps start at the shutdown cap; maxRemainingDeletes
      // also lowers an existing sweep that close() joins. No deletion is
      // abandoned. The next process deletes what the bounded sweep leaves.
      const runOptions = draining
        ? { ...sessionGcOptions, maxDeletesPerRun: sessionGcLimits.shutdownMaxDeletesPerRun }
        : sessionGcOptions
      const result = await sessionDeletionOwner.run(() => runSessionGc(collectSessionGcPins(), runOptions))
      if (result.deleted || result.notFound || result.failed) {
        claudeLog("session.gc", { ...result })
        if (result.failed) {
          plog(`[PROXY] session GC deferred ${result.failed} failed deletion(s); retry is scheduled`)
        }
      }
      try {
        const checkpoint = await checkpointProxyBookkeeping()
        if (checkpoint && (checkpoint.busy || checkpoint.checkpointed < checkpoint.log)) {
          claudeLog("session.checkpoint_deferred", { ...checkpoint })
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const deferred = error instanceof SessionLifecycleLockError
          || error instanceof BookkeepingBusyError
          || error instanceof SessionLifecycleQueueCapacityError
          || error instanceof SessionLifecycleQueueStalledError
        claudeLog(deferred ? "session.checkpoint_deferred" : "session.checkpoint_failed", { error: message })
        plog(`[PROXY] bookkeeping checkpoint ${deferred ? "deferred" : "failed"}: ${message}`)
      }
    })().catch((error) => {
      // Corrupt or contended metadata is fail-closed: keep transcripts and try
      // later instead of guessing at ownership.
      const message = error instanceof Error ? error.message : String(error)
      claudeLog("session.gc_failed_closed", { error: message })
      plog(`[PROXY] session GC postponed: ${message}`)
    }).finally(() => {
      sessionGcRunning = undefined
    })
    return sessionGcRunning
  }

  // Default: share the process-wide budget, because the failure this guards
  // against (many SDK subprocesses spawned at once) is a property of the host
  // process, not of any one instance. `maxConcurrent` is the opt-out for
  // embedders that deliberately want isolated budgets per instance.
  const sdkSemaphore = finalConfig.maxConcurrent !== undefined
    ? new AbortableSemaphore(finalConfig.maxConcurrent)
    : getProcessSdkSemaphore()
  const responseCompletions = new WeakMap<Response, Promise<void>>()

  // Config roots a gated Claude Code process runs in, and the idle transcript
  // sweep's reservation of one (transcriptSweep.ts). The sweep never reserves
  // a root a request runs in, and a request entering the reserved root stops
  // the sweep's child at once instead of waiting for it.
  const busySdkRoots = new Map<string, number>()
  let sweepReservation: { readonly configDir: string; readonly preempt: AbortController } | undefined
  const markSdkRootBusy = (options: Parameters<typeof query>[0]["options"]): (() => void) => {
    const root = canonicalConfigDir(resolveQueryConfigDir(options?.env ?? process.env, false, options?.cwd))
    busySdkRoots.set(root, (busySdkRoots.get(root) ?? 0) + 1)
    if (sweepReservation?.configDir === root) sweepReservation.preempt.abort()
    let released = false
    return () => {
      if (released) return
      released = true
      const remaining = (busySdkRoots.get(root) ?? 1) - 1
      if (remaining > 0) busySdkRoots.set(root, remaining)
      else busySdkRoots.delete(root)
    }
  }
  const reserveSweepRoot = (configDir: string): RootReservation | undefined => {
    const root = canonicalConfigDir(configDir)
    if (sweepReservation || busySdkRoots.has(root)) return undefined
    const reservation = { configDir: root, preempt: new AbortController() }
    sweepReservation = reservation
    return {
      preempted: reservation.preempt.signal,
      release: () => { if (sweepReservation === reservation) sweepReservation = undefined },
    }
  }

  // Graceful shutdown (#drain): once true, handleWithQueue fast-fails new
  // requests instead of queueing them, and /health reports it so a fleet
  // manager (e.g. a gateway's account-pool scheduler) can stop routing here
  // before the process actually exits. inFlightRequests owns body parsing,
  // soft-held and executing Claude requests past this shutdown gate. The
  // public admitted HTTP registry remains separate.
  let draining = false
  let durableWritesRevoked = false
  let inFlightRequests = 0
  // Private body/forward ownership is part of close/idle lifetime, never the
  // public admitted HTTP count. Held Claude requests use inFlightRequests.
  let pendingControlOperations = 0
  let pendingProviderRequests = 0
  const shutdownAdmission = new AbortController()
  /** Admitted client HTTP response lifetimes, separate from private ownership. */
  const inflight = new InflightRegistry()
  /** Restart drain (POST /drain): new requests wait here so in-flight can reach 0. */
  const admissionHold = new AdmissionHold((reason, final) => {
    claudeLog("drain.end", { reason, held: final.held, admittedAtCap: final.admittedAtCap })
    plog(`[PROXY] drain ended (${reason}); ${final.held} held request(s) released, ${final.admittedAtCap} admitted earlier at the hold cap`)
  })
  // Native traffic belongs to this embedded instance, even when SDK capacity is shared.
  const claudeReachability = new UpstreamReachability(Date.now, resolveReachabilityThresholds)
  const activeRequestAborts = new Set<AbortController>()
  /** Cause-aware shutdown aborts: each entry labels its request's registry
   * before the controller fires, because the shutdown producer aborts the
   * turnWatchdog controller directly (not through the request's own link)
   * and would otherwise surface as unknown_abort. */
  const activeShutdownLabels = new Map<AbortController, () => void>()

  // Admission belongs at the PUBLIC entrypoint. /v1/chat/completions and
  // /v1/responses translate their body before re-entering /v1/messages, so
  // gating only the inner hop let a request accepted while healthy be refused
  // halfway through its own translation — and the refusal then arrived wearing
  // the wrong contract. Public routes check the gate; the internal hop is
  // exempted by a per-instance token rather than a fixed header name, so the
  // exemption can never be claimed from the wire.
  const internalHopToken = randomUUID()
  const packedChatHeader = "x-meridian-packed-chat"
  const suppressProxyNotesHeader = "x-meridian-suppress-proxy-notes"
  /** Which error envelope a public route speaks. */
  type ErrorShape = "anthropic" | "openai"
  const errorEnvelope = (shape: ErrorShape, type: string, message: string) =>
    shape === "anthropic"
      ? { type: "error", error: { type, message } }
      : { error: { type, message, code: null } }
  const DRAIN_MESSAGE = "Meridian is shutting down and is not accepting new requests. Retry against another instance."
  /** Every transient 503/529 Meridian raises itself — drain, unavailable
   *  durable state, a contended cross-process turn — clears in seconds rather
   *  than at a quota boundary, so they share one short hint (#901). */
  const TRANSIENT_RETRY_AFTER_HEADERS = retryAfterHeaders(OVERLOADED_RETRY_AFTER_SECONDS)
  // Each route answers in its own envelope. /v1/responses reports every other
  // error (both 400s below it) in the OpenAI shape, so handing it the
  // Anthropic one here would make the drain 503 the single reply on that route
  // a Codex-style client cannot parse the way it parses everything else.
  const drainingResponse = (shape: ErrorShape = "anthropic"): Response =>
    new Response(JSON.stringify(errorEnvelope(shape, "overloaded_error", DRAIN_MESSAGE)), {
      status: 503,
      headers: {
        "Content-Type": "application/json",
        "x-meridian-draining": "1",
        // A drain is a restart, not a spent quota. Tell the client how long to
        // hold rather than leaving it to guess (#901).
        ...TRANSIENT_RETRY_AFTER_HEADERS,
      },
    })

  const cancelledResponse = (shape: ErrorShape = "anthropic") => new Response(
    JSON.stringify(errorEnvelope(shape, "request_cancelled", "The request was cancelled")),
    { status: 499, headers: { "Content-Type": "application/json" } },
  )

  interface ClaudeAdmissionOwner {
    readonly requestId: string
    readonly enteredAt: number
    readonly abort: AbortController
    readonly abortLink: RequestAbortLink
    reservation?: AdmissionReservation
    decision: "held" | "accepted" | "cancelled" | "shutdown"
    claimed: boolean
    entry?: InflightHandle
    entryStartedAt?: number
    enableHttp(): void
    finish(): void
  }
  const internalAdmissions = new Map<string, ClaudeAdmissionOwner>()
  const admissionTokenHeader = "x-meridian-admission-owner"

  /** Synchronous ownership before body parsing, holding or translation. */
  const ownClaudeAdmission = (c: Context, trackHttp: boolean): ClaudeAdmissionOwner => {
    // One request-wide cause registry, adopted by handleMessages across queue
    // retries and profile-failover re-entries. It listens on the COMBINED
    // signal (client + this controller) so a watchdog, subtree or shutdown
    // abort reaches the SDK query. A raw request-signal abort with no other
    // cause labeled is a client disconnect; label it before the link forwards
    // so the diagnostic reads client_abort instead of unknown_abort.
    // Watchdog/subtree/shutdown label first, and first-cause-wins keeps their
    // more specific classification.
    const abort = new AbortController()
    const signal = AbortSignal.any([c.req.raw.signal, abort.signal])
    const labelClientAbort = () => {
      if (!abort.signal.aborted) abortLink.setCause("client_abort")
    }
    if (!c.req.raw.signal.aborted) c.req.raw.signal.addEventListener("abort", labelClientAbort, { once: true })
    const abortLink = linkRequestAbort(signal)
    if (c.req.raw.signal.aborted) labelClientAbort()
    activeRequestAborts.add(abort)
    activeShutdownLabels.set(abort, () => abortLink.setCause("process_shutdown"))
    inFlightRequests++
    let finished = false
    let httpEnabled = trackHttp
    const owner: ClaudeAdmissionOwner = {
      requestId: c.req.header("x-request-id") || randomUUID(),
      enteredAt: Date.now(),
      abort,
      abortLink,
      decision: "accepted",
      claimed: false,
      enableHttp() {
        httpEnabled = true
        if (owner.decision === "accepted" && !owner.entry) {
          owner.entryStartedAt = Date.now()
          owner.entry = inflight.begin("claude", owner.entryStartedAt)
        }
      },
      finish() {
        if (finished) return
        finished = true
        owner.reservation?.cancel()
        abortLink.detach()
        c.req.raw.signal.removeEventListener("abort", labelClientAbort)
        activeRequestAborts.delete(abort)
        activeShutdownLabels.delete(abort)
        inFlightRequests--
      },
    }
    const accept = (reason: string): boolean => {
      if (finished) return false
      if (reason === "shutdown" || draining) owner.decision = "shutdown"
      else if (reason === "aborted" || signal.aborted) owner.decision = "cancelled"
      else owner.decision = "accepted"
      if (owner.decision === "accepted" && httpEnabled) owner.enableHttp()
      return owner.decision === "accepted"
    }
    const reservation = admissionHold.reserve(signal, accept)
    if (reservation) {
      owner.decision = "held"
      owner.reservation = reservation
    } else {
      accept(signal.aborted ? "aborted" : "released")
    }
    return owner
  }

  const claimClaudeAdmission = (c: Context): ClaudeAdmissionOwner | undefined => {
    if (c.req.header("x-meridian-internal-hop") !== internalHopToken) return undefined
    const token = c.req.header(admissionTokenHeader)
    if (!token) return undefined
    const owner = internalAdmissions.get(token)
    if (!owner || owner.claimed) return undefined
    internalAdmissions.delete(token)
    owner.claimed = true
    owner.enableHttp()
    return owner
  }

  const admissionRefusal = (owner: ClaudeAdmissionOwner, shape: ErrorShape): Response | undefined => {
    if (owner.decision === "shutdown") return drainingResponse(shape)
    if (owner.decision === "cancelled" || owner.abortLink.controller.signal.aborted) return cancelledResponse(shape)
    return undefined
  }

  const withTranslatedAdmission = async (
    c: Context,
    shape: ErrorShape,
    translate: (owner: ClaudeAdmissionOwner, token: string) => Promise<Response>,
  ): Promise<Response> => {
    if (draining) return drainingResponse(shape)
    if (c.req.raw.signal.aborted) return cancelledResponse(shape)
    const owner = ownClaudeAdmission(c, false)
    const token = randomUUID()
    internalAdmissions.set(token, owner)
    try {
      // Own the original body parser and translation until it returns or the
      // Messages handler atomically takes the same owner. No raced producer.
      return await translate(owner, token)
    } finally {
      internalAdmissions.delete(token)
      if (!owner.claimed) owner.finish()
    }
  }

  /**
   * Relay what the internal /v1/messages hop actually said.
   *
   * The compat routes used to flatten every inner failure into
   * `upstream_error` with the raw JSON stringified into `message`. That
   * collapsed two contracts a caller must be able to act on: the drain 503
   * lost its `x-meridian-draining` header, and the session-conflict 400 —
   * "your history is stale, refetch it" — arrived as an opaque upstream fault
   * that a gateway would retry or fail over instead of resolving.
   */
  async function relayInnerError(
    internalRes: Response,
    shape: ErrorShape,
  ): Promise<Response> {
    const errBody = await internalRes.text()
    let innerType: string | undefined
    let innerMessage: string | undefined
    try {
      const parsed = JSON.parse(errBody) as { error?: { type?: string; message?: string } }
      innerType = parsed?.error?.type
      innerMessage = parsed?.error?.message
    } catch { /* not JSON — fall back to the raw text */ }
    const payload = errorEnvelope(shape, innerType ?? "upstream_error", innerMessage ?? errBody)
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    const drainingHeader = internalRes.headers.get("x-meridian-draining")
    if (drainingHeader) headers["x-meridian-draining"] = drainingHeader
    // A compat client is throttled by the same window as an Anthropic-shaped
    // one; dropping the hint here would leave /v1/responses and
    // /v1/chat/completions callers with nothing to back off against (#901).
    const innerRetryAfter = internalRes.headers.get("retry-after")
    if (innerRetryAfter) headers["Retry-After"] = innerRetryAfter
    return new Response(JSON.stringify(payload), { status: internalRes.status, headers })
  }

  async function* runSdkQueryAttempt(
    params: Parameters<typeof query>[0],
    signal: AbortSignal,
    requestMeta: RequestMeta,
    mode: string,
    activeLocators: readonly TranscriptLocator[],
  ) {
    // Measured around the wait itself, not read from the granted lease: an
    // aborted wait never produces a lease, and crediting queue time only on
    // success dumped the entire wait of every cancelled request into
    // proxyOverheadMs — corrupting the one number that says "the proxy is the
    // bottleneck" precisely under the load that makes clients cancel.
    const acquireStartedAt = Date.now()
    const leaveSdkQueue = requestMeta.inflight?.enterQueue()
    let lease: SemaphoreLease
    try {
      lease = await sdkSemaphore.acquire(signal)
    } catch (error) {
      requestMeta.sdkQueueWaitMs += Date.now() - acquireStartedAt
      throw error
    } finally {
      leaveSdkQueue?.()
    }
    requestMeta.sdkQueueWaitMs += lease.waitedMs
    const startedAt = Date.now()
    requestMeta.currentSdkStartedAt = startedAt
    const keepalive = requestMeta.cacheKeepalive
    if (!keepalive) {
      try {
        yield* runGatedSdkQuery(params, signal, lease, mode, activeLocators)
      } finally {
        requestMeta.sdkActiveDurationMs += Date.now() - startedAt
      }
      return
    }
    // A real turn of a tracked session: it ends the idle period now, and its
    // usage says whether the session is worth keeping warm afterwards.
    const turnModel = params.options?.model ?? keepalive.recipe.model
    const keepaliveRecipe: CacheKeepaliveRecipe = {
      ...keepalive.recipe,
      model: turnModel,
      extendedContext: turnModel.endsWith("[1m]"),
      options: cacheKeepaliveOptions(params.options ?? {}),
    }
    cacheKeepalive.noteTurnStart(keepalive.key, startedAt)
    let cacheUsage: CacheTierUsage | undefined
    try {
      for await (const message of runGatedSdkQuery(params, signal, lease, mode, activeLocators)) {
        // Only usage that breaks cache writes down by tier says anything.
        const usage = cacheTierUsageOf(message)
        if (usage?.cache_creation) cacheUsage = usage
        yield message
      }
    } finally {
      requestMeta.sdkActiveDurationMs += Date.now() - startedAt
      // See proxy-core spec: the cache tier is a fact of the request upstream
      // received, so a tool-boundary stop (max_turns, single-step abort) keeps
      // it; only a client abort drops tracking, whether its session is evicted
      // or kept behind the interrupted-turn check.
      const clientAborted = signal.aborted && signal.reason !== PASSTHROUGH_SINGLE_STEP_ABORT_REASON
      const tier = clientAborted ? "none" : classifyCacheTier(cacheUsage)
      cacheKeepalive.noteTurnEnd(keepalive.key, { recipe: keepaliveRecipe, startedAt, tier })
    }
  }

  /**
   * One SDK query with its permit already held: process gate, close and join,
   * and the writer lease on `activeLocators`. An empty list is a query that
   * writes no transcript (a keepalive beat, `persistSession: false`); it is
   * still gated and joined, but takes no writer lease that would refuse a
   * real turn on the same transcript. The permit is released only after the
   * child has been joined; with `joinUntilExit` a child that outlives the
   * join budget keeps it until it does exit (the idle transcript sweep).
   * `observeUpstream: false` skips the stall guard and reachability tracking
   * for a child that asks nothing and has no network.
   */
  async function* runGatedSdkQuery(
    params: Parameters<typeof query>[0],
    signal: AbortSignal,
    lease: Pick<SemaphoreLease, "release">,
    mode: string,
    activeLocators: readonly TranscriptLocator[],
    custody: { readonly observeUpstream?: boolean; readonly joinUntilExit?: boolean } = {},
  ) {
    // The sweep reserves its own root; its child must not preempt itself.
    const releaseSdkRoot = mode === TRANSCRIPT_SWEEP_MODE ? undefined : markSdkRootBusy(params.options)
    let sdkQuery: ReturnType<typeof query> | undefined
    let activeTranscriptLease: Awaited<ReturnType<typeof acquireActiveTranscriptLease>> | undefined
    let processGate: Awaited<ReturnType<typeof createSdkProcessGate>> | undefined
    let writerJoined = true
    const admissionLifecycleOptions = { ...sessionGcOptions, admissionSignal: signal }
    try {
      for (const locator of activeLocators) {
        await ensureTranscriptJournaled(locator, admissionLifecycleOptions)
      }
      if (activeLocators.length > 0) {
        activeTranscriptLease = await acquireActiveTranscriptLease(activeLocators, admissionLifecycleOptions)
      }
      signal.throwIfAborted()
      // Unit SDK doubles never create an OS child. Production and real E2E runs
      // always use the gated exact-incarnation writer path.
      if (process.env.MERIDIAN_TEST_DISABLE_SDK_PROCESS_GATE !== "1") {
        const writerLease = activeTranscriptLease
        processGate = await createSdkProcessGate(
          join(getSessionStoreDir(), "sdk-process-gates"),
          (executor, recoverableAfterCrash) => writerLease
            ? attachActiveTranscriptExecutor(writerLease, executor, admissionLifecycleOptions, recoverableAfterCrash)
            : Promise.resolve(),
          params.options?.stderr,
        )
        params.options ??= {}
        params.options.spawnClaudeCodeProcess = processGate.spawnClaudeCodeProcess
      }
      signal.throwIfAborted()
      sdkQuery = query(params)
      if (custody.observeUpstream === false) {
        yield* sdkQuery
        return
      }
      // Read outside the idle guard, never between it and the query: the guard
      // tears its source down without awaiting it, and a generator in between
      // would hold that teardown behind a pull that may never settle.
      yield* withReachability(
        guardUpstreamIdle(sdkQuery, UPSTREAM_IDLE_MS, (sinceLastMs) =>
          claudeLog("upstream.stalled", { mode, sinceLastMs }), undefined, logLateIdleDeadline(mode)),
        claudeReachability,
        { includePartialMessages: params.options?.includePartialMessages === true },
      )
    } finally {
      try {
        // Production Query objects expose close(); test doubles and older SDK
        // shims may be plain async generators whose iterator return() is
        // already invoked by guardUpstreamIdle.
        if (typeof sdkQuery?.close === "function") sdkQuery.close()
        if (processGate) writerJoined = await processGate.closeAndJoin()
        if (!writerJoined && processGate && custody.joinUntilExit) {
          claudeLog("sdk.join_pending", { mode })
          while (!writerJoined) writerJoined = await processGate.closeAndJoin(SWEEP_JOIN_RETRY_MS)
        }
        if (!writerJoined) {
          throw new SessionLifecycleError("SDK writer could not be joined; transcript remains fenced")
        }
        if (activeTranscriptLease) {
          await releaseJoinedTranscriptLease(activeTranscriptLease, sessionGcOptions)
        }
      } finally {
        releaseSdkRoot?.()
        lease.release()
      }
    }
  }

  // Prompt-cache keepalive (src/proxy/SPEC.md → Decisions). Off unless the
  // operator switches it on; beats run on the same gated SDK path as turns
  // and count as in-flight work for shutdown.
  const cacheKeepaliveMode = () =>
    resolveCacheKeepaliveMode(env("CACHE_KEEPALIVE"), () => getSetting("cacheKeepalive"))
  const cacheKeepaliveEnabled = (): boolean => cacheKeepaliveMode() !== "off"
  const cacheKeepalive = new CacheKeepaliveScheduler<CacheKeepaliveRecipe>({
    enabled: cacheKeepaliveEnabled,
    autoBeats: () => cacheKeepaliveMode() === "auto",
    maxBeats: resolveCacheKeepaliveMaxBeats(envIntValue("CACHE_KEEPALIVE_MAX_BEATS")),
    maxInFlight: resolveCacheKeepaliveMaxInFlight(envIntValue("CACHE_KEEPALIVE_MAX_IN_FLIGHT")),
    currentSessionId: currentCacheKeepaliveSessionId,
    beat: createCacheKeepaliveRunner({
      // Never the last free permit: a client turn arriving mid-beat must not
      // wait behind it.
      tryAcquirePermit: () => sdkSemaphore.tryAcquire(1),
      runQuery: (params, signal, lease) => runGatedSdkQuery(params, signal, lease, "cache_keepalive", []),
      pinTranscript: (locator) => pinActiveSessionGcLocators(locator),
      isDraining: () => draining,
      accountBlock: (recipe) => cacheKeepaliveAccountBlock({
        profileType: recipe.profileType,
        rateLimits: rateLimitStore.getAll(recipe.profileId),
        coolingDown: priorityExhaustion.isExhausted(recipe.profileId, claudeModelFamily(recipe.model)),
        spent: spentProfiles.get(recipe.profileId) !== undefined,
        benched: recipe.extendedContext && isExtendedContextKnownUnavailable(recipe.profileId, recipe.benchSessionKey),
        reserveHeld: currentWeeklyReserveHolds([recipe.profileId]).has(recipe.profileId),
        drawsExtraUsage: profileDrawsExtraUsage(recipe.profileId),
        now: Date.now(),
      }),
    }),
  })

  // Idle transcript sweep (transcriptSweep.ts; src/proxy/SPEC.md). Only where
  // opt-in retention is on; startProxyServer starts and stops it. Its child
  // runs on the gated path above, takes only a free permit that leaves one for
  // a client turn, and holds it until the process is joined.
  const transcriptSweep = createTranscriptSweep({
    listRoots: () => {
      // A follower shares the followed instance's directories, whose pins live
      // in that instance's store; it alone sweeps them.
      if (isFollowEnabled()) return []
      const profiles = getEffectiveProfiles(finalConfig.profiles)
      const resolved = profiles.length === 0
        ? [resolveProfile(finalConfig.profiles, finalConfig.defaultProfile)]
        : profiles.map((profile) => resolveProfile(finalConfig.profiles, finalConfig.defaultProfile, profile.id))
      return listSweepRoots(resolved, process.env)
    },
    reserveRoot: reserveSweepRoot,
    isDraining: () => draining,
    credentialsReadOnly: isCredentialsReadOnly,
    tryAcquireSlot: () => sdkSemaphore.tryAcquire(1),
    readCredentials: (root) => createPlatformCredentialStore(
      root.explicitConfigDir ? { claudeConfigDir: root.configDir } : undefined,
    ).read(),
    pinnedTranscripts: transcriptPinsNow,
    runChild: async (root, retentionDays, slot, signal): Promise<IdleChildOutcome> => {
      let proxy: RefusingProxy | undefined
      let handedOver = false
      try {
        const claudeExecutable = await executableProbeOwner.run(signal, resolveClaudeExecutableAsync)
        proxy = await openRefusingProxy()
        const abort = new AbortController()
        const forward = (): void => abort.abort()
        signal.addEventListener("abort", forward, { once: true })
        if (signal.aborted) forward()
        const params = idleSweepQuery({ root, retentionDays, claudeExecutable, abort, proxyEnv: proxy.env })
        handedOver = true
        try {
          for await (const _message of runGatedSdkQuery(params, signal, slot, TRANSCRIPT_SWEEP_MODE, [], {
            observeUpstream: false,
            joinUntilExit: true,
          })) {
            // Nothing is asked, so nothing worth reading arrives.
          }
        } catch (error) {
          // Stopping the child ends its query; only an unasked failure counts.
          if (!signal.aborted) throw error
        }
        return { refusedConnections: proxy.refused }
      } finally {
        if (!handedOver) slot.release()
        await proxy?.close()
      }
    },
    log: plog,
    intervalMs: Math.max(0, envInt("TRANSCRIPT_SWEEP_INTERVAL_MS", DEFAULT_TRANSCRIPT_SWEEP_INTERVAL_MS)),
  })

  const pluginDir = finalConfig.pluginDir ?? configPath("plugins")
  const pluginConfigPath = finalConfig.pluginConfigPath ?? configPath("plugins.json")
  let loadedPlugins: LoadedPlugin[] = []
  let pluginTransforms: ReturnType<typeof getActiveTransforms> = []

  const app = new Hono()

  app.use("*", cors())

  // Optional API key auth — protects all routes except / and /health
  // when MERIDIAN_API_KEY is set. No-op when unset.
  //
  // When adding a new sensitive prefix, add it here. The audit test in
  // proxy-settings-auth.test.ts walks every registered route and fails CI
  // if any non-public path responds with anything other than 401 to an
  // unauthenticated request. That's the safety net against the next "we
  // forgot to gate it" mistake (issue #477 was the catalyst — `/settings/*`
  // was registered without going through requireAuth, so unauthenticated
  // callers could mutate adapter SDK feature config via PATCH).
  const adminSessions = createAdminSessionStore()
  const requireAdminPageAuth = createAdminAuthMiddleware(adminSessions, { redirectHtml: true })
  const requireAdminApiAuth = createAdminAuthMiddleware(adminSessions, { redirectHtml: false })

  app.use("/v1/usage/quota/reset", async (c, next) => {
    c.header("Cache-Control", "no-store")
    await next()
  })
  app.use("/v1/*", (c, next) => {
    if (
      (c.req.method === "GET" && c.req.path === "/v1/usage/quota/all") ||
      (c.req.method === "POST" && c.req.path === "/v1/usage/quota/reset")
    ) {
      return requireAdminApiAuth(c, next)
    }
    return requireAuth(c, next)
  })
  app.use("/messages", requireAuth)
  app.use("/telemetry/*", requireAdminPageAuth)
  app.use("/telemetry", requireAdminPageAuth)
  app.use("/metrics", requireAuth)
  app.use("/build-status", requireAdminApiAuth)
  app.use("/profiles/*", requireAdminPageAuth)
  app.use("/profiles", requireAdminPageAuth)
  app.use("/plugins/*", requireAdminPageAuth)
  app.use("/plugins", requireAdminPageAuth)
  app.use("/settings/*", requireAdminPageAuth)
  app.use("/settings", requireAdminPageAuth)
  app.use("/design-login", requireAuth)
  app.use("/providers", requireAdminPageAuth)
  app.use("/providers/*", requireAdminPageAuth)
  app.use("/antigravity/*", requireAuth)
  app.use("/drain", requireAuth)
  app.use("/upstream-reachability", async (c, next) => {
    c.header("Cache-Control", "no-store")
    await next()
  })
  app.use("/upstream-reachability", requireAuth)

  // Separate provider routes; Claude retains all existing paths and semantics.
  app.all('/antigravity/*', async c => {
    if (!antigravity) return c.json({ error: { type: 'not_found_error', message: 'Antigravity is not enabled' } }, 404)
    const url = new URL(c.req.url); url.pathname = url.pathname.slice('/antigravity'.length)
    const generation = isGenerationSubmission(c.req.method, url.pathname)
    const shape: ErrorShape = ["/v1/responses", "/v1/chat/completions"].includes(url.pathname) ? "openai" : "anthropic"
    if (generation && draining) return drainingResponse(shape)
    if (generation && c.req.raw.signal.aborted) return cancelledResponse(shape)
    let owned = generation
    if (owned) pendingProviderRequests++
    const finish = () => {
      if (!owned) return
      owned = false
      pendingProviderRequests--
    }
    let accepted = !generation
    let reservation: AdmissionReservation | undefined
    let entry: InflightHandle | undefined
    let responseOwned = false
    try {
      if (generation) {
        reservation = admissionHold.reserve(c.req.raw.signal, reason => {
          accepted = reason !== "aborted" && reason !== "shutdown" && !draining && !c.req.raw.signal.aborted
          return accepted
        })
        if (reservation) await reservation.ready
        else accepted = true
        if (!accepted) return draining ? drainingResponse(shape) : cancelledResponse(shape)
        // A raw abort must never turn a released/overflow request into backend
        // work. No await separates this check and forwarding ownership.
        if (c.req.raw.signal.aborted) return cancelledResponse(shape)
      }
      // Preserve existing admitted client-HTTP counting for every provider
      // POST, including unheld estimates/control operations.
      entry = c.req.method === 'POST' ? inflight.begin('antigravity') : undefined
      const response = await antigravity.app.fetch(new Request(url.toString(), c.req.raw))
      if (!entry) return response
      entry.setStream((response.headers.get('content-type') ?? '').includes('text/event-stream'))
      responseOwned = true
      const tracked = onResponseDone(response, () => entry?.end())
      return generation ? onGenerationResponseSettled(tracked, finish) : tracked
    } catch (error) {
      entry?.end()
      throw error
    } finally {
      reservation?.cancel()
      if (!responseOwned) finish()
    }
  })

  app.get('/providers', c => c.html(withSavedLayout(providerPageHtml)))
  for (const route of ['/providers/status', '/providers/view']) app.get(route, async c => {
    const read = async (path: string) => {
      try { const response = await app.fetch(new Request(new URL(path, c.req.url).toString(), { headers: c.req.raw.headers })); return await response.json() }
      catch (error) { return { error: String(error) } }
    }
    // With ChatGPT enabled the shared telemetry carries its turns too; the
    // Claude card must count Claude traffic only, as it did before.
    const claudeSummary = async () => chatGptSource
      ? computeSummary(telemetryStore.getRecent({ limit: 100_000, since: Date.now() - 3_600_000 }).filter(metric => metric.adapter !== CHATGPT_ADAPTER), 3_600_000, getPricingOverrides())
      : read('/telemetry/summary')
    const [summary, google] = await Promise.all([claudeSummary(), antigravity?.providerStatus() ?? disabledProvider('antigravity')])
    // ChatGPT appears only where it is served, so a Claude-only instance answers
    // exactly as before, including to desktop builds that know two providers.
    const data = providerSnapshot([claudeProviderFacts.snapshot(read, summary), google, ...(chatGptSource ? [chatGptStatus()] : [])])
    if (route.endsWith('/status')) return c.json(data)
    const filter = c.req.query('provider')
    return c.html(providerOverview(data, isProviderFilter(filter) ? filter : 'all'))
  })

  // --- Priority routing (opt-in, routing="priority") ---
  // Ordered account pool with per-request failover. The /v1/messages handler
  // becomes a thin dispatcher in this mode: it calls handleMessages directly
  // with a forcedProfileId per candidate, so ALL failover logic lives here —
  // no changes to the deep request machinery. Calling in-process rather than
  // re-entering over HTTP matters for more than speed: an internal hop would
  // take a second slot from the same concurrency budget as its own parent and
  // deadlock the pool whenever MERIDIAN_MAX_CONCURRENT is 1. State is per
  // proxy instance.
  const priorityExhaustion = new ProfileExhaustion()
  const PRIORITY_ASSIGNMENTS_MAX = 5000
  const priorityAssignments = new AssignmentStore(PRIORITY_ASSIGNMENTS_MAX)
  // The per-window reset cap lives in routing.ts (cooldownCapMs): a single
  // constant here is what let a 6-hour bound flatten a weekly reset (#790).
  const PRIORITY_DEFAULT_COOLDOWN_MS = 10 * 60_000

  // Refusal bookkeeping, live in EVERY routing mode - not just the pool ones.
  // A refusal reaches the client as an `event: error` frame inside a stream
  // whose HTTP status was committed as 200 long before the SDK failed, so
  // nothing downstream of the response can see it; recording it here is the
  // only point where the account, the raw wording and the failure are all in
  // hand at once. Without this an exhausted account keeps advertising the
  // percentages of its last successful read (measured: `5h 67% / 7d 7%` while
  // every request through it was being refused).
  const spentProfiles = new SpentStore()
  const profileFactsRefresh = new ProfileFactsRefresh()
  const failoverEvents = new FailoverEventLog()

  function priorityProfileOrderSetting(): string[] | undefined {
    const env = process.env.MERIDIAN_PROFILE_ORDER
    if (env && env.trim()) return env.split(",").map(s => s.trim()).filter(Boolean)
    const setting = getSetting("profileOrder")
    return Array.isArray(setting) && setting.length > 0 ? setting : undefined
  }

  /** Already-observed weekly usage for one profile: never fetches. */
  function weeklyUsageReadings(profileId: string): WeeklyUsageReading[] {
    const readings: WeeklyUsageReading[] = []
    const sdk = rateLimitStore.get(profileId, WEEKLY_RESERVE_WINDOW)
    if (sdk) readings.push({ utilization: sdk.utilization, resetsAt: sdk.resetsAt, observedAt: sdk.observedAt })
    const oauth = peekOAuthUsage(profileId)
    const window = oauth?.windows.find(w => w.type === WEEKLY_RESERVE_WINDOW)
    if (oauth && window) readings.push({ utilization: window.utilization, resetsAt: window.resetsAt, observedAt: oauth.fetchedAt })
    return readings
  }

  /** Already-observed facts only: never fetches. */
  function profileDrawsExtraUsage(profileId: string): boolean {
    const oauth = peekOAuthUsage(profileId)
    return drawsExtraUsage({
      sdk: rateLimitStore.getAll(profileId),
      oauth: oauth && {
        fetchedAt: oauth.fetchedAt,
        windows: oauth.windows,
      },
    }, Date.now())
  }

  /** The earliest future reset among the pool's observed plan windows, for `Retry-After`. */
  function earliestPlanReset(ids: readonly string[], now: number): number | null {
    const plan = (type: string | undefined) => type === "five_hour" || type === "seven_day"
    const resets = ids.flatMap(id => [
      ...rateLimitStore.getAll(id).filter(e => plan(e.rateLimitType)).map(e => e.resetsAt),
      ...(peekOAuthUsage(id)?.windows ?? []).filter(w => plan(w.type)).map(w => w.resetsAt),
    ]).filter((t): t is number => typeof t === "number" && t > now)
    return resets.length > 0 ? Math.min(...resets) : null
  }

  let lastExtraUsageLastResort = ""
  /** Log when the set of accounts kept behind plan allowance changes, not on every request. */
  function logExtraUsageLastResort(ids: ReadonlySet<string>): void {
    const key = [...ids].sort().join(",")
    if (key === lastExtraUsageLastResort) return
    lastExtraUsageLastResort = key
    claudeLog("priority.extra_usage_last_resort", { profiles: [...ids] })
  }

  const weeklyReserve = new WeeklyReserveTracker()
  function currentWeeklyReserveHolds(ids: readonly string[]): Map<string, WeeklyReserveHold> {
    const { holds, events } = weeklyReserve.evaluate({
      ids,
      knownIds: getEffectiveProfiles(finalConfig.profiles).map(p => p.id),
      parsed: parseWeeklyReserves(process.env.MERIDIAN_WEEKLY_RESERVE, getSetting("weeklyReserve")),
      readingsFor: weeklyUsageReadings,
      now: Date.now(),
    })
    for (const { event, data } of events) claudeLog(event, data)
    return holds
  }

  /** This profile's usage windows, normalized for the cooldown resolvers. */
  function profileCooldownWindows(profileId: string): CooldownWindow[] {
    return rateLimitStore.getAll(profileId).map(e => ({
      type: e.rateLimitType ?? "",
      resetsAt: e.resetsAt,
      exhausted: e.status === "rejected" || (e.utilization ?? 0) >= 1,
    }))
  }

  /** Tier 0 + 1 + 3: Anthropic named reset, profile's own observed window
   *  reset, else a conservative default so a mis-mark self-heals. Never blocks. */
  function priorityCooldownDecision(profileId: string, now: number): { until: number; buckets: string[] } {
    const spent = spentProfiles.get(profileId)
    const namedReset = spent?.diagnosis.reported
      && spent.diagnosis.bucket === "five_hour"
      && (spent.diagnosis.resetsAt ?? 0) > now
      ? spent.diagnosis.resetsAt ?? undefined
      : undefined
    if (namedReset !== undefined) {
      return { until: Math.min(namedReset, now + cooldownCapMs("five_hour")), buckets: ["five_hour"] }
    }
    const windows = profileCooldownWindows(profileId)
    const windowReset = findCooldownReset(windows, now)
    if (windowReset !== null) {
      const exhaustedBuckets = windows
        .filter(w => (w.type === "seven_day" || w.type === "five_hour") && w.exhausted && (w.resetsAt ?? 0) > now)
        .map(w => w.type)
      return { until: windowReset, buckets: exhaustedBuckets }
    }
    const reportedBucket = spent?.diagnosis.reported && spent.diagnosis.bucket
      ? [spent.diagnosis.bucket]
      : []
    return { until: now + PRIORITY_DEFAULT_COOLDOWN_MS, buckets: reportedBucket }
  }

  function priorityCooldownUntil(profileId: string, now: number): number {
    return priorityCooldownDecision(profileId, now).until
  }

  /** When this account's own usage windows say it frees up, or null when
   *  nothing proves a window is spent. Feeds `Retry-After` (#901) — telling a
   *  client to wait until a boundary that was never the problem is worse than
   *  the conservative constant. */
  function observedResetAtMs(profileId: string | undefined, now: number): number | null {
    if (!profileId) return null
    const spent = spentProfiles.get(profileId)
    const namedReset = spent?.diagnosis.reported
      && spent.diagnosis.bucket === "five_hour"
      && (spent.diagnosis.resetsAt ?? 0) > now
      ? spent.diagnosis.resetsAt ?? null
      : null
    if (namedReset !== null) return namedReset
    return findCooldownReset(profileCooldownWindows(profileId), now)
  }
   /**
   * Record that an account refused, and publish it.
   *
   * Called from the terminal error paths in EVERY routing mode, because the
   * account that just said no is worth knowing about whether or not anything
   * routed around it. `message` must be the raw SDK text: by the time
   * `classifyError` is done it reads "Claude Max rate limit reached", which has
   * lost the bucket and the reset clock that the CLI's own wording carries.
   */
  function recordProfileRefusal(opts: {
    profileId: string | null
    message: string
    routing: RoutingMode
    internalHop: boolean
    sessionKey?: string | null
  }): LimitDiagnosis | null {
    if (!opts.profileId) return null
    const diagnosis = diagnoseLimit({
      message: opts.message,
      now: Date.now(),
      sdkEntries: rateLimitStore.getAll(opts.profileId),
      windows: peekOAuthUsage(opts.profileId)?.windows,
    })
    const record = spentProfiles.record(opts.profileId, diagnosis, opts.message)
    failoverEvents.append({
      kind: "refused",
      profile: opts.profileId,
      servedBy: null,
      reason: "rate_limit_error",
      routing: opts.routing,
      sessionKey: opts.sessionKey ?? null,
      internalHop: opts.internalHop,
      until: record.until,
      limit: diagnosis,
    })
    claudeLog("profile.refused", {
      profile: opts.profileId,
      bucket: diagnosis.bucket,
      source: diagnosis.source,
      reported: diagnosis.reported,
      until: record.until,
    })
    return diagnosis
  }

  /** Tier 2: the authoritative per-account reset from Anthropic's usage
   *  endpoint. Deliberately fire-and-forget — the failover path has already
   *  burned one failed request and must not also wait on a network call.
   *  `ProfileExhaustion.mark` ignores an `until` that isn't later than the
   *  existing one, so a late refinement can only EXTEND a cooldown, never
   *  un-suppress a profile early. A null/failed fetch changes nothing.
   *
   *  Gated on actual exhaustion: a healthy account always has a `five_hour`
   *  window with a future `resetsAt` — that boundary exists regardless of
   *  consumption. The OAuth snapshot is only authoritative about *when* the
   *  five-hour window resets if that window is actually exhausted
   *  (`utilization >= 1`); otherwise the triggering error was not five-hour
   *  exhaustion (upstream overload, a seven_day cap, etc.) and the
   *  conservative tier-3 default must stand rather than being extended out
   *  to a boundary that has nothing to do with the failure. A missing/null
   *  `utilization` is treated as NOT exhausted — under-suppressing is the
   *  safe direction; over-suppressing a healthy profile is the bug this
   *  gate exists to prevent.
   *
   *  `force: true` bypasses `fetchOAuthUsage`'s usage cache: exhaustion is
   *  rare (off the hot path) and `/v1/usage/quota/all` polling routinely
   *  keeps that cache warm with a snapshot recorded just before the failure,
   *  which would otherwise show "just under 1" and starve this refinement
   *  right when it's needed. `force` only skips the cache read — the
   *  in-flight-request de-dupe still applies after it, so concurrent
   *  exhaustions of the same profile still share one upstream call rather
   *  than stampeding it. The per-profile 429 cooldown suppresses forced
   *  callers too, so an upstream rate limit leaves this refinement on the
   *  conservative default instead of stampeding a limited endpoint. A
   *  `stale: true` snapshot (served when a fresh fetch
   *  failed transiently) is not authoritative about the current window, so
   *  it's skipped too — the conservative default is the safer thing to
   *  leave standing. `sharedWith` are the profiles the refusal also benched
   *  (`quotaSharedWith`): one account, so the refined reset is theirs too. */
  function refinePriorityCooldown(
    profileId: string,
    sharedWith: readonly string[] = [],
    options?: {
      model?: { bucket: string; family: ClaudeModelFamily }
      expectedProfileMarks?: ReadonlyMap<string, ExhaustionMarkIdentity>
      expectedModelMarks?: ReadonlyMap<string, ExhaustionMarkIdentity>
    },
  ): void {
    const profiles = getEffectiveProfiles(finalConfig.profiles)
    const target = profiles.find(p => p.id === profileId)
    // Only `claude-max` profiles have credentials this can consult. `api`
    // profiles authenticate with a key and have no usage endpoint; `oauth-token`
    // profiles carry their token in `CLAUDE_CODE_OAUTH_TOKEN` with a config dir
    // that deliberately holds no on-disk credentials, so the store read finds
    // nothing there either. `force: true` also means the 30s cache can't
    // suppress the repeat, so every exhaustion event would pay for a credential
    // read (a `/usr/bin/security` subprocess on macOS) to learn nothing.
    // Mirrors the `not_oauth` guard in `/v1/usage/quota/all` and
    // `credentialStoreForProfile`. Tier 3's conservative default already stands
    // when this returns early (#699).
    const resolved = target ? resolveProfile([target], target.id, target.id) : undefined
    if (resolved && resolved.type !== "claude-max") return
    if (!resolved && profiles.length > 0) return
    void fetchOAuthUsage({ profileId, claudeConfigDir: resolved?.env.CLAUDE_CONFIG_DIR, force: true })
      .then(usage => {
        if (!usage || usage.stale) return
        const now = Date.now()
        const fetchedAt = usage.fetchedAt
        const windows = usage.windows.map(w => ({
          type: w.type,
          resetsAt: w.resetsAt,
          exhausted: (w.utilization ?? 0) >= 1,
        }))
        const targets = [profileId, ...sharedWith]
        const model = options?.model
        // Snapshot which captured model marks are still intact before refining
        // them, so advancing `markedAt` during model refinement does not prevent
        // a matching account-wide extension in the same pass.
        const intactModelTargets = new Set<string>()
        if (model) {
          for (const id of targets) {
            const expected = options?.expectedModelMarks?.get(id)
            if (!expected) continue
            const current = priorityExhaustion.modelMarkIdentity(id, model.family)
            if (current && current.token === expected.token && current.markedAt === expected.markedAt) {
              intactModelTargets.add(id)
            }
          }
        }
        // A per-model refusal also learns when its own bucket reopens, which
        // the account-wide resolution below never reads.
        const modelUntil = model ? findModelCooldownReset(model.bucket, null, windows, now) : null
        if (model && modelUntil !== null) {
          const modelMeta = { markedAt: fetchedAt, buckets: [model.bucket], quota: true }
          const refinedModelTargets: string[] = []
          for (const id of targets) {
            const expected = options?.expectedModelMarks?.get(id)
            if (!expected) continue
            if (priorityExhaustion.markModelIfMatching(id, model.family, expected, modelUntil, "rate_limit_error", modelMeta)) {
              refinedModelTargets.push(id)
            }
          }
          if (refinedModelTargets.length > 0) {
            const refinedTwins = sharedWith.filter(id => refinedModelTargets.includes(id))
            claudeLog("priority.cooldown_refined", {
              profile: profileId,
              until: modelUntil,
              modelFamily: model.family,
              source: "oauth_usage",
              ...(refinedTwins.length > 0 ? { sharedWith: refinedTwins } : {}),
            })
          }
        }
        // Sentinel: resolveCooldownUntil falls back to `now + defaultMs` when
        // nothing is exhausted. Passing 0 makes that fallback identifiable, so
        // a snapshot showing a healthy account refines nothing and tier 3's
        // conservative default stands — the same early-return the five-hour-only
        // version did with its `utilization < 1` guard.
        const until = resolveCooldownUntil(windows, now, 0)
        if (until <= now) return
        const exhaustedBuckets = windows
          .filter(w => (w.type === "seven_day" || w.type === "five_hour") && w.exhausted && (w.resetsAt ?? 0) > now)
          .map(w => w.type)
        const meta = { markedAt: fetchedAt, buckets: exhaustedBuckets, quota: true }
        const refinedProfileTargets: string[] = []
        for (const id of targets) {
          const expectedProfile = options?.expectedProfileMarks?.get(id)
          if (expectedProfile) {
            if (priorityExhaustion.markIfMatching(id, expectedProfile, until, "rate_limit_error", meta)) {
              refinedProfileTargets.push(id)
            }
          } else if (model && intactModelTargets.has(id)) {
            if (priorityExhaustion.markIfMatching(id, null, until, "rate_limit_error", meta)) {
              refinedProfileTargets.push(id)
            }
          }
        }
        if (refinedProfileTargets.length > 0) {
          const refinedTwins = sharedWith.filter(id => refinedProfileTargets.includes(id))
          claudeLog("priority.cooldown_refined", {
            profile: profileId,
            until,
            source: "oauth_usage",
            ...(refinedTwins.length > 0 ? { sharedWith: refinedTwins } : {}),
          })
        }
      })
      .catch(err => {
        claudeLog("priority.cooldown_refine_failed", {
          profile: profileId,
          error: err instanceof Error ? err.message : String(err),
        })
      })
  }

  function isEventStream(res: Response): boolean {
    return (res.headers.get("content-type") ?? "").includes("text/event-stream")
  }

  /** Inspect a non-SSE inner response for an account-level failure.
   *  An account-shaped error on a non-OK status is worth another account;
   *  anything else is this account's honest answer and belongs to the client
   *  untouched. SSE bodies are decided in-stream by `streamPriorityDispatch`.
   *  The status gate is `!res.ok` rather than a literal 429
   *  because the qualifying types do not share one status — a spent quota
   *  window is 429, a refused subscription 402. */
  async function sniffAccountFailure(res: Response): Promise<
    | { failed: true; errorPayload: unknown; errorType: string; response: Response }
    | { failed: false; errorPayload: null; errorType: null; response: Response }
  > {
    if (isEventStream(res) || res.ok) {
      return { failed: false, errorPayload: null, errorType: null, response: res }
    }
    const body = await res.clone().json().catch(() => null) as { error?: { type?: string } } | null
    const errorType = body?.error?.type
    if (isAccountFailoverError(errorType)) {
      return { failed: true, errorPayload: body, errorType, response: res }
    }
    return { failed: false, errorPayload: null, errorType: null, response: res }
  }

  async function runPriorityAttempt(
    options: PriorityDispatchOptions,
    attempt: number,
    candidate: string,
    attemptOwnerToken: string | undefined,
    requestAbortLink = options.requestAbortLink,
    exposure: PriorityAttemptExposure = { committed: false },
  ) {
    const priorityPublication = options.durableRoute && options.publicationTurn
      ? {
          routeKey: options.durableRoute.routeKey,
          profileId: candidate,
          lastHumanTurnDigest: options.publicationTurn.turnId,
          lastHumanTurnIssuedAt: options.publicationTurn.issuedAt,
          attemptOwnerToken: attemptOwnerToken!,
          expectedAssignmentGeneration: options.durableRoute.expectedGeneration,
        }
      : undefined
    // Fork the hop's telemetry, retaining the request ID for routeChain.
    const attemptMeta = { ...forkAttemptMeta(options.requestMeta, attempt), routeAttempt: attempt + 1 }
    const inner = await handleMessages(options.context, attemptMeta, {
      body: options.body,
      forcedProfileId: candidate,
      turnWatchdogSignal: options.turnWatchdogSignal,
      requestAbortLink,
      forceFreshPriorityReplay: priorityPublication !== undefined
        && (options.durableRoute?.forceFreshReplay === true
          || (options.currentProfileId !== undefined && candidate !== options.currentProfileId)),
      priorityPublication,
      priorityAttemptExposure: exposure,
    })
    return { inner, exposure }
  }

  /**
   * The Claude profiles in `ids` known to be logged out right now, read from
   * the credential itself so a new login counts on the next request
   * (profiles-routing spec, "Pool routing passes over a logged-out account").
   * A credential that could not be read says nothing and is never listed.
   */
  async function loggedOutProfiles(ids: readonly string[]): Promise<Set<string>> {
    const now = Date.now()
    const loggedOut = await Promise.all(ids.map(async (id) => {
      const store = credentialStoreForProfile(resolveProfile(finalConfig.profiles, finalConfig.defaultProfile, id))
      if (!store) return false
      const stored = await readStoredCredentialSnapshot(store)
      if (stored.presence === "unknown") return false
      const lifecycle = observeCredentialInBackground(store.refreshKey, stored)
      return stored.presence === "absent" || authLifecycleLoggedOut(lifecycle, stored.accessTokenExpiresAt, now)
    }))
    return new Set(ids.filter((_, i) => loggedOut[i]))
  }

  /**
   * Other Claude profiles signed in to `profileId`'s account right now: one
   * quota under several names (profiles-routing spec, "A quota refusal speaks
   * for every profile signed in to that account"). Only the account UUID AND
   * organization UUID count, and only from records read for the access token
   * each profile stores now, the refused profile's own included. Credentials
   * are read only for profiles whose saved record already names that account,
   * so a fleet without twins pays no read.
   */
  async function quotaSharedWith(profileId: string): Promise<string[]> {
    const records = organizationNames()
    const own = records[profileId]
    if (!own?.accountUuid || !own.organizationUuid) return []
    const suspects = getEffectiveProfiles(finalConfig.profiles).filter(p => {
      const record = records[p.id]
      return p.id === profileId
        || (record?.accountUuid === own.accountUuid && record?.organizationUuid === own.organizationUuid)
    })
    if (suspects.length < 2) return []
    const current = await Promise.all(suspects.map(async (p) => {
      const resolved = resolveProfile([p], p.id, p.id)
      if (resolved.type !== "claude-max") return null
      const configDir = resolved.env.CLAUDE_CONFIG_DIR
      const stored = await readStoredCredentialSnapshot(
        createPlatformCredentialStore(configDir ? { claudeConfigDir: configDir } : undefined),
      )
      return organizationRecordCurrent(records[p.id], stored.accessTokenExpiresAt ?? null) ? p.id : null
    }))
    if (!current.includes(profileId)) return []
    return current.filter((id): id is string => id !== null && id !== profileId)
  }

  /** `quotaSharedWith`, where a failed lookup costs only the attempts it would have saved. */
  function sharedQuotaTwins(candidate: string): Promise<string[]> {
    return quotaSharedWith(candidate).catch((error: unknown) => {
      claudeLog("priority.shared_quota_failed", {
        profile: candidate,
        error: error instanceof Error ? error.message : String(error),
      })
      return []
    })
  }

  /** `sharedQuota` collects the profiles this refusal also spoke for, so the
   *  request's remaining candidates can skip them. */
  async function markPriorityFailure(candidate: string, reason: string, sharedQuota: Set<string>, requestFamily: ClaudeModelFamily): Promise<number> {
    const quotaRefusal = isQuotaRefusal(reason)
    const now = Date.now()
    const spent = quotaRefusal ? spentProfiles.get(candidate) : undefined
    const modelFamily = perModelRefusalFamily(spent?.diagnosis, requestFamily)
    if (spent?.diagnosis.bucket && modelFamily) {
      // A per-model weekly budget ran out: other models keep using this
      // account, and this one waits for its own bucket, not the default.
      const bucket = spent.diagnosis.bucket
      const until = findModelCooldownReset(bucket, spent.diagnosis.resetsAt, profileCooldownWindows(candidate), now)
        ?? now + PRIORITY_DEFAULT_COOLDOWN_MS
      const modelMeta = { markedAt: now, buckets: [bucket], quota: true }
      const expectedModelMarks = new Map<string, ExhaustionMarkIdentity>()
      const expectedProfileMarks = new Map<string, ExhaustionMarkIdentity>()
      const captureModelTarget = (id: string) => {
        const existingProfile = priorityExhaustion.markIdentity(id)
        if (existingProfile) expectedProfileMarks.set(id, existingProfile)
        priorityExhaustion.markModel(id, modelFamily, until, reason, modelMeta)
        const captured = priorityExhaustion.modelMarkIdentity(id, modelFamily)
        if (captured) expectedModelMarks.set(id, captured)
      }
      captureModelTarget(candidate)
      // Clients read this to tell a model-only bench from a profile-wide one;
      // the diagnosis alone can name a bucket this refusal was not benched for.
      spent.modelFamily = modelFamily
      claudeLog("priority.exhausted", { profile: candidate, until, reason, modelFamily })
      const twins = await sharedQuotaTwins(candidate)
      for (const twin of twins) {
        captureModelTarget(twin)
        sharedQuota.add(twin)
        claudeLog("priority.exhausted", { profile: twin, until, reason, modelFamily, sharedWith: candidate })
      }
      refinePriorityCooldown(candidate, twins, {
        model: { bucket, family: modelFamily },
        expectedModelMarks,
        expectedProfileMarks,
      })
      return until
    }
    const cooldown = quotaRefusal
      ? priorityCooldownDecision(candidate, now)
      : { until: now + PRIORITY_DEFAULT_COOLDOWN_MS, buckets: [] }
    const markMeta = { markedAt: now, buckets: cooldown.buckets, quota: quotaRefusal }
    const until = cooldown.until
    const expectedProfileMarks = new Map<string, ExhaustionMarkIdentity>()
    priorityExhaustion.mark(candidate, until, reason, markMeta)
    const candidateIdentity = priorityExhaustion.markIdentity(candidate)
    if (candidateIdentity) expectedProfileMarks.set(candidate, candidateIdentity)
    claudeLog("priority.exhausted", { profile: candidate, until, reason })
    if (!quotaRefusal) return until
    const twins = await sharedQuotaTwins(candidate)
    for (const twin of twins) {
      priorityExhaustion.mark(twin, until, reason, markMeta)
      const twinIdentity = priorityExhaustion.markIdentity(twin)
      if (twinIdentity) expectedProfileMarks.set(twin, twinIdentity)
      sharedQuota.add(twin)
      claudeLog("priority.exhausted", { profile: twin, until, reason, sharedWith: candidate })
    }
    refinePriorityCooldown(candidate, twins, { expectedProfileMarks })
    return until
  }

  /** Streaming priority dispatch, entered once an account answers with SSE:
   *  that attempt and every later candidate run INSIDE the client-facing
   *  stream.
   *
   *  The outer SSE Response is returned before the handed attempt's first
   *  frame, so headers reach the client immediately and keepalives keep the
   *  connection live while an account is still deciding. An account-failover
   *  error before any real frame suppresses that account and starts the next
   *  candidate — never on a cancelled request. The first real frame (content
   *  or an honest error) relays byte-exact; an exposure-committed attempt's
   *  error relays instead of suppressing (the no-retry barrier). A pool
   *  exhausted after headers emits one coherent SSE error frame, because the
   *  HTTP status can no longer be rewritten.
   *
   *  `settleAttempt` settles the durable priority attempt claim exactly as
   *  the non-stream loop does. */
  async function streamPriorityDispatch(
    options: PriorityDispatchOptions,
    attemptOwnerToken: string | undefined,
    settleAttempt: (disposition: "release" | "block") => Promise<boolean>,
    start: {
      attempt: number
      inner: Response
      exposure: PriorityAttemptExposure
      lastError: unknown
      previous: string | null
      previousReason: string
      earliestPoolReset: number | null
      sharedQuota: Set<string>
    },
  ): Promise<Response> {
    const encoder = new TextEncoder()
    const errorFrame = (payload: unknown): Uint8Array =>
      encoder.encode(`event: error\ndata: ${JSON.stringify(payload)}\n\n`)
    const unavailableFrame = () => errorFrame({
      type: "error",
      error: { type: "overloaded_error", message: "Durable priority attempt state is unavailable", retry_after: OVERLOADED_RETRY_AFTER_SECONDS },
    })

    // Abort the request-wide link, not just a reader that may not exist yet.
    const requestAbort = options.requestAbortLink ?? linkRequestAbort(options.context.req.raw.signal)

    let resolveOuterCompletion: () => void = () => {}
    const outerCompletion = new Promise<void>(resolve => { resolveOuterCompletion = resolve })

    const stream = createSseRelayStream(async sink => {
        const { enqueue } = sink
        const isCancelled = () => sink.isCancelled() || requestAbort.controller.signal.aborted
        let activeExposure: PriorityAttemptExposure | null = null
        let failedUnexpectedly = false
        let settled = false
        const settle = async (disposition: "release" | "block"): Promise<boolean> => {
          if (settled) return true
          settled = await settleAttempt(disposition)
          return settled
        }
        let lastInner: Response | null = null
        try {
          let { lastError, previous, previousReason, earliestPoolReset } = start
          for (let attempt = start.attempt; attempt < options.candidateIds.length; attempt++) {
            const candidate = options.candidateIds[attempt]!
            const handed = attempt === start.attempt
            if (!handed && start.sharedQuota.has(candidate)) continue
            // The handed attempt is always relayed: its reader owns the cancel.
            if (!handed && isCancelled()) break
            activeExposure = handed ? start.exposure : { committed: false }
            const { inner, exposure } = handed
              ? start
              : await runPriorityAttempt(options, attempt, candidate, attemptOwnerToken, requestAbort, activeExposure)
            lastInner = inner
            if (attemptOwnerToken && exposure.rejectedBeforeSdk && !isCancelled() && !(await settle("release"))) {
              await enqueue(unavailableFrame())
              return
            }
            const verdict = await relayStreamAttempt(inner, { ...sink, isCancelled })
            if (verdict.kind === "suppressed") {
              // Cancel BEFORE joining cleanup, then read the final exposure
              // state. Cleanup may itself latch a side effect; testing the
              // barrier before completion could replay an exposed attempt.
              await verdict.discard()
              await responseCompletions.get(inner)?.catch(() => {})
              const reason = verdict.errorType
              const cooldownUntil = await markPriorityFailure(candidate, reason, start.sharedQuota, options.modelFamily)
              if (isCancelled()) break
              earliestPoolReset = Math.min(earliestPoolReset ?? cooldownUntil, cooldownUntil)
              lastError = verdict.errorPayload
              previous = candidate
              previousReason = reason
              if (exposure.committed) {
                // The SDK may already have emitted content, structured
                // output, or a tool side effect. Never replay that attempt on
                // another account — and the client has not seen the refused
                // bytes yet, so relay them now instead of failing over.
                claudeLog("priority.failover_withheld", { profile: candidate, reason: exposure.reason ?? "attempt_exposed" })
                if (!(await settle("block"))) {
                  await enqueue(unavailableFrame())
                  return
                }
                sink.onMeaningfulForwarded()
                for (const chunk of verdict.held) await enqueue(chunk)
                return
              }
              // Suppressible and unexposed: try the next candidate, without
              // the previous attempt's reader as the cancel target.
              sink.registerCancel(() => {})
              continue
            }
            if (isCancelled()) break
            if (options.sessionKey && !options.durableRoute) {
              // Process memory preserves only legacy/keyless new-conversation
              // affinity. Trusted attempts publish authority at the atomic
              // durable terminal barrier and must not poison adoption on
              // errors or cancel.
              const previousAssignment = priorityAssignments.get(options.sessionKey)
              priorityAssignments.set(options.sessionKey, {
                profileId: candidate,
                requestId: options.publicationTurn?.turnId ?? previousAssignment?.requestId,
              })
            }
            if (previous) {
              claudeLog("profile.failover", { from: previous, to: candidate, reason: previousReason, sessionKey: options.sessionKey })
              plog(`[PROXY] PRIORITY failover ${previous} -> ${candidate} (${previousReason})`)
              // The client is about to receive a normal answer and will never
              // learn that an account dropped out. A supervisor watching for
              // spent accounts has to hear about it from here or not at all.
              failoverEvents.append({
                kind: "failover",
                profile: previous,
                servedBy: candidate,
                reason: previousReason,
                routing: options.routing ?? "priority",
                sessionKey: options.sessionKey,
                internalHop: false,
                until: spentProfiles.get(previous)?.until ?? null,
                limit: spentProfiles.get(previous)?.diagnosis ?? null,
              })
            }
            return
          }
          if (previous && !isCancelled()) {
            failoverEvents.append({
              kind: "pool_exhausted",
              profile: previous,
              servedBy: null,
              reason: "rate_limit_error",
              routing: options.routing ?? "priority",
              sessionKey: options.sessionKey,
              internalHop: false,
              until: spentProfiles.get(previous)?.until ?? null,
              limit: spentProfiles.get(previous)?.diagnosis ?? null,
            })
          }
          // Every candidate ended before exposure: release the exact durable
          // claim, then surface the LAST tried profile's error once — headers
          // are already out, so the terminal verdict travels in the stream.
          // Quota waits name the pool's earliest opening, just as on JSON.
          if (!isCancelled() && !(await settle("release"))) {
            await enqueue(unavailableFrame())
            return
          }
          if (!isCancelled() && lastError !== null) {
            if (isQuotaRefusal(previousReason) && typeof lastError === "object") {
              const envelope = (lastError as { error?: unknown }).error
              if (envelope !== null && typeof envelope === "object") {
                Object.assign(envelope, retryAfterBodyFields(retryAfterSeconds({ status: 429, resetAtMs: earliestPoolReset })))
              }
            }
            await enqueue(errorFrame(lastError))
          }
        } catch (error) {
          failedUnexpectedly = true
          // Headers are already sent: classify as the route's own handler
          // would, but deliver the verdict as a stream error frame.
          const errMsg = error instanceof Error ? error.message : String(error)
          claudeLog("error.unhandled", { error: errMsg })
          if (!isCancelled()) {
            const classified = classifyBookkeepingFailure(error, errMsg)
            await enqueue(errorFrame({
              type: "error",
              error: { type: classified.type, message: classified.message,
                ...retryAfterBodyFields(retryAfterSeconds({ status: classified.status })) },
            }))
          }
        } finally {
          if (failedUnexpectedly) requestAbort.abort("priority relay failed")
          // The outer completion resolves only after the last attempt's own
          // completion has settled, preserving the route's finishRequest
          // ordering.
          void (async () => {
            try {
              if (lastInner) await responseCompletions.get(lastInner)?.catch(() => {})
            } finally {
              // Settle only after cleanup, when the exposure barrier is final.
              if (isCancelled() || failedUnexpectedly) await settle(activeExposure?.committed ? "block" : "release")
              if (!options.requestAbortLink) requestAbort.detach()
              resolveOuterCompletion()
            }
          })()
        }
    }, reason => {
      requestAbort.setCause("stream_cancel")
      requestAbort.abort(reason)
      options.requestMeta.cascadeSubtreeCancel?.("stream_cancel")
    })
    const response = new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    })
    responseCompletions.set(response, outerCompletion)
    return response
  }

  async function dispatchPriority(options: PriorityDispatchOptions): Promise<Response> {
    let attemptOwnerToken: string | undefined
    if (options.durableRoute && options.publicationTurn) {
      try {
        const claim = await admitSessionStoreWrite(() => claimPriorityAttempt({
          routeKey: options.durableRoute!.routeKey,
          expectedAssignmentGeneration: options.durableRoute!.expectedGeneration,
          turn: options.claimTurn,
        }), {
          ...sessionGcOptions,
          admissionSignal: options.requestAbortLink?.controller.signal ?? options.context.req.raw.signal,
        })
        if (!claim) {
          return options.context.json({
            type: "error",
            error: { type: "overloaded_error", message: "Durable priority attempt state is unavailable" },
          }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
        }
        attemptOwnerToken = claim.ownerToken
      } catch (error) {
        claudeLog("priority.attempt_claim_failed", {
          routeKey: options.durableRoute.routeKey,
          error: error instanceof Error ? error.message : String(error),
        })
        return options.context.json({
          type: "error",
          error: { type: "overloaded_error", message: "Durable priority attempt state is unavailable" },
        }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
      }
    }
    const settleAttempt = async (disposition: "release" | "block"): Promise<boolean> => {
      if (!attemptOwnerToken || !options.durableRoute) return true
      try {
        return await admitSessionStoreWrite(() => disposition === "block"
          ? blockPriorityAttempt(options.durableRoute!.routeKey, attemptOwnerToken!)
          : releasePriorityAttempt(options.durableRoute!.routeKey, attemptOwnerToken!))
      } catch (error) {
        claudeLog("priority.attempt_settle_failed", {
          routeKey: options.durableRoute.routeKey,
          disposition,
          error: error instanceof Error ? error.message : String(error),
        })
        return false
      }
    }
    const unavailableAttemptResponse = (): Response => options.context.json({
      type: "error",
      error: { type: "overloaded_error", message: "Durable priority attempt state is unavailable" },
    }, 503, TRANSIENT_RETRY_AFTER_HEADERS)

    let lastError: unknown = null
    let lastStatus = 429
    let previous: string | null = null
    let previousReason = "rate_limit_error"
    // When every candidate is spent, the honest wait is until the FIRST one
    // frees up, not the last one tried. Tracked across the loop so the caller's
    // Retry-After names the pool's earliest opening (#901).
    let earliestPoolReset: number | null = null
    // Profiles a refusal in THIS request already spoke for: one account under
    // another name, so asking it again only repeats the answer.
    const sharedQuota = new Set<string>()
    for (const [attempt, candidate] of options.candidateIds.entries()) {
      if (sharedQuota.has(candidate)) continue
      const { inner, exposure } = await runPriorityAttempt(options, attempt, candidate, attemptOwnerToken)
      const requestSignal = options.requestAbortLink?.controller.signal ?? options.context.req.raw.signal
      if (attemptOwnerToken && exposure.rejectedBeforeSdk && !requestSignal.aborted) {
        if (!(await settleAttempt("release"))) return unavailableAttemptResponse()
        return inner
      }
      // A non-SSE answer is decided here and keeps its HTTP status. Once an
      // account streams, headers go out and the remaining candidates are
      // tried inside the stream.
      if (options.wantsStream && isEventStream(inner)) {
        return streamPriorityDispatch(options, attemptOwnerToken, settleAttempt, {
          attempt, inner, exposure, lastError, previous, previousReason, earliestPoolReset, sharedQuota,
        })
      }
      const sniffed = await sniffAccountFailure(inner)
      if (!sniffed.failed) {
        if (options.sessionKey && !options.durableRoute) {
          // Process memory preserves only legacy/keyless new-conversation
          // affinity. Trusted attempts publish authority at the atomic durable
          // terminal barrier and must not poison adoption on errors or cancel.
          const previousAssignment = priorityAssignments.get(options.sessionKey)
          priorityAssignments.set(options.sessionKey, {
            profileId: candidate,
            requestId: options.publicationTurn?.turnId ?? previousAssignment?.requestId,
          })
        }
        if (previous) {
          claudeLog("profile.failover", { from: previous, to: candidate, reason: previousReason, sessionKey: options.sessionKey })
          plog(`[PROXY] PRIORITY failover ${previous} -> ${candidate} (${previousReason})`)
          // The client is about to receive a normal answer and will never learn
          // that an account dropped out. A supervisor watching for spent
          // accounts has to hear about it from here or not at all.
          failoverEvents.append({
            kind: "failover",
            profile: previous,
            servedBy: candidate,
            reason: previousReason,
            routing: options.routing ?? "priority",
            sessionKey: options.sessionKey,
            internalHop: false,
            until: spentProfiles.get(previous)?.until ?? null,
            limit: spentProfiles.get(previous)?.diagnosis ?? null,
          })
        }
        return sniffed.response
      }
      await responseCompletions.get(inner)?.catch(() => {})
      const reason = sniffed.errorType
      // Only a quota refusal has a reset to look up. Both cooldown tiers read
      // the account's five-hour window, which says nothing about entitlement.
      const cooldownUntil = await markPriorityFailure(candidate, reason, sharedQuota, options.modelFamily)
      if (earliestPoolReset === null || cooldownUntil < earliestPoolReset) {
        earliestPoolReset = cooldownUntil
      }
      lastError = sniffed.errorPayload
      lastStatus = inner.status
      previous = candidate
      previousReason = reason
      if (exposure.committed) {
        // The SDK may already have emitted content, structured output, or a
        // tool side effect even though a non-stream handler ultimately returned
        // an account-shaped error. Never replay that attempt on another account.
        claudeLog("priority.failover_withheld", { profile: candidate, reason: exposure.reason ?? "attempt_exposed" })
        if (!(await settleAttempt("block"))) return unavailableAttemptResponse()
        return sniffed.response
      }
    }
    if (previous) {
      failoverEvents.append({
        kind: "pool_exhausted",
        profile: previous,
        servedBy: null,
        reason: "rate_limit_error",
        routing: options.routing ?? "priority",
        sessionKey: options.sessionKey,
        internalHop: false,
        until: spentProfiles.get(previous)?.until ?? null,
        limit: spentProfiles.get(previous)?.diagnosis ?? null,
      })
    }
    // Every candidate ended before exposure. Release the exact durable claim
    // before the client can retry; failure stays fail-closed and never advances
    // to another account or returns a retryable account-shaped response.
    if (!(await settleAttempt("release"))) return unavailableAttemptResponse()
    // Surface the LAST tried profile's error (owner decision).
    // The wait belongs to the POOL, not to the last account tried: the caller
    // can proceed as soon as ANY candidate frees up. `earliestPoolReset` is a
    // real observed boundary when a quota refusal supplied one and the
    // conservative default otherwise, so it is always safe to say (#901).
    const poolRetryAfter = retryAfterSeconds({
      status: lastStatus,
      resetAtMs: earliestPoolReset,
    })
    return new Response(JSON.stringify(lastError), {
      status: lastStatus,
      headers: { "content-type": "application/json", ...retryAfterHeaders(poolRetryAfter) },
    })
  }

  app.use("/auth/*", requireAuth)

  app.get("/", (c) => {
    // API clients get JSON, browsers get the landing page
    const accept = c.req.header("accept") || ""
    if (accept.includes("application/json") && !accept.includes("text/html")) {
      return c.json({
        status: "ok",
        service: "meridian",
        format: "anthropic",
        endpoints: ["/v1/messages", "/messages", "/v1/chat/completions", "/v1/responses", "/v1/models", "/v1/sessions/:key/cancel", "/v1/sessions/:key/cache-beat", "/v1/design/*", "/design-login", "/telemetry", "/metrics", "/health"]
      })
    }
    return c.html(withSavedLayout(landingHtml))
  })

  // Browser sign-in for the admin pages when MERIDIAN_API_KEY is set. API
  // clients present the key in a header; a browser opening /profiles has no
  // header to put it in, so requireAdminPageAuth sends HTML navigations here.
  // The key is verified once and exchanged for an opaque, server-side
  // revocable admin cookie (never accepted on /v1/* inference or /antigravity/*).
  app.get("/login", async (c) => {
    c.header("Cache-Control", "no-store")
    const next = safeNextPath(c.req.query("next"))
    if (!authEnabled() || hasValidAdminAuth(c.req.raw.headers, adminSessions)) return c.redirect(next, 302)
    const { renderLoginPage } = await import("../telemetry/loginPage")
    return c.html(renderLoginPage({ next }))
  })
  app.post("/login", async (c) => {
    c.header("Cache-Control", "no-store")
    if (authEnabled() && !isSameOriginCookieWrite(c.req.raw)) {
      return c.json({ type: "error", error: { type: "forbidden_error", message: "Sign-in requires a same-origin request" } }, 403)
    }
    let form: Record<string, unknown> = {}
    try {
      form = await c.req.parseBody()
    } catch {
      // Unparseable bodies are treated as missing credentials.
      form = {}
    }
    const next = safeNextPath(form.next)
    if (!authEnabled()) return c.redirect(next, 302)
    const key = typeof form.key === "string" ? form.key : ""
    if (!keyMatches(key)) {
      const { renderLoginPage } = await import("../telemetry/loginPage")
      return c.html(renderLoginPage({ next, error: "That key was not accepted." }), 401)
    }
    const token = adminSessions.issue(key)
    setCookie(c, LOGIN_COOKIE, token, loginCookieOptions(isSecureCookieRequest(c.req.raw)))
    return c.redirect(next, 302)
  })
  app.post("/logout", (c) => {
    c.header("Cache-Control", "no-store")
    if (!isSameOriginCookieWrite(c.req.raw)) {
      return c.json({ type: "error", error: { type: "forbidden_error", message: "Sign-out requires a same-origin request" } }, 403)
    }
    adminSessions.revoke(c.req.header("cookie"))
    deleteCookie(c, LOGIN_COOKIE, logoutCookieOptions(isSecureCookieRequest(c.req.raw)))
    return c.redirect("/login", 302)
  })

  const handleMessages = async (
    c: Context,
    requestMeta: RequestMeta,
    options: HandleMessagesOptions,
  ) => {
    const requestStartAt = requestMeta.queueEnteredAt
    const requestSignal = options.turnWatchdogSignal
      ? AbortSignal.any([c.req.raw.signal, options.turnWatchdogSignal])
      : c.req.raw.signal
    // Adopt the outer handler's link when provided so one cause registry
    // spans queue retries and profile-failover re-entries; create one only
    // when no outer link exists (direct in-process callers).
    const requestAbort = options.requestAbortLink ?? linkRequestAbort(requestSignal)
    // Only a link made here is this handler's to detach. An adopted one is the
    // whole request's: a priority dispatch returns from this handler while its
    // attempts are still running, and each attempt returns before the next, so
    // a detach here would leave the rest of the request deaf to the client
    // going away, with the model running on to the end of its turn.
    const ownsAbortLink = options.requestAbortLink === undefined
    const admissionLifecycleOptions = { ...sessionGcOptions, admissionSignal: requestAbort.controller.signal }
    let streamOwnsAbortLink = false

    return withClaudeLogContext({ requestId: requestMeta.requestId, endpoint: requestMeta.endpoint }, async () => {
      // Hoist adapter detection before try so it's available in the catch block for telemetry
      const adapter = requestMeta.admissionAdapter ?? detectAdapter(c)
      const assertDurableWritesAllowed = (): void => {
        if (durableWritesRevoked) throw new Error("Proxy shutdown revoked this request's durable writes")
        if (requestAbort.controller.signal.aborted) {
          throw new Error("Request cancellation revoked this request's durable writes")
        }
      }
      // Becomes true immediately before an SDK resume can mutate its source
      // transcript. A failed durable invalidation after that point must retain
      // the logical-turn fence; failures before any resume are safe to release.
      let resumedMappingMayBeAdvanced = false
      let priorityTerminalCommitted = false
      let recoveryPublishedTarget: TranscriptLocator | undefined
      let priorityRollbackRetirement: Promise<void> | undefined
      const fencedCleanupErrors = new WeakSet<object>()
      const wrapFencedCleanupError = (error: unknown, detail: string): Error => {
        const message = `session turn fenced after cleanup failure (${sanitizeFenceDetail(detail)})`
        const wrapped = error instanceof BookkeepingCommitUncertainError
          ? new BookkeepingCommitUncertainError(message)
          : error instanceof SessionLifecycleLockError
            ? new SessionLifecycleLockError(message)
            : new Error(message)
        fencedCleanupErrors.add(wrapped)
        return wrapped
      }
      // Session-store transactions wait on the disk. This attempt runs its own
      // one at a time, each together with the request state it reads and sets,
      // so a stream cancel that lands mid-write acts on the state that write
      // leaves behind, as it did when every transaction was synchronous.
      let durableTail: Promise<unknown> = Promise.resolve()
      const inDurableOrder = <T>(operation: () => Promise<T>): Promise<T> => {
        const run = durableTail.then(operation)
        durableTail = run.catch(() => undefined)
        return run
      }
      const inspectMappingLookup = (key: string) =>
        admitSessionStoreWrite(() => lookupSharedSessionResult(key), sessionGcOptions)
      const describeMappingMismatchSafe = async (
        key: string | undefined,
        expectedGeneration: string | undefined,
        poisonedClaudeSessionId?: string,
      ): Promise<string> => {
        if (!key) return "missing_session_key"
        try {
          return describeMappingCleanupMismatch(
            await inspectMappingLookup(key),
            expectedGeneration,
            poisonedClaudeSessionId,
          )
        } catch (lookupError) {
          return formatFenceErrorDetail("store_lookup_failed", lookupError)
        }
      }
      const retirePublishedTargets = (forkReason: string, recoveryReason: string): Promise<void> | undefined => {
        const retirements: Promise<void>[] = []
        if (managedForkTarget && managedForkPublished) {
          managedForkPublished = false
          retirements.push(abandonManagedFork(forkReason))
        }
        if (recoveryPublishedTarget) {
          const recoveryTarget = recoveryPublishedTarget
          recoveryPublishedTarget = undefined
          retirements.push(abandonFork(recoveryTarget, sessionGcOptions).catch((error) => {
            claudeLog("session.fork_abandon_failed", {
              reason: recoveryReason,
              error: error instanceof Error ? error.message : String(error),
            })
          }))
        }
        if (retirements.length === 0) return undefined
        return Promise.all(retirements).then(() => undefined)
      }
      let capturedPriorityRollbackTranscript: {
        readonly routeKey: string
        readonly mappingKey: string
        readonly mappingGeneration: string
        readonly claudeSessionId: string
      } | undefined
      // Only for a caller already running inside inDurableOrder.
      const evictSessionNow = async (
        targetSessionId: Parameters<typeof evictCachedSession>[0],
        targetCwd?: Parameters<typeof evictCachedSession>[1],
        targetMessages?: Parameters<typeof evictCachedSession>[2],
        targetExpectedGeneration?: Parameters<typeof evictCachedSession>[3],
        explicitPoisonedClaudeSessionId?: string,
      ): Promise<boolean> => {
        // An auxiliary request never owned the working mapping, so its
        // failure has nothing to invalidate (#1288). `true` reports exactly
        // that: the mapping is still in place, so this is not an eviction a
        // caller may follow with refreshGenerationAfterEviction.
        if (requestMeta.auxiliaryRequest) return true
        if (priorityTerminalCommitted && options.priorityPublication) return true
        const rollbackSnapshot = options.priorityPublication?.rollback
        const rollbackPublication = rollbackSnapshot ? options.priorityPublication : undefined
        const rollbackMessages = targetMessages ?? options.body.messages ?? []
        const rollbackMappingKey = rollbackSnapshot?.previousAssignment
          && rollbackSnapshot.previousAssignment.mappingKey !== rollbackSnapshot.key
          ? rollbackSnapshot.previousAssignment.mappingKey
          : undefined
        const rollbackClaudeSessionId =
          rollbackSnapshot
          && rollbackPublication
          && rollbackMappingKey !== undefined
          && capturedPriorityRollbackTranscript !== undefined
          && capturedPriorityRollbackTranscript.routeKey === rollbackPublication.routeKey
          && capturedPriorityRollbackTranscript.mappingKey === rollbackMappingKey
          && capturedPriorityRollbackTranscript.mappingGeneration === rollbackSnapshot.previousAssignment?.mappingGeneration
            ? capturedPriorityRollbackTranscript.claudeSessionId
            : undefined
        const priorityExpectation: PriorityCleanupExpectation | undefined = rollbackSnapshot && rollbackPublication
          ? {
            key: rollbackSnapshot.key,
            routeKey: rollbackPublication.routeKey,
            attemptOwnerToken: rollbackPublication.attemptOwnerToken,
            publishedMappingGeneration: rollbackSnapshot.publishedMappingGeneration,
            poisonedClaudeSessionId: rollbackSnapshot.publishedClaudeSessionId,
            publishedAssignmentGeneration: rollbackSnapshot.publishedAssignmentGeneration,
            publishedTurnDigest: rollbackPublication.lastHumanTurnDigest,
            publishedTurnIssuedAt: rollbackPublication.lastHumanTurnIssuedAt,
            previousMapping: rollbackSnapshot.previousMapping,
            previousAssignment: rollbackSnapshot.previousAssignment,
            ...(rollbackClaudeSessionId !== undefined
              ? { previousRollbackClaudeSessionId: rollbackClaudeSessionId }
              : {}),
            expectedRestoredRollbackMarker: null,
          }
          : undefined
        const describePriorityMismatchSafe = async (): Promise<string> => {
          if (!rollbackSnapshot || !rollbackPublication || !priorityExpectation) {
            return "missing_priority_rollback_snapshot"
          }
          try {
            const recoveryState = await admitSessionStoreWrite(
              () => lookupPriorityRecoveryState(
                rollbackPublication.routeKey,
                rollbackSnapshot.key,
                rollbackMappingKey,
              ),
              sessionGcOptions,
            )
            const outcome = classifyPriorityCleanupState(recoveryState, priorityExpectation)
            return outcome.state === "still_blocked" ? outcome.detail : "expected_generation_mismatch"
          } catch (lookupError) {
            return formatFenceErrorDetail("store_lookup_failed", lookupError)
          }
        }
        const retryPriorityRollback = async (): Promise<SessionTurnFenceCleanupOutcome> => {
          if (priorityTerminalCommitted) return { state: "cleaned" }
          if (!rollbackSnapshot || !rollbackPublication || !priorityExpectation) {
            return { state: "still_blocked", detail: "missing_priority_rollback_snapshot" }
          }
          const restored = await admitSessionStoreWrite(
            () => recoverPrioritySessionPublicationRollback(
              targetSessionId,
              rollbackMessages,
              targetCwd,
              {
                key: rollbackSnapshot.key,
                routeKey: rollbackPublication.routeKey,
                expectedMappingGeneration: rollbackSnapshot.publishedMappingGeneration,
                expectedAssignmentGeneration: rollbackSnapshot.publishedAssignmentGeneration,
                previousMapping: rollbackSnapshot.previousMapping,
                previousAssignment: rollbackSnapshot.previousAssignment,
                attemptOwnerToken: rollbackPublication.attemptOwnerToken,
                publication: rollbackPublication,
              },
            ),
            sessionGcOptions,
          )
          if (restored) {
            requestMeta.sessionTurnLease?.markRolledBack(rollbackSnapshot.key)
            resumedMappingMayBeAdvanced = false
            await retirePublishedTargets(
              "priority_publication_rollback",
              "priority_recovery_publication_rollback",
            )
            return { state: "cleaned" }
          }
          const recoveryState = await admitSessionStoreWrite(
            () => lookupPriorityRecoveryState(
              rollbackPublication.routeKey,
              rollbackSnapshot.key,
              rollbackMappingKey,
            ),
            sessionGcOptions,
          )
          return classifyPriorityCleanupState(recoveryState, priorityExpectation)
        }
        const evictKey = targetSessionId
          ?? (targetMessages ? getConversationFingerprint(targetMessages, targetCwd) : undefined)
        const poisonedClaudeSessionId = rollbackSnapshot?.publishedClaudeSessionId ?? explicitPoisonedClaudeSessionId
        const retryEvict = async (): Promise<SessionTurnFenceCleanupOutcome> => {
          if (!evictKey) {
            return {
              state: "still_blocked",
              detail: "missing_session_key",
            }
          }
          const evicted = await admitSessionStoreWrite(
            () => evictCachedSession(targetSessionId, targetCwd, targetMessages, targetExpectedGeneration),
            sessionGcOptions,
          )
          if (evicted) {
            resumedMappingMayBeAdvanced = false
            await retirePublishedTargets(
              "mapping_evicted_after_publication",
              "recovery_mapping_evicted_after_publication",
            )
            return { state: "cleaned" }
          }
          const lookup = await inspectMappingLookup(evictKey)
          const observed = lookup.status === "found"
            ? lookup.session
            : lookup.status === "missing"
              ? lookup.existing
              : undefined
          const observedGeneration = lookup.status === "error" ? undefined : lookup.generation
          if (
            observed !== undefined
            && poisonedClaudeSessionId !== undefined
            && observed.claudeSessionId === poisonedClaudeSessionId
            && observedGeneration !== undefined
            && observedGeneration !== targetExpectedGeneration
          ) {
            const evictedObserved = await admitSessionStoreWrite(
              () => evictCachedSession(targetSessionId, targetCwd, targetMessages, observedGeneration),
              sessionGcOptions,
            )
            if (evictedObserved) {
              resumedMappingMayBeAdvanced = false
              await retirePublishedTargets(
                "mapping_evicted_after_publication",
                "recovery_mapping_evicted_after_publication",
              )
              return { state: "cleaned" }
            }
            return { state: "still_blocked", detail: "same_transcript_generation_changed" }
          }
          return classifyMappingCleanupState(lookup, targetExpectedGeneration, poisonedClaudeSessionId)
        }
        try {
          if (rollbackSnapshot && rollbackPublication) {
            const rollbackScopeKey = rollbackSnapshot.key
            const restoredGeneration = await admitSessionStoreWrite(() => rollbackPrioritySessionPublication(
              targetSessionId,
              rollbackMessages,
              targetCwd,
              rollbackPublication,
            ), sessionGcOptions)
            if (!restoredGeneration) {
              const detail = await describePriorityMismatchSafe()
              requestMeta.retainSessionTurnFence?.({
                cause: "priority_rollback_failed",
                detail,
                key: rollbackScopeKey,
                expectedGeneration: rollbackSnapshot.publishedMappingGeneration,
                retryCleanup: retryPriorityRollback,
              })
              return false
            }
            requestMeta.sessionTurnLease?.markRolledBack(rollbackScopeKey)
            resumedMappingMayBeAdvanced = false
            // The exact rollback removed this target from durable authority.
            // Retire its live lifecycle record and keep its GC pin until the
            // durable retired transition completes.
            const pending = retirePublishedTargets(
              "priority_publication_rollback",
              "priority_recovery_publication_rollback",
            )
            if (pending) {
              priorityRollbackRetirement = priorityRollbackRetirement
                ? Promise.all([priorityRollbackRetirement, pending]).then(() => undefined)
                : pending
            }
            return true
          }
          if (options.priorityPublication) {
            // Every durable resume writes an isolated managed fork. Before its
            // atomic publication, the old routed mapping remains exact and must
            // not be deleted merely to authorize a noncanonical terminal.
            return false
          }
          const evicted = await admitSessionStoreWrite(
            () => evictCachedSession(targetSessionId, targetCwd, targetMessages, targetExpectedGeneration),
            sessionGcOptions,
          )
          if (!evicted && resumedMappingMayBeAdvanced) {
            const detail = await describeMappingMismatchSafe(evictKey, targetExpectedGeneration, poisonedClaudeSessionId)
            requestMeta.retainSessionTurnFence?.({
              cause: "evict_session_failed",
              detail,
              key: evictKey,
              expectedGeneration: targetExpectedGeneration,
              retryCleanup: retryEvict,
            })
          }
          if (evicted) {
            resumedMappingMayBeAdvanced = false
            const pending = retirePublishedTargets(
              "mapping_evicted_after_publication",
              "recovery_mapping_evicted_after_publication",
            )
            if (pending) {
              priorityRollbackRetirement = priorityRollbackRetirement
                ? Promise.all([priorityRollbackRetirement, pending]).then(() => undefined)
                : pending
            }
          }
          return evicted
        } catch (error) {
          const detail = classifyFenceError(error)
          if (rollbackSnapshot && rollbackPublication) {
            requestMeta.retainSessionTurnFence?.({
              cause: "priority_rollback_exception",
              detail,
              key: rollbackSnapshot.key,
              expectedGeneration: rollbackSnapshot.publishedMappingGeneration,
              retryCleanup: retryPriorityRollback,
            })
            throw wrapFencedCleanupError(error, detail)
          } else if (resumedMappingMayBeAdvanced) {
            requestMeta.retainSessionTurnFence?.({
              cause: "evict_session_exception",
              detail,
              key: evictKey,
              expectedGeneration: targetExpectedGeneration,
              retryCleanup: retryEvict,
            })
            throw wrapFencedCleanupError(error, detail)
          }
          throw error
        }
      }
      const evictSession = (
        targetSessionId: Parameters<typeof evictCachedSession>[0],
        targetCwd?: Parameters<typeof evictCachedSession>[1],
        targetMessages?: Parameters<typeof evictCachedSession>[2],
        targetExpectedGeneration?: Parameters<typeof evictCachedSession>[3],
        poisonedClaudeSessionId?: string,
      ): Promise<boolean> =>
        inDurableOrder(() => evictSessionNow(
          targetSessionId,
          targetCwd,
          targetMessages,
          targetExpectedGeneration,
          poisonedClaudeSessionId,
        ))

      let managedForkTarget: TranscriptLocator | undefined
      let managedForkSource: TranscriptLocator | undefined
      let managedForkCommitted = false
      let managedForkPublished = false
      const uncertainPublications = new Set<string>()
      const publishPinnedTranscript = <T extends boolean | string>(
        locator: Parameters<typeof publishTranscript>[0],
        callback: () => T | Promise<T>,
        publicationOptions?: Parameters<typeof publishTranscript>[2],
        cleanupTarget?: {
          readonly key: string | undefined
          readonly cwd: string | undefined
          readonly messages: Array<{ role: string; content: any }>
          readonly expectedGeneration: StoredSessionGeneration | undefined
          readonly previousSessionId?: string
        },
      ): Promise<T> => inDurableOrder(async () => {
        const prePublicationGeneration = cleanupTarget?.expectedGeneration
        const cleanupKey = cleanupTarget?.key
          ?? (cleanupTarget?.messages
            ? getConversationFingerprint(cleanupTarget.messages, cleanupTarget.cwd)
            : undefined)
        const priorityPub = options.priorityPublication
        const preRollback = priorityPub?.rollback
        const preAssignmentGen = priorityPub?.expectedAssignmentGeneration
        let prePriorityState = priorityPub && cleanupKey
          ? lookupPriorityRecoveryState(
            priorityPub.routeKey,
            cleanupKey,
            preRollback?.previousAssignment?.mappingKey,
          )
          : undefined
        if (
          priorityPub
          && cleanupKey
          && prePriorityState?.status === "ok"
          && prePriorityState.rollbackMapping === undefined
          && prePriorityState.assignment.status === "found"
          && prePriorityState.assignment.assignment.mappingKey !== cleanupKey
        ) {
          prePriorityState = lookupPriorityRecoveryState(
            priorityPub.routeKey,
            cleanupKey,
            prePriorityState.assignment.assignment.mappingKey,
          )
        }
        const preSnapshotValid = prePriorityState?.status === "ok"
          && prePriorityState.mapping.status !== "error"
          && prePriorityState.assignment.status !== "error"
          && prePriorityState.rollbackMapping?.status !== "error"
        const preMapping = preRollback
          ? preRollback.previousMapping
          : prePriorityState?.status === "ok"
            ? (prePriorityState.mapping.status === "found"
              ? prePriorityState.mapping.session
              : prePriorityState.mapping.status === "missing"
                ? prePriorityState.mapping.existing ?? null
                : null)
            : null
        const preAssignment = preRollback
          ? preRollback.previousAssignment
          : prePriorityState?.status === "ok" && prePriorityState.assignment.status === "found"
            ? prePriorityState.assignment.assignment
            : null
        const preRollbackMarker = preRollback
          ? null
          : prePriorityState?.status === "ok"
            ? prePriorityState.rollbackMarker
            : null
        const rollbackMappingKey = preAssignment && preAssignment.mappingKey !== cleanupKey
          ? preAssignment.mappingKey
          : undefined
        const preRollbackClaudeSessionId = prePriorityState?.status === "ok"
          && rollbackMappingKey !== undefined
          && prePriorityState.rollbackMapping?.status === "found"
          && prePriorityState.rollbackMapping.generation !== undefined
          && prePriorityState.rollbackMapping.generation === preAssignment?.mappingGeneration
          ? prePriorityState.rollbackMapping.session.claudeSessionId
          : undefined
        const capturedRollbackClaudeSessionId =
          priorityPub
          && rollbackMappingKey !== undefined
          && capturedPriorityRollbackTranscript !== undefined
          && capturedPriorityRollbackTranscript.routeKey === priorityPub.routeKey
          && capturedPriorityRollbackTranscript.mappingKey === rollbackMappingKey
          && capturedPriorityRollbackTranscript.mappingGeneration === preAssignment?.mappingGeneration
            ? capturedPriorityRollbackTranscript.claudeSessionId
            : undefined
        const effectivePreRollbackClaudeSessionId =
          capturedRollbackClaudeSessionId ?? preRollbackClaudeSessionId
        try {
          const published = await publishTranscript(locator, callback, publicationOptions)
          if (
            published
            && priorityPub
            && rollbackMappingKey !== undefined
            && effectivePreRollbackClaudeSessionId !== undefined
            && preAssignment?.mappingGeneration !== undefined
            && capturedPriorityRollbackTranscript === undefined
          ) {
            capturedPriorityRollbackTranscript = {
              routeKey: priorityPub.routeKey,
              mappingKey: rollbackMappingKey,
              mappingGeneration: preAssignment.mappingGeneration,
              claudeSessionId: effectivePreRollbackClaudeSessionId,
            }
          }
          return published
        } catch (error) {
          if (error instanceof BookkeepingCommitUncertainError) {
            const uncertainDetail = formatFenceErrorDetail("publication_commit_uncertain", error)
            uncertainPublications.add(getTranscriptResourceKey(locator))
            const retryUncertainPublication = async (): Promise<SessionTurnFenceCleanupOutcome> => {
              if (!cleanupKey) {
                return {
                  state: "still_blocked",
                  detail: "missing_session_key",
                }
              }
              if (priorityPub) {
                if (!preSnapshotValid) {
                  return { state: "still_blocked", detail: "priority_recovery_incomplete" }
                }
                const expectation: PriorityCleanupExpectation = {
                  key: cleanupKey,
                  routeKey: priorityPub.routeKey,
                  attemptOwnerToken: priorityPub.attemptOwnerToken,
                  publishedMappingGeneration: prePublicationGeneration,
                  poisonedClaudeSessionId: locator.sessionId,
                  publishedTurnDigest: priorityPub.lastHumanTurnDigest,
                  publishedTurnIssuedAt: priorityPub.lastHumanTurnIssuedAt,
                  previousMapping: preMapping,
                  previousAssignment: preAssignment,
                  ...(effectivePreRollbackClaudeSessionId !== undefined
                    ? { previousRollbackClaudeSessionId: effectivePreRollbackClaudeSessionId }
                    : {}),
                  expectedRestoredRollbackMarker: preRollbackMarker,
                }
                let current = await admitSessionStoreWrite(
                  () => lookupPriorityRecoveryState(priorityPub.routeKey, cleanupKey, rollbackMappingKey),
                  sessionGcOptions,
                )
                if (current.status !== "ok") {
                  return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", current.error) }
                }
                if (current.mapping.status === "error") {
                  return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", current.mapping.error) }
                }
                if (current.assignment.status === "error") {
                  return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", current.assignment.error) }
                }
                if (current.rollbackMapping?.status === "error") {
                  return { state: "still_blocked", detail: formatFenceErrorDetail("store_lookup_failed", current.rollbackMapping.error) }
                }
                const observedMapping = current.mapping.status === "found"
                  ? current.mapping.session
                  : current.mapping.existing
                const mappingMatchesPublished = observedMapping !== undefined
                  && observedMapping.claudeSessionId === locator.sessionId
                  && (
                    current.mapping.generation !== prePublicationGeneration
                    || preMapping?.claudeSessionId !== locator.sessionId
                  )
                const assignmentMatchesPublished = current.assignment.status === "found"
                  && current.assignment.generation !== preAssignmentGen
                  && current.assignment.assignment.mappingKey === cleanupKey
                  && current.assignment.assignment.lastHumanTurnDigest === priorityPub.lastHumanTurnDigest
                  && current.assignment.assignment.lastHumanTurnIssuedAt === priorityPub.lastHumanTurnIssuedAt
                const matchesPriorChainedPublication = preRollback !== undefined
                  && current.mapping.generation === preRollback.publishedMappingGeneration
                  && current.assignment.status === "found"
                  && current.assignment.generation === preRollback.publishedAssignmentGeneration
                if ((mappingMatchesPublished && assignmentMatchesPublished) || matchesPriorChainedPublication) {
                  const mappingGen = current.mapping.generation
                  const assignmentGen = current.assignment.status === "found"
                    ? current.assignment.generation
                    : undefined
                  if (mappingGen !== undefined && assignmentGen !== undefined) {
                    const restored = await admitSessionStoreWrite(
                      () => recoverPrioritySessionPublicationRollback(
                        cleanupTarget?.key,
                        cleanupTarget?.messages ?? [],
                        cleanupTarget?.cwd,
                        {
                          key: cleanupKey,
                          routeKey: priorityPub.routeKey,
                          expectedMappingGeneration: mappingGen,
                          expectedAssignmentGeneration: assignmentGen,
                          previousMapping: preMapping,
                          previousAssignment: preAssignment,
                          attemptOwnerToken: priorityPub.attemptOwnerToken,
                          publication: priorityPub,
                        },
                      ),
                      sessionGcOptions,
                    )
                    if (restored) {
                      requestMeta.sessionTurnLease?.markRolledBack(cleanupKey)
                      resumedMappingMayBeAdvanced = false
                      return { state: "cleaned" }
                    }
                    const refreshed = await admitSessionStoreWrite(
                      () => lookupPriorityRecoveryState(priorityPub.routeKey, cleanupKey, rollbackMappingKey),
                      sessionGcOptions,
                    )
                    return classifyPriorityCleanupState(refreshed, {
                      ...expectation,
                      publishedMappingGeneration: mappingGen,
                      publishedAssignmentGeneration: assignmentGen,
                    })
                  }
                }
                if (current.assignment.attempt?.ownerToken === priorityPub.attemptOwnerToken) {
                  const blocked = await admitSessionStoreWrite(
                    () => blockPriorityAttempt(priorityPub.routeKey, priorityPub.attemptOwnerToken),
                    sessionGcOptions,
                  )
                  if (!blocked) {
                    return { state: "still_blocked", detail: "priority_attempt_pending" }
                  }
                  current = await admitSessionStoreWrite(
                    () => lookupPriorityRecoveryState(priorityPub.routeKey, cleanupKey, rollbackMappingKey),
                    sessionGcOptions,
                  )
                }
                return classifyPriorityCleanupState(current, expectation)
              }
              const evicted = await admitSessionStoreWrite(
                () => evictCachedSession(
                  cleanupTarget?.key,
                  cleanupTarget?.cwd,
                  cleanupTarget?.messages,
                  prePublicationGeneration,
                ),
                sessionGcOptions,
              )
              if (evicted) {
                resumedMappingMayBeAdvanced = false
                return { state: "cleaned" }
              }
              const lookup = await inspectMappingLookup(cleanupKey)
              const observed = lookup.status === "found"
                ? lookup.session
                : lookup.status === "missing"
                  ? lookup.existing
                  : undefined
              const observedGeneration = lookup.status === "error" ? undefined : lookup.generation
              const matchesPoisonedTranscript = observed !== undefined
                && (
                  observed.claudeSessionId === locator.sessionId
                  || (
                    cleanupTarget?.previousSessionId !== undefined
                    && observed.claudeSessionId === cleanupTarget.previousSessionId
                  )
                )
              if (matchesPoisonedTranscript && observedGeneration !== undefined) {
                if (observedGeneration !== prePublicationGeneration) {
                  const evictedPublished = await admitSessionStoreWrite(
                    () => evictCachedSession(
                      cleanupTarget?.key,
                      cleanupTarget?.cwd,
                      cleanupTarget?.messages,
                      observedGeneration,
                    ),
                    sessionGcOptions,
                  )
                  if (evictedPublished) {
                    resumedMappingMayBeAdvanced = false
                    return { state: "cleaned" }
                  }
                  return { state: "still_blocked", detail: "same_transcript_generation_changed" }
                }
                return { state: "still_blocked", detail: "mapping_still_present" }
              }
              return classifyMappingCleanupState(lookup, prePublicationGeneration, locator.sessionId)
            }
            requestMeta.retainSessionTurnFence?.({
              cause: "publication_commit_uncertain",
              detail: uncertainDetail,
              key: cleanupKey,
              expectedGeneration: prePublicationGeneration,
              retryCleanup: retryUncertainPublication,
            })
            // Uncertain durable authority is also a no-replay barrier, even when
            // only keepalives reached the client before the publication fault.
            if (options.priorityAttemptExposure) {
              options.priorityAttemptExposure.committed = true
              options.priorityAttemptExposure.reason ??= "publication_commit_uncertain"
            }
            throw wrapFencedCleanupError(error, uncertainDetail)
          }
          throw error
        }
      })
      let managedForkAbandoned = false
      let managedForkAbandonment: Promise<void> | undefined
      let managedForkSuperseded = false
      // A fresh transcript uses the caller-selected SDK sessionId as its
      // identity. Returned event IDs are advisory for this supported SDK path;
      // resumed forks remain strict because they must prove fork identity.
      let managedFreshTarget = false
      let unexpectedManagedForkTarget: TranscriptLocator | undefined
      let releaseManagedForkPins: (() => void) | undefined

      const releaseManagedPins = (): void => {
        releaseManagedForkPins?.()
        releaseManagedForkPins = undefined
      }

      const abandonManagedFork = (reason: string): Promise<void> => {
        if (managedForkTarget && uncertainPublications.has(getTranscriptResourceKey(managedForkTarget))) {
          releaseManagedPins()
          return Promise.resolve()
        }
        if (managedForkAbandonment) return managedForkAbandonment
        const pending = (async (): Promise<void> => {
          if (unexpectedManagedForkTarget) {
            const unexpected = unexpectedManagedForkTarget
            unexpectedManagedForkTarget = undefined
            await registerLiveTranscript(unexpected, sessionGcOptions)
              .then((exact) => abandonFork(exact, sessionGcOptions))
              .catch((error) => {
                claudeLog("session.unexpected_fork_track_failed", {
                  reason,
                  sessionId: unexpected.sessionId,
                  error: error instanceof Error ? error.message : String(error),
                })
              })
          }
          if (!managedForkTarget || managedForkPublished || managedForkAbandoned) {
            if (managedForkPublished || !managedForkTarget) releaseManagedPins()
            return
          }
          managedForkAbandoned = true
          await abandonFork(managedForkTarget, sessionGcOptions).catch((error) => {
            const message = error instanceof Error ? error.message : String(error)
            claudeLog("session.fork_abandon_failed", { reason, error: message })
          })
          releaseManagedPins()
          void sweepSessionGc()
        })()
        managedForkAbandonment = pending
        return pending
      }


      const commitManagedFork = async (): Promise<void> => {
        if (!managedForkTarget || managedForkSuperseded || managedForkCommitted) return
        // SQL publication promotes the resource with its mapping in the same COMMIT.
        if (bookkeepingHandle) return
        // Promote under the lifecycle lock before publishing the mapping. A
        // crash here leaves an unpinned live resource that reconciliation can
        // retire; the reverse order could expose a mapping to a deleted target.
        await commitFork(managedForkTarget, admissionLifecycleOptions)
        managedForkCommitted = true
      }

      // Terminal publication only records where the NEXT turn resumes; this
      // turn's answer already exists. A lifecycle lock error is raised before
      // its transaction runs, so the durable mapping is still the pre-turn one
      // and would resume a transcript without this answer. Invalidating it
      // degrades the next turn to a replay instead of failing an answered turn
      // - and every other turn queued behind the same lock - with a 503 the
      // client can only answer by regenerating the whole turn. A durable
      // priority attempt cannot finalize without its atomic publication, so it
      // still fails closed. So does SQLite bookkeeping: there the invalidation
      // needs the same database write lock and lifecycle queue that just
      // refused the publication, and a failed invalidation of a resumed mapping
      // keeps the session turn fence, which would block every retry of the
      // conversation. Failing closed leaves the 503 retryable.
      const deferTerminalPublication = async (
        error: unknown,
        mode: string,
        invalidateMapping: () => Promise<boolean>,
      ): Promise<boolean> => {
        if (
          !(error instanceof SessionLifecycleLockError)
          || bookkeepingHandle
          || options.priorityPublication
        ) return false
        if (!await invalidateMapping()) return false
        claudeLog("session.publication_deferred", { mode, error: error.message })
        const deferred = `${requestMeta.requestId} session.publication_deferred mode=${mode} reason=${error.constructor.name}; answer delivered, next turn replays`
        plog(`[PROXY] ${deferred}`)
        diagnosticLog.session(deferred, requestMeta.requestId)
        return true
      }

      const assertPriorityPublicationReady = (): void => {
        if (options.priorityPublication && !options.priorityPublication.rollback) {
          throw new Error("Durable priority attempt reached terminal without atomic publication")
        }
      }

      const finalizePriorityPublication = (): Promise<void> => inDurableOrder(async () => {
        assertPriorityPublicationReady()
        const publication = options.priorityPublication
        if (!publication) return
        if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
          throw new Error("Durable priority attempt was revoked before terminal finalization")
        }
        if (!await admitSessionStoreWrite(() => {
          assertDurableWritesAllowed()
          return finalizePrioritySessionPublication(publication, assertDurableWritesAllowed)
        }, admissionLifecycleOptions)) {
          // Publication is not terminal authority until its exact attempt claim
          // and rollback marker are removed together. Withhold terminal bytes.
          throw new Error("Durable priority attempt changed before terminal finalization")
        }
        // From this terminal boundary onward, body cancellation may discard
        // queued bytes but must never revoke already-authoritative state.
        priorityTerminalCommitted = true
      })

      // The outer catch runs outside the profile's scope but still has to
      // answer 429/503, and a Retry-After derived from this account's own
      // observed reset beats a constant (#901). Stays undefined when the
      // failure fired before the profile resolved.
      let resolvedProfileId: string | undefined

      // Hoisted for the same reason: the outer catch records a telemetry row,
      // but `profile`/`model` are block-scoped inside the try. Without these,
      // a priority-routing failover files its refusal row with no profileId,
      // so the row cannot say WHICH account refused — and since #825 stopped
      // forking requestId per attempt, profileId is what distinguishes the
      // attempts. Assigned as soon as each value is known; still undefined
      // when the request fails before that point (early validation), which is
      // exactly when the row genuinely has nothing to report. See #829.
      let attemptedModel: string | undefined
      let attemptedRequestModel: string | undefined

      // Set by dispatchPriority on each internal hop. Hoisted for the same
      // reason as the adapter: a hop that fails records from the catch block,
      // and it is precisely the failed hops that a route chain is made of.
      const routeAttempt = requestMeta.routeAttempt
      const routeGroupId = routeAttempt === undefined ? undefined : requestMeta.requestId
      // Which account to blame, for the outer catch's two consumers: the
      // refusal bookkeeping and the telemetry row. Seeded from the forced pin
      // rather than left null until resolveProfile, because a hop that fails
      // EARLY is still a hop that refused - unattributed, it books no refusal
      // at all and renders as a chain of "default ✗ -> default ✗", which
      // defeats the point of both. Upgraded to the resolved id below.
      let attributedProfileId = options.forcedProfileId || c.req.header("x-meridian-profile") || undefined
      // Captured rather than re-read in the catch: the mode is already resolved
      // once per request below, and both consumers there want the mode that was
      // in effect WHEN the request ran, not whatever /settings holds by the time
      // it failed.
      let attributedRoutingMode: RoutingMode | undefined
      try {
        const unknownPin = options.forcedProfileId
          ? undefined
          : unknownPinnedProfile(
            c.req.header("x-meridian-profile"),
            getEffectiveProfiles(finalConfig.profiles),
            (id) => chatGptProfiles?.resolve(id) !== undefined,
          )
        if (unknownPin !== undefined) {
          claudeLog("profile.pin_unknown", { requestId: requestMeta.requestId, profile: unknownPin })
          return unknownProfileResponse(unknownPin)
        }
        const cacheTtl = cacheTtlFromHeader(c.req.header(CACHE_TTL_HEADER))
        if (!cacheTtl.ok) {
          claudeLog("cache_ttl.invalid", { requestId: requestMeta.requestId })
          return invalidCacheTtlResponse()
        }
        const body = options.body
        // #874: `max_tokens` is required on /v1/messages and is a hard cap on
        // output, but nothing on this path ever read it. Honour it through the
        // CLI's own cap (see query.ts). Only a positive finite value counts —
        // anything else leaves the cap unset rather than inventing one, so a
        // malformed request keeps today's behaviour instead of clamping to 0.
        //
        // OPT-IN, and deliberately so. The cap counts thinking PLUS text, just
        // as the Anthropic contract says, and an agentic turn spends tokens on
        // thinking the client never sized for. Measured: a 128-token cap could
        // no longer complete a turn whose visible answer was ~15 tokens, and a
        // 16-token cap produced no text at all. Clients here send caps sized
        // for a direct answer (OpenCode sends 32000), so enforcing it by
        // default would change behaviour for every existing caller to fix a
        // conformance gap only some of them care about. Off unless asked for;
        // when asked for, it is exact.
        const rawMaxTokens = Number(body?.max_tokens)
        const clientMaxOutputTokens = envBool("ENFORCE_MAX_TOKENS")
          && Number.isFinite(rawMaxTokens) && rawMaxTokens > 0
          ? Math.floor(rawMaxTokens)
          : undefined
        const idleRequestKey = idleStallRequestKey(body)
        const markPriorityAttemptExposure = (reason: string): void => {
          const exposure = options.priorityAttemptExposure
          if (!exposure || exposure.committed) return
          exposure.committed = true
          exposure.reason = reason
        }
        const observePriorityAttemptMessage = (message: any): void => {
          // SDK error assistants describe a refusal, not content delivered to the
          // client. They must not prevent failover before any real exposure.
          if (message?.type === "assistant" && !message.error && Array.isArray(message.message?.content) && message.message.content.length > 0) {
            markPriorityAttemptExposure("assistant_content")
            return
          }
          if (message?.type === "stream_event") {
            const type = message.event?.type
            if (type === "message_start" || type === "content_block_start" || type === "content_block_delta") {
              markPriorityAttemptExposure("stream_content")
              return
            }
          }
          if (message?.type === "result" && message.structured_output !== undefined) {
            markPriorityAttemptExposure("structured_output")
          }
        }

        // Validate required fields
        if (!Array.isArray(body.messages)) {
          return c.json(
            { type: "error", error: { type: "invalid_request_error", message: "messages: Field required" } },
            400
          )
        }
        // Empty messages array would crash sdkUuidMap allocation downstream
        // (`new Array(-1)` throws RangeError) and is invalid per the Anthropic
        // API spec ("messages must contain at least one message"). Reject
        // explicitly with a clear error rather than letting the request fail
        // with a cryptic 500. See issue #450.
        if (body.messages.length === 0) {
          return c.json(
            { type: "error", error: { type: "invalid_request_error", message: "messages: Cannot be empty — at least one message is required" } },
            400
          )
        }
        // Keep request-scoped client metadata available to the model, but do
        // not persist it as durable conversation ancestry.
        const lineageMessages = adapter.canonicalizeMessagesForLineage?.(body.messages)
          ?? body.messages
        // Where the reply sits in the client's next request, which is where its
        // SDK message UUID is recorded: after the messages the conversation
        // keeps. A trailing turn sent for this request only is gone by then.
        const replyPosition = lineageMessages.length

        // Native Anthropic server tools (web_search_*, web_fetch_*) can't run
        // through the Max/SDK path — fail fast with an actionable message
        // instead of silently bouncing an unrunnable tool back to the agent.
        // See #488 (opencode-websearch) / #481 (Cherry Studio).
        const serverTools = detectServerTools(body.tools)
        if (serverTools.length > 0) {
          return c.json(
            { type: "error", error: { type: "invalid_request_error", message: serverToolErrorMessage(serverTools) } },
            400
          )
        }

        const parsedOutputFormat = parseOutputFormat(body.output_config, body.tools)
        if (!parsedOutputFormat.ok) {
          return c.json(
            { type: "error", error: { type: "invalid_request_error", message: parsedOutputFormat.message } },
            400
          )
        }
        const outputFormat = parsedOutputFormat.value

        // Resolve profile: header > sticky (routing="sticky" only) > active >
        // default > first configured. Sticky routing (#383) assigns each
        // client session to a profile via rendezvous hashing so multi-account
        // setups keep per-account prompt caches warm; the conversation's root
        // session key is the assignment key, so a session and its
        // subagent/fork requests land on one account even when a subagent
        // carries a session key of its own.
        const routingMode = getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing"))
        attributedRoutingMode = routingMode
        // Priority mode (opt-in): unpinned requests are dispatched across the
        if (isPoolRouting(routingMode) && !options.forcedProfileId && !c.req.header("x-meridian-profile")) {
          const effectivePool = getEffectiveProfiles(finalConfig.profiles)
          if (effectivePool.length > 1) {
            const { order: configuredOrder, unknown: notClaude } = resolvePriorityOrder(effectivePool.map(p => p.id), priorityProfileOrderSetting())
            // The saved order lists ChatGPT seats as well; those are not typos.
            const unknown = notClaude.filter(id => !chatGptProfiles?.resolve(id))
            if (unknown.length > 0) claudeLog("priority.unknown_order_ids", { unknown })
            // With everyone logged out nobody is passed over: the login error
            // is then the answer the client needs.
            const loggedOut = await loggedOutProfiles(configuredOrder)
            if (loggedOut.size === configuredOrder.length) loggedOut.clear()
            const signedIn = configuredOrder.filter(id => !loggedOut.has(id))
            const reserveHolds = currentWeeklyReserveHolds(configuredOrder)
            const routable = signedIn.filter(id => !reserveHolds.has(id))
            const allReserveHeld = routable.length === 0
            // A per-model weekly bench skips a profile only for requests of
            // that model; profile-wide marks skip it for every request.
            const modelFamily = claudeModelFamily(typeof body.model === "string" ? body.model : "sonnet")
            const benched = (id: string) => priorityExhaustion.isExhausted(id, modelFamily)
            const extraUsagePolicy = getClaudeExtraUsagePolicy(process.env.MERIDIAN_CLAUDE_EXTRA_USAGE ?? getSetting("claudeExtraUsage"))
            const extraUsage = orderForExtraUsage(
              allReserveHeld ? signedIn : routable,
              extraUsagePolicy,
              profileDrawsExtraUsage,
              id => !benched(id),
            )
            logExtraUsageLastResort(extraUsage.lastResort)
            const order = extraUsage.order
            const assignmentCwd = adapter.extractClientWorkingDirectory?.(body)
              ?? adapter.extractWorkingDirectory(body)
            // The durable route below stays on the request's own key: it is
            // atomically coupled to that key's session mapping. Only the
            // process-local assignment follows the conversation's root, so a
            // subagent keyed apart from its parent stays on the parent's
            // account (AgentIdentity.getRootSessionId).
            const adapterSessionId = adapter.getSessionId(c, body)
            const rootSessionId = rootSessionIdOf(adapter, c, body)
            const sessionKey = getPriorityAssignmentKey(
              rootSessionId,
              lineageMessages,
              assignmentCwd,
            )
            const preferred = order[0]
            if (preferred !== undefined) {
              const trustedTurn = requestMeta.routingTurnIdentity
              let promotionTurn = trustedTurn
              let publicationTurn: PriorityDispatchOptions["publicationTurn"]
              const failbackPolicy = getPriorityFailbackPolicy(
                process.env.MERIDIAN_PRIORITY_FAILBACK ?? getSetting("priorityFailback"),
              )
              let durableRoute: PriorityDispatchOptions["durableRoute"]
              let assignment: PriorityAssignment | undefined
              let routeMappingIsCurrent = false
              if (adapterSessionId) {
                // Adapter namespacing prevents an unrelated client family from
                // retaining or adopting an OpenCode route with a colliding ID.
                const routeKey = `${adapter.name}:${adapterSessionId}`
                const routeResult = lookupPriorityAssignmentResult(routeKey)
                if (routeResult.status === "error") {
                  return c.json({
                    type: "error",
                    error: { type: "overloaded_error", message: "Durable priority routing state is unavailable" },
                  }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
                }
                if (routeResult.status === "found") {
                  durableRoute = { routeKey, expectedGeneration: routeResult.generation }
                  assignment = {
                    profileId: routeResult.assignment.profileId,
                    requestId: routeResult.assignment.lastHumanTurnDigest,
                  }
                  // Existing signed metadata is retention-only authority. It
                  // may refresh this exact route atomically, but promotionTurn
                  // below remains the sole permission to move profiles.
                  publicationTurn = {
                    turnId: routeResult.assignment.lastHumanTurnDigest,
                    issuedAt: routeResult.assignment.lastHumanTurnIssuedAt,
                  }
                  if (trustedTurn) {
                    const sameHumanTurn = trustedTurn.turnId === routeResult.assignment.lastHumanTurnDigest
                    const strictlyNewer = trustedTurn.issuedAt > routeResult.assignment.lastHumanTurnIssuedAt
                    if (sameHumanTurn) {
                      publicationTurn = {
                        turnId: trustedTurn.turnId,
                        issuedAt: Math.max(trustedTurn.issuedAt, routeResult.assignment.lastHumanTurnIssuedAt),
                      }
                    } else if (strictlyNewer) {
                      publicationTurn = trustedTurn
                    } else {
                      // A valid but older/equal changed token is a replay or an
                      // ambiguous same-second turn. Retain and republish the
                      // current route, but never let it trigger failback.
                      promotionTurn = undefined
                      claudeLog("priority.attestation_replay_withheld", {
                        routeKey,
                        issuedAt: trustedTurn.issuedAt,
                        highWater: routeResult.assignment.lastHumanTurnIssuedAt,
                      })
                    }
                  }
                  const mapped = lookupSharedSessionResult(routeResult.assignment.mappingKey)
                  if (mapped.status === "error") {
                    return c.json({
                      type: "error",
                      error: { type: "overloaded_error", message: "Durable priority session state is unavailable" },
                    }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
                  }
                  routeMappingIsCurrent = mapped.status === "found"
                    && mapped.generation === routeResult.assignment.mappingGeneration
                  if (!routeMappingIsCurrent) {
                    // Never resume an unproved mapping generation. Only a fresh,
                    // trusted human-turn proof may atomically repair authority;
                    // unsigned/internal work retains the route and fails closed.
                    if (!promotionTurn) {
                      return c.json({
                        type: "error",
                        error: { type: "overloaded_error", message: "Durable priority session state is unavailable" },
                      }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
                    }
                    durableRoute = { ...durableRoute, forceFreshReplay: true }
                  }
                } else if (routeResult.attempt && !trustedTurn) {
                  // An absent route can still carry a durable uncertain-attempt
                  // blocker. Missing/invalid identity cannot bypass it.
                  return c.json({
                    type: "error",
                    error: { type: "overloaded_error", message: "Durable priority attempt state is unavailable" },
                  }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
                } else if (trustedTurn) {
                  durableRoute = { routeKey, expectedGeneration: routeResult.generation }
                  publicationTurn = trustedTurn
                } else if (sessionKey) {
                  // A process-local assignment preserves legacy/keyless affinity
                  // but can never create durable promotion authority. A restart
                  // empties it; the account holding the conversation's most
                  // recently used mapping stands in (see profiles-routing spec,
                  // *A restart keeps a running conversation on its account*).
                  assignment = priorityAssignments.get(sessionKey)
                  if (!assignment) {
                    const lastUsed = new Map<string, number>()
                    for (const id of configuredOrder) {
                      for (const sessionId of new Set([rootSessionId ?? adapterSessionId, adapterSessionId])) {
                        const mapped = lookupSharedSessionResult(mappingKeyOn(id, sessionId))
                        if (mapped.status === "error") {
                          return c.json({
                            type: "error",
                            error: { type: "overloaded_error", message: "Durable priority session state is unavailable" },
                          }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
                        }
                        if (mapped.status === "found") {
                          lastUsed.set(id, Math.max(lastUsed.get(id) ?? 0, mapped.session.lastUsedAt))
                        }
                      }
                    }
                    const restored = lastMappedProfile(configuredOrder, id => lastUsed.get(id))
                    if (restored !== undefined) {
                      assignment = { profileId: restored, requestId: undefined }
                      claudeLog("priority.assignment_restored", {
                        routeKey, sessionKey, profileId: restored, lastUsedAt: lastUsed.get(restored),
                      })
                    }
                  }
                }
              } else if (sessionKey) {
                assignment = priorityAssignments.get(sessionKey)
              }

              const shouldPromote = assignment !== undefined
                && durableRoute !== undefined
                && routeMappingIsCurrent
                && assignment.profileId !== preferred
                && order.includes(assignment.profileId)
                && !benched(assignment.profileId)
                && !benched(preferred)
                && shouldPromotePriorityAssignment({
                  policy: failbackPolicy,
                  assignment,
                  requestId: promotionTurn?.turnId,
                  requestKind: promotionTurn?.kind,
                })
              const assignedProfile = assignment?.profileId
              const assignmentIsHealthy = assignedProfile !== undefined
                && order.includes(assignedProfile)
                && !benched(assignedProfile)
                && !extraUsage.lastResort.has(assignedProfile)
              const retainOnlyProfile = durableRoute && !promotionTurn
                ? assignedProfile
                : undefined
              if (retainOnlyProfile !== undefined && !configuredOrder.includes(retainOnlyProfile)) {
                return c.json({
                  type: "error",
                  error: { type: "overloaded_error", message: "Durable priority routing state is unavailable" },
                }, 503, TRANSIENT_RETRY_AFTER_HEADERS)
              }
              if (allReserveHeld && retainOnlyProfile === undefined) {
                const reopenings = [...reserveHolds.values()]
                  .map(h => h.until)
                  .filter((t): t is number => typeof t === "number")
                const retryAfter = retryAfterSeconds({
                  status: 429,
                  resetAtMs: reopenings.length > 0 ? Math.min(...reopenings) : null,
                })
                return c.json({
                  type: "error",
                  error: { type: "rate_limit_error", message: "Every profile is holding its weekly reserve" },
                  ...retryAfterBodyFields(retryAfter),
                }, 429, retryAfterHeaders(retryAfter))
              }
              if (extraUsage.refused && retainOnlyProfile === undefined) {
                const retryAfter = retryAfterSeconds({ status: 429, resetAtMs: earliestPlanReset(configuredOrder, Date.now()) })
                return c.json({
                  type: "error",
                  error: { type: "rate_limit_error", message: "Every profile's plan usage is spent and Extra Usage is off for this instance" },
                  ...retryAfterBodyFields(retryAfter),
                }, 429, retryAfterHeaders(retryAfter))
              }
              const unavailable = (id: string) => benched(id) || reserveHolds.has(id) || extraUsage.lastResort.has(id) || loggedOut.has(id)
              let candidates: string[]
              if (routingMode === ACTIVE_PRIORITY) {
                const activeId = resolveProfile(finalConfig.profiles, finalConfig.defaultProfile).id
                candidates = retainOnlyProfile
                  ? [retainOnlyProfile]
                  : [
                      ...chooseActivePriorityCandidates(activeId, order, unavailable, assignedProfile)
                        .filter(id => !reserveHolds.has(id) && !extraUsage.lastResort.has(id) && !loggedOut.has(id)),
                      ...order.filter(id => extraUsage.lastResort.has(id) && !benched(id)),
                    ]
                if (candidates.length === 0) candidates = [order[0]!]
              } else {
                const pick = choosePriorityProfile(order, benched)
                const first = retainOnlyProfile
                  ?? (shouldPromote
                    ? preferred
                    : assignmentIsHealthy
                      ? assignedProfile
                      : pick?.id ?? preferred)
                // Unsigned, hidden, replayed, or malformed work may resume only
                // the retained route. It cannot create a cross-profile transcript
                // that the durable route has no authenticated authority to adopt.
                candidates = retainOnlyProfile
                  ? [retainOnlyProfile]
                  : [first, ...order.filter(id => id !== first && !benched(id))]
              }
              return dispatchPriority({
                context: c,
                body,
                requestMeta,
                candidateIds: candidates,
                sessionKey,
                wantsStream: body.stream === true,
                currentProfileId: assignedProfile,
                turnWatchdogSignal: options.turnWatchdogSignal,
                requestAbortLink: options.requestAbortLink,
                publicationTurn,
                claimTurn: trustedTurn,
                durableRoute,
                routing: routingMode,
                modelFamily,
              })
            }
          }
        }

        const profile = resolveProfile(
          finalConfig.profiles,
          finalConfig.defaultProfile,
          options.forcedProfileId || c.req.header("x-meridian-profile") || undefined,
          routingMode === "sticky"
            ? { routingMode, stickySessionKey: rootSessionIdOf(adapter, c, body) }
            : undefined
        )
        // Also identifies failure telemetry; priority retries resolve each account here.
        resolvedProfileId = profile.id
        attributedProfileId = profile.id

        // Attribution for /telemetry: how this account was chosen. One header
        // read, one flag and a pure call — the chain itself is assembled on
        // the read path, never here.
        const routeKind = classifyRouteKind({
          pinnedProfileHeader: c.req.header("x-meridian-profile"),
          priorityHop: routeAttempt !== undefined,
          routingMode,
        })

        const authStatus = await getInstanceAuthStatus(
          profile.id !== "default" ? profile.id : undefined,
          Object.keys(profile.env).length > 0 ? profile.env : undefined
        )
        // Opaque tag clients can send to distinguish concurrent request flows
        // from the same conversation (e.g., pylon's main chat vs. memory-extract fork vs. subagent).
        // Logged for observability; fork-*/subagent-* values also skip fingerprint cache (see below).
        // Examples: "main", "fork-memory-extract", "subagent-scout".
        const requestSource = c.req.header("x-meridian-source")?.slice(0, 64) || undefined
        // NOTE: OpenCode-specific legacy fallback. Older integrations sent
        // this header even when another adapter was selected; preserve that
        // behavior while adapters migrate to the normalized extension point.
        // Polytoken never consumes it: the client owns agent orchestration,
        // and an unrelated OpenCode header must not flip native traffic into
        // subagent handling (cache isolation, fingerprint skips).
        const declaredAgentMode =
          adapter.getAgentMode?.(c, body)
          ?? (adapter.baseName === "polytoken" || adapter.name === "polytoken"
            ? undefined
            : c.req.header("x-opencode-agent-mode"))
          ?? null
        // A generic subagent source and an adapter-specific mode declaration
        // describe the same semantic fact. Treat either as authoritative so a
        // client cannot accidentally get cache isolation without the base model
        // tier (or the base tier without safe headerless cache isolation).
        const isSubagentRequest =
          declaredAgentMode === "subagent" || requestSource?.startsWith("subagent-") === true
        const agentMode = isSubagentRequest ? "subagent" : declaredAgentMode
        const requestedModel = typeof body.model === "string" ? body.model : "sonnet"
        // A rate-limit bench on [1m] is scoped to the session that earned it
        // (#901), so model mapping needs the conversation identity. Resolved
        // here rather than reusing `agentSessionId` below because that one is
        // read after the transform pipeline: recording and reading a bench must
        // agree, and this is the value both sides see. Undefined for clients
        // with no session identity — those fall back to the profile-wide bench,
        // exactly as before.
        const benchSessionKey = adapter.getSessionId(c, body) || undefined
        const benchParentSessionKey = adapter.getExtendedContextBenchParentSessionId?.(c, body) || undefined
        let model = mapModelToClaudeModel(requestedModel, authStatus?.subscriptionType, agentMode, profile.id, benchSessionKey, benchParentSessionKey)
        // Error telemetry names the initially resolved model for this account
        // attempt. Later context fallbacks do not rewrite that identity.
        attemptedModel = model
        attemptedRequestModel = typeof body.model === "string" ? body.model : undefined
        // Explicitly versioned ids override their tier's canonical pin for
        // this request (spread last in query.ts env, so they also beat
        // operator env) — a proxy must never substitute models. Bare aliases
        // keep the canonical pins. See explicitModelPin for the rules.
        // An auxiliary replay carries a 5-minute breakpoint of its own
        // (layoutReplayBlocks). The API rejects a longer-lived breakpoint
        // after a shorter one, and the CLI may choose 1h for its own, so pin
        // the CLI to 5 minutes for these requests. The pin is decided before
        // the lineage and also covers an auxiliary fork: a fork over a warm
        // conversation reads its cache, and the tail only it writes, which no
        // later turn of the conversation reads, is written at the cheaper
        // 5-minute rate. A fork over a cold conversation drops it (forkCold
        // below). Other requests may also opt in to the same pin with
        // x-meridian-cache-ttl.
        const cacheTtlEnv = requestMeta.auxiliaryRequest ? { FORCE_PROMPT_CACHING_5M: "1" } : cacheTtl.env
        const requestEnvOverrides = cacheTtlEnv
          ? { ...explicitModelPin(requestedModel), ...cacheTtlEnv }
          : explicitModelPin(requestedModel)
        // A cold side-call fork resumes without the 5-minute pin (forkCold).
        let envOverrides = requestEnvOverrides
        // workingDirectory = SDK subprocess cwd (must exist on the proxy host).
        // clientWorkingDirectory = the client's local path (may not exist here);
        // used for per-project fingerprint bucketing and a system-prompt hint.
        // Adapters that support remote clients expose this independently of the
        // SDK cwd so an operator workdir override cannot erase it.
        //
        // Issue #381 — when meridian runs on a remote host and the client is
        // on another machine, the claimed cwd may not exist locally; the SDK
        // would otherwise fail with a misleading "binary not found" error.
        // resolveSdkWorkingDirectory falls back to process.cwd() in that case.
        const extractedClientWorkingDirectory = adapter.extractClientWorkingDirectory?.(body)
        const cwdResolution = resolveSdkWorkingDirectory({
          envOverride: process.env.MERIDIAN_WORKDIR ?? process.env.CLAUDE_PROXY_WORKDIR,
          // Adapters that hand back an SDK-safe path win. Otherwise fall back to
          // the CLIENT's path (claude-code deliberately returns undefined above
          // so the subprocess never chdirs into a layout that may not exist
          // here). resolveSdkWorkingDirectory validates existence, so this is
          // only adopted when the directory is genuinely present on the proxy
          // host; a remote client still falls back to process.cwd() as in #381.
          //
          // Without this the SDK chdirs to the proxy's own directory and its
          // env block advertises that path, so the model composes absolute
          // paths against the wrong tree and writes land on the proxy host
          // while reporting success (#744). Adopting the client's path when it
          // exists removes the contradiction at the source rather than relying
          // on the cwd note to argue the model out of it.
          adapterCwd: adapter.extractWorkingDirectory(body) ?? extractedClientWorkingDirectory,
          fallback: process.cwd(),
        })
        const workingDirectory = cwdResolution.workingDirectory
        if (cwdResolution.fellBack) {
          claudeLog("cwd_fallback", {
            claimed: cwdResolution.claimedWorkingDirectory,
            usedInstead: workingDirectory,
          })
        }
        const clientWorkingDirectory = extractedClientWorkingDirectory || cwdResolution.claimedWorkingDirectory
        // The may-differ flag is a property of the adapter's clients, not of
        // whether a cwd happened to be extracted: a bare request from a
        // may-differ client (per-task pi sessions send no system prompt) needs
        // the distinction asserted most. Gating it on extraction left those
        // requests with nothing countering the SDK's own environment lines.
        const clientEnvironmentMayDifferFromProxy = adapter.clientEnvironmentMayDifferFromProxy === true
        // Prompt-facing client cwd. When a may-differ adapter extracted
        // nothing, do NOT relabel the proxy's fallback directory as the
        // client's — buildCwdNote would assert the proxy's checkout as the
        // client's workspace. Undefined there lets it emit the no-cwd
        // counter-note instead. The fingerprint bucketing above keeps the
        // legacy value; only the prompt assertion changes.
        const promptClientWorkingDirectory = extractedClientWorkingDirectory
          || (clientEnvironmentMayDifferFromProxy ? undefined : cwdResolution.claimedWorkingDirectory)

        // Strip env vars that would cause the SDK subprocess to loop back through
        // the proxy instead of using its native Claude Max auth. Also strip vars
        // that cause unwanted SDK plugin/feature loading or expose Claude-Code-
        // host-only tools that downstream agents (OpenCode, Crush, Droid, etc.)
        // cannot execute.
        const {
          // Strips infinite loop / wrong-auth conditions:
          ANTHROPIC_API_KEY: _dropApiKey,
          ANTHROPIC_BASE_URL: _dropBaseUrl,
          ANTHROPIC_AUTH_TOKEN: _dropAuthToken,
          // Strips unwanted SDK plugin/feature loading:
          CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS,
          // Strips Claude-Code-only tools that other agents can't execute.
          // CLAUDE_CODE_USE_POWERSHELL_TOOL=1 makes the SDK register a
          // `PowerShell` tool the model can call. OpenCode (and other clients)
          // expose `bash` instead and reject `PowerShell` as an unavailable
          // tool. Setting it to "0" doesn't help — the var has to be removed
          // entirely. See issue #441.
          CLAUDE_CODE_USE_POWERSHELL_TOOL: _dropUsePowershell,
          ...cleanEnv
        } = process.env

        // Pin ANTHROPIC_DEFAULT_{TYPE}_MODEL before the inherited env. The
        // Claude Agent SDK resolves the "sonnet"/"opus"/"haiku" aliases
        // (emitted by mapModelToClaudeModel) via these env vars; when unset
        // it falls back to its own bundled defaults, which lag real
        // availability and caused #419 (opus-* requests silently answering
        // as sonnet-4). Spread order: modelDefaults first, then cleanEnv,
        // so user-provided ANTHROPIC_DEFAULT_* values still win.
        const sdkModelDefaults = resolveSdkModelDefaults()

        // Overlay profile-specific env vars (e.g. CLAUDE_CONFIG_DIR for multi-account)
        const profileEnv = { ...sdkModelDefaults, ...cleanEnv, ...profile.env }
        // The Sonnet the SDK will actually serve (query.ts spreads the explicit
        // pin last). Plain `sonnet` on Sonnet 5+ has a native 1M window, so the
        // replay budget must not assume 200k from the alias alone (#1212).
        const resolvedOpusModel = envOverrides?.ANTHROPIC_DEFAULT_OPUS_MODEL ?? profileEnv.ANTHROPIC_DEFAULT_OPUS_MODEL
        const resolvedSonnetModel = envOverrides?.ANTHROPIC_DEFAULT_SONNET_MODEL ?? profileEnv.ANTHROPIC_DEFAULT_SONNET_MODEL
        const resolvedHaikuModel = () => model === "haiku"
          ? envOverrides?.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? profileEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL
          : undefined
        const disable1mContext = (envOverrides?.CLAUDE_CODE_DISABLE_1M_CONTEXT ?? profileEnv.CLAUDE_CODE_DISABLE_1M_CONTEXT) === "1"
        let extendedContextDowngraded = false
        const profileCredentialStore = credentialStoreForProfile(profile)

        // Drops transport metadata some clients pass through `system`.
        let systemContext = extractSystemText(body.system)

        // Run the transform pipeline — adapter transforms populate SDK configuration.
        // INVARIANT (#476): behavior keyed by adapter name — transforms, plugin
        // scoping, and agent-specific branches — resolves via the BASE name so
        // existing transforms and ecosystem plugins keep applying to adapter
        // instances. Only features and telemetry labels use the instance name.
        const adapterBase = adapter.baseName ?? adapter.name
        const adapterTransforms = getAdapterTransforms(adapterBase)
        const pipeline = buildPipeline(adapterTransforms, pluginTransforms)
        // A plugin's modifiable history must not alias the raw client ancestry.
        const hookMessages = pluginTransforms.some(transform => transform.onRequest
          && (!transform.adapters || transform.adapters.includes(adapterBase)))
          ? structuredClone(body.messages)
          : body.messages
        const pipelineCtx = runTransformHook(pipeline, "onRequest", createRequestContext({
          adapter: adapterBase,
          body,
          headers: c.req.raw.headers,
          model,
          messages: hookMessages,
          systemContext,
          tools: body.tools,
          stream: body.stream ?? false,
          workingDirectory,
        }), adapterBase)
        const executionHistory = inspectExecutionHistory(body.messages, pipelineCtx.messages)
        if (!executionHistory.ok) {
          return c.json({ type: "error", error: { type: "invalid_request_error", message: "messages: Plugin history must contain at least one message with role and content" } }, 400)
        }
        const executionMessages = executionHistory.messages

        // Allow transform pipeline to override streaming preference (e.g. LiteLLM requires non-streaming)
        const stream = pipelineCtx.prefersStreaming !== undefined ? pipelineCtx.prefersStreaming : (body.stream ?? false)
        requestMeta.inflight?.setStream(stream === true)

        // --- SDK parameter passthrough ---
        // Extract effort, thinking, taskBudget, and native structured output
        // from standard Anthropic API fields.
        // Header overrides take precedence over body values.
        // NOTE: Polytoken-specific. x-opencode-* headers are OpenCode's legacy
        // control channel; a Polytoken request carrying unrelated OpenCode
        // headers (a shared gateway, a recording proxy) must not have its
        // effort/thinking/task-budget silently overridden by them. Standard
        // Anthropic body fields still apply.
        const isPolytokenBase = adapterBase === "polytoken"
        const effortHeader = isPolytokenBase ? undefined : c.req.header("x-opencode-effort")
        const thinkingHeader = isPolytokenBase ? undefined : c.req.header("x-opencode-thinking")
        const taskBudgetHeader = isPolytokenBase ? undefined : c.req.header("x-opencode-task-budget")
        // NOTE: anthropic-beta header filtering is delegated to `filterBetasForProfile`.
        // Default policy (`allow-safe`) strips only betas known to trigger Extra-Usage
        // billing (see BILLABLE_BETA_PREFIXES_ON_MAX in betas.ts). Free betas like
        // prompt-caching, context-1m, fine-grained-tool-streaming, and
        // interleaved-thinking pass through so the SDK's caching and 1M context
        // continue to work — blanket stripping caused ~3x TTFB and ~3x token
        // consumption on long conversations.
        //
        // Operators can override the policy at runtime via the MERIDIAN_BETA_POLICY
        // env var: `strip-all` restores the pre-fix behaviour (kill switch),
        // `allow-all` forwards everything unconditionally.
        // See: https://github.com/rynfar/meridian/issues/278
        const rawBetaHeader = c.req.header("anthropic-beta")
        const betaFilter = filterBetasForProfile(rawBetaHeader, profile.type, getBetaPolicyFromEnv())
        if (betaFilter.stripped.length > 0) {
          plog(`[PROXY] ${requestMeta.requestId} stripped anthropic-beta(s) for Max profile: ${betaFilter.stripped.join(", ")}`)
        }

        // Effort can arrive as a header, the Anthropic `effort` field, the
        // standard OpenAI `reasoning_effort`, or an Anthropic-style
        // `output_config.effort`. normalizeEffort gates the value to Claude's
        // vocabulary so an unknown level (e.g. OpenAI's "minimal") falls back to
        // the model default instead of erroring at the SDK boundary.
        let effort = normalizeEffort(
          effortHeader
          || body.effort
          || body.reasoning_effort
          || body.output_config?.effort
        )
        if (!effort && Array.isArray(body.messages)) {
          for (let i = body.messages.length - 1; i >= 0; i--) {
            const m = body.messages[i]
            if (m?.role === "system") {
              const cfg = (m as any).output_config ?? (m as any).outputConfig
              if (cfg?.effort) {
                effort = normalizeEffort(cfg.effort)
                if (effort) break
              }
            }
          }
        }
        let thinking: QueryContext['thinking'] | undefined = body.thinking || undefined
        if (thinkingHeader !== undefined) {
          try {
            thinking = JSON.parse(thinkingHeader) as QueryContext["thinking"]
          } catch (e) {
            plog(`[PROXY] ${requestMeta.requestId} ignoring malformed x-opencode-thinking header: ${e instanceof Error ? e.message : String(e)}`)
          }
        }
        // SDK feature toggles — resolved once per request for use in thinking
        // defaults, settingSources, and buildQueryOptions below.
        const { getFeaturesForAdapter, getExplicitThinking } = require("./sdkFeatures") as typeof import("./sdkFeatures")
        // Instances (#476): base-resolved features with instance overrides.
        const adapterFeatures = { ...getFeaturesForAdapter(adapterBase), ...(adapter.instanceFeatures ?? {}) }
        const sdkFeatures = {
          ...adapterFeatures,
          ...(adapterBase === "opencode"
            ? getOpenCodeSourceFeatureOverrides(requestSource, adapterFeatures.clientSystemPrompt !== false)
            : {}),
        }
        const transcriptConfigDir = resolveQueryConfigDir(
          profileEnv,
          sdkFeatures.sharedMemory,
          workingDirectory,
        )
        const configuredRetentionDays = resolveTranscriptRetention(transcriptConfigDir).days
        const transcriptRetentionDays = configuredRetentionDays > 0
          && !(await protectPinsBeforeCleanup(transcriptConfigDir, configuredRetentionDays))
          ? 0
          : configuredRetentionDays
        const transcriptLocator = (sessionId: string): TranscriptLocator => ({
          sessionId,
          configDir: transcriptConfigDir,
          projectDir: workingDirectory,
        })
        const managedSdkAttemptLocators = (): TranscriptLocator[] => {
          // An auxiliary fork runs beside the conversation's own turn, which
          // holds the writer lease on the same source. The fork only reads the
          // source (the SDK copies it into the target), so it leases its target
          // alone; this process's GC pin (prepareManagedFork) keeps the source.
          const locators = [
            requestMeta.auxiliaryRequest ? undefined : managedForkSource,
            managedForkTarget,
          ].filter((locator): locator is TranscriptLocator => locator !== undefined)
          return [...new Map(
            locators.map((locator) => [getTranscriptResourceKey(locator), locator]),
          ).values()]
        }

        const publicationTranscriptLocator = (sessionId: string): TranscriptLocator => {
          if (managedForkTarget?.sessionId === sessionId) return managedForkTarget
          if (managedForkSource?.sessionId === sessionId) return managedForkSource
          return transcriptLocator(sessionId)
        }

      const validateManagedForkResult = (returnedSessionId: string | undefined): void => {
        if ((!managedForkTarget || managedForkSuperseded) && resumeSessionId) {
          if (returnedSessionId === resumeSessionId) return
          if (returnedSessionId) {
            unexpectedManagedForkTarget = transcriptLocator(returnedSessionId)
          }
          throw new Error(
            `Resumed SDK session returned ${returnedSessionId || "no session ID"}; expected ${resumeSessionId}`,
          )
        }
        if (!managedForkTarget || managedForkSuperseded) return
        // The supported fresh-session path does not require the SDK to echo an
        // ID on every event, but any ID it does echo must agree with the
        // caller-selected target. Contradiction means the physical transcript
        // may exist under another identity and must fail closed.
        if (managedFreshTarget && returnedSessionId === undefined) return
        if (returnedSessionId !== managedForkTarget.sessionId) {
          if (returnedSessionId && returnedSessionId !== managedForkSource?.sessionId) {
            unexpectedManagedForkTarget = {
              sessionId: returnedSessionId,
              configDir: managedForkTarget.configDir,
              ...(managedForkTarget.projectDir ? { projectDir: managedForkTarget.projectDir } : {}),
            }
          }
          throw new Error(
            `Managed SDK fork returned ${returnedSessionId || "no session ID"}; expected ${managedForkTarget.sessionId}`,
          )
        }
      }


        // NOTE: Zed-specific. Its OpenAI provider emits "none" when the
        // person switches thinking off in the agent panel.
        if (adapterBase === "zed" && body.reasoning_effort === "none") {
          thinking = { type: "disabled" }
          effort = undefined
        }
        if (!effort && thinking?.type !== "disabled" && sdkFeatures.defaultEffort) {
          effort = normalizeEffort(sdkFeatures.defaultEffort)
          if (effort) plog(`[PROXY] ${requestMeta.requestId} effort=${effort} applied from per-adapter default`)
        }
        // Resolve thinking against the per-adapter setting.
        //
        // An *explicitly* configured "disabled" is authoritative: it overrides
        // any client-supplied thinking (body.thinking / x-opencode-thinking) and
        // drops effort, since effort only tunes thinking depth. This mirrors the
        // beta-stripped hard-disable below. We check the raw setting (not the
        // merged value) because the default is also "disabled" — and that default
        // must stay a no-op so clients can still request thinking per-request.
        // "adaptive"/"enabled" act as a default only when the client sent nothing.
        if ((adapter.instanceFeatures?.thinking ?? getExplicitThinking(adapterBase)) === "disabled") {
          thinking = { type: "disabled" }
          effort = undefined
          plog(`[PROXY] ${requestMeta.requestId} thinking disabled (per-adapter setting)`)
        } else if (!thinking) {
          if (sdkFeatures.thinking === "adaptive") thinking = { type: "adaptive" }
          else if (sdkFeatures.thinking === "enabled") thinking = { type: "enabled" }
        }
        // When the thinking beta is stripped (e.g. strip-all policy), disable thinking
        // at the SDK level to prevent thinking blocks from being generated in the
        // session state. Without this, resumed sessions contain thinking blocks that
        // the API rejects when the thinking beta header is absent.
        const thinkingBetaStripped = betaFilter.stripped.some(b => b.startsWith("interleaved-thinking"))
        if (thinkingBetaStripped) {
          thinking = { type: "disabled" }
          // effort only tunes thinking depth and reaches the SDK independently
          // (query.ts), so it can re-trigger reasoning even with thinking
          // disabled — drop it too, keeping thinking blocks out of session state.
          effort = undefined
          if (betaFilter.stripped.length > 0) {
            plog(`[PROXY] ${requestMeta.requestId} thinking disabled (thinking beta stripped by ${getBetaPolicyFromEnv()} policy)`)
          }
        }
        // Thinking Passthrough forwards the blocks, so default them to readable.
        thinking = passthroughThinking(thinking, sdkFeatures.thinkingPassthrough)
        const resolvedThinkingModel = model === "opus" || model === "opus[1m]"
          ? resolvedOpusModel
          : model === "sonnet" || model === "sonnet[1m]"
            ? resolvedSonnetModel
            : resolvedHaikuModel()
        const thinkingError = thinkingCompatibilityError(resolvedThinkingModel, thinking)
        if (thinkingError) {
          if (options.priorityAttemptExposure) options.priorityAttemptExposure.rejectedBeforeSdk = true
          return c.json({ type: "error", error: { type: "invalid_request_error", message: thinkingError } }, 400)
        }
        const requestedDisplay = thinking && thinking.type !== "disabled" ? thinking.display : undefined
        if (requestedDisplay !== undefined && !isCliThinkingDisplay(requestedDisplay)) {
          plog(`[PROXY] ${requestMeta.requestId} thinking display ${JSON.stringify(requestedDisplay)} dropped (not accepted by the bundled Claude Code CLI)`)
        }
        const parsedBudget = taskBudgetHeader ? Number.parseInt(taskBudgetHeader, 10) : NaN
        const taskBudget = Number.isFinite(parsedBudget)
          ? { total: parsedBudget }
          : body.task_budget ? { total: body.task_budget.total ?? body.task_budget } : undefined
        const betas = betaFilter.forwarded

        // Session resume: look up cached Claude SDK session and classify mutation
        const agentSessionId = adapter.getSessionId(c, body)
        // NOTE: agent-specific (opencode). A plugin-less OpenCode client cannot
        // have its internal title/summary agents told apart from the user's
        // conversation, and that exposure is otherwise silent — the startup
        // warning is gated on an OpenCode config file existing. Once per
        // session; the helper owns the bookkeeping.
        // The same fact the warning reports also decides whether this request
        // can be held to the strict one-turn-per-session-key rule (#1024).
        const pluginlessOpenCode = isPluginlessOpenCodeRequest({
          userAgent: c.req.header("user-agent"),
          agentModeHeader: c.req.header("x-opencode-agent-mode"),
        })
        const pluginlessWarning = notePluginlessOpenCodeRequest({
          userAgent: c.req.header("user-agent"),
          agentModeHeader: c.req.header("x-opencode-agent-mode"),
          sessionId: agentSessionId,
        })
        const pluginlessPiWarning = notePluginlessPiRequest({
          adapterName: adapterBase,
          sessionId: agentSessionId,
        })
        const missingPiScrubWarning = adapterBase === "pi"
          ? noteMissingPiScrubRequest(loadedPlugins.some(plugin => plugin.name === "pi-scrub" && plugin.status === "active"))
          : undefined
        for (const warning of [pluginlessWarning, pluginlessPiWarning, missingPiScrubWarning]) {
          if (!warning) continue
          plog(`[PROXY] ${requestMeta.requestId} ${warning}`)
          diagnosticLog.log({
            level: "warn",
            category: "session",
            message: `${requestMeta.requestId} ${warning}`,
            requestId: requestMeta.requestId,
          })
        }
        // Scope session keys by profile to isolate resume state across accounts.
        // For agents with session IDs (OpenCode): prefix the key.
        // For agents without (Pi): pass profile-scoped workingDirectory to fingerprint lookup.
        const profileSessionId = profile.id !== "default" && agentSessionId
          ? `${profile.id}:${agentSessionId}` : agentSessionId
        // The turn lease is keyed by the raw client session id (the profile
        // isn't resolved yet when it's acquired, and under priority routing it
        // can differ per attempt), but "did this session advance" is only
        // meaningful within one profile's cache scope — so commits and the
        // conflict check below both carry profileSessionId.
        const commitSessionTurn = (committedSdkSessionId: string | undefined) => {
          if (profileSessionId) {
            requestMeta.sessionTurnLease?.markCommitted(profileSessionId)
            // Tool inheritance belongs to the successfully published branch.
            // Failed side calls must not replace the main turn's tool set, and
            // an empty fresh branch must not inherit or retain another's tools.
            if (passthrough && committedSdkSessionId) {
              sessionToolCache.set(profileSessionId, { sdkSessionId: committedSdkSessionId, tools: sharedToolList(requestTools) })
            }
          }
        }
        // Use the client-local CWD for fingerprint bucketing so that two
        // independent client projects don't collide on the same first-user-
        // message hash even when they share an SDK cwd on the proxy host.
        const profileScopedCwd = profile.id !== "default"
          ? `${clientWorkingDirectory}::profile=${profile.id}` : clientWorkingDirectory
        // Clients that run concurrent sub-request flows in the same conversation
        // (e.g. pylon's memory-extract fork or subagent children) share the same
        // (firstUserMessage, cwd) fingerprint as the parent — so meridian's
        // fingerprint cache conflates them and bounces the parent through
        // continuous undo/modified-continuation/diverged reclassifications as
        // each flow writes different message hashes to the shared key.
        //
        // When x-meridian-source marks a request as an independent fork or
        // either supported signal marks it as a subagent, skip fingerprint
        // lookup (no reclassification) and skip the write at end of turn (no
        // cache pollution). The main conversation keeps its cache entry intact.
        //
        // Clients that declare neither an independent source nor a subagent
        // mode retain the normal fingerprint-cache behavior.
        // Client-driven passthrough loop: the last message is a tool_result,
        // i.e. the client executed a forwarded tool and is sending the result
        // back to continue its own loop. These requests are self-contained
        // (each carries the full growing conversation), so they need no session
        // resume — and, being headerless, they would otherwise all collide on
        // the same (firstUserMessage, cwd) fingerprint when a workflow engine
        // runs several loops concurrently, causing one run to resume another
        // run's Claude session and corrupt the conversation (premature
        // end_turn, dropped tool calls). Treat them as independent: no
        // fingerprint resume, no cache write. Header-keyed sessions (OpenCode's
        // x-opencode-session, LiteLLM's x-litellm-session-id) never reach the
        // fingerprint path, so they are unaffected.
        const lastMessage = Array.isArray(body.messages) ? body.messages[body.messages.length - 1] : undefined
        let toolResultContent = Array.isArray(lastMessage?.content) &&
          lastMessage.content.some((block: { type?: unknown } | null) => block?.type === "tool_result")
          ? lastMessage.content
          : undefined
        // NOTE: Pi may append a reminder or queue user text after a client tool result.
        if (!toolResultContent && adapterBase === "pi" && !agentSessionId && Array.isArray(body.messages)) {
          // A Pi result turn may queue user text or append a system reminder.
          // Stop at the newest assistant turn so an older result cannot make
          // an unrelated fresh request inherit this turn's recovery grant.
          for (let index = body.messages.length - 1; index >= 0; index--) {
            const message = body.messages[index]
            if (message?.role === "assistant") break
            if (message?.role === "user" && Array.isArray(message.content) &&
              message.content.some((block: { type?: unknown } | null) => block?.type === "tool_result")) {
              toolResultContent = message.content
              break
            }
          }
        }
        const lastIsToolResult = Boolean(toolResultContent)
        // NOTE: Claude Code owns its tool loop but also expects Meridian to
        // resume the backing SDK session. Older clients may omit metadata, so
        // preserve fingerprint resume instead of treating their tool results
        // as unrelated headerless workflow requests.
        //
        // The exemption follows the CLIENT, not the adapter. Behind a gateway
        // the LiteLLM heuristic claims the request first, so a Claude Code
        // session arrived on the passthrough adapter and lost the exemption —
        // and LiteLLM does not forward `x-litellm-session-id` upstream on the
        // `anthropic/` provider route, so it had no session key either. Every
        // tool round of the whole agentic loop then took this bypass (#820),
        // measured at 35k-56k cache-write tokens per turn against 46-53 on a
        // direct connection. `isClaudeCodeClient` restores the parity: same
        // fingerprint keying a direct Claude Code request already gets, with
        // adapter selection untouched.
        const ownsToolLoopWithResume = adapterBase === "claude-code" || isClaudeCodeClient(c)
        const isClientDrivenLoop = !ownsToolLoopWithResume && !agentSessionId && lastIsToolResult
        const packedChat = c.req.header("x-meridian-internal-hop") === internalHopToken
          && c.req.header(packedChatHeader) === "1"
        const durableMappingKey = profileSessionId
          || (packedChat ? undefined : getConversationFingerprint(lineageMessages, profileScopedCwd))
        // NOTE: A headerless Pi tool round must stay independent of the fingerprint's
        // SDK checkpoint: concurrent loops can share its first user message.
        // The refused tool-use ID keys only a one-shot tool-schema grant, so
        // sibling loops with distinct tool-use IDs cannot overwrite one another.
        const anonymousRecoveryKey = (toolId: string): string | undefined =>
          adapterBase === "pi" && !agentSessionId && durableMappingKey && toolId &&
          !isSubagentRequest && !requestSource?.startsWith("fork-")
            ? `pi-recovery:${durableMappingKey}:${toolId}`
            : undefined
        // The fork/subagent independence guard protects HEADERLESS flows from
        // colliding on the shared (firstUserMessage, cwd) fingerprint. Adapter
        // mode and generic source declarations share the subagent behavior. An
        // explicit session key can't collide — distinct flows carry distinct
        // keys — so keyed requests resume normally even when marked as a
        // fork/subagent source. Without this, pylon's long-lived subagent
        // workers fresh-replayed every turn: prompt-cache hits decayed to the
        // static-prefix floor and turn latency grew with conversation length.
        //
        // A request with no session key and no derivable fingerprint (image-only
        // and otherwise text-free bodies) has no stable cache identity either,
        // and runs fresh rather than manufacturing a generation for an empty key.
        //
        // An adapter-declared auxiliary request is the one keyed request that
        // is independent anyway: it carries the conversation's key without
        // being a turn of it (see AgentIdentity.isAuxiliaryRequest).
        //
        // One decision, one reported cause: deriving the flag from the cause is
        // what keeps the log honest. #820 was a log full of `lineage=new` whose
        // only explanation lived in this file, and a label computed separately
        // from the decision would drift away from it.
        const independentCause = independentRequestCause({
          hasSessionKey: Boolean(agentSessionId),
          forkSource: Boolean(requestSource?.startsWith("fork-")),
          isSubagent: isSubagentRequest,
          clientDrivenLoop: isClientDrivenLoop,
          packedChat,
          hasDurableKey: Boolean(durableMappingKey),
          isAuxiliary: requestMeta.auxiliaryRequest === true,
        })
        const isIndependentSession = independentCause !== undefined
        // Once per process: the operator cannot see this in success metrics.
        if (independentCause === "headerless-tool-result") warnHeaderlessToolLoopOnce(adapter.name)
        const durableMappingAtTurn = durableMappingKey
          ? lookupSharedSessionResult(durableMappingKey)
          : { status: "missing" as const }
        if (durableMappingAtTurn.status === "error") {
          throw new Error(`Shared session store is unavailable: ${durableMappingAtTurn.error.message}`)
        }
        const mappingGenerationAtTurn = durableMappingAtTurn.generation
        if (durableMappingKey && !mappingGenerationAtTurn) {
          throw new Error("Shared session store did not return a durable key generation")
        }
        let mappingExpectedGeneration = mappingGenerationAtTurn
        const refreshGenerationAfterEviction = (): StoredSessionGeneration => {
          if (!durableMappingKey) throw new Error("Cannot refresh an empty durable mapping key")
          const refreshed = lookupSharedSessionResult(durableMappingKey)
          if (refreshed.status === "error") throw refreshed.error
          if (refreshed.status === "found" || !refreshed.generation) {
            throw new Error("Session mapping changed while it was being evicted")
          }
          return refreshed.generation
        }
        // A resumed turn that must replay fresh first evicts the mapping it
        // could not continue. An auxiliary fork never owned that mapping, so it
        // replays without touching it.
        const evictBeforeFreshFallback = async (fallback: string): Promise<void> => {
          if (independentCause === "auxiliary-request") return
          if (!(await evictSession(
            profileSessionId,
            profileScopedCwd,
            lineageMessages,
            mappingExpectedGeneration,
            cachedSession?.claudeSessionId,
          ))) throw new Error(`Session mapping changed before ${fallback} fallback eviction`)
          mappingExpectedGeneration = refreshGenerationAfterEviction()
        }
        // Legacy passthrough boundaries are intentionally treated as a missing
        // resumable session, but their real durable generation still fences the
        // replay that replaces them.
        const currentDurableRevision = mappingGenerationAtTurn
        const arrivalRevision = profileSessionId && requestMeta.sharedSessionRevisionsAtArrival
          ? requestMeta.sharedSessionRevisionsAtArrival[profileSessionId]
          : undefined
        // A turn this process kept after the client stopped it mid-stream (see
        // the session spec, *Interrupted turns*). Only a request that is a turn
        // of the conversation takes it; a side request sharing the key cannot.
        const interruptedClaim = !isIndependentSession && durableMappingAtTurn.status === "found"
          ? takeInterruptedTurn(durableMappingKey, mappingGenerationAtTurn, durableMappingAtTurn.session)
          : undefined
        // Marking that turn rewrote the mapping after this request arrived. That
        // is the stopped turn's own cleanup, not a competing commit, so waiting
        // it out is not a lost race.
        const advancedAcrossProcesses = arrivalRevision !== undefined
          ? arrivalRevision !== currentDurableRevision && !waitedOutOwnInterruption(arrivalRevision, interruptedClaim)
          : durableMappingAtTurn.status === "found"
        // NOTE: agent-specific (claude-code, pi, opencode, passthrough) — trailing system reminder: claude-cli's
        // mid-conversation-system feature, Oh My Pi upgrading developer-origin notes to a
        // mid-conversation `system` turn after tool results, and OpenCode 2 sending an instruction
        // update (a changed AGENTS.md, a date rollover, an MCP or skill catalog change) as a native
        // `system` update after tool results. LiteLLM tool loops can send the same tail.
        // Fresh replay already delivers the reminder as user text, so resuming only avoids
        // rewriting the whole history cache. The opencode adapter is
        // also the default for unrecognised clients: safety comes from the single echo of the
        // exact pending tool IDs plus the validated stored history prefix, not from knowing
        // the client. See allowTrailingSystemReminder.
        const trailingSystemReminderOptions = adapterBase === "claude-code" || adapterBase === "pi"
          || adapterBase === "opencode" || adapterBase === "passthrough"
          ? { allowTrailingSystemReminder: true }
          : undefined
        // Passthrough mode — resolved early so the concurrent-conflict guards
        // below can gate on passthrough status. When enabled, ALL tool execution
        // is forwarded to OpenCode instead of being handled internally.
        // Adapter can override the global passthrough env var per-agent.
        // Instance passthrough override (#476) beats the adapter transform's
        // default, which beats the global env var.
        // NOTE: Polytoken-specific. Passthrough is MANDATORY for this protocol:
        // the client owns the tool loop, so an instance passthrough:false or a
        // global MERIDIAN_PASSTHROUGH=0 would strand every tool call on the
        // proxy host. The setting is ineffective for polytoken (documented);
        // every other adapter's precedence is unchanged.
        const passthrough = adapterBase === "polytoken"
          ? true
          : adapter.instancePassthrough !== undefined
            ? adapter.instancePassthrough
            : pipelineCtx.passthrough !== undefined
              ? pipelineCtx.passthrough
              : envBool("PASSTHROUGH")
        // An auxiliary request is still independent: it never takes the turn
        // lease, publishes or invalidates the mapping. An adapter whose side
        // calls share the conversation's system prompt and tools
        // (forksAuxiliaryRequests) has it read the conversation's lineage, to
        // fork the conversation's session when the request adds nothing but
        // the turn in flight and a side prompt (auxiliaryLineage). A legacy
        // mapping without a transcript locator would need a durable write to
        // attach one first, so it replays fresh instead.
        const auxiliaryFork = independentCause === "auxiliary-request" && adapter.forksAuxiliaryRequests === true
          ? auxiliaryLineage(lookupSession(profileSessionId, lineageMessages, profileScopedCwd), lineageMessages)
          : undefined
        const forkLineage = auxiliaryFork?.lineage
        // The fork's SDK delta: what follows the stored session, without the
        // reply still streaming when the side call started. The indices come
        // from lineageMessages; a forking adapter keeps them aligned with the
        // body (see forksAuxiliaryRequests).
        const forkDelta = forkLineage?.type === "continuation"
          ? (auxiliaryFork?.inFlight
            ? [...(body.messages || []).slice(forkLineage.resumeFrom, auxiliaryFork.inFlight.from), ...(body.messages || []).slice(auxiliaryFork.inFlight.to)]
            : (body.messages || []).slice(forkLineage.resumeFrom))
          : undefined
        // Over a pending tool checkpoint the fork resumes at the tool call, as
        // the conversation's next turn does, so its delta must settle that
        // batch the way the checkpoint resume below requires.
        const forkSession = forkLineage?.type === "continuation" ? forkLineage.session : undefined
        const forkPending = forkSession?.passthroughToolCallIds
        const forkCheckpoint = forkSession?.passthroughToolCallAssistantUuid
        const forkHasCheckpoint = Boolean(forkCheckpoint || forkPending?.length)
        const forkCheckpointDelta = passthrough && forkCheckpoint && forkPending?.length && forkDelta
          ? coalesceCompleteToolResultContinuation(forkDelta, forkPending, trailingSystemReminderOptions)
          : undefined
        // A structured resume sends only user messages, so a system note
        // before the last message would be lost; a fresh replay keeps it.
        const forkLosesNote = forkDelta !== undefined && forkDelta.some((m: { content: unknown }) => hasMultimodalContent(m.content))
          && forkDelta.slice(0, -1).some((m: { role: string }) => m.role === "system")
        const forkRefusal = forkHasCheckpoint && !forkCheckpointDelta ? "checkpoint-delta"
          : forkLosesNote ? "structured-system-note"
          : undefined
        const auxiliaryResume = forkLineage?.type === "continuation" && !forkRefusal
          && forkLineage.session.currentTranscript?.sessionId === forkLineage.session.claudeSessionId
          ? forkLineage
          : undefined
        // A fork over a conversation idle past the one-hour cache tier
        // (durable lastUsedAt: its last published turn; a fork never moves it)
        // drops the 5-minute pin once it is certain to resume; see proxy-core
        // SPEC, Per-request cache lifetime.
        const forkMapping = auxiliaryResume && durableMappingAtTurn.status === "found"
          && durableMappingAtTurn.session.claudeSessionId === auxiliaryResume.session.claudeSessionId
          ? durableMappingAtTurn.session
          : undefined
        const forkCold = forkMapping !== undefined && Date.now() - forkMapping.lastUsedAt > PROMPT_CACHE_TTL_MS
        // Why a forking adapter's side call replays fresh, for the request log.
        let auxiliaryRefusal: string | undefined = auxiliaryFork && !auxiliaryResume
          ? auxiliaryFork.refusal ?? forkRefusal ?? "no-transcript-locator"
          : undefined
        // What a fork had to bridge, for the request log: a pending tool
        // checkpoint and the reply still in flight.
        const auxiliaryForkShape = auxiliaryResume
          ? [forkPending?.length ? "checkpoint" : "", auxiliaryFork?.inFlight ? "in-flight" : "", forkCold ? "cold" : ""].filter(Boolean).join("+")
          : ""
        let lineageResult: LineageResult = auxiliaryResume
          ?? (isIndependentSession
            ? { type: "diverged", reason: "independent-request" }
            : lookupSession(profileSessionId, lineageMessages, profileScopedCwd))
        // The stored mapping withholds its resume proof while it is
        // interrupted. Restore it only when this request adds nothing but user
        // content to what the session holds; otherwise the client kept output
        // the session never received, and resuming would diverge silently.
        const interruptedResolution = interruptedClaim
          ? resolveInterruptedTurn(interruptedClaim, lineageMessages)
          : undefined
        if (interruptedResolution) {
          lineageResult = interruptedResolution.lineage
          const decision = interruptedResolution.decision
          claudeLog("session.interrupted_turn_resolved", {
            resume: decision.resume,
            ...(decision.resume ? {} : { reason: decision.reason }),
          })
        }
        const interruptedResumeProof = interruptedClaim && interruptedResolution?.decision.resume
          ? interruptedClaim.restored
          : undefined
        // NOTE: agent-specific (opencode) — when OpenCode's chat.headers plugin
        // hook doesn't fire (category-dispatched or title-generation requests),
        // the request has no session header and falls through to fingerprint
        // lookup. A new 1-message session can collide with a stored N-message
        // session and be classified as "undo." Downgrade to "diverged" to
        // prevent leaking the old session's conversation history.
        if (lineageResult.type === "undo" && adapterBase === "opencode" && !agentSessionId) {
          lineageResult = { type: "diverged", reason: "missing-session-header" }
        }
        // A copy of this conversation on another account holding more of
        // this history than the one here, which would be resumed: copies are
        // kept per account and outlive a move, so the one here can be behind
        // the conversation (copyElsewhereHoldingMore). Kept under its session
        // key, or, for a client that sends none, its fingerprint, scoped to
        // each account as this account's is above. Looked for only when the
        // copy here would be resumed, so a new or replayed conversation reads
        // no other account's mapping.
        //
        // Both copies are measured against the raw client lineage, which
        // decides ownership: a copy elsewhere published from a plugin-rewritten
        // history keeps only its raw-client proof (clientLineageHash) and still
        // counts. The replay this forces runs the execution history, and its
        // publication keeps the SDK-prefix proof rules of any other replay.
        const ownCopy = durableMappingAtTurn.status === "found" ? durableMappingAtTurn.session : undefined
        const keyOn = (profileId: string): string | undefined => agentSessionId
          ? mappingKeyOn(profileId, agentSessionId)
          : getConversationFingerprint(lineageMessages, profileId !== "default" ? `${clientWorkingDirectory}::profile=${profileId}` : clientWorkingDirectory)
        const elsewhere = durableMappingKey && !isIndependentSession
          && lineageResult.type !== "diverged" && ownCopy
          ? copyElsewhereHoldingMore(
              getEffectiveProfiles(finalConfig.profiles)
                .filter(other => other.id !== profile.id)
                .flatMap(other => {
                  const key = keyOn(other.id)
                  return key ? [{ profileId: other.id, key }] : []
                }),
              lineageMessages,
              { lastUsedAt: ownCopy?.lastUsedAt ?? 0, held: messagesHeld(lineageResult, lineageMessages) },
            )
          : undefined
        // A conversation that comes back to this account after turns on
        // another finds the copy it left here: a session that ends where the
        // conversation was then. Resumed, it would be sent the turns taken
        // elsewhere as a delta, which keeps only the user's side of them, so
        // the model would answer without the replies it gave there.
        if (lineageResult.type !== "diverged" && ownCopy && elsewhere) {
          diagnosticLog.lineage(`${requestMeta.requestId} the copy of this conversation on ${profile.id} holds less of it than the one on ${elsewhere.profileId}: it took turns there since.`)
          lineageResult = { type: "diverged", reason: "moved-on-elsewhere" }
        }
        // Clients that declare a concurrent flow (a fork source or either
        // subagent signal) knowingly run parallel turns under one session key — see
        // the keyed fork/subagent note above. Serializing them is still worth
        // doing, but a reclassification is their normal cost; refusing them
        // would break flows that worked before turn coordination existed.
        //
        // An adapter can declare the same fact for its whole protocol when the
        // client has no per-flow signal to send: pi carries one session id for
        // the main turn and its side calls alike, so the loser of that race is
        // reclassified rather than refused. See runsConcurrentTurnsPerSessionKey.
        //
        // NOTE: agent-specific (opencode). An OpenCode client with no Meridian
        // plugin is in exactly pi's position and for the same reason: it runs a
        // hidden title/summary agent under the user's own session id and has no
        // header with which to say so. Holding it to the strict rule failed the
        // FIRST turn of every new session with a 400 (#1024). Degrade it to the
        // same reclassification instead — a cold replay, which the pluginless
        // warning already names as the alternative outcome — and keep warning
        // that `meridian setup` is the actual fix. A plugin-equipped client
        // sends the signal, so it keeps the strict guard.
        const protocolRunsConcurrentTurnsPerSessionKey =
          adapter.runsConcurrentTurnsPerSessionKey === true
          || pluginlessOpenCode
        const declaresPerRequestConcurrentFlow =
          requestSource?.startsWith("fork-") === true
          || isSubagentRequest
        // A synthesized key is Meridian's own inference, not a client contract.
        // The client never asked for a session and cannot "retry with a
        // distinct session ID" as the conflict message instructs, so a lost
        // race must degrade to the replay it would have done anyway rather
        // than refuse the turn.
        //
        // The marker alone is not proof: it is read off the ordinary
        // client-facing request path, so any caller could send
        // `x-meridian-synthesized-session: 1` and claim an exemption meant for
        // the gateway's own hop. Require the per-instance internal-hop token as
        // well — the same randomUUID that never leaves the process and already
        // backs the draining exemption — so the marker cannot be spoofed from
        // the wire.
        const carriesSynthesizedSessionKey =
          c.req.header("x-meridian-internal-hop") === internalHopToken
          && c.req.header(SYNTHESIZED_SESSION_HEADER) === "1"
        const declaresConcurrentFlow =
          declaresPerRequestConcurrentFlow
          || protocolRunsConcurrentTurnsPerSessionKey
          || carriesSynthesizedSessionKey
        // Exact pending tool IDs identify the batch, not the earlier history.
        // Rebinding a checkpoint must also preserve its complete stored prefix;
        // otherwise a revised user instruction would be silently discarded.
        const durableCheckpointIds = durableMappingAtTurn.status === "found"
          ? durableMappingAtTurn.session.passthroughToolCallIds
          : undefined
        // An auxiliary request carries the working session key but never
        // advances its pending tool checkpoint: a fork over it is unpublished.
        const durableCheckpointRawDelta = independentCause !== "auxiliary-request" && durableCheckpointIds?.length
          && durableMappingAtTurn.status === "found"
          && matchesStoredLineagePrefix(interruptedResumeProof ?? durableMappingAtTurn.session, lineageMessages)
          ? (body.messages || []).slice(durableMappingAtTurn.session.messageCount)
          : undefined
        const durableCheckpointContinuation = durableCheckpointRawDelta && durableCheckpointIds
          ? coalesceCompleteToolResultContinuation(
            durableCheckpointRawDelta,
            durableCheckpointIds,
            trailingSystemReminderOptions,
          )
          : undefined
        const advancesDurableCheckpoint = Boolean(durableCheckpointContinuation)
        if (
          advancesDurableCheckpoint &&
          lineageResult.type !== "continuation" &&
          lineageResult.type !== "compaction" &&
          durableMappingAtTurn.status === "found"
        ) {
          const checkpointSession = getSessionByClaudeId(durableMappingAtTurn.session.claudeSessionId)
          if (checkpointSession) {
            lineageResult = {
              type: "continuation",
              session: checkpointSession,
              resumeFrom: checkpointSession.messageCount,
            }
          }
        }
        // The account this turn holds was rewritten while it waited: it lost a
        // commit race, so the branch its body carries is no longer authoritative.
        const lostRaceWhileWaiting = Boolean(
          agentSessionId &&
          profileSessionId &&
          !isIndependentSession &&
          !advancesDurableCheckpoint &&
          (requestMeta.sessionTurnLease?.advancedWhileWaiting(profileSessionId) || advancedAcrossProcesses) &&
          lineageResult.type !== "continuation" &&
          lineageResult.type !== "compaction"
        )
        if (lostRaceWhileWaiting && !declaresConcurrentFlow &&
          !(passthrough && lineageResult.type === "diverged" && lineageResult.reason === "modified-history")) {
          const reason = lineageResult.type === "diverged" ? lineageResult.reason : lineageResult.type
          const message = "This session advanced while the request was waiting. Retry with the latest conversation history or use a distinct session ID."
          claudeLog("session.concurrent_conflict", {
            reason,
            sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
          })
          diagnosticLog.session(
            `${requestMeta.requestId} session.concurrent_conflict reason=${reason} wait=${requestMeta.sessionQueueWaitMs}ms`,
            requestMeta.requestId,
          )
          // Every other terminal path records; this one must too, or the single
          // event operators most need to count — how often concurrency actually
          // refuses a turn — is invisible in /telemetry, SQLite and Prometheus.
          // The error tag is deliberately more specific than the wire type so a
          // conflict can be separated from ordinary request-validation errors.
          const conflictTotalMs = Date.now() - requestStartAt
          const conflictQueueWaitMs = totalQueueWaitMs(requestMeta)
          telemetryStore.record({
            requestId: requestMeta.requestId,
            timestamp: Date.now(),
            adapter: adapter.name,
            model,
            requestModel: requestedModel,
            mode: stream ? "stream" : "non-stream",
            isResume: false,
            isPassthrough: envBool("PASSTHROUGH"),
            hasDeferredTools: undefined,
            deferredToolCount: undefined,
            toolCount: body.tools?.length ?? 0,
            lineageType: lineageResult.type,
            messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
            sdkSessionId: undefined,
            status: 400,
            queueWaitMs: conflictQueueWaitMs,
            sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
            sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
            proxyOverheadMs: Math.max(0, conflictTotalMs - conflictQueueWaitMs),
            ttfbMs: null,
            // The turn is refused before any SDK query is spawned.
            upstreamDurationMs: 0,
            totalDurationMs: conflictTotalMs,
            contentBlocks: 0,
            textEvents: 0,
            error: "session_turn_conflict",
            profileId: profile.id,
          })
          return new Response(
            JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }),
            {
              // Keep the public response within the Anthropic-compatible
              // Messages API contract. The diagnostic event above retains the
              // more specific reason for operators.
              status: 400,
              headers: { "Content-Type": "application/json" },
            },
          )
        }
        // Admitting a protocol-declared flow is not the same as trusting its
        // lineage. A loser holding a prefix of the committed history reads as an
        // undo, and honouring that would rewind the session that just committed
        // to serve a turn which merely arrived late. Pi's title generation is
        // exactly that shape. Replay its own body instead. A per-request fork
        // or subagent signal keeps its lineage: those callers name their own
        // session boundary, so an undo from them is deliberate.
        //
        // A synthesized key is Pi's shape reached a different way: the client
        // sent no session at all and Meridian inferred one, so an undo against
        // it is likewise an accident of arrival order rather than a boundary the
        // client named. It is admitted as a concurrent flow above (no 400), so
        // it must be reclassified here too — otherwise it degrades to the undo
        // this guard exists to prevent.
        if (
          lostRaceWhileWaiting &&
          !declaresPerRequestConcurrentFlow &&
          (protocolRunsConcurrentTurnsPerSessionKey || carriesSynthesizedSessionKey) &&
          lineageResult.type === "undo"
        ) {
          lineageResult = { type: "diverged", reason: "concurrent-race" }
        }
        if (options.forceFreshPriorityReplay) {
          if (!options.priorityPublication || !agentSessionId || !durableMappingKey) {
            throw new Error("Fresh priority replay requires trusted keyed durable publication")
          }
          // A cross-profile transition replays the complete request into a
          // pre-journaled fresh target. The old mapping remains authoritative
          // until the atomic route+mapping CAS wins at the terminal barrier.
          lineageResult = { type: "diverged", reason: "priority-failback" }
        }
        // A growing passthrough request with revised history can replay its
        // complete body after losing a commit race. Keep stale undo, replayed
        // and unrelated requests subject to the ordinary conflict guard.
        if (
          lostRaceWhileWaiting &&
          passthrough &&
          lineageResult.type === "diverged" &&
          lineageResult.reason === "modified-history"
        ) {
          claudeLog("session.concurrent_conflict", {
            reason: "downgraded=fresh-replay",
            sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
          })
          diagnosticLog.session(
            `${requestMeta.requestId} session.concurrent_conflict reason=downgraded=fresh-replay wait=${requestMeta.sessionQueueWaitMs}ms`,
            requestMeta.requestId,
          )
        }
        // Publish the decision to plugins. Core has always known WHICH message
        // stopped matching; the log line only ever reported how many matched
        // ("prefix overlap 50/51"), which is why #767 had to hand-patch a build
        // to get any further. The detail is computed only on a divergence — the
        // one case that is both rare and already about to cost a full replay —
        // and carries digests and shapes, never content.
        if (pipeline.some(t => t.onSession)) {
          // verifyLineage attaches the detail on modified-history, where it has
          // the stored digests in hand; nothing recomputes it here.
          const mismatch = lineageResult.type === "diverged" ? lineageResult.mismatch : undefined
          runTransformHook(pipeline, "onSession", {
            adapter: adapterBase,
            lineage: lineageResult.type,
            reason: lineageResult.type === "diverged" ? lineageResult.reason : undefined,
            sessionKey: profileSessionId,
            storedCount: mismatch?.storedCount,
            incomingCount: (body.messages || []).length,
            prefixOverlap: lineageResult.type === "diverged" ? lineageResult.prefixOverlap : undefined,
            mismatch: mismatch && mismatch.index >= 0 ? {
              index: mismatch.index,
              storedDigest: mismatch.storedDigest,
              incomingDigest: mismatch.incomingDigest,
              previousDigest: mismatch.previousDigest,
              incomingShape: mismatch.incomingShape,
            } : undefined,
          }, adapterBase)
        }

        let isResume = lineageResult.type === "continuation" || lineageResult.type === "compaction"
        let isUndo = lineageResult.type === "undo"
        const cachedSession = lineageResult.type !== "diverged" ? lineageResult.session : undefined
        let resumeSessionId = cachedSession?.claudeSessionId
        // Stable client/checkpoint identity survives a failed managed fork.
        const idleStallSessionKey = profileSessionId || resumeSessionId || ""
        const idlePreflight = idleStalls.preflight(idleStallSessionKey, idleRequestKey, UPSTREAM_IDLE_MS, performance.now())
        if (idlePreflight) throw new IdleStallCeilingError(idlePreflight)
        const resumeFrom = lineageResult.type === "continuation" || lineageResult.type === "compaction"
          ? lineageResult.resumeFrom
          : undefined
        const resumeContentFrom = lineageResult.type === "continuation"
          ? lineageResult.resumeContentFrom
          : undefined
        // For undo: fork the session at the rollback point.
        const toolUndo = passthrough && lineageResult.type === "undo" && !lineageResult.rollbackUuid && !lineageResult.regrouped
          ? toolResultUndoPlan(body.messages, lineageResult.prefixOverlap, cachedSession?.sdkMessageUuids)
          : undefined
        let undoRollbackUuid = lineageResult.type === "undo"
          ? lineageResult.rollbackUuid ?? toolUndo?.rollbackUuid
          : undefined
        let sdkUndo = isUndo && Boolean(undoRollbackUuid)
        if (isUndo && !undoRollbackUuid) {
          // Forks remap copied-history UUIDs. Without a valid boundary in the
          // preserved prefix, replay fresh rather than first attempting a
          // deterministic missing-message resume against the returned session.
          resumeSessionId = undefined
        }
        const expectedResumeTranscript = resumeSessionId
          ? canonicalizeTranscriptLocator(transcriptLocator(resumeSessionId))
          : undefined
        if (
          resumeSessionId
          && cachedSession?.currentTranscript
          && expectedResumeTranscript
          && (
            cachedSession.currentTranscript.configDir !== expectedResumeTranscript.configDir
            || cachedSession.currentTranscript.projectDir !== expectedResumeTranscript.projectDir
          )
        ) {
          // A session ID is scoped to the config root that created it. Never
          // relabel an old transcript with a newly selected profile: replay the
          // structured history under the new root and leave the old locator for
          // recovery/GC in its original namespace.
          claudeLog("session.transcript_locator_changed", {
            fromConfigDir: cachedSession.currentTranscript.configDir,
            toConfigDir: transcriptConfigDir,
            fromProjectDir: cachedSession.currentTranscript.projectDir,
            toProjectDir: workingDirectory,
          })
          isResume = false
          isUndo = false
          sdkUndo = false
          undoRollbackUuid = undefined
          resumeSessionId = undefined
        }
        // Raw lineage still decides ownership and concurrency. Its offsets do
        // not address a filtered/rewritten execution history, nor an SDK
        // transcript previously published without complete raw-prefix proof.
        // Tool inheritance is retained only for a namespace-qualified request
        // that would otherwise resume this exact SDK session.
        const resumeContextHash = adapterBase === "opencode" ? openCodePrimaryAgentContextHash(
          c.req.header("x-opencode-agent-mode"),
          c.req.header("x-opencode-agent-name"),
          sdkFeatures.clientSystemPrompt !== false,
        ) : undefined
        const agentContextReplay = Boolean(cachedSession && requiresOpenCodeAgentReplay(
          cachedSession.resumeContextHash,
          resumeContextHash,
        ))
        const executionReplay = executionHistory.changed || Boolean(cachedSession && !cachedSession.lineageHash)
          || agentContextReplay
        const executionReplayToolSessionId = executionReplay && isResume ? resumeSessionId : undefined
        const executionReplayReason = !executionReplay ? undefined
          : executionHistory.changed ? "transformed_history"
            : agentContextReplay ? "changed_or_unproved_primary_agent" : "unproved_sdk_prefix"
        if (executionReplay) {
          claudeLog("session.execution_replay", { reason: executionReplayReason })
          isResume = false
          isUndo = false
          sdkUndo = false
          undoRollbackUuid = undefined
          resumeSessionId = undefined
        }
        // A side call whose fork was cancelled above replays fresh like any
        // other auxiliary request, and says so on its log line.
        if (independentCause === "auxiliary-request" && !isResume && lineageResult.type === "continuation") {
          lineageResult = { type: "diverged", reason: "independent-request" }
          auxiliaryRefusal = executionReplayReason ? `replay-${executionReplayReason.replaceAll("_", "-")}` : "transcript-locator-changed"
        }
        // Early-stopped sessions resume at the assistant tool-use turn, before synthetic denials.
        let passthroughToolCallAssistantUuid = passthrough && isResume ? cachedSession?.passthroughToolCallAssistantUuid : undefined
        const passthroughToolCallIds = passthrough && isResume ? cachedSession?.passthroughToolCallIds : undefined

        // Debug: log request details
        const msgSummary = body.messages?.map((m: any) => {
          const contentTypes = Array.isArray(m.content)
            ? m.content.map((b: any) => b.type).join(",")
            : "string"
          return `${m.role}[${contentTypes}]`
        }).join(" → ")
        const lineageType = lineageResult.type === "diverged" && !cachedSession ? "new" : lineageResult.type
        // `lineage=` renders every divergence without a cached session as the
        // same `new`, so a key that never resolved, a history that did not
        // match and a request that never looked were indistinguishable (#820).
        // Added as its own field rather than folded into `lineage=`: existing
        // log analysis and the E2E gates match `lineage=<value> session=`, and
        // widening that value would break them for no gain.
        const divergedReason = formatDivergence(lineageResult, independentCause)
        const msgCount = Array.isArray(body.messages) ? body.messages.length : 0
        const toolCount = body.tools?.length ?? 0
        const sdkSnapshot = sdkSemaphore.snapshot
        const requestLogLine = `${requestMeta.requestId} adapter=${adapter.name}${requestSource ? ` source=${requestSource}` : ""}${profile.id !== "default" ? ` profile=${profile.id}${routingMode === "sticky" ? "(sticky)" : options.forcedProfileId ? "(priority)" : ""}` : ""} model=${model} stream=${stream} tools=${toolCount} lineage=${lineageType} session=${resumeSessionId?.slice(0, 8) || "new"}${isUndo && undoRollbackUuid ? ` rollback=${undoRollbackUuid.slice(0, 8)}` : ""}${divergedReason ? ` diverged=${divergedReason}` : ""}${auxiliaryFork ? (isResume ? ` auxiliary=fork${auxiliaryForkShape ? `:${auxiliaryForkShape}` : ""}` : ` auxiliary=replay:${auxiliaryRefusal}`) : ""}${executionReplayReason ? ` replay=${executionReplayReason.replaceAll("_", "-")}` : ""}${agentMode ? ` agent=${agentMode}` : ""} sdkActive=${sdkSnapshot.active}/${sdkSnapshot.limit} sdkQueued=${sdkSnapshot.queued} sessionWait=${requestMeta.sessionQueueWaitMs}ms msgCount=${msgCount}`
        plog(`[PROXY] ${requestLogLine} msgs=${msgSummary}`)
        diagnosticLog.session(`${requestLogLine}`, requestMeta.requestId)

        // Recovery logging: when a session diverges, check if the store has a
        // previous session ID that the user can recover via `claude --resume`.
        if (lineageResult.type === "diverged" && profileSessionId && !isIndependentSession) {
          const recovery = lookupSessionRecovery(profileSessionId)
          if (recovery) {
            const prevId = recovery.previousClaudeSessionId || recovery.claudeSessionId
            const recoveryMsg = `${requestMeta.requestId} SESSION RECOVERY: previous conversation available. Run: claude --resume ${prevId}`
            plog(`[PROXY] ${recoveryMsg}`)
            diagnosticLog.session(recoveryMsg, requestMeta.requestId)
          }
        }

        claudeLog("request.received", {
          model,
          stream,
          queueWaitMs: totalQueueWaitMs(requestMeta),
          sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
          sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
          messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
          hasSystemPrompt: Boolean(body.system)
        })

      // SDK agent definitions and system context from the transform pipeline.
      const sdkAgents = pipelineCtx.sdkAgents
      const validAgentNames = Object.keys(sdkAgents)
      if ((process.env.MERIDIAN_DEBUG ?? process.env.CLAUDE_PROXY_DEBUG) && validAgentNames.length > 0) {
        claudeLog("debug.agents", { names: validAgentNames, count: validAgentNames.length })
      }
      systemContext = pipelineCtx.systemContext ?? systemContext



      // Adapter-scoped sanitize options (see sanitize.ts).
      const sanitizeOpts: import("./sanitize").SanitizeOptions = {
        stripSystemReminder: pipelineCtx.leaksCwdViaSystemReminder,
        // Escape hatch for harnesses observed leaking raw <thinking> tags into
        // user-authored prompts that haven't been surveyed here. No adapter
        // sets this — a survey of opencode, crush, pi, droid and codex found
        // none injecting it — and it stays off by default because deleting a
        // user's own chain-of-thought is worse than echoing a stray tag.
        stripThinking: env("STRIP_THINKING") === "1",
      }

      // When resuming, only send new messages the SDK doesn't have.
      const allMessages = body.messages || []
      let messagesToConvert: typeof allMessages
      let priorTurnPrefix: typeof allMessages | undefined
      let coalesceCappedDelta: ((capped: typeof allMessages) => typeof allMessages) | undefined

      const activeToolUndo = isUndo && undoRollbackUuid ? toolUndo : undefined
      if (activeToolUndo) {
        messagesToConvert = activeToolUndo.rawDelta
        coalesceCappedDelta = (capped) =>
          coalesceCompleteToolResultContinuation(capped, activeToolUndo.expectedIds) ?? activeToolUndo.delta
      } else if (passthroughToolCallAssistantUuid && durableCheckpointContinuation && durableCheckpointRawDelta) {
        // Use the complete delta following the verified stored prefix. Never
        // search past intervening user turns to find a matching tool echo.
        if (durableMappingAtTurn.status === "found") {
          priorTurnPrefix = priorSameTurnPrefix(allMessages, durableMappingAtTurn.session.messageCount)
        }
        messagesToConvert = durableCheckpointRawDelta
        coalesceCappedDelta = (capped) =>
          coalesceCompleteToolResultContinuation(capped, durableCheckpointIds!, trailingSystemReminderOptions) ?? durableCheckpointContinuation
      } else if ((isResume || isUndo) && cachedSession) {
        if (isUndo && undoRollbackUuid && lineageResult.type === "undo") {
          // The rollback covers the verified prefix. Send the entire new user
          // turn, including client context supplied as a separate message.
          messagesToConvert = getLastUserMessage(allMessages.slice(lineageResult.prefixOverlap))
        } else if (isResume) {
          if (
            resumeFrom !== undefined &&
            resumeContentFrom !== undefined &&
            resumeFrom < allMessages.length &&
            Array.isArray(allMessages[resumeFrom]?.content)
            && Array.isArray(lineageMessages[resumeFrom]?.content)
          ) {
            const boundaryMessage = allMessages[resumeFrom]!
            const canonicalBoundary = lineageMessages[resumeFrom]!
            priorTurnPrefix = priorSameTurnPrefix(allMessages, resumeFrom, {
              ...boundaryMessage,
              content: canonicalBoundary.content.slice(0, resumeContentFrom),
            })
            // resumeContentFrom is measured against canonical lineage blocks.
            // Slice that same block list so request-scoped blocks filtered by
            // the adapter cannot shift the append-only tool-result boundary.
            messagesToConvert = [
              {
                ...boundaryMessage,
                content: canonicalBoundary.content.slice(resumeContentFrom),
              },
              ...allMessages.slice(resumeFrom + 1),
            ]
          } else if (resumeFrom !== undefined && resumeFrom < allMessages.length) {
            priorTurnPrefix = priorSameTurnPrefix(allMessages, resumeFrom)
            messagesToConvert = auxiliaryResume && lineageResult === auxiliaryResume && forkDelta
              ? forkDelta
              : allMessages.slice(resumeFrom)
          } else {
            messagesToConvert = getLastUserMessage(allMessages)
          }
        } else {
          // Undo without a valid SDK boundary is a fresh structured replay.
          messagesToConvert = executionMessages
        }
      } else {
        messagesToConvert = executionMessages
      }

      if (passthroughToolCallAssistantUuid) {
        // Rewinding to a tool-use checkpoint is valid only when the immediate
        // delta settles that exact batch. Coalesce any subsequent queued user
        // turns so multimodal tool results remain on the final SDK input.
        // An auxiliary fork already settled its delta before it was logged.
        const checkpointContinuation = auxiliaryResume && lineageResult === auxiliaryResume && forkCheckpointDelta
          ? forkCheckpointDelta
          : coalesceCompleteToolResultContinuation(
            messagesToConvert,
            passthroughToolCallIds ?? [],
            trailingSystemReminderOptions,
          )
        // A settled batch followed by an interrupted turn: a full replay would
        // re-read the entire session and can exceed the context window the
        // resumed session fits in.
        const settledThenContinued = !checkpointContinuation && settlesCheckpointThenContinues(
          messagesToConvert,
          passthroughToolCallIds ?? [],
          trailingSystemReminderOptions,
        )
        if (checkpointContinuation) {
          const checkpointIds = auxiliaryResume && lineageResult === auxiliaryResume && forkCheckpointDelta
            ? (forkPending ?? [])
            : (passthroughToolCallIds ?? [])
          coalesceCappedDelta = (capped) =>
            coalesceCompleteToolResultContinuation(capped, checkpointIds, trailingSystemReminderOptions)
            ?? checkpointContinuation
        } else if (carriesSynthesizedSessionKey || settledThenContinued) {
          // The checkpoint is Meridian's own inference, not a client contract.
          // A synthesized key means the client sent no session header and never
          // agreed to echo the exact tool-call ids Meridian forwarded, so an
          // unsettled checkpoint is a disagreement between Meridian's own
          // inference and a continuation the session store does confirm — not
          // evidence the resume is wrong. Prefer the continuation: drop the
          // rewind marker so the ordinary resume delta is sent, instead of
          // discarding a verified session and re-reading the whole prompt.
          //
          // Scope stays deliberately narrow. A client that supplies its own key
          // (OpenCode, pylon, jcode, any header-keyed client) keeps today's
          // exact behaviour: for it the key is a contract the client chose, so
          // an unsettled checkpoint is a real mismatch worth replaying for.
          // The one header-keyed exception is a batch the client did settle in
          // full before continuing (settledThenContinued above).
          claudeLog("passthrough.checkpoint_resume_preferred", {
            expectedToolIds: passthroughToolCallIds?.length ?? 0,
            reason: carriesSynthesizedSessionKey ? "synthesized_session_key" : "settled_then_continued",
          })
          passthroughToolCallAssistantUuid = undefined
          coalesceCappedDelta = undefined
          // Keep isResume, resumeSessionId and the resume delta already in
          // messagesToConvert; clearing the marker drops the resumeSessionAt
          // rewind and the structured tool-result expectation.
        } else {
          // Partial, late, duplicate, or unknown results get one safe fresh
          // replay rather than an invalid SDK resume.
          claudeLog("passthrough.checkpoint_replay", {
            expectedToolIds: passthroughToolCallIds?.length ?? 0,
            reason: "incomplete_or_mismatched_results",
          })
          isResume = false
          resumeSessionId = undefined
          passthroughToolCallAssistantUuid = undefined
          priorTurnPrefix = undefined
          coalesceCappedDelta = undefined
          messagesToConvert = executionMessages
        }
      }
      // Decided only now, once every check that turns a fork into a fresh
      // replay has run: a replay keeps the pin its 5-minute breakpoint needs.
      if (forkCold && isResume && !cacheTtl.env) envOverrides = explicitModelPin(requestedModel)

      // What this turn leaves if the client stops it mid-stream after output
      // reached it: the published session it resumed, kept behind the
      // interrupted-turn check. Only a plain continuation resuming exactly the
      // session it read qualifies; side requests and priority publications
      // keep their existing abort handling.
      const interruptCandidate = interruptCandidateOf({
        sideRequest: isIndependentSession || requestMeta.auxiliaryRequest === true,
        priorityPublication: Boolean(options.priorityPublication),
        lineage: lineageResult,
        isResume,
        resumeSessionId,
        messages: lineageMessages,
      })

      const resolvedBudgetModel = () => model === "sonnet"
        ? resolvedSonnetModel
        : model === "opus"
          ? resolvedOpusModel
          : resolvedHaikuModel()
      // Opt-in client tool result bounds (disabled by default): applied before
      // replay budgeting or rendering so withheld results neither drop history
      // nor overflow the live turn, while fresh replays stay consistent per turn.
      const toolResultLimits = resolveToolResultLimits(
        contextWindowFor(model, resolvedBudgetModel(), disable1mContext || extendedContextDowngraded),
      )
      const toolLimitsActive = isToolResultLimitsActive(toolResultLimits)
      const cappedToolResults = toolLimitsActive
        ? capClientToolResults(messagesToConvert, toolResultLimits, buildToolUseIndex(executionMessages), { priorTurnPrefix })
        : { messages: messagesToConvert, cuts: [], liveCuts: [], limits: toolResultLimits }
      messagesToConvert = coalesceCappedDelta
        ? coalesceCappedDelta(cappedToolResults.messages)
        : cappedToolResults.messages
      if (cappedToolResults.cuts.length > 0) {
        logToolResultCuts(cappedToolResults.cuts, toolResultLimits, requestMeta.requestId)
      }
      const withheldHeaders = formatWithheldHeaders(cappedToolResults.cuts, cappedToolResults.liveCuts)
      // Out-of-band headers are always emitted when results are withheld;
      // inline assistant notes are opt-in (MERIDIAN_TOOL_RESULT_NOTE=1) and
      // never added on auxiliary one-shots (including keyless Zed title calls)
      // or structured-output requests even when tools dropped `output_config`.
      const suppressProxyNotes = c.req.header("x-meridian-internal-hop") === internalHopToken
        && c.req.header(suppressProxyNotesHeader) === "1"
      const proxyNotesOff = suppressProxyNotes
        || requestMeta.auxiliaryRequest === true
        || adapter.isAuxiliaryRequest?.(c, body) === true
      const withheldNote = !isToolResultNoteEnabled() || proxyNotesOff
        ? ""
        : formatWithheldNote(cappedToolResults.liveCuts, toolResultLimits)
      const compactionNoteEnabled = isCompactionNoteEnabled() && !proxyNotesOff && !outputFormat

      // Budget only the replay payload, never the lineage or SDK UUID mapping.
      const replaySource = messagesToConvert
      const freshReplay = !isResume && !resumeSessionId
      // Client usage describes its resumed context, not the fresh transcript;
      // derive replay capacity from the actual SDK model's window instead.
      const modelReplayBudget = () => replayBudgetFor(model, resolvedBudgetModel(), disable1mContext || extendedContextDowngraded)
      let currentReplayBudget = modelReplayBudget()
      let replayTrimRetries = 0
      let replayOmittedMessages = 0
      const trimReplay = (attempt: number, reason?: string): boolean => {
        const trimmed = trimReplayHistory(replaySource, currentReplayBudget)
        const changed = trimmed.messages.length !== messagesToConvert.length ||
          trimmed.omittedMessages !== replayOmittedMessages
        messagesToConvert = trimmed.messages
        replayOmittedMessages = trimmed.omittedMessages
        if (reason || (changed && trimmed.omittedMessages > 0)) claudeLog("session.replay_trimmed", {
          omittedMessages: trimmed.omittedMessages, omittedTokens: trimmed.omittedTokens,
          budget: currentReplayBudget, model, attempt, ...(reason ? { reason } : {}),
        })
        return changed
      }
      if (freshReplay) trimReplay(0)

      // Multimodal blocks and passthrough tool results must remain structured.
      // In particular, a continuation resumed at an assistant tool_use expects
      // the client's real tool_result blocks, not a flattened transcript string.
      const hasMultimodal = messagesToConvert?.some((m: any) => hasMultimodalContent(m.content))
      const preservesCheckpointToolResults = Boolean(passthroughToolCallAssistantUuid || activeToolUndo)
      const hasPassthroughToolResults = preservesCheckpointToolResults &&
        messagesToConvert?.some((m: any) =>
          m.role === "user" && Array.isArray(m.content) &&
          m.content.some((block: any) => block?.type === "tool_result"))

      const lifecycleMappingKey = durableMappingKey
      const prepareManagedFork = async (sourceSessionId: string): Promise<void> => {
        if (managedForkTarget) return
        managedFreshTarget = false
        // Copy: lifecycle calls fill the caller's locator back in place, and the
        // store now serves a cached document that must not be mutated.
        managedForkSource = cachedSession?.currentTranscript?.sessionId === sourceSessionId
          ? { ...cachedSession.currentTranscript }
          : transcriptLocator(sourceSessionId)
        managedForkTarget = transcriptLocator(randomUUID())
        releaseManagedForkPins = pinActiveSessionGcLocators(managedForkSource, managedForkTarget)
        // A legacy mapping may predate transcript locators. Attach the source
        // with the exact durable generation and ID before registering it for GC; otherwise a
        // crash before target publication could leave the still-current source
        // unpinned and eligible for deletion.
        //
        // An auxiliary fork neither attaches nor registers its source: it
        // resumes only a source the mapping already names (see the
        // auxiliaryResume lineage) and holds no turn lease, so the
        // conversation's own turn may publish and retire that source
        // meanwhile. Registering it would revive a retired transcript; a
        // source that is gone is refused by the SDK, and the side call then
        // replays fresh.
        if (independentCause !== "auxiliary-request") {
          const attachedGeneration = lifecycleMappingKey
            ? await inDurableOrder(() => attachPinnedTranscript(
              managedForkSource!,
              () => {
                assertDurableWritesAllowed()
                return attachSharedTranscriptLocator(
                  lifecycleMappingKey,
                  sourceSessionId,
                  managedForkSource!,
                  mappingExpectedGeneration ?? undefined,
                  assertDurableWritesAllowed,
                )
              },
              admissionLifecycleOptions,
            ))
            : false
          if (!attachedGeneration) {
            throw new Error("Session mapping changed before managed fork preparation; retry the turn")
          }
          mappingExpectedGeneration = attachedGeneration
          // Journal both ownership and the chosen target before query() can create
          // a fork file. This closes the crash window where the SDK file exists
          // but no emitted event or shared mapping names it yet.
          managedForkSource = await registerLiveTranscript(managedForkSource, admissionLifecycleOptions)
        }
        managedForkTarget = await prepareForkForPublication(managedForkTarget, admissionLifecycleOptions)
        claudeLog("session.fork_prepared", {
          sourceSessionId: managedForkSource.sessionId,
          targetSessionId: managedForkTarget.sessionId,
        })
      }

      const resetManagedCreationState = (): void => {
        managedForkTarget = undefined
        managedForkSource = undefined
        managedForkCommitted = false
        managedForkPublished = false
        managedForkAbandoned = false
        managedForkAbandonment = undefined
        managedForkSuperseded = false
        managedFreshTarget = false
        unexpectedManagedForkTarget = undefined
        releaseManagedForkPins = undefined
      }

      const prepareFreshTarget = async (): Promise<void> => {
        if (managedForkTarget) return
        // Preallocate every Meridian-created transcript, not only resumed
        // forks. Otherwise a crash after SDK creation but before the first event
        // leaves an ownerless transcript that reconcile/GC cannot discover.
        managedForkTarget = transcriptLocator(randomUUID())
        managedFreshTarget = true
        releaseManagedForkPins = pinActiveSessionGcLocators(managedForkTarget)
        managedForkTarget = await prepareForkForPublication(managedForkTarget, admissionLifecycleOptions)
        claudeLog("session.fresh_prepared", { targetSessionId: managedForkTarget.sessionId })
      }

      const rotateManagedCreationTarget = async (reason: string): Promise<void> => {
        const sourceSessionId = managedFreshTarget ? undefined : managedForkSource?.sessionId
        await abandonManagedFork(reason)
        resetManagedCreationState()
        if (sourceSessionId) await prepareManagedFork(sourceSessionId)
        else await prepareFreshTarget()
      }

      const replaceWithFreshTarget = async (reason: string): Promise<void> => {
        await abandonManagedFork(reason)
        resetManagedCreationState()
        await prepareFreshTarget()
      }

      if (resumeSessionId) {
        // Every resume writes a preallocated supported SDK fork. The mapped
        // source stays immutable until the exact target wins publication, so a
        // proxy crash can never leave an uncommitted in-place tail resumable.
        await prepareManagedFork(resumeSessionId)
      } else {
        await prepareFreshTarget()
      }

      // Resolve the tool surface before rendering a fresh replay. A replayed
      // client tool call must name the MCP tool the SDK actually registered;
      // otherwise the model may copy a bare client name and call a tool the
      // CLI cannot dispatch (#1107). Keep the same set for MCP registration.
      const clientOmittedTools = !Object.hasOwn(body, "tools")
      let requestTools = Array.isArray(body.tools) ? body.tools : []
      const initialAdvisorModel = extractAdvisorModel(requestTools)
      if (initialAdvisorModel) requestTools = stripAdvisorTools(requestTools)
      let firstResultId: string | undefined
      // NOTE: Pi's headerless result needs the refused tool ID to find its one-shot grant.
      if (!profileSessionId && adapterBase === "pi" && Array.isArray(toolResultContent)) {
        for (const block of toolResultContent) {
          if (block?.type === "tool_result" && typeof block.tool_use_id === "string" &&
            (!firstResultId || block.tool_use_id < firstResultId)) firstResultId = block.tool_use_id
        }
      }
      const recoveryToolKey = profileSessionId ?? (firstResultId ? anonymousRecoveryKey(firstResultId) : undefined)
      // A side call under the conversation's key must not spend the
      // conversation's one-shot recovery grant.
      if (passthrough && recoveryToolKey && independentCause !== "auxiliary-request") {
        const cached = sessionToolCache.get(recoveryToolKey)
        const recovered = cached?.recovery
        if (cached && recovered) {
          if (profileSessionId) delete cached.recovery
          else sessionToolCache.delete(recoveryToolKey)
          const delta = lineageMessages.slice(recovered.prefixHashes.length)
          const echo = delta[0]
          const matchesPrefix = recovered.prefixHashes.every((hash, index) =>
            index < lineageMessages.length && hashMessage(lineageMessages[index]) === hash)
          const echoedIds = Array.isArray(echo?.content)
            ? echo.content.filter((block: { type?: unknown; id?: unknown } | null) => block?.type === "tool_use")
                .map((block: { id?: unknown }) => block.id)
            : []
          if (
            clientOmittedTools && requestTools.length === 0 && !isResume && !isUndo && !resumeSessionId &&
            (!isIndependentSession || (!profileSessionId && independentCause === "headerless-tool-result")) && matchesPrefix &&
            echo?.role === "assistant" &&
            echoedIds.length === recovered.toolIds.length &&
            recovered.toolIds.every((id) => echoedIds.includes(id)) &&
            coalesceCompleteToolResultContinuation(delta, recovered.toolIds, trailingSystemReminderOptions)
          ) {
            requestTools = cached.tools
            plog(`[PROXY] ${requestMeta.requestId} tools_restored: recovered tool-result continuation reused ${requestTools.length} declared tools`)
          }
        }
        const toolInheritanceSessionId = isResume ? resumeSessionId : executionReplayToolSessionId
        if (profileSessionId && toolInheritanceSessionId
          && requestTools.length === 0 && cached && cached.sdkSessionId === toolInheritanceSessionId && cached.tools.length > 0) {
          requestTools = cached.tools
          plog(`[PROXY] ${requestMeta.requestId} tools_restored: client sent 0 tools but continued branch had ${cached.tools.length} — reusing cached tools to preserve prompt cache`)
        }
      }
      // Fold mid-conversation tool_addition/tool_removal blocks after cache
      // restoration so removals can clear the entire set without resurrecting
      // cached tools and additions on omitted-tools turns keep cached tools.
      requestTools = effectiveClientTools(requestTools, body.messages)
      const foldedAdvisorModel = extractAdvisorModel(requestTools)
      const advisorModel = initialAdvisorModel ?? foldedAdvisorModel
      if (foldedAdvisorModel) requestTools = stripAdvisorTools(requestTools)
      // NOTE: agent-specific MCP namespace comes from the selected adapter.
      const passthroughMcpName = adapter.getPassthroughMcpName?.() ?? PASSTHROUGH_MCP_NAME
      const clientToolPrefix = passthroughMcpPrefix(passthroughMcpName)
      // Client-owned search: register eager tools plus referenced deferred ones.
      const clientToolSearch = passthrough && clientOwnsToolSearch(requestTools)
      const registrationTools = clientToolSearch
        ? clientSearchRegistrationTools(requestTools, referencedToolNames(body.messages))
        : requestTools
      const renderReplayToolName = passthrough
        ? createPassthroughReplayToolNameRenderer(
          registrationTools.flatMap((tool: { name?: unknown }) => typeof tool?.name === "string" ? [tool.name] : []),
          passthroughMcpName,
        )
        : undefined

      // Build the prompt — either structured or text.
      // Structured prompts are stored as arrays so they can be replayed on retry.
      // SDK setting sources — controls CLAUDE.md and user settings loading.
      const settingSources: import("@anthropic-ai/claude-agent-sdk").SettingSource[] =
        envBool("LOAD_CONTEXT") || sdkFeatures.claudeMd === "full"
          ? ["user", "project"]
          : sdkFeatures.claudeMd === "project"
            ? ["project"]
            : pipelineCtx.settingSources ?? []

      let structuredMessages: Array<{ type: "user"; message: { role: string; content: any }; parent_tool_use_id: null }> | undefined
      let textPrompt: string | undefined

      function rebuildReplayPrompt(): void {
        structuredMessages = undefined
        textPrompt = undefined
        // Keep a trailing reminder in its live user turn before framing;
        // otherwise the request becomes history and only metadata stays live.
        // Original client messages remain untouched for lineage and budgeting.
        const replayMessages = coalesceTrailingSystemReminders(messagesToConvert ?? [])
        if (hasMultimodal || hasPassthroughToolResults) {
          // Structured messages preserve image/document/file and tool_result blocks.
          // On resume, only send user messages (SDK has assistant context already).
          // On first request, include everything.
          structuredMessages = []

          if (isResume) {
            // Resume: only send user messages from the delta (SDK has the rest)
            for (const m of replayMessages) {
              if (m.role === "user") {
                structuredMessages.push({
                  type: "user" as const,
                  message: { role: "user" as const, content: normalizeStructuredUserContent(
                    stripCacheControlDeep(m.content),
                    preservesCheckpointToolResults,
                    undefined,
                    renderReplayToolName,
                    !clientToolSearch,
                  ) },
                  parent_tool_use_id: null,
                })
              }
            }
          } else {
            // Fresh replay preserves the text path's role attribution. In-message
            // reminders are ordinary input; only assistant turns get its marker.
            for (const m of replayMessages) {
              if (m.role !== "assistant") {
                structuredMessages.push({
                  type: "user" as const,
                  message: { role: "user" as const, content: normalizeStructuredUserContent(
                    stripCacheControlDeep(m.content),
                    preservesCheckpointToolResults,
                    undefined,
                    renderReplayToolName,
                    !clientToolSearch,
                  ) },
                  parent_tool_use_id: null,
                })
              } else {
                // Preserve assistant text and completed tool calls as replay context.
                const assistantText = flattenAssistantContent(m.content, renderReplayToolName)
                if (assistantText) {
                  structuredMessages.push({
                    type: "user" as const,
                    message: { role: "user" as const, content: `[Assistant: ${assistantText}]` },
                    parent_tool_use_id: null,
                  })
                }
              }
            }
          }

          // SDK stream inputs are independently answered live turns. Deliver the
          // complete delta before generation so appended context cannot produce
          // an answer before the final user question arrives. With one input,
          // media also stays visible in its original relative position (#553).
          if (structuredMessages.length > 1) {
            structuredMessages = isResume
              ? coalesceStructuredUserMessages(structuredMessages)
              : frameStructuredReplay(structuredMessages, replayMessages.at(-1)?.role === "user")
          }

        } else {
          // Text prompt — convert messages to string.
          // Sanitize each text block before flattening to strip orchestration
          // wrappers (<env>, <task_metadata>, etc.) that harnesses inject.
          // `<system-reminder>` is only stripped for adapters that leak CWD
          // through it (Droid) — preserved otherwise so that harness state
          // like oh-my-opencode's background-task IDs reaches the model.
          // Tool-result attribution is indexed from the FULL history so ids
          // resolve even when the originating call sits before a resume-delta
          // boundary (#552).
          const toolIndex = buildToolUseIndex(executionMessages)
          // NEVER render 'Human:'/'Assistant:' transcript lines — the model
          // imitates that format, emitting 'Human: ...' turns itself and
          // self-approving actions (#496 self-talk). Match the structured
          // path's proven convention instead: user turns plain, assistant
          // turns bracketed as '[Assistant: ...]'. On resume, drop assistant
          // messages entirely — the resumed SDK session already contains
          // those turns; replaying them as user text is the imitation seed.
          const promptTurns = replayMessages
            .map((m: { role: string; content: any }) => {
              if (m.role === "assistant") {
                if (isResume) return { role: "assistant", text: "" }
                const assistantText = flattenAssistantContent(m.content, renderReplayToolName)
                return { role: "assistant", text: assistantText ? `[Assistant: ${assistantText}]` : "" }
              }
              return { role: m.role, text: flattenUserContent(m.content, sanitizeOpts, toolIndex, renderReplayToolName) }
            })
          // Fresh (non-resume) replays get the #619 anti-self-play envelope:
          // history framed as context-only, the live user message terminal.
          // Resume deltas are tail-only and stay bare.
          const resumeDelta = promptTurns.map((t: { text: string }) => t.text).filter(Boolean).join("\n\n") || ""
          textPrompt = isResume ? resumeDelta : frameReplayTurns(promptTurns)
          // An auxiliary request that is not forked replays fresh, often every
          // few seconds over the same growing history. The same text split into
          // blocks, with one breakpoint at the client's reusable prefix, lets
          // the next one read that prefix from cache instead of rewriting it.
          // One SDK input: several would be answered as several turns.
          if (!isResume && independentCause === "auxiliary-request" && !promptCachingDisabled({ ...profileEnv, ...envOverrides })
            // Loaded settings files can set the same switch through their
            // `env`, which only the CLI resolves; skip the breakpoint then.
            && settingSources.length === 0) {
            const blocks = layoutReplayBlocks(replayMessages.map((m: { role: string; content: any }) => {
              if (m.role !== "assistant") return { role: m.role, parts: flattenUserContentParts(m.content, sanitizeOpts, toolIndex, renderReplayToolName) }
              const assistantText = flattenAssistantContent(m.content, renderReplayToolName)
              const clientMarked = Array.isArray(m.content) && m.content.some((block: any) => Boolean(block?.cache_control))
              return { role: "assistant", parts: assistantText ? [{ text: `[Assistant: ${assistantText}]`, clientMarked }] : [] }
            }))
            if (blocks.some((block) => block.cache_control)) {
              structuredMessages = [{ type: "user", message: { role: "user", content: blocks }, parent_tool_use_id: null }]
            }
          }
        }
      }
      rebuildReplayPrompt()

      function rebudgetReplay(reason: string): void {
        if (!freshReplay) return
        // Stripping [1m] changes capacity, not only billing: the previously
        // valid replay must fit the smaller window before another SDK call.
        currentReplayBudget = modelReplayBudget()
        trimReplay(replayTrimRetries, reason)
        rebuildReplayPrompt()
      }

      // Re-estimate from the original input: trimming an already marked replay
      // would count our own omission notice as history and lose its provenance.
      function retryReplayOverflow(errMsg: string): boolean {
        // Resume owns hidden SDK history; shortening its delta cannot compact
        // that history, and replay recovery must not silently replace a resume.
        if (!freshReplay || replayTrimRetries >= 2 || extractSdkTermination(errMsg).reason !== "context_overflow") return false
        const counts = errMsg.match(/(\d+)\s*tokens\s*>\s*(\d+)\s*maximum/i)
        const shrunkBudget = counts
          ? Math.floor(currentReplayBudget * (Number(counts[2]) / Number(counts[1])) * 0.9)
          : Math.floor(currentReplayBudget * 0.5)
        currentReplayBudget = Math.min(shrunkBudget, modelReplayBudget())
        // A live tail is indivisible. Reissuing the same kept history only
        // spends another upstream attempt to obtain the identical overflow.
        if (!trimReplay(replayTrimRetries + 1)) return false
        replayTrimRetries++
        rebuildReplayPrompt()
        return true
      }

      // Create a fresh prompt value — can be called multiple times for retry
      function makePrompt(): string | AsyncIterable<any> {
        if (structuredMessages) {
          const msgs = structuredMessages
          return (async function* () { for (const msg of msgs) yield msg })()
        }
        return textPrompt!
      }

      // Passthrough tool_use capture. `capturedToolUses` holds the DISTINCT
      // tool calls to forward to the client; `capturedSignatures` dedupes them
      // by (name, input) so an SDK internal continuation turn re-emitting a
      // blocked call (same args, new id) is dropped instead of concatenated
      // into the response (fixes #528). `sawDuplicateToolUse` records that such
      // a re-emit happened — the signal the model has stopped making progress
      // and started repeating, which the non-streaming loop uses to return the
      // distinct set immediately rather than burning the whole turn budget.
      const capturedToolUses: Array<{ id: string; name: string; input: any }> = []
      // First-seen causal sequence for non-stream passthrough tool_use IDs
      // (content_block_start, PreToolUse capture, or assistant block arrival).
      let nonStreamToolOrderSeq = 0
      const toolUseCausalOrder = new Map<string, number>()
      const noteToolUseOrder = (id: unknown): void => {
        if (typeof id === "string" && id.length > 0 && !toolUseCausalOrder.has(id)) {
          toolUseCausalOrder.set(id, nonStreamToolOrderSeq++)
        }
      }
      const resetToolUseCausalOrder = (): void => {
        nonStreamToolOrderSeq = 0
        toolUseCausalOrder.clear()
      }
      const capturedSignatures = new Set<string>()
      const capturedToolNames = new Set<string>()
      // Calls the hook DROPPED (exact duplicate / forced-single overflow /
      // legacy same-tool repeat). The model was told these were NOT forwarded,
      // so the client must never see them — the merge strips them from the
      // response. Without this, a forced-single parallel emission returned
      // BOTH tool_use blocks (unparseable for generateObject) and the
      // model/client views diverged (#552 misattribution family).
      const droppedToolUseIds = new Set<string>()
      let sawDuplicateToolUse = false
      // Stable checkpoint tracking: observe the forwarded assistant tool turn
      // and every synthetic denial, but do NOT abort at that point. A live PTY
      // E2E proved those iterator messages can precede the CLI's durable transcript
      // write; aborting there left only the initial user message on disk, so
      // resumeSessionAt failed with `missing-message`. We therefore drain the
      // hidden digest to a canonical SDK terminal result, suppress its content,
      // and store the earlier assistant UUID only after the drain completes.
      const earlyStopEnabled = passthrough && process.env.MERIDIAN_PASSTHROUGH_EARLY_STOP !== "0"
      const earlyStop = createEarlyStopTracker()
      let earlyStopFired = false
      // Deny-hold: the CLI dispatches each tool's PreToolUse hook AS SOON AS
      // that block finishes streaming — while later parallel blocks are still
      // generating — and a deny landing mid-generation makes the CLI CANCEL
      // the in-flight API request (observed live via scripts/e2e-stream-parallel.mjs:
      // bash's deny arrived between glob's input deltas; glob's block never
      // received its stop and turn 2 regenerated it). That cancel is what
      // beheads trailing parallel calls (#552 red reads: `glob {}` aborted)
      // and re-loops the model. Fix: hold every deny response until turn-1
      // generation completes (message_delta observed), so the cancel can
      // never land mid-generation. The hold defers to guardUpstreamIdle for
      // liveness — see DENY_HOLD_TIMEOUT_MS — so its own timer sits above that
      // limit and is a last-ditch backstop, not the thing that decides.
      // Envelope integrity: violations of the proxy's own output contract
      // (dangling blocks, undelivered captured calls, empty required tool
      // inputs). Logged loudly + counted on /telemetry so #552-family
      // regressions trip an alarm in OUR logs instead of user transcripts.
      const envelopeViolations: string[] = []
      const recordEnvelopeViolations = (violations: EnvelopeViolation[]): void => {
        for (const v of violations) {
          envelopeViolations.push(v.type)
          claudeLog("envelope.violation", { type: v.type, detail: v.detail })
          diagnosticLog.error(`${requestMeta.requestId} ENVELOPE VIOLATION [${v.type}] ${v.detail}`, requestMeta.requestId)
        }
      }
      const pendingDenyReleases: Array<() => void> = []
      // True while a model turn is actively generating (message_start seen,
      // no message_delta/message_stop yet). Hooks dispatched AFTER generation
      // completes (the CLI runs tool dispatch semi-sequentially, so later
      // hooks can fire post-turn) must NOT hold — there is no in-flight
      // request left to protect, and holding would only add dead time.
      let turnGenerating = false
      // Whether this request ever saw a raw turn-boundary event. Partial
      // messages are requested for passthrough on both paths, but if they are
      // ever absent (an older CLI, a mocked SDK) the gates below must fall back
      // to releasing on the assistant message rather than wedge waiting for a
      // boundary that never arrives.
      let sawTurnBoundarySignal = false
      // When the turn last produced a stream event; see holdDenyUntilTurnEnd.
      let lastGenerationEventAt = 0
      const noteGenerationEvent = (): void => {
        lastGenerationEventAt = Date.now()
      }
      const releaseHeldDenies = (reason: string): void => {
        turnGenerating = false
        if (pendingDenyReleases.length === 0) return
        claudeLog("passthrough.deny_hold_released", { reason, count: pendingDenyReleases.length })
        for (const release of pendingDenyReleases.splice(0)) release()
      }
      // The deadline counts silence, not the length of the hold. A later
      // parallel call can keep generating for minutes after an earlier call's
      // hook fired - a long file write streams its input the whole time - and
      // releasing the deny then is the mid-generation cancel the hold exists to
      // prevent. While the turn keeps producing events the deadline moves with
      // them; it expires only once the turn has gone quiet.
      const holdDenyUntilTurnEnd = (): Promise<void> =>
        new Promise<void>((resolve) => {
          let timer: ReturnType<typeof setTimeout>
          const expireUnlessGenerating = (): void => {
            const quietMs = Date.now() - lastGenerationEventAt
            if (quietMs < DENY_HOLD_TIMEOUT_MS) {
              timer = setTimeout(expireUnlessGenerating, DENY_HOLD_TIMEOUT_MS - quietMs)
              return
            }
            claudeLog("passthrough.deny_hold_timeout", { afterMs: DENY_HOLD_TIMEOUT_MS })
            // This is only a last-ditch deadlock backstop. The checkpoint
            // completeness gates below must still observe the full streamed tool
            // set and the turn boundary; otherwise the session is evicted rather
            // than publishing a truncated resume point.
            resolve()
          }
          timer = setTimeout(expireUnlessGenerating, DENY_HOLD_TIMEOUT_MS)
          pendingDenyReleases.push(() => {
            clearTimeout(timer)
            resolve()
          })
        })
      // Forced structured output: a `tool_choice` of {type:"tool",...} (or an
      // explicit disable_parallel_tool_use) means the client — e.g. the AI
      // SDK's generateObject — wants EXACTLY ONE call to that tool. Claude
      // Code's nested loop, prodded by the forced choice, re-calls the tool
      // across internal turns with slightly different arguments; those are
      // distinct signatures, so signature-dedup alone wouldn't collapse them
      // and the response would concatenate multiple JSON objects (unparseable).
      // When the client forces a single tool, keep only the first capture.
      const toolChoice = body.tool_choice
      const forceSingleToolUse =
        !!toolChoice && (toolChoice.type === "tool" || toolChoice.disable_parallel_tool_use === true)
      const fileChanges: FileChange[] = []

      // In passthrough mode, register OpenCode's tools as MCP tools so Claude
      // can actually call them (not just see them as text descriptions).
      // Tool cache: if the client omits tools on a continuation request but
      // previously sent them, reuse the cached set to preserve prompt cache.
      let passthroughMcp: ReturnType<typeof createPassthroughMcpServer> | undefined
      if (passthrough && registrationTools.length > 0) {
        const toolSetKey = computeToolSetKey(registrationTools)
        // An auxiliary request runs beside the working turn and may carry a
        // different tool set, so it neither reads nor replaces the session's
        // cached tool definitions and never sets its defer pin; both stay
        // with the working turns.
        const mcpCacheKey = independentCause === "auxiliary-request" ? undefined : profileSessionId
        const cachedMcp = mcpCacheKey ? sessionMcpCache.get(mcpCacheKey) : undefined
        const coreNamesForDefer = clientToolSearch
          ? undefined
          : pipelineCtx.coreToolNames ? [...pipelineCtx.coreToolNames] : undefined
        // Consulted even when the MCP server is rebuilt: a changed tool set
        // already costs one cache miss, and re-deciding on top of it would ALSO
        // flip maxTurns mid-session. The suppressed flip is logged whenever the
        // live count would decide differently, which is the observability the
        // issue asked for regardless of which fix landed.
        const pinnedDefer = clientToolSearch
          ? undefined
          : profileSessionId ? sessionDeferPin.get(profileSessionId) : undefined
        const liveDefer = resolveAutoDeferDecision(registrationTools, coreNamesForDefer, undefined)
        const buildDefer = resolveAutoDeferDecision(registrationTools, coreNamesForDefer, pinnedDefer)
        if (buildDefer !== liveDefer) {
          plog(`[PROXY] ${requestMeta.requestId} defer_flip suppressed: session pinned autoDefer=${pinnedDefer}, live tool count ${registrationTools.length} would give ${liveDefer}`)
          claudeLog("passthrough.defer_flip_suppressed", { pinned: pinnedDefer, live: liveDefer, toolCount: registrationTools.length })
        }
        // Mode is part of the cache identity.
        const cacheKey = `${toolSetKey}|${buildDefer}|${clientToolSearch}`
        if (cachedMcp && cachedMcp.key === cacheKey) {
          passthroughMcp = cachedMcp.mcp
        } else {
          passthroughMcp = sharedPassthroughMcpServer(registrationTools, coreNamesForDefer, passthroughMcpName, pinnedDefer)
          if (mcpCacheKey) {
            sessionMcpCache.set(mcpCacheKey, { key: cacheKey, mcp: passthroughMcp })
            if (cachedMcp) {
              plog(`[PROXY] ${requestMeta.requestId} tools_changed: tool definitions rebuilt (prompt cache likely invalidates)`)
            }
          }
        }
        // Pin the auto-defer answer, not explicit client deferral.
        if (mcpCacheKey && !sessionDeferPin.has(mcpCacheKey)) {
          sessionDeferPin.set(mcpCacheKey, passthroughMcp.autoDefer)
        }
      }
      const hasDeferredTools = passthroughMcp?.hasDeferredTools ?? false
      const sdkOwnsPrefixedSearch = passthrough
        && sdkOwnsPrefixedToolSearch(requestTools, hasDeferredTools, passthroughMcp?.clientNameByAlias)
      // Prompt-cache keepalive (src/proxy/SPEC.md → Decisions). Only a real
      // turn of a keyed passthrough session on a subscription account is
      // tracked: beats resume the stored mapping, and in passthrough every
      // tool is a client stub, so nothing can execute. Side calls and other
      // independent requests never touch the session's schedule.
      const cacheKeepaliveKey = agentSessionId ? `${adapter.name}:${agentSessionId}` : undefined
      requestMeta.cacheKeepalive = undefined
      // Subagent and one-shot requests (title, summary, delegated children) are
      // neither tracked nor forgotten: an older V2 plugin sends compaction as a
      // subagent source under the primary key, which must keep its schedule.
      if (cacheKeepaliveKey && !isIndependentSession && !isSubagentRequest) {
        if (passthrough && profileSessionId && profile.type === "claude-max" && cacheKeepaliveEnabled()) {
          const keepaliveMcp = passthroughMcp
          requestMeta.cacheKeepalive = {
            key: cacheKeepaliveKey,
            recipe: {
              mappingKey: profileSessionId,
              createMcpServers: () => {
                if (!keepaliveMcp) return {}
                return { [keepaliveMcp.serverName]: keepaliveMcp.createServer() }
              },
              adapterName: adapter.name,
              profileId: profile.id,
              profileType: profile.type,
              benchSessionKey,
              model,
              requestModel: body.model || undefined,
            },
          }
        } else {
          cacheKeepalive.forget(cacheKeepaliveKey)
        }
      }
      // Deferred definitions are exactly those registered without alwaysLoad.
      const coreNames = pipelineCtx.coreToolNames ? [...pipelineCtx.coreToolNames] : undefined
      const deferredToolCount = passthroughMcp?.deferredToolNames.length ?? 0
      if (hasDeferredTools) {
        plog(`[PROXY] ${requestMeta.requestId} deferred=${deferredToolCount}/${toolCount} tools (core: ${coreNames?.join(",") ?? "none"})`)
      }

      // In passthrough mode: block ALL tools, capture them for forwarding (agent-agnostic).
      // In normal mode: delegate hook construction to the adapter.
      // PostToolUse hook tracks file changes from MCP tools (internal mode only).
      // Catches write, edit, AND bash redirects (>, >>, tee, sed -i).
      const mcpPrefix = `mcp__${adapter.getMcpServerName()}__`
      const trackFileChanges = !(process.env.MERIDIAN_NO_FILE_CHANGES ?? process.env.CLAUDE_PROXY_NO_FILE_CHANGES)
        && pipelineCtx.shouldTrackFileChanges
      const fileChangeHook = trackFileChanges ? createFileChangeHook(fileChanges, mcpPrefix) : undefined

      // Track tools discovered via ToolSearch (deferred tools that get called)
      const discoveredTools = new Set<string>()
      // Registered SDK names, which is what the raw PreToolUse tool_name holds.
      const deferredSdkToolNames = new Set(passthroughMcp?.deferredToolNames ?? [])
      // Client tool calls captured for the client, not the dropped repeats. A
      // lifted turn budget ends the query after the batch holding one
      // (stopAfterForwardedBatch). A dropped repeat must not end it: when the
      // CLI refuses a bare tool name, the turn has to reach max_turns, where
      // the refusal recovery hands the call over and evicts the session.
      const forwardedToolUseIds = new Set<string>()
      const isForwardedToolUse = (toolUseId: string) => forwardedToolUseIds.has(toolUseId)

      const priorityExposureHook = options.priorityAttemptExposure
        ? {
            matcher: "",
            hooks: [async (input: unknown) => {
              const toolName = input && typeof input === "object"
                ? Reflect.get(input, "tool_name")
                : undefined
              if (clientToolSearch || toolName !== "ToolSearch") markPriorityAttemptExposure(
                toolName === "StructuredOutput" ? "structured_output_tool" : "tool_use",
              )
              return {}
            }],
          }
        : undefined
      const sdkHooks = passthrough
        ? {
            PreToolUse: [{
              matcher: "",  // Match ALL tools
              hooks: [async (input: any) => {
                // Let the SDK handle ToolSearch internally for deferred tool loading.
                // ToolSearch is filtered from the response stream below.
                // Return {} — NOT undefined. SDK validates hook returns with Zod and
                // rejects undefined ("expected object, received undefined"), which also
                // cascades into "Reached maximum number of turns (2)". {} is the no-op.
                if (!clientToolSearch && input.tool_name === "ToolSearch") return {}
                // StructuredOutput is the SDK-internal tool that implements
                // native output_config.format — the CLI injects it whenever
                // outputFormat is set, and schema validation + retry live
                // inside the nested session. Denying it as a client
                // passthrough tool blocks the model from ever submitting its
                // result: the session burns to max_turns and the result
                // message arrives without structured_output (HTTP 500). Let
                // the SDK handle it internally, and never capture it as a
                // client tool_use.
                if (input.tool_name === "StructuredOutput") {
                  markPriorityAttemptExposure("structured_output_tool")
                  return {}
                }
                markPriorityAttemptExposure("tool_use")
                // Track deferred tools that were discovered via ToolSearch
                const toolName = resolveClientToolName(input.tool_name, passthroughMcp?.clientNameByAlias, passthroughMcpName)
                if (deferredSdkToolNames.has(input.tool_name)) {
                  discoveredTools.add(toolName)
                }
                // Normalize parameter names: the SDK system prompt references
                // built-in tools with snake_case params (file_path), but clients
                // may use camelCase (filePath). Remap when required fields are missing.
                const clientTool = requestTools.find((t: any) => t.name === toolName)
                // NOTE: agent-specific — normalize subagent_type for the client response.
                // Claude often sends PascalCase (e.g., "Explore") and aliases
                // (e.g., "general-purpose") that OpenCode rejects. We send the
                // canonical lowercase agent name that OpenCode's config declares.
                let toolInput = normalizeToolInput(input.tool_input, clientTool?.input_schema)
                // NOTE: agent-specific — preserve Task alias normalization.
                // Polytoken is exempt: its client owns agent orchestration and
                // validates subagent_type itself, so a payload that arrives as
                // "Explore" (or any other value Claude chose) must reach the
                // client unchanged instead of being rewritten to a
                // lowercase agent name OpenCode-style config would declare.
                if (
                  adapterBase !== "polytoken"
                  && toolName.toLowerCase() === "task"
                  && toolInput?.subagent_type
                  && typeof toolInput.subagent_type === "string"
                ) {
                  toolInput = { ...toolInput, subagent_type: resolveAgentAlias(toolInput.subagent_type, validAgentNames) }
                }
                // Decide whether to forward this captured tool_use, or drop it
                // as an artifact of the nested SDK's internal loop. In
                // passthrough the CLIENT executes tools and returns real
                // results, so the model should only emit ONE logical step of
                // tool calls per request — but Claude Code blocks each call and
                // lets the model keep going, so it fabricates results and loops.
                // Three cases collapse that loop back to the client-facing set:
                //   1. Exact re-emit (same name+input, fresh id): a blocked call
                //      re-surfaced on a later internal turn. Drop it, but keep
                //      collecting — a genuine parallel call to a DIFFERENT tool
                //      may still follow (robust to duplicate-before-distinct
                //      ordering). This is the #528 duplication.
                //   2. Same tool re-called with NEW args — LEGACY (kill switch
                //      only). #571 assumed genuine parallelism uses DISTINCT
                //      tool names, but "read three files" makes the model emit
                //      parallel same-tool calls in ONE assistant message; the
                //      drop + mid-hook SIGTERM cut the already-streamed second
                //      block (#552 "red reads": `read {}` aborted), skipped the
                //      session store, and pushed the follow-up onto a fresh
                //      replay full of "[your read ...]: Tool execution aborted"
                //      lines the model then disowned. With early stop, the
                //      fabricated-loop turns this rule guarded against never
                //      generate (the query stops the moment every deny is
                //      checkpointed), so same-tool-new-args calls are genuine
                //      parallelism and are captured. The drop remains only
                //      when the operator disables early stop.
                //   3. Forced single tool (tool_choice:{type:"tool"} / structured
                //      output): keep only the first call.
                // Cases 2 and 3 set sawDuplicateToolUse, the signal the non-
                // streaming loop uses to return the distinct set immediately
                // instead of draining the whole turn budget.
                const signature = toolUseSignature(toolName, toolInput)
                const isExactDuplicate = capturedSignatures.has(signature)
                // Once the real tool turn's checkpoint is complete, any later
                // call belongs to the hidden digest turn. Never add it to the
                // client-visible set, even when it uses a different tool/args.
                const isPostCheckpointCall = earlyStopFired
                const isSameToolRepeat = !earlyStopEnabled && !isExactDuplicate && capturedToolNames.has(toolName)
                const exceedsForcedSingle = forceSingleToolUse && capturedToolUses.length >= 1
                if (isExactDuplicate || isPostCheckpointCall) {
                  droppedToolUseIds.add(input.tool_use_id)
                  claudeLog("passthrough.duplicate_tool_use_dropped", {
                    name: toolName,
                    reason: isPostCheckpointCall ? "hidden_digest" : "exact_duplicate",
                  })
                } else if (isSameToolRepeat || exceedsForcedSingle) {
                  droppedToolUseIds.add(input.tool_use_id)
                  sawDuplicateToolUse = true
                  claudeLog("passthrough.extra_tool_use_dropped", {
                    name: toolName,
                    reason: exceedsForcedSingle ? "forced_single" : "same_tool_repeat",
                  })
                  // Every distinct tool_use for this exchange is captured and the
                  // model is now looping against blocked tools — kill the nested
                  // SDK session immediately instead of letting it generate denied
                  // retries until the turn budget runs out (#570). When this
                  // was verified, the CLI's hook-output schema stripped both
                  // `interrupt: true` and `continue: false`. Claude Code 2.1.296
                  // honours `continue: false`, but only once the current batch
                  // has resolved (stopAfterForwardedBatch), which is later than
                  // this abort. Aborting the query's controller SIGTERMs the
                  // subprocess; the abort-shaped termination is converted into a
                  // clean stop_reason:"tool_use" response by the recovery paths.
                  requestAbort.setCause("passthrough_single_step")
                  requestAbort.abort(PASSTHROUGH_SINGLE_STEP_ABORT_REASON)
                } else {
                  capturedSignatures.add(signature)
                  capturedToolNames.add(toolName)
                  if (!stream) noteToolUseOrder(input.tool_use_id)
                  capturedToolUses.push({
                    id: input.tool_use_id,
                    name: toolName,
                    input: toolInput,
                  })
                  forwardedToolUseIds.add(input.tool_use_id)
                }
                // The reason text is read by the model as the "tool result" of
                // a denied call. With a vague reason ("Forwarding to client for
                // execution") modern Claude tends to retry with a different
                // tool, burning the maxTurns budget. Be explicit about what
                // actually happened and that the model should stop here — see
                // telemetry for the failure mode this addresses.
                //
                // The reason MUST match the call's fate (#552): dropped calls
                // (same-tool repeat / forced single) are NOT forwarded, and a
                // false "result will be delivered" promise persists in the
                // resumed session's history — next turn the model remembers a
                // pending call whose result never arrives and misattributes
                // the results it does receive ("the read tool is returning
                // the wrong file").
                // Hold the deny until turn-1 generation completes — BOTH
                // modes (see holdDenyUntilTurnEnd above). Returning it
                // immediately lets the CLI cancel the in-flight generation and
                // behead any parallel call still generating after this one
                // (#625 streaming; #592 proved non-stream identically). The
                // streaming path flags turnGenerating from message_start; the
                // non-stream path pre-sets it per attempt and releases when
                // the turn's assistant message arrives in the iterator.
                // Skip when the query is already aborted (forced-single fired
                // requestAbort above — the subprocess is dying; holding would
                // only delay until the timeout).
                if (earlyStopEnabled && turnGenerating && !requestAbort.controller.signal.aborted) {
                  await holdDenyUntilTurnEnd()
                }
                if (isExactDuplicate || isPostCheckpointCall) {
                  return {
                    decision: "block" as const,
                    reason:
                      "This tool call has already been handled by the client-facing turn — do not repeat it. " +
                      "Do not call additional tools and do not generate further text — end your turn now.",
                  }
                }
                if (isSameToolRepeat || exceedsForcedSingle) {
                  return {
                    decision: "block" as const,
                    reason:
                      "This tool call was NOT executed and was not forwarded. Your earlier tool call(s) " +
                      "are being returned to the client now; their results arrive next turn. Re-issue this " +
                      "call after that if it is still needed. Do not call additional tools and do not " +
                      "generate further text — end your turn now.",
                  }
                }
                return {
                  decision: "block" as const,
                  reason: PASSTHROUGH_DENY_REASON,
                }
              }],
            }],
          }
        : {
            ...(pipelineCtx.sdkHooks ?? {}),
            ...(priorityExposureHook
              ? {
                  PreToolUse: [
                    priorityExposureHook,
                    ...(pipelineCtx.sdkHooks?.PreToolUse ?? []),
                  ],
                }
              : {}),
            ...(fileChangeHook ? { PostToolUse: [fileChangeHook] } : {}),
          }

        // Capture subprocess stderr for all paths — used to surface the real
        // failure message when the Claude subprocess exits with a non-zero code.
        const stderrLines: string[] = []
        const onStderr = (data: string) => {
          stderrLines.push(data.trimEnd())
          claudeLog("subprocess.stderr", { line: data.trimEnd() })
        }

        // The Claude Code executable this turn runs. Each path resolves it once,
        // inside its own error handling, and every attempt and recovery of the
        // turn reuses it: a change in Settings applies to the next turn, and a
        // turn already running keeps the binary it started with.
        let claudeExecutable = ""

        if (!stream) {
          const contentBlocks: Array<Record<string, unknown>> = []
          const compactions: Compaction[] = []
          const compactionNotes: string[] = []
          let assistantMessages = 0
          let passthroughToolTurnMessageId: string | undefined
          let hasStructuredOutput = false
          let structuredOutput: unknown
          const upstreamStartAt = Date.now()
          let firstChunkAt: number | undefined
          let currentSessionId: string | undefined = managedFreshTarget
            ? managedForkTarget?.sessionId
            : undefined

          // Build SDK UUID map: start with previously stored UUIDs (if resuming),
          // then capture new ones from the response. Declared outside try so
          // storeSession (in the finally/after block) can access it.
          // Start empty when there's no cached session — the while-loop below
          // pads to allMessages.length. Previously initialized as
          // `new Array(allMessages.length - 1).fill(null)` which threw
          // RangeError when allMessages.length was 0. Cold-start requests
          // are now also rejected at the entrypoint (#450) but the defensive
          // initializer keeps any future reentry safe.
          let sdkUuidMap: Array<string | null> = (isResume || sdkUndo) && cachedSession
            ? inheritSdkUuids(cachedSession, lineageResult, lineageMessages)
            : []
          // Pad to current message count (the last user message has no UUID yet)
          while (sdkUuidMap.length < replyPosition) sdkUuidMap.push(null)
          let currentClientAssistantUuid: string | null = null

          claudeLog("upstream.start", { mode: "non_stream", model })
          let lastUsage: TokenUsage | undefined
          let lastStopReason: string | undefined
          // Completeness oracle, the non-stream twin of the streaming path's
          // `streamedToolUseIds`. Built from content_block_start, so it names
          // every tool_use the turn actually produced — including calls whose
          // assistant fragment the iterator has not surfaced yet. Without it the
          // checkpoint can freeze on the fragments consumed so far and silently
          // drop the rest from the client-facing set.
          const streamedToolUseIds = new Set<string>()
          let nextPassthroughToolCallAssistantUuid: string | undefined
          let nextPassthroughToolCallIds: string[] | undefined
          let sawCanonicalResult = false
          let sawResultError = false
          let assistantRefusal: AssistantRefusal | null = null
          let mappingInvalidated = false
          const invalidateNonStreamMapping = async (): Promise<boolean> => {
            if (isIndependentSession || mappingInvalidated) return true
            const evicted = await evictSession(
              profileSessionId,
              profileScopedCwd,
              lineageMessages,
              mappingExpectedGeneration,
              managedForkPublished ? (currentSessionId ?? resumeSessionId) : (resumeSessionId ?? currentSessionId),
            )
            if (evicted) mappingInvalidated = true
            return evicted
          }
          const settleInterruptedNonStreamMapping = async (): Promise<boolean> => {
            if (
              options.priorityPublication
              && !options.priorityPublication.rollback
              && managedForkTarget
              && !managedForkPublished
            ) return true
            return invalidateNonStreamMapping()
          }
          const trackUncapturedTools = env("PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY") !== "0"
          const nonStreamToolBlockRecords = new Map<string, StreamedToolBlockRecord>()
          const activeNonStreamToolBlocks = new Map<number, StreamedToolBlockRecord>()
          const cliRejectedTools = new Map<string, { name: string; reason: CliToolRejectionReason }>()
          let nonStreamLastAttemptMaxTurns: number | undefined
          const resetNonStreamRejectionTracking = (): void => {
            nonStreamToolBlockRecords.clear()
            activeNonStreamToolBlocks.clear()
            cliRejectedTools.clear()
            nonStreamLastAttemptMaxTurns = undefined
          }

          try {
            claudeExecutable = await executableProbeOwner.run(requestAbort.controller.signal, resolveClaudeExecutableAsync)

            // Wrap SDK call with transparent retry for recoverable errors.
            // Both stale-UUID and rate-limit retries happen inside the generator,
            // so the message-processing loop doesn't need any retry logic.
            //
            // Rate-limit retry strategy:
            //   1. Strip [1m] context (immediate, different model tier)
            //   2. Backoff retries on base model (1s, 2s — exponential)
            const MAX_RATE_LIMIT_RETRIES = 2
            const RATE_LIMIT_BASE_DELAY_MS = envInt("RATE_LIMIT_BASE_DELAY_MS", 1000)

            const response = (async function* () {
              let rateLimitRetries = 0

              // Proactive: refresh the access token if it's within the buffer
              // of expiry. Best-effort — the reactive 401 path below picks up
              // anything this misses. Saves a round-trip on the common case
              // where the previous request left the token close to expiry.
              if (profileCredentialStore) {
                await ensureFreshToken(profileCredentialStore).catch(() => { /* reactive path handles */ })
              }

              let tokenRefreshed = false
              let didFreshBaseRetry = false
              let resumeRefusalRetries = 0
              let busySessionFork = false
              let sawUnresumableRefusal = false
              let managedCreationAttemptStarted = false
              let singleTurnCapLifted = false
              while (true) {
                compactions.length = 0
                compactionNotes.length = 0
                sawResultError = false
                assistantRefusal = null
                resetToolUseCausalOrder()
                if (managedForkTarget) {
                  if (managedCreationAttemptStarted) {
                    await rotateManagedCreationTarget("non_stream_retry")
                    if (managedFreshTarget) currentSessionId = managedForkTarget?.sessionId
                  }
                  managedCreationAttemptStarted = true
                }
                resetNonStreamRejectionTracking()
                // Track whether response content was yielded.
                // The SDK emits metadata (session_id etc.) before the API call;
                // only "assistant" messages represent actual response content.
                let didYieldContent = false
                // stderr emitted by THIS attempt's subprocess only — retries
                // must not re-match a previous attempt's refusal text.
                const attemptStderrStart = stderrLines.length
                // #592: non-stream has no message_start signal — turn 1 is by
                // definition generating from query start until its assistant
                // message arrives (release sites: assistant arrival in the
                // consumer loop, attempt error, loop exit).
                turnGenerating = true
                // The turn budget THIS attempt asked for. The cap-lift branch
                // below reissues only a turn the proxy itself capped at 1,
                // read from the options it built rather than inferred from the
                // SDK's "Reached maximum number of turns (N)" wording — which
                // is an optional parse, and would make an uncapped budget that
                // happens to report 1 look like the proxy's own cap.
                let attemptMaxTurns: number | undefined
                try {
                  if (resumeSessionId) resumedMappingMayBeAdvanced = true
                  const attemptQuery = buildQueryOptions({
                    prompt: makePrompt(), model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                    passthrough, stream: false, sdkAgents, passthroughMcp, cleanEnv: profileEnv, envOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse, liftSingleTurnCap: singleTurnCapLifted,
                    resumeSessionId, isUndo: sdkUndo, resumeSessionAtUuid: undoRollbackUuid ?? passthroughToolCallAssistantUuid, forkSession: busySessionFork || undefined, forkSessionId: managedForkTarget?.sessionId, sdkHooks, blockedTools: pipelineCtx.blockedTools, incompatibleTools: pipelineCtx.incompatibleTools, mcpServerName: adapter.getMcpServerName(), allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                    effort, thinking, taskBudget, outputFormat, betas, settingSources,
                    codeSystemPrompt: sdkFeatures.codeSystemPrompt, clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                    memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming, sharedMemory: sdkFeatures.sharedMemory,
                    webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                    claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                    maxBudgetUsd: sdkFeatures.maxBudgetUsd, maxOutputTokens: clientMaxOutputTokens, fallbackModel: sdkFeatures.fallbackModel,
                    sdkDebug: sdkFeatures.sdkDebug,
                    additionalDirectories: sdkFeatures.additionalDirectories
                      ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                      : undefined,
                    advisorModel,
                  }, requestAbort.controller)
                  attemptMaxTurns = attemptQuery.options.maxTurns
                  nonStreamLastAttemptMaxTurns = attemptMaxTurns
                  for await (const event of runSdkQueryAttempt(attemptQuery, requestAbort.controller.signal, requestMeta, "non_stream", managedSdkAttemptLocators())) {
                    // Capture Claude Max subscription quota updates emitted by
                    // the SDK as rate_limit_event. We snapshot them in this
                    // profile's slot of the (per-profile-scoped) rate limit
                    // store so /v1/usage/quota can return the latest live state.
                    if ((event as any).type === "rate_limit_event") {
                      rateLimitStore.record(profile.id, (event as any).rate_limit_info)
                    }
                    // Only count real assistant content — not SDK error messages
                    // (which arrive as type:"assistant" with an error field set).
                    // Counting error assistants as content would prevent retries.
                    if ((event as any).type === "assistant" && !(event as any).error) {
                      didYieldContent = true
                    }
                    yield event
                  }
                  return
                } catch (error) {
                  const errMsg = error instanceof Error ? error.message : String(error)

                  // #592: the attempt's subprocess is gone — release any deny
                  // still held for it so retries don't inherit dead holds.
                  releaseHeldDenies("non_stream_attempt_error")

                  // Tool hooks and structured output are committed exposure
                  // even when the iterator has not yielded assistant content.
                  if (didYieldContent || options.priorityAttemptExposure?.committed) throw error
                  if (retryReplayOverflow(errMsg)) continue

                  // Retry: the resume was refused, not answered. Both refusals
                  // that mean "not right now" — the session is busy, or it could
                  // not be opened at all — are produced in the exit window of
                  // this session's previous subprocess (early-stop drain or slow
                  // exit), with the session itself intact. Surfacing that would
                  // be a deterministic failure (the client's identical retry
                  // hits the same window) and evicting would destroy a live
                  // session, so wait for the stale process to exit and retry the
                  // SAME resume. A busy session can then be forked (full
                  // history, fresh id); an unresumable one offers nothing to
                  // branch and falls through to the replay below. The busy
                  // wording only ever arrives on stderr, and only matters where
                  // a resume was attempted, so the capture is read there alone.
                  const refusal = classifyResumeRefusal(error, resumeSessionId ? stderrLines.slice(attemptStderrStart).join("\n") : undefined)
                  if (refusal === "unresumable") sawUnresumableRefusal = true
                  if (resumeSessionId && (refusal === "busy" || refusal === "unresumable")) {
                    if (resumeRefusalRetries < RESUME_REFUSAL_MAX_RETRIES) {
                      resumeRefusalRetries++
                      claudeLog("session.resume_retry", { mode: "non_stream", refusal, attempt: resumeRefusalRetries, resumeSessionId })
                      plog(`[PROXY] ${requestMeta.requestId} resume refused (${refusal}), retrying ${resumeRefusalRetries}/${RESUME_REFUSAL_MAX_RETRIES}`)
                      await new Promise((resolve) => setTimeout(resolve, RESUME_REFUSAL_RETRY_DELAY_MS * resumeRefusalRetries))
                      continue
                    }
                    if (refusal === "busy" && !busySessionFork) {
                      await prepareManagedFork(resumeSessionId)
                      busySessionFork = true
                      claudeLog("session.busy_fork", { mode: "non_stream", resumeSessionId })
                      plog(`[PROXY] ${requestMeta.requestId} session still busy after ${RESUME_REFUSAL_MAX_RETRIES} retries — forking session`)
                      continue
                    }
                  }

                  // The session cannot serve this turn: a message it must hold
                  // is gone, or it refused to open and has now spent every
                  // retry. Reaching here after such a refusal means the budget
                  // is gone whatever the last attempt was refused with, so a
                  // wording that alternates cannot escape to the client. Evict
                  // and replay the history as a fresh session (one-shot).
                  // An auxiliary fork never owned the mapping: it replays
                  // fresh without evicting it.
                  if (refusal === "missing-message" || sawUnresumableRefusal) {
                    claudeLog("session.resume_replay", {
                      mode: "non_stream",
                      refusal,
                      rollbackUuid: undoRollbackUuid,
                      resumeSessionId,
                    })
                    plog(`[PROXY] ${requestMeta.requestId} session unusable (${refusal}), ${independentCause === "auxiliary-request" ? "replaying" : "evicting and replaying"} as fresh session`)
                    managedForkSuperseded = true
                    await abandonManagedFork("resume_replay")
                    await evictBeforeFreshFallback("resume")
                    await replaceWithFreshTarget("non_stream_resume_replay")
                    currentSessionId = managedForkTarget?.sessionId
                    sdkUuidMap.length = 0
                    for (let i = 0; i < replyPosition; i++) sdkUuidMap.push(null)
                    resetToolUseCausalOrder()
                    resetNonStreamRejectionTracking()
                    const attemptQuery = buildQueryOptions({
                      prompt: buildFreshPrompt(executionMessages, sanitizeOpts, renderReplayToolName, modelReplayBudget(), "non_stream_resume_replay", toolResultLimits),
                      model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                      passthrough, stream: false, sdkAgents, passthroughMcp, cleanEnv: profileEnv, envOverrides: requestEnvOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse,
                      resumeSessionId: undefined, isUndo: false, resumeSessionAtUuid: undefined, forkSessionId: managedForkTarget?.sessionId, sdkHooks, blockedTools: pipelineCtx.blockedTools, incompatibleTools: pipelineCtx.incompatibleTools, mcpServerName: adapter.getMcpServerName(), allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                      effort, thinking, taskBudget, outputFormat, betas, settingSources,
                      codeSystemPrompt: sdkFeatures.codeSystemPrompt, clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                    memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming, sharedMemory: sdkFeatures.sharedMemory,
                    webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                    claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                      maxBudgetUsd: sdkFeatures.maxBudgetUsd, maxOutputTokens: clientMaxOutputTokens, fallbackModel: sdkFeatures.fallbackModel,
                      sdkDebug: sdkFeatures.sdkDebug,
                      additionalDirectories: sdkFeatures.additionalDirectories
                        ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                        : undefined,
                      advisorModel,
                    }, requestAbort.controller)
                    nonStreamLastAttemptMaxTurns = attemptQuery.options.maxTurns
                    yield* runSdkQueryAttempt(attemptQuery, requestAbort.controller.signal, requestMeta, "non_stream_fresh", managedSdkAttemptLocators())
                    return
                  }

                  // Extra Usage required: strip [1m] and record 1-hour cooldown.
                  // mapModelToClaudeModel will skip [1m] for the next hour so
                  // subsequent requests don't each make one extra failed attempt.
                  // After the hour expires a single probe fires; if the user has
                  // enabled Extra Usage in the meantime it succeeds and the flag clears.
                  if (isExtraUsageRequiredError(errMsg) && hasExtendedContext(model)) {
                    const from = model
                    model = stripExtendedContext(model)
                    extendedContextDowngraded = true
                    rebudgetReplay("extra_usage_required")
                    recordExtendedContextUnavailable(profile.id)
                    claudeLog("upstream.context_fallback", {
                      mode: "non_stream",
                      from,
                      to: model,
                      reason: "extra_usage_required",
                    })
                    plog(`[PROXY] ${requestMeta.requestId} extra usage required for [1m], falling back to ${model} (skipping [1m] for 1h)`)
                    continue
                  }

                  if (isExtraUsageRequiredError(errMsg) && resumeSessionId && !didFreshBaseRetry) {
                    didFreshBaseRetry = true
                    claudeLog("upstream.session_fallback", {
                      mode: "non_stream",
                      model,
                      reason: "extra_usage_required_resume",
                    })
                    plog(`[PROXY] ${requestMeta.requestId} extra usage persisted on resumed ${model}, retrying as fresh session`)
                    managedForkSuperseded = true
                    await abandonManagedFork("fresh_model_fallback")
                    await evictBeforeFreshFallback("model")
                    await replaceWithFreshTarget("non_stream_model_fallback")
                    currentSessionId = managedForkTarget?.sessionId
                    sdkUuidMap.length = 0
                    for (let i = 0; i < replyPosition; i++) sdkUuidMap.push(null)
                    compactions.length = 0
                    compactionNotes.length = 0
                    sawResultError = false
                    assistantRefusal = null
                    resetToolUseCausalOrder()
                    resetNonStreamRejectionTracking()
                    const attemptQuery = buildQueryOptions({
                      prompt: buildFreshPrompt(executionMessages, sanitizeOpts, renderReplayToolName, modelReplayBudget(), "non_stream_model_fallback", toolResultLimits),
                      model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                      passthrough, stream: false, sdkAgents, passthroughMcp, cleanEnv: profileEnv, envOverrides: requestEnvOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse,
                      resumeSessionId: undefined, isUndo: false, resumeSessionAtUuid: undefined, forkSessionId: managedForkTarget?.sessionId, sdkHooks, blockedTools: pipelineCtx.blockedTools, incompatibleTools: pipelineCtx.incompatibleTools, mcpServerName: adapter.getMcpServerName(), allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                      effort, thinking, taskBudget, outputFormat, betas, settingSources,
                      codeSystemPrompt: sdkFeatures.codeSystemPrompt, clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                      memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming, sharedMemory: sdkFeatures.sharedMemory,
                    webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                    claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                      maxBudgetUsd: sdkFeatures.maxBudgetUsd, maxOutputTokens: clientMaxOutputTokens, fallbackModel: sdkFeatures.fallbackModel,
                      sdkDebug: sdkFeatures.sdkDebug,
                      additionalDirectories: sdkFeatures.additionalDirectories
                        ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                        : undefined,
                      advisorModel,
                    }, requestAbort.controller)
                    nonStreamLastAttemptMaxTurns = attemptQuery.options.maxTurns
                    yield* runSdkQueryAttempt(attemptQuery, requestAbort.controller.signal, requestMeta, "non_stream_fresh", managedSdkAttemptLocators())
                    return
                  }

                  // Expired OAuth token: refresh once and retry
                  if (isExpiredTokenError(errMsg) && !tokenRefreshed) {
                    tokenRefreshed = true
                    const refreshed = profileCredentialStore
                      ? await refreshOAuthToken(profileCredentialStore)
                      : false
                    if (refreshed) {
                      claudeLog("token_refresh.retrying", { mode: "non_stream" })
                      plog(`[PROXY] ${requestMeta.requestId} OAuth token expired — refreshed, retrying`)
                      continue
                    }
                    // Refresh failed — fall through and surface the error
                  }

                  // Rate-limit retry: first strip [1m] (free, different tier), then backoff
                  if (isRateLimitError(errMsg)) {
                    if (hasExtendedContext(model)) {
                      const from = model
                      model = stripExtendedContext(model)
                      extendedContextDowngraded = true
                      rebudgetReplay("rate_limit")
                      // Bench [1m] until the window resets. Without this the next
                      // request maps straight back to [1m], so one rate limit costs
                      // TWO model switches and a cold prompt cache in both directions
                      // — routinely more than the rate limit itself (#862).
                      //
                      // Benched for THIS SESSION, not the whole profile (#901): a
                      // harness running N children through one account had every
                      // sibling downgraded the instant one child was limited, and the
                      // switch cold-caches each of them. Extra Usage exhaustion is
                      // still profile-wide — that one really is account-scoped.
                      recordExtendedContextRateLimited(profile.id, priorityCooldownUntil(profile.id, Date.now()), benchSessionKey)
                      claudeLog("upstream.context_fallback", {
                        mode: "non_stream",
                        from,
                        to: model,
                        reason: "rate_limit",
                      })
                      plog(`[PROXY] ${requestMeta.requestId} rate-limited on [1m], retrying with ${model}`)
                      continue
                    }
                    if (rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
                      rateLimitRetries++
                      const delay = RATE_LIMIT_BASE_DELAY_MS * Math.pow(2, rateLimitRetries - 1)
                      claudeLog("upstream.rate_limit_backoff", {
                        mode: "non_stream",
                        model,
                        attempt: rateLimitRetries,
                        maxAttempts: MAX_RATE_LIMIT_RETRIES,
                        delayMs: delay,
                      })
                      plog(`[PROXY] ${requestMeta.requestId} rate-limited on ${model}, retry ${rateLimitRetries}/${MAX_RATE_LIMIT_RETRIES} in ${delay}ms`)
                      await new Promise(r => setTimeout(r, delay))
                      continue
                    }
                  }

                  // Same lower boundary as the streaming path: a capped turn
                  // that produced nothing spent the single-turn budget without
                  // reaching the tool boundary the cap exists to stop at.
                  // Nothing was yielded (guarded above), so reissue it once
                  // with the cap lifted rather than answering an empty turn.
                  //
                  // Only for a turn this proxy capped at 1 (`attemptMaxTurns`):
                  // a turn that burned a real multi-turn budget would be
                  // reissued into an identical attempt.
                  if (
                    passthrough &&
                    !singleTurnCapLifted &&
                    attemptMaxTurns === 1 &&
                    capturedToolUses.length === 0 &&
                    extractSdkTermination(errMsg).reason === "max_turns" &&
                    singleTurnCapLiftRaisesBudget(hasDeferredTools, advisorModel)
                  ) {
                    singleTurnCapLifted = true
                    claudeLog("passthrough.single_turn_cap_lifted", { mode: "non_stream", model })
                    diagnosticLog.session(
                      `${requestMeta.requestId} single_turn_cap_lifted mode=non_stream model=${model} ` +
                      `resume=${Boolean(resumeSessionId)}`,
                      requestMeta.requestId,
                    )
                    plog(`[PROXY] ${requestMeta.requestId} capped turn produced nothing — retrying with the turn cap lifted`)
                    continue
                  }

                  throw error
                }
              }
            })()

            for await (const message of response) {
              observePriorityAttemptMessage(message)
              // Capture session ID from SDK messages
              const observedSessionId = (message as { session_id?: unknown }).session_id
              if (typeof observedSessionId === "string" && observedSessionId) {
                const returnedSessionId = observedSessionId
                currentSessionId = managedFreshTarget && managedForkTarget && !managedForkSuperseded
                  ? managedForkTarget.sessionId
                  : returnedSessionId
                validateManagedForkResult(returnedSessionId)
              }
              const compaction = extractCompaction(message)
              if (compaction) {
                logCompaction(compaction, requestMeta.requestId)
                claudeLog("session.context_compacted", {
                  mode: "non_stream",
                  trigger: compaction.trigger,
                  preTokens: compaction.preTokens,
                  postTokens: compaction.postTokens,
                  durationMs: compaction.durationMs,
                })
                if (!earlyStopFired) {
                  compactions.push(compaction)
                  if (compactionNoteEnabled) compactionNotes.push(formatCompactionNote(compaction))
                }
              }
              // Passthrough single-turn guard: once the model re-emits a call it
              // already made (detected in the PreToolUse hook between turns), it
              // has stopped making progress and is looping against the blocked
              // tool. Every distinct tool_use for this exchange is already in
              // capturedToolUses, so stop draining the SDK's internal loop —
              // this returns the full parallel set while avoiding the maxTurns
              // exhaustion that otherwise 500s a client-driven tool loop.
              if (passthrough && sawDuplicateToolUse) {
                claudeLog("passthrough.loop_break", { mode: "non_stream", assistantMessages, captured: capturedToolUses.length })
                break
              }
              // Checkpoint settlement: the deny tool_results identify when all
              // visible calls have been handled. Freeze that assistant boundary,
              // then keep draining; iterator observation alone is not durable.
              if (
                passthrough &&
                message.type === "assistant" &&
                !earlyStopFired
              ) {
                // Non-stream can expose a parallel tool turn as several
                // assistant fragments, and a deny for call N can precede the
                // assistant metadata for call N+1. Keep extending the candidate
                // until the full client-visible ID set is covered; internal and
                // duplicate calls are filtered by noteAssistantMessage.
                noteAssistantMessage(earlyStop, message, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)
              } else if (passthrough && message.type === "user" && !earlyStopFired) {
                noteUserContent(earlyStop, (message as any).message?.content)
              }
              if (
                passthrough &&
                !earlyStopFired &&
                (message.type === "assistant" || message.type === "user")
              ) {
                // The completeness gate the streaming path already applies:
                // generation has ended AND the tracker has caught up with every
                // tool_use the wire actually carried. Recheck after both sides:
                // all denies can arrive before the last assistant fragment.
                const turnComplete = sawTurnBoundarySignal
                  ? !turnGenerating && trackerCoversStreamedCalls(earlyStop, streamedToolUseIds)
                  : true // nothing to gate on — settle on the tracker alone
                if (earlyStopEnabled && turnComplete && shouldEarlyStop(earlyStop)) {
                  nextPassthroughToolCallAssistantUuid = settledToolCallAssistantUuid(earlyStop)
                  nextPassthroughToolCallIds = [...earlyStop.expected].filter(id => !droppedToolUseIds.has(id))
                  earlyStopFired = true
                  // A digest hook can race just ahead of iterator consumption.
                  // Retain only calls proven to belong to the visible assistant
                  // checkpoint; later hooks see earlyStopFired and are dropped.
                  for (let i = capturedToolUses.length - 1; i >= 0; i--) {
                    if (!earlyStop.expected.has(capturedToolUses[i]!.id)) capturedToolUses.splice(i, 1)
                  }
                  // The iterator boundary is not a durability acknowledgement.
                  // Keep consuming through the hidden digest and canonical SDK
                  // result before storing this assistant checkpoint.
                  claudeLog("passthrough.checkpoint_ready", {
                    mode: "non_stream",
                    captured: capturedToolUses.length,
                    toolCallAssistantUuid: nextPassthroughToolCallAssistantUuid,
                  })
                }
              }
              // Track CLI-rejected unparseable JSON tool calls on non-streaming
              // passthrough turns so a max_turns (1) failure surfaces an
              // actionable error instead of leaking the raw turn-cap string.
              if (passthrough && trackUncapturedTools && message.type === "user") {
                for (const { id, name, reason } of cliRejectedToolResultDetails(message.message.content)) {
                  cliRejectedTools.set(id, {
                    name: resolveClientToolName(name, passthroughMcp?.clientNameByAlias, passthroughMcpName),
                    reason,
                  })
                }
              }
              if (passthrough && trackUncapturedTools && message.type === "stream_event") {
                const rawEvent = message.event as {
                  type?: unknown
                  index?: unknown
                  content_block?: { type?: unknown; id?: unknown; name?: unknown; input?: unknown }
                  delta?: { type?: unknown; partial_json?: unknown }
                } | undefined
                const rawEventType = rawEvent?.type
                const rawEventIndex = typeof rawEvent?.index === "number" ? rawEvent.index : undefined
                if (rawEventType === "message_start") {
                  activeNonStreamToolBlocks.clear()
                } else if (
                  rawEventType === "content_block_start" &&
                  isClientForwardedToolUse(rawEvent?.content_block, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)
                ) {
                  const rawBlock = rawEvent.content_block
                  const startedInput = (rawBlock as { input?: unknown }).input
                  const record: StreamedToolBlockRecord = {
                    id: rawBlock.id,
                    name: resolveClientToolName(rawBlock.name, passthroughMcp?.clientNameByAlias, passthroughMcpName),
                    json: "",
                    startedInputObject: startedInput !== undefined && startedInput !== null,
                    forwardedStart: true,
                    naturalStop: false,
                  }
                  nonStreamToolBlockRecords.set(rawBlock.id, record)
                  if (rawEventIndex !== undefined) activeNonStreamToolBlocks.set(rawEventIndex, record)
                } else if (
                  rawEventType === "content_block_delta" &&
                  rawEventIndex !== undefined &&
                  rawEvent?.delta?.type === "input_json_delta" &&
                  typeof rawEvent.delta.partial_json === "string"
                ) {
                  const record = activeNonStreamToolBlocks.get(rawEventIndex)
                  if (record) record.json += rawEvent.delta.partial_json
                } else if (rawEventType === "content_block_stop" && rawEventIndex !== undefined) {
                  const record = activeNonStreamToolBlocks.get(rawEventIndex)
                  if (record) record.naturalStop = true
                  activeNonStreamToolBlocks.delete(rawEventIndex)
                }
              }
              // #592/#625: the turn-generation boundary, observable here because
              // passthrough requests partial messages on both paths. An assistant
              // message is NOT this boundary: the CLI emits one per tool-use
              // block, so releasing there frees the denies while later parallel
              // blocks are still generating, and those denies cancel the
              // in-flight request — beheading calls 2..N and freezing the
              // checkpoint on call 1.
              if (message.type === "stream_event") {
                noteGenerationEvent()
                const event = message.event
                const eventType = event?.type
                if (eventType === "message_delta" || eventType === "message_stop") {
                  sawTurnBoundarySignal = true
                  releaseHeldDenies(eventType)
                } else if (eventType === "message_start") {
                  sawTurnBoundarySignal = true
                  turnGenerating = true
                } else if (passthrough && eventType === "content_block_start") {
                  // The predicate the tracker arms `expected` with, so the two
                  // sets are comparable by construction.
                  const block = event.content_block
                  if (isClientForwardedToolUse(block, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)) {
                    streamedToolUseIds.add(block.id)
                    noteToolUseOrder(block.id)
                  }
                }
              }
              if (message.type === "assistant") {
                assistantRefusal = assistantRefusalOf(message)
                if (!sawTurnBoundarySignal) releaseHeldDenies("assistant_message")
                assistantMessages += 1
                const hasVisibleToolUse = passthrough && contentBlocks.some(b => b.type === "tool_use")
                const hasVisibleClientCall = passthrough && contentBlocks.some(b =>
                  isClientForwardedToolUse(b, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch))
                const messageId = message.message.id
                const samePassthroughToolResponse =
                  typeof messageId === "string" && messageId.length > 0 &&
                  messageId === passthroughToolTurnMessageId
                const isPassthroughTurn2 = hasVisibleToolUse && !samePassthroughToolResponse
                if (!hasVisibleClientCall || samePassthroughToolResponse) {
                  sdkUuidMap = withClientAssistantUuid(
                    sdkUuidMap,
                    replyPosition,
                    (message as any).uuid
                  )
                  currentClientAssistantUuid = sdkUuidMap[replyPosition] ?? null
                }
                if (!firstChunkAt) {
                  firstChunkAt = Date.now()
                  // Anchored on the attempt that produced this chunk, not on
                  // the handler's start: a request that replayed or failed
                  // over would otherwise report the abandoned attempts as TTFB.
                  requestMeta.ttfbMs ??= firstChunkAt - (requestMeta.currentSdkStartedAt ?? firstChunkAt)
                  claudeLog("upstream.first_chunk", {
                    mode: "non_stream",
                    model,
                    ttfbMs: requestMeta.ttfbMs
                  })
                }

                // Preserve content blocks, with two passthrough-specific guards:
                //
                // 1. Stop-after-tool-use: in passthrough mode the SDK runs 2 turns
                //    (maxTurns:2 is required to avoid SDK crash). Turn 1 is the real
                //    response containing the client's tool_use blocks. Turn 2 is an
                //    SDK artefact — Claude receives a blank tool result and generates
                //    a prose summary ("The edit has been forwarded..."). That Turn 2
                //    content must NOT be forwarded; it confuses the client into
                //    showing prose instead of executing + diff-rendering the tool_use.
                //
                // 2. Strip thinking blocks: type:"thinking" / type:"redacted_thinking"
                //    contain an encrypted signature that is only valid inside Claude's
                //    native context. Non-native clients (OpenCode, GPT-compat) have no
                //    renderer for them and may misinterpret or choke on the signature.
                if (isPassthroughTurn2) {
                  // Skip all content from Turn 2 onwards in passthrough mode
                  claudeLog("passthrough.turn2_skipped", { mode: "non_stream", assistantMessages })
                } else {
                  for (const block of message.message.content) {
                    const b = block as unknown as Record<string, unknown>
                    // Filter ToolSearch from non-streaming passthrough responses
                    if (b.type === "tool_use" && typeof b.name === "string" && isSdkToolSearchCall(b.name, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)) {
                      claudeLog("passthrough.toolsearch_filtered", { mode: "non_stream" })
                      continue
                    }
                    // Internal chat clients (Cherry Studio): the SDK executed
                    // WebSearch/WebFetch itself. Hide the internal tool_use (the
                    // client can't run it and would loop) and strip thinking the
                    // client can't render — leave only the final grounded answer.
                    if (pipelineCtx.hidesInternalTools) {
                      if (b.type === "tool_use") {
                        claudeLog("internal_tool.hidden", { mode: "non_stream", name: (b as any).name })
                        continue
                      }
                      if ((b.type === "thinking" || b.type === "redacted_thinking") && !sdkFeatures.thinkingPassthrough) {
                        claudeLog("internal_tool.thinking_stripped", { mode: "non_stream", type: b.type })
                        continue
                      }
                    }
                    // Strip thinking blocks — meaningless to non-native clients
                    if (passthrough && !pipelineCtx.supportsThinking && !sdkFeatures.thinkingPassthrough && (b.type === "thinking" || b.type === "redacted_thinking")) {
                      claudeLog("passthrough.thinking_stripped", { mode: "non_stream", type: b.type })
                      continue
                    }
                    // In passthrough mode, strip MCP prefix from tool names
                    if (passthrough && b.type === "tool_use" && typeof b.name === "string") {
                      b.name = resolveClientToolName(b.name as string, passthroughMcp?.clientNameByAlias, passthroughMcpName)
                    }
                    if (passthrough && b.type === "tool_use") noteToolUseOrder(b.id)
                    contentBlocks.push(b)
                  }
                }
                // Capture token usage from the assistant message
                const msgUsage = message.message.usage as TokenUsage | undefined
                if (msgUsage) lastUsage = { ...lastUsage, ...msgUsage }
                if (passthrough && !hasVisibleToolUse && contentBlocks.some(b => b.type === "tool_use")) {
                  passthroughToolTurnMessageId = typeof messageId === "string" && messageId.length > 0 ? messageId : undefined
                }
                if (!isPassthroughTurn2 && typeof message.message.stop_reason === "string") {
                  // Hidden digest turns are consumed only for durability; they
                  // must not replace the client-visible tool_use stop reason.
                  lastStopReason = message.message.stop_reason
                }
              }
              // The SDK emits a `result` message at the end of every non-streaming
              // request with the authoritative aggregate usage across all internal
              // iterations (top-level output_tokens is the sum, plus an
              // iterations[] breakdown). The per-assistant-message usage only
              // reports the LAST iteration's snapshot — which produces visibly
              // wrong output_tokens (typically 1) for any non-trivial response.
              // Prefer the result usage when present. See issue #449.
              if (message.type === "result") {
                sawCanonicalResult = true
                if ((message as { is_error?: unknown }).is_error === true) sawResultError = true
                const resultUsage = (message as { usage?: unknown }).usage as TokenUsage | undefined
                if (resultUsage) {
                  lastUsage = { ...lastUsage, ...resultUsage }
                }
                if (outputFormat && "structured_output" in message) {
                  hasStructuredOutput = true
                  structuredOutput = message.structured_output
                }
              }
            }

            // #592: safety net — any deny still held at loop exit belongs to
            // a turn that is no longer generating.
            releaseHeldDenies("non_stream_loop_exit")

            claudeLog("upstream.completed", {
              mode: "non_stream",
              model,
              assistantMessages,
              durationMs: Date.now() - upstreamStartAt
            })
            if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
            // Accumulate discovered tools into the session-level set
            const sessId = currentSessionId || resumeSessionId
            // A turn that completed is proof the session can still make
            // progress, so its stall streak starts over.
            idleStalls.clear(idleStallSessionKey)
            if (sessId && discoveredTools.size > 0) {
              if (!sessionDiscoveredTools.has(sessId)) sessionDiscoveredTools.set(sessId, new Set())
              for (const t of discoveredTools) sessionDiscoveredTools.get(sessId)!.add(t)
              const newNames = [...discoveredTools].join(", ")
              const allNames = [...sessionDiscoveredTools.get(sessId)!]
              plog(`[PROXY] ${requestMeta.requestId} discovered=${discoveredTools.size} (${newNames}) session_total=${allNames.length}`)
            }
          } catch (error) {
            // Revocation blocks publication, not mandatory cleanup. A resumed
            // non-stream turn interrupted by shutdown must not leave its source
            // mapping available for another process to resume.
            const failedResumedTurn = isResume && !managedForkTarget && !sawCanonicalResult
            if (
              (requestAbort.controller.signal.aborted || durableWritesRevoked || failedResumedTurn)
              && !isIndependentSession
            ) {
              if (!(await settleInterruptedNonStreamMapping())) {
                throw new Error("Shared session mapping changed before interrupted non-stream invalidation")
              }
              claudeLog("session.interrupted_mapping_evicted", {
                mode: "non_stream",
                reason: failedResumedTurn ? "noncanonical_resume" : "request_abort",
              })
            }
            // #592: mirror the loop-exit release on the failure path.
            releaseHeldDenies("non_stream_error")
            if (
              !isIndependentSession &&
              passthrough && capturedToolUses.length > 0 && !sawCanonicalResult
            ) {
              // A failed durability drain must not leave either a newly cached
              // checkpoint or an older mapping behind for the advanced client.
              if (!(await settleInterruptedNonStreamMapping())) {
                throw new Error("Shared session mapping changed before non-stream recovery invalidation")
              }
              claudeLog("passthrough.noncanonical_session_evicted", { mode: "non_stream", reason: "drain_error" })
            }
            const stderrOutput = stderrLines.join("\n").trim()
            if (stderrOutput && error instanceof Error && !error.message.includes(stderrOutput)) {
              error.message = `${error.message}\nSubprocess stderr: ${stderrOutput}`
            }
            // Graceful recovery — the non-streaming counterpart of the streaming
            // path's canRecoverAsToolUse branch. If the SDK hit its turn cap (or
            // was aborted) but the PreToolUse hook already captured tool_use
            // blocks, the client has everything it needs to run the tools and
            // drive the next turn. Fall through to the merge + normal response
            // build below instead of surfacing a 500. Distinct-only captures
            // that never triggered the loop-break (e.g. wide parallel exceeding
            // the turn budget) land here.
            const sdkTerm = extractSdkTermination(error instanceof Error ? error.message : String(error))
            const idleVerdict = error instanceof UpstreamIdleError
              ? idleStalls.record(
                  idleStallSessionKey,
                  UPSTREAM_IDLE_MS,
                  error.sinceLastMs,
                  { key: idleRequestKey, now: performance.now() },
                )
              : undefined
            const canRecoverAsToolUse = canRecoverCapturedToolUses({
              reason: sdkTerm.reason,
              passthrough,
              capturedToolUses: capturedToolUses.length,
              // No client-disconnect abort reaches this path.
              abortIsOurs: true,
            })
            if (canRecoverAsToolUse) {
              if (idleVerdict) {
                idleStalls.clear(idleStallSessionKey)
              }
              diagnosticLog.session(
                `${requestMeta.requestId} sdk_termination_recovered ${formatSdkTermination(sdkTerm, {
                  model, requestSource, isResume, hasDeferredTools, sdkSessionId: currentSessionId || resumeSessionId,
                  abort: requestAbort.abortSnapshot(),
                })} captured=${capturedToolUses.length}`,
                requestMeta.requestId,
              )
              claudeLog("passthrough.max_turns_recovered", {
                mode: "non_stream",
                reason: sdkTerm.reason,
                captured: capturedToolUses.length,
              })
              // The success-path logUsage sits inside the try we just threw
              // out of, so without this a capped tool turn — now the ordinary
              // shape of a non-streaming passthrough turn — reports its spend
              // to telemetry but never to the operator tailing the log. Safe
              // from double-logging for exactly the same reason: the throw
              // means the success-path call never ran.
              if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
              // Do not rethrow — execution continues into the merge block, which
              // backfills contentBlocks from capturedToolUses and builds a clean
              // stop_reason:"tool_use" response.
            } else if (clientMaxOutputTokens && isOutputTokenCapExceeded(error instanceof Error ? error.message : String(error ?? ""))) {
              // The client's own `max_tokens` stopped generation (#874). The
              // API really did cap the turn, so the content that arrived is a
              // complete truncated response — not a partial one we invented —
              // and the SDK session holds the same text, so resume stays
              // consistent. Report the stop reason the wire defines for this
              // instead of answering a satisfiable request with a 500.
              lastStopReason = "max_tokens"
              claudeLog("upstream.output_cap_truncated", {
                mode: "non_stream",
                cap: clientMaxOutputTokens,
                blocks: contentBlocks.length,
              })
              plog(`[PROXY] ${requestMeta.requestId} output capped at client max_tokens=${clientMaxOutputTokens} — reporting stop_reason=max_tokens`)
              if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
            } else if (passthrough && sdkTerm.reason === "max_turns" && hasTruncatableText(contentBlocks)) {
              // The turn hit its budget without producing a forwardable tool
              // call, but it did produce visible text. Throwing here would answer a
              // 200-able turn with a 500 — and the streaming path already does
              // the honest thing instead, reporting the turn as truncated. Match
              // it: `max_tokens` is the signal a client can act on (retry or
              // continue), where a 500 is a dead end and `end_turn` would be the
              // silent-turn lie #768 exists to prevent.
              //
              // Reachable before this change too (any max_turns with nothing
              // captured), just rarer while the budget was 3. The single-turn
              // cap makes max_turns the ordinary terminal state, so the
              // degradation has to be honest rather than incidental.
              lastStopReason = "max_tokens"
              claudeLog("passthrough.capped_turn_truncated", {
                mode: "non_stream",
                blocks: contentBlocks.length,
              })
              plog(`[PROXY] ${requestMeta.requestId} capped turn produced no forwardable tool call — reporting as truncated`)
              if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
            } else {
              const nonStreamRawErrMsg = error instanceof Error ? error.message : String(error)
              const nonStreamToolBlocks = [...nonStreamToolBlockRecords.values()]
              const nonStreamAssistantToolCalls = contentBlocks.flatMap((block) => {
                if (block.type !== "tool_use") return []
                return [{
                  id: typeof block.id === "string" ? block.id : "",
                  name: typeof block.name === "string" ? block.name : "",
                }]
              })
              const nonStreamUnparseableError = trackUncapturedTools
                ? unparseableToolJsonRejectionError({
                    reason: sdkTerm.reason,
                    passthrough,
                    attemptedMaxTurns: nonStreamLastAttemptMaxTurns,
                    capturedToolUses: capturedToolUses.length,
                    toolCalls: [...nonStreamToolBlocks, ...nonStreamAssistantToolCalls],
                    streamedBlocks: nonStreamToolBlocks.length > 0 ? nonStreamToolBlocks : undefined,
                    cliRejections: cliRejectedTools,
                    requireIncompleteJsonVeto: false,
                    classifiedError: classifyBookkeepingFailure(error, nonStreamRawErrMsg, model),
                  })
                : undefined
              if (nonStreamUnparseableError) {
                const sawIncompleteJson = nonStreamToolBlocks.some(block => streamedToolBlockVeto(block) === "incomplete_json")
                const diagnosticSuffix = sawIncompleteJson
                  ? `uncaptured_veto=incomplete_json cli_rejected=${cliRejectedTools.size}`
                  : `cli_rejected=${cliRejectedTools.size} cli_rejected_reason=unparseable_json`
                claudeLog("upstream.failed", {
                  mode: "non_stream",
                  model,
                  durationMs: Date.now() - upstreamStartAt,
                  error: nonStreamRawErrMsg,
                  ...(sawIncompleteJson ? { uncapturedVeto: "incomplete_json" } : {}),
                  cliRejected: cliRejectedTools.size,
                  ...(stderrOutput ? { stderr: stderrOutput } : {}),
                })
                throw new UnparseableToolJsonError(nonStreamUnparseableError, nonStreamRawErrMsg, diagnosticSuffix)
              }
              const isNonStreamFencedErr = error !== null && typeof error === "object" && fencedCleanupErrors.has(error)
              claudeLog("upstream.failed", {
                mode: "non_stream",
                model,
                durationMs: Date.now() - upstreamStartAt,
                error: isNonStreamFencedErr
                  ? (error instanceof Error ? error.message : "session turn fenced after cleanup failure (unknown_error)")
                  : nonStreamRawErrMsg,
                ...(stderrOutput ? { stderr: stderrOutput } : {})
              })
              throw idleVerdict ? new IdleStallCeilingError(idleVerdict) : error
            }
          }

          if (outputFormat) {
            if (!hasStructuredOutput) {
              throw new Error("Structured output was requested but the SDK returned no structured_output result")
            }
            contentBlocks.splice(0, contentBlocks.length, {
              type: "text",
              text: structuredOutputText(structuredOutput),
            })
          }

          // In passthrough mode, merge captured tool_use blocks from the hook.
          // The PreToolUse hook normalizes tool input (e.g., subagent_type casing,
          // parameter name mapping). If the SDK already included the tool_use in
          // its content blocks, replace the input with the normalized version.
          // If the SDK omitted it (blocked tools may not appear), insert it at
          // its first-seen causal position relative to existing tool_use blocks.
          // Also strip calls the hook dropped and enforce forceSingleToolUse
          // even when overflow calls skipped PreToolUse (e.g. CLI-refused
          // parallel calls accepted from the same response).
          if (passthrough && (capturedToolUses.length > 0 || droppedToolUseIds.size > 0 || forceSingleToolUse)) {
            // Strip calls the hook dropped — the model was told they were NOT
            // forwarded ("do not repeat" / forced-single overflow), so
            // delivering them anyway diverges the client's view from the
            // session history (#552) and hands generateObject multiple
            // structured calls where it requires exactly one.
            if (droppedToolUseIds.size > 0) {
              for (let i = contentBlocks.length - 1; i >= 0; i--) {
                const b = contentBlocks[i]!
                if (b.type === "tool_use" && typeof b.id === "string" && droppedToolUseIds.has(b.id)) {
                  contentBlocks.splice(i, 1)
                }
              }
            }
            const capturedById = new Map(capturedToolUses.map(tu => [tu.id, tu]))
            for (const block of contentBlocks) {
              if (block.type === "tool_use" && typeof block.id === "string" && capturedById.has(block.id)) {
                const captured = capturedById.get(block.id)!
                block.name = captured.name
                block.input = captured.input
                capturedById.delete(block.id)
              }
            }
            // Insert any remaining captured tool_use blocks not in content at
            // their first-seen causal position relative to existing tool_use
            // blocks rather than blindly appending at the tail.
            const orderOf = (id: string): number => toolUseCausalOrder.get(id) ?? Number.POSITIVE_INFINITY
            const remainingCaptured = [...capturedById.values()].sort((a, b) => {
              const orderA = orderOf(a.id)
              const orderB = orderOf(b.id)
              if (orderA === orderB) return 0
              return orderA < orderB ? -1 : 1
            })
            for (const tu of remainingCaptured) {
              const block: Record<string, unknown> = {
                type: "tool_use",
                id: tu.id,
                name: tu.name,
                input: tu.input,
              }
              const tuOrder = toolUseCausalOrder.get(tu.id)
              if (tuOrder === undefined) {
                contentBlocks.push(block)
                continue
              }
              const insertIndex = contentBlocks.findIndex((existing) => {
                if (existing.type !== "tool_use") return false
                const existingOrder = typeof existing.id === "string"
                  ? toolUseCausalOrder.get(existing.id)
                  : undefined
                return existingOrder !== undefined && existingOrder > tuOrder
              })
              if (insertIndex === -1) {
                contentBlocks.push(block)
              } else {
                contentBlocks.splice(insertIndex, 0, block)
              }
            }
            if (forceSingleToolUse) {
              let keptToolUse = false
              let keptToolUseId: string | undefined
              const overflowIds = new Set<string>()
              let splicedAny = false
              for (let i = 0; i < contentBlocks.length; ) {
                const b = contentBlocks[i]!
                if (b.type !== "tool_use") {
                  i += 1
                  continue
                }
                const blockId = typeof b.id === "string" && b.id.length > 0 ? b.id : undefined
                if (!keptToolUse) {
                  keptToolUse = true
                  keptToolUseId = blockId
                  i += 1
                  continue
                }
                contentBlocks.splice(i, 1)
                splicedAny = true
                if (blockId && blockId !== keptToolUseId) {
                  overflowIds.add(blockId)
                  droppedToolUseIds.add(blockId)
                }
                claudeLog("passthrough.extra_tool_use_dropped", {
                  name: typeof b.name === "string" ? b.name : undefined,
                  reason: "forced_single",
                })
              }
              if (splicedAny) {
                sawDuplicateToolUse = true
                if (overflowIds.size > 0) {
                  for (let i = capturedToolUses.length - 1; i >= 0; i--) {
                    if (overflowIds.has(capturedToolUses[i]!.id)) {
                      capturedToolUses.splice(i, 1)
                    }
                  }
                }
              }
            }
          }

          // Determine stop_reason: use content-based heuristic for standard cases,
          // but preserve non-standard upstream values like pause_turn (advisor flows)
          const hasToolUse = contentBlocks.some((b) => b.type === "tool_use")
          const heuristicStopReason = hasToolUse ? "tool_use" : "end_turn"
          const stopReason = lastStopReason && lastStopReason !== "end_turn" && lastStopReason !== "tool_use"
            ? lastStopReason
            : heuristicStopReason

          // Append file change summary:
          // - Internal mode: fileChanges populated by PostToolUse hook
          // - Passthrough mode: scan body.messages for executed tool_use blocks
          if (trackFileChanges) {
            if (passthrough && stopReason === "end_turn" && pipelineCtx.extractFileChangesFromToolUse) {
              const passthroughChanges = extractFileChangesFromMessages(
                body.messages || [],
                pipelineCtx.extractFileChangesFromToolUse
              )
              fileChanges.push(...passthroughChanges)
            }
            const fileChangeSummary = formatFileChangeSummary(fileChanges)
            if (fileChangeSummary) {
              const lastTextBlock = [...contentBlocks].reverse().find((b) => b.type === "text")
              if (lastTextBlock) {
                lastTextBlock.text = (lastTextBlock.text as string) + fileChangeSummary
              } else {
                contentBlocks.push({ type: "text", text: fileChangeSummary.trimStart() })
              }
              claudeLog("response.file_changes", { mode: "non_stream", count: fileChanges.length })
            }
          }

          // Opt-in tool-result and compaction notes: prepend to the first real
          // assistant text block only, so tool-only turns, empty-response
          // fallbacks, auxiliary/keyless requests, and structured outputs never
          // receive proxy prose. A compaction-only turn (e.g. manual `/compact`)
          // answers with its note when opted in instead of a generic fallback.
          const firstModelTextBlock = contentBlocks.find(
            (b): b is { type: "text"; text: string } => b.type === "text" && typeof b.text === "string" && b.text.length > 0,
          )
          if (!outputFormat && firstModelTextBlock) {
            let leadingPrefix = ""
            if (withheldNote) {
              leadingPrefix += withheldNote
              claudeLog("response.tool_results_withheld", { mode: "non_stream", count: cappedToolResults.liveCuts.length })
            }
            if (compactionNotes.length > 0 && !sawResultError && !assistantRefusal) {
              leadingPrefix += compactionNotes.join("")
              claudeLog("response.context_compacted", { mode: "non_stream", placement: "leading", count: compactionNotes.length })
            }
            if (leadingPrefix) firstModelTextBlock.text = leadingPrefix + firstModelTextBlock.text
          }

          // If no content at all, emit opt-in compaction note (when present) or fallback text block.
          if (contentBlocks.length === 0) {
            if (!outputFormat && compactionNotes.length > 0 && !sawResultError && !assistantRefusal) {
              contentBlocks.push({ type: "text", text: compactionNotes.join("") })
              claudeLog("response.context_compacted", { mode: "non_stream", placement: "compaction_only", count: compactionNotes.length })
            } else {
              contentBlocks.push({
                type: "text",
                text: "I can help with that. Could you provide more details about what you'd like me to do?"
              })
              claudeLog("response.fallback_used", { mode: "non_stream", reason: "no_content_blocks" })
            }
          }

          const totalDurationMs = Date.now() - requestStartAt

          claudeLog("response.completed", {
            mode: "non_stream",
            model,
            durationMs: totalDurationMs,
            contentBlocks: contentBlocks.length,
            hasToolUse
          })

          const nonStreamQueueWaitMs = totalQueueWaitMs(requestMeta)
          checkTokenHealth(
            requestMeta.requestId,
            currentSessionId || resumeSessionId,
            lastUsage,
            allMessages.length,
            isResume,
            passthrough
          )
          telemetryStore.record({
            requestId: requestMeta.requestId,
            timestamp: Date.now(),
            adapter: adapter.name,
            profileId: profile.id,
            routeKind,
            routeGroupId,
            routeAttempt,
            requestSource,
            model,
            requestModel: body.model || undefined,
            resolvedModel: resolvedHaikuModel(),
            mode: "non-stream",
            isResume,
            isPassthrough: passthrough,
            hasDeferredTools,
            deferredToolCount: hasDeferredTools ? deferredToolCount : undefined,
            toolCount,
            discoveredTools: discoveredTools.size > 0 ? [...discoveredTools] : undefined,
            sessionDiscoveredCount: sessionDiscoveredTools.get(currentSessionId || resumeSessionId || "")?.size,
            lineageType,
            messageCount: allMessages.length,
            sdkSessionId: currentSessionId || resumeSessionId,
            status: 200,
            queueWaitMs: nonStreamQueueWaitMs,
            sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
            sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
            proxyOverheadMs: Math.max(0, totalDurationMs - nonStreamQueueWaitMs - requestMeta.sdkActiveDurationMs),
            ttfbMs: requestMeta.ttfbMs ?? null,
            upstreamDurationMs: requestMeta.sdkActiveDurationMs,
            totalDurationMs,
            contentBlocks: contentBlocks.length,
            textEvents: 0,
            error: null,
            inputTokens: lastUsage?.input_tokens,
            outputTokens: lastUsage?.output_tokens,
            cacheReadInputTokens: lastUsage?.cache_read_input_tokens,
            cacheCreationInputTokens: lastUsage?.cache_creation_input_tokens,
            cacheHitRate: computeCacheHitRate(lastUsage),
            ...(envelopeViolations.length > 0 ? { envelopeViolations: [...envelopeViolations] } : {}),
          })

          // Envelope integrity (non-stream): the response must not contain
          // beheaded calls (empty required inputs) or silently drop captured
          // calls the model was told were forwarded.
          if (passthrough) {
            const deliveredIds = new Set<string>(
              contentBlocks.filter((b) => b.type === "tool_use" && typeof (b as any).id === "string").map((b) => (b as any).id as string)
            )
            recordEnvelopeViolations([
              ...checkEmptyToolInputs(contentBlocks, requestTools),
              ...checkUndeliveredToolUses(capturedToolUses, deliveredIds),
            ])
          }

          // A managed fork must identify its preallocated target even when the
          // SDK yielded no session-bearing event. Missing IDs fail closed.
          validateManagedForkResult(currentSessionId)

          // Store session for future resume.
          // Fork/subagent requests don't write to the cache — see lookupSession
          // block above for rationale (avoids polluting the parent's key).
          // Duplicate-aborted sessions (sawDuplicateToolUse) are never offered
          // for resume: that SIGTERM lands before the dropped call's deny is
          // durably persisted, so the SDK-side history can diverge from the
          // client's view (#552). Checkpoint-ready sessions, by contrast, reach
          // this store only after the iterator drains to its canonical terminal
          // result, which gives the CLI time to persist the assistant boundary.
              if (currentSessionId && !isIndependentSession && !sawDuplicateToolUse) {
                const checkpointTurn = passthrough && contentBlocks.some((b) => b.type === "tool_use")
                if (checkpointTurn && (!earlyStopFired || !sawCanonicalResult)) {
                  // Iterator visibility is not durability. Never publish a
                  // resumeSessionAt UUID unless the CLI reached its terminal
                  // result and had a chance to commit the transcript.
                  if (!(await invalidateNonStreamMapping())) {
                    throw new Error("Shared session mapping changed before non-stream terminal invalidation")
                  }
                  claudeLog("passthrough.noncanonical_session_evicted", { mode: "non_stream" })
                } else {
                  validateManagedForkResult(currentSessionId)
                  let mappingStored: false | StoredSessionGeneration = false
                  let publicationDeferred = false
                  try {
                    await commitManagedFork()
                    assertDurableWritesAllowed()
                    mappingStored = await publishPinnedTranscript(
                      publicationTranscriptLocator(currentSessionId!),
                      () => {
                        assertDurableWritesAllowed()
                        return mapStoreMutation(storeSession(
                          profileSessionId,
                          lineageMessages,
                          currentSessionId!,
                          profileScopedCwd,
                          reconcileReturnedSessionUuids(
                            sdkUuidMap,
                            replyPosition,
                            currentClientAssistantUuid,
                            resumeSessionId,
                            currentSessionId,
                          ),
                          lastUsage,
                          earlyStopFired ? nextPassthroughToolCallAssistantUuid : null,
                          earlyStopFired ? nextPassthroughToolCallIds : null,
                          publicationTranscriptLocator(currentSessionId!),
                          managedForkTarget?.sessionId === currentSessionId ? managedForkSource : undefined,
                          mappingExpectedGeneration,
                          options.priorityPublication,
                          !executionHistory.changed,
                          resumeContextHash,
                          assertDurableWritesAllowed,
                        ), stored => {
                          // JSON cancellation shares this request queue; SQL flags wait for COMMIT below.
                          if (stored && !bookkeepingHandle) {
                            mappingExpectedGeneration = stored
                            if (managedForkTarget?.sessionId === currentSessionId) managedForkPublished = true
                          }
                          return stored
                        })
                      },
                      admissionLifecycleOptions,
                      {
                        key: profileSessionId,
                        cwd: profileScopedCwd,
                        messages: lineageMessages,
                        expectedGeneration: mappingExpectedGeneration,
                        previousSessionId: resumeSessionId,
                      },
                    )
                    if (mappingStored) {
                      mappingExpectedGeneration = mappingStored
                      if (managedForkTarget?.sessionId === currentSessionId) managedForkPublished = true
                    }
                  } catch (error) {
                    publicationDeferred = await deferTerminalPublication(error, "non_stream", invalidateNonStreamMapping)
                    if (
                      !publicationDeferred &&
                      (requestAbort.controller.signal.aborted || durableWritesRevoked) &&
                      managedForkPublished &&
                      !(await invalidateNonStreamMapping())
                    ) {
                      throw new Error("Shared session mapping changed before canceled non-stream publication cleanup")
                    }
                    if (!publicationDeferred) throw error
                  }
                  if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                    if (mappingStored && !(await invalidateNonStreamMapping())) {
                      throw new Error("Shared session mapping changed after canceled non-stream publication")
                    }
                    throw new Error("Request canceled after non-stream publication")
                  }
                  if (!mappingStored && !publicationDeferred) {
                    if (profileSessionId) {
                      throw new Error("Shared session mapping changed before publication")
                    }
                    // A fingerprint is a weak hint, not a client session identity.
                    // Concurrent headerless chats may share it; let the CAS winner
                    // own resume state without failing the other successful response.
                    claudeLog("session.fingerprint_publication_lost", {})
                    void sweepSessionGc()
                  } else if (mappingStored) {
                    mappingExpectedGeneration = mappingStored
                    if (managedForkTarget?.sessionId === currentSessionId) {
                      managedForkPublished = true
                      releaseManagedPins()
                      void sweepSessionGc()
                    }
                    commitSessionTurn(currentSessionId)
                  }
                }
              }

              await finalizePriorityPublication()
              const responseSessionId = currentSessionId || resumeSessionId || `session_${Date.now()}`

              return new Response(JSON.stringify({
            id: `msg_${Date.now()}`,
            type: "message",
            role: "assistant",
            content: contentBlocks,
            model: body.model,
            stop_reason: stopReason,
            // Forward the usage accumulated from SDK assistant messages so
            // clients calling `messages.create()` can track cost and rate limits.
            usage: {
              input_tokens: lastUsage?.input_tokens ?? 0,
              output_tokens: lastUsage?.output_tokens ?? 0,
              cache_read_input_tokens: lastUsage?.cache_read_input_tokens,
              cache_creation_input_tokens: lastUsage?.cache_creation_input_tokens,
            },
          }), {
            headers: {
              "Content-Type": "application/json",
              "X-Claude-Session-ID": responseSessionId,
              ...withheldHeaders,
              ...formatCompactionHeaders(compactions),
            }
          })
        }

        const encoder = new TextEncoder()
        let resolveStreamCompletion = () => {}
        const streamCompletion = new Promise<void>((resolve) => {
          resolveStreamCompletion = resolve
        })
        let clientAssistantContentExposed = false
        let clientToolUseExposed = false
        const currentInterruptedMappingAction = () => interruptedMappingAction({
          managedFork: managedForkTarget !== undefined,
          managedForkPublished,
          clientAssistantContentExposed,
          clientToolUseExposed,
          interruptible: forkStillCopiesCandidate({
            candidate: interruptCandidate,
            freshTarget: managedFreshTarget,
            superseded: managedForkSuperseded,
            forkSourceSessionId: managedForkSource?.sessionId,
          }),
          clientStopped: isClientStop(durableWritesRevoked ? "process_shutdown" : requestAbort.abortSnapshot().cause),
        })
        // One marking per request: the body's cancel() aborts the request
        // before it starts this, so the pipeline's catch settles the same
        // abort through it and awaits it before the stream completes and
        // releases the turn lease (session spec, *Interrupted turns*).
        let interruptMarking: Promise<boolean> | undefined
        const markInterruptedTurn = async (): Promise<boolean> => {
          const candidate = interruptCandidate
          const expected = mappingExpectedGeneration
          if (!candidate || !expected || requestMeta.auxiliaryRequest) return false
          try {
            const generation = await admitSessionStoreWrite(() => markSessionInterrupted(
              profileSessionId,
              profileScopedCwd,
              lineageMessages,
              expected,
              candidate.source,
              candidate.turn,
            ), sessionGcOptions)
            if (!generation) return false
            mappingExpectedGeneration = generation
            // Named explicitly: the body's cancel() runs outside the request's
            // log context.
            claudeLog("session.interrupted_turn_kept", {
              requestId: requestMeta.requestId,
              prefixCount: candidate.turn.prefixCount,
              replyMessages: candidate.turn.replyHashes.length,
            })
            return true
          } catch (error) {
            claudeLog("session.interrupted_turn_mark_failed", {
              requestId: requestMeta.requestId,
              error: error instanceof Error ? error.message : String(error),
            })
            return false
          }
        }
        /**
         * Settle the mapping of a turn interrupted after it resumed: evict it,
         * leave it, or keep it behind the interrupted-turn check. A failed
         * marking falls back to the eviction an interrupted turn always had.
         */
        const settleInterruptedMapping = (): Promise<"evicted" | "preserved" | "interrupted"> => inDurableOrder(async () => {
          // Decided in order, after any store write this request already has
          // in flight, so the decision and the eviction see the mapping that
          // write published.
          const action = currentInterruptedMappingAction()
          if (action === "preserve") return "preserved"
          if (action === "interrupt") {
            interruptMarking ??= markInterruptedTurn()
            if (await interruptMarking) return "interrupted"
          }
          await evictSessionNow(profileSessionId, profileScopedCwd, lineageMessages, mappingExpectedGeneration)
          return "evicted"
        })
        const readable = new ReadableStream({
          start(controller) {
            let terminateFailedStream = (error: unknown): void => controller.error(error)
            return (async () => {
            const upstreamStartAt = Date.now()
            let firstChunkAt: number | undefined
            let heartbeatCount = 0
            let streamEventsSeen = 0
            let eventsForwarded = 0
            // Unlike eventsForwarded, this counts only content_block_start
            // events that reached the client.
            let contentBlocksForwarded = 0
            let textEventsForwarded = 0
            // Characters of forwarded text — the announce classification is a
            // length test (see turnOutcome.ts).
            let textCharsForwarded = 0
            let bytesSent = 0
            let streamClosed = false
            // Canonical drain: after the client stream closes at turn 1's
            // stop_reason:"tool_use", keep consuming SDK messages (nothing is
            // forwarded once streamClosed) through the hidden digest and final
            // result. SDK iterator visibility is not a persistence barrier;
            // only the canonical result made the assistant UUID durable in a
            // live PTY E2E.
            let awaitingEarlyStopDrain = false
            let exitedBeforeCanonicalTerminal = false

            claudeLog("upstream.start", { mode: "stream", model })

            const safeEnqueue = (payload: Uint8Array, source: string): boolean => {
              if (streamClosed) return false
              try {
                controller.enqueue(payload)
                if (source.includes("content_block") || source.includes("tool_block") || source.includes("tool_input")) {
                  clientAssistantContentExposed = true
                }
                if (source.includes("tool_block")) clientToolUseExposed = true
                bytesSent += payload.byteLength
                return true
              } catch (error) {
                if (isClosedControllerError(error)) {
                  streamClosed = true
                  claudeLog("stream.client_closed", { source, streamEventsSeen, eventsForwarded })
                  return false
                }

                claudeLog("stream.enqueue_failed", {
                  source,
                  error: error instanceof Error ? error.message : String(error)
                })
                throw error
              }
            }

            // Build SDK UUID map for the streaming path (declared before try for storeSession access).
            // Defensive: start empty so allMessages.length === 0 doesn't crash the
            // ReadableStream's start() with `RangeError: Invalid array length`.
            // Cold-start requests with no messages are also rejected upstream now (#450).
            let sdkUuidMap: Array<string | null> = (isResume || sdkUndo) && cachedSession
              ? inheritSdkUuids(cachedSession, lineageResult, lineageMessages)
              : []
            while (sdkUuidMap.length < replyPosition) sdkUuidMap.push(null)
            let currentClientAssistantUuid: string | null = null

            let messageStartEmitted = false
            let withheldNoteEmitted = false
            // Opt-in compaction notes waiting for the next real non-empty text
            // delta or clean turn-end closure (never emitted on open blocks or
            // tool-only turns).
            const pendingCompactionNotes: string[] = []
            // Claude Code re-sends a turn without streaming when its stream fails
            // before message_start (a burst rate_limit_error does this). Such a
            // turn arrives only as assistant messages, never as stream events, so
            // it is kept here and forwarded at close rather than dropped, which
            // left the client with an empty 200 and no stop_reason.
            const unstreamedAssistants: Array<{
              id?: string
              model?: string
              content?: unknown[]
              stop_reason?: string | null
              usage?: TokenUsage
            }> = []
            let lastUsage: TokenUsage | undefined
            let hasStructuredOutput = false
            let structuredOutput: unknown
            let nextPassthroughToolCallAssistantUuid: string | undefined
            let nextPassthroughToolCallIds: string[] | undefined
            let sawCanonicalResult = false
            let sawResultError = false
            let assistantRefusal: AssistantRefusal | null = null
            // The CLI sometimes refuses a client call before the PreToolUse
            // hook runs: a bare tool name, or arguments it cannot parse. A
            // complete streamed call with an explicit, id-matched rejection
            // (see cliRejectedToolResults) can still be handed to the client,
            // but the rejected SDK session must be evicted first.
            // The opt-in flag also covers uncaptured calls without that proof;
            // =0 disables both paths.
            const uncapturedRecoverySetting = env("PASSTHROUGH_UNCAPTURED_TOOL_RECOVERY")
            const uncapturedToolRecoveryEnabled = uncapturedRecoverySetting === "1"
            const trackUncapturedTools = uncapturedRecoverySetting !== "0"
            const streamedToolBlockRecords = new Map<number, StreamedToolBlockRecord>()
            const cliRejectedTools = new Map<string, { name: string; reason: CliToolRejectionReason }>()
            // Silent-turn recovery state (see turnOutcome.ts). Kill switch:
            // MERIDIAN_SILENT_TURN_RECOVERY=0 leaves the detection and the
            // telemetry in place and skips only the extra model turn — so an
            // operator who does not want the spend still keeps the visibility.
            const silentTurnRecoveryEnabled = env("SILENT_TURN_RECOVERY") !== "0"
            let silentTurnRecoveryAttempted = false
            let silentTurnRecovered = false
            // Hoisted out of the inner streaming loop so the outer catch can
            // dedupe captured tool_uses against what was already forwarded
            // when recovering gracefully from max_turns (see catch below).
            const streamedToolUseIds = new Set<string>()
            // The turn's terminal message_delta, withheld rather than forwarded
            // inline. `message_delta` is the frame stock Anthropic clients
            // finalize a message on, so anything appended after it — recovered
            // text, late tool_use blocks — is discarded by a correct client.
            // Observed on the wire: a recovered answer arrived at index 9, two
            // frames behind the end_turn delta at index 8, and was dropped.
            //
            // `message_stop` was already deferred to the end of the turn for
            // the same reason; this makes the pair consistent. Exactly one
            // terminal delta leaves the proxy, and it leaves last, once the
            // turn's real stop_reason is known.
            let pendingTerminalDelta: Uint8Array | null = null
            // The turn budget the LAST SDK attempt asked for. attemptMaxTurns
            // is attempt-local; the outer catch (recovery predicates) needs
            // the final value.
            let lastAttemptMaxTurns: number | undefined
            const resetStreamRejectionTracking = (): void => {
              streamedToolBlockRecords.clear()
              cliRejectedTools.clear()
              lastAttemptMaxTurns = undefined
            }
            let pendingStructuredFrames: Array<{ payload: Uint8Array; source: string }> = []
            let pendingStructuredTextLength = 0
            let terminalDeltaSent = false
            let terminalStopSent = false
            const enqueueTerminalDelta = (payload: Uint8Array, source: string): boolean => {
              if (terminalDeltaSent) return false
              const enqueued = safeEnqueue(payload, source)
              if (enqueued) terminalDeltaSent = true
              return enqueued
            }
            const sendTerminalStop = (source: string): boolean => {
              if (terminalStopSent) return false
              const enqueued = safeEnqueue(encoder.encode(
                'event: message_stop\ndata: {"type":"message_stop"}\n\n'
              ), source)
              if (enqueued) terminalStopSent = true
              return enqueued
            }
            const sendTerminalDelta = (stopReasonOverride?: string): void => {
              if (terminalDeltaSent) return
              const payload = stopReasonOverride
                ? encoder.encode(`event: message_delta\ndata: ${JSON.stringify({
                    type: "message_delta",
                    delta: { stop_reason: stopReasonOverride, stop_sequence: null },
                    usage: { output_tokens: lastUsage?.output_tokens ?? 0 },
                  })}\n\n`)
                : pendingTerminalDelta
              if (!payload) return
              if (enqueueTerminalDelta(payload, "terminal_message_delta")) eventsForwarded += 1
            }
            // Failure reporting is observational. A broken observer must not
            // keep the HTTP response open or discard its queued terminal frames.
            const observeStreamFailure = (observe: () => void): void => {
              try {
                observe()
              } catch {
                return
              }
            }
            // Client block indices whose content_block_start was forwarded but
            // whose content_block_stop hasn't been yet. The single-step abort
            // (#575) can SIGTERM the subprocess mid-block, leaving the client
            // with an unterminated tool_use block that renders as an
            // argument-less aborted call (#552 "red reads") — the recovery
            // path closes these explicitly before its final frames.
            const openClientBlocks = new Set<number>()

            // Keep argument buffers alive across drain/abort recovery, which can
            // close a block even when its SDK content_block_stop never arrived.
            const pendingToolArguments = new Map<number, { name: string; json: string }>()
            const flushToolArguments = (clientIdx: number): void => {
              const buffered = pendingToolArguments.get(clientIdx)
              pendingToolArguments.delete(clientIdx)
              if (!buffered?.json) return
              let fixed = buffered.json
              try {
                const clientTool = requestTools.find((tool: { name: string; input_schema?: Parameters<typeof normalizeToolInput>[1] }) => tool.name === buffered.name)
                // Fine-grained tool streaming can deliver a raw control
                // character inside a string; send the client strict JSON.
                const parsed = normalizeToolInput(
                  parseToolInputObject(buffered.json) ?? JSON.parse(buffered.json),
                  clientTool?.input_schema,
                )
                // NOTE: agent-specific — preserve Task alias normalization.
                // Polytoken is exempt (client-owned orchestration, exact
                // payload preservation — see the capture-hook note above).
                if (
                  adapterBase !== "polytoken"
                  && buffered.name.toLowerCase() === "task"
                  && typeof parsed?.subagent_type === "string"
                ) {
                  parsed.subagent_type = resolveAgentAlias(parsed.subagent_type, validAgentNames)
                }
                fixed = JSON.stringify(parsed)
              } catch {
                // Malformed JSON retains the original wire payload.
              }
              if (safeEnqueue(encoder.encode(
                `event: content_block_delta\ndata: ${JSON.stringify({
                  type: "content_block_delta", index: clientIdx,
                  delta: { type: "input_json_delta", partial_json: fixed },
                })}\n\n`
              ), "passthrough_tool_fixed_delta")) {
                const record = streamedToolBlockRecords.get(clientIdx)
                if (record) record.json += fixed
              }
            }

            // Envelope integrity: every path that ends the client stream must
            // first terminate any content block whose start was forwarded but
            // whose stop hasn't been — an unterminated block renders
            // client-side as an argument-less aborted ("red") tool call
            // (#552). The error-recovery path already does this; this helper
            // extends the guarantee to ALL close paths (early stop, turn-2
            // suppression, drain-close). With the deny-hold in place blocks
            // normally complete before any close — this is the backstop.
            // #742: never close a client turn merely because deny messages
            // settled while a later parallel block is still streaming. The
            // client closes only on the canonical turn-1 tool_use delta below,
            // after its blocks are complete; the SDK then drains invisibly.

            const flushOpenClientBlocks = (
              source: string,
              observe: (callback: () => void) => void = callback => callback(),
            ): void => {
              if (openClientBlocks.size === 0) return
              observe(() => recordEnvelopeViolations([...openClientBlocks].map((idx) => ({
                type: "dangling_block" as const,
                detail: `content block ${idx} still open at ${source} close`,
              }))))
              observe(() => claudeLog("stream.dangling_blocks_closed", { source, count: openClientBlocks.size }))
              for (const idx of openClientBlocks) {
                flushToolArguments(idx)
                safeEnqueue(encoder.encode(
                  `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: idx })}\n\n`
                ), `${source}_close_dangling`)
              }
              openClientBlocks.clear()
            }

            // Hoisted out of the try so the client-abort branch of the catch
            // below can settle this session (see clientAbortDisposition).
            let currentSessionId: string | undefined = managedFreshTarget
              ? managedForkTarget?.sessionId
              : undefined
            let nextClientBlockIndex = 0

            // Call only after shouldEarlyStop(earlyStop) returned true.
            const freezeEarlyStopCheckpoint = (): void => {
              nextPassthroughToolCallAssistantUuid = settledToolCallAssistantUuid(earlyStop)
              // Streamed calls are already visible, even if a later hook
              // recognizes a duplicate. The client will return each ID.
              nextPassthroughToolCallIds = [...earlyStop.expected].filter(id =>
                !droppedToolUseIds.has(id) || streamedToolUseIds.has(id))
              earlyStopFired = true
              for (let i = capturedToolUses.length - 1; i >= 0; i--) {
                if (!earlyStop.expected.has(capturedToolUses[i]!.id)) capturedToolUses.splice(i, 1)
              }
              claudeLog("passthrough.checkpoint_ready", {
                mode: "stream",
                captured: capturedToolUses.length,
                toolCallAssistantUuid: nextPassthroughToolCallAssistantUuid,
              })
            }

            // No stream event ever reached the client, but the SDK did answer:
            // open the message and forward its visible content. In passthrough
            // only the first turn belongs to the client (later ones react to the
            // denied tool call); its captured tool_use blocks follow through the
            // caller's ordinary path. Returns the turn's non-tool stop reason when
            // it opened the envelope.
            const openUnstreamedEnvelope = (): string | undefined => {
              if (messageStartEmitted || unstreamedAssistants.length === 0) return undefined
              const hasUnseenToolUses = capturedToolUses.some(tu => !streamedToolUseIds.has(tu.id))
              const allowUnstreamedThinking =
                (!pipelineCtx.hidesInternalTools || sdkFeatures.thinkingPassthrough) &&
                (!passthrough || pipelineCtx.supportsThinking || sdkFeatures.thinkingPassthrough)
              const turns = passthrough ? unstreamedAssistants.slice(0, 1) : unstreamedAssistants
              const hasUnstreamedContent = turns.some(turn =>
                turn.content?.some(block => unstreamedAssistantBlockFrames(block, 0, allowUnstreamedThinking).length > 0))
              if (!hasUnstreamedContent && !(passthrough && hasUnseenToolUses)) return undefined
              const first = unstreamedAssistants[0]!
              // No SDK message_delta was seen, so the terminal delta has to be
              // built by the caller; a tool_use stop is re-derived there from
              // what was actually forwarded.
              const lastStop = turns[turns.length - 1]!.stop_reason
              if (safeEnqueue(encoder.encode(
                `event: message_start\ndata: ${JSON.stringify({
                  type: "message_start",
                  message: {
                    id: first.id, type: "message", role: "assistant", model: first.model ?? model,
                    content: [], stop_reason: null, stop_sequence: null, usage: first.usage ?? lastUsage ?? {},
                  },
                })}\n\n`
              ), "unstreamed_message_start")) {
                messageStartEmitted = true
                eventsForwarded += 1
              }
              for (const turn of turns) {
                for (const block of turn.content ?? []) {
                  let blockToForward = block
                  const rawBlock = block !== null && typeof block === "object"
                    ? block as { type?: unknown; text?: unknown }
                    : undefined
                  if (
                    rawBlock?.type === "text" &&
                    typeof rawBlock.text === "string" &&
                    rawBlock.text.length > 0 &&
                    !outputFormat
                  ) {
                    let notePrefix = ""
                    if (withheldNote && !withheldNoteEmitted) {
                      withheldNoteEmitted = true
                      notePrefix += withheldNote
                      claudeLog("response.tool_results_withheld", { mode: "stream", source: "unstreamed_envelope", count: cappedToolResults.liveCuts.length })
                    }
                    if (pendingCompactionNotes.length > 0 && !sawResultError && !assistantRefusal) {
                      const count = pendingCompactionNotes.length
                      notePrefix += pendingCompactionNotes.splice(0).join("")
                      claudeLog("response.context_compacted", { mode: "stream", source: "unstreamed_envelope", placement: "leading", count })
                    }
                    if (notePrefix) blockToForward = { ...rawBlock, text: notePrefix + rawBlock.text }
                  }
                  const frames = unstreamedAssistantBlockFrames(blockToForward, nextClientBlockIndex, allowUnstreamedThinking)
                  if (frames.length === 0) continue
                  nextClientBlockIndex++
                  for (const frame of frames) {
                    if (!safeEnqueue(encoder.encode(
                      `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`
                    ), `unstreamed_${frame.event}`)) continue
                    eventsForwarded += 1
                    if (frame.event === "content_block_start") contentBlocksForwarded += 1
                    if (frame.textLength !== undefined) {
                      textEventsForwarded += 1
                      textCharsForwarded += frame.textLength
                    }
                  }
                }
              }
              claudeLog("response.unstreamed_turn_forwarded", { model, turns: turns.length })
              return lastStop && lastStop !== "tool_use" ? lastStop : "end_turn"
            }

            // Recovery itself can fail (for example, a mapping CAS loss after
            // message_start). Those failures escape the SDK catch below. Keep
            // the transport usable long enough to report the failure; rejecting
            // start() would discard its queued frames without an SSE terminal.
            terminateFailedStream = (error: unknown): void => {
              const isFencedCleanupError = error !== null && typeof error === "object" && fencedCleanupErrors.has(error)
              const safeMessage = isFencedCleanupError
                ? (error instanceof Error ? error.message : "session turn fenced after cleanup failure (unknown_error)")
                : error instanceof Error ? error.message : String(error)
              if (streamClosed) return
              const closeStream = (): void => {
                try {
                  controller.close()
                } catch (closeError) {
                  if (!isClosedControllerError(closeError)) throw closeError
                }
                streamClosed = true
              }
              // Recovery can fail in its observers after committing a complete
              // message. That terminal stop is irrevocable even while the
              // controller remains open: only close, never append error frames.
              if (terminalStopSent) {
                closeStream()
                return
              }
              observeStreamFailure(() => claudeLog("stream.handler_failed", { model, error: safeMessage }))
              observeStreamFailure(() => diagnosticLog.error(
                `${requestMeta.requestId} stream_handler_failed ${safeMessage}`, requestMeta.requestId,
              ))
              const classified = classifyBookkeepingFailure(error, safeMessage, model)
              const retryAfter = retryAfterSeconds({ status: classified.status, errorMessage: safeMessage,
                resetAtMs: observedResetAtMs(profile.id, Date.now()) })
              const totalMs = Date.now() - requestStartAt
              const queueWaitMs = totalQueueWaitMs(requestMeta)
              observeStreamFailure(() => telemetryStore.record({
                requestId: requestMeta.requestId, timestamp: Date.now(), adapter: adapter.name,
                profileId: profile.id, routeKind, routeGroupId, routeAttempt, requestSource, model,
                requestModel: body.model || undefined, resolvedModel: resolvedHaikuModel(), mode: "stream", isResume,
                isPassthrough: passthrough, hasDeferredTools, toolCount, lineageType,
                messageCount: allMessages.length, sdkSessionId: currentSessionId || resumeSessionId,
                status: classified.status, queueWaitMs, sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
                sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
                proxyOverheadMs: Math.max(0, totalMs - queueWaitMs - requestMeta.sdkActiveDurationMs),
                ttfbMs: requestMeta.ttfbMs ?? null, upstreamDurationMs: requestMeta.sdkActiveDurationMs,
                totalDurationMs: totalMs, contentBlocks: contentBlocksForwarded,
                textEvents: textEventsForwarded, error: classified.type,
              }))
              if (messageStartEmitted) {
                flushOpenClientBlocks("handler_error", observeStreamFailure)
                enqueueTerminalDelta(encoder.encode(`event: message_delta\ndata: ${JSON.stringify({
                  type: "message_delta", delta: { stop_reason: "max_tokens", stop_sequence: null },
                  usage: { output_tokens: lastUsage?.output_tokens ?? 0 },
                })}\n\n`), "handler_error_message_delta")
              }
              // Error precedes message_stop because clients stop reading there.
              // A failed publication must never authorize tool execution.
              safeEnqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({
                type: "error", error: { type: classified.type, message: classified.message,
                  ...retryAfterBodyFields(retryAfter) },
              })}\n\n`), "handler_error_event")
              if (messageStartEmitted) {
                sendTerminalStop("handler_error_message_stop")
              }
              closeStream()
            }

            try {
              claudeExecutable = await executableProbeOwner.run(requestAbort.controller.signal, resolveClaudeExecutableAsync)

              // Same transparent retry wrapper as the non-streaming path.
              // Rate-limit retry strategy:
              //   1. Strip [1m] context (immediate, different model tier)
              //   2. Backoff retries on base model (1s, 2s — exponential)
              const MAX_RATE_LIMIT_RETRIES = 2
              const RATE_LIMIT_BASE_DELAY_MS = envInt("RATE_LIMIT_BASE_DELAY_MS", 1000)

              const response = (async function* () {
                let rateLimitRetries = 0

                // Proactive token refresh — see non-stream path above.
                if (profileCredentialStore) {
                  await ensureFreshToken(profileCredentialStore).catch(() => { /* reactive path handles */ })
                }

                let tokenRefreshed = false
                let didFreshBaseRetry = false
                let resumeRefusalRetries = 0
                let busySessionFork = false
                let sawUnresumableRefusal = false
                let managedCreationAttemptStarted = false
                let singleTurnCapLifted = false

                while (true) {
                  pendingCompactionNotes.length = 0
                  sawResultError = false
                  assistantRefusal = null
                  if (managedForkTarget) {
                    if (managedCreationAttemptStarted) {
                      await rotateManagedCreationTarget("stream_retry")
                      if (managedFreshTarget) currentSessionId = managedForkTarget?.sessionId
                    }
                    managedCreationAttemptStarted = true
                  }
                  resetStreamRejectionTracking()
                  // Track whether client-visible SSE events were yielded.
                  // The SDK emits metadata events (session_id, internal routing)
                  // before the API call — those are NOT client-visible and must
                  // not prevent retry. Only stream_event types become SSE output.
                  let didYieldClientEvent = false
                  // stderr emitted by THIS attempt's subprocess only — retries
                  // must not re-match a previous attempt's refusal text.
                  const attemptStderrStart = stderrLines.length
                  // The turn budget THIS attempt asked for — see the non-stream
                  // twin above for why the cap-lift branch reads it here rather
                  // than from the SDK's termination wording.
                  let attemptMaxTurns: number | undefined
                  try {
                    if (resumeSessionId) resumedMappingMayBeAdvanced = true
                    const attemptQuery = buildQueryOptions({
                      prompt: makePrompt(), model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                      passthrough, stream: true, sdkAgents, passthroughMcp, cleanEnv: profileEnv, envOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse, liftSingleTurnCap: singleTurnCapLifted,
                      resumeSessionId, isUndo: sdkUndo, resumeSessionAtUuid: undoRollbackUuid ?? passthroughToolCallAssistantUuid, forkSession: busySessionFork || undefined, forkSessionId: managedForkTarget?.sessionId, sdkHooks, blockedTools: pipelineCtx.blockedTools, incompatibleTools: pipelineCtx.incompatibleTools, mcpServerName: adapter.getMcpServerName(), allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                      effort, thinking, taskBudget, outputFormat, betas, settingSources,
                      codeSystemPrompt: sdkFeatures.codeSystemPrompt, clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                    memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming, sharedMemory: sdkFeatures.sharedMemory,
                    webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                    claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                      maxBudgetUsd: sdkFeatures.maxBudgetUsd, maxOutputTokens: clientMaxOutputTokens, fallbackModel: sdkFeatures.fallbackModel,
                      sdkDebug: sdkFeatures.sdkDebug,
                      additionalDirectories: sdkFeatures.additionalDirectories
                        ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                        : undefined,
                      advisorModel,
                    }, requestAbort.controller)
                    attemptMaxTurns = attemptQuery.options.maxTurns
                    lastAttemptMaxTurns = attemptMaxTurns
                    for await (const event of runSdkQueryAttempt(attemptQuery, requestAbort.controller.signal, requestMeta, "stream", managedSdkAttemptLocators())) {
                      // Same SDK rate-limit capture as the non-stream path.
                      if ((event as any).type === "rate_limit_event") {
                        rateLimitStore.record(profile.id, (event as any).rate_limit_info)
                      }
                      if ((event as any).type === "stream_event") {
                        didYieldClientEvent = true
                      }
                      yield event
                    }
                    return
                  } catch (error) {
                    const errMsg = error instanceof Error ? error.message : String(error)

                    // Tool hooks and structured output are committed exposure
                    // even before the first client-visible SSE event.
                    if (didYieldClientEvent || options.priorityAttemptExposure?.committed) throw error
                    if (retryReplayOverflow(errMsg)) continue

                    // Retry: the resume was refused, not answered — see the
                    // non-stream branch above for the full rationale. The busy
                    // wording only ever arrives on stderr, and only matters
                    // where a resume was attempted, so the capture is read there
                    // alone.
                    const refusal = classifyResumeRefusal(error, resumeSessionId ? stderrLines.slice(attemptStderrStart).join("\n") : undefined)
                    if (refusal === "unresumable") sawUnresumableRefusal = true
                    if (resumeSessionId && (refusal === "busy" || refusal === "unresumable")) {
                      if (resumeRefusalRetries < RESUME_REFUSAL_MAX_RETRIES) {
                        resumeRefusalRetries++
                        claudeLog("session.resume_retry", { mode: "stream", refusal, attempt: resumeRefusalRetries, resumeSessionId })
                        plog(`[PROXY] ${requestMeta.requestId} resume refused (${refusal}), retrying ${resumeRefusalRetries}/${RESUME_REFUSAL_MAX_RETRIES}`)
                        await new Promise((resolve) => setTimeout(resolve, RESUME_REFUSAL_RETRY_DELAY_MS * resumeRefusalRetries))
                        continue
                      }
                      if (refusal === "busy" && !busySessionFork) {
                        await prepareManagedFork(resumeSessionId)
                        busySessionFork = true
                        claudeLog("session.busy_fork", { mode: "stream", resumeSessionId })
                        plog(`[PROXY] ${requestMeta.requestId} session still busy after ${RESUME_REFUSAL_MAX_RETRIES} retries — forking session`)
                        continue
                      }
                    }

                    // The session cannot serve this turn — evict and replay
                    // the history as a fresh session (one-shot). See the
                    // non-stream branch above for the full rationale.
                    // An auxiliary fork never owned the mapping: it replays
                    // fresh without evicting it.
                    if (refusal === "missing-message" || sawUnresumableRefusal) {
                      claudeLog("session.resume_replay", {
                        mode: "stream",
                        refusal,
                        rollbackUuid: undoRollbackUuid,
                        resumeSessionId,
                      })
                      plog(`[PROXY] ${requestMeta.requestId} session unusable (${refusal}), ${independentCause === "auxiliary-request" ? "replaying" : "evicting and replaying"} as fresh session`)
                      managedForkSuperseded = true
                      await abandonManagedFork("resume_replay")
                      await evictBeforeFreshFallback("resume")
                      await replaceWithFreshTarget("stream_resume_replay")
                      currentSessionId = managedForkTarget?.sessionId
                      sdkUuidMap.length = 0
                      for (let i = 0; i < replyPosition; i++) sdkUuidMap.push(null)
                      resetStreamRejectionTracking()
                      const attemptQuery = buildQueryOptions({
                        prompt: buildFreshPrompt(executionMessages, sanitizeOpts, renderReplayToolName, modelReplayBudget(), "stream_resume_replay", toolResultLimits),
                        model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                        passthrough, stream: true, sdkAgents, passthroughMcp, cleanEnv: profileEnv, envOverrides: requestEnvOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse,
                        resumeSessionId: undefined, isUndo: false, resumeSessionAtUuid: undefined, forkSessionId: managedForkTarget?.sessionId, sdkHooks, blockedTools: pipelineCtx.blockedTools, incompatibleTools: pipelineCtx.incompatibleTools, mcpServerName: adapter.getMcpServerName(), allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                        effort, thinking, taskBudget, outputFormat, betas, settingSources,
                        codeSystemPrompt: sdkFeatures.codeSystemPrompt, clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                    memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming, sharedMemory: sdkFeatures.sharedMemory,
                    webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                    claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                        maxBudgetUsd: sdkFeatures.maxBudgetUsd, maxOutputTokens: clientMaxOutputTokens, fallbackModel: sdkFeatures.fallbackModel,
                        sdkDebug: sdkFeatures.sdkDebug,
                        additionalDirectories: sdkFeatures.additionalDirectories
                          ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                          : undefined,
                        advisorModel,
                      }, requestAbort.controller)
                      lastAttemptMaxTurns = attemptQuery.options.maxTurns
                      yield* runSdkQueryAttempt(attemptQuery, requestAbort.controller.signal, requestMeta, "stream_fresh", managedSdkAttemptLocators())
                      return
                    }

                    // Extra Usage required: strip [1m] and record 1-hour cooldown.
                    if (isExtraUsageRequiredError(errMsg) && hasExtendedContext(model)) {
                      const from = model
                      model = stripExtendedContext(model)
                      extendedContextDowngraded = true
                      rebudgetReplay("extra_usage_required")
                      recordExtendedContextUnavailable(profile.id)
                      claudeLog("upstream.context_fallback", {
                        mode: "stream",
                        from,
                        to: model,
                        reason: "extra_usage_required",
                      })
                      plog(`[PROXY] ${requestMeta.requestId} extra usage required for [1m], falling back to ${model} (skipping [1m] for 1h)`)
                      continue
                    }

                    if (isExtraUsageRequiredError(errMsg) && resumeSessionId && !didFreshBaseRetry) {
                      didFreshBaseRetry = true
                      claudeLog("upstream.session_fallback", {
                        mode: "stream",
                        model,
                        reason: "extra_usage_required_resume",
                      })
                      plog(`[PROXY] ${requestMeta.requestId} extra usage persisted on resumed ${model}, retrying as fresh session`)
                      managedForkSuperseded = true
                      await abandonManagedFork("fresh_model_fallback")
                      await evictBeforeFreshFallback("model")
                      await replaceWithFreshTarget("stream_model_fallback")
                      currentSessionId = managedForkTarget?.sessionId
                      sdkUuidMap.length = 0
                      for (let i = 0; i < replyPosition; i++) sdkUuidMap.push(null)
                      pendingCompactionNotes.length = 0
                      sawResultError = false
                      assistantRefusal = null
                      resetStreamRejectionTracking()
                      const attemptQuery = buildQueryOptions({
                        prompt: buildFreshPrompt(executionMessages, sanitizeOpts, renderReplayToolName, modelReplayBudget(), "stream_model_fallback", toolResultLimits),
                        model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                        passthrough, stream: true, sdkAgents, passthroughMcp, cleanEnv: profileEnv, envOverrides: requestEnvOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse,
                        resumeSessionId: undefined, isUndo: false, resumeSessionAtUuid: undefined, forkSessionId: managedForkTarget?.sessionId, sdkHooks, blockedTools: pipelineCtx.blockedTools, incompatibleTools: pipelineCtx.incompatibleTools, mcpServerName: adapter.getMcpServerName(), allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                        effort, thinking, taskBudget, outputFormat, betas, settingSources,
                        codeSystemPrompt: sdkFeatures.codeSystemPrompt, clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                        memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming, sharedMemory: sdkFeatures.sharedMemory,
                        webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                        claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                        maxBudgetUsd: sdkFeatures.maxBudgetUsd, maxOutputTokens: clientMaxOutputTokens, fallbackModel: sdkFeatures.fallbackModel,
                        sdkDebug: sdkFeatures.sdkDebug,
                        additionalDirectories: sdkFeatures.additionalDirectories
                          ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                          : undefined,
                        advisorModel,
                      }, requestAbort.controller)
                      lastAttemptMaxTurns = attemptQuery.options.maxTurns
                      yield* runSdkQueryAttempt(attemptQuery, requestAbort.controller.signal, requestMeta, "stream_fresh", managedSdkAttemptLocators())
                      return
                    }

                    // Expired OAuth token: refresh once and retry
                    if (isExpiredTokenError(errMsg) && !tokenRefreshed) {
                      tokenRefreshed = true
                      const refreshed = profileCredentialStore
                        ? await refreshOAuthToken(profileCredentialStore)
                        : false
                      if (refreshed) {
                        claudeLog("token_refresh.retrying", { mode: "stream" })
                        plog(`[PROXY] ${requestMeta.requestId} OAuth token expired — refreshed, retrying`)
                        continue
                      }
                      // Refresh failed — fall through and surface the error
                    }

                    // Rate-limit retry: first strip [1m] (free, different tier), then backoff
                    if (isRateLimitError(errMsg)) {
                      if (hasExtendedContext(model)) {
                        const from = model
                        model = stripExtendedContext(model)
                        extendedContextDowngraded = true
                        rebudgetReplay("rate_limit")
                        // Bench [1m] until the window resets. Without this the next
                        // request maps straight back to [1m], so one rate limit costs
                        // TWO model switches and a cold prompt cache in both directions
                        // — routinely more than the rate limit itself (#862).
                        //
                        // Benched for THIS SESSION, not the whole profile (#901): a
                        // harness running N children through one account had every
                        // sibling downgraded the instant one child was limited, and the
                        // switch cold-caches each of them. Extra Usage exhaustion is
                        // still profile-wide — that one really is account-scoped.
                        recordExtendedContextRateLimited(profile.id, priorityCooldownUntil(profile.id, Date.now()), benchSessionKey)
                        claudeLog("upstream.context_fallback", {
                          mode: "stream",
                          from,
                          to: model,
                          reason: "rate_limit",
                        })
                        plog(`[PROXY] ${requestMeta.requestId} rate-limited on [1m], retrying with ${model}`)
                        continue
                      }
                      if (rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
                        rateLimitRetries++
                        const delay = RATE_LIMIT_BASE_DELAY_MS * Math.pow(2, rateLimitRetries - 1)
                        claudeLog("upstream.rate_limit_backoff", {
                          mode: "stream",
                          model,
                          attempt: rateLimitRetries,
                          maxAttempts: MAX_RATE_LIMIT_RETRIES,
                          delayMs: delay,
                        })
                        plog(`[PROXY] ${requestMeta.requestId} rate-limited on ${model}, retry ${rateLimitRetries}/${MAX_RATE_LIMIT_RETRIES} in ${delay}ms`)
                        await new Promise(r => setTimeout(r, delay))
                        continue
                      }
                    }

                    // A capped turn that produced NOTHING never reached the
                    // tool boundary the cap exists to stop at, so the single
                    // turn bought nothing and cost the whole turn. Observed in
                    // production as a resumed opus[1m] passthrough turn that
                    // ran 108s, yielded no wire event at all, and terminated
                    // `max_turns turns=1`; the client's own identical retry
                    // then answered normally. Reissue it once with the cap
                    // lifted — the refused turn is the one that would have
                    // answered.
                    //
                    // Safe by the guard at the top of this catch: nothing was
                    // yielded downstream, so no SSE frame, no message_start
                    // and no committed priority exposure can be duplicated by
                    // a second attempt. `capturedToolUses` is checked too
                    // because a capped turn WITH captured calls is already
                    // recoverable as a tool_use envelope downstream, and that
                    // is the cheaper answer. `attemptMaxTurns === 1` keeps it
                    // to turns this proxy capped itself: an uncapped budget
                    // that ran out is a different failure, and reissuing it
                    // would spend a turn on an identical attempt.
                    if (
                      passthrough &&
                      !singleTurnCapLifted &&
                      attemptMaxTurns === 1 &&
                      capturedToolUses.length === 0 &&
                      extractSdkTermination(errMsg).reason === "max_turns" &&
                      singleTurnCapLiftRaisesBudget(hasDeferredTools, advisorModel)
                    ) {
                      singleTurnCapLifted = true
                      claudeLog("passthrough.single_turn_cap_lifted", { mode: "stream", model })
                      diagnosticLog.session(
                        `${requestMeta.requestId} single_turn_cap_lifted mode=stream model=${model} ` +
                        `resume=${Boolean(resumeSessionId)}`,
                        requestMeta.requestId,
                      )
                      plog(`[PROXY] ${requestMeta.requestId} capped turn produced nothing — retrying with the turn cap lifted`)
                      continue
                    }

                    throw error
                  }
                }
              })()

              const heartbeat = setInterval(() => {
                heartbeatCount += 1
                try {
                  const payload = encoder.encode(`: ping\n\n`)
                  if (!safeEnqueue(payload, "heartbeat")) {
                    clearInterval(heartbeat)
                    return
                  }
                  if (heartbeatCount % 5 === 0) {
                    claudeLog("stream.heartbeat", { count: heartbeatCount })
                  }
                } catch (error) {
                  claudeLog("stream.heartbeat_failed", {
                    count: heartbeatCount,
                    error: error instanceof Error ? error.message : String(error)
                  })
                  clearInterval(heartbeat)
                }
              }, 15_000)

              const skipBlockIndices = new Set<number>()
              // Complete JSON is needed to repair typed client arguments. Keep
              // text streaming normally and flush each tool's arguments at its stop.
              const passthroughToolBlockNames = new Map<number, string>()

              // Block index remapping: the SDK resets indices on each turn, but
              // we skip intermediate message_start/stop so the client sees one
              // message. Without remapping, turn 2's index=0 collides with turn 1's.
              nextClientBlockIndex = 0
              const sdkToClientIndex = new Map<number, number>()

              // Upstream liveness is judged inside runSdkQueryAttempt, from the
              // moment an attempt's query starts. A guard around `response`
              // would also time everything before that (token refresh, the SDK
              // slot queue, transcript admission, rate-limit backoff) and call
              // the upstream stalled while the request was still waiting on
              // Meridian itself.
              try {
                for await (const message of response) {
                  observePriorityAttemptMessage(message)
                  if (streamClosed && !awaitingEarlyStopDrain) {
                    exitedBeforeCanonicalTerminal = true
                    break
                  }

                  // Capture session ID and only client-visible assistant
                  // UUIDs. Hidden digest assistants share the same client slot
                  // and must not replace its stable tool checkpoint.
                  const observedSessionId = (message as { session_id?: unknown }).session_id
                  if (typeof observedSessionId === "string" && observedSessionId) {
                    const returnedSessionId = observedSessionId
                    currentSessionId = managedFreshTarget && managedForkTarget && !managedForkSuperseded
                      ? managedForkTarget.sessionId
                      : returnedSessionId
                    validateManagedForkResult(returnedSessionId)
                  }
                  const compaction = extractCompaction(message)
                  if (compaction) {
                    logCompaction(compaction, requestMeta.requestId)
                    claudeLog("session.context_compacted", {
                      mode: "stream",
                      trigger: compaction.trigger,
                      preTokens: compaction.preTokens,
                      postTokens: compaction.postTokens,
                      durationMs: compaction.durationMs,
                    })
                    if (compactionNoteEnabled && !awaitingEarlyStopDrain && !earlyStopFired && !streamClosed) {
                      pendingCompactionNotes.push(formatCompactionNote(compaction))
                    }
                  }
                  let assistantAddedForwardedCall = false
                  if (earlyStopEnabled && message.type === "assistant" && !earlyStopFired) {
                    const expectedBefore = earlyStop.expected.size
                    noteAssistantMessage(earlyStop, message, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)
                    assistantAddedForwardedCall = earlyStop.expected.size > expectedBefore
                  } else if (earlyStopEnabled && message.type === "user" && !earlyStopFired) {
                    noteUserContent(earlyStop, (message as any).message?.content)
                  }
                  if (trackUncapturedTools && message.type === "user") {
                    for (const { id, name, reason } of cliRejectedToolResultDetails(message.message.content)) {
                      cliRejectedTools.set(id, {
                        name: resolveClientToolName(name, passthroughMcp?.clientNameByAlias, passthroughMcpName),
                        reason,
                      })
                    }
                  }
                  if (earlyStopEnabled && !earlyStopFired) {
                    // A deny may precede the last per-block assistant metadata.
                    // The client-visible stream is the completeness oracle: wait
                    // until generation ended, every block closed, and metadata
                    // names exactly the full forwarded ID set. Recheck on both
                    // assistant and user messages so either ordering can settle.
                    if (
                      !turnGenerating &&
                      openClientBlocks.size === 0 &&
                      trackerCoversStreamedCalls(earlyStop, streamedToolUseIds) &&
                      shouldEarlyStop(earlyStop)
                    ) {
                      freezeEarlyStopCheckpoint()
                    }
                  }
                  if (
                    message.type === "assistant" &&
                    (!passthrough || earlyStop.expected.size === 0 || assistantAddedForwardedCall)
                  ) {
                    sdkUuidMap = withClientAssistantUuid(
                      sdkUuidMap,
                      replyPosition,
                      (message as any).uuid
                    )
                    currentClientAssistantUuid = sdkUuidMap[replyPosition] ?? null
                  }
                  if (message.type === "assistant") assistantRefusal = assistantRefusalOf(message)
                  if (message.type === "assistant" && !messageStartEmitted) {
                    const unstreamed = (message as { message?: (typeof unstreamedAssistants)[number] }).message
                    if (unstreamed) {
                      unstreamedAssistants.push(unstreamed)
                      if (unstreamed.usage) lastUsage = { ...lastUsage, ...unstreamed.usage }
                    }
                  }
                  if (message.type === "result") {
                    sawCanonicalResult = true
                    if ((message as { is_error?: unknown }).is_error === true) sawResultError = true
                    const resultUsage = (message as { usage?: unknown }).usage as TokenUsage | undefined
                    if (resultUsage) lastUsage = { ...lastUsage, ...resultUsage }
                    if (outputFormat && "structured_output" in message) {
                      hasStructuredOutput = true
                      structuredOutput = message.structured_output
                    }
                  }

                  if (message.type === "stream_event") {
                    // Once turn 1 is closed to the client, all later wire events
                    // belong to the hidden digest. Ignore them wholesale so a
                    // closed-controller enqueue cannot break the durability
                    // drain before the canonical result arrives.
                    if (awaitingEarlyStopDrain) continue
                    streamEventsSeen += 1
                    if (!firstChunkAt) {
                      firstChunkAt = Date.now()
                      // See the non-stream site: TTFB belongs to the attempt
                      // that actually delivered, not to the first one tried.
                      requestMeta.ttfbMs ??= firstChunkAt - (requestMeta.currentSdkStartedAt ?? firstChunkAt)
                      claudeLog("upstream.first_chunk", {
                        mode: "stream",
                        model,
                        ttfbMs: requestMeta.ttfbMs
                      })
                    }

                    const event = message.event
                    const eventType = (event as any).type
                    const eventIndex = (event as any).index as number | undefined

                    noteGenerationEvent()
                    // Turn-generation boundary: release held deny responses.
                    // message_delta/message_stop = the turn finished cleanly;
                    // a SECOND message_start = the turn ended some other way
                    // (belt-and-suspenders so holds can't leak across turns).
                    if (
                      eventType === "message_delta" ||
                      eventType === "message_stop" ||
                      (eventType === "message_start" && messageStartEmitted)
                    ) {
                      releaseHeldDenies(eventType)
                    }
                    if (eventType === "message_start") {
                      turnGenerating = true
                    }

                    // Native structured output is validated only on the SDK's
                    // final result message. Buffer its partial wire events and
                    // emit one valid Anthropic SSE message after validation.
                    if (outputFormat) {
                      if (eventType === "message_start") {
                        const startUsage = (event as unknown as { message?: { usage?: TokenUsage } }).message?.usage
                        if (startUsage) lastUsage = { ...lastUsage, ...startUsage }
                      } else if (eventType === "message_delta") {
                        const deltaUsage = (event as unknown as { usage?: TokenUsage }).usage
                        if (deltaUsage) lastUsage = { ...lastUsage, ...deltaUsage }
                      }
                      continue
                    }

                    // Track MCP tool blocks (mcp__opencode__*) — these are internal tools
                    // that the SDK executes. Don't forward them to OpenCode.
                    if (eventType === "message_start") {
                      skipBlockIndices.clear()
                      sdkToClientIndex.clear()
                      const startUsage = (event as unknown as { message?: { usage?: TokenUsage } }).message?.usage
                      if (startUsage) lastUsage = { ...lastUsage, ...startUsage }
                      // Only emit the first message_start — subsequent ones are internal SDK turns.
                      // In passthrough mode, the second message_start marks Turn 2 beginning
                      // (SDK processed the blocked tool call and Claude is now summarising).
                      // Close the stream immediately — before ANY Turn 2 content blocks reach
                      // the client — and inject a clean message_delta + message_stop so the
                      // client sees stop_reason:"tool_use" and executes the tool itself.
                      if (messageStartEmitted) {
                        if (passthrough && streamedToolUseIds.size > 0) {
                          if (!streamClosed) {
                            flushOpenClientBlocks("turn2_suppression")
                            if (earlyStopEnabled) {
                              // Alternate SDK ordering: turn 2 can start before
                              // the tool-use message_delta arms the ordinary
                              // drain path. Suppress it, but do not grant the
                              // client a terminal checkpoint until publication.
                              awaitingEarlyStopDrain = true
                              claudeLog("passthrough.turn2_suppressed", { mode: "stream", toolUses: streamedToolUseIds.size })
                              continue
                            }
                            // Kill-switch compatibility interrupts the SDK
                            // tail, but still withholds the terminal wire pair
                            // until the old mapping is durably evicted below.
                            exitedBeforeCanonicalTerminal = true
                            break
                          }
                          continue
                        }
                        continue
                      }
                      messageStartEmitted = true
                    }

                    // Skip intermediate message_stop events (SDK will start another turn)
                    // Only emit message_stop when the final message ends
                    if (eventType === "message_stop") {
                      // Peek: if there are more events coming, skip this message_stop
                      // We handle this by only emitting message_stop at the very end (after the loop)
                      continue
                    }

                    if (eventType === "content_block_start") {
                      const block = (event as any).content_block
                      // Internal chat clients (Cherry Studio): the SDK executes
                      // WebSearch/WebFetch itself. Skip the internal tool_use
                      // block (client can't run it) and the thinking blocks it
                      // can't render, so the stream carries only the final answer.
                      if (
                        pipelineCtx.hidesInternalTools &&
                        (block?.type === "tool_use" ||
                          ((block?.type === "thinking" || block?.type === "redacted_thinking") && !sdkFeatures.thinkingPassthrough))
                      ) {
                        if (eventIndex !== undefined) skipBlockIndices.add(eventIndex)
                        claudeLog("internal_tool.hidden", { mode: "stream", type: block?.type, name: block?.name, index: eventIndex })
                        continue
                      }
                      // Strip thinking blocks in passthrough mode — non-native clients
                      // have no renderer for type:"thinking" and may choke on the
                      // encrypted signature field.
                      if (
                        passthrough &&
                        !pipelineCtx.supportsThinking && !sdkFeatures.thinkingPassthrough &&
                        (block?.type === "thinking" || block?.type === "redacted_thinking")
                      ) {
                        if (eventIndex !== undefined) skipBlockIndices.add(eventIndex)
                        claudeLog("passthrough.thinking_stripped", { mode: "stream", type: block.type, index: eventIndex })
                        continue
                      }
                      if (block?.type === "tool_use" && typeof block.name === "string") {
                        // Filter out ToolSearch — handled internally by the SDK
                        // for deferred tool loading, not visible to the client.
                        if (isSdkToolSearchCall(block.name, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)) {
                          if (eventIndex !== undefined) skipBlockIndices.add(eventIndex)
                          continue
                        }
                        if (passthrough && block.name.startsWith(clientToolPrefix)) {
                          // Passthrough mode: SDK sent the name WITH the mcp__oc__ prefix.
                          // Resolve it back to the name the client declared — usually just
                          // the prefix stripped, but not for a client tool whose own name
                          // carries this namespace (#967).
                          block.name = resolveClientToolName(block.name, passthroughMcp?.clientNameByAlias, passthroughMcpName)
                          if (block.id) streamedToolUseIds.add(block.id)
                        } else if (block.name.startsWith("mcp__")) {
                          // Internal MCP tool (mcp__opencode__* etc.) — skip, SDK handles it
                          if (eventIndex !== undefined) skipBlockIndices.add(eventIndex)
                          continue
                        } else if (passthrough && block.id) {
                          // Passthrough mode: SDK already stripped the mcp__oc__ prefix before
                          // emitting the stream_event (observed in practice — the SDK normalises
                          // tool names in stream events). Track the ID so the early-break
                          // condition fires correctly. The name here is the registered alias,
                          // so it still needs resolving back to what the client declared —
                          // for an ordinary tool that is a no-op.
                          block.name = resolveClientToolName(block.name, passthroughMcp?.clientNameByAlias, passthroughMcpName)
                          streamedToolUseIds.add(block.id)
                        }
                        if (passthrough && eventIndex !== undefined) {
                          const clientTool = requestTools.find((tool: { name: string }) => tool.name === block.name)
                          // NOTE: agent-specific — Task still buffers for alias normalization.
                          if (block.name.toLowerCase() === "task" || hasRepairableToolInput(clientTool?.input_schema)) {
                            passthroughToolBlockNames.set(eventIndex, block.name)
                          }
                        }
                      }
                      // Assign a monotonic client index for this forwarded block
                      if (eventIndex !== undefined) {
                        sdkToClientIndex.set(eventIndex, nextClientBlockIndex++)
                        const toolName = passthroughToolBlockNames.get(eventIndex)
                        if (toolName) {
                          pendingToolArguments.set(sdkToClientIndex.get(eventIndex)!, { name: toolName, json: "" })
                        }
                      }
                    }

                    // Skip deltas and stops for MCP tool blocks
                    if (eventIndex !== undefined && skipBlockIndices.has(eventIndex)) {
                      continue
                    }

                    // Remap block index to monotonic client index
                    if (eventIndex !== undefined && sdkToClientIndex.has(eventIndex)) {
                      (event as any).index = sdkToClientIndex.get(eventIndex)
                    }

                    // Skip intermediate message_delta with stop_reason: tool_use
                    // (SDK is about to execute MCP tools and continue)
                    if (eventType === "message_delta") {
                      const deltaUsage = (event as unknown as { usage?: TokenUsage }).usage
                      if (deltaUsage) lastUsage = { ...lastUsage, ...deltaUsage }
                      const stopReason = (event as any).delta?.stop_reason
                      if (stopReason === "tool_use" && skipBlockIndices.size > 0) {
                        // All tool_use blocks in this turn were MCP — skip this delta
                        continue
                      }
                    }

                    // The stream precedes PreToolUse capture, so it needs the
                    // same argument repair before the client can execute a call.
                    // JSON strings can span chunks; flush once the block is complete.
                    if (
                      passthrough &&
                      eventIndex !== undefined &&
                      passthroughToolBlockNames.has(eventIndex)
                    ) {
                      const clientIdx = sdkToClientIndex.get(eventIndex) ?? eventIndex
                      const buffered = pendingToolArguments.get(clientIdx)
                      if (eventType === "content_block_delta") {
                        const delta = (event as { delta?: { type?: string; partial_json?: string } }).delta
                        if (buffered && delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
                          buffered.json += delta.partial_json
                          continue
                        }
                      }
                      if (eventType === "content_block_stop") {
                        flushToolArguments(clientIdx)
                        passthroughToolBlockNames.delete(eventIndex)
                        // Buffered repair path: the block really stopped.
                        const record = streamedToolBlockRecords.get(clientIdx)
                        if (record) record.naturalStop = true
                      }
                    }

                    // Debug fault injection: swallow this turn's text so the
                    // silent-turn guard can be exercised on demand instead of
                    // waiting for a ~3-in-500 live occurrence (see
                    // shouldInjectSilentTurn). Drops only text deltas — the
                    // block start and stop still go out, which is precisely the
                    // production shape: an empty text block.
                    if (
                      eventType === "content_block_delta" &&
                      (event as any).delta?.type === "text_delta" &&
                      shouldInjectSilentTurn({
                        raw: env("DEBUG_FORCE_SILENT_TURN"),
                        sessionId: agentSessionId,
                      })
                    ) {
                      claudeLog("debug.silent_turn_injected", { sessionId: agentSessionId })
                      continue
                    }

                    // Forward all other events (text, non-MCP tool_use like Task, message events).
                    // Strip SDK-only fields (context_management on message_delta) that stock
                    // Anthropic clients crash on — the real API never returns them (#525).
                    stripNonStandardStreamFields(event)
                    const payload = encoder.encode(`event: ${eventType}\ndata: ${JSON.stringify(event)}\n\n`)
                    if (eventType === "message_delta") {
                      // Withheld, not dropped — see sendTerminalDelta. Every
                      // path that ends the turn flushes it, so the client still
                      // gets exactly one, after any recovered content.
                      pendingTerminalDelta = payload
                    } else {
                      if (
                        eventType === "content_block_delta" &&
                        (event as { delta?: { type?: unknown; text?: unknown } }).delta?.type === "text_delta" &&
                        typeof (event as { delta?: { text?: unknown } }).delta?.text === "string" &&
                        (event as { delta: { text: string } }).delta.text.length > 0 &&
                        !outputFormat
                      ) {
                        const hadTextBeforeNotes = textEventsForwarded > 0
                        if (withheldNote && !withheldNoteEmitted) {
                          withheldNoteEmitted = true
                          const noteEvent = {
                            type: "content_block_delta",
                            index: (event as { index?: number }).index,
                            delta: { type: "text_delta", text: withheldNote },
                          }
                          if (!safeEnqueue(encoder.encode(`event: content_block_delta\ndata: ${JSON.stringify(noteEvent)}\n\n`), "withheld_note_delta")) {
                            break
                          }
                          eventsForwarded += 1
                          textEventsForwarded += 1
                          textCharsForwarded += withheldNote.length
                          claudeLog("response.tool_results_withheld", { mode: "stream", source: "stream_event", count: cappedToolResults.liveCuts.length })
                        }
                        if (pendingCompactionNotes.length > 0 && !sawResultError && !assistantRefusal) {
                          const placement = hadTextBeforeNotes ? "mid_turn" : "leading"
                          const count = pendingCompactionNotes.length
                          const compactionText = pendingCompactionNotes.splice(0).join("")
                          const noteEvent = {
                            type: "content_block_delta",
                            index: (event as { index?: number }).index,
                            delta: { type: "text_delta", text: compactionText },
                          }
                          if (!safeEnqueue(encoder.encode(`event: content_block_delta\ndata: ${JSON.stringify(noteEvent)}\n\n`), "compaction_note_delta")) {
                            break
                          }
                          eventsForwarded += 1
                          textEventsForwarded += 1
                          textCharsForwarded += compactionText.length
                          claudeLog("response.context_compacted", { mode: "stream", source: "stream_event", placement, count })
                        }
                      }
                      if (!safeEnqueue(payload, `stream_event:${eventType}`)) {
                        break
                      }
                      eventsForwarded += 1
                      if (eventType === "content_block_start") contentBlocksForwarded += 1
                      if (eventType === "content_block_start" && (event as { content_block?: { type?: unknown } }).content_block?.type === "tool_use") {
                        clientToolUseExposed = true
                      }
                    }

                    // Track envelope integrity: which forwarded blocks are open.
                    if (eventType === "content_block_start") {
                      const idx = (event as any).index
                      if (typeof idx === "number") openClientBlocks.add(idx)
                    } else if (eventType === "content_block_stop") {
                      const idx = (event as any).index
                      if (typeof idx === "number") openClientBlocks.delete(idx)
                    }

                    // Uncaptured-recovery completeness tracker: record what the
                    // client actually received for each forwarded tool_use block,
                    // AFTER the SDK→client index remap. A block counts as
                    // complete only when its content_block_stop was really
                    // enqueued (synthetic flushOpenClientBlocks closures never
                    // count) and its accumulated JSON parses as an object.
                    if (passthrough && trackUncapturedTools) {
                      const clientIdx = eventIndex !== undefined ? sdkToClientIndex.get(eventIndex) ?? eventIndex : undefined
                      if (clientIdx !== undefined) {
                        if (eventType === "content_block_start") {
                          const block = (event as any).content_block
                          if (block?.type === "tool_use" && typeof block?.id === "string" && block.id) {
                            streamedToolBlockRecords.set(clientIdx, {
                              id: block.id,
                              name: block.name,
                              json: "",
                              startedInputObject: block.input !== undefined && block.input !== null,
                              forwardedStart: true,
                              naturalStop: false,
                            })
                          }
                        } else if (eventType === "content_block_delta") {
                          const delta = (event as any).delta
                          const record = streamedToolBlockRecords.get(clientIdx)
                          if (record && delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
                            record.json += delta.partial_json
                          }
                        } else if (eventType === "content_block_stop") {
                          const record = streamedToolBlockRecords.get(clientIdx)
                          if (record) record.naturalStop = true
                        }
                      }
                    }

                    // NOTE: agent-specific (passthrough mode) — close the client stream
                    // immediately when the model stops for tool_use so the client can
                    // execute the tools and send results back. Without this the SDK
                    // executes the passthrough MCP no-op (→ "passthrough"), feeds that
                    // back to the model, and the model produces an incorrect fallback
                    // response which gets forwarded.
                    //
                    // With checkpoint draining enabled, don't break — keep
                    // consuming invisibly through every deny, the digest, and the
                    // canonical result that makes the assistant UUID durable.
                    // Without it (kill switch), preserve the old wire
                    // behavior by breaking here, then evict the noncanonical
                    // session mapping because closing the query interrupts its tail.
                    if (
                      passthrough &&
                      eventType === "message_delta" &&
                      (event as any).delta?.stop_reason === "tool_use" &&
                      streamedToolUseIds.size > 0
                    ) {
                      flushOpenClientBlocks("drain_close")
                      if (earlyStopEnabled) {
                        // The tool blocks may be visible, but the terminal pair
                        // is the client's permission to act on them. Withhold it
                        // until the fork target wins durable publication below.
                        // A crash before then leaves an incomplete SSE message,
                        // so retry starts from the still-immutable source.
                        awaitingEarlyStopDrain = true
                        continue
                      }
                      // Kill-switch compatibility interrupts the SDK tail,
                      // but does not emit a successful terminal checkpoint
                      // until the old mapping is durably evicted below.
                      exitedBeforeCanonicalTerminal = true
                      break
                    }

                    if (eventType === "content_block_delta") {
                      const delta = (event as any).delta
                      if (delta?.type === "text_delta") {
                        textEventsForwarded += 1
                        if (typeof delta.text === "string") textCharsForwarded += delta.text.length
                      }
                    }
                  }
                }
              } finally {
                clearInterval(heartbeat)
                // Never leak a held deny: if the loop exits for any reason
                // (abort, error, natural end), unblock pending hook responses.
                releaseHeldDenies("stream_loop_exit")
              }

              if (outputFormat) {
                if (!hasStructuredOutput) {
                  throw new Error("Structured output was requested but the SDK returned no structured_output result")
                }
                const text = structuredOutputText(structuredOutput)
                const messageId = `msg_${Date.now()}`
                pendingStructuredFrames = [
                  {
                    payload: encoder.encode(
                      `event: message_start\ndata: ${JSON.stringify({
                        type: "message_start",
                        message: {
                          id: messageId,
                          type: "message",
                          role: "assistant",
                          content: [],
                          model: body.model,
                          stop_reason: null,
                          stop_sequence: null,
                          usage: { input_tokens: lastUsage?.input_tokens ?? 0, output_tokens: 0 },
                        },
                      })}\n\n`,
                    ),
                    source: "structured_message_start",
                  },
                  {
                    payload: encoder.encode(
                      `event: content_block_start\ndata: ${JSON.stringify({
                        type: "content_block_start",
                        index: 0,
                        content_block: { type: "text", text: "" },
                      })}\n\n`,
                    ),
                    source: "structured_block_start",
                  },
                  {
                    payload: encoder.encode(
                      `event: content_block_delta\ndata: ${JSON.stringify({
                        type: "content_block_delta",
                        index: 0,
                        delta: { type: "text_delta", text },
                      })}\n\n`,
                    ),
                    source: "structured_text_delta",
                  },
                  {
                    payload: encoder.encode(
                      `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
                    ),
                    source: "structured_block_stop",
                  },
                ]
                pendingTerminalDelta = encoder.encode(
                  `event: message_delta\ndata: ${JSON.stringify({
                    type: "message_delta",
                    delta: { stop_reason: "end_turn", stop_sequence: null },
                    usage: { output_tokens: lastUsage?.output_tokens ?? 0 },
                  })}\n\n`,
                )
                pendingStructuredTextLength = text.length
              }

              if (passthrough) {
                recordEnvelopeViolations(checkUndeliveredToolUses(capturedToolUses, streamedToolUseIds))
              }
              claudeLog("upstream.completed", {
                mode: "stream",
                model,
                durationMs: Date.now() - upstreamStartAt,
                streamEventsSeen,
                eventsForwarded,
                textEventsForwarded
              })
              if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
              // Accumulate discovered tools into the session-level set
              const sessId = currentSessionId || resumeSessionId
              // A turn that completed is proof the session can still make
              // progress, so its stall streak starts over.
              idleStalls.clear(idleStallSessionKey)
              if (sessId && discoveredTools.size > 0) {
                if (!sessionDiscoveredTools.has(sessId)) sessionDiscoveredTools.set(sessId, new Set())
                for (const t of discoveredTools) sessionDiscoveredTools.get(sessId)!.add(t)
                const newNames = [...discoveredTools].join(", ")
                const allNames = [...sessionDiscoveredTools.get(sessId)!]
                plog(`[PROXY] ${requestMeta.requestId} discovered=${discoveredTools.size} (${newNames}) session_total=${allNames.length}`)
              }

              // A managed fork must identify its preallocated target even when
              // the SDK yielded no session-bearing event. Missing IDs fail closed.
              validateManagedForkResult(currentSessionId)

              // Store only canonical, durable checkpoint turns. Fork/subagent
              // requests and duplicate-aborted sessions never write the cache.
              // A live PTY E2E proved assistant/deny iterator messages may be
              // yielded before their durable transcript records are committed, so a tool turn
              // also requires both a valid assistant checkpoint and SDK result.
              if (currentSessionId && !isIndependentSession && !sawDuplicateToolUse) {
                const checkpointTurn = passthrough && streamedToolUseIds.size > 0
                if (
                  exitedBeforeCanonicalTerminal ||
                  (checkpointTurn && (!earlyStopFired || !sawCanonicalResult))
                ) {
                  const evicted = await evictSession(
                    profileSessionId,
                    profileScopedCwd,
                    lineageMessages,
                    mappingExpectedGeneration,
                    resumeSessionId ?? currentSessionId,
                  )
                  if (!evicted) {
                    throw new Error("Shared session mapping changed before terminal invalidation")
                  }
                  claudeLog("passthrough.noncanonical_session_evicted", { mode: "stream" })
                } else {
                  validateManagedForkResult(currentSessionId)
                  let publicationDeferred = false
                  const deferStreamPublication = async (error: unknown): Promise<false> => {
                    if (!(await deferTerminalPublication(error, "stream", () => evictSession(
                      profileSessionId,
                      profileScopedCwd,
                      lineageMessages,
                      mappingExpectedGeneration,
                      resumeSessionId ?? currentSessionId,
                    )))) throw error
                    publicationDeferred = true
                    return false
                  }
                  await commitManagedFork().catch(deferStreamPublication)
                  assertDurableWritesAllowed()
                  const mappingStored = publicationDeferred ? false : await publishPinnedTranscript(
                    publicationTranscriptLocator(currentSessionId!),
                    () => {
                      assertDurableWritesAllowed()
                      return mapStoreMutation(storeSession(
                        profileSessionId,
                        lineageMessages,
                        currentSessionId!,
                        profileScopedCwd,
                        reconcileReturnedSessionUuids(
                          sdkUuidMap,
                          replyPosition,
                          currentClientAssistantUuid,
                          resumeSessionId,
                          currentSessionId,
                        ),
                        lastUsage,
                        earlyStopFired ? nextPassthroughToolCallAssistantUuid : null,
                        earlyStopFired ? nextPassthroughToolCallIds : null,
                        publicationTranscriptLocator(currentSessionId!),
                        managedForkTarget?.sessionId === currentSessionId ? managedForkSource : undefined,
                        mappingExpectedGeneration,
                        options.priorityPublication,
                        !executionHistory.changed,
                        resumeContextHash,
                        assertDurableWritesAllowed,
                      ), stored => {
                        // JSON cancellation shares this request queue; SQL flags wait for COMMIT below.
                        if (stored && !bookkeepingHandle) {
                          mappingExpectedGeneration = stored
                          if (managedForkTarget?.sessionId === currentSessionId) managedForkPublished = true
                        }
                        return stored
                      })
                    },
                    admissionLifecycleOptions,
                    {
                      key: profileSessionId,
                      cwd: profileScopedCwd,
                      messages: lineageMessages,
                      expectedGeneration: mappingExpectedGeneration,
                      previousSessionId: resumeSessionId,
                    },
                  ).catch(deferStreamPublication)
                  if (mappingStored) {
                    mappingExpectedGeneration = mappingStored
                    if (managedForkTarget?.sessionId === currentSessionId) managedForkPublished = true
                  }
                  if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                    if (
                      mappingStored && !isIndependentSession &&
                      !(await evictSession(
                        profileSessionId,
                        profileScopedCwd,
                        lineageMessages,
                        mappingExpectedGeneration,
                        currentSessionId ?? resumeSessionId,
                      ))
                    ) {
                      throw new Error("Shared session mapping changed after canceled stream publication")
                    }
                    throw new Error("Request canceled after stream publication")
                  }
                  if (!mappingStored && !publicationDeferred) {
                    if (profileSessionId) {
                      throw new Error("Shared session mapping changed before publication")
                    }
                    // A fingerprint is a weak hint, not a client session identity.
                    // Concurrent headerless chats may share it; let the CAS winner
                    // own resume state without failing the other successful response.
                    claudeLog("session.fingerprint_publication_lost", {})
                    void sweepSessionGc()
                  } else if (mappingStored) {
                    mappingExpectedGeneration = mappingStored
                    if (managedForkTarget?.sessionId === currentSessionId) {
                      managedForkPublished = true
                      releaseManagedPins()
                      void sweepSessionGc()
                    }
                    commitSessionTurn(currentSessionId)
                  }
                }
              }

              // Structured output is synthetic, so buffer its complete envelope
              // until the same durable publication barrier as ordinary output.
              // In particular, message_delta is client permission to finalize.
              if (pendingStructuredFrames.length > 0) {
                clientAssistantContentExposed = true
                let structuredFramesForwarded = 0
                for (const frame of pendingStructuredFrames) {
                  if (safeEnqueue(frame.payload, frame.source)) {
                    structuredFramesForwarded += 1
                    if (frame.source === "structured_block_start") contentBlocksForwarded += 1
                  }
                }
                eventsForwarded += structuredFramesForwarded
                pendingStructuredFrames = []
                messageStartEmitted = true
                textEventsForwarded += 1
                textCharsForwarded += pendingStructuredTextLength
                pendingStructuredTextLength = 0
              }

              // Last chance to save a silent turn. The three known causes are
              // fixed; this catches the class — including causes not yet found —
              // one turn before the client is told the request succeeded.
              //
              // Runs only where recovery is still possible: the stream is open,
              // so the recovered answer can actually be forwarded. A turn that
              // already closed for a passthrough tool turn carries tool
              // calls by construction and is never silent.
              //
              // One classification, read twice: here, to decide whether a
              // recovery spend is warranted, and again for the final envelope's
              // telemetry. The counters mutate in between — a closure, not a
              // snapshot.
              const classifyNow = () => classifyTurnOutcome({
                textEvents: textEventsForwarded,
                toolUses: streamedToolUseIds.size,
                blocksForwarded: contentBlocksForwarded,
              })
              const preRecoveryOutcome = classifyNow()
              //
              // `messageStartEmitted` is a hard precondition, not a heuristic:
              // recovery works by appending a text block to the message already
              // open on the wire. With no message_start there is nothing to
              // append to, and emitting blocks would be malformed SSE. That case
              // — the SDK yielding nothing client-visible at all — is already
              // covered by the retry wrapper's didYieldClientEvent check.
              //
              // An auxiliary request has no session of its own to fork, and
              // must not touch the working one (it never owns that mapping, so
              // the fork could not be prepared anyway). Its silent turn is
              // delivered as is; a caption without text is simply not shown.
              if (
                !streamClosed &&
                messageStartEmitted &&
                independentCause !== "auxiliary-request" &&
                shouldAttemptRecovery({
                  outcome: preRecoveryOutcome,
                  alreadyAttempted: silentTurnRecoveryAttempted,
                  clientGone: streamClosed,
                  sessionId: currentSessionId || resumeSessionId,
                  enabled: silentTurnRecoveryEnabled,
                })
              ) {
                silentTurnRecoveryAttempted = true
                const capturedBeforeRecovery = capturedToolUses.length
                claudeLog("response.silent_turn_recovery", {
                  mode: "stream",
                  kind: preRecoveryOutcome.kind,
                  reason: preRecoveryOutcome.kind === "silent" ? preRecoveryOutcome.reason : undefined,
                  sdkSessionId: currentSessionId || resumeSessionId,
                })
                const recoveryLifter = createRecoveryLifter(() => nextClientBlockIndex++)
                // Recovery output is provisional until its exact fork wins the
                // durable mapping CAS. Buffer it so a losing or failed
                // publication cannot expose an answer that no later turn can
                // resume.
                const recoveryLiftedFrames: Array<NonNullable<ReturnType<typeof recoveryLifter.lift>>> = []
                // The fork's identity. Without capturing it the recovered answer
                // lives only in a session nothing points at: storeSession has
                // already run against the pre-fork id, whose tail is the silent
                // turn, so the next continuation resumes the silence and a tool
                // call made here comes back as a tool_result for a tool_use the
                // resumable session never saw.
                let recoverySessionId: string | undefined
                let recoveryToolCallAssistantUuid: string | undefined
                let recoveryTextObserved = false
                let recoverySawCanonicalResult = false
                const recoveryEarlyStop = createEarlyStopTracker()
                const recoveryStreamedToolUseIds = new Set<string>()
                const recoverySourceId = currentSessionId || resumeSessionId
                let recoveryForkSource: TranscriptLocator | undefined
                let recoveryForkTarget: TranscriptLocator | undefined
                let recoveryForkPublished = false
                let recoveryCompleted = false
                let releaseRecoveryForkPins: (() => void) | undefined
                let unexpectedRecoveryFork: TranscriptLocator | undefined
                try {
                  if (!recoverySourceId || !lifecycleMappingKey) {
                    throw new Error("Silent recovery has no durable source mapping")
                  }
                  const storedRecoverySource = lookupSharedSession(lifecycleMappingKey)?.currentTranscript
                  // Copy, for the same reason as the managed fork source above.
                  recoveryForkSource = storedRecoverySource
                    ? { ...storedRecoverySource }
                    : transcriptLocator(recoverySourceId)
                  const recoveryAttachedGeneration = recoveryForkSource.sessionId === recoverySourceId
                    ? await inDurableOrder(() => attachPinnedTranscript(
                      recoveryForkSource!,
                      () => {
                        assertDurableWritesAllowed()
                        return attachSharedTranscriptLocator(
                          lifecycleMappingKey,
                          recoverySourceId,
                          recoveryForkSource!,
                          mappingExpectedGeneration ?? undefined,
                          assertDurableWritesAllowed,
                        )
                      },
            admissionLifecycleOptions,
          ))
                    : false
                  if (!recoveryAttachedGeneration) {
                    throw new Error("Session mapping changed before silent recovery fork preparation")
                  }
                  mappingExpectedGeneration = recoveryAttachedGeneration
                  recoveryForkTarget = transcriptLocator(randomUUID())
                  releaseRecoveryForkPins = pinActiveSessionGcLocators(recoveryForkSource, recoveryForkTarget)
                  recoveryForkSource = await registerLiveTranscript(recoveryForkSource, admissionLifecycleOptions)
                  recoveryForkTarget = await prepareForkForPublication(recoveryForkTarget, admissionLifecycleOptions)
                  try {
                  // Protect recovery parallel calls with the same deny hold as
                  // the main stream. Producer hooks can run before the first
                  // stream event reaches this consumer.
                  turnGenerating = true
                  resumedMappingMayBeAdvanced = true
                  // Bounded by the same idle limit as the main stream. Iterating
                  // the recovery query directly left a stalled recovery holding
                  // an open SSE response and its concurrency slot with nothing
                  // to time it out — the client waits forever on a request that
                  // had already produced a deliverable turn.
                  for await (const event of runSdkQueryAttempt(buildQueryOptions({
                    prompt: SILENT_TURN_NUDGE,
                    model, workingDirectory, clientWorkingDirectory: promptClientWorkingDirectory, clientEnvironmentMayDifferFromProxy, systemContext, claudeExecutable,
                    // The nudge asks for prose, but a tool call is an equally
                    // valid answer — so the tool surface has to stay identical.
                    passthrough, stream: true, sdkAgents, passthroughMcp,
                    cleanEnv: profileEnv, envOverrides, hasDeferredTools, earlyStop: earlyStopEnabled, isForwardedToolUse,
                    resumeSessionId: currentSessionId || resumeSessionId,
                    isUndo: false,
                    // Fork rather than extend: the silent turn is now this
                    // session's tail, and appending to it is what compounds an
                    // empty turn into an empty session (#768 client-abort).
                    resumeSessionAtUuid: nextPassthroughToolCallAssistantUuid,
                    forkSession: true,
                    forkSessionId: recoveryForkTarget.sessionId,
                    sdkHooks, blockedTools: pipelineCtx.blockedTools,
                    incompatibleTools: pipelineCtx.incompatibleTools,
                    mcpServerName: adapter.getMcpServerName(),
                    allowedMcpTools: pipelineCtx.allowedMcpTools, onStderr,
                    effort, thinking, taskBudget, outputFormat, betas, settingSources,
                    codeSystemPrompt: sdkFeatures.codeSystemPrompt,
                    clientSystemPrompt: sdkFeatures.clientSystemPrompt === false ? false : undefined,
                    memory: sdkFeatures.memory, dreaming: sdkFeatures.dreaming,
                    sharedMemory: sdkFeatures.sharedMemory,
                    webFetchPreflight: sdkFeatures.webFetchPreflight, transcriptRetentionDays,
                    claudeAiConnectors: sdkFeatures.claudeAiConnectors,
                    maxBudgetUsd: sdkFeatures.maxBudgetUsd,
                    fallbackModel: sdkFeatures.fallbackModel,
                    sdkDebug: sdkFeatures.sdkDebug,
                    additionalDirectories: sdkFeatures.additionalDirectories
                      ? sdkFeatures.additionalDirectories.split(",").map(d => d.trim()).filter(Boolean)
                      : undefined,
                    advisorModel,
                  }, requestAbort.controller), requestAbort.controller.signal, requestMeta, "silent_recovery", [
                    recoveryForkSource,
                    recoveryForkTarget,
                  ])) {
                    const recoveryMessage = event as any
                    observePriorityAttemptMessage(recoveryMessage)
                    if (recoveryMessage.session_id) {
                      if (recoveryMessage.session_id !== recoveryForkTarget.sessionId) {
                        if (recoveryMessage.session_id !== recoveryForkSource?.sessionId) {
                          unexpectedRecoveryFork = transcriptLocator(recoveryMessage.session_id)
                        }
                        throw new Error(
                          `Managed silent recovery fork returned ${recoveryMessage.session_id}; expected ${recoveryForkTarget.sessionId}`,
                        )
                      }
                      recoverySessionId = recoveryMessage.session_id
                    }
                    if (recoveryMessage.type === "assistant") {
                      noteAssistantMessage(recoveryEarlyStop, recoveryMessage, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)
                    } else if (recoveryMessage.type === "user") {
                      noteUserContent(recoveryEarlyStop, recoveryMessage.message?.content)
                    }
                    if (recoveryMessage.type === "result") recoverySawCanonicalResult = true
                    if (recoveryMessage.type !== "stream_event") continue
                    noteGenerationEvent()
                    const recoveryEvent = recoveryMessage.event as {
                      type?: string
                      content_block?: unknown
                    }
                    if (
                      recoveryEvent.type === "message_delta"
                      || recoveryEvent.type === "message_stop"
                    ) releaseHeldDenies(`silent_recovery_${recoveryEvent.type}`)
                    if (recoveryEvent.type === "message_start") turnGenerating = true
                    if (
                      recoveryEvent.type === "content_block_start"
                      && isClientForwardedToolUse(recoveryEvent.content_block, clientToolPrefix, clientToolSearch, sdkOwnsPrefixedSearch)
                    ) {
                      recoveryStreamedToolUseIds.add(
                        (recoveryEvent.content_block as { id: string }).id,
                      )
                    }
                    // Only text is lifted into the already-open message; the
                    // re-indexing handshake lives in createRecoveryLifter. A
                    // tool call arriving here still counts as a productive
                    // recovery, through the shared PreToolUse capture below.
                    const lifted = recoveryLifter.lift((event as any).event)
                    if (!lifted) continue
                    recoveryLiftedFrames.push(lifted)
                    if (lifted.kind === "text_delta") recoveryTextObserved = true
                  }
                  recoveryCompleted = true
                  releaseHeldDenies("silent_recovery_complete")
                } catch (recoveryError) {
                  releaseHeldDenies("silent_recovery_failed")
                  // A failed recovery must never turn a delivered turn into a
                  // failed request: the client still gets the original envelope,
                  // and the attempt is recorded for the operator.
                  claudeLog("response.silent_turn_recovery_failed", {
                    mode: "stream",
                    error: recoveryError instanceof Error ? recoveryError.message : String(recoveryError),
                  })
                  if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                    throw recoveryError
                  }
                }
                // A recovery tool batch is deliverable only after natural
                // iterator exhaustion, an exact settled assistant checkpoint,
                // and a verified managed target. Otherwise remove every recovery
                // capture so the client cannot receive calls from an abandoned
                // or non-durable fork.
                const recoveryCapturedToolUses = capturedToolUses.slice(capturedBeforeRecovery)
                const recoveryCompletenessIds = recoveryStreamedToolUseIds.size > 0
                  ? recoveryStreamedToolUseIds
                  : new Set(recoveryCapturedToolUses.map((tool) => tool.id))
                const recoveryToolBatchComplete = recoveryCapturedToolUses.length === 0 || (
                  recoveryCompleted
                  && trackerCoversStreamedCalls(recoveryEarlyStop, recoveryCompletenessIds)
                  && shouldEarlyStop(recoveryEarlyStop)
                  && Boolean(settledToolCallAssistantUuid(recoveryEarlyStop))
                )
                const recoveryDurable = recoveryCompleted
                  && recoverySawCanonicalResult
                  && recoverySessionId === recoveryForkTarget?.sessionId
                  && recoveryToolBatchComplete
                if (recoveryDurable && recoveryCapturedToolUses.length > 0) {
                  recoveryToolCallAssistantUuid = settledToolCallAssistantUuid(recoveryEarlyStop)
                }
                silentTurnRecovered = recoveryDurable && (
                  recoveryTextObserved || recoveryCapturedToolUses.length > 0
                )
                if (!silentTurnRecovered && recoveryCapturedToolUses.length > 0) {
                  capturedToolUses.splice(capturedBeforeRecovery)
                }
                // Point the client's session at the fork, so the turn that
                // actually answered is the one the next request resumes. The
                // uuid map is reset rather than carried: those uuids belong to
                // the pre-fork session and would not resolve against the fork,
                // so undo falls back to a full replay — correct, just less
                // efficient, where keeping them would be neither.
                if (
                  recoveryCompleted && silentTurnRecovered && recoverySessionId &&
                  !isIndependentSession && !sawDuplicateToolUse
                ) {
                  const recoverySdkUuidMap: Array<string | null> = Array.from({ length: replyPosition }, () => null)
                  if (!bookkeepingHandle) await commitFork(recoveryForkTarget, admissionLifecycleOptions)
                  assertDurableWritesAllowed()
                  const recoveryMappingStored = await publishPinnedTranscript(
                    recoveryForkTarget,
                    () => {
                      assertDurableWritesAllowed()
                      return mapStoreMutation(storeSession(
                        profileSessionId,
                        lineageMessages,
                        recoverySessionId!,
                        profileScopedCwd,
                        recoverySdkUuidMap,
                        lastUsage,
                        recoveryToolCallAssistantUuid ?? null,
                        recoveryToolCallAssistantUuid ? [...recoveryEarlyStop.expected] : null,
                        recoveryForkTarget,
                        recoveryForkSource,
                        mappingExpectedGeneration,
                        options.priorityPublication,
                        !executionHistory.changed,
                        resumeContextHash,
                        assertDurableWritesAllowed,
                      ), stored => {
                        // JSON cancellation shares this request queue; SQL flags wait for COMMIT below.
                        if (stored && !bookkeepingHandle) {
                          mappingExpectedGeneration = stored
                          recoveryForkPublished = true
                          recoveryPublishedTarget = recoveryForkTarget
                        }
                        return stored
                      })
                    },
                    admissionLifecycleOptions,
                    {
                      key: profileSessionId,
                      cwd: profileScopedCwd,
                      messages: lineageMessages,
                      expectedGeneration: mappingExpectedGeneration,
                      previousSessionId: resumeSessionId,
                    },
                  )
                  if (recoveryMappingStored) {
                    mappingExpectedGeneration = recoveryMappingStored
                    recoveryForkPublished = true
                    recoveryPublishedTarget = recoveryForkTarget
                  }
                  if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                    if (
                      recoveryMappingStored && !isIndependentSession &&
                      !(await evictSession(
                        profileSessionId,
                        profileScopedCwd,
                        lineageMessages,
                        mappingExpectedGeneration,
                        recoverySessionId ?? currentSessionId ?? resumeSessionId,
                      ))
                    ) {
                      throw new Error("Shared session mapping changed after canceled silent-recovery publication")
                    }
                    throw new Error("Request canceled after silent-recovery publication")
                  }
                  if (!recoveryMappingStored) {
                    // Recovery tool calls are withheld until their exact fork is
                    // durably addressable. A fingerprint CAS loser must not emit
                    // calls from the fork that cleanup is about to retire.
                    silentTurnRecovered = false
                    recoveryToolCallAssistantUuid = undefined
                    capturedToolUses.splice(capturedBeforeRecovery)
                    if (profileSessionId) {
                      throw new Error("Shared session mapping changed before silent recovery publication")
                    }
                    claudeLog("session.fingerprint_publication_lost", { mode: "silent_recovery" })
                    void sweepSessionGc()
                  } else {
                    currentSessionId = recoverySessionId
                    nextPassthroughToolCallAssistantUuid = recoveryToolCallAssistantUuid
                    nextPassthroughToolCallIds = recoveryToolCallAssistantUuid
                      ? [...recoveryEarlyStop.expected]
                      : undefined
                    sdkUuidMap.length = 0
                    sdkUuidMap.push(...recoverySdkUuidMap)
                    mappingExpectedGeneration = recoveryMappingStored
                    recoveryForkPublished = true
                    void sweepSessionGc()
                    commitSessionTurn(recoverySessionId)
                  }
                }
                if (!recoveryForkPublished) {
                  silentTurnRecovered = false
                  recoveryToolCallAssistantUuid = undefined
                  capturedToolUses.splice(capturedBeforeRecovery)
                } else if (silentTurnRecovered) {
                  for (const lifted of recoveryLiftedFrames) {
                    const delivered = safeEnqueue(encoder.encode(
                      `event: ${lifted.frame.type}\ndata: ${JSON.stringify(lifted.frame)}\n\n`,
                    ), `silent_recovery_${lifted.kind}`)
                    if (delivered && lifted.kind === "block_start") contentBlocksForwarded += 1
                    if (lifted.kind === "block_start") {
                      eventsForwarded += 1
                    } else if (lifted.kind === "text_delta") {
                      textEventsForwarded += 1
                      textCharsForwarded += lifted.textChars
                    }
                  }
                }
                claudeLog("response.silent_turn_recovery_result", {
                  mode: "stream",
                  recovered: silentTurnRecovered,
                  textEvents: textEventsForwarded,
                  forkedSession: recoverySessionId ?? null,
                })
                // A repaired turn ends the request looking productive, so the
                // end-of-turn classification below says nothing about it — the
                // one event meaning "the loop nearly lost a turn" would leave
                // no trace at session level. Report the PRE-recovery verdict,
                // which is the truth about what upstream actually produced.
                if (silentTurnRecovered && preRecoveryOutcome.kind === "silent") {
                  diagnosticLog.session(
                    `${requestMeta.requestId} silent_turn reason=${preRecoveryOutcome.reason} ` +
                    `blocks=${contentBlocksForwarded} out=${lastUsage?.output_tokens ?? 0} ` +
                    `recovery=succeeded`,
                    requestMeta.requestId,
                  )
                }
                } catch (recoveryError) {
                  claudeLog("response.silent_turn_recovery_failed", {
                    mode: "stream_lifecycle",
                    error: recoveryError instanceof Error ? recoveryError.message : String(recoveryError),
                  })
                  if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                    throw recoveryError
                  }
                } finally {
                  if (unexpectedRecoveryFork) {
                    await registerLiveTranscript(unexpectedRecoveryFork, sessionGcOptions)
                      .then((exact) => abandonFork(exact, sessionGcOptions))
                      .catch((error) => {
                        claudeLog("session.unexpected_fork_track_failed", {
                          mode: "silent_recovery",
                          sessionId: unexpectedRecoveryFork?.sessionId,
                          error: error instanceof Error ? error.message : String(error),
                        })
                      })
                  }
                  if (recoveryForkTarget && !recoveryForkPublished
                    && !uncertainPublications.has(getTranscriptResourceKey(recoveryForkTarget))) {
                    await abandonFork(recoveryForkTarget, sessionGcOptions).catch((error) => {
                      claudeLog("session.fork_abandon_failed", {
                        mode: "silent_recovery",
                        error: error instanceof Error ? error.message : String(error),
                      })
                    })
                    void sweepSessionGc()
                  }
                  if (priorityRollbackRetirement) await priorityRollbackRetirement
                  releaseRecoveryForkPins?.()
                }
              }

              if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                // The passthrough single-step path aborts this request itself so the captured
                // tool_use can be handed back. "canceled" hides that from extractSdkTermination,
                // which only recognises "aborted", so the recovery canRecoverCapturedToolUses
                // gates on abortIsOurs never runs and a deliberate turn end surfaces as a 500.
                const selfAborted =
                  !durableWritesRevoked &&
                  requestAbort.abortSnapshot().cause === "passthrough_single_step"
                throw new Error(
                  selfAborted
                    ? "Request aborted before final stream envelope"
                    : "Request canceled before final stream envelope",
                )
              }

              if (!streamClosed) {
                const unstreamedStopReason = openUnstreamedEnvelope()
                const emitClosedCompactionBlock = (
                  noteText: string,
                  source: string,
                  placement: string,
                  count: number,
                ): boolean => {
                  const noteIndex = nextClientBlockIndex++
                  const frames: Array<[string, Record<string, unknown>]> = [
                    ["content_block_start", { type: "content_block_start", index: noteIndex, content_block: { type: "text", text: "" } }],
                    ["content_block_delta", { type: "content_block_delta", index: noteIndex, delta: { type: "text_delta", text: noteText } }],
                    ["content_block_stop", { type: "content_block_stop", index: noteIndex }],
                  ]
                  for (const [frameType, data] of frames) {
                    if (!safeEnqueue(encoder.encode(`event: ${frameType}\ndata: ${JSON.stringify(data)}\n\n`), `${source}_${frameType}`)) {
                      return false
                    }
                    eventsForwarded += 1
                    if (frameType === "content_block_start") contentBlocksForwarded += 1
                    if (frameType === "content_block_delta") {
                      textEventsForwarded += 1
                      textCharsForwarded += noteText.length
                    }
                  }
                  claudeLog("response.context_compacted", { mode: "stream", source, placement, count })
                  return true
                }
                let noteOnlyStopReason: string | undefined
                if (!messageStartEmitted && pendingCompactionNotes.length > 0 && !outputFormat && capturedToolUses.length === 0 && !assistantRefusal && !sawResultError) {
                  if (safeEnqueue(encoder.encode(
                    `event: message_start\ndata: ${JSON.stringify({
                      type: "message_start",
                      message: {
                        id: `msg_${Date.now()}`, type: "message", role: "assistant", model,
                        content: [], stop_reason: null, stop_sequence: null, usage: lastUsage ?? {},
                      },
                    })}\n\n`
                  ), "compaction_only_message_start")) {
                    messageStartEmitted = true
                    eventsForwarded += 1
                    noteOnlyStopReason = "end_turn"
                    const count = pendingCompactionNotes.length
                    emitClosedCompactionBlock(pendingCompactionNotes.splice(0).join(""), "compaction_only_turn", "compaction_only", count)
                  }
                } else if (
                  messageStartEmitted &&
                  pendingCompactionNotes.length > 0 &&
                  !outputFormat &&
                  textEventsForwarded > 0 &&
                  streamedToolUseIds.size === 0 &&
                  capturedToolUses.length === 0 &&
                  openClientBlocks.size === 0 &&
                  !assistantRefusal &&
                  !sawResultError
                ) {
                  const count = pendingCompactionNotes.length
                  emitClosedCompactionBlock(pendingCompactionNotes.splice(0).join(""), "trailing_compaction", "trailing", count)
                }
                const unseenToolUses = capturedToolUses.filter(tu => !streamedToolUseIds.has(tu.id))

                // In passthrough mode, emit captured tool_use blocks as stream events
                // Skip any that were already forwarded during the stream (dedup by ID)
                if (passthrough && unseenToolUses.length > 0 && messageStartEmitted) {
                  for (let i = 0; i < unseenToolUses.length; i++) {
                    const tu = unseenToolUses[i]!
                    const blockIndex = nextClientBlockIndex++
                    streamedToolUseIds.add(tu.id)

                    // content_block_start
                    if (safeEnqueue(encoder.encode(
                      `event: content_block_start\ndata: ${JSON.stringify({
                        type: "content_block_start",
                        index: blockIndex,
                        content_block: { type: "tool_use", id: tu.id, name: tu.name, input: {} }
                      })}\n\n`
                    ), "passthrough_tool_block_start")) {
                      contentBlocksForwarded += 1
                    }
                    // input_json_delta with the full input
                    safeEnqueue(encoder.encode(
                      `event: content_block_delta\ndata: ${JSON.stringify({
                        type: "content_block_delta",
                        index: blockIndex,
                        delta: { type: "input_json_delta", partial_json: JSON.stringify(tu.input) }
                      })}\n\n`
                    ), "passthrough_tool_input")

                    // content_block_stop
                    safeEnqueue(encoder.encode(
                      `event: content_block_stop\ndata: ${JSON.stringify({
                        type: "content_block_stop",
                        index: blockIndex
                      })}\n\n`
                    ), "passthrough_tool_block_stop")
                  }

                  // Keep the terminal delta withheld until every append-only
                  // block below is complete. Clients may finalize as soon as
                  // they receive message_delta, so no content can follow it.
                }

                // Passthrough mode: scan body.messages for file changes on end_turn
                if (trackFileChanges && passthrough && pipelineCtx.extractFileChangesFromToolUse) {
                  const passthroughChanges = extractFileChangesFromMessages(
                    body.messages || [],
                    pipelineCtx.extractFileChangesFromToolUse
                  )
                  fileChanges.push(...passthroughChanges)
                }

                // Emit file change summary as a text block before closing
                if (trackFileChanges) {
                  const streamFileChangeSummary = formatFileChangeSummary(fileChanges)
                  if (streamFileChangeSummary && messageStartEmitted) {
                    const fcBlockIndex = nextClientBlockIndex++
                    if (safeEnqueue(encoder.encode(
                      `event: content_block_start\ndata: ${JSON.stringify({
                        type: "content_block_start",
                        index: fcBlockIndex,
                        content_block: { type: "text", text: "" },
                      })}\n\n`
                    ), "file_changes_block_start")) {
                      contentBlocksForwarded += 1
                    }
                    safeEnqueue(encoder.encode(
                      `event: content_block_delta\ndata: ${JSON.stringify({
                        type: "content_block_delta",
                        index: fcBlockIndex,
                        delta: { type: "text_delta", text: streamFileChangeSummary },
                      })}\n\n`
                    ), "file_changes_text_delta")
                    safeEnqueue(encoder.encode(
                      `event: content_block_stop\ndata: ${JSON.stringify({
                        type: "content_block_stop",
                        index: fcBlockIndex,
                      })}\n\n`
                    ), "file_changes_block_stop")
                    claudeLog("response.file_changes", { mode: "stream", count: fileChanges.length })
                  }
                }

                // Emit the terminal pair (both were withheld through the turn
                // so recovered content lands ahead of them, where clients can
                // still see it).
                assertPriorityPublicationReady()
                await finalizePriorityPublication()
                if (messageStartEmitted) {
                  sendTerminalDelta(streamedToolUseIds.size > 0 ? "tool_use" : unstreamedStopReason ?? noteOnlyStopReason)
                  sendTerminalStop("final_message_stop")
                }

                try { controller.close() } catch {}
                streamClosed = true

                claudeLog("stream.ended", {
                  model,
                  streamEventsSeen,
                  eventsForwarded,
                  textEventsForwarded,
                  bytesSent,
                  durationMs: Date.now() - requestStartAt
                })
              }

              // Record telemetry for ALL completed streams (including early-close from
              // passthrough tool_use break and client disconnect during enqueue).
              // Must be outside the if(!streamClosed) block.
              {
                const streamTotalDurationMs = Date.now() - requestStartAt

                claudeLog("response.completed", {
                  mode: "stream",
                  model,
                  durationMs: streamTotalDurationMs,
                  streamEventsSeen,
                  eventsForwarded,
                  textEventsForwarded
                })

                const streamQueueWaitMs = totalQueueWaitMs(requestMeta)
                checkTokenHealth(
                  requestMeta.requestId,
                  currentSessionId || resumeSessionId,
                  lastUsage,
                  allMessages.length,
                  isResume,
                  passthrough
                )
                telemetryStore.record({
                  requestId: requestMeta.requestId,
                  timestamp: Date.now(),
                  adapter: adapter.name,
            profileId: profile.id,
            requestSource,
                  routeKind,
                  routeGroupId,
                  routeAttempt,
                  model,
                  requestModel: body.model || undefined,
                  resolvedModel: resolvedHaikuModel(),
                  mode: "stream",
                  isResume,
                  isPassthrough: passthrough,
                  hasDeferredTools,
                  deferredToolCount: hasDeferredTools ? deferredToolCount : undefined,
                  toolCount,
                  discoveredTools: discoveredTools.size > 0 ? [...discoveredTools] : undefined,
            sessionDiscoveredCount: sessionDiscoveredTools.get(currentSessionId || resumeSessionId || "")?.size,
                  lineageType,
                  messageCount: allMessages.length,
                  sdkSessionId: currentSessionId || resumeSessionId,
                  status: 200,
                  queueWaitMs: streamQueueWaitMs,
                  sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
                  sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
                  proxyOverheadMs: Math.max(0, streamTotalDurationMs - streamQueueWaitMs - requestMeta.sdkActiveDurationMs),
                  ttfbMs: requestMeta.ttfbMs ?? null,
                  upstreamDurationMs: requestMeta.sdkActiveDurationMs,
                  totalDurationMs: streamTotalDurationMs,
                  contentBlocks: contentBlocksForwarded,
                  textEvents: textEventsForwarded,
                  error: null,
                  inputTokens: lastUsage?.input_tokens,
                  outputTokens: lastUsage?.output_tokens,
                  cacheReadInputTokens: lastUsage?.cache_read_input_tokens,
                  cacheCreationInputTokens: lastUsage?.cache_creation_input_tokens,
                  cacheHitRate: computeCacheHitRate(lastUsage),
                  ...(envelopeViolations.length > 0 ? { envelopeViolations: [...envelopeViolations] } : {}),
                })

                // The silent-turn invariant (see turnOutcome.ts): a terminal
                // envelope must carry text or a tool call. The old check only
                // logged missing text, which said nothing about whether the
                // client got anything actionable — a tool-only turn tripped it
                // while being perfectly healthy, and a thinking-only turn
                // looked identical to one.
                const turnOutcome = classifyNow()
                if (turnOutcome.kind === "silent") {
                  claudeLog("response.silent_turn", {
                    model,
                    reason: turnOutcome.reason,
                    streamEventsSeen,
                    eventsForwarded,
                    outputTokens: lastUsage?.output_tokens,
                    recovered: silentTurnRecovered,
                    recoveryAttempted: silentTurnRecoveryAttempted,
                  })
                  // Named at session level too: an autonomous run has nobody to
                  // notice a quiet telemetry row, and this is the one event that
                  // means "the loop just lost a turn".
                  diagnosticLog.session(
                    `${requestMeta.requestId} silent_turn reason=${turnOutcome.reason} ` +
                    `blocks=${contentBlocksForwarded} out=${lastUsage?.output_tokens ?? 0} ` +
                    `recovery=${silentTurnRecoveryAttempted ? (silentTurnRecovered ? "succeeded" : "failed") : "off"}`,
                    requestMeta.requestId,
                  )
                }
              }
            } catch (error) {
              // Forced shutdown revokes publication, but cleanup must remain
              // destructive: a client-visible interrupted turn cannot leave its
              // previously published source mapping resumable.
              const failedResumedTurn = isResume && !managedForkTarget && !sawCanonicalResult
              if (
                (requestAbort.controller.signal.aborted || durableWritesRevoked || failedResumedTurn)
                && !isIndependentSession
                && await settleInterruptedMapping() === "evicted"
              ) {
                claudeLog("session.interrupted_mapping_evicted", {
                  mode: "stream",
                  reason: failedResumedTurn ? "noncanonical_resume" : "request_abort",
                })
              }
              if (isClosedControllerError(error)) {
                streamClosed = true
                claudeLog("stream.client_closed", {
                  source: "stream_catch",
                  streamEventsSeen,
                  eventsForwarded,
                  textEventsForwarded,
                  durationMs: Date.now() - requestStartAt
                })
                // This was the only terminal path that returned without
                // settling the session: the mapping stayed pointed at the
                // interrupted tail (every following turn then came back empty)
                // and follow-ups waited on a promise nobody resolved. Both
                // obligations are met before returning.
                const disposition = clientAbortDisposition({
                  isIndependentSession,
                  profileSessionId,
                  currentSessionId,
                  sawDuplicateToolUse,
                  toolCallAssistantUuid: nextPassthroughToolCallAssistantUuid,
                  passthrough,
                })
                const settled = disposition.action === "evict" ? await settleInterruptedMapping() : undefined
                claudeLog("passthrough.client_abort_settled", {
                  action: settled === "preserved"
                    ? "preserve_managed_source"
                    : settled === "interrupted" ? "interrupted_turn_kept" : disposition.action,
                })
                return
              }

              const stderrOutput = stderrLines.join("\n").trim()
              const isFencedCleanupError = error !== null && typeof error === "object" && fencedCleanupErrors.has(error)
              if (stderrOutput && !isFencedCleanupError && error instanceof Error && !error.message.includes(stderrOutput)) {
                error.message = `${error.message}\nSubprocess stderr: ${stderrOutput}`
              }
              const errMsg = isFencedCleanupError
                ? (error instanceof Error ? error.message : "session turn fenced after cleanup failure (unknown_error)")
                : error instanceof Error ? error.message : String(error)
              const streamFailureFields = {
                mode: "stream",
                model,
                durationMs: Date.now() - upstreamStartAt,
                streamEventsSeen,
                textEventsForwarded,
                error: errMsg,
                ...(stderrOutput ? { stderr: stderrOutput } : {})
              }
              let streamErr: { status: number; type: string; message: string }
              if (error instanceof UpstreamIdleError) {
                // Stop advertising retries when this request reaches the ceiling.
                // Subsequent identical requests also fail before opening SSE.
                const verdict = idleStalls.record(
                  idleStallSessionKey,
                  UPSTREAM_IDLE_MS,
                  error.sinceLastMs,
                  { key: idleRequestKey, now: performance.now() },
                )
                claudeLog("upstream.idle_streak", {
                  model,
                  sinceLastMs: error.sinceLastMs,
                  consecutive: verdict.consecutive,
                  ceiling: UPSTREAM_IDLE_MAX_CONSECUTIVE,
                  terminal: verdict.terminal,
                })
                streamErr = { status: verdict.status, type: verdict.type, message: verdict.message }
              } else {
                streamErr = classifyBookkeepingFailure(error, errMsg, model)
              }
              // Failure events mean the turn did not recover; recovered capped
              // turns log upstream.completed. Finally also covers publication
              // throws and rejected awaits before either recovered return.
              let streamRecovery: "tool_use" | "tool_use_uncaptured" | "max_tokens" | undefined
              const sdkTerm = extractSdkTermination(errMsg)
              try {

              // This is where a spent account is actually discovered. The
              // response committed 200 + SSE headers long before the SDK
              // failed, so the refusal can only reach the client as an
              // `event: error` frame in the body - invisible to anything
              // inspecting status codes, which is why an exhausted account went
              // on reporting healthy percentages until now.
              const refusal = streamErr.type === "rate_limit_error"
                ? recordProfileRefusal({
                    profileId: profile.id,
                    message: errMsg,
                    routing: routingMode,
                    internalHop: Boolean(options.forcedProfileId),
                    sessionKey: adapter.getSessionId(c, body),
                  })
                : null

              // How long the client should wait before retrying. A streaming
              // turn's response headers went out with `message_start`, long
              // before this failure existed, so the error frame is the only
              // place a hint can still reach the client (#901).
              let streamRetryAfter = retryAfterSeconds({
                status: streamErr.status,
                errorMessage: errMsg,
                resetAtMs: observedResetAtMs(profile.id, Date.now()),
              })

              // A deliberate single-step abort can be intercepted by a
              // publication guard before the final-envelope guard below runs.
              // That guard reports cancellation, so use the recorded cause
              // directly for tool handoff rather than relying on error words.
              const ownSingleStepAbort =
                !durableWritesRevoked &&
                requestAbort.controller.signal.aborted &&
                requestAbort.abortSnapshot().cause === "passthrough_single_step"

              // Graceful recovery: when max_turns hits in passthrough mode but
              // we already captured tool_use blocks, the client has actionable
              // content — they received the tool_use blocks via SSE before the
              // budget was exhausted. Convert the failure into a clean
              // stop_reason="tool_use" response so the client executes the
              // tools and drives the next turn (the same outcome as a normal
              // tool-use cycle). Without this, the client sees a 500 even
              // though we already streamed everything it needs.
              // "aborted" is accepted only for the proxy's own remaining
              // single-step duplicate abort. Checkpoint settlement no longer
              // aborts, and a client-disconnect abort must not be recovered.
              // "upstream_idle" joins them for the same reason (#770): the guard
              // killed a stalled stream, but the tool calls were already
              // captured and are exactly what the client needs to make progress.
              // Discarding them turns a recoverable stall into a turn the model
              // later reports having "forgotten", because the next resume shows
              // its promise to act with no matching call.
              const capturedRecoveryEligible = canRecoverCapturedToolUses({
                reason: ownSingleStepAbort ? "aborted" : sdkTerm.reason,
                passthrough,
                capturedToolUses: capturedToolUses.length,
                abortIsOurs: ownSingleStepAbort && sawDuplicateToolUse,
              })
              // A turn Claude Code re-sent without streaming (#1098) has opened
              // no envelope yet. Open it from the SDK's complete assistant
              // message so its captured calls can recover like a streamed turn.
              // Only at the proxy's one-turn cap: the SDK iterator has ended
              // after the first model call, so every captured call belongs to
              // the client's turn. A larger budget may have captured calls from
              // a hidden later turn, and an idle stall may have cut the hook off
              // mid-turn; both keep failing as before.
              if (
                capturedRecoveryEligible && sdkTerm.reason === "max_turns" && lastAttemptMaxTurns === 1 &&
                !messageStartEmitted && !streamClosed &&
                !durableWritesRevoked && !requestAbort.abortSnapshot().aborted
              ) {
                openUnstreamedEnvelope()
                // The stream loop never froze a checkpoint because no streamed
                // block could prove the call set complete. The tracker has now
                // seen every call of this turn, and the delivered result means
                // the transcript is durable (see recoverableCheckpoint below).
                if (
                  messageStartEmitted && earlyStopEnabled && !earlyStopFired && sawCanonicalResult &&
                  streamedToolUseIds.size === 0 && shouldEarlyStop(earlyStop)
                ) {
                  freezeEarlyStopCheckpoint()
                }
              }
              const canRecoverAsToolUse = capturedRecoveryEligible && messageStartEmitted

              // Uncaptured streamed calls can recover only with a complete
              // client-visible envelope and no cancellation. The opt-in covers
              // the abort-window shape at the one-turn cap; an explicit CLI
              // dispatch rejection also qualifies by default, at any turn
              // budget, even if that rejection settled the early-stop tracker.
              // A generic failed result may follow an executed tool. Only the
              // CLI's explicit dispatch rejection for EVERY streamed id proves
              // these calls were never run. The existing opt-in abort-window
              // recovery remains separately gated.
              const confirmedToolUnavailable = trackUncapturedTools &&
                streamedToolBlockRecords.size > 0 &&
                [...streamedToolBlockRecords.values()].every(record =>
                  cliRejectedTools.get(record.id)?.name === record.name)
              // The first condition that blocks uncaptured recovery, named in
              // the failure log so the next occurrence is diagnosable from
              // telemetry alone.
              const uncapturedVeto = ((): UncapturedDeliveryVeto | undefined => {
                const predicateVeto = uncapturedRecoveryVeto({
                  reason: sdkTerm.reason,
                  passthrough,
                  capturedToolUses: capturedToolUses.length,
                  streamedToolUses: streamedToolUseIds.size,
                  droppedToolUseIds: droppedToolUseIds.size,
                  sawDuplicateToolUse,
                  forceSingleToolUse,
                  earlyStopFired,
                  uncapturedRecoveryEnabled: uncapturedToolRecoveryEnabled,
                  confirmedToolUnavailable,
                  attemptedMaxTurns: lastAttemptMaxTurns,
                })
                if (predicateVeto) return predicateVeto
                if (!messageStartEmitted) return "envelope_unopened"
                if (streamClosed) return "stream_closed"
                if (pendingTerminalDelta && !confirmedToolUnavailable) return "terminal_delta"
                if (durableWritesRevoked) return "durable_writes_revoked"
                if (requestAbort.abortSnapshot().aborted) return "aborted"
                // Every streamed block must be complete. Without the CLI's
                // rejection there is no proof the call did not run, so it
                // must also name a declared client tool (after alias
                // resolution — records store the resolved name already). A
                // rejected call ran nowhere, so an undeclared name (#1364:
                // `bash_placeholder`, `mcp:oc__bash`) goes to the client as
                // the model wrote it, as the API itself would deliver it, and
                // the client's own invalid-tool result lets the model correct
                // itself.
                for (const record of streamedToolBlockRecords.values()) {
                  const blockVeto = streamedToolBlockVeto(record)
                  if (blockVeto) return blockVeto
                  const declared = requestTools.some((t: { name: string }) => t.name === record.name)
                  if (!declared && !confirmedToolUnavailable) return "undeclared_tool"
                }
                // The tracker must cover every streamed id; a divergence
                // (e.g. a block the buffered path skipped tracking) is a veto.
                if (streamedToolBlockRecords.size !== streamedToolUseIds.size) return "untracked_block"
                return undefined
              })()
              const uncapturedRecoveryActive = uncapturedVeto === undefined

              // A turn-cap stop is the one drain failure whose checkpoint is
              // safe to keep — but only for the CAPTURED path, and the reason
              // is specific: the SDK can only report `max_turns` from a
              // `result` message it has already enqueued, and it awaits its
              // transcript flush on `result` (Query.readMessages in the
              // bundled agent SDK builds the error text from
              // lastErrorResultText, which only a delivered result
              // populates). So in the captured case the transcript is
              // committed by the time we see this.
              //
              // That inference does NOT extend to the uncaptured shape:
              // the CLI's abort path yields the same `max_turns_reached`
              // attachment without running the hook or committing a
              // transcript (verified 2026-09-10, sessions 46466398/ee5c8ac9
              // never wrote one). Uncaptured recovery therefore always
              // evicts; it never publishes a resumeSessionAt checkpoint.
              //
              // Keeping the captured checkpoint lets the next request rewind
              // to the tool-use boundary and append the client's real
              // tool_result, instead of replaying the conversation against a
              // cold cache. Other drain failures remain unsafe and are
              // evicted.
              const recoverableCheckpoint =
                canRecoverAsToolUse &&
                sdkTerm.reason === "max_turns" &&
                Boolean(currentSessionId) &&
                Boolean(nextPassthroughToolCallAssistantUuid) &&
                Boolean(nextPassthroughToolCallIds?.length) &&
                earlyStopFired &&
                !isIndependentSession &&
                !sawDuplicateToolUse

              const mustEvictBeforeRecoveredTerminal =
                (!isIndependentSession && canRecoverAsToolUse && !recoverableCheckpoint) ||
                // Uncaptured recovery never has a tool-boundary UUID to pin
                // (the hook never ran), so the checkpoint is always false and
                // the durable mapping must be invalidated before the terminal
                // authorizes tool execution.
                (!isIndependentSession && uncapturedRecoveryActive && !recoverableCheckpoint)
              let recoveredMappingEvicted = false
              if (
                mustEvictBeforeRecoveredTerminal ||
                (
                  !isIndependentSession &&
                  passthrough &&
                  streamedToolUseIds.size > 0 &&
                  !sawCanonicalResult &&
                  !recoverableCheckpoint
                )
              ) {
                // Do not grant a terminal tool checkpoint while the durable
                // mapping still names an ancestry that lacks those calls.
                const evicted = await evictSession(
                  profileSessionId,
                  profileScopedCwd,
                  lineageMessages,
                  mappingExpectedGeneration,
                  resumeSessionId ?? currentSessionId,
                )
                if (mustEvictBeforeRecoveredTerminal && !evicted) {
                  throw new Error("Shared session mapping changed before recovery invalidation")
                }
                recoveredMappingEvicted = evicted
                claudeLog("passthrough.noncanonical_session_evicted", { mode: "stream", reason: "drain_error" })
              }

              if (canRecoverAsToolUse || uncapturedRecoveryActive) {
                // A recovered stall delivered the client its tool calls, so the
                // session is making progress and its streak starts over. Without
                // this the counter climbs through stalls that were absorbed, and
                // the first genuinely unrecoverable one reads as terminal.
                idleStalls.clear(idleStallSessionKey)

                // Log the recovery at session level (not error) — it's a
                // notable flow control event but not a failure for the client.
                diagnosticLog.session(
                  `${requestMeta.requestId} sdk_termination_recovered${uncapturedRecoveryActive ? "_uncaptured" : ""} ${formatSdkTermination(sdkTerm, {
                    model,
                    requestSource,
                    isResume,
                    hasDeferredTools,
                    sdkSessionId: currentSessionId || resumeSessionId,
                    abort: requestAbort.abortSnapshot(),
                  })} captured=${capturedToolUses.length}${uncapturedRecoveryActive ? ` completed=${streamedToolBlockRecords.size}` : ""}`,
                  requestMeta.requestId,
                )

                // Close any content block whose start was forwarded but whose
                // stop was lost to the abort (SIGTERM can cut the stream after
                // a tool_use block's input deltas but before its stop) — an
                // unterminated block renders client-side as an argument-less
                // aborted call (#552 "red reads").
                flushOpenClientBlocks("recovery")

                // Mirror the success-path emission: send any unseen tool_uses
                // (dedup against streamedToolUseIds), then a clean
                // message_delta with stop_reason="tool_use" + message_stop.
                const unseenToolUses = capturedToolUses.filter(tu => !streamedToolUseIds.has(tu.id))
                for (let i = 0; i < unseenToolUses.length; i++) {
                  const tu = unseenToolUses[i]!
                  const blockIndex = nextClientBlockIndex++
                  streamedToolUseIds.add(tu.id)
                  if (safeEnqueue(encoder.encode(
                    `event: content_block_start\ndata: ${JSON.stringify({
                      type: "content_block_start",
                      index: blockIndex,
                      content_block: { type: "tool_use", id: tu.id, name: tu.name, input: {} }
                    })}\n\n`
                  ), "recover_tool_block_start")) {
                    contentBlocksForwarded += 1
                  }
                  safeEnqueue(encoder.encode(
                    `event: content_block_delta\ndata: ${JSON.stringify({
                      type: "content_block_delta",
                      index: blockIndex,
                      delta: { type: "input_json_delta", partial_json: JSON.stringify(tu.input) }
                    })}\n\n`
                  ), "recover_tool_input")
                  safeEnqueue(encoder.encode(
                    `event: content_block_stop\ndata: ${JSON.stringify({
                      type: "content_block_stop",
                      index: blockIndex
                    })}\n\n`
                  ), "recover_tool_block_stop")
                }
                if (recoverableCheckpoint) {
                  validateManagedForkResult(currentSessionId)
                  await commitManagedFork()
                  assertDurableWritesAllowed()
                  const mappingStored = await publishPinnedTranscript(
                    publicationTranscriptLocator(currentSessionId!),
                    () => {
                      assertDurableWritesAllowed()
                      return mapStoreMutation(storeSession(
                        profileSessionId,
                        lineageMessages,
                        currentSessionId!,
                        profileScopedCwd,
                        reconcileReturnedSessionUuids(
                          sdkUuidMap,
                          replyPosition,
                          currentClientAssistantUuid,
                          resumeSessionId,
                          currentSessionId,
                        ),
                        lastUsage,
                        nextPassthroughToolCallAssistantUuid!,
                        nextPassthroughToolCallIds!,
                        publicationTranscriptLocator(currentSessionId!),
                        managedForkTarget?.sessionId === currentSessionId ? managedForkSource : undefined,
                        mappingExpectedGeneration,
                        options.priorityPublication,
                        !executionHistory.changed,
                        resumeContextHash,
                        assertDurableWritesAllowed,
                      ), stored => {
                        // JSON cancellation shares this request queue; SQL flags wait for COMMIT below.
                        if (stored && !bookkeepingHandle) {
                          mappingExpectedGeneration = stored
                          if (managedForkTarget?.sessionId === currentSessionId) managedForkPublished = true
                        }
                        return stored
                      })
                    },
                    admissionLifecycleOptions,
                    {
                      key: profileSessionId,
                      cwd: profileScopedCwd,
                      messages: lineageMessages,
                      expectedGeneration: mappingExpectedGeneration,
                      previousSessionId: resumeSessionId,
                    },
                  )
                  if (mappingStored) {
                    mappingExpectedGeneration = mappingStored
                    if (managedForkTarget?.sessionId === currentSessionId) managedForkPublished = true
                  }
                  if (requestAbort.controller.signal.aborted || durableWritesRevoked) {
                    if (
                      mappingStored && !isIndependentSession &&
                      !(await evictSession(
                        profileSessionId,
                        profileScopedCwd,
                        lineageMessages,
                        mappingExpectedGeneration,
                        currentSessionId ?? resumeSessionId,
                      ))
                    ) {
                      throw new Error("Shared session mapping changed after canceled recovery publication")
                    }
                    throw new Error("Request canceled after recovery publication")
                  }
                  if (!mappingStored) {
                    // Recovered tool calls remain incomplete on the wire unless
                    // their exact fork wins publication. A fingerprint CAS loss
                    // is not authority to expose a terminal checkpoint either.
                    throw new Error("Shared session mapping changed before recovery publication")
                  } else {
                    mappingExpectedGeneration = mappingStored
                    if (managedForkTarget?.sessionId === currentSessionId) {
                      managedForkPublished = true
                      releaseManagedPins()
                      void sweepSessionGc()
                    }
                    commitSessionTurn(currentSessionId)
                  }
                  if (mappingStored) {
                    claudeLog("passthrough.checkpoint_persisted", {
                      mode: "stream",
                      reason: "single_turn_boundary",
                      toolCalls: nextPassthroughToolCallIds!.length,
                    })
                  }
                }

                // Publication or exact source invalidation is now durable. Only
                // now may the terminal pair authorize the client to submit the
                // recovered tool results.
                assertPriorityPublicationReady()
                await finalizePriorityPublication()
                const terminalDeltaEnqueued = enqueueTerminalDelta(encoder.encode(
                  `event: message_delta\ndata: ${JSON.stringify({
                    type: "message_delta",
                    delta: { stop_reason: "tool_use", stop_sequence: null },
                    usage: { output_tokens: lastUsage?.output_tokens ?? 0 }
                  })}\n\n`
                ), "recover_message_delta")
                const terminalStopEnqueued = sendTerminalStop("recover_message_stop")
                let firstStreamedId: string | undefined
                // NOTE: Pi's headerless refusal stores tools under the matching client call ID.
                if (!profileSessionId && adapterBase === "pi") {
                  for (const id of streamedToolUseIds) {
                    if (!firstStreamedId || id < firstStreamedId) firstStreamedId = id
                  }
                }
                const recoveryToolKey = profileSessionId ??
                  (firstStreamedId ? anonymousRecoveryKey(firstStreamedId) : undefined)
                if (
                  terminalDeltaEnqueued && terminalStopEnqueued &&
                  // An independent Pi turn has no durable SDK mapping to evict.
                  ((recoveredMappingEvicted && mustEvictBeforeRecoveredTerminal) ||
                    (isIndependentSession && !profileSessionId)) &&
                  !requestAbort.controller.signal.aborted &&
                  recoveryToolKey && requestTools.length > 0
                ) {
                  sessionToolCache.set(recoveryToolKey, {
                    sdkSessionId: currentSessionId ?? "",
                    tools: sharedToolList(requestTools),
                    recovery: {
                      prefixHashes: computeMessageHashes(lineageMessages),
                      toolIds: [...streamedToolUseIds],
                    },
                  })
                }
                recordEnvelopeViolations(checkUndeliveredToolUses(capturedToolUses, streamedToolUseIds))

                // Record as success — the client got a usable response.
                if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
                const recoverTotalMs = Date.now() - requestStartAt
                const recoverQueueWaitMs = totalQueueWaitMs(requestMeta)
                telemetryStore.record({
                  requestId: requestMeta.requestId,
                  timestamp: Date.now(),
                  adapter: adapter.name,
                  profileId: profile.id,
                  routeKind,
                  routeGroupId,
                  routeAttempt,
                  requestSource,
                  model,
                  requestModel: body.model || undefined,
                  resolvedModel: resolvedHaikuModel(),
                  mode: "stream",
                  isResume,
                  isPassthrough: passthrough,
                  hasDeferredTools,
                  deferredToolCount: hasDeferredTools ? deferredToolCount : undefined,
                  toolCount,
                  lineageType,
                  messageCount: allMessages.length,
                  sdkSessionId: currentSessionId || resumeSessionId,
                  status: 200,
                  queueWaitMs: recoverQueueWaitMs,
                  sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
                  sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
                  proxyOverheadMs: Math.max(0, recoverTotalMs - recoverQueueWaitMs - requestMeta.sdkActiveDurationMs),
                  ttfbMs: requestMeta.ttfbMs ?? null,
                  upstreamDurationMs: requestMeta.sdkActiveDurationMs,
                  totalDurationMs: recoverTotalMs,
                  contentBlocks: contentBlocksForwarded,
                  textEvents: textEventsForwarded,
                  error: null,
                  // The capped tool handoff makes this the ordinary path for a
                  // passthrough tool turn, not a rare failure. Omitting tokens
                  // here would leave the highest-volume turn in the system
                  // reporting nothing, and would understate passthrough spend
                  // in exactly the dashboards used to watch it. The SDK's
                  // terminal result carries the authoritative usage even when
                  // it reports max_turns, so lastUsage is populated by now.
                  // The operator-facing line comes from the same source; see
                  // the logUsage call above this record.
                  inputTokens: lastUsage?.input_tokens,
                  outputTokens: lastUsage?.output_tokens,
                  cacheReadInputTokens: lastUsage?.cache_read_input_tokens,
                  cacheCreationInputTokens: lastUsage?.cache_creation_input_tokens,
                  cacheHitRate: computeCacheHitRate(lastUsage),
                  ...(envelopeViolations.length > 0 ? { envelopeViolations: [...envelopeViolations] } : {}),
                })

                if (!streamClosed) {
                  try { controller.close() } catch {}
                  streamClosed = true
                }
                streamRecovery = uncapturedRecoveryActive ? "tool_use_uncaptured" : "tool_use"
                return
              }

              // The streaming counterpart of the non-streaming capped-turn
              // branch above. The turn spent its single-turn budget without
              // producing a forwardable tool call, but content already reached
              // the client. Falling through would answer a half-delivered turn
              // with an error frame, which a client can only surface as a hard
              // failure over an answer that is already on screen — the
              // "Reached maximum number of turns (1)" stream error reported
              // against a turn whose text had rendered.
              //
              // Close it the way every other cut-off turn is closed instead:
              // `max_tokens`, the wire's word for truncation, and no error
              // event. `end_turn` would be the silent-turn lie #768 exists to
              // prevent, and the error frame is a dead end where the client
              // could otherwise continue. The non-streaming path has answered
              // this shape honestly since the turn budget dropped to one; its
              // comment already claims streaming does the same, and this is
              // what makes that true.
              //
              // Nothing durable changes on this path: with no captured tool
              // calls there is no checkpoint to publish and no mapping to
              // advance, exactly as on the throwing path it replaces.
              //
              // Two shapes are deliberately left on the error path.
              //
              // A turn that forwarded only `message_start`, or an empty text
              // block, delivered no actionable content. `eventsForwarded`
              // includes envelope events and `nextClientBlockIndex` includes
              // non-text blocks, so neither is a content oracle. Count actual
              // text characters: an empty text delta carries no answer either.
              //
              // A tool_use block already on the wire with nothing captured
              // means the hook never let those calls stand (forced-single
              // overflow, duplicate abort, early-stop reversion). Ending that
              // with `max_tokens` leaves a call the client is told neither to
              // run nor to discard, so it keeps the error it gets today.
              // #874: the client's own `max_tokens` stopping generation is the
              // same shape as a capped turn — a truncated but complete answer
              // that must close as `max_tokens`, not as an error frame. It is
              // not passthrough-specific and does not arrive as `max_turns`,
              // so it joins the condition rather than reusing it.
              //
              // The no-tool-calls guard is deliberately kept for the cap case
              // too. A cap that lands mid-`tool_use` would otherwise deliver a
              // half-built call, which is the #552 "red reads" failure this
              // codebase has paid for repeatedly. That shape stays on the error
              // path until it can be delivered safely.
              const outputCapTruncated = Boolean(clientMaxOutputTokens) && isOutputTokenCapExceeded(errMsg)
              if (
                (
                  (passthrough && sdkTerm.reason === "max_turns") ||
                  outputCapTruncated
                ) &&
                capturedToolUses.length === 0 &&
                streamedToolUseIds.size === 0 &&
                messageStartEmitted &&
                // A capped turn need not have produced text. With a small cap
                // the model's thinking can consume the whole budget before any
                // text is forwarded, and an EMPTY response with
                // `stop_reason: max_tokens` is exactly what the wire defines
                // for that — the client asked for 16 tokens and thinking spent
                // them. For `max_turns` the same emptiness means something went
                // wrong and stays on the error path, which is why the text
                // requirement survives only for that case.
                (outputCapTruncated || textCharsForwarded > 0)
              ) {
                flushOpenClientBlocks("capped_turn")
                diagnosticLog.session(
                  `${requestMeta.requestId} sdk_termination_truncated ${formatSdkTermination(sdkTerm, {
                    model,
                    requestSource,
                    isResume,
                    hasDeferredTools,
                    sdkSessionId: currentSessionId || resumeSessionId,
                    abort: requestAbort.abortSnapshot(),
                  })} blocks=${nextClientBlockIndex}`,
                  requestMeta.requestId,
                )
                claudeLog("passthrough.capped_turn_truncated", {
                  mode: "stream",
                  blocks: nextClientBlockIndex,
                })
                plog(`[PROXY] ${requestMeta.requestId} capped turn produced no forwardable tool call — reporting as truncated`)
                enqueueTerminalDelta(encoder.encode(
                  `event: message_delta\ndata: ${JSON.stringify({
                    type: "message_delta",
                    delta: { stop_reason: "max_tokens", stop_sequence: null },
                    usage: { output_tokens: lastUsage?.output_tokens ?? 0 }
                  })}\n\n`
                ), "capped_turn_message_delta")
                sendTerminalStop("capped_turn_message_stop")

                if (lastUsage) logUsage(requestMeta.requestId, lastUsage)
                const cappedTotalMs = Date.now() - requestStartAt
                const cappedQueueWaitMs = totalQueueWaitMs(requestMeta)
                telemetryStore.record({
                  requestId: requestMeta.requestId,
                  timestamp: Date.now(),
                  adapter: adapter.name,
                  profileId: profile.id,
                  requestSource,
                  model,
                  requestModel: body.model || undefined,
                  resolvedModel: resolvedHaikuModel(),
                  mode: "stream",
                  isResume,
                  isPassthrough: passthrough,
                  hasDeferredTools,
                  deferredToolCount: hasDeferredTools ? deferredToolCount : undefined,
                  toolCount,
                  lineageType,
                  messageCount: allMessages.length,
                  sdkSessionId: currentSessionId || resumeSessionId,
                  status: 200,
                  queueWaitMs: cappedQueueWaitMs,
                  sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
                  sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
                  proxyOverheadMs: Math.max(0, cappedTotalMs - cappedQueueWaitMs - requestMeta.sdkActiveDurationMs),
                  ttfbMs: requestMeta.ttfbMs ?? null,
                  upstreamDurationMs: requestMeta.sdkActiveDurationMs,
                  totalDurationMs: cappedTotalMs,
                  contentBlocks: contentBlocksForwarded,
                  textEvents: textEventsForwarded,
                  error: null,
                  inputTokens: lastUsage?.input_tokens,
                  outputTokens: lastUsage?.output_tokens,
                  cacheReadInputTokens: lastUsage?.cache_read_input_tokens,
                  cacheCreationInputTokens: lastUsage?.cache_creation_input_tokens,
                  cacheHitRate: computeCacheHitRate(lastUsage),
                  ...(envelopeViolations.length > 0 ? { envelopeViolations: [...envelopeViolations] } : {}),
                })

                if (!streamClosed) {
                  try {
                    controller.close()
                  } catch (error) {
                    claudeLog("stream.close_failed", { source: "capped_turn", error: String(error) })
                  }
                  streamClosed = true
                }
                streamRecovery = "max_tokens"
                return
              }

              const unparseableJsonErr = unparseableToolJsonRejectionError({
                reason: sdkTerm.reason,
                passthrough,
                attemptedMaxTurns: lastAttemptMaxTurns,
                capturedToolUses: capturedToolUses.length,
                toolCalls: [...streamedToolBlockRecords.values()],
                streamedBlocks: [...streamedToolBlockRecords.values()],
                cliRejections: cliRejectedTools,
                uncapturedVeto,
                requireIncompleteJsonVeto: true,
                classifiedError: streamErr,
              })
              if (unparseableJsonErr) {
                streamErr = unparseableJsonErr
                streamRetryAfter = null
              }

              // What the client actually got is part of the failure, not a
              // detail: the recovery and truncation branches above key off it,
              // so a bare termination line leaves the operator unable to tell
              // an error over rendered text from one that delivered nothing.
              // Reconstructing it from telemetry's null TTFB is archaeology.
              diagnosticLog.error(
                `${requestMeta.requestId} ${formatSdkTermination(sdkTerm, {
                  model,
                  requestSource,
                  isResume,
                  hasDeferredTools,
                  sdkSessionId: currentSessionId || resumeSessionId,
                  abort: requestAbort.abortSnapshot(),
                })} envelope=${messageStartEmitted ? "open" : "unopened"} blocks=${contentBlocksForwarded} ` +
                `text=${textEventsForwarded} tools=${capturedToolUses.length}/${streamedToolUseIds.size}` +
                // Streamed calls the hook never captured: say which veto kept
                // them from the client, and how many the CLI explicitly refused.
                (passthrough && capturedToolUses.length === 0 && streamedToolUseIds.size > 0 && uncapturedVeto
                  ? ` uncaptured_veto=${uncapturedVeto} cli_rejected=${cliRejectedTools.size}`
                  : ""),
                requestMeta.requestId,
              )

              // Record the failed request in the telemetry store. Without this,
              // streaming errors would not appear in /telemetry/requests at all
              // (the success path's record call never runs when this catch fires).
              const streamErrTotalMs = Date.now() - requestStartAt
              const streamErrQueueWaitMs = totalQueueWaitMs(requestMeta)
              telemetryStore.record({
                requestId: requestMeta.requestId,
                timestamp: Date.now(),
                adapter: adapter.name,
                profileId: profile.id,
                routeKind,
                routeGroupId,
                routeAttempt,
                routeRefusedBucket: refusal?.bucket ?? undefined,
                requestSource,
                model,
                requestModel: body.model || undefined,
                resolvedModel: resolvedHaikuModel(),
                mode: "stream",
                isResume,
                isPassthrough: passthrough,
                hasDeferredTools,
                deferredToolCount: hasDeferredTools ? deferredToolCount : undefined,
                toolCount,
                lineageType,
                messageCount: allMessages.length,
                sdkSessionId: currentSessionId || resumeSessionId,
                status: streamErr.status,
                queueWaitMs: streamErrQueueWaitMs,
                sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
                sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
                proxyOverheadMs: Math.max(0, streamErrTotalMs - streamErrQueueWaitMs - requestMeta.sdkActiveDurationMs),
                ttfbMs: requestMeta.ttfbMs ?? null,
                upstreamDurationMs: requestMeta.sdkActiveDurationMs,
                totalDurationMs: streamErrTotalMs,
                contentBlocks: contentBlocksForwarded,
                textEvents: textEventsForwarded,
                error: streamErr.type,
              })

              // If we already emitted message_start, close the message cleanly so
              // clients that access usage.input_tokens don't crash on the incomplete response.
              //
              // The stop_reason here is load-bearing. This path runs when the
              // turn FAILED, and it used to send "end_turn" — the wire's word
              // for "the model finished and had nothing more to say". A client
              // cannot distinguish that from success, so it does not retry, and
              // an autonomous loop treats a crashed turn as a completed one.
              // The error event that follows arrives AFTER message_stop, which
              // most clients have already stopped reading.
              //
              // A turn cut off mid-generation is exactly what "max_tokens"
              // describes on the wire — truncated, not finished — and every
              // Anthropic-compatible client already handles it.
              //
              // Unconditional, including when text was already forwarded (#770).
              // The earlier carve-out reserved "end_turn" for "the model really
              // did produce a complete answer before the failure", but nothing
              // here can know that: reaching this branch means the turn raised
              // instead of completing, and a partial answer followed by a crash
              // is still a truncation. Emitting "end_turn" there was the one
              // value that actively lies, and it lies in the direction that
              // makes an autonomous loop stop.
              //
              // A safeguard refusal is the one exception: it was not cut off,
              // and "max_tokens" tells the client to continue, which resends
              // the refused conversation (#1511).
              if (messageStartEmitted) {
                // An upstream failure can cut a block between its start and
                // stop. Close every forwarded block before any terminal or
                // error frame so the client never commits a dangling envelope.
                flushOpenClientBlocks("error")
                const errorStopReason = assistantRefusal ? "refusal" : "max_tokens"
                claudeLog("response.error_envelope", {
                  mode: "stream",
                  stopReason: errorStopReason,
                  textEvents: textEventsForwarded,
                  classified: streamErr.type,
                })
                enqueueTerminalDelta(encoder.encode(
                  `event: message_delta\ndata: ${JSON.stringify({
                    type: "message_delta",
                    delta: {
                      stop_reason: errorStopReason,
                      stop_sequence: null,
                      ...(assistantRefusal ? { stop_details: assistantRefusal.stopDetails } : {}),
                    },
                    usage: { output_tokens: 0 }
                  })}\n\n`
                ), "error_message_delta")
                // The error goes out BEFORE message_stop, not after.
                //
                // message_stop is the wire's end-of-message marker: clients stop
                // reading the body at it, so an error event queued afterwards was
                // written into a stream nobody was still consuming. That is how a
                // failed turn arrived looking like a successful one — the
                // incompleteness existed in the SSE, one frame too late to be
                // seen. Ordering it first is what makes the failure reach the
                // client at all.
                safeEnqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({
                  type: "error",
                  error: { type: streamErr.type, message: streamErr.message, ...retryAfterBodyFields(streamRetryAfter) }
                })}\n\n`), "error_event_before_stop")
                sendTerminalStop("error_message_stop")
              } else {
                // No message_start was ever emitted, so there is no message to
                // close — the error event is the whole response.
                safeEnqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({
                  type: "error",
                  error: { type: streamErr.type, message: streamErr.message, ...retryAfterBodyFields(streamRetryAfter) }
                })}\n\n`), "error_event")
              }
              if (!streamClosed) {
                try { controller.close() } catch {}
                streamClosed = true
              }
              } finally {
                if (streamRecovery) {
                  claudeLog("upstream.completed", {
                    mode: "stream",
                    model,
                    durationMs: Date.now() - upstreamStartAt,
                    streamEventsSeen,
                    eventsForwarded,
                    textEventsForwarded,
                    sdkTermination: sdkTerm.reason,
                    recovery: streamRecovery,
                  })
                } else {
                  claudeLog("upstream.failed", streamFailureFields)
                  claudeLog("proxy.anthropic.error", { error: errMsg, classified: streamErr.type })
                }
              }
            } finally {
              // Guard: a marking the body's cancel() started lands before the
              // stream completes and the turn lease lets the next request read,
              // even on a terminal path that did not settle through it.
              if (interruptMarking) await interruptMarking
              await abandonManagedFork("stream_complete_without_commit")
              // A client cancel during this cleanup queues an eviction that may
              // yet fence the turn or start a rollback retirement. The turn ends,
              // and releases its session, only once every queued store write has
              // landed, as when an eviction completed inside cancel() itself.
              for (let settled: Promise<unknown> | undefined; settled !== durableTail;) {
                settled = durableTail
                await settled
                if (priorityRollbackRetirement) await priorityRollbackRetirement
              }
              // Detach only when this handler owns the link. An ADOPTED
              // request-wide link must stay attached: a later profile-failover
              // attempt re-enters this handler with the same link, and a
              // per-attempt detach would deafen it to watchdog, subtree,
              // client, and shutdown aborts for the rest of the request.
              if (ownsAbortLink) requestAbort.detach()
            }
            })().catch((error: unknown) => terminateFailedStream(error)).finally(() => {
              resolveStreamCompletion()
            })
          },
          async cancel(reason) {
            requestAbort.setCause("stream_cancel")
            requestAbort.abort(reason)
            // Only the owner detaches the link; an adopted request-wide link
            // stays attached for the outer handler's lifetime.
            if (ownsAbortLink) requestAbort.detach()
            // A cancelled response body is the other way a client says "stop",
            // and the only one an in-process caller can reach. Children are
            // cancelled here as well, latched so a real socket teardown —
            // which trips both this and the request signal — propagates once.
            requestMeta.cascadeSubtreeCancel?.("stream_cancel")
            // A direct resume or already-published target may have advanced.
            // An unpublished managed fork writes only its isolated target, so
            // the still-authoritative source mapping is preserved, or kept
            // behind the interrupted-turn check when output reached the client.
            if (!isIndependentSession && await settleInterruptedMapping() === "evicted") {
              claudeLog("passthrough.client_abort_settled", { action: "evict", source: "stream_cancel" })
            }
          },
        })

        // Streaming retries and silent recovery can replace the physical SDK
        // transcript after the HTTP headers have already been sent. Advertising
        // a speculative ID here would let clients persist an abandoned target.
        // The canonical session ID remains available in non-stream responses
        // and in the durable session mapping used for every continuation.
        streamOwnsAbortLink = true
        const streamResponse = new Response(readable, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
            ...withheldHeaders,
          }
        })
        responseCompletions.set(streamResponse, streamCompletion)
        return streamResponse
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error)
        claudeLog("error.unhandled", {
          durationMs: Date.now() - requestStartAt,
          error: errMsg
        })

        // Detect specific error types and return helpful messages
        const classified = requestAbort.controller.signal.aborted
          ? { status: 499, type: "request_cancelled", message: "The request was cancelled" }
          : error instanceof IdleStallCeilingError
            ? error.verdict
            : error instanceof UnparseableToolJsonError
              ? error.classified
              : classifyBookkeepingFailure(error, errMsg)

        // Non-streaming failures still own their headers here, so the hint goes
        // out as a real `Retry-After` (#901). `resolvedProfileId` is undefined
        // when the request died before profile resolution, which just means the
        // per-status default stands.
        const retryAfter = retryAfterSeconds({
          status: classified.status,
          errorMessage: errMsg,
          resetAtMs: observedResetAtMs(resolvedProfileId, Date.now()),
        })

        claudeLog("proxy.error", { error: errMsg, classified: classified.type })

        const refusal = classified.type === "rate_limit_error"
          ? recordProfileRefusal({
              profileId: attributedProfileId ?? resolvedProfileId ?? null,
              message: errMsg,
              routing: attributedRoutingMode ?? getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing")),
              internalHop: Boolean(options.forcedProfileId),
            })
          : null

        // Surface the SDK termination reason. Outer-catch context is limited —
        // model/isResume/etc. may not be assigned yet if the error fired early —
        // so include only the request-source header (resolved before any work).
        const sdkTerm = extractSdkTermination(errMsg)
        diagnosticLog.error(
          `${requestMeta.requestId} ${formatSdkTermination(sdkTerm, {
            requestSource: c.req.header("x-meridian-source")?.slice(0, 64) || undefined,
            abort: requestAbort.abortSnapshot(),
          })}${error instanceof UnparseableToolJsonError ? ` ${error.diagnosticSuffix}` : ""}`,
          requestMeta.requestId,
        )

        const errorQueueWaitMs = totalQueueWaitMs(requestMeta)
        const errorTotalMs = Date.now() - requestStartAt
        telemetryStore.record({
          requestId: requestMeta.requestId,
          timestamp: Date.now(),
          adapter: adapter.name,
          profileId: attributedProfileId ?? resolvedProfileId,
          routeKind: classifyRouteKind({
            pinnedProfileHeader: c.req.header("x-meridian-profile"),
            priorityHop: routeAttempt !== undefined,
            routingMode: attributedRoutingMode,
          }),
          routeGroupId,
          routeAttempt,
          routeRefusedBucket: refusal?.bucket ?? undefined,
          model: attemptedModel ?? "unknown",
          requestModel: attemptedRequestModel,
          mode: "non-stream",
          isResume: false,
          isPassthrough: envBool("PASSTHROUGH"),
          hasDeferredTools: undefined,
          deferredToolCount: undefined,
          toolCount: undefined,
          lineageType: undefined,
          messageCount: undefined,
          sdkSessionId: undefined,
          status: classified.status,
          queueWaitMs: errorQueueWaitMs,
          sessionQueueWaitMs: requestMeta.sessionQueueWaitMs,
          sdkQueueWaitMs: requestMeta.sdkQueueWaitMs,
          proxyOverheadMs: Math.max(0, errorTotalMs - errorQueueWaitMs - requestMeta.sdkActiveDurationMs),
          ttfbMs: null,
          upstreamDurationMs: requestMeta.sdkActiveDurationMs,
          totalDurationMs: errorTotalMs,
          contentBlocks: 0,
          textEvents: 0,
          error: classified.type,
        })

        return new Response(
          JSON.stringify({
            type: "error",
            error: {
              type: classified.type,
              message: classified.message,
              // Mirrored in the body so one field name means one thing on both
              // the JSON and SSE paths; the header above is the contract.
              ...retryAfterBodyFields(retryAfter),
            },
          }),
          {
            status: classified.status,
            headers: { "Content-Type": "application/json", ...retryAfterHeaders(retryAfter) },
          }
        )
      } finally {
        if (!streamOwnsAbortLink) {
          await abandonManagedFork("request_complete_without_commit")
          if (ownsAbortLink) requestAbort.detach()
        }
      }
    })
  }

  /**
   * Report one propagated subtree cancellation.
   *
   * Split out so the two client-reachable abort paths (request signal, cancelled
   * response body) log identically and differ only in `source`.
   */
  const logSubtreeCancel = (
    parentKey: string,
    cancelled: { readonly keys: readonly string[]; readonly requestIds: readonly string[] },
    requestId: string,
    source: string,
  ): void => {
    const children = cancelled.keys.map((key) => truncateSessionKey(key))
    claudeLog("session.tree_cancel_propagated", {
      requestId,
      source,
      parent: truncateSessionKey(parentKey),
      children,
      requests: cancelled.requestIds.length,
    })
    // Named at session level: an autonomous run has nobody watching the
    // dashboard, and this is the event that explains why a child turn died.
    diagnosticLog.session(
      `${requestId} session_tree_cancel source=${source} parent=${truncateSessionKey(parentKey)} `
      + `children=${children.join(",")} requests=${cancelled.requestIds.length}`,
      requestId,
    )
  }

  const handleWithQueue = async (c: Context, endpoint: string) => {
    // An internal hop carries a request the public route already admitted;
    // re-checking the gate here would refuse work that is legitimately in
    // flight. Everything arriving from the wire is gated normally.
    const inheritedOwner = claimClaudeAdmission(c)
    if (!inheritedOwner && draining) return drainingResponse()
    if (!inheritedOwner && c.req.raw.signal.aborted) return cancelledResponse()
    const owner = inheritedOwner ?? ownClaudeAdmission(c, true)
    const requestId = owner.requestId
    let queueEnteredAt = owner.entryStartedAt ?? owner.enteredAt
    claudeLog("request.enter", { requestId, endpoint })
    let sessionTurnLease: SessionTurnLease | undefined
    let crossProcessTurnLease: CrossProcessTurnLease | undefined
    let sessionTreeRegistration: SessionTreeRegistration | undefined
    let detachSubtreeAbortWatch: (() => void) | undefined
    let subtreeSessionKey: string | undefined
    let subtreeCascaded = false
    /**
     * Cancel this request's live session subtree.
     *
     * Scope is deliberately narrow. Only a CLIENT abort propagates: a parent
     * turn that merely completes leaves its children running, because a
     * subagent routinely outlives the turn that spawned it. The shutdown path
     * already aborts every in-flight request directly, and the lease watchdog
     * is a proxy-side fence rather than a user intent, so neither cascades.
     *
     * Each child is aborted through its OWN request abort controller — the same
     * one the lease watchdog and `forceAbortInFlight` use — so the mapping
     * eviction, SDK permit release, and turn-lease release that follow are the
     * existing abort path's, not a second implementation of it.
     *
     * Latched unconditionally: one client teardown can trip both the request
     * signal and the response-body cancel, and every child that mattered was
     * already in flight when the first of them fired.
     */
    const cascadeSubtreeCancel = (source: string): void => {
      const parentKey = subtreeSessionKey
      if (subtreeCascaded || !parentKey) return
      subtreeCascaded = true
      const cancelled = processSessionTree.cancelDescendants(
        parentKey,
        new Error(`Parent session ${truncateSessionKey(parentKey)} was cancelled`),
      )
      if (cancelled.requestIds.length === 0) return
      logSubtreeCancel(parentKey, cancelled, requestId, source)
    }
    const turnWatchdogAbort = owner.abort
    const requestAbortLink = owner.abortLink
    let finished = false
    let leaseReleased = false
    let turnKey: string | undefined
    const pendingTurnFences: SessionTurnFenceRecord[] = []
    let leaseWatchdog: ReturnType<typeof setTimeout> | undefined
    const finishHttpEntry = () => {
      owner.entry?.end()
      c.req.raw.signal.removeEventListener("abort", finishHttpEntry)
    }
    if (c.req.raw.signal.aborted) finishHttpEntry()
    else c.req.raw.signal.addEventListener("abort", finishHttpEntry, { once: true })
    const trackedResponse = (response: Response) => {
      const tracked = onResponseDone(response, finishHttpEntry)
      // Internal OpenAI/priority relays still await the SDK publication promise.
      const completion = responseCompletions.get(response)
      if (completion) responseCompletions.set(tracked, completion)
      return tracked
    }
    // Releasing the lease is deliberately separate from finishing the request:
    // the watchdog must be able to unblock the session without also corrupting
    // the in-flight count that the shutdown drain reads.
    const releaseSessionTurn = (forced: boolean) => {
      if (leaseWatchdog) {
        clearTimeout(leaseWatchdog)
        leaseWatchdog = undefined
      }
      if (leaseReleased || (!sessionTurnLease && !crossProcessTurnLease)) return
      leaseReleased = true
      if (forced) {
        claudeLog("session.turn_lease_forced", { requestId, heldMs: SESSION_TURN_MAX_HOLD_MS })
        plog(`[PROXY] ${requestId} session turn lease force-released after ${SESSION_TURN_MAX_HOLD_MS}ms`)
      }
      sessionTurnLease?.release()
      if (crossProcessTurnLease) {
        void crossProcessTurnLease.release().catch((error) => {
          const detail = classifyFenceError(error)
          claudeLog("session.cross_process_release_failed", { requestId, error: detail })
          plog(`[PROXY] ${requestId} cross-process session lease release failed: ${detail}`)
        })
      }
    }
    const finishRequest = () => {
      if (finished) return
      finished = true
      if (pendingTurnFences.length > 0 && (sessionTurnLease || crossProcessTurnLease)) {
        leaseReleased = true
        if (leaseWatchdog) {
          clearTimeout(leaseWatchdog)
          leaseWatchdog = undefined
        }
        turnFenceRecovery.retain({
          requestId,
          turnKey: turnKey ?? `request:${requestId}`,
          records: pendingTurnFences,
          sessionTurnLease,
          crossProcessTurnLease,
        })
      } else {
        releaseSessionTurn(false)
      }
      // The session tree is live requests only: a settled request is no longer
      // a cancellation target, and a settled parent no longer cascades.
      detachSubtreeAbortWatch?.()
      detachSubtreeAbortWatch = undefined
      sessionTreeRegistration?.release()
      sessionTreeRegistration = undefined
      // Terminal cleanup for the request-wide abort link. handleMessages
      // never detaches an adopted link (a later failover attempt must keep
      // receiving aborts), so the detach belongs here, which runs exactly once.
      owner.finish()
    }

    let body: any
    let sharedSessionRevisionsAtArrival: Record<string, string | null> | undefined
    let auxiliaryRequest = false
    let routingTurnIdentity: RequestMeta["routingTurnIdentity"]
    try {
      try {
        body = await c.req.json()
      } catch (error) {
        if (requestAbortLink.controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          finishRequest()
          return trackedResponse(new Response(JSON.stringify({
            type: "error",
            error: { type: "request_cancelled", message: "The request was cancelled" },
          }), { status: 499, headers: { "Content-Type": "application/json" } }))
        }
        finishRequest()
        return trackedResponse(new Response(JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "Request body must be valid JSON" },
        }), { status: 400, headers: { "Content-Type": "application/json" } }))
      }
      const earlyRefusal = admissionRefusal(owner, "anthropic")
      if (earlyRefusal) {
        finishRequest()
        return trackedResponse(earlyRefusal)
      }

      // Fingerprints are intentionally excluded here: they only hash the first
      // user message + cwd and cannot distinguish independent headerless chats.
      // Strict serialization is safe only when the adapter supplies a reliable
      // client-session identity.
      const adapter = detectAdapter(c)
      const agentSessionId = Array.isArray(body?.messages) ? adapter.getSessionId(c, body) : undefined
      if (Array.isArray(body?.messages)) {
        routingTurnIdentity = adapter.getRoutingTurnIdentity?.(c, body)
        auxiliaryRequest = agentSessionId !== undefined && adapter.isAuxiliaryRequest?.(c, body) === true
        if (agentSessionId) {
          // Registered BEFORE the turn lease is acquired: a child queued behind
          // its own session's running turn is exactly the request a parent abort
          // most needs to reach, and the acquire wait already honors this
          // controller's signal.
          sessionTreeRegistration = processSessionTree.register({
            requestId,
            sessionKey: agentSessionId,
            parentKey: adapter.getParentSessionId?.(c, body),
            abort: (reason) => {
              // A parent cancellation reaches this request through the
              // session tree; classify it distinctly from the watchdog,
              // which shares the same controller.
              requestAbortLink.setCause("subtree_cancel")
              turnWatchdogAbort.abort(reason)
            },
          })
          // An auxiliary request stays cancellable by its parent, but its own
          // abort must not cancel the working session's children.
          subtreeSessionKey = auxiliaryRequest ? undefined : agentSessionId
          const clientSignal = c.req.raw.signal
          if (clientSignal.aborted) {
            cascadeSubtreeCancel("client_abort")
          } else {
            const onClientAbort = () => cascadeSubtreeCancel("client_abort")
            clientSignal.addEventListener("abort", onClientAbort, { once: true })
            detachSubtreeAbortWatch = () => clientSignal.removeEventListener("abort", onClientAbort)
          }
        }
      }

      // Pure parsing/identity is sufficient to cancel an already-arrived held
      // request. No conversation-store read, turn lease, plugin or SDK work precedes this
      // gate. Acceptance was decided synchronously by the reservation release.
      if (owner.reservation) await owner.reservation.ready
      if (owner.decision === "shutdown") {
        finishRequest()
        return trackedResponse(drainingResponse())
      }
      if (owner.decision === "cancelled" || requestAbortLink.controller.signal.aborted) {
        finishRequest()
        return trackedResponse(cancelledResponse())
      }
      const inflightEntry = owner.entry
      if (!inflightEntry) throw new Error("Accepted Claude request has no HTTP ownership")
      queueEnteredAt = owner.entryStartedAt ?? queueEnteredAt
      inflightEntry.setStream(body?.stream === true)

      // A side call has no turn: it never reads or publishes the mapping, so
      // there is nothing to serialize. Queueing it behind the conversation's
      // running turn only delayed the permission check that turn is waiting
      // on. It stays registered in the session tree above, so a client abort
      // still reaches it like any keyed request.
      if (agentSessionId && !auxiliaryRequest) {
        const fencedTurnResponse = (reason: string): Response => {
          const safeReason = sanitizeFenceCause(reason)
          claudeLog("session.turn_fenced_rejected", { requestId, reason: safeReason })
          const fencedWaitMs = Date.now() - queueEnteredAt
          telemetryStore.record({
            requestId,
            timestamp: Date.now(),
            adapter: adapter.name,
            model: "unknown",
            requestModel: undefined,
            mode: body?.stream === true ? "stream" : "non-stream",
            isResume: false,
            isPassthrough: envBool("PASSTHROUGH"),
            hasDeferredTools: undefined,
            deferredToolCount: undefined,
            toolCount: undefined,
            lineageType: undefined,
            messageCount: Array.isArray(body?.messages) ? body.messages.length : undefined,
            sdkSessionId: undefined,
            status: 409,
            queueWaitMs: fencedWaitMs,
            sessionQueueWaitMs: fencedWaitMs,
            sdkQueueWaitMs: 0,
            proxyOverheadMs: 0,
            ttfbMs: null,
            upstreamDurationMs: 0,
            totalDurationMs: fencedWaitMs,
            contentBlocks: 0,
            textEvents: 0,
            error: "session_turn_fenced",
          })
          return new Response(JSON.stringify(errorEnvelope(
            "anthropic",
            "conflict_error",
            `Session turn is fenced pending durable cleanup recovery (${safeReason}). Retry shortly.`,
          )), {
            status: 409,
            headers: { "Content-Type": "application/json", ...TRANSIENT_RETRY_AFTER_HEADERS },
          })
        }
        turnKey = `session:${agentSessionId}`
        const fencedReason = processSessionTurns.getFenceReason(turnKey)
        if (fencedReason !== undefined) {
          finishRequest()
          return trackedResponse(fencedTurnResponse(fencedReason))
        }
        const arrivalProfileIds = new Set(
          getEffectiveProfiles(finalConfig.profiles).map((profile) => profile.id),
        )
        const explicitlyRequestedProfile = c.req.header("x-meridian-profile")?.trim()
        if (explicitlyRequestedProfile) arrivalProfileIds.add(explicitlyRequestedProfile)
        // A store write this process started before the request arrived,
        // such as the eviction a cancelled stream leaves behind, must be
        // visible to it, as it was when a write finished before anything else
        // could run. Snapshot and turn registration stay one synchronous step.
        await sessionStoreWritesSettled()
        const fencedAfterSettle = processSessionTurns.getFenceReason(turnKey)
        if (fencedAfterSettle !== undefined) {
          finishRequest()
          return trackedResponse(fencedTurnResponse(fencedAfterSettle))
        }
        sharedSessionRevisionsAtArrival = readSessionStoreGenerationSnapshot(
          agentSessionId,
          [...arrivalProfileIds],
        )
        try {
          // Bound both lock acquisition and SDK ownership with the same
          // shutdown/hold signal. Starting this only after acquisition leaves
          // local waiters impossible to drain.
          leaseWatchdog = setTimeout(() => {
            claudeLog("session.turn_watchdog_abort", { requestId, heldMs: SESSION_TURN_MAX_HOLD_MS })
            plog(`[PROXY] ${requestId} session turn exceeded ${SESSION_TURN_MAX_HOLD_MS}ms — aborting without releasing its fencing lease`)
            requestAbortLink.setCause("session_watchdog")
            turnWatchdogAbort.abort(new Error("Session turn exceeded its maximum hold time"))
          }, SESSION_TURN_MAX_HOLD_MS)
          leaseWatchdog.unref?.()
          const acquireSignal = AbortSignal.any([c.req.raw.signal, turnWatchdogAbort.signal])
          const leaveTurnQueue = inflightEntry.enterQueue()
          try {
            sessionTurnLease = await processSessionTurns.acquire(turnKey, acquireSignal)
            crossProcessTurnLease = await crossProcessSessionTurns.acquire(turnKey, acquireSignal)
          } finally {
            leaveTurnQueue()
          }
        } catch (error) {
          if (error instanceof SessionTurnFencedError) {
            releaseSessionTurn(false)
            finishRequest()
            return trackedResponse(fencedTurnResponse(error.reason))
          }
          if (
            c.req.raw.signal.aborted
            || turnWatchdogAbort.signal.aborted
            || (error instanceof Error && error.name === "AbortError")
          ) {
            // This return happens before RequestMeta exists, so no other
            // telemetry path can see it — without a row here, every request
            // cancelled while queued behind another turn is invisible, and
            // "clients give up waiting on the session lock" is exactly the
            // symptom this whole feature can cause.
            const cancelledWaitMs = Date.now() - queueEnteredAt
            telemetryStore.record({
              requestId,
              timestamp: Date.now(),
              adapter: adapter.name,
              model: "unknown",
              requestModel: undefined,
              mode: "non-stream",
              isResume: false,
              isPassthrough: envBool("PASSTHROUGH"),
              hasDeferredTools: undefined,
              deferredToolCount: undefined,
              toolCount: undefined,
              lineageType: undefined,
              messageCount: Array.isArray(body?.messages) ? body.messages.length : undefined,
              sdkSessionId: undefined,
              status: 499,
              queueWaitMs: cancelledWaitMs,
              sessionQueueWaitMs: cancelledWaitMs,
              sdkQueueWaitMs: 0,
              proxyOverheadMs: 0,
              ttfbMs: null,
              upstreamDurationMs: 0,
              totalDurationMs: cancelledWaitMs,
              contentBlocks: 0,
              textEvents: 0,
              error: "request_cancelled",
            })
            finishRequest()
            return trackedResponse(new Response(JSON.stringify({
              type: "error",
              error: { type: "request_cancelled", message: "The request was cancelled" },
            }), { status: 499, headers: { "Content-Type": "application/json" } }))
          }
          // The local lease may already be held when the cross-process
          // acquisition fails. Never leave it wedged until the watchdog.
          releaseSessionTurn(false)
          if (error instanceof CrossProcessTurnAcquireTimeoutError) {
            finishRequest()
            return trackedResponse(new Response(JSON.stringify({
              type: "error",
              error: {
                type: "overloaded_error",
                message: "Timed out waiting for another process to finish this session turn",
              },
            }), { status: 529, headers: { "Content-Type": "application/json", ...TRANSIENT_RETRY_AFTER_HEADERS } }))
          }
          throw error
        }
      }

      const requestMeta: RequestMeta = {
        requestId,
        endpoint,
        queueEnteredAt,
        sessionQueueWaitMs: (sessionTurnLease?.waitedMs ?? 0) + (crossProcessTurnLease?.waitedMs ?? 0),
        sdkQueueWaitMs: 0,
        sdkActiveDurationMs: 0,
        sessionTurnLease,
        sharedSessionRevisionsAtArrival,
        routingTurnIdentity,
        admissionAdapter: owner.reservation ? adapter : undefined,
        auxiliaryRequest,
        retainSessionTurnFence: (record) => { pendingTurnFences.push(record) },
        cascadeSubtreeCancel,
        inflight: inflightEntry,
      }
      const response = await handleMessages(c, requestMeta, {
        body,
        turnWatchdogSignal: turnWatchdogAbort.signal,
        requestAbortLink,
      })
      const completion = responseCompletions.get(response)
      if (completion) {
        // .finally() re-throws whatever it settled with, so the catch is what
        // keeps a future rejecting completion from surfacing as an unhandled
        // rejection. It runs after finishRequest, which fires either way.
        void completion.finally(finishRequest).catch(() => {})
      } else {
        finishRequest()
      }
      return trackedResponse(response)
    } catch (error) {
      finishRequest()
      finishHttpEntry()
      throw error
    }
  }

  // --- Model-routed upstream dispatch ---
  // /v1/messages, /messages and /v1/responses reach a provider through one
  // registry. Claude keeps its handlers unchanged, one call deeper. ChatGPT is
  // registered only when this instance has a credential source, and only then
  // is the model peeked, so an instance without ChatGPT reads no body it did
  // not read before.
  //
  // NOTE: the ChatGPT path is a pass-through that never enters the Claude
  // pipeline below: no adapter detection, no plugin onRequest/onResponse
  // hooks (opencode-scrub is adapter-gated on `opencode` and would otherwise
  // rewrite the system prompt), no SDK session. Telemetry is recorded here
  // under adapter `chatgpt`.
  const upstream = createUpstreamRegistry<Context>()
  const upstreamSignals = new WeakMap<Context, AbortSignal>()

  const chatGptPricing = (model: string) => resolveModelPricing(model, getPricingOverrides())
  const warnUnpricedChatGptModel = createUnpricedModelWarning(chatGptPricing, plog)
  const chatGptLedger = new ChatGptTurnLedger<Context>()
  const chatGptBodyOverrides = new WeakMap<Context, string>()
  const chatGptExhaustion = new ProfileExhaustion()

  // Usage windows are fetched off the request path and served from the last
  // result, so /providers never waits on chatgpt.com; /v1/usage/quota/all
  // waits a bounded moment for a refresh it had to start.
  const CHATGPT_QUOTA_WAIT_MS = 5_000
  let chatGptUsage: CodexUsageResponse | null = null
  let chatGptUsageAt = 0
  let chatGptUsageRefresh: Promise<void> | undefined
  const refreshChatGptUsage = (): Promise<void> | undefined => {
    if (!chatGptSource) return undefined
    if (!chatGptUsageRefresh && Date.now() - chatGptUsageAt >= 30_000) {
      const startedAt = Date.now()
      chatGptUsageAt = startedAt
      chatGptUsageRefresh = getCodexUsage({ loadPool: () => chatGptSource.usagePool() })
        .then(result => {
          chatGptUsage = result
          // A refused access token may only need renewing (chatgpt/owned.ts).
          for (const entry of result.entries) {
            if (entry.error === "unauthorized") chatGptSource.accessRefused?.(entry.id, startedAt)
            else if (entry.fetchedAt !== null && !entry.error && !entry.stale) chatGptSource.accessAccepted?.(entry.id, startedAt)
          }
        })
        .catch(error => { plog(`[PROXY] ChatGPT usage refresh failed: ${error instanceof Error ? error.message : String(error)}`) })
        .finally(() => { chatGptUsageRefresh = undefined })
    }
    return chatGptUsageRefresh
  }

  // What /v1/models, /providers and the Fallback Model choices offer: the
  // backend's own model catalog (chatgpt/catalog.ts), read hourly off the
  // request path. Routing never consults it. It is read for the newest Codex
  // release, looked up daily (chatgpt/clientVersion.ts), because the backend
  // hides every model released for a newer Codex than the one asking.
  const chatGptCatalog = chatGptSource ? createChatGptModelCatalog({
    source: chatGptSource,
    clientVersion: createCodexClientVersion({ pinned: CATALOG_CLIENT_VERSION, log: plog }),
    planTypes: () => new Map((chatGptUsage?.entries ?? []).map(entry => [entry.id, entry.plan?.slug ?? null])),
  }) : undefined
  void chatGptCatalog?.refresh()
  const chatGptOfferedModels = async (): Promise<CatalogModel[]> => {
    if (!chatGptCatalog) return []
    const pending = chatGptCatalog.refresh()
    if (pending) await Promise.race([pending, new Promise(resolve => setTimeout(resolve, CHATGPT_QUOTA_WAIT_MS))])
    return chatGptCatalog.entries()
  }

  // ChatGPT seats as profiles on /profiles/* and /v1/usage/quota/all, so the
  // account supervisor that drives Claude profiles drives these too
  // (chatgpt/profileSurface.ts). The backend is created below; its observed
  // limits are read lazily.
  let chatGptObserved: () => ReadonlyMap<string, ObservedSeatLimits> = () => new Map()
  let chatGptCreditState: (seat: string) => ChatGptSeatCreditState = () => ({ planSpent: false, servingOnCredits: false })
  const unpricedCreditModels = new Set<string>()
  const chatGptProfiles = chatGptSource ? createChatGptProfileSurface({
    source: chatGptSource,
    observed: () => chatGptObserved(),
    creditsPolicy: (seat) => effectiveCreditsPolicy(getChatGptFeatures(), seat),
    creditState: (seat) => chatGptCreditState(seat),
    creditBurn: () => creditBurn(
      telemetryStore.getRecent({ limit: 100_000, since: Date.now() - BURN_SPARSE_WINDOW_MS }).filter(metric => metric.adapter === CHATGPT_ADAPTER),
      Date.now(),
      (model, reason) => {
        if (unpricedCreditModels.has(model)) return
        unpricedCreditModels.add(model)
        plog(`[PROXY] ChatGPT credits pace: no credit rate for ${model} (${reason}); no estimate while it is in the window`)
      },
    ),
    usage: () => chatGptUsage,
    reserved: () => new Set(["default", ...getEffectiveProfiles(finalConfig.profiles).flatMap(p => [p.id, ...(p.aliases ?? [])])]),
    names: () => getSetting("chatGptProfileNames"),
    aliases: () => getSetting("chatGptProfileAliases"),
    activeSeat: () => getSetting("chatGptActiveSeat"),
    order: priorityProfileOrderSetting,
    spent: (profileId) => spentProfiles.get(profileId),
    freeSeatOrder: () => getChatGptFeatures().freeSeatOrder,
    renewalHours: (seat) => getChatGptFeatures().seatRenewalHours[seat] ?? null,
  }) : undefined
  const orderableProfileIds = (): string[] => [
    ...listProfiles(finalConfig.profiles, finalConfig.defaultProfile).map(p => p.id),
    ...(chatGptProfiles?.profiles().map(p => p.id) ?? []),
  ]

  // `activeProfile` keeps meaning the Claude pointer wherever Claude profiles
  // exist, so a Claude-only consumer reads what it always read; on an instance
  // with ChatGPT seats and no Claude profile it names the ChatGPT one.
  // `activeProfiles` states both.
  const activeProfileFields = (claudeActive: string | null, fallback: string | null) => {
    if (!chatGptProfiles) return { activeProfile: fallback }
    const chatgpt = chatGptProfiles.activeProfileId()
    const claudeConfigured = getEffectiveProfiles(finalConfig.profiles).length > 0
    return {
      activeProfile: claudeConfigured ? claudeActive : chatgpt ?? fallback,
      activeProfiles: { claude: claudeConfigured ? claudeActive : null, chatgpt },
    }
  }

  const recordChatGptRefusal = (refusal: ChatGptSeatRefusal): void => {
    if (refusal.kind === "requires_reauth") chatGptSource?.accessRefused?.(refusal.seat, refusal.startedAt)
    const profileId = chatGptProfiles?.profileIdFor(refusal.seat) ?? refusal.seat
    const diagnosis = chatGptRefusalDiagnosis(refusal)
    // `spent` means quota, as it does for Claude; a refused credential is an
    // auth problem and is published as an event only.
    if (refusal.kind === "rate_limited") spentProfiles.record(profileId, diagnosis, `ChatGPT ${refusal.status}: ${diagnosis.rationale}`)
    failoverEvents.append({
      kind: "refused",
      profile: profileId,
      servedBy: null,
      reason: refusal.kind === "requires_reauth" ? "authentication_error" : refusal.kind === "rate_limited" ? "rate_limit_error" : refusal.kind,
      routing: "active",
      sessionKey: null,
      internalHop: false,
      until: refusal.until,
      limit: diagnosis,
      provider: "chatgpt",
    })
    claudeLog("profile.refused", { profile: profileId, provider: "chatgpt", bucket: diagnosis.bucket, until: refusal.until })
  }

  const recordChatGptRefusalOutcome = (outcome: { refused: readonly ChatGptSeatRefusal[]; servedBy: string | null }): void => {
    const first = outcome.refused[0]!
    const profile = chatGptProfiles?.profileIdFor(first.seat) ?? first.seat
    failoverEvents.append({
      kind: outcome.servedBy ? "failover" : "pool_exhausted",
      profile,
      servedBy: outcome.servedBy ? chatGptProfiles?.profileIdFor(outcome.servedBy) ?? outcome.servedBy : null,
      reason: first.kind === "requires_reauth" ? "authentication_error" : "rate_limit_error",
      routing: "active",
      sessionKey: null,
      internalHop: false,
      until: first.until,
      limit: chatGptRefusalDiagnosis(first),
      provider: "chatgpt",
    })
  }

  const recordChatGptTurn = (event: ChatGptTurnEvent, notes: ChatGptTurnNotes | undefined): void => {
    const usage = event.usage
    const decoration = decorateChatGptTurn(event, notes, chatGptPricing)
    const pricedModel = event.model ?? event.requestModel
    if (usage && pricedModel) warnUnpricedChatGptModel(pricedModel)
    const profileId = event.seat ? chatGptProfiles?.profileIdFor(event.seat) ?? event.seat : undefined
    const tokens = usage ? chatGptTokenFields(usage) : undefined
    telemetryStore.record({
      requestId: event.requestId,
      timestamp: Date.now(),
      adapter: CHATGPT_ADAPTER,
      requestSource: event.requestSource,
      // `model` is what served the turn (the fallback when one ran) and is
      // what the cost estimate prices a GPT row by; `requestModel` is the
      // client's own id.
      model: event.model ?? event.requestModel ?? "unknown",
      requestModel: notes?.requestedModel ?? event.requestModel ?? undefined,
      profileId,
      mode: event.stream ? "stream" : "non-stream",
      isResume: false,
      isPassthrough: true,
      status: event.status,
      queueWaitMs: 0,
      proxyOverheadMs: 0,
      ttfbMs: event.ttfbMs,
      upstreamDurationMs: event.durationMs,
      totalDurationMs: event.durationMs,
      contentBlocks: 0,
      textEvents: 0,
      error: decoration.error,
      ...tokens,
      cacheHitRate: usage && usage.inputTokens > 0 ? usage.cachedInputTokens / usage.inputTokens : undefined,
      ...(usage ? { reasoningOutputTokens: usage.reasoningTokens } : {}),
      ...(decoration.fallbackFromModel ? { fallbackFromModel: decoration.fallbackFromModel } : {}),
    })
    const dispatchDiagnostic = event.errorStage
      ? ` error_stage=${event.errorStage}${event.errorName ? ` error_name=${event.errorName}` : ""}${event.errorCode ? ` error_code=${event.errorCode}` : ""}`
      : ""
    plog(`[PROXY] ${event.requestId} chatgpt model=${event.model ?? event.requestModel ?? "unknown"} seat=${profileId ?? "none"} status=${event.status}${event.servedOnCredits ? " credits=1" : ""} attempts=${event.attempts.length} adapted=${event.adaptations.join(",") || "none"}${usage ? ` in=${usage.inputTokens} cached=${usage.cachedInputTokens} out=${usage.outputTokens} reasoning=${usage.reasoningTokens}` : ""}${decoration.fallbackFromModel ? ` fallback_from=${decoration.fallbackFromModel}` : ""}${decoration.error ? ` error=${decoration.error}` : ""}${dispatchDiagnostic}`)
  }

  const chatGptBackend = chatGptSource ? createChatGptBackend<Context>({
    source: chatGptSource,
    // Rebuilt rather than forwarded: dispatch has already read this body to
    // pick a provider. The bytes come back from Hono's memo, so the client's
    // own body is what reaches the backend.
    // A Fallback Model retry supplies the client's body with only `model`
    // replaced (chatgpt/parity.ts); nothing else ever overrides it.
    inboundRequest: async (c) => {
      const request = new Request(c.req.url, {
        method: c.req.raw.method,
        headers: c.req.raw.headers,
        body: chatGptBodyOverrides.get(c) ?? await c.req.text(),
        signal: upstreamSignals.get(c) ?? c.req.raw.signal,
      })
      chatGptLedger.bindInbound(request, c)
      return request
    },
    // ChatGPT seats are benched in their own tracker, never Claude's.
    exhaustion: chatGptExhaustion,
    credits: (seat) => {
      const entry = chatGptUsage?.entries.find(candidate => candidate.id === seat)
      return entry?.credits && entry.fetchedAt !== null ? { credits: entry.credits, at: entry.fetchedAt } : null
    },
    refreshCredits: async () => {
      const pending = refreshChatGptUsage()
      if (pending) await Promise.race([pending, new Promise(resolve => setTimeout(resolve, CHATGPT_QUOTA_WAIT_MS))])
    },
    creditsPolicy: (seat) => effectiveCreditsPolicy(getChatGptFeatures(), seat).policy,
    reasoningSummary: () => forcedReasoningSummary(getChatGptFeatures()),
    planWindows: (seat) => {
      const entry = chatGptUsage?.entries.find(candidate => candidate.id === seat)
      return entry && entry.fetchedAt !== null ? { windows: entry.windows, at: entry.fetchedAt } : null
    },
    // Only an internal hop carrying this instance's token may claim to be a
    // warm, which is what lets it use a seat excluded from work.
    route: (turn) => {
      const warm = turn.headers.get("x-meridian-internal-hop") === internalHopToken
        && turn.headers.get("x-meridian-routing-purpose") === "warm"
      const route = chatGptProfiles!.route(turn.headers.get("x-meridian-profile") ?? undefined, warm ? "warm" : "work")
      if (route.kind === "unknown") return { kind: "refuse", error: "unknown_profile", response: unknownProfileResponse(route.id) }
      if (route.kind !== "refuse") return warm ? { ...route, spendCredits: false } : route
      return {
        kind: "refuse",
        error: "profile_excluded",
        response: new Response(JSON.stringify({ error: { type: "profile_excluded", message: `Profile "${route.profile.id}" is excluded from work routing`, code: null } }), {
          status: 409, headers: { "content-type": "application/json" },
        }),
      }
    },
    hooks: {
      admit: createChatGptAdmission({ ledger: chatGptLedger, features: getChatGptFeatures, pricing: chatGptPricing }),
      onTurn: (event) => recordChatGptTurn(event, chatGptLedger.settle(event.requestId)),
      onSeatRefused: recordChatGptRefusal,
      onRefusalsSettled: recordChatGptRefusalOutcome,
    },
  }) : undefined
  if (chatGptBackend) {
    chatGptObserved = () => chatGptBackend.observedLimits()
    chatGptCreditState = (seat) => chatGptBackend.seatCreditState(seat)
    upstream.registerBackend(createChatGptParityBackend<Context>({
      inner: chatGptBackend,
      ledger: chatGptLedger,
      features: getChatGptFeatures,
      readBody: (c) => c.req.text(),
      overrideBody: (c, body) => { chatGptBodyOverrides.set(c, body) },
      pricing: chatGptPricing,
      earliestSeatReset: () => {
        const marks = chatGptExhaustion.snapshot()
        return marks.length > 0 ? Math.min(...marks.map(mark => mark.until)) : null
      },
      log: plog,
    }))
  }
  upstream.registerBackend(createClaudeBackend<Context>({
    messages: (request) => handleWithQueue(request.context, request.route),
    responses: (request) => handleResponsesClaude(request.context),
  }))

  // /health: whether each followed seat can serve, and why not. Counts only -
  // no seat identity and no credential field.
  const chatGptSeatHealth = (source: NonNullable<typeof chatGptSource>) => {
    const seats = source.seats()
    const unavailable: Record<string, number> = {}
    for (const seat of seats) if (seat.reason) unavailable[seat.reason] = (unavailable[seat.reason] ?? 0) + 1
    const benched = chatGptExhaustion.snapshot()
    const benchedIds = new Set(benched.map(mark => mark.id))
    const planTiers = { paid: 0, free: 0, unknown: 0 }
    const profiles = chatGptProfiles?.profiles() ?? []
    for (const profile of profiles) planTiers[profile.planTier ?? "unknown"]++
    const activeId = chatGptProfiles?.activeProfileId()
    return {
      mode: source.mode,
      serving: source.isServing(),
      accounts: seats.length,
      eligible: seats.filter(seat => seat.eligible).length,
      ready: seats.filter(seat => seat.eligible && !benchedIds.has(seat.id)).length,
      unavailable,
      planTiers,
      activePlanTier: profiles.find(profile => profile.id === activeId)?.planTier ?? null,
      benched: benched.length,
      ...(benched.length > 0 ? { nextSeatFreeAt: new Date(Math.min(...benched.map(mark => mark.until))).toISOString() } : {}),
    }
  }

  const chatGptStatus = () => {
    if (!chatGptSource || !chatGptBackend || !chatGptCatalog) return disabledProvider('chatgpt')
    void refreshChatGptUsage()
    void chatGptCatalog.refresh()
    const provider = chatGptProvider({
      source: chatGptSource,
      observed: chatGptBackend.observedLimits(),
      usage: chatGptUsage,
      recent: telemetryStore.getRecent({ limit: 100_000, since: Date.now() - 60 * 60_000 }),
      models: chatGptCatalog.view(),
    })
    const featureRows = chatGptFeatureCapabilities(getChatGptFeatures())
    const replaced = new Set(featureRows.map(row => row.name))
    return { ...provider, capabilities: [...(provider.capabilities ?? []).filter(row => !replaced.has(row.name)), ...featureRows] }
  }

  // Read as TEXT rather than JSON: Hono memoizes either, so the Claude handler
  // still parses normally, and only text round-trips byte for byte. A
  // malformed body falls through to the handler's own 400.
  const peekRequest = async (c: Context): Promise<{ model?: string; stream: boolean }> => {
    try {
      const body = JSON.parse(await c.req.text()) as { model?: unknown; stream?: unknown } | null
      return { model: typeof body?.model === "string" ? body.model : undefined, stream: body?.stream === true }
    } catch {
      return { stream: false }
    }
  }

  // The client session a ChatGPT turn belongs to: the adapter's own key when
  // the client sends one (header-derived, read-only), else prompt_cache_key,
  // which Responses clients set per conversation.
  const chatGptSessionKey = async (c: Context): Promise<{ key: string; parent?: string } | undefined> => {
    let body: Record<string, unknown> | undefined
    try {
      const parsed = JSON.parse(await c.req.text()) as unknown
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>
    } catch {
      body = undefined
    }
    const adapter = detectAdapter(c)
    const cacheKey = typeof body?.prompt_cache_key === "string" && body.prompt_cache_key ? body.prompt_cache_key : undefined
    const key = adapter.getSessionId(c, body) ?? cacheKey
    return key ? { key, parent: adapter.getParentSessionId?.(c, body) } : undefined
  }

  const dispatchUpstream = async (c: Context, endpoint: UpstreamEndpoint, route: string) => {
    const requested = chatGptBackend ? await peekRequest(c) : { stream: false }
    const model = requested.model
    // Images have one provider whatever model the body names: Claude draws none.
    const provider = isImageEndpoint(endpoint) ? "chatgpt" : chatGptBackend ? providerForModel(model) : "claude"
    const shape: ErrorShape = endpoint === "messages" ? "anthropic" : "openai"
    try {
      const backend = upstream.backendFor(provider)
      if (provider !== "chatgpt") return await backend.handle({ context: c, endpoint, route })
      if (draining) return drainingResponse(shape)
      if (c.req.raw.signal.aborted) return cancelledResponse(shape)
      // Counted from the door, as ownClaudeAdmission counts a Claude request,
      // so shutdown's grace period also covers a turn a drain is holding.
      inFlightRequests++
      let counted = true
      const uncount = () => {
        if (!counted) return
        counted = false
        inFlightRequests--
      }
      // A restart drain (POST /drain) holds a ChatGPT turn at the door like a
      // Claude or Antigravity one, so a drained /inflight reaches 0 while
      // ChatGPT clients keep sending. An internal hop was admitted by the
      // public route that made it.
      if (c.req.header("x-meridian-internal-hop") !== internalHopToken) {
        const reservation = admissionHold.reserve(c.req.raw.signal,
          reason => reason !== "aborted" && reason !== "shutdown" && !draining && !c.req.raw.signal.aborted)
        if (reservation) {
          const reason = await reservation.ready
          if (draining || reason === "shutdown") {
            uncount()
            return drainingResponse(shape)
          }
          if (reason === "aborted" || c.req.raw.signal.aborted) {
            uncount()
            return cancelledResponse(shape)
          }
        }
      }
      // Admitted work is counted and abortable exactly like a Claude request,
      // so drain, forced shutdown and GET /inflight cover it; the count is
      // released when the client finishes or cancels the body, not when the
      // headers go out.
      const controller = new AbortController()
      const abort = () => controller.abort(c.req.raw.signal.reason)
      c.req.raw.signal.addEventListener("abort", abort, { once: true })
      if (c.req.raw.signal.aborted) abort()
      upstreamSignals.set(c, controller.signal)
      activeRequestAborts.add(controller)
      // Bucketed by what the client asked for, as Claude requests are: the
      // backend answers only after the first output frame, so a streamed turn
      // still reasoning has no response to judge by yet.
      const inflightEntry = inflight.begin("chatgpt")
      inflightEntry.setStream(requested.stream)
      let treeEntry: SessionTreeRegistration | undefined
      const complete = () => {
        c.req.raw.signal.removeEventListener("abort", abort)
        upstreamSignals.delete(c)
        activeRequestAborts.delete(controller)
        treeEntry?.release()
        inflightEntry.end()
        uncount()
      }
      // Everything after the registration above runs under this try, so a
      // failure before the backend answers still releases what it registered.
      try {
        // Registered in the session tree like a Claude turn, so
        // /v1/sessions/:key/cancel stops a ChatGPT turn of that session too.
        const session = await chatGptSessionKey(c)
        treeEntry = session ? processSessionTree.register({
          requestId: `chatgpt-${randomUUID()}`,
          sessionKey: session.key,
          parentKey: session.parent,
          abort: (reason) => controller.abort(reason),
        }) : undefined
        const response = await backend.handle({ context: c, endpoint, route })
        return completeUpstreamResponse(response, controller.signal, complete)
      } catch (error) {
        complete()
        throw error
      }
    } catch (error) {
      if (!(error instanceof UnknownProviderError)) throw error
      const message = isImageEndpoint(endpoint)
        ? `${route} is served by ChatGPT, which this Meridian has no configured upstream for.`
        : `Model "${model ?? "unknown"}" is served by the "${provider}" provider, which this Meridian has no configured upstream for.`
      return shape === "openai"
        ? c.json({ error: { type: "not_found_error", message, code: null } }, 404)
        : c.json({ type: "error", error: { type: "not_found_error", message } }, 404)
    }
  }

  app.post("/v1/messages", (c) => dispatchUpstream(c, "messages", "/v1/messages"))
  app.post("/messages", (c) => dispatchUpstream(c, "messages", "/messages"))

  /**
   * Cancel a session's live requests and everything live below it.
   *
   * The same registry that powers abort propagation answers this for free, so a
   * harness that wants to stop a subtree without tearing down sockets has a way
   * to say so. It cancels only what is IN FLIGHT — there is no persistent tree,
   * so an idle session reports `requests: 0` rather than being remembered.
   *
   * Gated by the `/v1/*` auth middleware like every other `/v1` route.
   */
  app.post("/v1/sessions/:key/cancel", (c) => {
    const key = c.req.param("key")
    if (!key) {
      return c.json({ type: "error", error: { type: "invalid_request_error", message: "Session key is required" } }, 400)
    }
    const cancelled = processSessionTree.cancelSubtree(key, new Error("Session cancelled by request"))
    if (cancelled.requestIds.length > 0) {
      claudeLog("session.tree_cancel_requested", {
        session: truncateSessionKey(key),
        keys: cancelled.keys.map((cancelledKey) => truncateSessionKey(cancelledKey)),
        requests: cancelled.requestIds.length,
      })
      diagnosticLog.session(
        `session_tree_cancel_requested session=${truncateSessionKey(key)} requests=${cancelled.requestIds.length}`,
      )
    }
    return c.json({
      session: key,
      cancelled: { sessions: cancelled.keys.length, requests: cancelled.requestIds.length },
      requestIds: cancelled.requestIds,
    })
  })

  /**
   * Refresh a session's prompt cache now (prompt-cache keepalive in `client`
   * mode, src/proxy/SPEC.md → Decisions). `:key` is the client's session key
   * (`x-session-affinity`, `x-opencode-session`, ...). The beat is the same
   * read-only one the automatic schedule sends; this only lets a client that
   * knows whether its user is coming back decide when, within the operator's
   * per-period cap and a minimum gap. Answers `disabled` unless the operator
   * chose client mode, otherwise once the beat has finished, with its outcome.
   */
  app.post("/v1/sessions/:key/cache-beat", async (c) => {
    const key = c.req.param("key")
    if (!key) {
      return c.json({ type: "error", error: { type: "invalid_request_error", message: "Session key is required" } }, 400)
    }
    if (cacheKeepaliveMode() !== "client") return c.json({ session: key, outcome: "disabled" })
    const trackedKeys = cacheKeepalive.keysForSession(key)
    if (trackedKeys.length === 0) return c.json({ session: key, outcome: "untracked" })
    const outcomes = await Promise.all(trackedKeys.map((trackedKey) => cacheKeepalive.beatNow(trackedKey)))
    const outcome = outcomes.find((value) => value === "reached") ?? outcomes[0]
    return c.json({ session: key, outcome })
  })

  // Telemetry dashboard and API
  app.route("/telemetry", createTelemetryRoutes({
    getSessionTree: () => processSessionTree.stats(),
  }))

  // SDK Features settings page and API
  app.get("/settings", (c) => {
    const { settingsPageHtml } = require("../telemetry/settingsPage") as typeof import("../telemetry/settingsPage")
    return c.html(withSavedLayout(settingsPageHtml))
  })
  app.get("/settings/api/features", (c) => {
    const { getAllFeatureConfigs } = require("./sdkFeatures") as typeof import("./sdkFeatures")
    return c.json(getAllFeatureConfigs())
  })
  app.patch("/settings/api/features/:adapter", async (c) => {
    const { validateFeatureUpdate, updateAdapterFeatures } = require("./sdkFeatures") as typeof import("./sdkFeatures")
    const adapter = c.req.param("adapter")
    const body = await c.req.json()
    let validated: ReturnType<typeof validateFeatureUpdate>
    try {
      validated = validateFeatureUpdate(body)
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400)
    }
    updateAdapterFeatures(adapter, validated)
    return c.json({ ok: true })
  })
  app.delete("/settings/api/features/:adapter", (c) => {
    const { resetAdapterFeatures } = require("./sdkFeatures") as typeof import("./sdkFeatures")
    const adapter = c.req.param("adapter")
    resetAdapterFeatures(adapter)
    return c.json({ ok: true })
  })

  // Model pricing for the telemetry cost estimate: built-in table + user overrides
  // Routing configuration (priority spec): mode + pool order, editable from
  // the /settings UI. MERIDIAN_ROUTING / MERIDIAN_PROFILE_ORDER env vars
  // still take precedence when set (reported so the UI can say so).
  app.get("/settings/api/routing", (c) => {
    const profileIds = orderableProfileIds()
    return c.json({
      routing: getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing")),
      modes: ROUTING_MODES,
      profileOrder: resolvePriorityOrder(profileIds, priorityProfileOrderSetting()).order,
      profiles: profileIds,
      saved: {
        routing: getSetting("routing") ?? null,
        profileOrder: getSetting("profileOrder") ?? null,
      },
      envOverride: {
        routing: Boolean(process.env.MERIDIAN_ROUTING),
        profileOrder: Boolean(process.env.MERIDIAN_PROFILE_ORDER),
      },
      // The variable behind each override, for the page to name beside the
      // value it produced (`routing`, `profileOrder` above are that value).
      envSources: {
        routing: envVarSource("MERIDIAN_ROUTING"),
        profileOrder: process.env.MERIDIAN_PROFILE_ORDER?.trim() ? envVarSource("MERIDIAN_PROFILE_ORDER") : null,
      },
    })
  })
  app.put("/settings/api/routing", async (c) => {
    let body: { routing?: unknown; profileOrder?: unknown }
    try { body = await c.req.json() } catch { return c.json({ error: "Invalid JSON" }, 400) }
    if (body.routing !== undefined) {
      if (typeof body.routing !== "string" || !ROUTING_MODES.includes(body.routing as RoutingMode)) {
        return c.json({ error: `routing must be one of: ${ROUTING_MODES.join(", ")}` }, 400)
      }
      setSetting("routing", body.routing)
    }
    if (body.profileOrder !== undefined) {
      if (!Array.isArray(body.profileOrder) || body.profileOrder.some(x => typeof x !== "string")) {
        return c.json({ error: "profileOrder must be an array of profile ids" }, 400)
      }
      const known = new Set(orderableProfileIds())
      const unknown = (body.profileOrder as string[]).filter(id => !known.has(id))
      if (unknown.length > 0) return c.json({ error: `Unknown profiles: ${unknown.join(", ")}` }, 400)
      setSetting("profileOrder", body.profileOrder as string[])
    }
    plog(`[PROXY] Routing settings updated: routing=${getSetting("routing") ?? "active"} order=${(getSetting("profileOrder") ?? []).join(",") || "(config order)"}`)
    return c.json({ success: true })
  })

  /**
   * Where telemetry is kept and for how long.
   *
   * Unlike every other setting served here, these take effect only on the next
   * start: the stores are constructed once and swapping one out from under
   * in-flight writes is not something a settings form should be able to do. So
   * the response reports THREE states rather than one, and a UI that collapses
   * them is back to implying a change already landed:
   *
   *   `saved`     what is written in settings.json — what the form shows
   *   `wanted`    what a start right now would use, env precedence applied
   *   `effective` what the running stores actually are
   *
   * `pendingRestart` names the keys where `wanted` and `effective` disagree,
   * and `supervision.restartCommand` is how to close that gap on this machine.
   */
  app.get("/settings/api/telemetry", (c) => {
    const wanted = resolveTelemetryConfig()
    const live = telemetryStore.describe()
    const pendingRestart: string[] = []
    if (wanted.persist !== (live.kind === "sqlite")) {
      // With the backend itself pending, comparing a retention against a ring
      // buffer's capacity compares two different things; the flip is the news.
      pendingRestart.push("telemetryPersist")
    } else if (wanted.persist) {
      if (live.retentionDays !== undefined && wanted.retentionDays !== live.retentionDays) {
        pendingRestart.push("telemetryRetentionDays")
      }
    } else {
      if (live.capacity !== undefined && wanted.telemetrySize !== live.capacity) {
        pendingRestart.push("telemetrySize")
      }
      if (diagnosticLogCapacity !== null && wanted.diagnosticLogSize !== diagnosticLogCapacity) {
        pendingRestart.push("diagnosticLogSize")
      }
    }
    return c.json({
      saved: {
        telemetryPersist: getSetting("telemetryPersist") ?? null,
        telemetryRetentionDays: getSetting("telemetryRetentionDays") ?? null,
        telemetrySize: getSetting("telemetrySize") ?? null,
        diagnosticLogSize: getSetting("diagnosticLogSize") ?? null,
      },
      wanted,
      effective: { ...live, diagnosticLogCapacity },
      // A saved value that an env var outranks would otherwise sit in the form
      // looking like it applies. The DB path has no saved counterpart at all.
      envOverride: {
        telemetryPersist: env("TELEMETRY_PERSIST") !== undefined,
        telemetryRetentionDays: env("TELEMETRY_RETENTION_DAYS") !== undefined,
        telemetrySize: env("TELEMETRY_SIZE") !== undefined,
        diagnosticLogSize: env("DIAGNOSTIC_LOG_SIZE") !== undefined,
        telemetryDb: env("TELEMETRY_DB") !== undefined,
      },
      // Which variable each override reads and whether its value was used;
      // `wanted` holds the value the setting resolves to.
      envSources: telemetryEnvSources(),
      pendingRestart,
      supervision: detectSupervision(),
      limits: TELEMETRY_SETTING_LIMITS,
    })
  })

  app.put("/settings/api/telemetry", async (c) => {
    let body: Record<string, unknown>
    try { body = await c.req.json() as Record<string, unknown> } catch { return c.json({ error: "Invalid JSON" }, 400) }

    if (body.telemetryPersist !== undefined) {
      if (body.telemetryPersist !== null && typeof body.telemetryPersist !== "boolean") {
        return c.json({ error: "telemetryPersist must be a boolean, or null to unset" }, 400)
      }
      setSetting("telemetryPersist", body.telemetryPersist ?? undefined)
    }

    for (const key of ["telemetryRetentionDays", "telemetrySize", "diagnosticLogSize"] as const) {
      const value = body[key]
      if (value === undefined) continue
      if (value === null) { setSetting(key, undefined); continue }
      const limit = TELEMETRY_SETTING_LIMITS[key]
      if (typeof value !== "number" || !Number.isInteger(value) || value < limit.min || value > limit.max) {
        return c.json({ error: `${key} must be an integer between ${limit.min} and ${limit.max}, or null to unset` }, 400)
      }
      setSetting(key, value)
    }

    const wanted = resolveTelemetryConfig()
    plog(`[PROXY] Telemetry settings updated: persist=${wanted.persist} retention=${wanted.retentionDays}d size=${wanted.telemetrySize} logSize=${wanted.diagnosticLogSize} (applies on restart)`)
    return c.json({ success: true, restartRequired: true, supervision: detectSupervision() })
  })

  function updateSettingsState() {
    return {
      checkForUpdates: getSetting("checkForUpdates") === true,
      envOptOut: envBool("NO_UPDATE_CHECK"),
      enabled: isUpdateCheckEnabled(),
      build: currentBuild(),
      plugins: getPluginUpdates(),
    }
  }

  app.get("/settings/api/updates", (c) => c.json(updateSettingsState()))
  app.put("/settings/api/updates", async (c) => {
    let input: unknown
    try { input = await c.req.json() } catch { return c.json({ error: "Invalid JSON" }, 400) }
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return c.json({ error: "Settings must be a JSON object" }, 400)
    }
    const body = input as Record<string, unknown>

    if (body.checkForUpdates !== undefined) {
      if (body.checkForUpdates !== null && typeof body.checkForUpdates !== "boolean") {
        return c.json({ error: "checkForUpdates must be a boolean, or null to unset" }, 400)
      }
      setSetting("checkForUpdates", body.checkForUpdates ?? undefined)
    }

    // Takes effect now rather than on the next start: the checker is one
    // unref'd timer with no store to swap out from under in-flight work, so
    // there is nothing to justify making someone restart for it. Switching on
    // waits for the first answer so the reply already says whether an update
    // exists; Meridian's lookup and the plugin pass run side by side, each
    // bounded by one fetch timeout. The plugins stay listed either way.
    const enabled = isUpdateCheckEnabled()
    if (!enabled) stopUpdateCheck()
    trackPlugins(loadedPlugins, [pluginDir])
    if (enabled) await beginUpdateCheck(finalConfig)

    return c.json(updateSettingsState())
  })

  app.get("/settings/api/header", (c) => headerSettingsResponse(c.req.raw))
  app.put("/settings/api/header", (c) => headerSettingsResponse(c.req.raw))

  // The ChatGPT routes below sign seats in, renew and delete their credentials,
  // and choose when purchased Codex credits are spent, so a foreign page that
  // reaches an unkeyed local server must not be able to call them. Credential
  // changes are also refused under MERIDIAN_CREDENTIALS_READONLY, as the
  // Claude profile routes refuse theirs.
  const refuseChatGptChange = (c: Context, options: { credentials: boolean }): Response | undefined => {
    if (!permitsLocalBrowserWrite(c.req.raw)) return c.json({ error: "ChatGPT changes require a same-origin request" }, 403)
    if (options.credentials && isCredentialsReadOnly()) {
      return c.json({ error: "MERIDIAN_CREDENTIALS_READONLY=1 — this instance may not modify credentials." }, 403)
    }
    return undefined
  }

  // ChatGPT gateway features (chatgpt/features.ts), re-read per request.
  // `seats` lists every seat with its own credits-policy override (null =
  // the instance's policy) and renewal interval (null = the default), for the
  // per-seat controls.
  app.get("/settings/api/chatgpt", async (c) => {
    const models = (await chatGptOfferedModels()).map(model => model.slug)
    const features = getChatGptFeatures()
    const seats = (chatGptProfiles?.profiles() ?? []).map(profile => ({
      id: profile.id,
      label: profile.label,
      creditsPolicy: features.seatCreditsPolicy[profile.seat] ?? null,
      renewalHours: features.seatRenewalHours[profile.seat] ?? null,
    }))
    return c.json({ enabled: chatGptSource !== undefined, features, models, seats })
  })
  app.patch("/settings/api/chatgpt", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: false })
    if (refused) return refused
    try {
      const body = await c.req.json()
      const offered = (await chatGptOfferedModels()).map(model => model.slug)
      const update = validateChatGptFeatureUpdate(body, offered, (id) => chatGptProfiles?.resolve(id)?.seat)
      const features = updateChatGptFeatures(update)
      if (update.creditsPolicy || update.seatCreditsPolicy) {
        const overrides = Object.entries(features.seatCreditsPolicy).map(([seat, policy]) => `${chatGptProfiles?.profileIdFor(seat) ?? seat}=${policy}`)
        plog(`[PROXY] ChatGPT credits policy: ${features.creditsPolicy}${overrides.length > 0 ? ` overrides=${overrides.join(",")}` : ""}`)
      }
      if (update.seatRenewalHours) {
        const intervals = Object.entries(features.seatRenewalHours).map(([seat, hours]) => `${chatGptProfiles?.profileIdFor(seat) ?? seat}=${hours}h`)
        plog(`[PROXY] ChatGPT seat renewal intervals: ${intervals.length > 0 ? intervals.join(",") : "none (every seat renews 80% into its token's life)"}`)
      }
      return c.json({ ok: true, features })
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400)
    }
  })
  app.delete("/settings/api/chatgpt", (c) => {
    const refused = refuseChatGptChange(c, { credentials: false })
    if (refused) return refused
    return c.json({ ok: true, features: resetChatGptFeatures() })
  })

  // Every page reads this as it is served, so a change shows on the next page
  // load; nothing has to restart.
  const layoutSettingsState = () => ({ layout: resolvePageLayout(getSetting("layout")), layouts: PAGE_LAYOUTS })
  app.get("/settings/api/layout", (c) => c.json(layoutSettingsState()))
  app.put("/settings/api/layout", async (c) => {
    let input: unknown
    try { input = await c.req.json() } catch { return c.json({ error: "Invalid JSON" }, 400) }
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return c.json({ error: "Settings must be a JSON object" }, 400)
    }
    const { layout } = input as Record<string, unknown>
    if (layout === null) setSetting("layout", undefined)
    else if (isPageLayout(layout)) setSetting("layout", layout)
    else if (layout !== undefined) {
      return c.json({ error: `layout must be one of: ${PAGE_LAYOUTS.join(", ")}, or null to unset` }, 400)
    }
    return c.json(layoutSettingsState())
  })

  // Each turn resolves its executable as it starts, so a change applies to the
  // next turn without a restart; see claudeExecutableSettings.ts.
  const executableSettings = (request: Request) => executableProbeOwner.run(request.signal, () => claudeExecutableSettingsResponse(request))
    .catch((error: unknown) => Response.json({ error: error instanceof Error ? error.message : String(error) },
      { status: 503, headers: { "Cache-Control": "no-store" } }))
  app.get("/settings/api/claude-executable", (c) => executableSettings(c.req.raw))
  app.put("/settings/api/claude-executable", (c) => executableSettings(c.req.raw))

  app.get("/settings/api/transcripts", (c) => transcriptRetentionSettingsResponse(c.req.raw, plog))
  app.put("/settings/api/transcripts", (c) => transcriptRetentionSettingsResponse(c.req.raw, plog))

  app.get("/settings/api/pricing", (c) => {
    const { BUILTIN_MODEL_PRICING } = require("../telemetry/pricing") as typeof import("../telemetry/pricing")
    const { getPricingOverrides } = require("../telemetry/pricingStore") as typeof import("../telemetry/pricingStore")
    return c.json({ builtin: BUILTIN_MODEL_PRICING, overrides: getPricingOverrides() })
  })
  app.put("/settings/api/pricing/:model", async (c) => {
    const { validatePricingUpdate, setPricingOverride } = require("../telemetry/pricingStore") as typeof import("../telemetry/pricingStore")
    const model = c.req.param("model")
    try {
      // json() throws on malformed bodies — keep it inside the try so the
      // client gets a 400, not a 500 (house pattern: /profiles/active).
      const body = await c.req.json()
      setPricingOverride(model, validatePricingUpdate(body))
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400)
    }
    return c.json({ ok: true })
  })
  app.delete("/settings/api/pricing/:model", (c) => {
    const { deletePricingOverride } = require("../telemetry/pricingStore") as typeof import("../telemetry/pricingStore")
    try {
      deletePricingOverride(c.req.param("model"))
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400)
    }
    return c.json({ ok: true })
  })

  // Prometheus metrics endpoint
  app.get("/metrics", (c) => {
    const body = renderPrometheusMetrics(telemetryStore)
    return c.body(body, 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    })
  })

  // Observed client HTTP requests only, not an atomic restart/drain barrier.
  // Background jobs and pending backend continuations are outside this scope. Open like
  // /health (no API key), but answered only to a loopback peer: the counts say
  // when this machine is being used, which nobody off the host needs to know.
  const refuseUnlessLoopback = (c: Context, route: string): Response | undefined => {
    let remoteAddress: string | undefined
    try {
      remoteAddress = getConnInfo(c).remote.address
    } catch {
      // Served by something other than @hono/node-server: no peer to trust.
      remoteAddress = undefined
    }
    if (isLoopbackPeer(remoteAddress, c.req.raw.headers)) return undefined
    return c.json({ error: { type: "forbidden", message: `${route} is answered only to loopback clients` } }, 403)
  }
  app.get("/inflight", (c) => {
    const refused = refuseUnlessLoopback(c, "/inflight")
    if (refused) return refused
    c.header("Cache-Control", "no-store")
    return c.json({
      ...inflight.snapshot([
        "claude",
        ...(antigravity ? ["antigravity" as const] : []),
        ...(chatGptBackend ? ["chatgpt" as const] : []),
      ]),
      draining: admissionHold.active,
      drain: admissionHold.snapshot(),
    })
  })

  // Restart drain: hold NEW requests (never refuse them) so the ones running
  // can finish and /inflight can reach 0 under steady traffic. Loopback only,
  // like /inflight, and never from a browser page: cors() answers every
  // origin, and a page on this host must not be able to slow its clients.
  const refuseDrainCaller = (c: Context): Response | undefined => {
    const refused = refuseUnlessLoopback(c, "/drain")
    if (refused) return refused
    if (c.req.header("origin") !== undefined) {
      return c.json({ error: { type: "forbidden", message: "/drain is not answered to browser pages" } }, 403)
    }
    return undefined
  }
  app.post("/drain", async (c) => {
    const refused = refuseDrainCaller(c)
    if (refused) return refused
    if (draining) return drainingResponse()
    pendingControlOperations++
    let text: string
    try {
      text = await readDrainBody(c.req.raw, shutdownAdmission.signal)
    } catch (error) {
      if (draining || (error instanceof DrainBodyError && error.status === 503)) return drainingResponse()
      if (c.req.raw.signal.aborted || (error instanceof DrainBodyError && error.status === 499)) return cancelledResponse()
      if (error instanceof DrainBodyError && (error.status === 400 || error.status === 413)) {
        return c.json({ error: { type: "invalid_request_error", message: error.message } }, error.status)
      }
      return c.json({ error: { type: "invalid_request_error", message: "body could not be read" } }, 400)
    } finally {
      pendingControlOperations--
    }
    let body: unknown
    try {
      body = text.trim() === "" ? undefined : JSON.parse(text)
    } catch {
      return c.json({ error: { type: "invalid_request_error", message: "body must be JSON" } }, 400)
    }
    const options = parseDrainOptions(body)
    if (typeof options === "string") {
      return c.json({ error: { type: "invalid_request_error", message: options } }, 400)
    }
    // This is the final authority check. The original reader has joined;
    // nothing asynchronous separates this decision from starting a drain.
    if (draining) return drainingResponse()
    if (c.req.raw.signal.aborted) return cancelledResponse()
    const started = !admissionHold.active
    const drain = admissionHold.start(options)
    if (started) {
      claudeLog("drain.start", { holdMs: drain.holdMs, endsAt: drain.endsAt })
      plog(`[PROXY] drain started: new requests held up to ${drain.holdMs}ms each, ends by ${drain.endsAt}`)
    }
    c.header("Cache-Control", "no-store")
    return c.json({ started, drain })
  })
  app.delete("/drain", (c) => {
    const refused = refuseDrainCaller(c)
    if (refused) return refused
    const ended = admissionHold.end("cancelled")
    c.header("Cache-Control", "no-store")
    return c.json({ ended, drain: admissionHold.snapshot() })
  })

  // Liveness — would restarting this process help? Answered without touching
  // anything: no subprocess, no credential read, no upstream. /health is NOT
  // this, and pointing a supervisor at it is a restart loop, because it 503s
  // when the active profile is logged out and no restart re-authenticates an
  // account. See ./probes.ts.
  app.get("/livez", (c) => {
    return c.text(renderProbe("livez", livenessReport(), c.req.query("verbose") !== undefined), 200)
  })

  // Readiness — should traffic come HERE rather than to another instance? Only
  // per-instance checks earn a place; one that every instance fails together
  // cannot move traffic anywhere and only turns a clear error into a 502.
  app.get("/readyz", async (c) => {
    // Cold embedded instances must not run the CLI's synchronous PATH/version
    // probes on the HTTP event loop. Startup and concurrent probes share the
    // asynchronous resolver; a miss keeps the existing unready response.
    const executableResolved = getResolvedClaudeExecutableInfo() !== null
      || await executableProbeOwner.run(c.req.raw.signal, resolveClaudeExecutableAsync).then(() => true, () => false)
    const report = readinessReport({
      profileCount: listProfiles(finalConfig.profiles, finalConfig.defaultProfile).length,
      claudeExecutableResolved: executableResolved,
      claudeUnreachable: unreachableDetail(claudeReachability.snapshot()),
      ...(chatGptSource ? { chatGptAccounts: chatGptSource.seats().length } : {}),
    })
    return c.text(
      renderProbe("readyz", report, c.req.query("verbose") !== undefined),
      report.ok ? 200 : 503,
    )
  })

  // Force the reachability state, so a load balancer's failover can be tested
  // without breaking a host's DNS. Loopback only, like /inflight, and behind the
  // API key when one is set: it takes an instance out of rotation. A forced
  // state expires on its own, so a forgotten test cannot.
  app.put("/upstream-reachability", async (c) => {
    c.header("Cache-Control", "no-store")
    if (!permitsLocalBrowserWrite(c.req.raw)) {
      return c.json({ error: "Reachability overrides require a same-origin request" }, 403)
    }
    let remoteAddress: string | undefined
    try {
      remoteAddress = getConnInfo(c).remote.address
    } catch {
      // Served by something other than @hono/node-server: no peer to trust.
      remoteAddress = undefined
    }
    if (!isLoopbackPeer(remoteAddress, c.req.raw.headers)) {
      return c.json({ error: { type: "forbidden", message: "/upstream-reachability is answered only to loopback clients" } }, 403)
    }
    let input: unknown
    try { input = await c.req.json() } catch { return c.json({ error: "Invalid JSON" }, 400) }
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return c.json({ error: "Body must be a JSON object" }, 400)
    }
    const body = input as Record<string, unknown>
    if (body.upstream !== undefined && body.upstream !== "claude") {
      return c.json({ error: "upstream must be \"claude\"" }, 400)
    }
    if (body.state !== null && body.state !== "unreachable" && body.state !== "ok") {
      return c.json({ error: "state must be \"unreachable\", \"ok\", or null to clear" }, 400)
    }
    const ttlMs = body.ttlMs === undefined ? DEFAULT_OVERRIDE_TTL_MS : body.ttlMs
    if (typeof ttlMs !== "number" || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_OVERRIDE_TTL_MS) {
      return c.json({ error: `ttlMs must be an integer from 1 to ${MAX_OVERRIDE_TTL_MS}` }, 400)
    }
    if (body.state === null) claudeReachability.clearOverride()
    else claudeReachability.force(body.state, ttlMs)
    plog(`[PROXY] upstream reachability override: ${body.state === null ? "cleared" : `${body.state} for ${ttlMs}ms`}`)
    c.header("Cache-Control", "no-store")
    return c.json({ upstream: { claude: claudeReachability.snapshot() } })
  })

  // Health check endpoint — verifies auth status
  app.get("/build-status", (c) => {
    c.header("Cache-Control", "no-store")
    return buildRuntime.local ? c.json(buildRuntime.status()) : c.notFound()
  })

  // An instance is judged by the backends it serves (./chatgpt/health.ts).
  // Without ChatGPT that is Claude alone, and every reply goes out exactly as
  // the Claude probe built it. With ChatGPT, `claude` is null when this
  // instance does not serve Claude at all: no Claude profile and no ambient
  // login - a ChatGPT-only instance, which has neither by design and must not
  // read "degraded" while it serves every GPT turn.
  const replyHealth = (c: Context, claude: Record<string, unknown> | null, claudeCode: 200 | 503) => {
    if (!chatGptSource) return c.json(claude ?? {}, claudeCode)
    const chatgpt = chatGptSeatHealth(chatGptSource)
    const backends = {
      ...(claude ? { claude: { status: claude.status as BackendStatus, ...(typeof claude.error === "string" ? { error: claude.error } : {}) } } : {}),
      chatgpt: chatGptVerdict(chatgpt),
    }
    const overall = combineBackendVerdicts(backends)
    const { status: _claudeStatus, error: _claudeError, ...claudeFields } = claude ?? {
      version: serverVersion,
      backend: finalConfig.backend ?? "claude",
      ...healthHostname(),
      build: currentBuild(),
      mode: envBool("PASSTHROUGH") ? "passthrough" : "internal",
    }
    return c.json({
      status: overall.status,
      ...claudeFields,
      ...(overall.error ? { error: overall.error } : {}),
      backends,
      chatgpt,
    }, overall.status === "unhealthy" ? 503 : 200)
  }
  const servesClaude = (auth: { loggedIn?: boolean } | null | undefined) =>
    !chatGptSource || hasProfiles(finalConfig.profiles) || auth?.loggedIn === true
  app.get("/health", async (c) => {
    c.header("Cache-Control", "no-store")
    const upstreamSnapshot = () => ({ claude: claudeReachability.snapshot() })
    // Checked first and unconditionally: a fleet manager routing on this
    // endpoint (e.g. a gateway's account-pool scheduler) needs to learn
    // "stop sending here" as fast as possible during shutdown, without
    // waiting on an auth-status round trip.
    if (draining) {
      return c.json({
        status: "draining",
        version: serverVersion,
        backend: finalConfig.backend ?? "claude",
        ...healthHostname(),
        upstream: upstreamSnapshot(),
        message: "Meridian is shutting down; route new requests to another instance.",
      }, 503)
    }
    // Boot identity, before auth: without it every session-store write throws
    // and EVERY request fails with a 500, yet this endpoint used to report
    // healthy — so Docker's HEALTHCHECK and any orchestrator kept routing
    // traffic to a process serving nothing (#906). Checked here rather than
    // only at startup because the answer can change under a running process.
    const bootIdentity = describeLocalBootIdentity()
    if (!bootIdentity.available) {
      return c.json({
        status: "unhealthy",
        version: serverVersion,
        backend: finalConfig.backend ?? "claude",
        ...healthHostname(),
        upstream: upstreamSnapshot(),
        error: "Cannot capture a process incarnation, so no request that touches a session can be served.",
        bootIdentity,
      }, 503)
    }
    try {
      // Use active profile's auth context for health check
      const healthProfile = resolveProfile(finalConfig.profiles, finalConfig.defaultProfile)
      const profileEnvOverrides = Object.keys(healthProfile.env).length > 0 ? healthProfile.env : undefined
      const auth = await getInstanceAuthStatus(
          healthProfile.id !== "default" ? healthProfile.id : undefined,
          profileEnvOverrides
        )
      if (!servesClaude(auth)) return replyHealth(c, null, 200)
      if (!auth) {
        return replyHealth(c, {
          status: "degraded",
          version: serverVersion,
          backend: finalConfig.backend ?? "claude",
          ...healthHostname(),
          upstream: upstreamSnapshot(),
          build: currentBuild(),
          error: "Could not verify auth status",
          mode: envBool("PASSTHROUGH") ? "passthrough" : "internal",
        }, 200)
      }
      if (!auth.loggedIn) {
        return replyHealth(c, {
          status: "unhealthy",
          version: serverVersion,
          backend: finalConfig.backend ?? "claude",
          ...healthHostname(),
          upstream: upstreamSnapshot(),
          build: currentBuild(),
          error: "Not logged in. Run: claude login",
          auth: { loggedIn: false }
        }, 503)
      }
      // Resolved Claude executable + which step produced it. Diagnostic
      // surface for "the SDK is spawning the wrong claude" issues (#478).
      // Null when /health is hit before the first SDK call (resolution is
      // lazy in createProxyServer); startProxyServer eagerly populates it.
      const claudeExecutableInfo = getResolvedClaudeExecutableInfo()

      // How long the login itself has left. Surfaced here because it is the
      // one auth failure the proxy cannot recover from on its own, and it is
      // knowable days in advance — external monitors alert on
      // `renewalRequiredSoon`. Best-effort: a credential-store hiccup must not
      // turn a healthy proxy into a degraded one.
      const warnDays = resolveRenewalWarnDays(process.env.MERIDIAN_AUTH_RENEWAL_WARN_DAYS)
      // Read the *profile's* credential store, not the default one — profiles
      // are separate auth contexts keyed by CLAUDE_CONFIG_DIR, so the default
      // store would report an unrelated account's expiry.
      const renewalConfigDir = profileEnvOverrides?.CLAUDE_CONFIG_DIR
      // API keys and supplied setup tokens do not authenticate with this
      // store. Falling back to it would report another account's plan/expiry.
      const healthStore = healthProfile.type === "claude-max"
        ? createPlatformCredentialStore(renewalConfigDir ? { claudeConfigDir: renewalConfigDir } : undefined)
        : undefined
      const renewal = healthStore
        ? await getAuthRenewalStatus(healthStore, warnDays).catch(() => ({ renewalRequiredSoon: false }))
        : { renewalRequiredSoon: false }
      // `claude auth status` reports the plan family (`max`) but not the tier
      // that sizes it, so the 5x-vs-20x distinction can only come off disk.
      // Same store, same cached read as the renewal window above.
      const plan = healthStore
        ? await getStoredPlanFields(healthStore).catch((): StoredPlanFields => ({}))
        : {}
      // Spread the live status only WHEN IT HAS ONE. `subscriptionType:
      // undefined` overwrites the value read off disk, so an account whose
      // `claude auth status` omits the field lost its stored plan entirely -
      // which is why a personal Max rendered no Plan row at all.
      const allowance = planAllowance({
        ...plan,
        ...(auth.subscriptionType ? { subscriptionType: auth.subscriptionType } : {}),
      })

      return replyHealth(c, {
        status: "healthy",
        version: serverVersion,
        backend: finalConfig.backend ?? "claude",
        ...healthHostname(),
        upstream: upstreamSnapshot(),
        build: currentBuild(),
        auth: {
          loggedIn: true,
          email: auth.email,
          subscriptionType: auth.subscriptionType,
          organizationName: organizationNames()[healthProfile.id]?.name ?? null,
          rateLimitTier: plan.rateLimitTier ?? null,
          seatTier: plan.seatTier ?? null,
          allowance: allowance.multiplier,
          allowanceWeight: allowance.weight,
          planLabel: allowance.label,
          accountType: allowance.accountType,
          planName: allowance.planName,
          ...renewal,
        },
        mode: envBool("PASSTHROUGH") ? "passthrough" : "internal",
        ...(claudeExecutableInfo ? { claudeExecutable: claudeExecutableInfo } : {}),
        plugin: {
          opencode: checkPluginConfigured() ? "configured" : "not-configured",
          pi: checkPiExtensionConfigured() ? "configured" : "not-configured",
        },
      }, 200)
    } catch {
      if (!servesClaude(null)) return replyHealth(c, null, 200)
      return replyHealth(c, {
        status: "degraded",
        version: serverVersion,
        backend: finalConfig.backend ?? "claude",
        ...healthHostname(),
        upstream: upstreamSnapshot(),
        build: currentBuild(),
        error: "Could not verify auth status",
        mode: envBool("PASSTHROUGH") ? "passthrough" : "internal",
      }, 200)
    }
  })

  // --- Profile management routes ---

  app.get("/profiles/list", async (c) => {
    const profiles = listProfiles(finalConfig.profiles, finalConfig.defaultProfile)
    const organizations = organizationNames()
    // Account records read for the credential each Claude profile holds now;
    // see organizationRecordCurrent.
    const currentAccounts = new Map<string, OrganizationRecord>()
    const expiryObservedAt = Date.now()
    const renewalWarnDays = resolveRenewalWarnDays(process.env.MERIDIAN_AUTH_RENEWAL_WARN_DAYS)
    // Enrich with live auth status
    const enriched = await Promise.all(profiles.map(async (p) => {
      const resolved = resolveProfile(finalConfig.profiles, finalConfig.defaultProfile, p.id)
      const envOverrides = Object.keys(resolved.env).length > 0 ? resolved.env : undefined
      const auth = await getInstanceAuthStatus(
        p.id !== "default" ? p.id : undefined,
        envOverrides
      )
      const cacheInfo = getAuthCacheInfo(p.id !== "default" ? p.id : undefined)
      const organization = organizations[p.id]
      // The tier that sizes the plan is never in `claude auth status` — only
      // the family (`max`), which covers both 5x and 20x. It is on disk, in
      // the profile's own credential file.
      const profileStore = resolved.type === "claude-max"
        ? createPlatformCredentialStore(
            envOverrides?.CLAUDE_CONFIG_DIR
              ? { claudeConfigDir: envOverrides.CLAUDE_CONFIG_DIR }
              : undefined,
          )
        : undefined
      const plan = profileStore
        ? await getStoredPlanFields(profileStore).catch((): StoredPlanFields => ({}))
        : {}
      const allowance = planAllowance({
        ...plan,
        ...(auth?.subscriptionType ? { subscriptionType: auth.subscriptionType } : {}),
      })
      // `claude auth status` answers from its own view of the account and was
      // measured saying `loggedIn: true` for a credential whose accessToken is
      // the empty string - three accounts on one fleet read as fine here while
      // every request they served came back 401, so the page offered no way to
      // tell them from an account that was merely idle. The credential is what
      // a request actually presents, so an access token that is not there
      // outranks a cheerful probe. Only `absent` demotes: see
      // `readStoredCredentialPresence` for why `unknown` must not.
      // A supplied API key/setup token is not the grant in this store; an
      // empty stored OAuth grant cannot invalidate those credentials.
      const stored = profileStore ? await readStoredCredentialSnapshot(profileStore) : undefined
      const presence = stored?.presence ?? "unknown"
      // Only claude-max profiles have an OAuth account to ask about, and only
      // their credentials are a directory this can name — an API-key profile
      // would otherwise be looked up against the host's own ~/.claude and
      // labelled with an unrelated organization. The stored access token's
      // expiry marks which credential a record was read for, so a login or a
      // renewal re-reads the account instead of keeping the previous one's.
      const credentialMark = stored?.accessTokenExpiresAt ?? null
      if (resolved.type === "claude-max" && organizationNeedsRefresh(organization, Date.now(), undefined, credentialMark)) {
        refreshOrganizationNameSoon(p.id, { claudeConfigDir: resolved.env.CLAUDE_CONFIG_DIR, credentialMark })
      }
      // `claude auth status` reads the email Claude Code last cached, which a
      // login Meridian performed does not touch - so it keeps naming the
      // account signed in before. A read made for this very credential knows.
      const accountCurrent = resolved.type === "claude-max" && organization !== undefined
        && organizationRecordCurrent(organization, credentialMark)
      if (accountCurrent) currentAccounts.set(p.id, organization)
      const email = (accountCurrent ? organization.email : null) || auth?.email || null
      const renewal = renewalStatusFor(stored?.refreshTokenExpiresAt, renewalWarnDays, expiryObservedAt)
      // Login history, updated from this read of the credential. A refused
      // renewal only counts as logged out once the access token it left
      // behind has run out; until then the account still serves.
      const lifecycle = profileStore && stored
        ? observeCredentialInBackground(profileStore.refreshKey, stored)
        : undefined
      const loggedOut = authLifecycleLoggedOut(lifecycle, stored?.accessTokenExpiresAt, expiryObservedAt)
      return {
        ...p,
        email,
        subscriptionType: auth?.subscriptionType || null,
        organizationName: organization?.name ?? null,
        rateLimitTier: plan.rateLimitTier ?? null,
        seatTier: plan.seatTier ?? null,
        allowance: allowance.multiplier,
        allowanceWeight: allowance.weight,
        planLabel: allowance.label,
        accountType: allowance.accountType,
        planName: allowance.planName,
        loggedIn: presence === "absent" || loggedOut ? false : (auth?.loggedIn ?? false),
        lastCheckedAt: cacheInfo.lastCheckedAt || null,
        lastSuccessAt: cacheInfo.lastSuccessAt || null,
        // Additive: which reading the three fields above came from. A failed
        // check returns getClaudeAuthStatusAsync's lastKnownGood rather than
        // nothing, so they routinely hold a remembered value in the exact shape
        // of a fresh one. "never" — no answer at all, whether the check failed
        // with nothing to fall back on or a first check is still running past
        // the caller's wait — is a different fact from "cached" and must not
        // render as the same blank, nor as a live "not logged in".
        authProvenance: !auth ? "never" : cacheInfo.isFailure ? "cached" : "live",
        // Current stored metadata only: deadlines are advisory and do not
        // establish authentication, logout or the creation of a new grant.
        refreshTokenExpiresAt: renewal.refreshTokenExpiresAt ?? null,
        daysUntilRenewal: renewal.daysUntilRenewal ?? null,
        renewalRequiredSoon: renewal.renewalRequiredSoon,
        accessTokenExpiresAt: stored?.accessTokenExpiresAt ?? null,
        // Meridian's own login history for this credential (authLifecycle.ts),
        // null when nothing is on record or the profile has no stored login.
        authObtainedAt: lifecycle?.authObtainedAt ?? null,
        authObtainedVia: lifecycle?.authObtainedVia ?? null,
        lastRefreshAt: lifecycle?.lastRefreshAt ?? null,
        firstUnauthedAt: lifecycle?.firstUnauthedAt ?? null,
        unauthedReason: lifecycle?.unauthedReason ?? null,
        // Present for EVERY profile, null included, so a follower can tell an
        // instance too old to answer (field absent) from one saying this
        // profile cannot be shared (field null). Never a secret — see
        // shareableCredentialDir.
        credentialDir: shareableCredentialDir(resolved),
      }
    }))
    const routingModeNow = getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing"))
    // Additive (priority spec): pool order + live exhaustion state so UIs
    // (meridian home, pylon's switcher) can render the pool.
    const priorityInfo = isPoolRouting(routingModeNow)
      ? {
          profileOrder: resolvePriorityOrder(orderableProfileIds(), priorityProfileOrderSetting()).order,
          exhausted: [
            ...priorityExhaustion.snapshot(),
            ...chatGptExhaustion.snapshot().map(mark => ({ ...mark, id: chatGptProfiles?.profileIdFor(mark.id) ?? mark.id })),
          ],
          // Additive: benches that skip a profile only for one model family
          // (a per-model weekly budget such as `seven_day_fable`).
          exhaustedModels: priorityExhaustion.modelSnapshot(),
        }
      : {}
    // Additive: follow state, so UIs can say where the active profile comes
    // from and why switching is refused. Absent unless MERIDIAN_FOLLOW_ACTIVE.
    const follow = followStatus(profiles.map(p => p.id))
    const claudeActiveProfile = resolveActiveProfileId(profiles.map(p => p.id)) || finalConfig.defaultProfile || profiles[0]?.id || "default"
    const listed = chatGptProfiles ? [...enriched, ...chatGptProfiles.listEntries()] : enriched
    const duplicates = findDuplicateProfiles(listed.map((entry): IdentifiedProfile => {
      if ("seat" in entry && typeof entry.seat === "string") {
        return { id: entry.id, identity: { provider: "chatgpt", seat: entry.seat, email: entry.email } }
      }
      const record = currentAccounts.get(entry.id)
      if (!record) return { id: entry.id, identity: null }
      return {
        id: entry.id,
        identity: {
          provider: "claude",
          accountUuid: record.accountUuid,
          organizationUuid: record.organizationUuid,
          email: entry.email,
          organizationName: record.name,
        },
      }
    }))
    return c.json({
      // Additive: `duplicateOf` names the other profiles signed in to the
      // same account (one quota under two names), `[]` when there are none;
      // `duplicateBasis` says what proved it. Present on every profile so a
      // reader can tell "none" from an instance too old to say.
      // `factsRefresh` (additive, null when idle): a sign-in finished and its
      // facts are being re-read (`updating`), or that read failed (`failed`).
      profiles: listed.map(entry => ({ ...entry, ...duplicates.get(entry.id), factsRefresh: profileFactsRefresh.view(entry.id) })),
      ...activeProfileFields(profiles.length > 0 ? claudeActiveProfile : null, claudeActiveProfile),
      // Additive (#383): current routing mode so UIs can surface it.
      routing: routingModeNow,
      // Reported in every mode, unlike `exhausted` above: an account that is
      // refusing is worth showing whether or not routing is avoiding it.
      spent: spentProfiles.snapshot(),
      ...priorityInfo,
      ...(follow ? { follow } : {}),
      // Additive: who owns the ChatGPT seats' logins, so a page can say how to
      // add one. Absent on an instance that serves no ChatGPT.
      ...(chatGptProfiles ? { chatgpt: { owner: chatGptProfiles.owner() } } : {}),
    })
  })

  /**
   * Refusal and failover events for a polling supervisor.
   *
   * `since` is the `nextSince` from the previous poll (omit or 0 to start
   * cold); events are returned oldest-first with `seq` strictly greater than
   * it. `nextSince` is the last RETURNED event's seq, not the newest one held,
   * so a page truncated by `limit` resumes exactly where it stopped instead of
   * skipping the remainder. `dropped` says the ring evicted events the caller
   * had not read yet - the thing `/telemetry/requests` cannot tell you, which
   * is why polling it can silently miss a failover between two polls.
   */
  app.get("/profiles/events", (c) => {
    const since = Number.parseInt(c.req.query("since") ?? "0", 10)
    const limit = Number.parseInt(c.req.query("limit") ?? "100", 10)
    const page = failoverEvents.since(Number.isFinite(since) ? since : 0, Number.isFinite(limit) ? limit : 100)
    return c.json({ ...page, asOf: Date.now() })
  })

  /**
   * Which accounts are in trouble right now, and nothing else.
   *
   * Deliberately NOT part of /profiles/list, which awaits an auth status per
   * profile. That check is cached for 60s on success but only 5s on FAILURE,
   * so a page polling /profiles/list every few seconds would spawn a
   * `claude auth status` subprocess per unhealthy account per poll — worst
   * exactly when an account has gone bad, which is when you are watching.
   * Everything here is an in-memory snapshot: no I/O, no subprocess, safe to
   * poll on a timer.
   */
  app.get("/profiles/health", (c) => {
    const routingModeNow = getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing"))
    return c.json({
      routing: routingModeNow,
      activeProfile: getActiveProfileId() || finalConfig.defaultProfile || undefined,
      spent: spentProfiles.snapshot(),
      exhausted: priorityExhaustion.snapshot(),
      exhaustedModels: priorityExhaustion.modelSnapshot(),
      asOf: Date.now(),
    })
  })

  app.get("/profiles", async (c) => {
    const { profilePageHtml } = await import("../telemetry/profilePage")
    return c.html(withSavedLayout(profilePageHtml))
  })

  app.post("/profiles/active", async (c) => {
    // A ChatGPT seat has its own pointer, which follow mode does not follow,
    // so it is decided before the Claude checks below. Hono memoizes the
    // parsed body, so the Claude path still reads it.
    if (chatGptProfiles) {
      const requested = await c.req.json().then(body => (body as { profile?: unknown } | null)?.profile, () => undefined)
      if (typeof requested === "string" && chatGptProfiles.resolve(requested)) {
        const activation = chatGptProfiles.activate(requested)
        if (!activation.ok) return c.json({ error: activation.error }, activation.status)
        const previous = chatGptProfiles.activeProfileId()
        setSetting("chatGptActiveSeat", activation.profile.seat)
        claudeLog("profile.switched", {
          from: previous,
          to: activation.profile.id,
          provider: "chatgpt",
          userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
          origin: c.req.header("origin") ?? c.req.header("referer")?.slice(0, 120) ?? null,
        })
        plog(`[PROXY] Active ChatGPT profile switched to: ${activation.profile.id} (from ${previous ?? "unset"}, ua: ${(c.req.header("user-agent") || "unknown").slice(0, 60)})`)
        return c.json({ success: true, activeProfile: activation.profile.id, provider: "chatgpt" })
      }
    }
    // Refuse rather than accept-and-lose. Under follow mode the write would
    // persist locally, be shadowed by the followed value on the very next
    // resolve, and be erased by the next poll — a picker that appears to work
    // and silently doesn't. 409 because the request is well-formed and
    // conflicts with the instance's operating mode, not with its input.
    const following = followStatus(getEffectiveProfiles(finalConfig.profiles).map(p => p.id))
    if (following) {
      return c.json({
        error: `This instance follows ${following.url} for its active profile (MERIDIAN_FOLLOW_ACTIVE). ` +
          `Switch there instead — a local change would be overwritten within ` +
          `${Math.round(FOLLOW_POLL_INTERVAL_MS / 1000)}s. ` +
          `For a single request, send the x-meridian-profile header.`,
        following,
      }, 409)
    }
    let body: { profile?: string }
    try {
      body = await c.req.json() as { profile?: string }
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (!body.profile) {
      return c.json({ error: "Missing 'profile' in request body" }, 400)
    }
    const effective = getEffectiveProfiles(finalConfig.profiles)
    if (effective.length === 0) {
      return c.json({ error: "No profiles configured" }, 400)
    }
    if (!effective.find(p => p.id === body.profile)) {
      return c.json({ error: `Unknown profile: ${body.profile}. Available: ${effective.map(p => p.id).join(", ")}` }, 400)
    }
    const previousProfile = getActiveProfileId() ?? null
    setActiveProfile(body.profile!)
    // Session mappings are NOT cleared. Their keys are already scoped by
    // profile, so the new profile can never resume a session started under
    // another account's credentials. Wiping the durable store instead failed
    // every in-flight keyed turn at publication, because it advanced the
    // mapping generation that turn fences its write with, and it discarded
    // every other profile's resume state for nothing. The rate-limit store is
    // not cleared either: entries are profile-scoped, so the new profile can no
    // longer read the old one's quotas, and other profiles' snapshots stay
    // valid (consumers judge staleness from `observedAt`).

    // Attribute the switch: multiple surfaces can POST here (the meridian UI,
    // the CLI, pylon's provider switcher, the iOS companion) and the active
    // profile is GLOBAL state — an unexplained flip should be answerable from
    // the logs, not an investigation.
    claudeLog("profile.switched", {
      from: previousProfile,
      to: body.profile,
      userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
      origin: c.req.header("origin") ?? c.req.header("referer")?.slice(0, 120) ?? null,
    })
    plog(`[PROXY] Active profile switched to: ${body.profile} (from ${previousProfile ?? "unset"}, ua: ${(c.req.header("user-agent") || "unknown").slice(0, 60)})`)
    return c.json({ success: true, activeProfile: body.profile })
  })

  // --- ChatGPT seat sign-in (owned mode only) ---
  // Meridian holds the writer lease for its own ChatGPT store for as long as it
  // runs, so it is also the only process that may file a new seat there. The
  // flow and its loopback listener live in chatgpt/login.ts; these routes only
  const connectChatGptAccount = chatGptSource?.connectAccount?.bind(chatGptSource)
  const chatGptReservedNames = () => new Set(["default", ...getEffectiveProfiles(finalConfig.profiles).flatMap(p => [p.id, ...(p.aliases ?? [])])])
  // The name typed in the add form becomes the seat's profile id through the
  // The seat is already stored by then: a name that cannot be applied is
  const nameSignedInSeat = (seat: string, name: string | null) => {
    if (!name || !chatGptProfiles) return
    const current = chatGptProfiles.resolve(seat)
    if (!current || current.id === name) return
    const plan = chatGptProfiles.planRename(current.id, name)
    if (!plan.ok) {
      plog(`[PROXY] ChatGPT seat keeps the name ${current.id}: ${plan.error}`)
      return
    }
    applyChatGptRename(plan)
    plog(`[PROXY] ChatGPT seat named ${plan.to} (still answers to: ${plan.aliases.join(", ")})`)
  }
  // Set when shutdown closes the sign-in flow; resolves once a code exchange
  // still out has saved its seat.
  let chatGptLoginClosed: Promise<void> | undefined
  const chatGptLogin = connectChatGptAccount ? createChatGptLogin({
    connect: (account, context) => {
      connectChatGptAccount(account)
      nameSignedInSeat(account.accountUserId, context.name)
      // The usage view and the catalog read the store; make them see the new
      // seat on the next poll rather than after their own intervals.
      chatGptUsageAt = 0
      void chatGptCatalog?.refresh()
      // The seat's card says it is updating until that usage read is in.
      const seatProfileId = chatGptProfiles?.profileIdFor(account.accountUserId)
      if (seatProfileId) {
        void profileFactsRefresh.run(seatProfileId, async () => {
          chatGptUsageAt = 0
          await refreshChatGptUsage()
        })
      }
    },
    renderPage: (result) => renderLoginCallbackPage(result.ok
      ? { ok: true, okMessage: `ChatGPT seat${result.email ? ` ${result.email}` : ""} is connected to Meridian. You can close this tab.`, ...(result.returnTo ? { backHref: result.returnTo } : {}) }
      : { ok: false, message: result.message, ...(result.returnTo ? { backHref: result.returnTo } : {}) }),
    log: plog,
  }) : undefined

  const chatGptSignInUnavailable = (c: Context) => c.json({
    error: chatGptSource
      ? "This Meridian follows another tool's ChatGPT logins, so it cannot sign a seat in itself."
      : "This Meridian serves no ChatGPT accounts. Start it with MERIDIAN_CHATGPT_CREDENTIALS=owned to connect one.",
    code: "chatgpt_signin_unavailable",
  }, 409)

  const readConnectBody = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const parsed: unknown = await c.req.json()
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
    } catch {
      return {}
    }
  }
  // An empty name means "derive one from the account", as before naming existed.
  // `profile` instead signs an existing seat in again from its card: it keeps
  // its id, and ChatGPT must hand back that same account and workspace.
  type SeatRequest = { name: string | null; expect: { seat: string; label: string } | null }
  const requestedSeat = (body: Record<string, unknown>): SeatRequest | { error: string; code: string; status: 400 | 404 } => {
    if (typeof body.profile === "string" && body.profile) {
      const profile = chatGptProfiles?.resolve(body.profile)
      if (!profile) return { error: `No ChatGPT seat is called "${body.profile}".`, code: "unknown_profile", status: 404 }
      return { name: null, expect: { seat: profile.seat, label: `${profile.id} (${profile.label})` } }
    }
    const name = typeof body.name === "string" ? body.name.trim() : ""
    if (!name) return { name: null, expect: null }
    const problem = chatGptNameProblem(name, chatGptReservedNames())
    return problem ? { error: problem, code: "invalid_profile_id", status: 400 } : { name, expect: null }
  }

  app.post("/profiles/chatgpt/connect/start", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: true })
    if (refused) return refused
    if (!chatGptLogin) return chatGptSignInUnavailable(c)
    const body = await readConnectBody(c)
    const named = requestedSeat(body)
    if ("error" in named) return c.json({ error: named.error, code: named.code }, named.status)
    // Only ever rendered as a link back from the loopback page.
    let returnTo: string | null = null
    if (typeof body.returnTo === "string") {
      try {
        const url = new URL(body.returnTo)
        if (url.protocol === "https:" || url.protocol === "http:") returnTo = url.toString()
      } catch {
        returnTo = null
      }
    }
    const started = await chatGptLogin.start({ returnTo, name: named.name, expect: named.expect })
    plog(`[PROXY] ChatGPT sign-in started (browser redirect, loopback=${started.loopback}${named.expect ? `, again for ${chatGptProfiles?.profileIdFor(named.expect.seat)}` : ""})`)
    return c.json(started)
  })

  app.post("/profiles/chatgpt/connect/device", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: true })
    if (refused) return refused
    if (!chatGptLogin) return chatGptSignInUnavailable(c)
    const named = requestedSeat(await readConnectBody(c))
    if ("error" in named) return c.json({ error: named.error, code: named.code }, named.status)
    const started = await chatGptLogin.startDevice({ name: named.name, expect: named.expect })
    if (!started.ok) {
      plog(`[PROXY] ChatGPT device sign-in could not start: ${started.code}`)
      return c.json({ error: started.message, code: started.code }, started.status as 502)
    }
    plog("[PROXY] ChatGPT sign-in started (device code)")
    return c.json(started)
  })

  app.post("/profiles/chatgpt/connect/cancel", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: false })
    if (refused) return refused
    if (!chatGptLogin) return chatGptSignInUnavailable(c)
    const body = await readConnectBody(c)
    if (typeof body.connectId !== "string" || !body.connectId) {
      return c.json({ error: "Missing 'connectId' in request body", code: "invalid_request" }, 400)
    }
    const cancelled = chatGptLogin.cancel(body.connectId)
    if (cancelled) plog("[PROXY] ChatGPT sign-in cancelled")
    return c.json({ cancelled })
  })

  app.get("/profiles/chatgpt/connect/status", (c) => {
    if (!chatGptLogin) return chatGptSignInUnavailable(c)
    const connectId = c.req.query("connectId")
    if (!connectId) return c.json({ error: "Missing 'connectId' query parameter", code: "invalid_request" }, 400)
    const state = chatGptLogin.status(connectId)
    if (!state) return c.json({ error: "This sign-in is no longer open. Start it again.", code: "expired_login" }, 410)
    return c.json(state)
  })

  app.post("/profiles/chatgpt/connect/complete", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: true })
    if (refused) return refused
    if (!chatGptLogin) return chatGptSignInUnavailable(c)
    let body: { connectId?: unknown; url?: unknown }
    try {
      body = await c.req.json() as { connectId?: unknown; url?: unknown }
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (typeof body.connectId !== "string" || !body.connectId) {
      return c.json({ error: "Missing 'connectId' in request body", code: "invalid_request" }, 400)
    }
    const result = await chatGptLogin.complete(body.connectId, typeof body.url === "string" ? body.url : "")
    if (!result.ok) {
      return c.json({ error: result.message, code: result.code, ...(result.retryable ? { retryable: true } : {}) }, result.status as 400)
    }
    return c.json({ success: true, seat: result.accountUserId, email: result.email })
  })

  // Renews one owned seat's access token now, through the same single-exchange
  // path a request takes. Answers with the outcome and the new expiry only.
  app.post("/profiles/chatgpt/refresh", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: true })
    if (refused) return refused
    if (!chatGptSource?.refreshSeat || !chatGptProfiles) return chatGptSignInUnavailable(c)
    let body: { profile?: unknown }
    try {
      body = await c.req.json() as { profile?: unknown }
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    const profile = typeof body.profile === "string" ? chatGptProfiles.resolve(body.profile) : undefined
    if (!profile) return c.json({ error: "No ChatGPT seat by that profile id.", code: "unknown_profile" }, 404)
    const outcome = await chatGptSource.refreshSeat(profile.seat)
    if (outcome.status === "refreshed") {
      chatGptUsageAt = 0
      return c.json({ status: "refreshed", profile: profile.id, expiresAt: outcome.expiresAt })
    }
    return c.json({
      status: outcome.status,
      profile: profile.id,
      reason: outcome.reason,
      ...(outcome.status === "requires-reauth" && outcome.cause ? { cause: outcome.cause } : {}),
    }, outcome.status === "requires-reauth" ? 401 : 503)
  })

  app.post("/profiles/rename", async (c) => {
    let body: { from?: string; to?: string }
    try {
      body = await c.req.json() as { from?: string; to?: string }
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (!body.from || !body.to) {
      return c.json({ error: "Missing 'from' or 'to' in request body" }, 400)
    }
    // A ChatGPT seat's name lives in Meridian's settings, not in any
    // credential, so a read-only instance may still rename one.
    if (chatGptProfiles?.resolve(body.from)) {
      const plan = chatGptProfiles.planRename(body.from, body.to)
      if (!plan.ok) return c.json({ error: plan.error }, 400)
      applyChatGptRename(plan)
      profileFactsRefresh.forget(plan.from)
      claudeLog("profile.renamed", {
        from: plan.from,
        to: plan.to,
        aliases: plan.aliases,
        provider: "chatgpt",
        userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
        origin: c.req.header("origin") ?? c.req.header("referer")?.slice(0, 120) ?? null,
      })
      plog(`[PROXY] ChatGPT profile renamed: ${plan.from} -> ${plan.to} (still answers to: ${plan.aliases.join(", ")})`)
      return c.json({ success: true, from: plan.from, to: plan.to, aliases: plan.aliases, provider: "chatgpt" })
    }
    if (chatGptProfiles?.profiles().some(p => p.id === body.to)) {
      return c.json({ error: `Profile "${body.to}" already exists: it is a ChatGPT seat.` }, 400)
    }
    if (envBool("CREDENTIALS_READONLY")) {
      return c.json({ error: "MERIDIAN_CREDENTIALS_READONLY=1 — this instance may not modify credentials." }, 403)
    }
    const { applyProfileRename } = await import("./profileRename")
    const result = applyProfileRename(body.from, body.to)
    if (!result.ok) {
      return c.json({ error: result.hint ? `${result.error} ${result.hint}` : result.error }, 400)
    }
    // The renamed profile is on disk now; drop the TTL cache so this caller's
    // very next /profiles/list shows the new name instead of its own stale one.
    invalidateDiskProfileCache()
    // applyProfileRename moved the persisted pointer; this process holds its
    // own copy in memory and has to be told as well.
    if (getActiveProfileId() === body.from) setActiveProfile(body.to)
    profileFactsRefresh.forget(result.from)
    claudeLog("profile.renamed", {
      from: result.from,
      to: result.to,
      aliases: result.aliases,
      userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
      origin: c.req.header("origin") ?? c.req.header("referer")?.slice(0, 120) ?? null,
    })
    plog(`[PROXY] Profile renamed: ${result.from} -> ${result.to} (still answers to: ${result.aliases.join(", ")})`)
    return c.json({ success: true, from: result.from, to: result.to, aliases: result.aliases })
  })

  // A seat in Meridian's own store is deleted with its credentials, which
  // also ends its renewal: the refresher only ever renews a stored seat. Every
  // setting keyed on it goes too, and the active pointer moves to the seat
  // that would serve next. Telemetry is history and keeps it.
  const removeChatGptSeat = (c: Context, seat: ChatGptProfile) => {
    const refusal = chatGptProfiles!.removalRefusal(seat)
    if (refusal || !chatGptSource?.removeAccount) {
      return c.json({ error: refusal ?? "This Meridian cannot remove ChatGPT seats.", code: "owned_elsewhere", provider: "chatgpt" }, 409)
    }
    if (envBool("CREDENTIALS_READONLY")) {
      return c.json({ error: "MERIDIAN_CREDENTIALS_READONLY=1 — this instance may not modify credentials." }, 403)
    }
    const pointerMoves = chatGptProfiles!.activeProfileId() === seat.id || getSetting("chatGptActiveSeat") === seat.seat
    const successor = chatGptProfiles!.successorFor(seat.seat)
    try {
      if (!chatGptSource.removeAccount(seat.seat)) return c.json({ error: `No ChatGPT seat is called "${seat.id}".`, code: "unknown_profile" }, 404)
    } catch (error) {
      return c.json({ error: (error as Error).message, code: "store_write_failed", provider: "chatgpt" }, 503)
    }
    applyChatGptRemoval(seat, { moves: pointerMoves, to: successor?.seat })
    chatGptBackend?.forgetSeat(seat.seat)
    for (const id of [seat.id, ...seat.aliases]) {
      spentProfiles.forget(id)
      profileFactsRefresh.forget(id)
    }
    chatGptUsageAt = 0
    void chatGptCatalog?.refresh()
    claudeLog("profile.removed", {
      profile: seat.id,
      provider: "chatgpt",
      remaining: chatGptProfiles!.profiles().length,
      userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
      origin: c.req.header("origin") ?? c.req.header("referer")?.slice(0, 120) ?? null,
    })
    plog(`[PROXY] ChatGPT seat removed: ${seat.id}${pointerMoves ? ` (active moves to ${successor?.id ?? "none"})` : ""}`)
    return c.json({
      success: true,
      profile: seat.id,
      provider: "chatgpt",
      activeProfile: pointerMoves ? successor?.id ?? null : undefined,
      remaining: chatGptProfiles!.profiles().map(p => p.id),
    })
  }

  app.post("/profiles/chatgpt/remove", async (c) => {
    const refused = refuseChatGptChange(c, { credentials: true })
    if (refused) return refused
    let body: { profile?: unknown }
    try {
      body = await c.req.json() as { profile?: unknown }
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (typeof body.profile !== "string" || !body.profile) {
      return c.json({ error: "Missing 'profile' in request body" }, 400)
    }
    const chatGptSeat = chatGptProfiles?.resolve(body.profile)
    if (!chatGptSeat) return c.json({ error: `No ChatGPT seat is called "${body.profile}".`, code: "unknown_profile" }, 404)
    return removeChatGptSeat(c, chatGptSeat)
  })

  // A Claude profile is removed the way `meridian profile remove` removes it
  // (profileRemove.ts): its profiles.json entry, the credential directory it
  // owns under the profiles directory, its place in the saved order, and the
  // active pointer moves to the profile that would serve next. Only profiles
  // this instance keeps in profiles.json can go; one defined in its startup
  // configuration or adopted from a followed instance is removed there.
  app.post("/profiles/claude/remove", async (c) => {
    if (!permitsLocalBrowserWrite(c.req.raw)) return c.json({ error: "Claude profile changes require a same-origin request" }, 403)
    if (isCredentialsReadOnly()) {
      return c.json({ error: "MERIDIAN_CREDENTIALS_READONLY=1 — this instance may not modify credentials." }, 403)
    }
    let body: { profile?: unknown }
    try {
      body = await c.req.json() as { profile?: unknown }
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (typeof body.profile !== "string" || !body.profile) {
      return c.json({ error: "Missing 'profile' in request body" }, 400)
    }
    const removedId = body.profile
    const wasActive = getActiveProfileId() === removedId
    const result = applyProfileRemove(removedId)
    if (!result.ok) {
      if (result.code === "store_write_failed") return c.json({ error: result.error, code: result.code, provider: "claude" }, 503)
      if (finalConfig.profiles?.some(p => p.id === removedId)) {
        return c.json({ error: `Profile "${removedId}" is defined in this instance's startup configuration, not in profiles.json. Remove it there.`, code: "owned_elsewhere", provider: "claude" }, 409)
      }
      const following = followStatus(getEffectiveProfiles(finalConfig.profiles).map(p => p.id))
      if (following && adoptedProfiles().some(p => p.id === removedId)) {
        return c.json({ error: `Profile "${removedId}" comes from ${following.url} (MERIDIAN_FOLLOW_ACTIVE). Remove it there.`, code: "owned_elsewhere", provider: "claude" }, 409)
      }
      return c.json({ error: result.hint ? `${result.error} ${result.hint}` : result.error, code: result.code, provider: "claude" }, 404)
    }
    // The profile is off disk now; drop the TTL cache so this caller's very
    // next /profiles/list is not answered from a copy that still lists it.
    invalidateDiskProfileCache()
    // applyProfileRemove moved the persisted pointer; this process holds its
    // own copy in memory, and the profile that serves next is the first one
    // in its effective list, which also holds configured profiles.
    let activeProfile = result.activeProfile
    if (wasActive) {
      activeProfile = getEffectiveProfiles(finalConfig.profiles)[0]?.id ?? null
      if (activeProfile) setActiveProfile(activeProfile)
    }
    for (const id of [result.id, ...result.aliases]) {
      spentProfiles.forget(id)
      profileFactsRefresh.forget(id)
    }
    claudeLog("profile.removed", {
      profile: result.id,
      provider: "claude",
      dirsRemoved: result.dirsRemoved.length,
      dirsOrphaned: result.dirsOrphaned.length,
      remaining: result.profiles.length,
      userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
      origin: c.req.header("origin") ?? c.req.header("referer")?.slice(0, 120) ?? null,
    })
    plog(`[PROXY] Profile removed: ${result.id} (${result.profiles.length} remaining${activeProfile !== undefined ? `, active moves to ${activeProfile ?? "none"}` : ""})`)
    for (const orphan of result.dirsOrphaned) plog(`[PROXY] Left behind ${orphan.dir}: ${orphan.reason}`)
    return c.json({
      success: true,
      profile: result.id,
      provider: "claude",
      activeProfile,
      remaining: result.profiles.map(p => p.id),
      dirsOrphaned: result.dirsOrphaned,
    })
  })

  // --- Profile login routes (browser-completable OAuth) ---
  //
  // /start mints one PKCE challenge and hands the browser an opaque login id
  // plus an authorize URL. A browser on this host gets one that redirects to
  // GET /callback below, and the login finishes on its own; a browser anywhere
  // else gets the code-display page and finishes via /complete with a paste.
  // /status is how the page learns which happened. Decisions live in
  // profileLogin.ts.

  app.post("/profiles/login/start", async (c) => {
    let body: { profile?: string }
    try {
      body = profileStartBody.parse(await c.req.json())
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    const result = startProfileLogin({
      profiles: finalConfig.profiles,
      profileId: body.profile ?? "",
      hostHeader: c.req.header("host"),
      forwardedFor: c.req.header("x-forwarded-for"),
      serverPort: finalConfig.port,
    })
    if (!result.ok) {
      claudeLog("profile.login_refused", {
        profile: body.profile ?? null,
        reason: result.code,
        userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
      })
      return c.json({ error: result.message, code: result.code }, result.status as 400)
    }
    plog(`[PROXY] Profile login started for "${result.profileId}" (mode=${result.mode}, expires in ${Math.round((result.expiresAt - Date.now()) / 1000)}s)`)
    return c.json({
      loginId: result.loginId,
      mode: result.mode,
      authorizeUrl: result.authorizeUrl,
      pasteAuthorizeUrl: result.pasteAuthorizeUrl,
      ...(result.loopbackAuthorizeUrl ? { loopbackAuthorizeUrl: result.loopbackAuthorizeUrl } : {}),
      ...(result.loopbackProbeUrl ? { loopbackProbeUrl: result.loopbackProbeUrl } : {}),
      expiresAt: result.expiresAt,
      profile: result.profileId,
    })
  })

  app.get("/profiles/login/status", (c) => {
    const loginId = c.req.query("loginId")
    if (!loginId) {
      return c.json({ error: "Missing 'loginId' query parameter", code: "invalid_request" }, 400)
    }
    const status = getProfileLoginStatus(loginId)
    if (!status) {
      return c.json({
        error: "This login is no longer open — it expired, or it was already completed. Start it again.",
        code: "expired_login",
      }, 410)
    }
    return c.json(status)
  })

  // Clear in-memory routing-health and quota caches observed under a profile's
  // previous credential so a re-authenticated or explicitly refreshed profile
  // can be probed again immediately without waiting for a stale reset deadline
  // or restarting Meridian (#1385).
  function clearStaleProfileHealth(profileId: string): void {
    priorityExhaustion.forget(profileId)
    spentProfiles.forget(profileId)
    rateLimitStore.clear(profileId)
    clearOAuthUsageForProfile(profileId)
  }

  function applyClearedQuotaHealth(
    profileId: string,
    cleared: readonly string[],
    opts: {
      clearBuckets?: boolean
      modelFamily?: ClaudeModelFamily
      forgetSpent?: boolean
      forgetProfileWide?: boolean
    },
  ): void {
    if (opts.clearBuckets !== false) rateLimitStore.clearBuckets(profileId, cleared)
    if (opts.forgetSpent) spentProfiles.forget(profileId)
    if (opts.modelFamily) {
      priorityExhaustion.forgetModel(profileId, opts.modelFamily)
      return
    }
    if (opts.forgetProfileWide) priorityExhaustion.forgetProfileWide(profileId)
  }

  function clearResetProfileHealth(profileId: string, cleared: readonly string[]): void {
    rateLimitStore.clearBuckets(profileId, cleared)
    const spent = spentProfiles.get(profileId)
    if (!spent?.diagnosis.reported || !spent.diagnosis.bucket || !cleared.includes(spent.diagnosis.bucket)) return
    const modelFamily = spent.modelFamily
    if (modelFamily) {
      // Only a refusal from this bucket sets this model mark, so clearing the
      // bucket clears it exactly. A profile-wide mark came from some other
      // refusal and stays.
      applyClearedQuotaHealth(profileId, cleared, { clearBuckets: false, modelFamily, forgetSpent: true })
      return
    }
    const now = Date.now()
    const stillRejected = rateLimitStore.getAll(profileId).some(entry =>
      ((entry.status === "rejected" || (entry.utilization ?? 0) >= 1) && (entry.resetsAt === undefined || entry.resetsAt > now))
      || (entry.overageStatus === "rejected" && (entry.overageResetsAt === undefined || entry.overageResetsAt > now)))
    if (stillRejected) {
      spentProfiles.forget(profileId)
      return
    }
    const exhausted = priorityExhaustion.snapshot().find(entry => entry.id === profileId)
    // Longer or non-quota marks may describe a different refusal we cannot identify.
    const forgetProfileWide = Boolean(
      exhausted
      && isQuotaRefusal(exhausted.reason)
      && exhausted.until <= Math.max(spent.diagnosis.resetsAt ?? 0, now + PRIORITY_DEFAULT_COOLDOWN_MS),
    )
    applyClearedQuotaHealth(profileId, cleared, { clearBuckets: false, forgetSpent: true, forgetProfileWide })
  }

  function reconcileQuotaUsage(profileId: string, snapshot: OAuthUsageSnapshot, observedAt: number): void {
    if (snapshot.stale) return
    const now = Date.now()
    const reservePercent = parseWeeklyReserves(process.env.MERIDIAN_WEEKLY_RESERVE, getSetting("weeklyReserve")).reserves.get(profileId)

    // Evaluate model-scoped marks first so clearing a recovered per-model
    // rejection also lets an otherwise-recovered profile-wide mark clear in
    // the same pass.
    const modelMarks = priorityExhaustion.modelDetailSnapshot().filter(entry => entry.id === profileId)
    for (const modelMark of modelMarks) {
      if (!canClearQuotaMarkFromUsage({
        mark: modelMark,
        modelScoped: true,
        windows: snapshot.windows,
        observedAt,
        stale: snapshot.stale,
        weeklyReservePercent: reservePercent,
        sdkEntries: rateLimitStore.getAll(profileId),
        now,
      })) continue
      const spent = spentProfiles.get(profileId)
      const forgetSpent = Boolean(
        spent
        && spent.modelFamily === modelMark.modelFamily
        && spent.at < observedAt
        && spent.diagnosis.bucket !== null
        && modelMark.buckets.includes(spent.diagnosis.bucket),
      )
      applyClearedQuotaHealth(profileId, modelMark.buckets, { modelFamily: modelMark.modelFamily, forgetSpent })
      claudeLog("priority.exhaustion_cleared_from_usage", {
        profile: profileId,
        buckets: modelMark.buckets,
        modelFamily: modelMark.modelFamily,
        observedAt,
        previousUntil: modelMark.until,
      })
    }

    const profileMark = priorityExhaustion.detailSnapshot().find(entry => entry.id === profileId)
    if (profileMark && canClearQuotaMarkFromUsage({
      mark: profileMark,
      modelScoped: false,
      windows: snapshot.windows,
      observedAt,
      stale: snapshot.stale,
      weeklyReservePercent: reservePercent,
      sdkEntries: rateLimitStore.getAll(profileId),
      now,
    })) {
      const spent = spentProfiles.get(profileId)
      const forgetSpent = Boolean(
        spent
        && !spent.modelFamily
        && spent.at < observedAt
        && spent.diagnosis.bucket !== null
        && profileMark.buckets.includes(spent.diagnosis.bucket),
      )
      applyClearedQuotaHealth(profileId, profileMark.buckets, { forgetSpent, forgetProfileWide: true })
      claudeLog("priority.exhaustion_cleared_from_usage", {
        profile: profileId,
        buckets: profileMark.buckets,
        observedAt,
        previousUntil: profileMark.until,
      })
    }
  }

  // A finished sign-in changes who the profile is (email, organization,
  // account), its plan and its usage, and each is its own read. Re-read them
  // now and say so on /profiles/list meanwhile, so the card shows it is
  // updating instead of serving the previous login's facts as current ones.
  // Started before the route answers: see ProfileFactsRefresh.run.
  function refreshClaudeFactsAfterLogin(profileId: string, knownConfigDir?: string): void {
    // resolveProfile falls back to the first profile for an id it does not
    // know (a profile added while MERIDIAN_PROFILES pins the list), and that
    // profile's credential must never be read for this one.
    const resolved = resolveProfile(finalConfig.profiles, finalConfig.defaultProfile, profileId)
    const env: Record<string, string> = resolved.id === profileId ? { ...resolved.env } : {}
    if (knownConfigDir) env.CLAUDE_CONFIG_DIR = knownConfigDir
    if (resolved.id !== profileId && !knownConfigDir) return
    const claudeConfigDir = env.CLAUDE_CONFIG_DIR
    void profileFactsRefresh.run(profileId, async () => {
      const [record] = await Promise.all([
        refreshOrganizationNow(profileId, { claudeConfigDir }),
        fetchOAuthUsageResult({ profileId, claudeConfigDir, force: true }),
        getInstanceAuthStatus(profileId, Object.keys(env).length > 0 ? env : undefined),
      ])
      if (!record && organizationLookupEnabled()) {
        throw new Error("Signed in, but Anthropic has not said which account this is yet. The card catches up on its own within minutes.")
      }
    })
  }

  app.post("/profiles/login/complete", async (c) => {
    let body: { loginId?: string; code?: string }
    try {
      body = profileLoginCompleteBody.parse(await c.req.json())
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (!body.loginId) {
      return c.json({ error: "Missing 'loginId' in request body", code: "invalid_request" }, 400)
    }
    const result = await completeProfileLogin({ loginId: body.loginId, input: body.code ?? "" })
    if (!result.ok) {
      // The paste itself is never logged — it is a one-time credential.
      claudeLog("profile.login_failed", { reason: result.code })
      return c.json({
        error: result.message,
        code: result.code,
        ...(result.retryable ? { retryable: true } : {}),
      }, result.status as 400)
    }
    // The auth-status cache holds a 60s "not logged in" answer for this profile;
    // drop it so /profiles/list reflects the login on the UI's next poll.
    expireAuthStatusCache()
    clearStaleProfileHealth(result.profileId)
    refreshClaudeFactsAfterLogin(result.profileId)
    claudeLog("profile.login_completed", {
      profile: result.profileId,
      userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
    })
    plog(`[PROXY] Profile login completed for "${result.profileId}"`)
    return c.json({ success: true, profile: result.profileId })
  })

  // PUBLIC — no requireAuth. Anthropic redirects the user's browser here and
  // that redirect carries no API key, so gating it would break the flow for
  // every instance running with MERIDIAN_API_KEY set. The path and root
  // placement are Anthropic's, not ours: the client's registered loopback
  // redirect URIs are `http://localhost/callback` and
  // `http://127.0.0.1/callback`. Its security review is in
  // proxy-settings-auth.test.ts beside the allowlist entry.
  app.get("/callback", async (c) => {
    const { renderLoginCallbackPage } = await import("../telemetry/loginCallbackPage")
    const result = await completeProfileLoginFromCallback({
      state: c.req.query("state"),
      code: c.req.query("code"),
      error: c.req.query("error"),
      errorDescription: c.req.query("error_description"),
    })
    if (!result.ok) {
      // Neither the code nor the state is logged — both are one-time
      // credentials for this login.
      claudeLog("profile.login_failed", { reason: result.code, via: "callback" })
      plog(`[PROXY] Profile login callback failed: ${result.code}`)
      return c.html(renderLoginCallbackPage({ ok: false, message: result.message }), result.status as 400)
    }
    expireAuthStatusCache()
    clearStaleProfileHealth(result.profileId)
    refreshClaudeFactsAfterLogin(result.profileId)
    claudeLog("profile.login_completed", { profile: result.profileId, via: "callback" })
    plog(`[PROXY] Profile login completed for "${result.profileId}" (browser redirect)`)
    return c.html(renderLoginCallbackPage({ ok: true, profileId: result.profileId }))
  })

  // --- Profile creation routes (browser-completable OAuth) ---
  //
  // Same two-step shape as the login routes above, deliberately NOT the same
  // routes: /profiles/login/start refuses unknown ids, and that refusal is what
  // stops a typo in a re-authentication from creating an account slot. Creating
  // one is its own act, so it is its own explicit route. Decisions live in
  // profileAdd.ts.

  app.post("/profiles/add/start", async (c) => {
    let body: { profile?: string }
    try {
      body = profileStartBody.parse(await c.req.json())
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (body.profile && chatGptProfiles?.profiles().some(p => p.id === body.profile)) {
      return c.json({ error: `Profile "${body.profile}" already exists: it is a ChatGPT seat.`, code: "profile_exists" }, 400)
    }
    const result = startProfileAdd({ profiles: finalConfig.profiles, profileId: body.profile ?? "" })
    if (!result.ok) {
      claudeLog("profile.add_refused", {
        profile: body.profile?.slice(0, 64) ?? null,
        reason: result.code,
        userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
      })
      return c.json({ error: result.message, code: result.code }, result.status as 400)
    }
    plog(`[PROXY] Profile creation started for "${result.profileId}" (expires in ${Math.round((result.expiresAt - Date.now()) / 1000)}s)`)
    return c.json({
      addId: result.addId,
      authorizeUrl: result.authorizeUrl,
      expiresAt: result.expiresAt,
      profile: result.profileId,
    })
  })

  app.post("/profiles/add/complete", async (c) => {
    let body: { addId?: string; code?: string }
    try {
      body = profileAddCompleteBody.parse(await c.req.json())
    } catch {
      return c.json({ error: "Invalid JSON in request body" }, 400)
    }
    if (!body.addId) {
      return c.json({ error: "Missing 'addId' in request body", code: "invalid_request" }, 400)
    }
    const result = await completeProfileAdd({ addId: body.addId, input: body.code ?? "" })
    if (!result.ok) {
      // The paste itself is never logged — it is a one-time credential.
      claudeLog("profile.add_failed", { reason: result.code })
      return c.json({
        error: result.message,
        code: result.code,
        ...(result.retryable ? { retryable: true } : {}),
      }, result.status as 400)
    }
    invalidateDiskProfileCache()
    // A profile that did not exist a moment ago has no cached auth answer, but
    // the list-wide cache does — drop it so the new card renders authenticated
    // on the UI's next poll rather than after the 60s TTL.
    expireAuthStatusCache()
    clearStaleProfileHealth(result.profileId)
    refreshClaudeFactsAfterLogin(result.profileId, result.claudeConfigDir)
    claudeLog("profile.add_completed", {
      profile: result.profileId,
      userAgent: c.req.header("user-agent")?.slice(0, 120) ?? null,
    })
    plog(`[PROXY] Profile "${result.profileId}" created from the web UI`)
    return c.json({ success: true, profile: result.profileId })
  })

  // --- Plugin management routes ---

  app.get("/plugins/list", async (c) => {
    const { getPluginStats } = await import("./plugins/stats")
    return c.json({
      plugins: loadedPlugins.map(p => ({
        name: p.name,
        description: p.description,
        version: p.version,
        adapters: p.adapters,
        hooks: p.hooks,
        status: p.status,
        path: p.path,
        ...(p.error ? { error: p.error } : {}),
        ...(p.status === "active" ? { stats: getPluginStats(p.name) } : {}),
      })),
    })
  })

  app.post("/plugins/reload", async (c) => {
    try {
      loadedPlugins = await loadPlugins(pluginDir, pluginConfigPath)
      pluginTransforms = getActiveTransforms(loadedPlugins)
      trackPlugins(loadedPlugins, [pluginDir])
      void checkPluginsNow()
      const active = loadedPlugins.filter(p => p.status === "active").length
      plog(`[PROXY] Plugins reloaded: ${active} active`)
      return c.json({
        success: true,
        plugins: loadedPlugins.map(p => ({
          name: p.name,
          status: p.status,
          hooks: p.hooks,
          ...(p.error ? { error: p.error } : {}),
        })),
      })
    } catch (err) {
      return c.json({ success: false, error: String(err) }, 500)
    }
  })

  app.get("/plugins", async (c) => {
    const { pluginPageHtml } = await import("./plugins/pluginPage")
    return c.html(withSavedLayout(pluginPageHtml))
  })

  app.post("/auth/refresh", async (c) => {
    const unknownPin = unknownPinnedProfile(
      c.req.header("x-meridian-profile"),
      getEffectiveProfiles(finalConfig.profiles),
    )
    if (unknownPin !== undefined) return unknownProfileResponse(unknownPin)
    const profile = resolveProfile(
      finalConfig.profiles,
      finalConfig.defaultProfile,
      c.req.header("x-meridian-profile") || undefined
    )
    const store = credentialStoreForProfile(profile)
    const success = store ? await refreshOAuthToken(store) : false
    if (success) {
      // Drop this profile's rate-limit snapshot and routing-health bench —
      // its quotas and refusals were observed under the previous credential.
      // Scoped to the profile actually refreshed; other accounts' snapshots
      // are untouched. The next SDK call repopulates (#1385).
      clearStaleProfileHealth(profile.id)
      return c.json({ success: true, message: "OAuth token refreshed successfully", profile: profile.id })
    }
    return c.json(
      { success: false, message: "Token refresh failed. If the problem persists, run 'claude login'." },
      500
    )
  })

  // --- OpenAI Chat Completions Compatibility ---
  // Translates OpenAI /v1/chat/completions requests to Anthropic format and
  // routes them through the internal /v1/messages handler via app.fetch().
  // No network roundtrip — Hono resolves the route in-process.
  // See src/proxy/openai.ts for the translation logic and design rationale.
  app.post("/v1/chat/completions", (c) => withTranslatedAdmission(c, "anthropic", async (owner, token) => {
    let parsedBody: unknown
    try {
      parsedBody = await c.req.json<unknown>()
    } catch (error) {
      if (owner.abortLink.controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        return cancelledResponse()
      }
      if (!(error instanceof SyntaxError)) throw error
      return c.json(errorEnvelope("anthropic", "invalid_request_error", "Request body must be valid JSON"), 400)
    }
    if (typeof parsedBody !== "object" || parsedBody === null || Array.isArray(parsedBody)) {
      return c.json(errorEnvelope("anthropic", "invalid_request_error", "Request body must be a JSON object"), 400)
    }
    const rawBody = parsedBody as Record<string, unknown>
    if (chatGptBackend && providerForModel(typeof rawBody.model === "string" ? rawBody.model : undefined) === "chatgpt") {
      return c.json({
        error: {
          type: "not_found_error",
          message: "This model is served by ChatGPT, which Meridian reaches through the Responses and Images APIs only. /v1/chat/completions is not available for it.",
        },
      }, 404)
    }
    const refused = admissionRefusal(owner, "anthropic")
    if (refused) return refused
    const userAgent = c.req.header("user-agent") ?? ""
    // NOTE: Zed-specific. Zed identifies itself by User-Agent and sends its
    // thread id as `prompt_cache_key`, on thread turns and on its title and
    // summary one-shots alike. The id is the session key; the one-shots are
    // told apart by the adapter (no agent system prompt) and never resume or
    // store. A Zed request keeps its real history even without the id.
    const isZed = c.req.header("x-meridian-agent")?.toLowerCase() === "zed" || isZedUserAgent(userAgent)
    const zedSessionId = isZed ? extractZedSessionId(rawBody) : undefined
    const jcodeSessionId = !isZed && userAgent.startsWith("jcode/")
      ? normalizeJcodeSessionId(c.req.header("x-jcode-session"))
      : undefined
    const isJcode = jcodeSessionId !== undefined
    // Letta Code sends no session header; the conversation id inside the
    // agent-info block of its opening user message is the only identity
    // available — the block is emitted once, and later turns carry it only
    // because the client replays the history. The fingerprint fallback cannot
    // substitute because that reminder is stripped before hashing (see
    // adapters/letta.ts). Parsing it here both selects the adapter and supplies
    // the key: a body without one is not a Letta request and keeps today's
    // generic behaviour.
    const lettaConversationId = isJcode || isZed ? undefined : extractLettaConversationId(rawBody)
    const isLetta = lettaConversationId !== undefined
    const adapterName = isZed ? "zed" : isJcode ? "jcode" : isLetta ? "letta" : "openai"
    // A generic client that carries a session key the adapter recognizes
    // (x-opencode-session / x-session-affinity / x-session-id) keeps its real
    // messages and resumes, like Jcode — packing re-sends the whole conversation as fresh
    // system text every turn, so the prompt cache never sees a continuation.
    // The key is forwarded on the internal hop below so the inner handler
    // resolves the same session. The forwarded headers are gated on a resolved
    // key below.
    const openAiHeaderSessionId = isJcode || isZed ? undefined : openAiAdapter.getSessionId(c)
    // NOTE: agent-specific (OpenAI). A client running its own tool loop and
    // sending no header gets a key derived from the loop's first tool-call id
    // (see deriveToolLoopSessionId).
    // Without one every round of the loop is a fresh session: the request is
    // packed, the headerless-tool-result guard skips lookup, and nothing is
    // stored for the next round. The derived key is a fallback only — a client
    // that sends its own key keeps it, and an ordinary chat derives none.
    const toolLoopSessionId = isJcode || isZed || openAiHeaderSessionId !== undefined
      ? undefined
      : deriveToolLoopSessionId(rawBody)
    const openAiSessionId = openAiHeaderSessionId ?? toolLoopSessionId
    const anthropicBody = translateOpenAiToAnthropic(rawBody, {
      preserveConversationHistory: isZed || isJcode || isLetta || openAiSessionId !== undefined,
    })

    if (!anthropicBody) {
      return c.json(
        { type: "error", error: { type: "invalid_request_error", message: "messages: Field required" } },
        400
      )
    }

    // Validate structured output here, while the client's own spelling is still
    // known. The inner hop only sees the translated `output_config`, so letting
    // it reject would name a field the OpenAI caller never sent.
    // `null` is omission, not a request for structured output — see
    // translateResponseFormat. Skipping it also keeps the error dialect honest:
    // a null alongside an Anthropic-style `output_config.format` would
    // otherwise report failures against `response_format.*`, a field the client
    // did not meaningfully send.
    if (rawBody.response_format !== undefined && rawBody.response_format !== null) {
      // NOTE: agent-specific. OpenAI permits `tools` and `response_format`
      // together; structured-output mode cannot honour both, because it buffers
      // the wire events and replaces the content, swallowing the tool_use turn
      // (see parseOutputFormat). /v1/messages 400s that combination and keeps
      // doing so — nothing has ever depended on it working there.
      //
      // This endpoint is different: `response_format` was dropped entirely
      // before structured output existed, so tool calling worked and clients
      // (LangChain agents, LiteLLM) rely on it. 400ing them delivers neither
      // capability; dropping the schema delivers the larger one. Reject only
      // when nothing the caller asked for can be honoured.
      const hasTools = Array.isArray(anthropicBody.tools) && anthropicBody.tools.length > 0
      if (hasTools && anthropicBody.output_config?.format !== undefined) {
        const { format: _unsupportedWithTools, ...rest } = anthropicBody.output_config
        anthropicBody.output_config = Object.keys(rest).length > 0 ? rest : undefined
        claudeLog("openai.structured_output_dropped", { reason: "tools_present" })
      }
      const parsed = parseOutputFormat(anthropicBody.output_config, anthropicBody.tools, "openai")
      if (!parsed.ok) {
        return c.json(
          { type: "error", error: { type: "invalid_request_error", message: parsed.message } },
          400
        )
      }
    }

    // Route internally via app.fetch() — no network roundtrip.
    // Hono resolves the path in-process; the URL scheme/host are ignored.
    // Forward the caller's auth headers so requireAuth on /v1/messages accepts
    // the inner hop when MERIDIAN_API_KEY is set (issue #415).
    // Tag the inner hop as generic OpenAI unless a verified Jcode request
    // supplied its durable local session ID, or a verified Letta request
    // supplied its conversation id. All three tags keep the Claude Code preset
    // off; a keyed request preserves its real history and resumes instead of
    // packing.
    const internalHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "x-meridian-agent": adapterName,
    }
    if (zedSessionId) {
      // Resolved from the OpenAI body above; the inner hop sees the
      // translated Anthropic body, so hand it the id (see adapters/zed.ts).
      internalHeaders[ZED_SESSION_HEADER] = zedSessionId
    } else if (jcodeSessionId) {
      internalHeaders["x-jcode-session"] = jcodeSessionId
    } else if (lettaConversationId) {
      // The inner hop rebuilds headers from scratch, so hand it the id the
      // outer handler already resolved rather than re-parsing a body that has
      // since been translated to Anthropic shape.
      internalHeaders[LETTA_CONVERSATION_HEADER] = lettaConversationId
    } else if (openAiSessionId !== undefined) {
      // A keyed generic request: forward exactly the headers the inner hop
      // needs to resolve the same session (openAiAdapter.getSessionId reads
      // the session and agent headers) and the caller's user-agent, which the
      // pluginless-OpenCode degradation reads (#1024). On the inner path the
      // agent headers do more than scope the key — they select the subagent
      // model tier, cache isolation and the concurrent-flow declaration,
      // exactly as on /v1/messages. Unkeyed requests forward none of these:
      // they are packed and never resume.
      for (const name of [
        "x-opencode-session",
        "x-session-affinity",
        "x-session-id",
        "x-opencode-agent-mode",
        "x-opencode-agent-name",
        "user-agent",
      ]) {
        const value = c.req.header(name)
        if (value !== undefined) internalHeaders[name] = value
      }
      // A derived key has no header of its own to copy. Hand it to the inner
      // hop through the affinity header the adapter already reads, and mark it
      // as synthesized so the concurrency guard keeps its failure mode soft.
      if (toolLoopSessionId !== undefined) {
        internalHeaders["x-session-affinity"] = toolLoopSessionId
        internalHeaders[SYNTHESIZED_SESSION_HEADER] = "1"
      }
    }
    const requestedProfile = c.req.header("x-meridian-profile")
    if (requestedProfile) internalHeaders["x-meridian-profile"] = requestedProfile
    const cacheTtlHeader = c.req.header(CACHE_TTL_HEADER)
    if (cacheTtlHeader) internalHeaders[CACHE_TTL_HEADER] = cacheTtlHeader
    const xApiKey = c.req.header("x-api-key")
    if (xApiKey) internalHeaders["x-api-key"] = xApiKey
    const authz = c.req.header("authorization")
    if (authz) internalHeaders["authorization"] = authz
    // Only generic Chat Completions without a session key packs its history.
    if (adapterName === "openai" && openAiSessionId === undefined) {
      internalHeaders[packedChatHeader] = "1"
    }
    if (
      rawBody.response_format !== undefined &&
      rawBody.response_format !== null &&
      typeof rawBody.response_format === "object" &&
      (rawBody.response_format as { type?: unknown }).type !== "text"
    ) {
      internalHeaders[suppressProxyNotesHeader] = "1"
    }
    internalHeaders["x-meridian-internal-hop"] = internalHopToken
    internalHeaders[admissionTokenHeader] = token
    const internalReq = new Request("http://internal/v1/messages", {
      method: "POST",
      headers: internalHeaders,
      body: JSON.stringify(anthropicBody),
      signal: c.req.raw.signal,
    })
    const internalRes = await app.fetch(internalReq)

    if (!internalRes.ok) return relayInnerError(internalRes, "anthropic")

    const completionId = `chatcmpl-${randomUUID()}`
    const created = Math.floor(Date.now() / 1000)
    const model = (typeof rawBody.model === "string" && rawBody.model) ? rawBody.model : CANONICAL_SONNET_MODEL

    // Resolve SDK features for the same adapter selected on the internal hop.
    const { getFeaturesForAdapter } = require("./sdkFeatures") as typeof import("./sdkFeatures")
    const sdkFeatures = getFeaturesForAdapter(adapterName)

    const withheldHeaders = copyWithheldHeaders(internalRes.headers)
    if (!anthropicBody.stream) {
      const anthropicRes = await internalRes.json() as Record<string, unknown>
      for (const [k, v] of Object.entries(withheldHeaders)) c.header(k, v)
      for (const [k, v] of Object.entries(copyCompactionHeaders(internalRes.headers))) c.header(k, v)
      return c.json(translateAnthropicToOpenAi(anthropicRes, completionId, model, created, {
        thinkingPassthrough: sdkFeatures.thinkingPassthrough
      }))
    }

    // Streaming: translate Anthropic SSE events to OpenAI SSE chunks
    const encoder = new TextEncoder()
    let internalReader: { cancel(reason?: unknown): Promise<void> } | undefined
    const readable = new ReadableStream({
      async start(controller) {
        const reader = internalRes.body?.getReader()
        if (!reader) { controller.close(); return }
        internalReader = reader

        const decoder = new TextDecoder()
        let buffer = ""
        let streamError: Error | null = null

        const streamOptions = rawBody.stream_options as { include_usage?: boolean } | undefined
        const includeUsage = streamOptions?.include_usage === true

        const translate = createSseTranslator({ completionId, model, created, thinkingPassthrough: sdkFeatures.thinkingPassthrough, includeUsage })

        // NOTE: Zed-specific. A turn that fails after message_start is closed
        // with a max_tokens message_delta followed by an error event. Zed ends
        // the turn at finish_reason "length" with "Output Limit Reached" and
        // never reads the error behind it, so a stalled upstream looked like a
        // truncated answer. The length finish waits for the next event: an
        // error replaces it, anything else releases it unchanged.
        let heldLengthFinish: Uint8Array | null = null
        const releaseHeldLengthFinish = () => {
          if (heldLengthFinish === null) return
          controller.enqueue(heldLengthFinish)
          heldLengthFinish = null
        }

        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break

            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split("\n")
            buffer = lines.pop() ?? ""

            for (const line of lines) {
              if (line.startsWith(":")) {
                controller.enqueue(encoder.encode(`${line}\n\n`))
                continue
              }
              if (!line.startsWith("data: ")) continue
              const dataStr = line.slice(6).trim()
              if (!dataStr) continue

              let event: Record<string, unknown>
              try { event = JSON.parse(dataStr) as Record<string, unknown> }
              catch { continue }
              if (typeof event.type !== "string") continue

              // Forward failures as OpenAI in-band errors; the translator
              // below has no error shape and would drop them, leaving only the
              // preceding max_tokens finish chunk.
              const errorChunk = translateAnthropicSseError(event)
              if (errorChunk) {
                heldLengthFinish = null
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(errorChunk)}\n\n`))
                continue
              }
              releaseHeldLengthFinish()

              const chunk = translate(event as unknown as AnthropicSseEvent)
              if (!chunk) continue
              const frame = encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
              const stopReason = event.type === "message_delta"
                ? (event.delta as { stop_reason?: unknown } | undefined)?.stop_reason
                : undefined
              if (isZed && stopReason === "max_tokens") heldLengthFinish = frame
              else controller.enqueue(frame)
            }
          }
        } catch (err) {
          streamError = err instanceof Error ? err : new Error(String(err))
        } finally {
          if (!streamError) {
            releaseHeldLengthFinish()
            const usageChunk = translate.buildUsageChunk()
            if (usageChunk) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(usageChunk)}\n\n`))
            }
            controller.enqueue(encoder.encode("data: [DONE]\n\n"))
          }
          controller.close()
        }
      },
      cancel(reason) {
        return internalReader?.cancel(reason)
      },
    })

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        ...withheldHeaders,
      },
    })
  }))

  // --- OpenAI Responses API endpoint (#475) ---
  // Serves the Codex CLI (>= 0.96), which dropped wire_api="chat" and speaks
  // only /v1/responses. Translates Responses <-> Anthropic and forwards
  // in-process to /v1/messages via app.fetch() (no network roundtrip),
  // reusing auth, model mapping, session handling, and the passthrough tool
  // loop — mirroring /v1/chat/completions. Tagged x-meridian-agent: codex so
  // the codex adapter is selected (forces passthrough; preset OFF).
  // See src/proxy/openaiResponses.ts for the translation logic.
  const handleResponsesClaude = (c: Context) => withTranslatedAdmission(c, "openai", async (owner, token) => {
    let parsed: unknown
    try {
      parsed = await c.req.json<unknown>()
    } catch (error) {
      if (owner.abortLink.controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        return cancelledResponse("openai")
      }
      if (!(error instanceof SyntaxError)) throw error
      return c.json(errorEnvelope("openai", "invalid_request_error", "Request body must be valid JSON"), 400)
    }
    const refused = admissionRefusal(owner, "openai")
    if (refused) return refused
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return c.json(errorEnvelope("openai", "invalid_request_error", "Request body must be a JSON object"), 400)
    }
    const rawBody = parsed as ResponsesRequest
    if (rawBody.input != null && typeof rawBody.input !== "string" && !Array.isArray(rawBody.input)) {
      return c.json(errorEnvelope("openai", "invalid_request_error", "input: Expected a string or an array"), 400)
    }
    if (rawBody.tools != null && !Array.isArray(rawBody.tools)) {
      return c.json(errorEnvelope("openai", "invalid_request_error", "tools: Expected an array"), 400)
    }
    const anthropicBody = translateResponsesToAnthropic(rawBody)

    if (!anthropicBody) {
      return c.json(
        { error: { type: "invalid_request_error", message: "input: Field required", code: null } },
        400
      )
    }
    if (!anthropicBody.model) {
      return c.json(
        { error: { type: "invalid_request_error", message: "model: Field required", code: null } },
        400
      )
    }

    const internalHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "x-meridian-agent": "codex",
    }
    // NOTE: agent-specific (Codex) — the thread this turn belongs to.
    // Forwarded as the codex adapter's session header so consecutive turns
    // resume the same SDK session: Claude's signed thinking then persists
    // across turns natively and the prompt cache stays warm (#655). A turn
    // from a spawned thread also declares its own concurrent flow, because a
    // subagent inherits its parent's `prompt_cache_key` — see
    // resolveCodexThreadIdentity for what each signal answers.
    const codexThread = resolveCodexThreadIdentity(rawBody, c.req.header("x-codex-turn-metadata"))
    if (codexThread.sessionKey) internalHeaders["x-codex-session"] = codexThread.sessionKey
    if (codexThread.requestSource) internalHeaders["x-meridian-source"] = codexThread.requestSource
    const xApiKey = c.req.header("x-api-key")
    if (xApiKey) internalHeaders["x-api-key"] = xApiKey
    const authz = c.req.header("authorization")
    if (authz) internalHeaders["authorization"] = authz
    const xProfile = c.req.header("x-meridian-profile")
    if (xProfile) internalHeaders["x-meridian-profile"] = xProfile
    const cacheTtlHeader = c.req.header(CACHE_TTL_HEADER)
    if (cacheTtlHeader) internalHeaders[CACHE_TTL_HEADER] = cacheTtlHeader

    const responsesFormat = (rawBody as { text?: { format?: { type?: unknown } | null } }).text?.format
    if (responsesFormat && typeof responsesFormat === "object" && responsesFormat.type !== "text") {
      internalHeaders[suppressProxyNotesHeader] = "1"
    }

    internalHeaders["x-meridian-internal-hop"] = internalHopToken
    internalHeaders[admissionTokenHeader] = token
    const internalReq = new Request("http://internal/v1/messages", {
      method: "POST",
      headers: internalHeaders,
      body: JSON.stringify(anthropicBody),
      signal: c.req.raw.signal,
    })
    const internalRes = await app.fetch(internalReq)

    if (!internalRes.ok) return relayInnerError(internalRes, "openai")

    const responseId = `resp_${randomUUID().replace(/-/g, "")}`
    const created = Math.floor(Date.now() / 1000)
    const model = (typeof rawBody.model === "string" && rawBody.model) ? rawBody.model : CANONICAL_SONNET_MODEL
    // Namespaced (MCP) and custom tools reach Claude under aliases; the same
    // table turns its calls back into Codex's `{namespace, name}` items.
    const toolAliases = buildResponsesToolAliases(rawBody.tools)
    const ctx = { responseId, model, created, reasoningRequested: reasoningRequested(rawBody), toolAliases }

    const withheldHeaders = copyWithheldHeaders(internalRes.headers)
    if (!anthropicBody.stream) {
      const anthropicRes = await internalRes.json() as Record<string, unknown>
      for (const [k, v] of Object.entries(withheldHeaders)) c.header(k, v)
      for (const [k, v] of Object.entries(copyCompactionHeaders(internalRes.headers))) c.header(k, v)
      return c.json(translateAnthropicToResponses(anthropicRes, ctx))
    }

    // Streaming: translate Anthropic SSE → Responses SSE.
    const encoder = new TextEncoder()
    let internalReader: { cancel(reason?: unknown): Promise<void> } | undefined
    const readable = new ReadableStream({
      async start(controller) {
        const reader = internalRes.body?.getReader()
        if (!reader) { controller.close(); return }
        internalReader = reader

        const decoder = new TextDecoder()
        let buffer = ""
        const translate = createResponsesSseTranslator(ctx)

        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split("\n")
            buffer = lines.pop() ?? ""
            for (const line of lines) {
              if (line.startsWith(":")) {
                controller.enqueue(encoder.encode(`${line}\n\n`))
                continue
              }
              if (!line.startsWith("data: ")) continue
              const dataStr = line.slice(6).trim()
              if (!dataStr) continue
              let event: Record<string, unknown>
              try { event = JSON.parse(dataStr) as Record<string, unknown> }
              catch { continue }
              if (typeof event.type !== "string") continue
              for (const emission of translate(event as unknown as ResponsesAnthropicSseEvent)) {
                controller.enqueue(encoder.encode(`event: ${emission.event}\ndata: ${JSON.stringify(emission.data)}\n\n`))
              }
            }
          }
        } catch (err) {
          // Emit a Responses-shaped failure so Codex doesn't hang.
          const message = err instanceof Error ? err.message : String(err)
          controller.enqueue(encoder.encode(
            `event: response.failed\ndata: ${JSON.stringify({ response: { id: responseId, status: "failed", error: { message } } })}\n\n`
          ))
        } finally {
          controller.close()
        }
      },
      cancel(reason) {
        return internalReader?.cancel(reason)
      },
    })

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        ...withheldHeaders,
      },
    })
  })
  app.post("/v1/responses", (c) => dispatchUpstream(c, "responses", "/v1/responses"))
  app.post("/v1/images/generations", (c) => dispatchUpstream(c, "image_generations", "/v1/images/generations"))
  app.post("/v1/images/edits", (c) => dispatchUpstream(c, "image_edits", "/v1/images/edits"))

  // --- Model Discovery ---
  // Returns available Claude models in OpenAI-compatible format, followed by
  // the ChatGPT models the backend's catalog offers when the gateway is on.
  // Only legacy Opus 4.6 uses subscription-tier eligibility for its 1M window.
  // Opus 4.7+ and Fable have native 1M windows. The legacy tier check is shared
  // with models.ts (subscriptionIncludesExtendedContext) — an "=== max"
  // comparison here used to advertise 200k to Team accounts that Meridian was
  // already routing to opus[1m] (#826).
  app.get("/v1/models", async (c) => {
    const profile = resolveProfile(finalConfig.profiles, finalConfig.defaultProfile)
    const profileEnvOverrides = Object.keys(profile.env).length > 0 ? profile.env : undefined
    const authStatus = await getInstanceAuthStatus(
      profile.id !== "default" ? profile.id : undefined,
      profileEnvOverrides,
    )
    const extendedContext = subscriptionIncludesExtendedContext(authStatus?.subscriptionType)
    const disable1mContext = (profile.env.CLAUDE_CODE_DISABLE_1M_CONTEXT ?? process.env.CLAUDE_CODE_DISABLE_1M_CONTEXT) === "1"
    const chatGptModels = chatGptModelList(await chatGptOfferedModels(), Math.floor(Date.now() / 1000))
    return c.json({ object: "list", data: [...buildModelList(extendedContext, undefined, disable1mContext), ...chatGptModels] })
  })

  app.post("/v1/usage/quota/reset", async (c) => {
    if (!isSameOriginRequest(c.req.raw)) {
      return c.json({ code: "forbidden_origin", error: "Cross-origin reset requests are not allowed" }, 403)
    }
    let input: unknown
    try {
      input = await c.req.json()
    } catch {
      return c.json({ code: "invalid_request", error: "Invalid JSON request body" }, 400)
    }
    const parsed = quotaResetBody.safeParse(input)
    if (!parsed.success) {
      return c.json({ code: "invalid_request", error: "Explicit profile, grantId and requestId are required" }, 400)
    }
    const body = parsed.data
    const profiles = getEffectiveProfiles(finalConfig.profiles)
    const profile = profiles.find(p => p.id === body.profile)
    const singleAccount = profiles.length === 0 && body.profile === "default"
    if (!profile && !singleAccount) {
      return c.json({ code: "profile_not_found", error: "Profile not found" }, 404)
    }
    const resolved = profile ? resolveProfile([profile], profile.id, profile.id) : undefined
    if (resolved && resolved.type !== "claude-max") {
      return c.json({ code: "not_oauth", error: "Profile does not use Claude OAuth" }, 400)
    }
    const attempt = await redeemOAuthQuotaResetOnce(body, {
      profileId: singleAccount ? undefined : body.profile,
      claudeConfigDir: resolved?.env.CLAUDE_CONFIG_DIR,
      store: resolved ? credentialStoreForProfile(resolved) : undefined,
    })
    if (attempt.kind === "in_progress") {
      return c.json({ code: "reset_in_progress", error: "Another reset for this profile is still in progress", indeterminate: false }, 409)
    }
    if (attempt.kind === "request_id_conflict") {
      return c.json({ code: "request_id_conflict", error: "This requestId was already used with a different grantId", indeterminate: false }, 409)
    }
    const { result, replayed } = attempt
    if (!result.ok) {
      return c.json({ code: result.code, error: result.message, indeterminate: result.indeterminate, replayed }, result.status)
    }
    if (!replayed && result.outcome.result === "reset") clearResetProfileHealth(body.profile, result.outcome.cleared)
    return c.json({ ...body, ...result.outcome, replayed })
  })

  // --- Subscription Quota ---
  // Returns the most recent SDK-reported quota state for the Claude Max
  // subscription, broken down by rate-limit bucket (five_hour, seven_day,
  // seven_day_opus, seven_day_sonnet, overage).
  //
  // Source: `rate_limit_event` events emitted by `@anthropic-ai/claude-agent-sdk`'s
  // `query()` stream. We snapshot them as they arrive and serve the cache here.
  // The `utilization` field is a 0..1 fraction directly from Anthropic; `resetsAt`
  // is an epoch-ms timestamp.
  //
  // Returns 200 with `buckets: []` if no events have been observed yet (first
  // call after proxy restart).
  app.get("/v1/usage/quota", async (c) => {
    // Two data sources, merged:
    //   - OAuth usage API (continuous % via Anthropic's private endpoint,
    //     profile-scoped — reads credentials from the active profile's
    //     CLAUDE_CONFIG_DIR so multi-account setups don't cross-contaminate).
    //   - SDK rate_limit_event store (overage info, threshold-gated %).
    //
    // Strategy: build a bucket per known type. OAuth-sourced fields
    // (`utilization`, `resetsAt`) win when present — they're always
    // populated. SDK fields fill in overage details and any bucket types
    // OAuth doesn't expose.

    // Determine which profile we're querying:
    //   1. Explicit ?profile=<id> query param
    //   2. Active profile (set via UI / POST /profiles/active)
    //   3. First configured profile
    //   4. Default OAuth account (no claudeConfigDir override)
    const requestedProfile = c.req.query("profile")
    const profilesList = getEffectiveProfiles(finalConfig.profiles)
    const targetProfileId = requestedProfile
      || resolveActiveProfileId(profilesList.map(p => p.id))
      || finalConfig.defaultProfile
      || profilesList[0]?.id
      || null
    const targetProfile = targetProfileId ? profilesList.find(p => p.id === targetProfileId) : undefined
    const resolvedTarget = targetProfile ? resolveProfile([targetProfile], targetProfile.id, targetProfile.id) : undefined

    // Filter out the internal "default" bucket — it's a Meridian-side
    // fallback for SDK events missing `rateLimitType`, not a real Anthropic
    // bucket that consumers can render.
    // Entries are read for the resolved target profile only — a multi-account
    // setup must never render one account's SDK buckets under another's
    // identity.
    const oauth = (resolvedTarget?.type === "claude-max"
      || (profilesList.length === 0 && (!targetProfileId || targetProfileId === "default")))
      ? await fetchOAuthUsage({
        profileId: targetProfileId ?? undefined,
        claudeConfigDir: resolvedTarget?.env.CLAUDE_CONFIG_DIR,
        onFreshSnapshot: (snapshot, observedAt) => reconcileQuotaUsage(targetProfileId ?? "default", snapshot, observedAt),
      })
      : null

    // Read SDK entries after the OAuth fetch so a stale rejection lifted by
    // this fresh reading does not render as rejected in the same response.
    const sdkEntries = rateLimitStore.getAll(targetProfileId ?? "default")
      .filter(entry => entry.rateLimitType !== undefined)

    type Bucket = {
      type: string
      status: "allowed" | "allowed_warning" | "rejected"
      utilization: number | null
      resetsAt: number | null
      isUsingOverage: boolean
      overageStatus: string | null
      overageResetsAt: number | null
      overageDisabledReason: string | null
      surpassedThreshold: number | null
      observedAt: number
    }

    const byType = new Map<string, Bucket>()

    // Seed with SDK-sourced buckets (provides overage details).
    for (const entry of sdkEntries) {
      const type = entry.rateLimitType as string
      byType.set(type, {
        type,
        status: entry.status,
        utilization: entry.utilization ?? null,
        resetsAt: entry.resetsAt ?? null,
        isUsingOverage: entry.isUsingOverage ?? false,
        overageStatus: entry.overageStatus ?? null,
        overageResetsAt: entry.overageResetsAt ?? null,
        overageDisabledReason: entry.overageDisabledReason ?? null,
        surpassedThreshold: entry.surpassedThreshold ?? null,
        observedAt: entry.observedAt,
      })
    }

    // Overlay OAuth-sourced buckets — these always have current % when
    // available. Keep SDK overage fields if we already have them.
    if (oauth) {
      for (const w of oauth.windows) {
        const existing = byType.get(w.type)
        const status: Bucket["status"] =
          (w.utilization ?? 0) >= 1 ? "rejected" :
          (w.utilization ?? 0) >= 0.8 ? "allowed_warning" :
          "allowed"
        byType.set(w.type, {
          type: w.type,
          status: existing?.status === "rejected" ? "rejected" : status,
          utilization: w.utilization ?? existing?.utilization ?? null,
          resetsAt: w.resetsAt ?? existing?.resetsAt ?? null,
          isUsingOverage: existing?.isUsingOverage ?? false,
          overageStatus: existing?.overageStatus ?? null,
          overageResetsAt: existing?.overageResetsAt ?? null,
          overageDisabledReason: existing?.overageDisabledReason ?? null,
          surpassedThreshold: existing?.surpassedThreshold ?? null,
          observedAt: oauth.fetchedAt,
        })
      }
    }

    return c.json({
      profile: targetProfileId ?? null,
      buckets: Array.from(byType.values()),
      extraUsage: oauth?.extraUsage ?? null,
      sources: {
        oauth: oauth ? { fetchedAt: oauth.fetchedAt } : null,
        sdk: { entryCount: sdkEntries.length },
      },
      asOf: Date.now(),
    })
  })

  // All-profiles aggregate — returns OAuth usage for every configured profile
  // in parallel, each with its own per-profile cache. Used by the Meridian
  // settings UI to render a multi-account usage panel.
  //
  // Pylon and other single-profile clients should keep using `/v1/usage/quota`
  // (which returns only the active profile's data).
  //
  // Each profile entry includes the same shape as `/v1/usage/quota`'s top
  // level (windows + extraUsage), or an `error` when the fetch failed for that
  // profile: `"no_token" | "upstream_error" | "not_oauth" | "rate_limited"`.
  //
  // Only `no_token` asks anything of the operator (`claude login`). The other
  // two are transient and want waiting, not action: `rate_limited` is a 429
  // with no last-good snapshot left to serve, and `upstream_error` covers 5xx
  // and a refusal to refresh (which a read-only instance does BY DESIGN, so
  // reporting it as a missing login would be actively wrong).
  //
  // The reason is threaded out of the fetch rather than inferred here — a null
  // snapshot alone can't tell these apart, which is exactly how every failure
  // came to be labelled `no_token`. Older consumers that only switch on
  // `no_token` fall through to their default branch, which is why these are new
  // values rather than reuses.
  //
  // When the check that just ran produced nothing, `windows`/`extraUsage` are
  // the last successful reading rather than empty, marked `stale: true` with
  // `fetchedAt` saying when it was taken, and `failure` saying why the newer
  // check didn't land and how many have failed in a row. `error` keeps its old
  // meaning exactly — set when there was nothing fresh AND no recent-enough
  // reading to stand in — so a consumer ignoring the new fields is unaffected.
  app.get("/v1/usage/quota/all", async (c) => {
    const profilesList = getEffectiveProfiles(finalConfig.profiles)
    const activeId = resolveActiveProfileId(profilesList.map(p => p.id)) || finalConfig.defaultProfile || profilesList[0]?.id || null
    const chatGptEntries = async () => {
      if (!chatGptProfiles) return []
      const pending = refreshChatGptUsage()
      if (pending) await Promise.race([pending, new Promise(resolve => setTimeout(resolve, CHATGPT_QUOTA_WAIT_MS))])
      return chatGptProfiles.quotaEntries()
    }

    if (profilesList.length === 0) {
      // Single-account mode — just return the default OAuth account's data.
      // Beside ChatGPT seats, a `default` that has never produced a reading is
      // not an account at all (a ChatGPT-only instance has none), so it is
      // left out - whatever its error says, since a usage cooldown turns the
      // missing token into `rate_limited`.
      const [defaultUsage, chatgpt] = await Promise.all([
        fetchOAuthUsageResult({
          onFreshSnapshot: (snapshot, observedAt) => reconcileQuotaUsage("default", snapshot, observedAt),
        }),
        chatGptEntries(),
      ])
      const claude = chatGptProfiles && !defaultUsage.snapshot && !defaultUsage.lastGood ? [] : [{
        id: "default",
        isActive: true,
        ...toUsageEntry(defaultUsage),
        spent: spentProfiles.get("default") ?? null,
      }]
      return c.json({
        profiles: [...claude, ...chatgpt],
        ...activeProfileFields(claude.length > 0 ? "default" : null, "default"),
        asOf: Date.now(),
      })
    }

    const chatgptPending = chatGptEntries()
    const results = await Promise.all(profilesList.map(async (p) => {
      // Resolve inferred token profiles before consulting any on-disk OAuth account.
      const resolved = resolveProfile([p], p.id, p.id)
      const type = resolved.type
      if (type !== "claude-max") {
        return {
          id: p.id,
          isActive: p.id === activeId,
          type,
          windows: [],
          extraUsage: null,
          bankedResets: null,
          fetchedAt: null,
          stale: false,
          error: "not_oauth" as const,
          failure: null,
          spent: spentProfiles.get(p.id) ?? null,
        }
      }
      return {
        id: p.id,
        isActive: p.id === activeId,
        type,
        ...toUsageEntry(await fetchOAuthUsageResult({
          profileId: p.id,
          claudeConfigDir: resolved.env.CLAUDE_CONFIG_DIR,
          onFreshSnapshot: (snapshot, observedAt) => reconcileQuotaUsage(p.id, snapshot, observedAt),
        })),
        // Separate from `windows` on purpose: those are what we last READ, this
        // is what the API is doing right now. An account can be refusing while
        // its last read still says 67%, so one must never overwrite the other.
        spent: spentProfiles.get(p.id) ?? null,
      }
    }))

    return c.json({
      profiles: [...results, ...await chatgptPending],
      ...activeProfileFields(activeId, activeId),
      asOf: Date.now(),
    })
  })

  // Returns the last observed token usage for a session, looked up by the Claude
  // session ID that was returned in a prior /v1/messages response body.
  app.get("/v1/sessions/:claudeSessionId/context-usage", (c) => {
    const claudeSessionId = c.req.param("claudeSessionId")
    const session = getSessionByClaudeId(claudeSessionId)
    if (!session) {
      return c.json({ error: "Session not found" }, 404)
    }
    if (!session.contextUsage) {
      return c.json({ error: "No usage data available for this session" }, 404)
    }
    return c.json({ session_id: claudeSessionId, context_usage: normalizeContextUsage(session.contextUsage) })
  })

  // --- Session Recovery ---
  // Returns recovery information for a session, including CLI commands and file paths
  // to locate the conversation if context was lost due to compaction/restart bugs.
  app.get("/v1/sessions/recover", (c) => {
    const sessions = listStoredSessions()
    if (sessions.length === 0) {
      return c.json({ error: "No sessions found in store" }, 404)
    }
    return c.json({
      sessions: sessions.map(s => ({
        key: s.key,
        claudeSessionId: s.claudeSessionId,
        previousClaudeSessionId: s.previousClaudeSessionId,
        createdAt: new Date(s.createdAt).toISOString(),
        lastUsedAt: new Date(s.lastUsedAt).toISOString(),
        messageCount: s.messageCount,
        recoverCommand: `claude --resume ${s.claudeSessionId}`,
        ...(s.previousClaudeSessionId ? {
          recoverPreviousCommand: `claude --resume ${s.previousClaudeSessionId}`,
        } : {}),
      })),
    })
  })

  app.get("/v1/sessions/:key/recover", (c) => {
    const key = c.req.param("key")
    const recovery = lookupSessionRecovery(key)
    if (!recovery) {
      return c.json({ error: "Session not found", key }, 404)
    }
    return c.json({
      key,
      claudeSessionId: recovery.claudeSessionId,
      previousClaudeSessionId: recovery.previousClaudeSessionId,
      createdAt: new Date(recovery.createdAt).toISOString(),
      lastUsedAt: new Date(recovery.lastUsedAt).toISOString(),
      messageCount: recovery.messageCount,
      recoverCommand: `claude --resume ${recovery.claudeSessionId}`,
      ...(recovery.previousClaudeSessionId ? {
        recoverPreviousCommand: `claude --resume ${recovery.previousClaudeSessionId}`,
        note: "Previous session was replaced — if your current session has lost context, try the previous session ID.",
      } : {}),
    })
  })

  // --- Claude Design MCP Proxy (#543) ---
  // All logic lives in ./design; these routes only wire HTTP.
  const designTokenStore = createFileDesignTokenStore()
  const designLogin = createDesignLogin({ store: designTokenStore })

  app.get("/design-login", (c) => c.json(designLogin.start()))

  app.post("/design-login", async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ type: "error", error: { type: "invalid_request", message: "Request body must be JSON with a 'code' field." } }, 400)
    }
    const result = await designLogin.exchange(body)
    if (result.status === 200) plog(`[PROXY] Design token stored via /design-login`)
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { "content-type": "application/json" },
    })
  })

  // GET requests to the design MCP are SSE streams for server-initiated
  // events. Anthropic's Design API pushes nothing over them, so proxying the
  // GET upstream leaves the MCP client hanging with zero bytes. Serve a
  // lightweight local keep-alive stream instead.
  app.get("/v1/design/*", (c) => {
    c.status(200)
    c.header("content-type", "text/event-stream")
    c.header("cache-control", "no-cache")
    return stream(c, async (s) => {
      while (!s.aborted) {
        await s.write(": keepalive\n\n")
        await s.sleep(15_000)
      }
    })
  })

  // POST requests proxy the MCP JSON-RPC to Anthropic's Design API with
  // auth resolved by the design module (design token first, then profile
  // credentials).
  app.post("/v1/design/*", async (c) => {
    const unknownPin = unknownPinnedProfile(
      c.req.header("x-meridian-profile"),
      getEffectiveProfiles(finalConfig.profiles),
    )
    if (unknownPin !== undefined) return unknownProfileResponse(unknownPin)
    const profile = resolveProfile(
      finalConfig.profiles,
      finalConfig.defaultProfile,
      c.req.header("x-meridian-profile") || undefined
    )
    const url = new URL(c.req.url)
    const upstreamUrl = `${DESIGN_UPSTREAM_ORIGIN}${url.pathname}${url.search}`

    const designToken = await getDesignAccessToken({ store: designTokenStore })
    const authHeaders = await resolveDesignAuthHeaders({
      designToken,
      profile,
      credentialStore: credentialStoreForProfile(profile),
      ensureFresh: ensureFreshToken,
    })

    const body = await c.req.arrayBuffer()
    const forwardHeaders = buildDesignForwardHeaders((name) => c.req.header(name), authHeaders)

    let upstreamRes: Response
    try {
      upstreamRes = await fetch(upstreamUrl, { method: "POST", headers: forwardHeaders, body })
    } catch (err) {
      return c.json(
        { type: "error", error: { type: "upstream_error", message: err instanceof Error ? err.message : String(err) } },
        502
      )
    }

    if (isDesignAuthFailure(upstreamRes.status)) {
      return c.json(
        { type: "error", error: { type: "auth_error", message: "Unauthorized. Run /design-login to authorize Claude Design (adds user:design:read/write scopes)." } },
        401
      )
    }

    plog(`[PROXY] DESIGN upstream=${upstreamRes.status}`)
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: filterUpstreamResponseHeaders(upstreamRes.headers.entries()),
    })
  })

  // Catch-all: log unhandled requests
  app.all("*", (c) => {
    plog(`[PROXY] UNHANDLED ${c.req.method} ${c.req.url}`)
    return c.json({ error: { type: "not_found", message: `Endpoint not supported: ${c.req.method} ${new URL(c.req.url).pathname}` } }, 404)
  })

  async function initPluginsAsync(): Promise<void> {
    try {
      loadedPlugins = await loadPlugins(pluginDir, pluginConfigPath)
      pluginTransforms = getActiveTransforms(loadedPlugins)
      trackPlugins(loadedPlugins, [pluginDir])
      if (loadedPlugins.length > 0) {
        const active = loadedPlugins.filter(p => p.status === "active").length
        const disabled = loadedPlugins.filter(p => p.status === "disabled").length
        const errored = loadedPlugins.filter(p => p.status === "error").length
        plog(`[PROXY] Plugins loaded: ${active} active, ${disabled} disabled, ${errored} errors`)
      }
    } catch (err) {
      plog(`[PROXY] Plugin loading failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const bookkeepingHandle = retainProxyBookkeeping()
  const getInFlightCount = () => inFlightRequests + cacheKeepalive.inFlight + pendingControlOperations + pendingProviderRequests + (antigravity?.getInFlightCount?.() ?? 0)
  const beginDrain = () => {
    if (draining) return
    draining = true
    shutdownAdmission.abort(new Error("Proxy shutdown started"))
    // Held requests leave admission with 503; they remain owned through finally.
    admissionHold.end("shutdown")
    cacheKeepalive.stop()
    void turnFenceRecovery.close()
    antigravity?.beginDrain?.()
    chatGptLoginClosed = chatGptLogin?.close()
  }
  const benchedRefreshLastAttempt = new Map<string, number>()
  let benchedRefreshRunning = false
  let benchedRefreshStopped = false
  let backendClosePromise: Promise<void> | undefined
  const proxyServer: ProxyServer = {
    app,
    config: finalConfig,
    initPlugins: initPluginsAsync,
    closeBackend: () => {
      if (backendClosePromise) return backendClosePromise
      benchedRefreshStopped = true
      beginDrain()
      backendClosePromise = (async () => {
        const results = await Promise.allSettled([
          executableProbeOwner.close(), authOwner.close(), antigravity?.closeBackend?.(),
          waitForShutdownIdle(() => getInFlightCount() > 0),
        ])
        await turnFenceRecovery.close()
        // Failed child cleanup is not permission to release its native owner.
        const failures = results.filter(result => result.status === "rejected")
        if (failures.length) throw new AggregateError(failures.map(result => result.reason), "Backend cleanup failed; ownership retained")
        // Embedders and failed startup join work already owned here. They do
        // not start fresh transcript deletions merely by closing the backend.
        if (sessionGcRunning) await sessionGcRunning
        await sessionDeletionOwner.join()
        if (bookkeepingHandle) await closeProxyBookkeepingWhenSettled(bookkeepingHandle)
      })()
      return backendClosePromise
    },
    beginDrain,
    forceAbortInFlight: () => {
      antigravity?.forceAbortInFlight?.()
      durableWritesRevoked = true
      // Label every request's cause registry BEFORE aborting: shutdown is
      // the producer, and the diagnostic must not read unknown_abort.
      for (const label of activeShutdownLabels.values()) label()
      for (const controller of activeRequestAborts) {
        controller.abort(new Error("Proxy shutdown grace period elapsed"))
      }
    },
    getInFlightCount,
    sweepSessionGc,
    tickCacheKeepalive: () => cacheKeepalive.tick(),
    ...(chatGptSource ? { chatGpt: {
      mode: chatGptSource.mode,
      accounts: () => chatGptSource.seats().length,
      isServing: () => chatGptSource.isServing(),
      acquire: () => chatGptSource.acquire(),
      release: () => chatGptSource.release(),
      renewDue: async () => {
        const pass = await chatGptSource.renewDue?.()
        if (pass?.outcome?.status !== "refreshed") return false
        chatGptUsageAt = 0
        return true
      },
      settle: async () => {
        await Promise.allSettled([chatGptLoginClosed, chatGptSource.settle?.()])
      },
    } } : {}),
  }
  const benchedQuotaRefresh = {
    async tick(): Promise<void> {
      if (benchedRefreshRunning || benchedRefreshStopped) return
      if (isCredentialsReadOnly() || isFollowEnabled()) return
      if (!isPoolRouting(getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing")))) return
      const now = Date.now()
      const eligible = eligibleBenchedRefreshIds(
        priorityExhaustion,
        now,
        BENCHED_USAGE_REFRESH_INTERVAL_MS,
        benchedRefreshLastAttempt,
      )
      if (eligible.length === 0) {
        const liveIds = new Set([
          ...priorityExhaustion.detailSnapshot().map(entry => entry.id),
          ...priorityExhaustion.modelDetailSnapshot().map(entry => entry.id),
        ])
        for (const id of benchedRefreshLastAttempt.keys()) {
          if (!liveIds.has(id)) benchedRefreshLastAttempt.delete(id)
        }
        return
      }
      benchedRefreshRunning = true
      try {
        const profiles = getEffectiveProfiles(finalConfig.profiles)
        for (const profileId of eligible) {
          if (benchedRefreshStopped || isCredentialsReadOnly() || isFollowEnabled()) break
          const target = profiles.find(p => p.id === profileId)
          const resolved = target ? resolveProfile([target], target.id, target.id) : undefined
          if (resolved && resolved.type !== "claude-max") continue
          if (!resolved && profiles.length > 0) continue
          benchedRefreshLastAttempt.set(profileId, Date.now())
          await fetchOAuthUsage({
            profileId: profiles.length === 0 && profileId === "default" ? undefined : profileId,
            claudeConfigDir: resolved?.env.CLAUDE_CONFIG_DIR,
            ttlMs: BENCHED_USAGE_REFRESH_INTERVAL_MS,
            onFreshSnapshot: (snapshot, observedAt) => {
              if (!benchedRefreshStopped) reconcileQuotaUsage(profileId, snapshot, observedAt)
            },
          })
        }
      } finally {
        benchedRefreshRunning = false
      }
    },
    stop(): void {
      benchedRefreshStopped = true
    },
  }

  idleTranscriptSweeps.set(proxyServer, transcriptSweep)
  benchedQuotaRefreshers.set(proxyServer, benchedQuotaRefresh)
  return proxyServer
}

/**
 * Install process-level handlers that log and swallow uncaught exceptions
 * and unhandled promise rejections instead of crashing the host process.
 *
 * Idempotent: safe to call multiple times; only the first invocation attaches
 * listeners. Exported so library consumers can opt in explicitly without
 * having to set `installProcessErrorHandlers: true` in `startProxyServer`.
 */
let processErrorHandlersInstalled = false
export function installProxyProcessErrorHandlers(): void {
  if (processErrorHandlersInstalled) return
  processErrorHandlersInstalled = true
  // Prevent SDK subprocess crashes (and downstream socket EPIPE / ECONNRESET
  // from aborted streaming responses) from killing the proxy. Mirrors the
  // long-standing behavior of `bin/cli.ts`; lifted here so library consumers
  // (e.g. era-code's in-process startProxyServer) get the same safety net.
  process.on("uncaughtException", (err) => {
    console.error(`[PROXY] Uncaught exception (recovered): ${err.message}`)
  })
  process.on("unhandledRejection", (reason) => {
    console.error(`[PROXY] Unhandled rejection (recovered): ${reason instanceof Error ? reason.message : reason}`)
  })
}

export async function startProxyServer(config: Partial<ProxyConfig> = {}): Promise<ProxyInstance> {
  // OAuth returns to localhost, whose cookies are shared by unrelated local
  // apps. A real browser's 16 KiB cookie jar exceeded Node's default ingress
  // limit before /callback could run. Keep a finite 32 KiB header budget.
  const serverOptions = { maxHeaderSize: 32 * 1024 }
  const selectedConfig = resolveBackendConfig(config)
  if (selectedConfig.backend === "antigravity") {
    const backend = createAntigravityServer(selectedConfig)
    await backend.initPlugins?.()
    if (selectedConfig.installProcessErrorHandlers) {
      installErrorReporter({ version: selectedConfig.version })
      installProxyProcessErrorHandlers()
    }
    const server = serve({ fetch: backend.app.fetch, port: selectedConfig.port, hostname: selectedConfig.host, serverOptions, overrideGlobalObjects: false }, info => {
      if (!selectedConfig.silent) console.log(`Meridian Antigravity backend: http://${selectedConfig.host}:${info.port}`)
    }) as Server
    const tracker = trackServerConnections(server)
    server.once("error", () => { void backend.closeBackend().catch(error => console.error("[antigravity] Shutdown failed:", error)) })
    server.keepAliveTimeout = selectedConfig.idleTimeoutSeconds * 1000
    let closing: Promise<void> | undefined
    return { server, config: selectedConfig, close() {
      closing ??= (async () => {
        backend.beginDrain?.()
        try { await backend.closeBackend() }
        finally {
          try { await closeServerWithGracePeriod(server, { graceMs: 1000, getInFlightCount: () => 0, forceCloseConnections: () => tracker.forceCloseAll() }) }
          finally { tracker.dispose() }
        }
      })()
      return closing
    } }
  }
  // Refuse to bind a port we cannot serve from (#906). Without a boot identity
  // every session-store write throws, so every request that touches a session
  // returns a 500 — a total, non-transient failure. Binding anyway is what let
  // a container missing /etc/machine-id report healthy to Docker for three days
  // while serving nothing.
  //
  // The escape hatch exists so a false negative in the probe cannot brick an
  // install: with it set the process starts, and /health still reports
  // unhealthy, which is the honest combination.
  // Retried before refusing. On Linux the identity is read from files and is
  // deterministic, but darwin and win32 derive it from a SUBPROCESS that can
  // transiently time out — the Windows probe has a 10s budget, and a 10265ms
  // expiry on a contended CI runner is exactly the shape recorded against
  // #917/#933. Refusing to start on a transient probe timeout would turn a slow
  // host into a dead one, so give it a few attempts first. `getLocalBootIdentity`
  // caches only successes, so each attempt genuinely re-probes.
  let bootIdentity = describeLocalBootIdentity()
  for (let attempt = 1; !bootIdentity.available && attempt <= 3; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250 * attempt))
    bootIdentity = describeLocalBootIdentity()
    if (bootIdentity.available) {
      console.error(`[PROXY] Boot identity captured on attempt ${attempt + 1} (the first probe failed).`)
    }
  }
  if (!bootIdentity.available && !envBool("ALLOW_MISSING_BOOT_IDENTITY")) {
    throw new Error(
      "[PROXY] Refusing to start: cannot capture a process incarnation on this host, "
      + "so no request that touches a session could be served.\n"
      + `  platform: ${bootIdentity.platform}\n`
      + `  cause: ${bootIdentity.hint}\n`
      + "  Set MERIDIAN_ALLOW_MISSING_BOOT_IDENTITY=1 to start anyway (requests will still fail).",
    )
  }
  if (!bootIdentity.available) {
    console.error(
      "[PROXY] Starting WITHOUT a boot identity because MERIDIAN_ALLOW_MISSING_BOOT_IDENTITY is set. "
      + `Requests that touch a session will fail with 500. Cause: ${bootIdentity.hint}`,
    )
  }
  logCredentialsModeBanner()
  // Resolved now, not on the first turn, so the startup line and /health name it.
  await resolveClaudeExecutableAsync()
  const startupBookkeeping = await initializeProxyBookkeepingRuntime()
  const authOwner = createAuthStatusOwner()
  const getInstanceAuthStatus = (profileId?: string, envOverrides?: Record<string, string>) =>
    authOwner.run(() => getClaudeAuthStatusAsync(profileId, envOverrides))
  let proxy: ProxyServer | undefined
  try {
    proxy = createProxyServerWithAuthOwner(config, authOwner)
    await proxy.initPlugins?.()
    // Acquire the ChatGPT refresh lease before the owned listener starts.
    await proxy.chatGpt?.acquire()
  } catch (error) {
    try { await proxy?.closeBackend?.() }
    finally {
      try {
        await proxy?.chatGpt?.settle()
        proxy?.chatGpt?.release()
      } finally { startupBookkeeping?.close() }
    }
    throw error
  }
  startupBookkeeping?.close()
  const {
    app,
    config: finalConfig,
    initPlugins,
    beginDrain,
    forceAbortInFlight,
    getInFlightCount,
    sweepSessionGc,
    tickCacheKeepalive,
    closeBackend,
    chatGpt,
  } = proxy
  const transcriptSweep = idleTranscriptSweeps.get(proxy)

  // Only the owned HTTP-server lifecycle starts a periodic sweep. Embedders
  // using createProxyServer().app still sweep opportunistically after managed
  // commits without accumulating hidden timers they cannot close.
  const sessionGcIntervalMs = Math.max(0, envInt("SESSION_GC_INTERVAL_MS", 60_000))
  const sessionGcInterval = sweepSessionGc && sessionGcIntervalMs > 0
    ? setInterval(() => { void sweepSessionGc() }, sessionGcIntervalMs)
    : undefined
  sessionGcInterval?.unref?.()
  if (sweepSessionGc) void sweepSessionGc()
  transcriptSweep?.start()

  // Same ownership rule as the GC sweep: only the owned server runs the timer.
  // The tick only compares timestamps (and returns at once with nothing
  // tracked), so a short period costs little and starts each beat within
  // seconds of when it is due.
  const cacheKeepaliveInterval = tickCacheKeepalive
    ? setInterval(tickCacheKeepalive, 10_000)
    : undefined
  cacheKeepaliveInterval?.unref?.()

  // Cached, once a day, never on the request path, and only when the
  // checkForUpdates setting is on. The banner below reports build-source drift
  // synchronously; this callback reports version drift whenever it resolves.
  void beginUpdateCheck(finalConfig)

  if (finalConfig.installProcessErrorHandlers) {
    // Opt-in (a configured DSN) and idempotent: the CLI installs it earlier so
    // a startup failure is reported too; an embedder that asks Meridian to own
    // the process error handlers gets it here.
    installErrorReporter({ version: finalConfig.version })
    installProxyProcessErrorHandlers()
  }

  const onListening = (port: number): void => {
    // Armed here, not before serve(), because the self-follow guard needs the
    // port actually bound — the configured one may be 0.
    startFollowPolling({ host: finalConfig.host, port })
    startFollowUsagePolling()
    logFollowBanner(getRoutingMode(process.env.MERIDIAN_ROUTING ?? getSetting("routing")))
    if (!finalConfig.silent) {
      console.log(`Meridian running at http://${finalConfig.host}:${port}`)
      console.log(`Telemetry dashboard: http://${finalConfig.host}:${port}/telemetry`)
      const pins = resolveSdkModelDefaults()
      console.log(`Model pins: fable=${pins.ANTHROPIC_DEFAULT_FABLE_MODEL} opus=${pins.ANTHROPIC_DEFAULT_OPUS_MODEL} sonnet=${pins.ANTHROPIC_DEFAULT_SONNET_MODEL} haiku=${pins.ANTHROPIC_DEFAULT_HAIKU_MODEL}`)
      console.log(chatGpt
        ? `GPT models: chatgpt (${chatGpt.mode}, ${chatGpt.accounts()} account(s), ${chatGpt.isServing() ? "serving" : "NOT serving"})`
        : "GPT models: claude (no ChatGPT credential source)")
      // Surface the resolved Claude executable + which step picked it.
      // When users hit "wrong claude got picked" failure modes (e.g. a
      // bun-shimmed `claude` on PATH, see #478), this single line is what
      // turns a 30-message debugging thread into a one-look diagnosis.
      const claudeInfo = getResolvedClaudeExecutableInfo()
      if (claudeInfo) {
        console.log(`Claude executable: ${claudeInfo.path} (resolved via ${claudeInfo.source})`)
      }
      // A build that did not come from npm reports the tree's last released
      // version, which is indistinguishable from the real thing. Say so once,
      // at startup, rather than letting the version string imply otherwise.
      const buildDrift = describeBuildDrift(buildRuntime.info(finalConfig.version ?? "unknown", getLatestVersion()))
      if (buildDrift) console.log(`Build: ${buildDrift}`)
      const cancelWarning = runtimeCancelWarning()
      if (cancelWarning) console.warn(cancelWarning)
      console.log(`\nPoint any Anthropic-compatible tool at this endpoint:`)
      console.log(`  ANTHROPIC_API_KEY=x ANTHROPIC_BASE_URL=http://${finalConfig.host}:${port}`)
    }
  }

  // systemd socket activation: adopt the inherited listening fd (sd_listen_fds
  // protocol: LISTEN_FDS + LISTEN_PID) instead of binding a port. The
  // activation env is cleared after consumption so spawned SDK subprocesses
  // don't inherit it.
  const fd = socketActivationFd()
  let server: Server
  try {
    if (fd !== undefined) {
    delete process.env.LISTEN_FDS
    delete process.env.LISTEN_PID
    server = createAdaptorServer({ fetch: app.fetch, serverOptions, overrideGlobalObjects: false }) as Server
    server.listen({ fd }, () => {
      const addr = server.address()
      onListening(typeof addr === "object" && addr !== null ? addr.port : finalConfig.port)
      if (!finalConfig.silent) console.log(`Meridian socket-activated (inherited fd ${fd})`)
    })
    } else {
    server = serve(
      {
        fetch: app.fetch,
        port: finalConfig.port,
        hostname: finalConfig.host,
        serverOptions,
        overrideGlobalObjects: false,
      },
      (info) => onListening(info.port),
    ) as Server
    }
  } catch (error) {
    if (sessionGcInterval) clearInterval(sessionGcInterval)
    await closeBackend?.()
    throw error
  }

  const idleMs = finalConfig.idleTimeoutSeconds * 1000
  server.keepAliveTimeout = idleMs
  server.headersTimeout = idleMs + 1000
  const connectionTracker = trackServerConnections(server)

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE" && !finalConfig.silent) {
      console.error(`\nError: Port ${finalConfig.port} is already in use.`)
      console.error(`\nIs another instance of the proxy already running?`)
      console.error(`  Check with: lsof -i :${finalConfig.port}`)
      console.error(`  Kill it with: kill $(lsof -ti :${finalConfig.port})`)
      console.error(`\nOr use a different port:`)
      console.error(`  MERIDIAN_PORT=4567 meridian`)
    }
  })

  // Background OAuth token refresh: keeps the refresh chain warm even when
  // the proxy sits idle. Without it, an unused refresh token can be
  // invalidated server-side after sitting unused for an extended period.
  // Idempotent — re-calling start() on a hot-reload is a no-op.
  startBackgroundRefresh()

  // Logins, logouts and new logins found on disk, in the log and in the
  // persisted diagnostics, so a logout can be read against the deadline it fell
  // on long after Claude Code has wiped the credential that held it.
  const stopAuthLifecycleLog = onAuthLifecycleTransition((transition: AuthLifecycleTransition) => {
    const ids = profileIdsForCredentialKey(finalConfig, transition.key)
    const who = ids.length > 0 ? ids.map(id => `"${id}"`).join(", ") : transition.key
    const message = `Profile ${who} ${describeAuthLifecycleEvent(transition.event, transition.previous)}`
    plog(`[PROXY] ${message}`)
    diagnosticLog.log({ level: transition.event.kind === "logged_out" ? "warn" : "info", category: "auth", message })
    claudeLog("auth.lifecycle", { profiles: ids, ...transition.event })
  })

  // Profile-scoped OAuth token refresh: the default scheduler above only
  // watches the default Claude credential store. Multi-profile credentials
  // live under each profile's CLAUDE_CONFIG_DIR, so poll the discovered
  // profile list and refresh any browser-login profile that is near expiry.
  //
  // Both timers below are skipped under MERIDIAN_CREDENTIALS_READONLY. The
  // refresh one obviously so. The keepalive is less obvious but no less
  // important: it shells out to `claude auth status`, which runs the Claude
  // CLI against the profile's CLAUDE_CONFIG_DIR and so is the CLI's own
  // opportunity to rotate and rewrite the credential file — a write this
  // process cannot intercept, because it happens in a subprocess. Not arming
  // the timer is the only way to prevent it. (startBackgroundRefresh above
  // self-gates; see its own guard.)
  const credentialsReadOnly = isCredentialsReadOnly()

  const PROFILE_TOKEN_REFRESH_MS = 45_000
  let profileTokenRefreshInterval: ReturnType<typeof setInterval> | undefined
  if (!credentialsReadOnly) {
    void ensureFreshTokenForProfiles(finalConfig)
    profileTokenRefreshInterval = setInterval(() => {
      void ensureFreshTokenForProfiles(finalConfig)
    }, PROFILE_TOKEN_REFRESH_MS)
    if (profileTokenRefreshInterval.unref) profileTokenRefreshInterval.unref()
  }

  // A request renews only the ChatGPT seat it is routed to, so a seat no work
  // goes to would run out ten days after its last renewal and read as logged
  // out. This renews each one ahead of expiry instead (chatgpt/owned.ts).
  const chatGptRenewal = !credentialsReadOnly && chatGpt?.mode === "owned"
    ? startRenewalSchedule(() => chatGpt.renewDue())
    : undefined

  // Background auth keepalive: periodically refresh auth status for all
  // configured profiles so switching is instant (no stale token delay).
  let authKeepaliveInterval: ReturnType<typeof setInterval> | undefined
  const effectiveProfiles = getEffectiveProfiles(finalConfig.profiles)
  if (!credentialsReadOnly && effectiveProfiles.length > 0) {
    const AUTH_KEEPALIVE_MS = 45_000 // 45s — well within the 60s TTL
    authKeepaliveInterval = setInterval(async () => {
      // Re-read effective profiles on each tick (picks up new profiles from disk)
      for (const { profileId, envOverrides } of authKeepaliveTargets(finalConfig.profiles, finalConfig.defaultProfile)) {
        void getInstanceAuthStatus(profileId, envOverrides)
      }
    }, AUTH_KEEPALIVE_MS)
    // Don't block process exit
    if (authKeepaliveInterval.unref) authKeepaliveInterval.unref()
  }

  const benchedQuotaRefresh = benchedQuotaRefreshers.get(proxy)
  let benchedQuotaRefreshInterval: ReturnType<typeof setInterval> | undefined
  if (!credentialsReadOnly && benchedQuotaRefresh) {
    benchedQuotaRefreshInterval = setInterval(() => {
      void benchedQuotaRefresh.tick()
    }, BENCHED_USAGE_REFRESH_INTERVAL_MS)
    if (benchedQuotaRefreshInterval.unref) benchedQuotaRefreshInterval.unref()
  }

  let closePromise: Promise<void> | undefined
  let idleExitCheck: ReturnType<typeof setInterval> | undefined
  const instance: ProxyInstance = {
    server,
    config: finalConfig,
    close() {
      closePromise ??= (async () => {
        if (idleExitCheck) clearInterval(idleExitCheck)
        if (profileTokenRefreshInterval) clearInterval(profileTokenRefreshInterval)
        if (authKeepaliveInterval) clearInterval(authKeepaliveInterval)
        if (benchedQuotaRefreshInterval) clearInterval(benchedQuotaRefreshInterval)
        benchedQuotaRefresh?.stop()
        if (sessionGcInterval) clearInterval(sessionGcInterval)
        if (cacheKeepaliveInterval) clearInterval(cacheKeepaliveInterval)
        // Stops a running sweep child now; its join is awaited below.
        const transcriptSweepStopped = transcriptSweep?.stop()
        // Refuse new work before potentially waiting for a deletion child.
        beginDrain?.()
        const chatGptRenewalStopped = chatGptRenewal?.stop()
        stopFollowPolling()
        stopFollowUsagePolling()
        stopBackgroundRefresh()
        stopAuthLifecycleLog()
        stopUpdateCheck()

        let httpCloseError: unknown
        // Stop admitting new requests, then give whatever is already in flight
        // up to SHUTDOWN_GRACE_MS to finish naturally before pulling the plug.
        // This makes existing "call close() on SIGTERM" plugin code (see the
        // Stable API Contract) graceful for free, with no signature change.
        try {
          await closeServerWithGracePeriod(server, {
            graceMs: SHUTDOWN_GRACE_MS,
            getInFlightCount: () => getInFlightCount?.() ?? 0,
            warn: finalConfig.silent ? undefined : (message) => console.warn(message),
            forceCloseConnections: () => {
              forceAbortInFlight?.()
              connectionTracker.forceCloseAll()
            },
          })
        } catch (error) {
          httpCloseError = error
          forceAbortInFlight?.()
        } finally {
          connectionTracker.dispose()
        }
        // Keep the original cleanup alive after a bounded failure. The backend
        // joins request finalizers and admitted durable work before releasing SQL;
        // ChatGPT ownership is released once admitted work has joined, beside it.
        const progress = new ShutdownProgress()
        const joined = (async () => {
          await joinShutdownCleanup({
            idle: waitForShutdownIdle(() => (getInFlightCount?.() ?? 0) > 0),
            durable: async () => {
              // Joined before the backend closes: close() never succeeds with
              // the sweep's child still running.
              await progress.run("transcript sweep stop", async () => { await transcriptSweepStopped })
              if (sweepSessionGc) await progress.run("session GC sweep", sweepSessionGc)
              if (closeBackend) await progress.run("backend close", closeBackend)
            },
            chatGpt: async () => {
              // Not before a renewal still out has recorded its seat's new refresh token.
              await chatGptRenewalStopped
              await chatGpt?.settle()
              chatGpt?.release()
            },
          }, progress)
          if (httpCloseError) throw httpCloseError
        })()
        await withShutdownDeadline(joined, SHUTDOWN_CLEANUP_DEADLINE_MS, {
          slowAfterMs: SHUTDOWN_CLEANUP_SLOW_MS,
          describe: () => `${progress.describe()}; ${getInFlightCount?.() ?? 0} in flight`,
          warn: (message) => console.warn(message),
        })
      })()
      return closePromise
    },
  }
  server.once("error", () => {
    void instance.close().catch((error) => console.error("[PROXY] Failed startup cleanup:", error))
  })

  // --- Opt-in idle self-exit for socket-activation / per-demand use ---
  // When MERIDIAN_IDLE_EXIT_SECONDS is set, exit gracefully after the proxy
  // sits idle (zero in-flight requests) for the configured duration; a
  // systemd .socket unit re-activates the service on the next connection.
  // No-op unless the env var is set, so always-on deployments are unaffected.
  const idleExitSeconds = parseIdleExitSeconds()
  if (idleExitSeconds !== undefined) {
    const idleThresholdMs = idleExitSeconds * 1000
    let lastBusyAt = Date.now()
    // The in-flight count alone can miss a short model request that starts and
    // finishes between polls. Record its completion so the full idle window
    // starts after the request, including OpenAI/Responses outer HTTP routes.
    server.on("request", (request, response) => {
      if (!isModelRequestPath(request.url ?? "")) return
      lastBusyAt = Date.now()
      response.once("close", () => { lastBusyAt = Date.now() })
    })
    const idlePollMs = Math.min(15_000, Math.max(250, Math.floor(idleThresholdMs / 4)))
    idleExitCheck = setInterval(() => {
      if ((getInFlightCount?.() ?? 0) > 0) {
        lastBusyAt = Date.now()
        return
      }
      if (Date.now() - lastBusyAt <= idleThresholdMs) return
      if (!finalConfig.silent) {
        console.log(`[PROXY] idle ${idleExitSeconds}s reached — exiting (socket activation restarts on demand)`)
      }
      void instance.close().then(
        () => process.exit(0),
        (error: unknown) => {
          console.error("[PROXY] idle shutdown failed:", error)
          process.exit(1)
        },
      )
    }, idlePollMs)
    idleExitCheck.unref?.()
  }

  return instance
}

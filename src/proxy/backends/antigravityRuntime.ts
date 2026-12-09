import { readAgProbe, ProbeFailure } from "./antigravityProbe"
import { AgGrammars } from "./antigravityGrammar"
import { AgPlugins } from "./antigravityPlugins"
import { AgNativeSessions, type AgNativeSnapshot } from "./antigravitySessions"
import { AgState } from "./antigravityState"
import { agNativeTools, agNativeAllowed } from "./antigravityNative"
import { agHookCommand, signalAgProcess } from "./antigravityProcess"
import { spawn, execFile, type ChildProcessWithoutNullStreams } from "node:child_process"
import { promisify } from "node:util"
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http"
import { mkdtemp, mkdir, realpath, writeFile, readFile, rm } from "node:fs/promises"
import { unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { createInterface } from "node:readline"
import { z } from "zod"
import { AgEventQueue, AntigravityError, classifyAgFailure, availableAgTools, parallelAgTool, hasAgImages, agClientToolCallLimit, agPromptByteLimit, renderAgPrompt, contractKey, exactHistoryKey, historyKey, stable, type AgContinuation, type AgRequest, type AgMessage, type AgCall, type AgResult } from "./antigravityProtocol"
import { AG_CONTRACT_PREFIX, AG_REQUEST_PREFIX, agHistoryLimits, assertAgStep, planAgHistory, planAgSplit } from "./antigravityHistory"
import { AG_IMAGE_TOKENS, countAgImages, estimateAgTextTokens, estimateAgTokens } from "./antigravityTokens"
import { renderAgColdTrim } from "./antigravityColdTrim"

import { AgSchemaCompiler, agSchemaError, agUpstreamSchema } from "./antigravitySchema"
import type { ValidateFunction } from "ajv"
import { AgAttachments } from "./antigravityAttachments"
import type { AntigravityOptions } from "../types"
export const AG_VALIDATED_CLI_VERSION = "1.5.27"

type AgToolReply = AgResult & { clientMessages?: AgMessage[]; mcpText?: string }
type AgPendingBatch = {
  readonly calls: Array<{ id?: string; name: string; arguments: Record<string, unknown> }>
  readonly replies: Map<string, AgToolReply>
  mcpText?: string
}
function formatAgBatchReply(calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>, results: ReadonlyArray<AgToolReply>): AgToolReply {
  return {
    type: "tool_result" as const,
    tool_use_id: "batch",
    content: JSON.stringify(results.map((result, index) => ({
      name: calls[index]!.name,
      input: calls[index]!.arguments,
      result: result.content,
      is_error: result.is_error ?? false,
      clientMessages: result.clientMessages,
    }))),
  }
}
/**
 * agy 1.5.17+ (including 1.5.27) returns at most ~10 KB of an MCP result to the model inline; anything larger goes
 * to a harness spill file under ~/.gemini that Meridian's tool policy (correctly) forbids, so the
 * model never sees the result. Envelopes above this many bytes are delivered through a file.
 */
export function agMcpInlineBytes(): number {
  const value = Number(process.env.MERIDIAN_AGY_MCP_INLINE_BYTES)
  return Number.isInteger(value) && value >= 1024 ? value : 8000
}

export interface AgExchange {
  requestId: string; timestamp: number; durationMs: number; model: string; status: number; error?: string;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; conversationId?: string; continuation?: string;
}
const exchangeSchema = z.object({ conversationId: z.string().optional(), continuation: z.string().optional(), requestId: z.string(), timestamp: z.number(), durationMs: z.number(), model: z.string(), status: z.number(), error: z.string().optional(), inputTokens: z.number(), outputTokens: z.number(), cacheReadTokens: z.number() })
const nativeSchema = z.object({ runId: z.string(), name: z.string(), state: z.string(), timestamp: z.number() })
const quotaSchema = z.object({ command: z.object({ data: z.object({ groups: z.array(z.object({
  name: z.string(), buckets: z.array(z.object({ id: z.string(), window: z.string(), remaining_fraction: z.number().min(0).max(1), reset_time: z.string() })),
})) }) }) })
export interface AgQuota { fetchedAt?: number; error?: string; windows: Array<{ type: string; group: string; utilization: number; resetsAt: number }> }
const exec = promisify(execFile)
const envelope = z.object({
  event: z.string(), conversation_id: z.string().optional(),
  step_update: z.object({ step_type: z.string().optional(), step_index: z.number().int().nonnegative().optional(), conversation_id: z.string().optional(), tool_name: z.string().optional(), state: z.string().optional(), text_delta: z.string().optional(), usage: z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional(), cache_read_tokens: z.number().optional() }).optional() }).optional(),
  result: z.object({ status: z.string(), conversation_id: z.string().optional(), error: z.string().optional(), denied_actions: z.array(z.unknown()).optional(), structured_output: z.unknown().optional() }).optional(),
})
const rpcSchema = z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.string(), z.unknown()).optional() })
const toolParams = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) })

const isPromptTooLong = (error: unknown): error is AntigravityError => error instanceof AntigravityError && error.message.startsWith("prompt is too long:")
const stepsTokens = (steps: string[]) => steps.reduce((sum, step) => sum + estimateAgTextTokens(step) + 32, 0)

function reply(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value))
}


export class AntigravityRun {
  readonly id = randomUUID()
  readonly queue = new AgEventQueue()
  readonly rpcSessions = new Set<string>()
  readonly contract: string
  history: AgMessage[]
  busy = false
  delivered: AgCall[] = []
  child?: ChildProcessWithoutNullStreams
  private workspace?: string
  conversationId?: string
  continuation = "new"
  /** Usage of the latest parent model call in the active turn; see SPEC.md "Response usage". */
  latestUsage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }
  private completedSnapshot = false
  /** Client tools whose definitions this native conversation has received; see SPEC.md "Continuation contract". */
  private readonly deliveredTools: Set<string>
  /** agy compacted this conversation's context, so it may no longer hold the client contract. */
  private compacted = false
  private attachments?: AgAttachments
  private readonly grammars: AgGrammars
  private readonly attachmentAbort = new AbortController()
  private stopped = false
  private terminal = false
  private idle = false
  private outputBytes = 0
  readonly reusable: boolean
  private structuredText?: string
  private steps: string[] = []
  private stepIndex = 0
  private finalStepImageTokens = 0
  private replayInputIndex?: number
  private replaySeenIndex = -1
  private replayFinalText = false
  private writtenTokens = 0
  private outputTokens = 0
  /** Latest applied parent report: its call's total tokens, input plus cache reads, writtenTokens when it arrived, and the held round it may not have read; see SPEC.md "Input and context budgets". */
  private report?: { total: number; read: number; writes: number; unread: number }
  /** Result tokens accepted since the latest applied report or stdin prompt. */
  private resultsSinceReport = 0
  private lastUsageIndex?: number
  private lastActivityIndex?: number
  /** agy received an input or tool-result batch, or produced output, after the latest reported call. */
  private activitySinceReport = false
  private primingUsage = { input: 0, output: 0, cache: 0 }
  private get loadingHistory(): boolean { return this.stepIndex < this.steps.length - 1 }
  private get replayBlocksTools(): boolean { return this.steps.length > 1 && (this.loadingHistory || this.replayInputIndex === undefined) }
  /** A contract or request loading step carries live client text, so a denied early tool attempt is tolerated instead of aborting. */
  private get loadingLiveInput(): boolean {
    const step = this.steps[this.stepIndex]
    return this.loadingHistory && step !== undefined && (step.startsWith(AG_CONTRACT_PREFIX) || step.startsWith(AG_REQUEST_PREFIX))
  }
  historyUsage(): { input: number; output: number; cache: number } {
    const usage = this.primingUsage
    this.primingUsage = { input: 0, output: 0, cache: 0 }
    return usage
  }
  private readonly toolValidators = new Map<string, ValidateFunction>()
  private readonly outputValidator?: ValidateFunction
  private exited = false
  private cleaning?: Promise<void>
  private timer?: ReturnType<typeof setTimeout>
  private absoluteTimer?: ReturnType<typeof setTimeout>
  private pendingTimer?: ReturnType<typeof setTimeout>
  private killTimer?: ReturnType<typeof setTimeout>
  private readonly pending = new Map<string, { call: AgCall; resolve: (result: AgToolReply) => void; reject: (error: Error) => void; batch?: AgPendingBatch }>()
  private toolCalls = 0
  private readonly rpcCalls = new Map<string, { identity: string; result: Promise<AgToolReply> }>()
  private settledResolve!: () => void
  readonly settled = new Promise<void>(resolve => { this.settledResolve = resolve })
  constructor(readonly runtime: AntigravityRuntime, readonly request: AgRequest, private readonly restored?: AgNativeSnapshot) {
    this.grammars = new AgGrammars(request, this.attachmentAbort.signal)
    this.continuation = restored ? "restored" : "new"
    this.deliveredTools = new Set(restored?.deliveredTools)
    if (restored) {
      this.conversationId = restored.conversationId
      this.writtenTokens = estimateAgTokens({ ...request, messages: request.messages.slice(0, restored.count) }).input_tokens
    }
    this.reusable = runtime.options.reuseConversations !== false && !request.output_config?.format && !request.stop_sequences?.length
    this.history = request.messages
    this.contract = contractKey(request)
    const schemas = new AgSchemaCompiler()
    for (const tool of request.tools) this.toolValidators.set(tool.name, schemas.compile(tool.input_schema, `Tool ${tool.name}`))
    if (request.output_config?.format) this.outputValidator = schemas.compile(request.output_config.format.schema, "output_config.format.schema")
  }
  private get promptSuffix(): string {
    return this.runtime.options.allowNativeBrowser ? "\nFor browser work, invoke_subagent with TypeName browser and Workspace inherit. Its chrome_devtools MCP tools are enabled; ordinary self agents may not have that browser tool catalog." : ""
  }
  /** `images` counts client images in the planned messages before attachment rendering. */
  private plan(request: AgRequest, images: number): string[] {
    const { historyLimits: limits, promptBytes } = this.runtime
    const contextTokens = limits.contextBudget(request.model)
    const native = agNativeTools(this.runtime.options)
    const maxTokens = Math.min(limits.stepTokens, contextTokens - (request.max_tokens ?? 8192) - 32)
    if (maxTokens < 1) throw new AntigravityError("prompt is too long: output reserve exceeds the estimated context budget")
    // Images are read later with view_file, so they consume context but not the step's own text limit.
    const singleTokens = Math.min(maxTokens, contextTokens - (request.max_tokens ?? 8192) - 32 - images * AG_IMAGE_TOKENS)
    const continuation = this.restored ? this.continuationFor(request) : undefined
    const full = renderAgPrompt(request, native, { continuation }) + this.promptSuffix
    const eligible = this.splitEligible(request)
    if (this.restored) {
      try {
        assertAgStep(full, promptBytes, maxTokens)
        this.checkContext(full, request.max_tokens, images * AG_IMAGE_TOKENS)
        return [full]
      } catch (error) {
        if (!eligible || !isPromptTooLong(error)) throw error
        return this.admitSplit(request, maxTokens, images, continuation)
      }
    }
    if ((!promptBytes || Buffer.byteLength(full) <= promptBytes) && estimateAgTextTokens(full) <= singleTokens) return [full]
    if (limits.chunked && eligible && estimateAgTokens(request).input_tokens + (request.max_tokens ?? 8192) <= contextTokens) {
      let steps: string[]
      try {
        steps = planAgHistory(request, native, this.promptSuffix, this.stepBytes, limits.maxSteps, maxTokens)
      } catch (error) {
        if (!isPromptTooLong(error)) throw error
        try { return this.admitSplit(request, maxTokens, images) }
        catch (splitError) { throw isPromptTooLong(splitError) ? error : splitError }
      }
      if (stepsTokens(steps) + images * AG_IMAGE_TOKENS + (request.max_tokens ?? 8192) <= contextTokens) return steps
    }
    try {
      if (singleTokens < 1) throw new AntigravityError("prompt is too long: images exceed the estimated Antigravity context budget")
      return [renderAgColdTrim(request, native, this.promptSuffix, { bytes: promptBytes, tokens: singleTokens, estimateTokens: estimateAgTextTokens })]
    } catch (error) {
      if (!eligible || !isPromptTooLong(error)) throw error
      return this.admitSplit(request, maxTokens, images)
    }
  }
  private get stepBytes(): number {
    const { historyLimits: limits, promptBytes } = this.runtime
    return Math.min(promptBytes || limits.stepBytes, limits.stepBytes)
  }
  /** Split steps for a prepared request, admitted only when they and their images fit the remaining context budget. */
  private admitSplit(request: AgRequest, tokenLimit: number, images: number, continuation?: AgContinuation): string[] {
    const steps = planAgSplit(request, agNativeTools(this.runtime.options), this.promptSuffix, this.stepBytes, this.runtime.historyLimits.maxSteps, tokenLimit, continuation)
    if (!this.contextFits(stepsTokens(steps) + images * AG_IMAGE_TOKENS, request.max_tokens)) throw new AntigravityError("prompt is too long: split input exceeds the estimated Antigravity context budget")
    return steps
  }
  /** Structured output, native grants, and explicit MERIDIAN_AGY_CHUNKED_HISTORY=0 keep the single-input policy. */
  private splitEligible(request: AgRequest): boolean {
    return this.runtime.historyLimits.allowSplit && !request.output_config?.format && !this.runtime.options.allowNativeBrowser && !this.runtime.options.allowNativeSubagents
  }
  private contextFits(next: number, output?: number): boolean {
    const local = this.writtenTokens + this.outputTokens
    const observed = this.report ? this.report.total + this.writtenTokens - this.report.writes + this.report.unread : 0
    return Math.max(local, observed) + next + 32 + (output ?? 8192) <= this.runtime.historyLimits.contextBudget(this.request.model)
  }
  private checkContext(prompt: string, output?: number, imageTokens = 0): void {
    if (!this.contextFits(estimateAgTextTokens(prompt) + imageTokens, output)) throw new AntigravityError("prompt is too long: new input exceeds the estimated Antigravity context budget")
  }
  fitsContinuation(request: AgRequest): boolean {
    const delta = { ...request, messages: request.messages.slice(this.history.length) }
    return this.contextFits(estimateAgTokens(delta, this.continuationFor(request), agNativeTools(this.runtime.options), this.promptSuffix).input_tokens, request.max_tokens)
  }
  /** The contract is unchanged (contractKey); the tool definitions are resent unless agy holds every permitted one. */
  continuationFor(request: AgRequest): AgContinuation {
    return !this.compacted && availableAgTools(request).every(tool => this.deliveredTools.has(tool.name)) ? "earlier" : "inline"
  }
  /** Only input steps count as delivery: a tool-choice follow-up can reach agy as a file it may not read. */
  private recordDeliveredTools(request: AgRequest): void {
    for (const tool of availableAgTools(request)) this.deliveredTools.add(tool.name)
  }
  private writeInput(prompt: string, imageTokens = 0): void {
    this.writtenTokens += estimateAgTextTokens(prompt) + 32 + imageTokens
    this.resultsSinceReport = 0
    this.activitySinceReport = true
    this.lastUsageIndex = undefined
    this.lastActivityIndex = undefined
    this.child!.stdin.write(JSON.stringify({ event: "user", message: { content: prompt } }) + "\n")
  }
  private writeReplayStep(): void {
    const prompt = this.steps[this.stepIndex]!
    const imageTokens = this.loadingHistory ? 0 : this.finalStepImageTokens
    this.checkContext(prompt, this.request.max_tokens, imageTokens)
    this.writeInput(prompt, imageTokens)
    if (!this.loadingHistory && !this.reusable) this.child!.stdin.end()
  }
  private acceptReplayFrame(event: z.infer<typeof envelope>): boolean {
    const step = event.step_update
    const cid = step?.conversation_id ?? event.result?.conversation_id ?? event.conversation_id
    if (cid !== undefined && this.conversationId && cid !== this.conversationId) throw new Error("Antigravity changed conversation during history loading")
    const index = step?.step_index
    if (step?.step_type === "user_input") {
      if (index === undefined || index <= this.replaySeenIndex) return false
      if (this.replayInputIndex !== undefined) throw new Error("Antigravity emitted a second input marker during one history step")
      this.replayInputIndex = this.replaySeenIndex = index
      if (!this.loadingHistory) unlinkSync(join(this.workspace!, "history-loading"))
      return false
    }
    if (event.result && this.replayInputIndex === undefined) {
      if (event.result.status !== "SUCCESS" || event.result.error || event.result.denied_actions?.length) return true
      throw new Error("Antigravity completed a history step without observing its input marker")
    }
    if (!step) return true
    if (this.replayInputIndex === undefined || index === undefined || index <= this.replayInputIndex) return false
    this.replaySeenIndex = Math.max(this.replaySeenIndex, index)
    return true
  }
  private beginTurn(): void {
    clearTimeout(this.timer)
    clearTimeout(this.absoluteTimer)
    this.absoluteTimer = setTimeout(() => this.abort(new AntigravityError("Antigravity turn exceeded its absolute deadline", 504, "api_error")), this.runtime.turnMaxDurationMs)
    this.absoluteTimer.unref()
    this.resumeModelTimer()
  }
  private resumeModelTimer(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.abort(new AntigravityError("Antigravity model phase timed out", 504, "api_error")), this.runtime.turnTimeoutMs)
    this.timer.unref()
  }
  private pauseModelTimer(): void {
    clearTimeout(this.timer)
  }
  async start(): Promise<void> {
    this.beginTurn()
    try {
      await this.grammars.prepare()
      this.workspace = this.restored?.workspace ?? await realpath(await mkdtemp(this.runtime.nativeSessions ? join(this.runtime.nativeSessions.directory, "conversation-") : join(tmpdir(), "meridian-agy-")))
      this.runtime.nativeSessions?.register(this.workspace)
      await mkdir(join(this.workspace, ".agents"), { recursive: true })
      const tools = [...this.request.tools, ...[parallelAgTool({ ...this.request, tool_choice: { type: "auto" } })].filter(tool => tool !== undefined)]
      this.attachments = new AgAttachments(this.workspace, this.attachmentAbort.signal, this.runtime.maxAttachmentBytes)
      const planned = this.request.messages.slice(this.restored?.count ?? 0)
      const messages = await this.attachments.messages(planned)
      const images = countAgImages(planned)
      this.steps = this.plan({ ...this.request, messages }, images)
      this.recordDeliveredTools(this.request)
      this.finalStepImageTokens = images * AG_IMAGE_TOKENS
      if (this.loadingHistory) await writeFile(join(this.workspace, "history-loading"), "", { mode: 0o600 })
      await writeFile(join(this.workspace, "policy-audit.jsonl"), "", { mode: 0o600 })
      const hookPath = join(this.workspace, "policy.cjs")
      // Workspace contains bridge configuration and supplied attachment bytes only.
      // Permit client MCP dispatch, exact supplied image reads, or schema submission.
      await writeFile(hookPath, `let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{try{const p=JSON.parse(input);const t=p.toolCall;const a=t?.args;const fs=require('node:fs');const loading=fs.existsSync(${JSON.stringify(join(this.workspace, 'history-loading'))});const allowed=!loading&&((${agNativeAllowed.toString()})(t?.name,a,${JSON.stringify(agNativeTools(this.runtime.options))},${!!this.runtime.options.allowNativeBrowser},${!!this.runtime.options.allowNativeSubagents})||(t?.name==='call_mcp_tool'&&a?.ServerName==='meridian_client'&&${JSON.stringify(tools.map(t => t.name))}.includes(a?.ToolName))||(t?.name==='finish'&&${Boolean(this.request.output_config?.format)})||((t?.name==='view_file'||t?.name==='read_file')&&JSON.parse(fs.readFileSync(${JSON.stringify(join(this.workspace, 'attachment-paths.json'))},'utf8')).includes(t?.name==='read_file'?a?.Path:a?.AbsolutePath)));const audit=${JSON.stringify(join(this.workspace, 'policy-audit.jsonl'))};if(!fs.existsSync(audit)||fs.statSync(audit).size<65536)fs.appendFileSync(audit,JSON.stringify({name:t?.name,allowed,conversationId:p.conversationId})+'\\n',{mode:384});console.log(JSON.stringify({decision:allowed?'allow':'deny',reason:'Meridian restricts tools to client dispatch, supplied attachments, schema submission and operator-enabled native capabilities'}));}catch(e){console.log(JSON.stringify({decision:'deny',reason:'Invalid Meridian hook payload'}));}});`)
      await writeFile(join(this.workspace, ".agents/hooks.json"), JSON.stringify({ meridian_policy: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: agHookCommand(process.execPath, hookPath), timeout: 5 }] }] } }))
      await writeFile(join(this.workspace, ".agents/mcp_config.json"), JSON.stringify({ mcpServers: {
        meridian_client: { serverUrl: `${this.runtime.mcpUrl}/${this.id}` },
        ...(this.runtime.options.allowNativeBrowser ? { chrome_devtools: {
          command: this.runtime.options.browserMcpExecutable ?? "chrome-devtools-mcp",
          args: ["--headless", "--isolated", "--no-usage-statistics", "--no-performance-crux", "--filesystem-root", this.workspace],
        } } : {}),
      } }))
      if (this.stopped) { await this.cleanup(); return }
      const args = [...(this.restored ? ["--conversation", this.restored.conversationId] : ["--new-project"]), "--add-dir", this.workspace, "--input-format", "stream-json", "--model", this.request.model, "--output-format", "stream-json", "--print-timeout", `${Math.ceil(this.runtime.turnMaxDurationMs / 1000)}s`, "--disable-slash-commands", "--sandbox"]
      if (this.request.output_config?.format) {
        const schemaPath = join(this.workspace, "output-schema.json")
        await writeFile(schemaPath, JSON.stringify(agUpstreamSchema(this.request.output_config.format.schema)))
        args.push("--json-schema", schemaPath)
      }
      if (this.request.output_config?.effort) args.push("--effort", this.request.output_config.effort)
      if (agNativeTools(this.runtime.options).length || (this.request.tools.length && this.runtime.options.allowToolBridge) || this.attachments.present) args.push("--dangerously-skip-permissions")
      if (this.stopped) { await this.cleanup(); return }
      const child = this.child = spawn(this.runtime.executable, args, { cwd: this.workspace, env: this.runtime.childEnv, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true })
      if (child.pid) this.runtime.nativeSessions?.register(this.workspace, child.pid)
      child.stdin.on("error", error => this.abort(new AntigravityError(`Antigravity input failed: ${error.message}`, 502, "api_error")))
      this.writeReplayStep()
      let stderr = ""
      child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-8192) })
      child.stdout.on("data", chunk => {
        this.outputBytes += chunk.length
        if (this.outputBytes > 16 * 1024 * 1024) this.abort(new AntigravityError("Antigravity output exceeded 16 MiB", 502, "api_error"))
      })
      const lines = createInterface({ input: child.stdout })
      lines.on("line", line => {
        if (this.stopped) return
        try {
          if (this.terminal) throw new Error("CLI emitted data after its terminal result")
          const event = envelope.parse(JSON.parse(line))
          if (event.event === "init" && event.conversation_id && !this.conversationId) this.conversationId = event.conversation_id
          if (this.steps.length > 1 && !this.acceptReplayFrame(event)) return
          const step = event.step_update
          const usage = step?.state === "DONE" && step.usage ? { input: step.usage.input_tokens ?? 0, output: step.usage.output_tokens ?? 0, cache: step.usage.cache_read_tokens ?? 0 } : undefined
          const cid = step?.conversation_id ?? event.conversation_id
          const isParentConversation = cid === undefined || (this.conversationId !== undefined && cid === this.conversationId)
          const isParentUsage = usage !== undefined && step?.step_type === "agent_response" && isParentConversation
          const index = step?.step_index
          const isParentStep = isParentConversation && (step?.step_type === "tool" || step?.step_type === "subagent" || step?.step_type === "agent_response")
          if (isParentStep && !isParentUsage) {
            this.activitySinceReport = true
            if (index !== undefined) this.lastActivityIndex = Math.max(this.lastActivityIndex ?? index, index)
          }
          if (isParentUsage) {
            this.outputTokens += usage.output
            const applied = index === undefined ? this.lastUsageIndex === undefined : this.lastUsageIndex === undefined || index > this.lastUsageIndex
            if (applied) {
              // Any write since the previous report opens a new round; a report without new writes keeps the previous round held.
              const unread = this.writtenTokens > (this.report?.writes ?? 0) ? this.resultsSinceReport : this.report?.unread ?? 0
              // Within one conversation each call reads everything before it, so a clear drop means agy compacted.
              const read = usage.input + usage.cache
              const previous = this.report?.read ?? this.restored?.contextRead
              if (previous !== undefined && previous - read > Math.max(10_000, previous / 10)) this.compacted = true
              this.report = { total: usage.input + usage.cache + usage.output, read, writes: this.writtenTokens, unread }
              this.resultsSinceReport = 0
              if (index !== undefined) this.lastUsageIndex = index
              this.activitySinceReport = false
            }
          }
          if (this.loadingHistory) {
            if ((step?.step_type === "tool" || step?.step_type === "subagent") && !this.loadingLiveInput) throw new Error("Antigravity attempted an action while loading history")
            if (usage) {
              this.primingUsage.input += usage.input
              this.primingUsage.output += usage.output
              this.primingUsage.cache += usage.cache
            }
            if (event.event === "result" && event.result) {
              const deniedEarly = this.loadingLiveInput && this.replayInputIndex !== undefined
              if (event.result.status !== "SUCCESS" || event.result.error || (event.result.denied_actions?.length && !deniedEarly)) {
                this.abort(classifyAgFailure(event.result.error || "Antigravity history loading failed"))
                return
              }
              this.stepIndex++
              this.replayInputIndex = undefined
              this.writeReplayStep()
            }
            return
          }
          if ((step?.step_type === "tool" || step?.step_type === "subagent") && step.tool_name && agNativeTools(this.runtime.options).includes(step.tool_name)) this.runtime.recordNative({ runId: this.id, name: step.tool_name, state: step.state ?? "unknown", timestamp: Date.now() })
          if (step?.step_type === "agent_response" && step.text_delta && !this.request.output_config?.format) {
            if (step.text_delta.trim()) this.replayFinalText = true
            this.queue.push({ kind: "text", text: step.text_delta })
          }
          if (usage) this.queue.push({ kind: "usage", ...usage, parent: isParentUsage })
          if (event.event === "result" && event.result) {
            this.terminal = true
            if (event.result.status !== "SUCCESS" || event.result.error || event.result.denied_actions?.length) {
              this.abort(classifyAgFailure(event.result.error || "Antigravity denied an action; client-owned tool policy or account permission prevented completion"))
            } else if (this.steps.length > 1 && !this.replayFinalText) {
              this.abort(new AntigravityError("Antigravity returned no final text after loading history", 502, "api_error"))
            } else if (this.pending.size) this.abort(new AntigravityError("Antigravity ended with unresolved client tools", 502, "api_error"))
            // Success is committed only after a clean process exit, not merely a result line.
            else if (this.request.output_config?.format) {
              if (!Object.hasOwn(event.result, "structured_output") || event.result.structured_output === undefined) throw new Error("CLI omitted required structured_output")
              const invalid = this.outputValidator && agSchemaError(this.outputValidator, event.result.structured_output)
              if (invalid) throw new Error("CLI structured_output did not satisfy the requested schema: " + invalid)
              this.structuredText = JSON.stringify(event.result.structured_output)
            }
            // The final reported call has read every accepted tool result.
            const reportedLast = this.lastActivityIndex === undefined || (this.lastUsageIndex !== undefined && this.lastUsageIndex >= this.lastActivityIndex)
            if (!this.stopped && !this.activitySinceReport && reportedLast && this.report) this.report.unread = 0
            if (!this.stopped && this.reusable) {
              this.runtime.completed++
              this.pauseModelTimer()
              clearTimeout(this.absoluteTimer)
              this.idle = true
              this.queue.push({ kind: "end" })
              this.pendingTimer = setTimeout(() => this.abort(new Error("Idle conversation expired"), "retired"), this.runtime.idleConversationMs)
              this.pendingTimer.unref()
            }
          }
        } catch (error) { this.abort(isPromptTooLong(error) ? error : new AntigravityError(`Invalid Antigravity stream: ${String(error)}`, 502, "api_error")) }
      })
      child.once("error", error => this.abort(new AntigravityError(`Cannot start agy: ${error.message}`, 503, "api_error")))
      child.once("close", (code, signal) => {
        this.exited = true
        if (this.terminal && !this.stopped && !this.reusable) {
          if (code !== 0 || signal) this.abort(classifyAgFailure("Antigravity exited unsuccessfully after its result"))
          else {
            this.runtime.completed++
            if (this.structuredText !== undefined) this.queue.push({ kind: "text", text: this.structuredText })
            this.queue.push({ kind: "end" })
          }
        }
        if (!this.terminal && !this.stopped) this.abort(classifyAgFailure(`Antigravity exited without a result${stderr ? ": " + stderr.slice(-1000) : ""}`))
        if (this.reusable && !this.stopped) this.abort(new Error("Native conversation process exited"), this.idle ? "retired" : "failed")
        void this.cleanup()
      })

    } catch (error) {
      this.abort(error instanceof Error ? error : new Error(String(error)))
      await this.cleanup()
      throw error
    }
  }
  dispatchCall(id: string | number, name: string, input: Record<string, unknown>): Promise<AgToolReply> {
    const key = typeof id + ':' + id
    const identity = stable({ name, input })
    const existing = this.rpcCalls.get(key)
    if (existing) {
      if (existing.identity !== identity) return Promise.reject(new Error("MCP request ID was reused for a different tool call"))
      return existing.result
    }
    if (this.rpcCalls.size >= this.runtime.maxClientToolCalls) return Promise.reject(new Error(`Antigravity turn exceeded ${this.runtime.maxClientToolCalls} tool calls`))
    const result = this.call(name, input)
    this.rpcCalls.set(key, { identity, result })
    return result
  }
  dispatchBatch(id: string | number, input: Record<string, unknown>): Promise<AgToolReply> {
    if (this.replayBlocksTools) throw new Error("Client tools are disabled during Antigravity history loading")
    const parsed = z.object({ calls: z.array(toolParams).min(2).max(16) }).strict().parse(input)
    const key = typeof id + ':' + id
    const identity = stable({ batch: parsed })
    const existing = this.rpcCalls.get(key)
    if (existing) return existing.identity === identity ? existing.result : Promise.reject(new Error("MCP request ID was reused for a different tool call"))
    if (this.rpcCalls.size >= this.runtime.maxClientToolCalls) return Promise.reject(new Error(`Antigravity turn exceeded ${this.runtime.maxClientToolCalls} tool calls`))
    if (this.pending.size + parsed.calls.length > 32) return Promise.reject(new Error("Too many outstanding tools"))
    const allowed = availableAgTools(this.request)
    for (const call of parsed.calls) {
      const validator = this.toolValidators.get(call.name)
      if (!allowed.some(tool => tool.name === call.name) || !validator) return Promise.reject(new Error("Unknown or excluded client tool"))
      const invalid = agSchemaError(validator, call.arguments)
      if (invalid) return Promise.reject(new Error(`Invalid arguments for ${call.name}: ${invalid}`))
    }
    if (this.toolCalls + parsed.calls.length > this.runtime.maxClientToolCalls) return Promise.reject(new Error(`Antigravity conversation exceeded ${this.runtime.maxClientToolCalls} client tool calls`))
    const batch: AgPendingBatch = { calls: parsed.calls.map(call => ({ name: call.name, arguments: call.arguments })), replies: new Map() }
    const result = (async () => {
      await Promise.all(parsed.calls.map(call => this.grammars.validate(call.name, call.arguments)))
      if (this.pending.size + parsed.calls.length > 32 || this.toolCalls + parsed.calls.length > this.runtime.maxClientToolCalls) throw new Error('Parallel tool capacity changed during validation')
      return Promise.all(batch.calls.map(entry => this.call(entry.name, entry.arguments, true, batch, entry)))
    })().then(results => ({ ...formatAgBatchReply(batch.calls, results), mcpText: batch.mcpText }))
    this.rpcCalls.set(key, { identity, result })
    return result
  }
  async call(name: string, input: Record<string, unknown>, grammarChecked = false, batch?: AgPendingBatch, batchEntry?: { id?: string }): Promise<AgToolReply> {
    if (this.replayBlocksTools) throw new Error("Client tools are disabled during Antigravity history loading")
    if (this.stopped || this.terminal) throw new Error("Turn is closed")
    const validate = this.toolValidators.get(name)
    if (!validate) throw new Error("Unknown client tool")
    const invalid = agSchemaError(validate, input)
    if (invalid) throw new Error(`Invalid arguments for ${name}; correct them to match the supplied schema: ${invalid}`)
    if (!grammarChecked) await this.grammars.validate(name, input)
    if (this.stopped || this.terminal) throw new Error("Turn is closed")
    if (this.pending.size >= 32) throw new Error("Too many outstanding tools")
    if (this.toolCalls >= this.runtime.maxClientToolCalls) throw new Error(`Antigravity conversation exceeded ${this.runtime.maxClientToolCalls} client tool calls`)
    this.toolCalls++
    const call: AgCall = { type: "tool_use", id: "toolu_agy_" + randomUUID().replaceAll("-", ""), name, input }
    if (batchEntry) batchEntry.id = call.id
    return new Promise((resolve, reject) => {
      this.pending.set(call.id, { call, resolve, reject, ...(batch ? { batch } : {}) })
      this.runtime.toolOwners.set(call.id, this)
      this.queue.push({ kind: "tool", call })
    })
  }
  get active(): boolean { return !this.idle && !this.stopped }
  get reclaimable(): boolean { return !this.busy && (this.delivered.length > 0 || this.idle) && !this.stopped }
  matches(request: AgRequest): boolean {
    return this.reusable && !this.compacted && this.toolCalls < 128 && this.idle && !this.stopped && !this.busy && request.messages.length > this.history.length &&
      this.contract === contractKey(request) && historyKey(this.history) === historyKey(request.messages.slice(0, this.history.length)) &&
      request.messages.slice(this.history.length).every(message => message.role === "user")
  }
  rememberCompleted(): void { this.completedSnapshot = true }
  async resume(request: AgRequest, signal?: AbortSignal): Promise<void> {
    this.completedSnapshot = false
    this.latestUsage = undefined
    this.continuation = "live"
    this.busy = true
    this.idle = false
    clearTimeout(this.pendingTimer)
    this.beginTurn()
    const cancel = () => this.abort(new AntigravityError("Request cancelled", 499, "api_error"))
    signal?.addEventListener("abort", cancel, { once: true })
    if (signal?.aborted) cancel()
    try {
      await this.runtime.verifyAccount()
      const newMessages = request.messages.slice(this.history.length)
      const continuation = this.continuationFor(request)
      const images = countAgImages(newMessages)
      const imageTokens = images * AG_IMAGE_TOKENS
      const delta = await this.attachments!.messages(newMessages)
      if (this.stopped || signal?.aborted || this.runtime.draining) throw new AntigravityError("Native conversation is no longer available", 409)
      Object.assign(this.request, request)
      this.history = request.messages
      this.terminal = false; this.idle = false; this.outputBytes = 0
      this.steps = []; this.stepIndex = 0
      const { historyLimits: limits, promptBytes } = this.runtime
      let steps: string[]
      try {
        steps = [assertAgStep(renderAgPrompt({ ...request, messages: delta }, agNativeTools(this.runtime.options), { continuation }) + this.promptSuffix, promptBytes, limits.stepTokens)]
      } catch (error) {
        if (!this.splitEligible(request) || !isPromptTooLong(error)) throw error
        steps = this.admitSplit({ ...request, messages: delta }, limits.stepTokens, images, continuation)
      }
      this.recordDeliveredTools(request)
      if (steps.length === 1) {
        this.checkContext(steps[0]!, request.max_tokens, imageTokens)
        this.writeInput(steps[0]!, imageTokens)
      } else {
        // Deliver through the cold multi-step machinery: tools stay denied until the final step's input marker.
        await writeFile(join(this.workspace!, "history-loading"), "", { mode: 0o600 })
        if (this.stopped) throw new AntigravityError("Native conversation is no longer available", 409)
        this.steps = steps; this.stepIndex = 0
        this.finalStepImageTokens = imageTokens
        this.replayInputIndex = undefined; this.replayFinalText = false
        this.writeReplayStep()
      }
      this.runtime.reused++
    } catch (error) {
      // A rendered continuation over the budget retires the process; create() falls back to a fresh replay.
      this.abort(error instanceof Error ? error : new Error(String(error)), isPromptTooLong(error) ? "reclaimed" : "failed")
      throw error
    } finally { signal?.removeEventListener("abort", cancel) }
  }
  /** MCP text for one client tool reply, moving oversized content to allow-listed workspace files. */
  async mcpToolText(value: AgToolReply): Promise<string> {
    const followup = value.clientMessages?.length ? value.clientMessages : undefined
    const isError = value.is_error ?? false
    const inline = JSON.stringify({ meridian_client_result: value.content ?? "", meridian_client_followup: followup, is_error: isError })
    const limit = agMcpInlineBytes()
    if (Buffer.byteLength(inline) <= limit || !this.attachments) return inline
    const content = value.content ?? ""
    const structured = Array.isArray(content)
    const text = structured ? JSON.stringify(content, null, 2) : content
    const file = {
      meridian_client_result_file: await this.attachments.addText("client-result", text),
      ...(structured ? { meridian_client_result_file_encoding: "json" } : {}),
      bytes: Buffer.byteLength(text),
      lines: text.split("\n").length,
    }
    const pointer = JSON.stringify({ ...file, meridian_client_followup: followup, is_error: isError })
    if (Buffer.byteLength(pointer) <= limit) return pointer
    return JSON.stringify({ ...file, meridian_client_followup_file: await this.attachments.addText("client-followup", JSON.stringify(followup)), is_error: isError })
  }
  markDelivered(calls: AgCall[]): void {
    this.pauseModelTimer()
    clearTimeout(this.pendingTimer)
    this.delivered = calls
    this.pendingTimer = setTimeout(() => this.abort(new AntigravityError("Client tool result deadline expired; completed history can be replayed", 409, "invalid_request_error")), this.runtime.pendingToolTimeoutMs)
    this.pendingTimer.unref()
  }
  async toolBatch(first: AgCall): Promise<AgCall[]> {
    if (this.request.tool_choice && "disable_parallel_tool_use" in this.request.tool_choice && this.request.tool_choice.disable_parallel_tool_use) return [first]
    // The CLI has no batch-end frame. Coalesce calls already in flight for one
    // bounded scheduling window; later calls remain queued for the next response.
    await new Promise(resolve => setTimeout(resolve, 25))
    return [first, ...this.queue.takeQueuedTools()]
  }
  async accept(results: AgResult[], clientMessages: AgMessage[] = []): Promise<void> {
    this.continuation = "tool-result"
    if (results.length !== this.delivered.length || results.some(result => !this.delivered.some(call => call.id === result.tool_use_id))) throw new AntigravityError("Tool results must match the entire delivered batch", 409)
    const incoming: AgMessage[] = [{ role: "user", content: results }, ...clientMessages]
    if (hasAgImages(incoming) && !this.runtime.options.allowToolBridge) throw new AntigravityError("Images require explicit MERIDIAN_AGY_ALLOW_TOOL_BRIDGE=1")
    const imageTokens = countAgImages(incoming) * AG_IMAGE_TOKENS
    this.resumeModelTimer()
    // Prepare the whole batch before resolving anything: malformed attachments
    // must never partially execute a continuation.
    const prepared: AgResult[] = []
    for (const result of results) prepared.push(await this.attachments!.toolResult(result))
    const messages = await this.attachments!.messages(clientMessages)
    if (this.stopped || results.some(result => !this.pending.has(result.tool_use_id))) throw new AntigravityError("Tool result was not requested by this turn", 409)
    const batch = JSON.stringify({ results: prepared, messages })
    this.checkContext(batch, this.request.max_tokens, imageTokens)
    // Stage every MCP spill file before resolving or consuming any call: if the
    // conversation attachment cap rejects one reply, nothing is delivered.
    const replies = new Map<string, AgToolReply>()
    for (let index = 0; index < results.length; index++) {
      replies.set(results[index]!.tool_use_id, { ...prepared[index]!, clientMessages: index === 0 ? messages : [] })
    }
    const stagedStandalone = new Map<string, string>()
    const touchedBatches = new Set<AgPendingBatch>()
    for (const result of results) {
      const pending = this.pending.get(result.tool_use_id)!
      if (!pending.batch) stagedStandalone.set(result.tool_use_id, await this.mcpToolText(replies.get(result.tool_use_id)!))
      else touchedBatches.add(pending.batch)
    }
    const stagedBatches = new Map<AgPendingBatch, string>()
    for (const pendingBatch of touchedBatches) {
      if (pendingBatch.calls.every(call => call.id !== undefined && (pendingBatch.replies.has(call.id) || replies.has(call.id)))) {
        const ordered = pendingBatch.calls.map(call => pendingBatch.replies.get(call.id!) ?? replies.get(call.id!)!)
        stagedBatches.set(pendingBatch, await this.mcpToolText(formatAgBatchReply(pendingBatch.calls, ordered)))
      }
    }
    if (this.stopped || results.some(result => !this.pending.has(result.tool_use_id))) throw new AntigravityError("Tool result was not requested by this turn", 409)
    const batchTokens = estimateAgTextTokens(batch) + 32 + imageTokens
    this.writtenTokens += batchTokens
    this.resultsSinceReport += batchTokens
    this.activitySinceReport = true
    clearTimeout(this.pendingTimer)
    this.delivered = []
    for (const [pendingBatch, mcpText] of stagedBatches) pendingBatch.mcpText = mcpText
    for (const result of results) {
      const pending = this.pending.get(result.tool_use_id)!
      const reply = replies.get(result.tool_use_id)!
      this.pending.delete(result.tool_use_id)
      this.runtime.rememberConsumedTool(result.tool_use_id)
      this.runtime.toolOwners.delete(result.tool_use_id)
      if (pending.batch) {
        pending.batch.replies.set(result.tool_use_id, reply)
        pending.resolve(reply)
      } else {
        pending.resolve({ ...reply, mcpText: stagedStandalone.get(result.tool_use_id) })
      }
    }
  }
  async stopAtSequence(): Promise<void> {
    this.abort(new AntigravityError("Client stop sequence reached", 499, "api_error"), "completed")
    await this.settled
  }
  abort(error: Error, outcome: "failed" | "completed" | "reclaimed" | "retired" = "failed"): void {
    if (this.stopped) return
    this.stopped = true
    this.attachmentAbort.abort()
    if (outcome === "failed") this.runtime.failed++
    else if (outcome === "reclaimed") this.runtime.reclaimed++
    else if (outcome === "completed" && !this.exited) this.runtime.completed++
    this.queue.fail(error)
    for (const [id, pending] of this.pending) { this.runtime.toolOwners.delete(id); pending.reject(error) }
    this.pending.clear()
    clearTimeout(this.timer); clearTimeout(this.absoluteTimer); clearTimeout(this.pendingTimer)
    if (this.child?.pid && !this.exited) {
      this.signal("SIGTERM")
      this.killTimer = setTimeout(() => this.signal("SIGKILL"), 1000)
      this.killTimer.unref()
    }
  }
  private signal(signal: NodeJS.Signals): void {
    if (!this.child?.pid) return
    signalAgProcess(this.child, signal)
  }
  private stateFailure(error: unknown) { this.runtime.stateError = String(error); console.error("[antigravity] Workspace retention failed:", String(error)) }
  private cleanup(): Promise<void> {
    this.cleaning ??= this.cleanupOnce()
    return this.cleaning
  }
  private async cleanupOnce(): Promise<void> {
    clearTimeout(this.timer); clearTimeout(this.absoluteTimer); clearTimeout(this.pendingTimer); clearTimeout(this.killTimer)
    this.runtime.settling.add(this.settled)
    this.runtime.runs.delete(this.id)
    if (this.workspace) {
      try {
        const lines = (await readFile(join(this.workspace, 'policy-audit.jsonl'), 'utf8')).split('\n').filter(Boolean)
        for (const line of lines) {
          const audit = z.object({ name: z.string().max(200), allowed: z.boolean() }).parse(JSON.parse(line))
          if (!audit.allowed) this.runtime.recordNative({ runId: this.id, name: audit.name, state: 'denied', timestamp: Date.now() })
        }
      } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) console.error('[antigravity] Policy audit read failed:', String(error)) }
    }
    let retained = false
    if (this.completedSnapshot && !this.compacted && this.workspace && this.conversationId && this.runtime.nativeSessions?.eligible({ ...this.request, messages: this.history })) {
      try { this.runtime.nativeSessions.save(this.request, this.history, { conversationId: this.conversationId, workspace: this.workspace, count: this.history.length, deliveredTools: [...this.deliveredTools], contextRead: this.report?.read ?? this.restored?.contextRead }); retained = true }
      catch (error) { console.error('[antigravity] Native resume snapshot failed:', String(error)) }
    }
    try { if (this.workspace && !retained) await rm(this.workspace, { recursive: true, force: true }) }
    catch (error) { console.error("[antigravity] Temporary workspace cleanup failed:", String(error)) }
    if (this.workspace) try { this.runtime.nativeSessions?.release(this.workspace) } catch (error) { this.stateFailure(error) }
    this.runtime.settling.delete(this.settled)
    this.settledResolve()
  }
}

export class AntigravityRuntime {
  readonly historyLimits = agHistoryLimits()
  readonly promptBytes = agPromptByteLimit()
  // Exited processes leave admission maps before asynchronous workspace cleanup.
  // Keep joining them before the backend closes the shared state database.
  readonly settling = new Set<Promise<void>>()
  readonly executable: string
  readonly turnTimeoutMs: number
  readonly turnMaxDurationMs: number
  readonly pendingToolTimeoutMs: number
  readonly idleConversationMs: number
  readonly maxConcurrent: number
  readonly childEnv: NodeJS.ProcessEnv
  // Warm live conversations; expired or restarted processes replay client history.
  readonly plugins: AgPlugins
  readonly state?: AgState
  readonly nativeSessions?: AgNativeSessions
  restored = 0
  stateError?: string
  readonly runs = new Map<string, AntigravityRun>()
  readonly toolOwners = new Map<string, AntigravityRun>()
  // Bounded duplicate protection, not a durable or exactly-once execution ledger.
  private readonly consumedTools = new Set<string>()
  readonly recoveringTools = new Set<string>()
  hasConsumedTool(id: string): boolean { const key = createHash("sha256").update(id).digest("hex"); return this.consumedTools.has(key) || !!this.state?.get("consumed-tools", key, "") }
  rememberConsumedTool(id: string): void {
    // Recovered IDs are client-supplied; retain fixed-size digests, never large strings.
    const key = createHash("sha256").update(id).digest("hex")
    this.state?.put("consumed-tools", key, "", "true", Date.now() + 30 * 60_000, 4096, 1024 * 1024)
    this.consumedTools.add(key)
    if (this.consumedTools.size > 4096) this.consumedTools.delete(this.consumedTools.values().next().value!)
  }
  private readonly interruptedContinuations = new Map<string, number>()
  private readonly interruptedJoins = new Map<string, Promise<void>>()
  waitForInterruptedContinuation(request: AgRequest): Promise<void> {
    return this.interruptedJoins.get(this.continuationKey(request)) ?? Promise.resolve()
  }
  async recordInterruptedAfterJoin(request: AgRequest, settled: Promise<void>): Promise<void> {
    const key = this.continuationKey(request)
    const joining = settled.then(() => this.rememberInterruptedContinuation(request))
    this.interruptedJoins.set(key, joining)
    try { await joining } finally { this.interruptedJoins.delete(key) }
  }
  private continuationKey(request: AgRequest, history = historyKey): string {
    return createHash("sha256").update(contractKey(request) + history(request.messages) + stable(request.tool_choice)).digest("hex")
  }
  canRetryContinuation(request: AgRequest): boolean {
    if (this.options.allowNativeBrowser || this.options.allowNativeSubagents) return false
    const key = this.continuationKey(request)
    for (const [id, expires] of this.interruptedContinuations) if (expires <= Date.now()) this.interruptedContinuations.delete(id)
    if (this.interruptedContinuations.has(key)) return true
    if (!this.state) return false
    if (this.state.get("interrupted-continuations", key, "")) return true
    const previous = this.continuationKey(request, exactHistoryKey)
    return previous !== key && !!this.state.get("interrupted-continuations", previous, "")
  }
  rememberInterruptedContinuation(request: AgRequest): void {
    const key = this.continuationKey(request), expires = Date.now() + 30 * 60_000
    this.state?.put("interrupted-continuations", key, "", "true", expires, 256, 65536)
    this.interruptedContinuations.delete(key)
    this.interruptedContinuations.set(key, expires)
    if (this.interruptedContinuations.size > 256) this.interruptedContinuations.delete(this.interruptedContinuations.keys().next().value!)
  }
  forgetInterruptedContinuation(request: AgRequest): void {
    const key = this.continuationKey(request)
    if (this.state) {
      this.state.delete("interrupted-continuations", key, "")
      const previous = this.continuationKey(request, exactHistoryKey)
      if (previous !== key) this.state.delete("interrupted-continuations", previous, "")
    }
    this.interruptedContinuations.delete(key)
  }
  mcpUrl = ""
  draining = false
  cliVersion = ""
  reused = 0
  reclaimed = 0
  completed = 0
  failed = 0
  preparing = 0
  readonly nativeActivity: Array<{ runId: string; name: string; state: string; timestamp: number }> = []
  recordNative(event: { runId: string; name: string; state: string; timestamp: number }): void { try { this.state?.put("native", randomUUID(), "", JSON.stringify(event), Date.now() + 30 * 86400000, 500, 1024 * 1024) } catch (error) { this.stateError = String(error) }; this.nativeActivity.unshift(event); this.nativeActivity.length = Math.min(this.nativeActivity.length, 500) }
  readonly requests: AgExchange[] = []
  private readonly activityBuckets = new Map<number, { requests: number; errors: number; inputTokens: number; outputTokens: number; cacheReadTokens: number }>()
  readonly totals = { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }
  private quota: AgQuota = { windows: [] }
  private quotaCheckedAt = 0
  private quotaCheck?: Promise<AgQuota>
  private statusRefresh?: Promise<void>
  private statusCheckedAt = 0
  private providerError?: string
  private readonly shutdown = new AbortController()
  private server?: Server
  private initialization?: Promise<void>
  private models: string[] = []
  private checkedAt = 0
  private verifying?: Promise<void>
  private checking?: Promise<string[]>
  private closing?: Promise<void>
  readonly maxClientToolCalls = agClientToolCallLimit()
  maxAttachmentBytes = 32 * 1024 * 1024
  constructor(readonly options: AntigravityOptions = {}) {
    this.plugins = new AgPlugins(options.plugins, options.pluginPaths)
    this.executable = options.executable ?? "agy"
    this.maxConcurrent = options.maxConcurrent ?? 4
    this.turnTimeoutMs = options.turnTimeoutMs ?? 300_000
    if (!Number.isSafeInteger(this.turnTimeoutMs) || this.turnTimeoutMs <= 0 || this.turnTimeoutMs > 2_147_483_647) throw new Error("Antigravity model phase deadline must be an integer from 1 to 2147483647 ms")
    this.pendingToolTimeoutMs = options.pendingToolTimeoutMs ?? 60_000
    for (const value of [this.maxConcurrent, this.pendingToolTimeoutMs]) if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Antigravity limits must be positive integers")
    this.turnMaxDurationMs = options.turnMaxDurationMs ?? 7_200_000
    if (!Number.isSafeInteger(this.turnMaxDurationMs) || this.turnMaxDurationMs <= 0 || this.turnMaxDurationMs > 2_147_483_647) throw new Error("Antigravity absolute turn deadline must be an integer from 1 to 2147483647 ms")
    this.idleConversationMs = options.idleConversationMs ?? this.pendingToolTimeoutMs
    // The new option has its own range; leaving it unset retains every
    // previously accepted tool deadline rather than adding a startup refusal.
    if (options.idleConversationMs !== undefined && (!Number.isSafeInteger(this.idleConversationMs) || this.idleConversationMs <= 0 || this.idleConversationMs > 86_400_000)) throw new Error("Antigravity idle conversation time must be an integer from 1 to 86400000 ms")
    this.state = options.statePath ? new AgState(options.statePath) : undefined
    try {
    this.nativeSessions = this.state && options.statePath ? new AgNativeSessions(this.state, options.statePath, options) : undefined
    for (const json of this.state?.list('exchanges').reverse() ?? []) this.record(exchangeSchema.parse(JSON.parse(json)), false)
    for (const json of this.state?.list('native') ?? []) this.nativeActivity.push(nativeSchema.parse(JSON.parse(json)))
    } catch (error) { this.state?.close(); throw error }
    this.childEnv = { ...process.env }
    this.childEnv.AGY_CLI_AUTO_COMPACT_OVERRIDE ??= "100%"
    for (const key of Object.keys(this.childEnv)) if (/^(GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_GENAI_USE_.*|GOOGLE_GEMINI_BASE_URL|ANTHROPIC_.*|OPENAI_.*|OPENROUTER_.*|AZURE_OPENAI_.*|MERIDIAN_API_KEY)$/.test(key)) delete this.childEnv[key]
  }
  record(exchange: AgExchange, persist = true): void {
    if (persist) try { this.state?.put('exchanges', exchange.requestId, '', JSON.stringify(exchange), Date.now() + 30 * 86400000, 10000, 8 * 1024 * 1024) } catch (error) { this.stateError = String(error) }
    this.requests.unshift(exchange)
    this.requests.length = Math.min(this.requests.length, 500)
    const minute = Math.floor(exchange.timestamp / 60000)
    const bucket = this.activityBuckets.get(minute) ?? { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }
    bucket.requests++; if (exchange.status >= 400) bucket.errors++
    bucket.inputTokens += exchange.inputTokens; bucket.outputTokens += exchange.outputTokens; bucket.cacheReadTokens += exchange.cacheReadTokens
    this.activityBuckets.set(minute, bucket)
    this.activity()
    this.totals.requests++; if (exchange.status >= 400) this.totals.errors++
    this.totals.inputTokens += exchange.inputTokens; this.totals.outputTokens += exchange.outputTokens; this.totals.cacheReadTokens += exchange.cacheReadTokens
  }
  activity() {
    const oldest = Math.floor(Date.now() / 60000) - 59
    const result = { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }
    for (const [minute, bucket] of this.activityBuckets) {
      if (minute < oldest) { this.activityBuckets.delete(minute); continue }
      for (const key of Object.keys(result) as Array<keyof typeof result>) result[key] += bucket[key]
    }
    return result
  }
  providerFacts() {
    if (!this.draining && !this.statusRefresh && Date.now() - this.statusCheckedAt >= 10000) {
      this.statusCheckedAt = Date.now()
      this.statusRefresh = Promise.all([this.accountQuota(), this.availableModels()]).then(() => { this.providerError = undefined }).catch(error => { this.providerError = error instanceof Error ? error.message : String(error) }).finally(() => { this.statusRefresh = undefined })
    }
    return { quota: this.quota, models: this.models, error: this.providerError || this.quota.error, loading: !this.quota.fetchedAt && !this.quota.error && !this.providerError }
  }
  async accountQuota(): Promise<AgQuota> {
    if (Date.now() - this.quotaCheckedAt < (this.quota.error ? 10_000 : 60_000)) return this.quota
    this.quotaCheck ??= (async () => {
      try {
        await this.verifyAccount()
        const result = await exec(this.executable, ["-p", "/usage", "--output-format", "json"], { env: this.childEnv, timeout: 20_000, maxBuffer: 1024 * 1024, signal: this.shutdown.signal })
        const groups = quotaSchema.parse(JSON.parse(result.stdout)).command.data.groups
        const windows = groups.flatMap(group => group.buckets.map(bucket => ({ type: bucket.id, group: group.name, utilization: 1 - bucket.remaining_fraction, resetsAt: Date.parse(bucket.reset_time) })))
        if (windows.some(window => !Number.isFinite(window.resetsAt))) throw new Error("CLI returned an invalid quota reset time")
        this.quota = { fetchedAt: Date.now(), windows }
      } catch (error) { this.quota = { ...this.quota, error: error instanceof Error ? error.message : String(error) } }
      this.quotaCheckedAt = Date.now()
      return this.quota
    })().finally(() => { this.quotaCheck = undefined })
    return this.quotaCheck
  }
  private accountRetryAt = 0
  async verifyAccount(): Promise<void> {
    if (this.shutdown.signal.aborted) throw new AntigravityError("Antigravity is shutting down", 503, "api_error")
    const retryAfter = Math.ceil((this.accountRetryAt - Date.now()) / 1000)
    if (retryAfter > 0) throw new AntigravityError(`Antigravity account checks are cooling down after a CLI failure; retry in ${retryAfter} seconds. No model request was sent.`, 503, "api_error", retryAfter)
    this.verifying ??= this.verifyAccountOnce().catch(error => this.probeFailed(error)).finally(() => { this.verifying = undefined })
    return this.verifying
  }
  private probeFailed(error: unknown): never {
    if (error instanceof ProbeFailure && error.reason !== 'cancelled') {
      this.accountRetryAt = Date.now() + 5000
      throw new AntigravityError(error.message + '; retry after 5 seconds. Check that agy --version, agy -p /config and agy models work in your terminal.', 503, "api_error", 5)
    }
    throw error
  }
  private async verifyAccountOnce(): Promise<void> {
    if (process.platform === "win32" && !this.options.allowUnverifiedWindows) throw new Error("Windows Antigravity transport is awaiting authenticated live verification; set antigravity.allowUnverifiedWindows only for the platform acceptance gate")
    const options = { env: this.childEnv, signal: this.shutdown.signal }
    this.cliVersion = (await readAgProbe(this.executable, "version", options)).trim()
    // Validate the binary before asking it to inspect subscription configuration.
    if (this.cliVersion !== AG_VALIDATED_CLI_VERSION) throw new Error(`Unsupported agy version ${this.cliVersion}; this Meridian build validates agy ${AG_VALIDATED_CLI_VERSION}. Validate a CLI upgrade before updating the compatibility gate.`)
    const config = await readAgProbe(this.executable, "configuration", options)
    // agy 1.5.5 through 1.5.27 print the effective settings as a TSV block inside `response`,
    // replacing 1.2.7's command.data.config envelope. An explicit `false` credits
    // row is required: a missing or malformed row is indeterminate, not verified disabled.
    const envelope = z.object({ status: z.string(), response: z.string() }).parse(JSON.parse(config))
    if (envelope.status !== "SUCCESS") throw new Error(`Antigravity subscription configuration check returned status "${envelope.status}"; configure agy first`)
    const settings = new Map(envelope.response.split("\n").filter(line => line.includes("\t")).map(line => [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)] as const))
    const setting = (key: string): string | undefined => settings.get(key)
    const customModels = setting("customModelsConfig")?.trim() ?? ""
    if (customModels && customModels !== "{}") throw new Error("Antigravity custom model providers must be disabled for subscription-only access")
    if (setting("modelProvider")?.trim() || setting("gcp")?.trim() || setting("useG1Credits") !== "false") throw new Error("Antigravity requires default account authentication with paid overage credits disabled; configure agy first")
  }
  async availableModels(): Promise<string[]> {
    if (Date.now() - this.checkedAt < 60_000) return this.models
    this.checking ??= (async () => {
      await this.verifyAccount()
      const output = await readAgProbe(this.executable, "models", { env: this.childEnv, signal: this.shutdown.signal }).catch(error => this.probeFailed(error))
      const models = output.split("\n").filter(line => line.includes("\t")).map(line => line.split("\t")[0]!).filter(Boolean)
      if (!models.length) throw new Error("No account models available; sign in using agy")
      this.models = models; this.checkedAt = Date.now(); return models
    })().finally(() => { this.checking = undefined })
    return this.checking
  }
  async initialize(): Promise<void> {
    this.initialization ??= (async () => {
      await this.plugins.init()
      await this.availableModels()
      if (this.options.allowNativeBrowser) {
        try {
          const version = await exec(this.options.browserMcpExecutable ?? "chrome-devtools-mcp", ["--version"], { env: this.childEnv, timeout: 10000, maxBuffer: 65536, signal: this.shutdown.signal })
          if (version.stdout.trim() !== "1.9.0") throw new Error("Expected Chrome DevTools MCP 1.9.0")
        } catch (error) {
          throw new Error("Native browser requires installed chrome-devtools-mcp@1.9.0 and Chrome; configure MERIDIAN_AGY_BROWSER_MCP_PATH if it is not on PATH: " + String(error))
        }
      }
      if (this.draining) throw new Error("Antigravity is shutting down")
      this.server = createServer((req, res) => { void this.handleMcp(req, res) })
      await new Promise<void>((resolve, reject) => {
        this.server!.once("error", reject)
        this.server!.listen(0, "127.0.0.1", resolve)
      })
      const address = this.server.address()
      if (!address || typeof address === "string") throw new Error("Cannot bind MCP listener")
      this.mcpUrl = `http://127.0.0.1:${address.port}`
    })().catch(error => { this.initialization = undefined; throw error })
    return this.initialization
  }
  async create(request: AgRequest, signal?: AbortSignal): Promise<AntigravityRun> {
    if (this.draining) throw new AntigravityError("Antigravity is shutting down", 503, "api_error")
    if (((request.tools.length && request.tool_choice?.type !== "none") || hasAgImages(request.messages)) && !this.options.allowToolBridge) throw new AntigravityError("Client tools and images require explicit MERIDIAN_AGY_ALLOW_TOOL_BRIDGE=1; see the Antigravity guide")
    const reusable = [...this.runs.values()].find(run => run.matches(request))
    if (reusable?.fitsContinuation(request)) {
      try { await reusable.resume(request, signal); return reusable }
      catch (error) { if (!isPromptTooLong(error)) throw error }
    }
    const reclaim = reusable ?? (this.runs.size + this.preparing >= this.maxConcurrent
      ? [...this.runs.values()].find(run => run.reclaimable) : undefined
    )
    if (this.runs.size + this.preparing >= this.maxConcurrent && !reclaim) throw new AntigravityError("Antigravity process capacity is full with active requests", 429, "rate_limit_error", 5)
    // Reserve admission and claim the idle process synchronously, before waiting
    // for exit. Concurrent admissions cannot reclaim the same process or exceed capacity.
    this.preparing++
    if (reclaim) {
      reclaim.busy = true
      reclaim.abort(new AntigravityError("Idle tool process reclaimed; completed history can be replayed", 409), "reclaimed")
    }
    try {
      if (reclaim) await reclaim.settled
      await this.initialize()
      // Model discovery may be cached, subscription/provider authorization cannot be.
      await this.verifyAccount()
      if (!(await this.availableModels()).includes(request.model)) throw new AntigravityError("Unknown Antigravity model; use GET /v1/models for account model slugs")
      if (this.draining) throw new AntigravityError("Antigravity is shutting down", 503, "api_error")
      if (signal?.aborted) throw new AntigravityError("Request cancelled", 499, "api_error")
      const restored = !reusable && estimateAgTokens(request).input_tokens + (request.max_tokens ?? 8192) + 32 <= this.historyLimits.contextBudget(request.model) ? this.nativeSessions?.claim(request) : undefined
      const run = new AntigravityRun(this, request, restored)
      if (restored) this.restored++
      this.runs.set(run.id, run)
      const cancel = () => run.abort(new AntigravityError("Request cancelled", 499, "api_error"))
      signal?.addEventListener("abort", cancel, { once: true })
      try { await run.start() } finally { signal?.removeEventListener("abort", cancel) }
      return run
    } finally { this.preparing-- }
  }
  private async handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let rpcId: string | number | undefined
    try {
      const run = this.runs.get((req.url ?? "").slice(1))
      if (!run) return reply(res, 404, { error: "Unknown turn" })
      if (req.method !== "POST") return reply(res, 405, {})
      // Decode only after joining bytes: a UTF-8 character may span HTTP chunks.
      const chunks: Buffer[] = []
      let bytes = 0
      for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        bytes += buffer.length
        if (bytes > 1024 * 1024) throw new Error("MCP body too large")
        chunks.push(buffer)
      }
      const raw = Buffer.concat(chunks, bytes).toString("utf8")
      if (req.headers.origin) return reply(res, 403, { error: "Browser origins are not allowed" })
      const rpc = rpcSchema.parse(JSON.parse(raw)); rpcId = rpc.id
      if (rpc.id === undefined) { res.writeHead(202); res.end(); return }
      let session = req.headers["mcp-session-id"]
      if (Array.isArray(session)) throw new Error("Invalid MCP session header")
      if (rpc.method === "initialize") {
        if (run.rpcSessions.size >= 64) throw new Error("Too many MCP sessions")
        session = randomUUID()
        run.rpcSessions.add(session)
      } else if (session && !run.rpcSessions.has(session)) throw new Error("Unknown MCP session")
      else if (run.rpcSessions.size && !session) throw new Error("MCP session header required after initialization")
      if (session) res.setHeader("mcp-session-id", session)
      const scopedId = session ? session + ":" + typeof rpc.id + ":" + rpc.id : rpc.id
      let result: unknown
      const parallel = parallelAgTool(run.request)
      const tools = [...availableAgTools(run.request), ...(parallel ? [parallel] : [])]
      if (rpc.method === "initialize") result = { protocolVersion: rpc.params?.protocolVersion ?? "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "meridian-client-tools", version: "1" } }
      else if (rpc.method === "tools/list") result = { tools: tools.map(t => ({ name: t.name, description: t.description ?? t.name, inputSchema: t.input_schema })) }
      else if (rpc.method === "tools/call") {
        const params = toolParams.parse(rpc.params)
        if (!tools.some(tool => tool.name === params.name)) throw new Error("Unknown client tool")
        const value = await (params.name === parallel?.name ? run.dispatchBatch(scopedId, params.arguments) : run.dispatchCall(scopedId, params.name, params.arguments))
        // CLI adds timing prose around MCP responses. An explicit JSON envelope
        // preserves the boundary between exact client bytes and harness metadata.
        result = { content: [{ type: "text", text: value.mcpText ?? await run.mcpToolText(value) }], isError: value.is_error ?? false }
      } else return reply(res, 200, { jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Method not found" } })
      reply(res, 200, { jsonrpc: "2.0", id: rpc.id, result })
    } catch (error) { reply(res, 200, { jsonrpc: "2.0", id: rpcId ?? null, error: { code: -32603, message: String(error) } }) }
  }
  close(): Promise<void> {
    this.closing ??= this.closeOnce()
    return this.closing
  }
  private async closeOnce(): Promise<void> {
    this.draining = true
    this.shutdown.abort()
    // Initialization can be awaiting account checks while close is called.
    await Promise.allSettled([this.initialization, this.statusRefresh, this.quotaCheck, this.verifying, this.checking])
    const runs = [...this.runs.values()]
    for (const run of runs) run.abort(new AntigravityError("Antigravity backend stopped", 503, "api_error"), run.active ? "failed" : "retired")
    await Promise.all([...runs.map(run => run.settled), ...this.settling])
    if (this.server) {
      const stopped = new Promise<void>((resolve, reject) => this.server!.close(error => error && "code" in error && error.code !== "ERR_SERVER_NOT_RUNNING" ? reject(error) : resolve()))
      this.server.closeAllConnections()
      await stopped
    }
  }
}

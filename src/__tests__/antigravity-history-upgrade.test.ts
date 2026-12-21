import { expect, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { blocks, contractKey, parseAgRequest, stable, type AgMessage } from "../proxy/backends/antigravityProtocol"
import { AgCompletedAnswers, type AgCompletedAnswer } from "../proxy/backends/antigravityReplay"
import { AntigravityRuntime } from "../proxy/backends/antigravityRuntime"
import { AgNativeSessions } from "../proxy/backends/antigravitySessions"
import { AgState } from "../proxy/backends/antigravityState"

const digest = (value: string) => createHash("sha256").update(value).digest("hex")
const oldHistory = (messages: AgMessage[]) => stable(messages.map(message => ({ role: message.role, content: blocks(message) })))
const request = parseAgRequest({ model: "fixture-model", max_tokens: 100, messages: [
  { role: "user", content: "look up the record" },
  { role: "assistant", content: [{ type: "text", text: "Checking the record.\n" }, { type: "tool_use", id: "call", name: "lookup", input: {} }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "call", content: "synthetic receipt" }] },
] })
const answer: AgCompletedAnswer = {
  id: "msg_saved", type: "message", role: "assistant", model: "fixture-model",
  content: [{ type: "text", text: "synthetic receipt" }], stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
}
const exact = [contractKey(request), oldHistory(request.messages), request.tool_choice]
const expiry = () => Date.now() + 60_000

test("reuses saved answers and retains uncertain outcomes written before history normalization", () => {
  const directory = mkdtempSync(join(tmpdir(), "agy-history-upgrade-"))
  const state = new AgState(join(directory, "state.sqlite"))
  try {
    const scope = "fixture-scope"
    const fingerprint = digest(stable(exact))
    const response = JSON.stringify({ input: [fingerprint], response: answer })
    state.put("completed-answers", digest(stable([scope, ...exact])), scope, response, expiry(), 128, 1024 * 1024)
    state.put("completed-answers", digest(stable([scope, "request", "explicit"])), scope, response, expiry(), 128, 1024 * 1024)
    state.put("unfinished-requests", digest(stable([scope, "request", "uncertain"])), scope, fingerprint, expiry(), 128, 65536)
    const store = new AgCompletedAnswers(state)
    expect(store.get(request, scope)).toEqual(answer)
    expect(store.get(request, scope, "explicit")).toEqual(answer)
    expect(() => store.claim(request, scope, "uncertain")).toThrow("outcome is uncertain")
    expect(() => store.get({ ...request, model: "other-model" }, scope, "explicit")).toThrow("different request")
    expect(() => store.claim({ ...request, model: "other-model" }, scope, "uncertain")).toThrow("different request")
  } finally {
    state.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test("claims a native-session prefix written with the old exact key", () => {
  const directory = mkdtempSync(join(tmpdir(), "agy-native-upgrade-"))
  const path = join(directory, "state.sqlite")
  const state = new AgState(path)
  try {
    const sessions = new AgNativeSessions(state, path, {})
    const workspace = join(sessions.directory, "conversation-fixture")
    mkdirSync(workspace)
    const count = request.messages.length - 1
    const snapshot = { conversationId: randomUUID(), workspace, count }
    const legacy = digest(contractKey(request) + oldHistory(request.messages.slice(0, count)))
    state.put("native-sessions", legacy, "", JSON.stringify(snapshot), expiry(), 128, 1024 * 1024)
    expect(sessions.claim(request)).toEqual(snapshot)
    expect(sessions.claim(request)).toBeUndefined()
  } finally {
    state.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test("consumes an exact continuation retry permit written before history normalization", () => {
  const directory = mkdtempSync(join(tmpdir(), "agy-continuation-upgrade-"))
  const runtime = new AntigravityRuntime({ statePath: join(directory, "state.sqlite") })
  try {
    const legacy = digest(contractKey(request) + oldHistory(request.messages) + stable(request.tool_choice))
    runtime.state!.put("interrupted-continuations", legacy, "", "true", expiry(), 256, 65536)
    expect(runtime.canRetryContinuation(request)).toBe(true)
    expect(runtime.canRetryContinuation({ ...request, model: "other-model" })).toBe(false)
    runtime.forgetInterruptedContinuation(request)
    expect(runtime.canRetryContinuation(request)).toBe(false)
  } finally {
    runtime.state!.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

import { beforeEach, describe, expect, it } from "bun:test"
import { installSdkMock } from "./sdkMock"
import { installLoggerMock } from "./loggerMock"
import { installMcpToolsMock } from "./mcpToolsMock"
import { assistantMessage, messageStart, textBlockStart, textDelta, blockStop, messageDelta, messageStop, withMockSdkSessionId } from "./helpers"

type QueryInput = { prompt: unknown; options?: { sessionId?: string; resume?: string; resumeSessionAt?: string } }
let captured: QueryInput[] = []
let structuredInputs: unknown[] = []
installSdkMock(() => ({
  query: (input: QueryInput) => {
    captured.push(input)
    return (async function* () {
      if (input.prompt && typeof input.prompt === "object" && Symbol.asyncIterator in input.prompt) {
        for await (const message of input.prompt as AsyncIterable<unknown>) structuredInputs.push(message)
      }
      for (const message of [messageStart(), textBlockStart(0), textDelta(0, "ok"), blockStop(0), messageDelta(), messageStop(), assistantMessage([{ type: "text", text: "ok" }])]) {
        yield withMockSdkSessionId(message, input.options)
      }
    })()
  },
  createSdkMcpServer: () => ({ type: "sdk", name: "test", instance: {} }),
  tool: () => ({}),
}), "proxy-undo-gap.test.ts")
installLoggerMock(() => ({ claudeLog: () => {}, withClaudeLogContext: (_context: unknown, fn: () => unknown) => fn() }))
installMcpToolsMock(() => ({ createOpencodeMcpServer: () => ({ type: "sdk", name: "opencode", instance: {} }) }))

const { createProxyServer, clearSessionCache } = await import("../proxy/server")
const { storeSession } = await import("../proxy/session/cache")
const { diagnosticLog } = await import("../telemetry")
const original = Array.from({ length: 9 }, (_, index) => ({
  role: index % 2 === 0 ? "user" : "assistant", content: `original ${index}`,
}))

describe("undo gap delivery over HTTP (#817)", () => {
  beforeEach(async () => { captured = []; await clearSessionCache(); diagnosticLog.clear() })
  for (const stream of [false, true]) {
    for (const shape of ["single user", "split user", "edited assistant"] as const) {
      it(`preserves the ${shape} replacement (stream=${stream})`, async () => {
        const gap = shape === "edited assistant"
        const key = `undo-gap-${crypto.randomUUID()}`
        await storeSession(key, original, "sdk-source", undefined,
          original.map((message, index) => message.role === "assistant" ? `uuid-${index}` : null))
        const tail = { role: "user", content: "What is the marker?" }
        const messages = original.slice(0, 4)
        const reminder = "<system-reminder>The new context note contains INDIGO_SPLIT.</system-reminder>"
        if (gap) {
          messages.push({ role: "user", content: "The new marker is INDIGO_817" },
            { role: "assistant", content: "Acknowledged the replacement" })
        } else if (shape === "split user") {
          messages.push({ role: "user", content: reminder })
        }
        messages.push(tail)
        const { app } = createProxyServer({ port: 0, host: "127.0.0.1", silent: true })
        const response = await app.fetch(new Request("http://localhost/v1/messages", {
          method: "POST", headers: { "Content-Type": "application/json", "x-opencode-session": key },
          body: JSON.stringify({ model: "haiku", stream, messages }),
        }))
        expect(response.status).toBe(200)
        const body = await response.text()
        if (stream) {
          expect(body).toContain("event: message_stop")
          expect(body).not.toContain("event: error")
        }
        expect(captured).toHaveLength(1)
        expect(typeof captured[0]!.prompt).toBe("string")
        if (gap) {
          expect(captured[0]!.options?.resume).toBeUndefined()
          expect(captured[0]!.options?.resumeSessionAt).toBeUndefined()
          expect(captured[0]!.prompt).toContain("INDIGO_817")
          expect(captured[0]!.prompt).toContain("Acknowledged the replacement")
          expect(captured[0]!.prompt).toContain("original 0")
          const diagnostics = diagnosticLog.getRecent().map(entry => entry.message).join("\n")
          expect(diagnostics).toContain("reason=undo-gap")
          expect(diagnostics).not.toContain("INDIGO_817")
        } else {
          expect(captured[0]!.options?.resume).toBe("sdk-source")
          expect(captured[0]!.options?.resumeSessionAt).toBe("uuid-3")
          const prompt = String(captured[0]!.prompt)
          if (shape === "split user") {
            expect(prompt).toContain(reminder)
            expect(prompt).toContain(tail.content)
            expect(prompt.indexOf(reminder)).toBeLessThan(prompt.indexOf(tail.content))
            expect(prompt).not.toContain("original 0")
          } else {
            expect(prompt).toBe(tail.content)
          }
        }
      })
    }
  }
})

describe("undo after a retained tool result (#1508)", () => {
  beforeEach(async () => { captured = []; structuredInputs = []; await clearSessionCache() })
  for (const stream of [false, true]) {
    it(`rolls back before the native result and delivers it with the question (stream=${stream})`, async () => {
      const key = `undo-tool-result-${crypto.randomUUID()}`
      const call = { type: "tool_use", id: "tool-read", name: "read", input: { path: "fixture" } }
      const result = { type: "tool_result", tool_use_id: call.id, content: "fixture value" }
      const prefix = [original[0]!, { role: "assistant", content: [call] }, { role: "user", content: [result] }]
      const question = "What was the fixture value?"
      await storeSession(key, [...prefix, ...original.slice(3)], "sdk-source", undefined, [null, "tool-checkpoint", null])
      const { app } = createProxyServer({ port: 0, host: "127.0.0.1", silent: true })
      const response = await app.fetch(new Request("http://localhost/v1/messages", {
        method: "POST", headers: { "Content-Type": "application/json", "x-meridian-agent": "pi", "x-session-affinity": key },
        body: JSON.stringify({ model: "haiku", stream, messages: [...prefix, { role: "user", content: question }] }),
      }))
      expect(response.status).toBe(200)
      const wire = await response.text()
      if (stream) {
        expect(wire).toContain("event: message_stop")
        expect(wire).not.toContain("event: error")
      }
      expect(captured).toHaveLength(1)
      expect(captured[0]!.options?.resume).toBe("sdk-source")
      expect(captured[0]!.options?.resumeSessionAt).toBe("tool-checkpoint")
      expect(structuredInputs).toEqual([{
        type: "user", message: { role: "user", content: [result, { type: "text", text: question }] }, parent_tool_use_id: null,
      }])
    })
  }
})

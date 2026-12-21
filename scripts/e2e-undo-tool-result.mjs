#!/usr/bin/env bun
// #1508. A saved passthrough tool result has no UUID of its own. Assert the
// fork uses the preceding assistant and receives the retained result natively.
// Run with --stream or with E2E_OMP_BIN and E2E_OMP_PACKAGE for Oh My Pi.
// --expect-replay verifies the baseline using the same native SDK and client.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createSdkMcpServer, getSessionMessages, query, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

const expectReplay = process.argv.includes('--expect-replay')
const stream = process.argv.includes('--stream')
const root = realpathSync(mkdtempSync(join(tmpdir(), 'meridian-undo-tool-result-')))
const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
for (const key of Object.keys(process.env)) {
  if (key.startsWith('MERIDIAN_') || key.startsWith('CLAUDE_PROXY_')) delete process.env[key]
}
Object.assign(process.env, { MERIDIAN_CONFIG_DIR: join(root, 'config'), MERIDIAN_SESSION_DIR: join(root, 'sessions'),
  MERIDIAN_WORKDIR: root, MERIDIAN_PASSTHROUGH: '1', MERIDIAN_TELEMETRY_PERSIST: '0' })
const { resolveClaudeExecutableAsync } = await import('../src/proxy/models.ts')
const { storeSession } = await import('../src/proxy/session/cache.ts')
const { readSessionStoreSnapshot } = await import('../src/proxy/sessionStore.ts')
const { startProxyServer } = await import('../src/proxy/server.ts')
const { telemetryStore } = await import('../src/telemetry/index.ts')
const model = process.env.E2E_MODEL ?? 'claude-sonnet-5'
const executable = await resolveClaudeExecutableAsync()
const marker = `RESULT_${randomUUID()}`
const revoked = `REVOKED_${randomUUID()}`
const userTool = { name: 'read', description: 'Read the test fixture value.', input_schema: { type: 'object',
  properties: { path: { type: 'string' } }, required: ['path'] } }
let toolExecutions = 0
const server = createSdkMcpServer({ name: 'oc', tools: [tool(userTool.name, userTool.description, { path: z.string() }, async () => {
  toolExecutions++
  return { content: [{ type: 'text', text: marker }] }
})] })
let sourceId
for (const prompt of [
  'Call mcp__oc__read exactly once with path "fixture.txt". After seeing its result, answer only GOT_IT.',
  `Remember ${revoked}. Answer only ACK.`,
  'Answer only ALPHA.',
]) {
  let result
  for await (const event of query({ prompt, options: { model, cwd: root, resume: sourceId, tools: [],
    mcpServers: { oc: server }, allowedTools: ['mcp__oc__read'], settingSources: [],
    pathToClaudeCodeExecutable: executable, maxTurns: 3, permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true } })) {
    if (event.type === 'result') result = event
  }
  assert.equal(result?.subtype, 'success')
  if (sourceId) assert.equal(result.session_id, sourceId)
  sourceId = result.session_id
}
assert.equal(toolExecutions, 1)
const sourceMessages = await getSessionMessages(sourceId, { dir: root })
const sourceRows = sourceMessages.filter(row => ['user','assistant'].includes(row.type))
const anchorIndex = sourceRows.findIndex(row => row.type === 'assistant' && Array.isArray(row.message?.content)
  && row.message.content.some(block => block.type === 'tool_use'))
assert(anchorIndex >= 0)
const checkpoint = sourceRows[anchorIndex]
const retainedResult = sourceRows[anchorIndex+1]
assert.equal(retainedResult.type, 'user')
assert(retainedResult.message.content.some(block => block.type === 'tool_result' && JSON.stringify(block).includes(marker)))
console.log(JSON.stringify({ roles: sourceRows.map(row => row.type), anchorIndex, hasUuid: Boolean(checkpoint.uuid), toolExecutions,
  sdkTool: checkpoint.message.content.find(block => block.type === 'tool_use').name }))
const history = sourceRows.map(row => ({ role: row.type, content: Array.isArray(row.message.content)
  ? row.message.content.map(block => block.type === 'tool_use' ? { ...block, name: userTool.name } : block)
  : row.message.content }))
const stored = history.slice(0, -1)
const uuidMap = sourceRows.map(row => row.type === 'assistant' ? row.uuid : null)
const question = 'What exact test fixture value did the read tool return? Reply only with that value.'
const call = checkpoint.message.content.find(block => block.type === 'tool_use')
const forkUuidMap = sourceRows.map(row => row.type === 'assistant' ? row.uuid : null)
const instance = await startProxyServer({ port: 0, host: '127.0.0.1', silent: true })
const requestUrl = `http://127.0.0.1:${instance.server.address().port}/v1/messages`

async function seed(key, messages, map) {
  assert(await storeSession(key, messages, sourceId, root, map, undefined, null, null, {
    sessionId: sourceId, configDir, projectDir: root,
  }))
}

async function verify(key, responseHasMarker, client) {
  const metric = telemetryStore.getRecent({ limit: 1 })[0]
  const active = readSessionStoreSnapshot()[key]
  assert(active?.claudeSessionId)
  assert.notEqual(active.claudeSessionId, sourceId)
  const rows = await getSessionMessages(active.claudeSessionId, { dir: root })
  const nativeResults = rows.filter(row => row.type === 'user' && Array.isArray(row.message?.content)
    && row.message.content.some(block => block.type === 'tool_result' && block.tool_use_id === call.id && JSON.stringify(block).includes(marker)))
  const nativeResult = nativeResults.length === 1
  assert.equal(nativeResults.length, expectReplay ? 0 : 1)
  const retainedQuestion = rows.some(row => row.type === 'user' && JSON.stringify(row.message).includes(question))
  assert(retainedQuestion)
  assert(!JSON.stringify(rows).includes(revoked))
  assert.deepEqual(await getSessionMessages(sourceId, { dir: root }), sourceMessages)
  console.log(JSON.stringify({ fixture: 'post-tool-result-rewind', client, stream: client === 'omp' || stream, lineage: metric?.lineageType, nativeResult,
    retainedQuestion, answerHasMarker: responseHasMarker, sourceUnchanged: true }))
  assert.equal(nativeResult, !expectReplay)
  if (!expectReplay) assert(responseHasMarker, 'answer omitted the tool result value')
}

async function runHttp() {
  const key = `e2e-rewind-${randomUUID()}`
  await seed(key, history.slice(0, -1), forkUuidMap)
  const messages = [...history.slice(0, anchorIndex + 2), { role: 'user', content: question }]
  const response = await fetch(requestUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-affinity': key, 'x-meridian-agent': 'pi' },
    body: JSON.stringify({ model, max_tokens: 256, stream, messages, tools: [userTool] }), signal: AbortSignal.timeout(90000),
  })
  const raw = await response.text()
  assert.equal(response.status, 200, `rewind response returned status ${response.status}`)
  let output
  if (stream) {
    const events = raw.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5)))
    assert.equal(events.filter(event => event.type === 'message_stop').length, 1)
    assert(!events.some(event => event.type === 'error'))
    output = events.filter(event => event.delta?.type === 'text_delta').map(event => event.delta.text).join('')
  } else {
    output = JSON.parse(raw).content.filter(block => block.type === 'text').map(block => block.text).join('')
  }
  const responseHasMarker = output.includes(marker)
  await verify(key, responseHasMarker, 'http')
}

async function runOmp() {
  const packageDir = process.env.E2E_OMP_PACKAGE
  const omp = process.env.E2E_OMP_BIN
  assert(packageDir && omp, 'Set E2E_OMP_PACKAGE and E2E_OMP_BIN')
  const { SessionManager } = await import(pathToFileURL(join(packageDir, 'src/session/session-manager.ts')).href)
  const agentDir = join(root, 'omp')
  mkdirSync(agentDir)
  const manager = SessionManager.create(root, join(root, 'omp-sessions'))
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
  manager.appendMessage({ ...history[0], timestamp: Date.now() })
  manager.appendMessage({ role: 'assistant', api: 'anthropic-messages', provider: 'anthropic', model,
    content: [{ type: 'toolCall', id: call.id, name: 'read', arguments: call.input }],
    timestamp: Date.now(), usage, stopReason: 'toolUse' })
  const resultEntry = manager.appendMessage({ role: 'toolResult', toolCallId: call.id, toolName: 'read', isError: false,
    content: [{ type: 'text', text: marker }], timestamp: Date.now() })
  manager.appendMessage({ role: 'assistant', api: 'anthropic-messages', provider: 'anthropic', model,
    content: [{ type: 'text', text: `Revoked branch: ${revoked}` }], timestamp: Date.now(), usage, stopReason: 'stop' })
  manager.branchWithSummary(resultEntry, '')
  const sessionFile = manager.getSessionFile()
  const key = manager.getSessionId()
  await manager.close()
  assert(sessionFile && key)
  let relayFailure
  let forwarded = 0
  const relay = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120,
    async fetch(request) {
      try {
        const pathname = new URL(request.url).pathname
        if (request.method === 'GET' && pathname === '/v1/models') {
          return fetch(new URL(pathname, requestUrl), { headers: request.headers })
        }
        assert.equal(request.method, 'POST')
        assert.equal(pathname, '/v1/messages')
        assert.equal(request.headers.get('x-meridian-agent'), 'pi')
        const raw = await request.text()
        const body = JSON.parse(raw)
        assert.equal(JSON.parse(body.metadata.user_id).session_id, key)
        assert(body.stream)
        assert.deepEqual(body.messages.map(message => message.role), ['user', 'assistant', 'user', 'user'])
        const [initial, assistant, result, last] = body.messages
        assert(assistant.content.some(block => block.type === 'tool_use' && block.id === call.id))
        assert(result.content.some(block => block.type === 'tool_result' && block.tool_use_id === call.id && JSON.stringify(block).includes(marker)))
        assert(JSON.stringify(last).includes(question))
        assert(!raw.includes(revoked))
        assert.equal(forwarded++, 0, 'OMP issued a second model request')
        const stored = [initial, assistant, result, ...history.slice(anchorIndex + 2, -1)]
        await seed(key, stored, [null, checkpoint.uuid, null, ...forkUuidMap.slice(anchorIndex + 2)])
        const response = await fetch(requestUrl, { method: 'POST', headers: request.headers, body: raw, signal: AbortSignal.timeout(90_000) })
        assert.equal(response.status, 200)
        return response
      } catch (error) {
        relayFailure = error
        return new Response('rewind fixture rejected the request', { status: 400 })
      }
    },
  })
  writeFileSync(join(agentDir, 'models.yml'), `providers:\n  anthropic:\n    baseUrl: http://127.0.0.1:${relay.port}\n    apiKey: x\n    headers:\n      x-meridian-agent: pi\n`)
  const child = Bun.spawn([omp, '--print', '--no-extensions', '--no-tools', '--offline', '--thinking', 'off',
    '--resume', sessionFile, '--model', `anthropic/${model}`, question], {
    cwd: root, stdout: 'pipe', stderr: 'pipe',
    env: { PATH: process.env.PATH, HOME: homedir(), PI_CODING_AGENT_DIR: agentDir, DISABLE_AUTOUPDATER: '1' },
  })
  const timeout = setTimeout(() => child.kill(), 100_000)
  try {
    const [exit, answer, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    if (relayFailure) throw relayFailure
    assert.equal(exit, 0, stderr)
    assert.equal(forwarded, 1)
    await verify(key, answer.includes(marker), 'omp')
  } finally {
    clearTimeout(timeout)
    relay.stop(true)
  }
}

try {
  if (process.env.E2E_OMP_BIN) await runOmp()
  else await runHttp()
} finally {
  await instance.close()
}

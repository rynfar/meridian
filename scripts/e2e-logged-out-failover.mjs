#!/usr/bin/env bun
// Actual proxy, SDK and Claude CLI, no account and no model calls: does the
// pool get past an account that is logged out?
//
// An authentication error is not a failover error, so a logged-out account
// between a refused one and a healthy one used to end the request: the client
// got the CLI's login error and the healthy account was never asked.
//
// The refused and the healthy account are API profiles on a local Messages
// API. The logged-out one is a real Claude Max profile whose credential Claude
// Code cleared in place, so its login error is the CLI's own.
//
//   bun scripts/e2e-logged-out-failover.mjs
//
// E2E_MERIDIAN_ROOT names another checkout (one before the fix, to see it fail).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = resolve(process.env.E2E_MERIDIAN_ROOT ?? '.')
const root = realpathSync(mkdtempSync(join(tmpdir(), 'meridian-logged-out-')))
for (const key of Object.keys(process.env)) {
  if (/^(MERIDIAN|CLAUDE_PROXY|CLAUDE_CODE|ANTHROPIC)_|^CLAUDECODE$|^CLAUDE_CONFIG_DIR$/.test(key)) delete process.env[key]
}
Object.assign(process.env, {
  HOME: root,
  MERIDIAN_CONFIG_DIR: join(root, 'config'),
  MERIDIAN_SESSION_DIR: join(root, 'sessions'),
  MERIDIAN_WORKDIR: root,
  MERIDIAN_TELEMETRY_PERSIST: '0',
  MERIDIAN_PROFILE_ORDER: 'refused,signedout,working',
  DISABLE_AUTOUPDATER: '1',
})
const signedOutDir = join(root, 'signedout')
mkdirSync(signedOutDir)
writeFileSync(join(signedOutDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 } }), { mode: 0o600 })

const REPLY = 'answered by the healthy account'
const calls = { refused: 0, working: 0 }
const upstream = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (!pathname.endsWith('/messages')) return Response.json({ input_tokens: 100 })
    if (pathname.startsWith('/refused')) {
      calls.refused++
      return Response.json(
        { type: 'error', error: { type: 'api_error', message: "You've reached your Fable limit. Switch to another model to continue." } },
        { status: 400, headers: { 'x-should-retry': 'false' } },
      )
    }
    calls.working++
    const { model } = await request.json()
    const usage = { input_tokens: 10, output_tokens: 5 }
    const events = [
      { type: 'message_start', message: { id: 'msg_fixture', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: REPLY } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage },
      { type: 'message_stop' },
    ]
    return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  },
})

const { startProxyServer } = await import(pathToFileURL(join(repo, 'src/proxy/server.ts')).href)
const { telemetryStore } = await import(pathToFileURL(join(repo, 'src/telemetry/index.ts')).href)
const base = `http://127.0.0.1:${upstream.port}`

const failures = []
try {
  for (const routing of ['priority', 'active+priority']) {
    process.env.MERIDIAN_ROUTING = routing
    for (const stream of [false, true]) {
      // A fresh proxy per case, so an earlier cooldown cannot skip the refusal.
      const proxy = await startProxyServer({
        port: 0, host: '127.0.0.1', silent: true,
        profiles: [
          { id: 'refused', type: 'api', apiKey: 'local-fixture-key', baseUrl: `${base}/refused` },
          { id: 'signedout', type: 'claude-max', claudeConfigDir: signedOutDir },
          { id: 'working', type: 'api', apiKey: 'local-fixture-key', baseUrl: `${base}/working` },
        ],
        defaultProfile: 'refused',
      })
      try {
        const id = crypto.randomUUID()
        const refusedBefore = calls.refused
        const response = await fetch(`http://127.0.0.1:${proxy.server.address().port}/v1/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-request-id': id, 'x-opencode-session': id },
          body: JSON.stringify({ model: 'claude-sonnet-4-5', max_tokens: 64, stream, messages: [{ role: 'user', content: 'Say hello.' }] }),
          signal: AbortSignal.timeout(120_000),
        })
        const body = await response.text()
        const asked = telemetryStore.getRecent({ limit: 100 }).filter(row => row.requestId === id).map(row => row.profileId).reverse()
        const pass = calls.refused > refusedBefore && body.includes(REPLY) && !asked.includes('signedout')
        if (!pass) failures.push(`${routing} stream=${stream}`)
        console.log(JSON.stringify({ routing, stream, pass, status: response.status, asked, ...(pass ? {} : { body: body.slice(-300) }) }))
      } finally {
        await proxy.close()
      }
    }
  }
} finally {
  upstream.stop(true)
  rmSync(root, { recursive: true, force: true })
}
console.log(JSON.stringify({ result: failures.length === 0 ? 'PASS' : 'FAIL', failures }))
assert.deepEqual(failures, [])
process.exit(0)

#!/usr/bin/env node
// Deterministic official-CLI protocol fixture. Never contacts a model service.
const { spawnSync } = require('node:child_process')
const { readFileSync, appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
// Like agy, one step_index counter spans every step of the conversation; frames without
// an explicit index share the input's first step. NO_STEP_INDEX drops every index; an explicit
// `step_index: undefined` drops one frame's.
let contextFrameIndex
let lastStepIndex = -1
let stripStepIndex = false
const emit = value => {
  if (contextFrameIndex !== undefined && value.step_update) {
    const { step_index, ...rest } = { step_index: contextFrameIndex + 1, ...value.step_update }
    const unindexed = stripStepIndex || step_index === undefined
    if (!unindexed) lastStepIndex = Math.max(lastStepIndex, step_index)
    value = { ...value, step_update: unindexed ? rest : { step_index, ...rest } }
  }
  process.stdout.write(JSON.stringify(value) + '\n')
}
const nativePrompts = []
async function main(inputPrompt) {
  if (args[0] === '--version') return console.log(process.env.AGY_FIXTURE_VERSION || '1.5.27')
  if (args[0] === 'models') return console.log('fixture-model\tFixture Model\nfixture-model-high\tFixture High\ngemini-fixture-low\tGemini Low\ngemini-fixture-medium\tGemini Medium\ngemini-fixture-high\tGemini High' + (process.env.AGY_FIXTURE_XHIGH ? '\ngemini-fixture-xhigh\tGemini Extra High' : '') + '\ngemini-limited-medium\tGemini Limited Medium')
  let prompt = args[args.indexOf('-p') + 1]
  if (inputPrompt !== undefined) prompt = inputPrompt
  nativePrompts.push(prompt)
  if (inputPrompt !== undefined && process.env.AGY_FIXTURE_CONTEXT_LOG) {
    contextFrameIndex = lastStepIndex + 1
    stripStepIndex = prompt.includes('NO_STEP_INDEX')
    const primingMode = process.env.AGY_FIXTURE_CONTEXT_PRIMING
    const skipMarker = primingMode === 'no-marker' ||
      (primingMode === 'live-input-tool-no-marker' && prompt.startsWith('Request loading step.'))
    if (!skipMarker) {
      emit({ event: 'step_update', step_update: { step_type: 'user_input', step_index: contextFrameIndex } })
    }
    appendFileSync(process.env.AGY_FIXTURE_CONTEXT_LOG, JSON.stringify({ pid: process.pid, prompt }) + '\n')
    if (/^(History|Contract|Request) loading step\./.test(prompt)) {
      const result = spawnSync(process.execPath, ['policy.cjs'], {
        input: JSON.stringify({ toolCall: { name: 'call_mcp_tool', args: { ServerName: 'meridian_client', ToolName: 'lookup' } } }),
        encoding: 'utf8',
      })
      if (JSON.parse(result.stdout).decision !== 'deny') throw new Error('History loading allowed a client tool')
      const mode = process.env.AGY_FIXTURE_CONTEXT_PRIMING
      if (mode === 'tool-frame') {
        emit({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'lookup' } })
      }
      // agy 1.5.13 lets the model attempt a tool on a live request part; the hook denies it and the result lists the denial.
      const deniedEarly = (mode === 'live-input-tool' || mode === 'live-input-tool-no-marker') && /^(Contract|Request) loading step\./.test(prompt)
      if (deniedEarly) emit({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'call_mcp_tool', state: 'ACTIVE' } })
      if (mode === 'rpc') {
        const config = JSON.parse(readFileSync('.agents/mcp_config.json', 'utf8'))
        const response = await fetch(config.mcpServers.meridian_client.serverUrl, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 770, method: 'tools/call', params: { name: 'lookup', arguments: { key: 'priming' } } }),
        })
        const reply = await response.json()
        if (!reply.error?.message.includes('disabled during Antigravity history loading')) {
          throw new Error('Priming MCP dispatch was not denied')
        }
      }
      if (mode !== 'silent') emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'PRIMING_ACK' } })
      emit({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'DONE', usage: { input_tokens: 100, output_tokens: 1, cache_read_tokens: Number(process.env.AGY_FIXTURE_PRIMING_CACHE || 0) } } })
      return emit({ event: 'result', result: { status: 'SUCCESS', ...(deniedEarly ? { denied_actions: [{ action: 'call_mcp_tool' }] } : {}) } })
    }
    if (prompt.startsWith('The earlier input steps')) {
      emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'STALE_ACK', step_index: contextFrameIndex - 1 } })
      const policy = spawnSync(process.execPath, ['policy.cjs'], {
        input: JSON.stringify({ toolCall: { name: 'call_mcp_tool', args: { ServerName: 'meridian_client', ToolName: 'lookup' } } }),
        encoding: 'utf8',
      })
      if (JSON.parse(policy.stdout).decision !== 'allow') throw new Error('Final input did not restore client tool policy')
    }
  }
  if (prompt === '/config' && process.env.AGY_FIXTURE_CONFIG_EXIT) return process.exit(2)
  if (prompt === '/config') return emit({ conversation_id: '', status: 'SUCCESS', duration_seconds: 0, num_turns: 0, response: 'customModelsConfig\t' + (process.env.AGY_FIXTURE_CUSTOM ? '{"fixture":{}}' : '') + '\nmodelProvider\t' + (process.env.AGY_FIXTURE_API ? 'gemini' : '') + '\nuseG1Credits\tfalse' })
  if (prompt === '/usage') return emit({command:{data:{groups:[{name:'Gemini Models',buckets:[{id:'gemini-5h',window:'5h',remaining_fraction:0.75,reset_time:'2099-01-01T00:00:00Z'}]}]}}})
  if (prompt.includes('POLICY_PROBE')) {
    const check = (input, decision) => {
      const child = spawnSync(process.execPath, ['policy.cjs'], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' })
      if (child.status !== 0 || JSON.parse(child.stdout).decision !== decision) throw new Error('Policy mismatch: ' + child.stdout)
    }
    check({toolCall:{name:'view_file',args:{AbsolutePath:'/etc/passwd'}}}, 'deny')
    check({toolCall:{name:'run_command',args:{CommandLine:'id'}}}, 'deny')
    check({toolCall:{name:'call_mcp_tool',args:{ServerName:'other',ToolName:'lookup'}}}, 'deny')
    check({toolCall:{name:'call_mcp_tool',args:{ServerName:'meridian_client',ToolName:'unknown'}}}, 'deny')
    check('invalid JSON', 'deny')
    check({toolCall:{name:'call_mcp_tool',args:{ServerName:'meridian_client',ToolName:'lookup'}}}, 'allow')
  }
  if (prompt.includes('IMAGE_PROBE')) {
    const paths = JSON.parse(readFileSync('attachment-paths.json', 'utf8'))
    if (paths.length !== 1 || !prompt.includes(paths[0]) || prompt.includes('iVBORw0KGgo')) throw new Error('Image reference missing or bytes leaked')
    // agy 1.5 exposes the viewer as read_file({Path}); older builds used view_file({AbsolutePath}).
    for (const [path, decision] of [[paths[0], 'allow'], ['/etc/passwd', 'deny'], [paths[0] + '/../policy.cjs', 'deny']]) {
      for (const toolCall of [{ name: 'view_file', args: { AbsolutePath: path } }, { name: 'read_file', args: { Path: path } }]) {
        const result = spawnSync(process.execPath, ['policy.cjs'], { input: JSON.stringify({ toolCall }), encoding: 'utf8' })
        if (JSON.parse(result.stdout).decision !== decision) throw new Error('Image policy mismatch: ' + toolCall.name)
      }
    }
    // The parameter names stay tool-specific: an attachment path under the other tool's key is not accepted.
    for (const toolCall of [{ name: 'read_file', args: { AbsolutePath: paths[0] } }, { name: 'view_file', args: { Path: paths[0] } }]) {
      const result = spawnSync(process.execPath, ['policy.cjs'], { input: JSON.stringify({ toolCall }), encoding: 'utf8' })
      if (JSON.parse(result.stdout).decision !== 'deny') throw new Error('Image policy accepted a mismatched argument: ' + toolCall.name)
    }
  }
  if (prompt.includes('EFFORT_PROBE') && args[args.indexOf('--effort') + 1] !== 'high') throw new Error('Native effort flag missing')
  emit({ event: 'init', ...(prompt.includes('INIT_CID') ? { conversation_id: 'parent-conv' } : {}) })
  if (prompt.includes('USAGE_THEN_RATE_LIMIT')) {
    emit({ event: 'step_update', step_update: { state: 'DONE', step_type: 'agent_response', usage: { input_tokens: 50, output_tokens: 0, cache_read_tokens: 0 } } })
    return emit({ event: 'result', result: { status: 'ERROR', error: 'Quota exhausted; retry in 45 seconds' } })
  }
  if (prompt.includes('SLOW_RATE_LIMIT')) {
    await new Promise(resolve => setTimeout(resolve, 120))
    return emit({ event: 'result', result: { status: 'ERROR', error: 'Quota exhausted; retry in 45 seconds' } })
  }
  if (prompt.includes('EMPTY_SUCCESS')) return emit({ event: 'result', result: { status: 'SUCCESS' } })
  if (prompt.includes('RATE_LIMIT')) return emit({event:'result',result:{status:'ERROR',error:'Quota exhausted; retry in 45 seconds'}})
  if (prompt.includes('HANG')) { setInterval(() => {}, 1000); return }
  if (prompt.includes('MALFORMED')) { console.log('not JSON'); return }
  if (prompt.includes('DENIED')) return emit({ event: 'result', result: { status: 'SUCCESS', denied_actions: [{ action: 'mcp' }] } })
  const config = JSON.parse(readFileSync('.agents/mcp_config.json', 'utf8'))
  const url = config.mcpServers.meridian_client.serverUrl
  let nextId = 0
  const rpc = async (method, params, retryId) => {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: retryId ?? ++nextId, method, params }) })
    const value = await response.json()
    if (process.env.AGY_FIXTURE_MCP_LOG && method === 'tools/call') appendFileSync(process.env.AGY_FIXTURE_MCP_LOG, JSON.stringify(value.error ? { error: value.error.message } : { result: true }) + '\n')
    if (value.error) throw new Error(value.error.message)
    return value.result
  }
  const { tools } = await rpc('tools/list')
  if (prompt.includes('MODEL_DELAY')) await new Promise(resolve => setTimeout(resolve, 3100))
  if (prompt.includes('CLIENT_LEDGER_BOUNDARY')) {
    for (let at = 0; at < 2; at++) {
      try {
        await rpc('tools/call', { name: tools[0].name, arguments: { key: at } })
        throw new Error('Invalid tool unexpectedly succeeded')
      } catch (error) {
        if (!String(error.message).includes('Invalid arguments for lookup')) throw error
      }
    }
    const batch = tools.find(tool => tool.name === 'meridian_parallel')
    try {
      await rpc('tools/call', { name: batch.name, arguments: { calls: [{ name: 'lookup', arguments: { key: 'a' } }, { name: 'lookup', arguments: { key: 'b' } }] } })
      throw new Error('Full replay ledger admitted another batch')
    } catch (error) {
      if (!String(error.message).includes('exceeded 2 tool calls')) throw error
    }
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'LEDGER_BOUNDARY_PRESERVED' } })
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  const longLoop = prompt.match(/CLIENT_TOOL_LOOP_(\d+)/)
  if (longLoop) {
    try {
      for (let at = 0; at < Number(longLoop[1]); at++) {
        const params = { name: tools[0].name, arguments: { key: String(at) } }
        const first = await rpc('tools/call', params)
        const repeated = await rpc('tools/call', params, nextId)
        if (JSON.stringify(first) !== JSON.stringify(repeated)) throw new Error('Duplicate MCP result changed')
      }
    } catch (error) { console.error(error.message); return process.exit(1) }
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'LONG_LOOP_COMPLETE' } })
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  const longBatchLoop = prompt.match(/CLIENT_BATCH_LOOP_(\d+)/)
  if (longBatchLoop) {
    const batch = tools.find(tool => tool.name === 'meridian_parallel')
    try {
      for (let at = 0; at < Number(longBatchLoop[1]); at += 16) {
        const params = { name: batch.name, arguments: { calls: Array.from({ length: Math.min(16, Number(longBatchLoop[1]) - at) }, (_, index) => ({ name: 'lookup', arguments: { key: String(at + index) } })) } }
        const first = await rpc('tools/call', params)
        const repeated = await rpc('tools/call', params, nextId)
        if (JSON.stringify(first) !== JSON.stringify(repeated)) throw new Error('Duplicate batch result changed')
      }
    } catch (error) { console.error(error.message); return process.exit(1) }
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'LONG_LOOP_COMPLETE' } })
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('UNICODE_CHUNKS')) {
    const { request } = require('node:http')
    const input = { key: 'café/你好/🧪.txt' }
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: ++nextId, method: 'tools/call', params: { name: tools[0].name, arguments: input } }))
    const split = body.indexOf(Buffer.from('🧪')) + 2
    const result = await new Promise((resolve, reject) => {
      const req = request(url, { method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
        let text = ''; res.on('data', chunk => text += chunk); res.on('end', () => resolve(JSON.parse(text)))
      })
      req.on('error', reject)
      req.write(body.subarray(0, split))
      setTimeout(() => req.end(body.subarray(split)), 50)
    })
    if (result.error) throw new Error(result.error.message)
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'UNICODE_OK' } })
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('INVALID_TOOL_ARGS')) {
    let rejected = false
    try { await rpc('tools/call', { name: tools[0].name, arguments: { key: 7 } }) }
    catch (error) { if (!String(error).includes('Invalid arguments')) throw error; rejected = true }
    if (!rejected) throw new Error('Invalid arguments reached the client')
  }
  if (prompt.includes('MCP_BATCH') || prompt.includes('MCP_SESSIONS')) {
    let results
    if (prompt.includes('MCP_BATCH')) {
      const batch = tools.find(tool => tool.name === 'meridian_parallel')
      let invalid = false
      try { await rpc('tools/call', { name: batch.name, arguments: { calls: [{ name: 'lookup', arguments: { key: 'a' } }, { name: 'lookup', arguments: { key: 7 } }] } }) }
      catch (error) { if (!String(error).includes('Invalid arguments')) throw error; invalid = true }
      if (!invalid) throw new Error('Invalid batch reached the client')
      const params = { name: batch.name, arguments: { calls: ['a', 'b'].map(key => ({ name: 'lookup', arguments: { key } })) } }
      results = await Promise.all([rpc('tools/call', params, 100), rpc('tools/call', params, 100)])
    } else {
      async function session() {
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }) })
        await response.json(); return response.headers.get('mcp-session-id')
      }
      const sessions = await Promise.all([session(), session()])
      if (!sessions[0] || !sessions[1] || sessions[0] === sessions[1]) throw new Error('Missing independent MCP sessions')
      results = await Promise.all(sessions.map(async (session, i) => {
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'mcp-session-id': session }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'lookup', arguments: { key: ['a', 'b'][i] } } }) })
        const value = await response.json(); if (value.error) throw new Error(value.error.message); return value.result
      }))
    }
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: JSON.stringify(results) } })
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  const batchCount = prompt.match(/BATCH_TOOL(\d+)/)
  if (batchCount) {
    const batch = tools.find(tool => tool.name === 'meridian_parallel')
    const result = await rpc('tools/call', { name: batch.name, arguments: { calls: Array.from({ length: Number(batchCount[1]) }, (_, n) => ({ name: 'lookup', arguments: { key: `probe${n}` } })) } })
    emit({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: mcpValue(result) } })
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  // Indexed steps: a model call (agent_response) or tool step, with an optional usage report.
  let stepAt = contextFrameIndex ?? 0
  const active = (index, extra = {}) => emit({ event: 'step_update', step_update: { step_index: index, state: 'ACTIVE', step_type: 'agent_response', ...extra } })
  const reportAt = (index, cache, output = 5) => emit({ event: 'step_update', step_update: { step_index: index, state: 'DONE', step_type: 'agent_response', usage: { input_tokens: 100, output_tokens: output, cache_read_tokens: cache } } })
  const toolDone = (index, toolName = 'call_mcp_tool') => emit({ event: 'step_update', step_update: { step_index: index, state: 'DONE', step_type: 'tool', tool_name: toolName } })
  const lookup = async key => rpc('tools/call', { name: tools[0].name, arguments: { key } })
  const inturnLoop = prompt.match(/INTURN_LOOP_(\d+)/)
  if (inturnLoop) {
    // Each call requests one client tool whose result spills, so cache reads grow per round.
    // LATE_REPORTS delivers each requesting call's usage after its tool step reaches DONE. NATIVE_READS adds a
    // reader call that reports before its read_file DONE, as live agy does.
    const late = prompt.includes('LATE_REPORTS'), nativeReads = prompt.includes('NATIVE_READS')
    for (let round = 0; ; round++) {
      const requester = ++stepAt
      active(requester)
      const cache = 20000 + round * 10000
      if (round === Number(inturnLoop[1])) {
        active(requester, { text_delta: 'INTURN_LOOP_COMPLETE' })
        reportAt(requester, cache, 50)
        break
      }
      if (!late) reportAt(requester, cache, 50)
      await lookup(`round${round}`)
      toolDone(++stepAt)
      if (late) reportAt(requester, cache, 50)
      if (nativeReads) {
        const reader = ++stepAt
        active(reader)
        reportAt(reader, cache + 200, 50)
        toolDone(++stepAt, 'read_file')
      }
    }
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('LATE_SPILL')) {
    // The call after the MCP step reads only the spill pointer, reads the file, and reports after that read.
    const requester = ++stepAt
    active(requester)
    reportAt(requester, 20000)
    await lookup('first')
    toolDone(++stepAt)
    const reader = ++stepAt
    active(reader)
    toolDone(++stepAt, 'read_file')
    const next = ++stepAt
    active(next)
    reportAt(reader, 30000)
    await lookup('next')
    toolDone(++stepAt)
    const final = ++stepAt
    active(final, { text_delta: 'LATE_SPILL_COMPLETE' })
    reportAt(final, 45000)
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('CHUNKED_SPILL')) {
    // A spilled result read over two calls: the pointer call reads chunk 1, the next call reads chunk 2,
    // and the call after that requests the next client tool and reports only after its result is accepted.
    const requester = ++stepAt
    active(requester)
    reportAt(requester, 20000)
    await lookup('first')
    toolDone(++stepAt)
    const pointerReader = ++stepAt
    active(pointerReader)
    reportAt(pointerReader, 20000)
    toolDone(++stepAt, 'read_file')
    const chunk1Reader = ++stepAt
    active(chunk1Reader)
    reportAt(chunk1Reader, 30000)
    toolDone(++stepAt, 'read_file')
    const chunk2Reader = ++stepAt
    active(chunk2Reader)
    await lookup('next')
    toolDone(++stepAt)
    reportAt(chunk2Reader, 40000)
    const final = ++stepAt
    active(final, { text_delta: 'CHUNKED_SPILL_COMPLETE' })
    reportAt(final, 45000)
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('MIXED_UNINDEXED')) {
    // After an indexed report, a smaller report without step_index arrives before the next client tool.
    const requester = ++stepAt
    active(requester)
    reportAt(requester, 30000)
    await lookup('first')
    toolDone(++stepAt)
    const next = ++stepAt
    active(next)
    reportAt(undefined, 1000)
    await lookup('next')
    toolDone(++stepAt)
    const final = ++stepAt
    active(final, { text_delta: 'MIXED_UNINDEXED_COMPLETE' })
    reportAt(final, 45000)
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('SPLIT_ROUND')) {
    // One call's two tool calls reach the client in separate round trips; the next call reports after both.
    const requester = ++stepAt
    active(requester)
    reportAt(requester, 30000)
    await lookup('large')
    toolDone(++stepAt)
    await lookup('small')
    toolDone(++stepAt)
    const next = ++stepAt
    active(next)
    reportAt(next, 30000)
    await lookup('next')
    toolDone(++stepAt)
    const final = ++stepAt
    active(final, { text_delta: 'SPLIT_ROUND_COMPLETE' })
    reportAt(final, 45000)
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('DELAYED_DONE')) {
    // The tool step reaches DONE first; the requesting call's usage arrives only after Meridian accepted its result.
    const logResult = result => appendFileSync(process.env.AGY_FIXTURE_CONTEXT_LOG, JSON.stringify({ pid: process.pid, result: mcpValue(result).slice(0, 20) }) + '\n')
    const requester = ++stepAt
    active(requester)
    logResult(await lookup('first'))
    toolDone(++stepAt)
    reportAt(requester, 30000)
    const next = ++stepAt
    active(next)
    await Promise.all(['b1', 'b2'].map(async key => logResult(await lookup(key))))
    toolDone(++stepAt)
    const final = ++stepAt
    active(final, { text_delta: 'DELAYED_DONE_COMPLETE' })
    reportAt(next, 30000)
    reportAt(final, 30000)
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  if (prompt.includes('LATE_DONE_THINKING') || prompt.includes('LATE_DONE_AFTER_FINAL')) {
    // The requesting call reports after its result was accepted; the final call reports nothing.
    // With LATE_DONE_THINKING the final call streams only thinking, which Meridian strips.
    // With LATE_DONE_AFTER_FINAL the requesting call's report arrives after the final call's text.
    const requester = ++stepAt
    active(requester)
    await lookup('first')
    toolDone(++stepAt)
    const afterFinal = prompt.includes('LATE_DONE_AFTER_FINAL')
    if (!afterFinal) reportAt(requester, 40000, 500)
    const final = ++stepAt
    if (prompt.includes('LATE_DONE_THINKING')) {
      active(final, { thinking_delta: 'checking' })
      emit({ event: 'step_update', step_update: { step_index: final, state: 'DONE', step_type: 'agent_response' } })
    } else active(final, { text_delta: 'LATE_DONE_COMPLETE' })
    if (afterFinal) reportAt(requester, 40000, 500)
    return emit({ event: 'result', result: { status: 'SUCCESS' } })
  }
  // USAGE_<input>_<cache>_<output> sets the usage each call reports; NO_FINAL_USAGE drops the final call's.
  const marked = prompt.match(/USAGE_(\d+)_(\d+)_(\d+)/)?.slice(1).map(Number)
  const convIdx = args.indexOf('--conversation')
  const reportCid = prompt.includes('MATCH_ARG_CID') && convIdx >= 0 ? { conversation_id: args[convIdx + 1] } : {}
  // The requesting call, an optional earlier call and the final call take successive step indexes.
  const callIndex = offset => contextFrameIndex === undefined ? {} : { step_index: contextFrameIndex + offset }
  const report = ([input, cache, output], call = callIndex(1)) => emit({ event: 'step_update', step_update: { ...call, state: 'DONE', step_type: 'agent_response', ...reportCid, usage: { input_tokens: input, output_tokens: output, cache_read_tokens: cache } } })
  const history = JSON.parse(prompt.split('Client conversation:\n').at(-1))
  const lastContent = history.at(-1).content
  const replayedResults = Array.isArray(lastContent) ? lastContent.filter(b => b.type === 'tool_result') : []
  let answer = replayedResults.length ? replayedResults.map(b => (b.is_error ? 'FAILED:' : '') + b.content).join('|') : 'READY'
  if (!replayedResults.length && tools.length && !prompt.includes("SKIP_TOOLS")) {
    // The live-input-tool case checks a tool response that carries no live usage of its own.
    if (process.env.AGY_FIXTURE_CONTEXT_PRIMING !== 'live-input-tool') report(marked ?? [100, 0, 5])
    const calls = Array.from({ length: Number(prompt.match(/PARALLEL(\d+)/)?.[1] ?? 1) }, (_, n) => rpc('tools/call', { name: tools[0].name, arguments: { key: `probe${n}` } }))
    if (prompt.includes('RPC_RETRY')) calls.push(rpc('tools/call', {name:tools[0].name,arguments:{key:'probe0'}},2))
    const results = await Promise.all(calls)
    if (prompt.includes('FAIL_CONTINUATION_504')) { setInterval(() => {}, 1000); return }
    if (prompt.includes('FAIL_CONTINUATION')) {
      const error = prompt.includes('_503') ? 'Service unavailable' : prompt.includes('_429') ? 'Quota exhausted; retry in 1 seconds' : prompt.includes('_401') ? 'Authentication required' : 'Fixture process lost after receiving tool results'
      return emit({ event: 'result', result: { status: 'ERROR', error } })
    }
    if (prompt.includes('LARGE_NEXT_TOOL')) await Promise.all([0, 1].map(() => rpc('tools/call', { name: tools[0].name, arguments: { key: 'x'.repeat(700000) } })))

    if (prompt.includes('MODEL_DELAY')) await new Promise(resolve => setTimeout(resolve, 3100))
    if (prompt.includes('NEXT_TOOL')) await rpc('tools/call', { name: tools[0].name, arguments: { key: 'next' } })
    if (prompt.includes('STEERING')) {
      const followup = JSON.parse(results[0].content[0].text).meridian_client_followup
      answer = JSON.stringify(followup)
    } else answer = results.map(result => (result.isError ? 'FAILED:' : '') + mcpValue(result)).join('|')
    if (prompt.includes('FOLLOWUP_FILE')) answer += '\n' + JSON.stringify(results.map(mcpFollowupFile))
  }
  if (prompt.includes('NATIVE_SECOND')) {
    if (nativePrompts.length !== 2 || prompt.includes('NATIVE_FIRST')) throw new Error('Native continuation replayed history or spawned another process')
    answer = 'NATIVE_REUSED'
  }
  // An earlier model call in the same response with a larger prompt, like agy's extra read_file call.
  if (prompt.includes('TWO_MODEL_CALLS')) emit({ event: 'step_update', step_update: { ...callIndex(2), state: 'DONE', step_type: 'agent_response', usage: { input_tokens: 4000, output_tokens: 7, cache_read_tokens: 500 } } })
  emit({ event: 'step_update', step_update: { ...callIndex(3), step_type: 'agent_response', text_delta: answer } })
  if (!prompt.includes('NO_FINAL_USAGE')) report(marked ?? [120, 20, 10], callIndex(3))
  // An older call's report arrives after the final call's.
  if (prompt.includes('STALE_AFTER_FINAL')) report([100, 1000, 5], callIndex(1))
  // Foreign reports carry an index above the final parent report, so only the conversation check sets them apart.
  if (prompt.includes('SUBAGENT_SMALL_USAGE')) {
    emit({ event: 'step_update', step_update: { state: 'DONE', step_type: 'subagent', usage: { input_tokens: 15, output_tokens: 3, cache_read_tokens: 5 } } })
    emit({ event: 'step_update', step_update: { state: 'DONE', step_type: 'tool', usage: { input_tokens: 10, output_tokens: 2, cache_read_tokens: 5 } } })
    emit({ event: 'step_update', step_update: { ...callIndex(4), state: 'DONE', step_type: 'agent_response', conversation_id: 'child-conv', usage: { input_tokens: 25, output_tokens: 4, cache_read_tokens: 10 } } })
    emit({ event: 'step_update', step_update: { ...callIndex(4), state: 'DONE', step_type: 'agent_response', conversation_id: '', usage: { input_tokens: 5, output_tokens: 1, cache_read_tokens: 2 } } })
  }
  if (prompt.includes('FOREIGN_CHILD_AFTER_PARENT') || answer.includes('FOREIGN_CHILD_AFTER_PARENT')) {
    emit({ event: 'step_update', step_update: { ...callIndex(4), state: 'DONE', step_type: 'agent_response', conversation_id: 'child-conv', usage: { input_tokens: 25, output_tokens: 50000, cache_read_tokens: 10 } } })
    emit({ event: 'step_update', step_update: { ...callIndex(4), state: 'DONE', step_type: 'agent_response', conversation_id: '', usage: { input_tokens: 25, output_tokens: 50000, cache_read_tokens: 10 } } })
  }
  const schemaPath = args.includes('--json-schema') && args[args.indexOf('--json-schema') + 1]
  if (schemaPath) JSON.parse(readFileSync(schemaPath, 'utf8'))
  emit({ event: 'result', result: { status: 'SUCCESS', ...(schemaPath && !prompt.includes('MISSING_STRUCTURED') ? { structured_output: prompt.includes('BAD_STRUCTURED') ? { output: { answer } } : { answer } } : {}) } })
  if (prompt.includes('BAD_EXIT')) process.exitCode = 1
  if (prompt.includes('LINGER')) setInterval(() => {}, 1000)
}
// agy 1.5.17+ spills MCP text above ~10 KB to a harness file the model cannot read.
function mcpValue(result) {
  const text = result.content[0].text
  const limit = Number(process.env.AGY_FIXTURE_MCP_INLINE_LIMIT || 0)
  if (limit && Buffer.byteLength(text) > limit) return 'SPILLED'
  const envelope = JSON.parse(text)
  if (envelope.meridian_client_result_file) {
    const raw = readAllowed(envelope.meridian_client_result_file)
    if (envelope.meridian_client_result_file_encoding !== 'json') return raw
    return JSON.stringify(JSON.parse(raw))
  }
  const value = envelope.meridian_client_result
  return typeof value === 'string' ? value : value.map(b => b.text).join('')
}
// The followup a reply moved to a file: null when absent, 'INLINE' when it stayed in the reply.
function mcpFollowupFile(result) {
  const envelope = JSON.parse(result.content[0].text)
  if (envelope.meridian_client_followup_file) return JSON.parse(readAllowed(envelope.meridian_client_followup_file))
  return envelope.meridian_client_followup ? 'INLINE' : null
}
function readAllowed(path) {
  for (const toolCall of [{ name: 'view_file', args: { AbsolutePath: path } }, { name: 'read_file', args: { Path: path } }]) {
    const child = spawnSync(process.execPath, ['policy.cjs'], { input: JSON.stringify({ toolCall }), encoding: 'utf8' })
    if (JSON.parse(child.stdout).decision !== 'allow') throw new Error('Policy denied a Meridian result file')
  }
  return readFileSync(path, 'utf8')
}
async function run() {
  if (!args.includes('--input-format')) return main()
  const lines = require('node:readline').createInterface({ input: process.stdin })
  for await (const line of lines) await main(JSON.parse(line).message.content)
}
run().catch(error => { console.error(error); process.exitCode = 1 })

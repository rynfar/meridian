import { describe, expect, it } from 'bun:test'
import { agContextBudget, agHistoryLimits } from '../proxy/backends/antigravityHistory'
import { AntigravityRuntime } from '../proxy/backends/antigravityRuntime'

describe('Antigravity per-model context budget', () => {
  it('raises the confirmed Gemini budgets and limits only the measured smaller models', () => {
    expect(agContextBudget('gemini-4-neon-high')).toBe(1_000_000)
    expect(agContextBudget('gemini-3.8-flash-low')).toBe(1_000_000)
    expect(agContextBudget('gemini-4-carbon-medium')).toBe(1_000_000)
    expect(agContextBudget('gemini-4-hydrogen-xhigh')).toBe(1_000_000)
    expect(agContextBudget('gemini-4-argon-low')).toBe(1_000_000)
    expect(agContextBudget('gemini-pro-orchestrator')).toBe(480_000)
    expect(agContextBudget('gemini-new-model')).toBe(480_000)
    expect(agContextBudget('claude-sonnet-4-6')).toBe(230_000)
    expect(agContextBudget('claude-opus-4-6-thinking')).toBe(230_000)
    expect(agContextBudget('claude-opus-4-6-other')).toBe(480_000)
    expect(agContextBudget('claude-opus-5-5-low')).toBe(480_000)
    expect(agContextBudget('claude-sonnet-5-5-low')).toBe(480_000)
    expect(agContextBudget('gpt-oss-120b-medium')).toBe(120_000)
    expect(agContextBudget('gpt-oss-other')).toBe(480_000)
    expect(agContextBudget('vendor-new-model')).toBe(480_000)
  })

  it('captures the explicit budget once for each runtime and applies it to every model', async () => {
    const original = process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS
    process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS = '300000'
    const runtime = new AntigravityRuntime()
    try {
      process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS = '90000'
      expect(runtime.historyLimits.contextBudget('claude-sonnet-5-5-low')).toBe(300_000)
      expect(runtime.historyLimits.contextBudget('gpt-oss-120b-medium')).toBe(300_000)
    } finally {
      if (original === undefined) delete process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS
      else process.env.MERIDIAN_AGY_MAX_CONTEXT_TOKENS = original
      await runtime.close()
    }
  })

  it('allows explicit budgets up to the reported Gemini window', () => {
    expect(agHistoryLimits({}).contextBudget('gpt-oss-120b-medium')).toBe(120_000)
    expect(agHistoryLimits({ MERIDIAN_AGY_MAX_CONTEXT_TOKENS: '300000' }).contextBudget('gpt-oss-120b-medium')).toBe(300_000)
    expect(agHistoryLimits({ MERIDIAN_AGY_MAX_CONTEXT_TOKENS: '1048576' }).contextBudget('gpt-oss-120b-medium')).toBe(1_048_576)
    expect(() => agHistoryLimits({ MERIDIAN_AGY_MAX_CONTEXT_TOKENS: '1048577' })).toThrow()
  })

  it('distinguishes unset, 0, and 1 for MERIDIAN_AGY_CHUNKED_HISTORY', () => {
    expect(agHistoryLimits({})).toMatchObject({ chunked: false, allowSplit: true })
    expect(agHistoryLimits({ MERIDIAN_AGY_CHUNKED_HISTORY: '' })).toMatchObject({ chunked: false, allowSplit: true })
    expect(agHistoryLimits({ MERIDIAN_AGY_CHUNKED_HISTORY: '0' })).toMatchObject({ chunked: false, allowSplit: false })
    expect(agHistoryLimits({ MERIDIAN_AGY_CHUNKED_HISTORY: '1' })).toMatchObject({ chunked: true, allowSplit: true })
    expect(() => agHistoryLimits({ MERIDIAN_AGY_CHUNKED_HISTORY: '2' })).toThrow('MERIDIAN_AGY_CHUNKED_HISTORY must be 0 or 1')
  })
})

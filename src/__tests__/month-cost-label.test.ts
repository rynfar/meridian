/**
 * Tests for 30-day account cost completeness labels and landing page failure states.
 * Evaluates the exact browser JS shipped inside landingHtml.
 */
import { describe, expect, it } from "bun:test"
import { runInNewContext } from "node:vm"
import {
  describeMonthCostWindow,
  isValidMonthCostSummary,
  isValidRetention,
  MONTH_WINDOW_MS,
  monthCostLabelJs,
} from "../telemetry/monthCostLabel"
import { landingHtml } from "../telemetry/landing"

const DAY = 86_400_000
const NOW = 1_800_000_000_000

describe("describeMonthCostWindow", () => {
  it("marks missing month summary as unavailable even with complete retention", () => {
    const retention = { kind: "sqlite", retentionDays: 30, oldestTimestamp: NOW - 40 * DAY, asOf: NOW }
    expect(describeMonthCostWindow(retention, null, NOW, true)).toEqual({
      available: false,
      partial: true,
      stale: false,
      label: "30d cost unavailable",
    })
  })

  it("marks null retention as partial", () => {
    expect(describeMonthCostWindow(null, { truncated: false }, NOW, false)).toEqual({
      available: true,
      partial: true,
      stale: false,
      label: "30d · partial",
    })
  })

  it("marks memory rings as partial regardless of capacity or oldest timestamp", () => {
    expect(describeMonthCostWindow({ kind: "memory", oldestTimestamp: null }, { truncated: false }, NOW, false).label)
      .toBe("30d · partial")
    expect(describeMonthCostWindow({ kind: "memory", oldestTimestamp: NOW - 5 * DAY }, { truncated: false }, NOW, false).label)
      .toBe("30d · partial")
    expect(describeMonthCostWindow({ kind: "memory", oldestTimestamp: NOW - 45 * DAY }, { truncated: false }, NOW, false).label)
      .toBe("30d · partial")
  })

  it("marks empty SQLite DB as partial", () => {
    const retention = { kind: "sqlite", retentionDays: 30, oldestTimestamp: null, asOf: NOW }
    expect(describeMonthCostWindow(retention, { truncated: false }, NOW, false)).toEqual({
      available: true,
      partial: true,
      stale: false,
      label: "30d · partial",
    })
  })

  it("requires retentionDays >= 30 with no fudge", () => {
    for (const days of [7, 29, 29.99]) {
      const retention = { kind: "sqlite", retentionDays: days, oldestTimestamp: NOW - 60 * DAY, asOf: NOW }
      expect(describeMonthCostWindow(retention, { truncated: false }, NOW, false).label).toBe("30d · partial")
    }
  })

  it("enforces exact 30d0m0s boundary with no 1-day grace fudge", () => {
    const almost = { kind: "sqlite", retentionDays: 30, oldestTimestamp: NOW - (MONTH_WINDOW_MS - 1), asOf: NOW }
    expect(describeMonthCostWindow(almost, { truncated: false }, NOW, false)).toEqual({
      available: true,
      partial: true,
      stale: false,
      label: "30d · partial",
    })
    const almostMin = { kind: "sqlite", retentionDays: 30, oldestTimestamp: NOW - (29 * DAY + 23 * 3_600_000 + 59 * 60_000), asOf: NOW }
    expect(describeMonthCostWindow(almostMin, { truncated: false }, NOW, false).label).toBe("30d · partial")

    const exact = { kind: "sqlite", retentionDays: 30, oldestTimestamp: NOW - MONTH_WINDOW_MS, asOf: NOW }
    expect(describeMonthCostWindow(exact, { truncated: false }, NOW, false)).toEqual({
      available: true,
      partial: false,
      stale: false,
      label: "30d",
    })
  })

  it("uses retention.asOf when numeric and treats epoch 0 as a valid timestamp", () => {
    const asOfRetention = { kind: "sqlite", retentionDays: 30, oldestTimestamp: 1_000, asOf: 1_000 + MONTH_WINDOW_MS - 1 }
    expect(describeMonthCostWindow(asOfRetention, { truncated: false }, NOW, false).label).toBe("30d · partial")

    const epochZero = { kind: "sqlite", retentionDays: 30, oldestTimestamp: 0, asOf: MONTH_WINDOW_MS }
    expect(describeMonthCostWindow(epochZero, { truncated: false }, NOW, false).label).toBe("30d")
  })

  it("marks truncated summaries as partial even with long SQLite retention", () => {
    const retention = { kind: "sqlite", retentionDays: 90, oldestTimestamp: NOW - 60 * DAY, asOf: NOW }
    expect(describeMonthCostWindow(retention, { truncated: true }, NOW, false)).toEqual({
      available: true,
      partial: true,
      stale: false,
      label: "30d · partial",
    })
  })

  it("appends stale when a subsequent refresh fails over cached data", () => {
    const complete = { kind: "sqlite", retentionDays: 30, oldestTimestamp: NOW - 35 * DAY, asOf: NOW }
    expect(describeMonthCostWindow(complete, { truncated: false }, NOW, true)).toEqual({
      available: true,
      partial: false,
      stale: true,
      label: "30d · stale",
    })
    const partial = { kind: "sqlite", retentionDays: 7, oldestTimestamp: NOW - 5 * DAY, asOf: NOW }
    expect(describeMonthCostWindow(partial, { truncated: false }, NOW, true)).toEqual({
      available: true,
      partial: true,
      stale: true,
      label: "30d · partial · stale",
    })
  })

  it("embeds the exact shared source in landingHtml once", () => {
    expect(landingHtml.split("function describeMonthCostWindow(").length - 1).toBe(1)
    expect(landingHtml.split("function isValidMonthCostSummary(").length - 1).toBe(1)
    expect(landingHtml.split("function isValidRetention(").length - 1).toBe(1)
    expect(landingHtml).toContain(`var MONTH_WINDOW_MS=${MONTH_WINDOW_MS};`)
  })
})

describe("isValidMonthCostSummary", () => {
  const validSummary = () => ({
    windowMs: MONTH_WINDOW_MS,
    truncated: false,
    costEstimate: {
      totalUsd: 12.5,
      unpricedRequestCount: 0,
      byModel: {},
      byProfile: {
        work: { requests: 4, estimatedUsd: 12.5 },
      },
    },
  })

  it("accepts a valid month cost summary", () => {
    expect(isValidMonthCostSummary(validSummary())).toBe(true)
    const empty = {
      ...validSummary(),
      costEstimate: {
        ...validSummary().costEstimate,
        totalUsd: 0,
        byProfile: {},
      },
    }
    expect(isValidMonthCostSummary(empty)).toBe(true)
    const zeroProfile = {
      ...validSummary(),
      costEstimate: {
        ...validSummary().costEstimate,
        totalUsd: 0,
        byProfile: {
          work: { requests: 1, estimatedUsd: 0 },
        },
      },
    }
    expect(isValidMonthCostSummary(zeroProfile)).toBe(true)
  })

  it("rejects non-objects, arrays, missing fields, non-finite numbers, and malformed byProfile entries", () => {
    const cases: unknown[] = [
      null,
      undefined,
      [],
      "summary",
      { costEstimate: { byProfile: {} } },
      { ...validSummary(), windowMs: 0 },
      { ...validSummary(), windowMs: -1 },
      { ...validSummary(), windowMs: Number.NaN },
      { ...validSummary(), windowMs: Number.POSITIVE_INFINITY },
      { ...validSummary(), truncated: undefined },
      { ...validSummary(), truncated: "false" },
      { ...validSummary(), costEstimate: null },
      { ...validSummary(), costEstimate: [] },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, totalUsd: Number.NaN } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, totalUsd: Number.POSITIVE_INFINITY } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, totalUsd: -0.01 } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, unpricedRequestCount: -1 } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, unpricedRequestCount: Number.NaN } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byModel: undefined } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byModel: null } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byModel: [] } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: [] } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: { acct: { requests: "1", estimatedUsd: 1 } } } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: { acct: null } } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: { acct: [] } } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: { acct: { requests: -1, estimatedUsd: 0 } } } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: { acct: { requests: 1, estimatedUsd: -1 } } } },
      { ...validSummary(), costEstimate: { ...validSummary().costEstimate, byProfile: { acct: { requests: 1, estimatedUsd: Number.POSITIVE_INFINITY } } } },
    ]
    for (const c of cases) {
      expect(isValidMonthCostSummary(c)).toBe(false)
    }
  })
})

describe("isValidRetention", () => {
  it("accepts valid sqlite and memory retention shapes", () => {
    expect(isValidRetention({ kind: "sqlite", held: 5, retentionDays: 30, oldestTimestamp: NOW - 31 * DAY, asOf: NOW })).toBe(true)
    expect(isValidRetention({ kind: "sqlite", held: 0, retentionDays: 30, oldestTimestamp: null })).toBe(true)
    expect(isValidRetention({ kind: "memory", held: 10, oldestTimestamp: null, asOf: NOW })).toBe(true)
    expect(isValidRetention({ kind: "memory", held: 10, oldestTimestamp: 0 })).toBe(true)
  })

  it("rejects malformed retention payloads", () => {
    const cases: unknown[] = [
      null,
      undefined,
      [],
      { error: "bad" },
      { kind: "disk", held: 5, oldestTimestamp: null },
      { kind: "sqlite", held: -1, oldestTimestamp: null },
      { kind: "sqlite", held: Number.NaN, oldestTimestamp: null },
      { kind: "sqlite", held: 5, oldestTimestamp: "0" },
      { kind: "sqlite", held: 5, oldestTimestamp: Number.POSITIVE_INFINITY },
      { kind: "sqlite", held: 5, oldestTimestamp: null, retentionDays: 0 },
      { kind: "sqlite", held: 5, oldestTimestamp: null, retentionDays: Number.NaN },
      { kind: "sqlite", held: 5, oldestTimestamp: null, asOf: Number.POSITIVE_INFINITY },
    ]
    for (const c of cases) {
      expect(isValidRetention(c)).toBe(false)
    }
  })
})

describe("landing page month cost fetch and render lifecycle", () => {
  function createHarness(initialNow: number) {
    let clock = initialNow
    let htmlOut = ""
    const calls: string[] = []
    let responder: (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }> = async () => ({
      ok: true,
      json: async () => ({}),
    })

    const scriptMatch = landingHtml.slice(landingHtml.indexOf("<script>") + 8)
    const slice = [
      "var viewSort='configured';",
      "var providersPresent=[];",
      "var loginTotal=0;",
      "function cardShown(){return true}",
      "function sortTabs(){return ''}",
      "function sortProfilesForView(p){return p}",
      "function isChatGptProfile(){return false}",
      "function servesClaude(){return true}",
      "function computeProfileSpend(){return {fraction:0.1,state:'available',fade:0,reason:null}}",
      "function freeResetView(){return null}",
      "function freeResetRows(){return ''}",
      "function profileFacts(){return []}",
      "function profileHref(id){return '/profiles#'+id}",
      "function profileAccessHelp(){return {pill:'',summary:''}}",
      "function refusalSubject(){return {vendor:'Anthropic',noun:'account'}}",
      "function chatGptUsageGap(){return ''}",
      "function codexCreditsView(){return null}",
      "function weeklyPace(){return null}",
      "function winLabel(t){return t}",
      "function utilColor(){return 'var(--green)'}",
      "function resetIn(){return ''}",
      "function esc(s){return String(s==null?'':s).replace(/[&<>\"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]})}",
      "function usd(v){return '$'+Number(v||0).toFixed(2)}",
      "function ms(v){return String(v||0)+'ms'}",
      "function introSection(){return ''}",
      "function infoIcon(){return ''}",
      "function infoPopOpen(){return false}",
      monthCostLabelJs,
      landingHtml.slice(landingHtml.indexOf("function pastUsage("), landingHtml.indexOf("function introSection(")),
      "var MONTH_MS=30*86400000,lastMonthStats=null,lastMonthAt=0,lastRetention=null,monthLoadError=false;",
      "function costWindowLabel(){return describeMonthCostWindow(lastRetention,lastMonthStats,Date.now(),monthLoadError).label}",
      landingHtml.slice(landingHtml.indexOf("function profileCost("), landingHtml.indexOf("function infoIcon(")),
      landingHtml.slice(landingHtml.indexOf("function profileSection("), landingHtml.indexOf("function strip(")),
      landingHtml.slice(landingHtml.indexOf("function strip("), landingHtml.indexOf("async function refresh()")),
      landingHtml.slice(landingHtml.indexOf("async function refresh()"), landingHtml.indexOf("function tokens(")),
      landingHtml.slice(landingHtml.indexOf("function tokens("), landingHtml.indexOf("function switchProfile(")),
    ].join("\n")

    const FakeDate = class extends Date {
      static override now() { return clock }
    }
    const contentEl = { id: "content", innerHTML: "" }
    const api = runInNewContext(
      slice + "\n({ refresh, state: function(){ return { lastMonthStats, lastMonthAt, lastRetention, monthLoadError }; } });",
      {
        Date: FakeDate,
        location: { origin: "http://127.0.0.1:3456", port: "3456" },
        document: {
          activeElement: null,
          querySelector: () => null,
          getElementById: () => contentEl,
        },
        fetch: (url: string) => {
          calls.push(url)
          return responder(url)
        },
        meridianReorder: {
          adopt: () => {},
          sortProfiles: (p: unknown[]) => p,
          envPinned: () => false,
          focusAnchor: () => null,
          restoreFocus: () => {},
          noteHtml: () => "",
          handleHtml: () => "",
        },
        meridianProviders: {
          group: (items: unknown[]) => [{ provider: "claude", items }],
          providerOf: () => "claude",
          slots: (groups: Array<{ provider: string; items: unknown[] }>) => groups[0]!.items.map((item, idx) => ({ item, provider: "claude", group: groups[0], place: idx, size: groups[0]!.items.length })),
          headingHtml: () => "",
          badgeHtml: () => "",
          chipsHtml: () => "",
          noneShownHtml: () => "",
          anyShown: () => true,
        },
        meridianLoginStates: {
          stateOf: () => "authenticated",
          counts: () => ({}),
          chipsHtml: () => "",
          noneShownHtml: () => "",
        },
        meridianCardStatus: {
          updateOf: () => null,
          duplicateBadgeHtml: () => "",
          updateHtml: () => "",
        },
        meridianPatch: {
          html: (_el: unknown, next: string) => { htmlOut = next },
        },
        lastData: null,
      },
    ) as {
      refresh: () => Promise<void>
      state: () => { lastMonthStats: unknown; lastMonthAt: number; lastRetention: unknown; monthLoadError: boolean }
    }
    expect(scriptMatch.length).toBeGreaterThan(0)
    return {
      refresh: api.refresh,
      state: api.state,
      html: () => htmlOut || contentEl.innerHTML,
      calls,
      setResponder: (fn: typeof responder) => { responder = fn },
      advance: (delta: number) => { clock += delta },
    }
  }

  function ok(data: unknown) {
    return Promise.resolve({ ok: true, json: async () => data })
  }
  function fail(status = 500) {
    void status
    return Promise.resolve({ ok: false, json: async () => ({ error: "boom" }) })
  }

  it("renders — and 30d cost unavailable and omits past usage on initial failure, then retries on next poll", async () => {
    const h = createHarness(NOW)
    let monthOk = false
    h.setResponder((url) => {
      if (url === "/health") return ok({ auth: { loggedIn: true } })
      if (url.includes("window=86400000")) return ok({ totalRequests: 1, errorCount: 0, tokenUsage: {}, costEstimate: { totalUsd: 1, byProfile: {} }, totalDuration: {} })
      if (url.includes(`window=${MONTH_WINDOW_MS}&view=cost`)) {
        return monthOk
          ? ok({
              windowMs: MONTH_WINDOW_MS,
              truncated: false,
              costEstimate: {
                totalUsd: 12.5,
                unpricedRequestCount: 0,
                byModel: {},
                byProfile: { work: { requests: 4, estimatedUsd: 12.5 }, oldacct: { requests: 2, estimatedUsd: 1.5 } },
              },
            })
          : fail(503)
      }
      if (url === "/telemetry/retention") return ok({ kind: "sqlite", held: 5, retentionDays: 30, oldestTimestamp: NOW - 31 * DAY, asOf: NOW })
      if (url === "/profiles/list") return ok({ profiles: [{ id: "work", type: "claude-max", isActive: true, loggedIn: true }] })
      return ok({})
    })

    await h.refresh()
    expect(h.html()).toContain('<span class="profile-cost">—</span>')
    expect(h.html()).toContain('<div class="profile-sub">30d cost unavailable</div>')
    expect(h.html()).not.toContain("$0.00")
    expect(h.html()).not.toContain("no traffic · 30d")
    expect(h.html()).not.toContain("Past usage")
    expect(h.state().lastMonthStats).toBeNull()
    expect(h.state().lastMonthAt).toBe(0)
    expect(h.state().monthLoadError).toBe(true)

    // Next poll (only 10s later) must retry immediately rather than caching the failure for 60s.
    h.advance(10_000)
    monthOk = true
    await h.refresh()
    expect(h.calls.filter(u => u.includes("view=cost")).length).toBe(2)
    expect(h.html()).toContain('<span class="profile-cost">$12.50</span>')
    expect(h.html()).toContain("4 requests · est. API value · 30d")
    expect(h.html()).toContain("Past usage · not a configured account · 30d")
    expect(h.state().monthLoadError).toBe(false)
  })

  it("rejects malformed month summary shapes on initial load and on refresh without advancing lastMonthAt", async () => {
    const validPayload = {
      windowMs: MONTH_WINDOW_MS,
      truncated: false,
      costEstimate: {
        totalUsd: 9,
        unpricedRequestCount: 0,
        byModel: {},
        byProfile: { work: { requests: 3, estimatedUsd: 9 }, oldacct: { requests: 1, estimatedUsd: 0.5 } },
      },
    }
    const invalidPayloads: Array<[string, unknown]> = [
      ["minimal byProfile only", { costEstimate: { byProfile: {} } }],
      ["missing truncated", { windowMs: MONTH_WINDOW_MS, costEstimate: validPayload.costEstimate }],
      ["non-finite windowMs", { ...validPayload, windowMs: Number.POSITIVE_INFINITY }],
      ["non-finite totalUsd", { ...validPayload, costEstimate: { ...validPayload.costEstimate, totalUsd: Number.NaN } }],
      ["missing byModel", { windowMs: MONTH_WINDOW_MS, truncated: false, costEstimate: { totalUsd: 9, unpricedRequestCount: 0, byProfile: {} } }],
      ["string requests", { ...validPayload, costEstimate: { ...validPayload.costEstimate, byProfile: { acct: { requests: "1", estimatedUsd: 1 } } } }],
      ["null profile entry", { ...validPayload, costEstimate: { ...validPayload.costEstimate, byProfile: { acct: null } } }],
      ["negative requests", { ...validPayload, costEstimate: { ...validPayload.costEstimate, byProfile: { acct: { requests: -1, estimatedUsd: 0 } } } }],
      ["negative totalUsd", { ...validPayload, costEstimate: { ...validPayload.costEstimate, totalUsd: -0.01 } }],
      ["negative estimatedUsd", { ...validPayload, costEstimate: { ...validPayload.costEstimate, byProfile: { acct: { requests: 1, estimatedUsd: -1 } } } }],
    ]

    for (const [, bad] of invalidPayloads) {
      const h = createHarness(NOW)
      let monthPayload: unknown = bad
      h.setResponder((url) => {
        if (url === "/health") return ok({ auth: { loggedIn: true } })
        if (url.includes("window=86400000")) return ok({ totalRequests: 1, errorCount: 0, tokenUsage: {}, costEstimate: { totalUsd: 1, byProfile: {} }, totalDuration: {} })
        if (url.includes(`window=${MONTH_WINDOW_MS}&view=cost`)) return ok(monthPayload)
        if (url === "/telemetry/retention") return ok({ kind: "sqlite", held: 5, retentionDays: 30, oldestTimestamp: NOW - 35 * DAY, asOf: NOW })
        if (url === "/profiles/list") return ok({ profiles: [{ id: "work", type: "claude-max", isActive: true, loggedIn: true }] })
        return ok({})
      })

      // Initial failure renders unavailable without caching a timestamp.
      await h.refresh()
      expect(h.html()).toContain('<span class="profile-cost">—</span>')
      expect(h.html()).toContain('<div class="profile-sub">30d cost unavailable</div>')
      expect(h.state().lastMonthStats).toBeNull()
      expect(h.state().lastMonthAt).toBe(0)
      expect(h.state().monthLoadError).toBe(true)

      // Next poll succeeds and establishes cached totals.
      h.advance(10_000)
      monthPayload = validPayload
      await h.refresh()
      expect(h.html()).toContain("$9.00")
      expect(h.html()).toContain("3 requests · est. API value · 30d")
      const savedAt = h.state().lastMonthAt
      expect(savedAt).toBeGreaterThan(0)

      // Subsequent malformed response after cache expiry keeps prior totals with · stale without advancing lastMonthAt.
      h.advance(61_000)
      monthPayload = bad
      await h.refresh()
      expect(h.html()).toContain("$9.00")
      expect(h.html()).toContain("3 requests · est. API value · 30d · stale")
      expect(h.state().lastMonthAt).toBe(savedAt)
      expect(h.state().monthLoadError).toBe(true)
    }
  })

  it("clears cached retention on fetch failure or malformed response and downgrades label to 30d · partial until recovery", async () => {
    const h = createHarness(NOW)
    let retentionMode: "ok" | "fail" | "malformed" = "ok"
    h.setResponder((url) => {
      if (url === "/health") return ok({ auth: { loggedIn: true } })
      if (url.includes("window=86400000")) return ok({ totalRequests: 1, errorCount: 0, tokenUsage: {}, costEstimate: { totalUsd: 1, byProfile: {} }, totalDuration: {} })
      if (url.includes(`window=${MONTH_WINDOW_MS}&view=cost`)) {
        return ok({
          windowMs: MONTH_WINDOW_MS,
          truncated: false,
          costEstimate: {
            totalUsd: 9,
            unpricedRequestCount: 0,
            byModel: {},
            byProfile: { work: { requests: 3, estimatedUsd: 9 }, oldacct: { requests: 1, estimatedUsd: 0.5 } },
          },
        })
      }
      if (url === "/telemetry/retention") {
        if (retentionMode === "fail") return fail(500)
        if (retentionMode === "malformed") return ok({ error: "bad" })
        return ok({ kind: "sqlite", held: 5, retentionDays: 30, oldestTimestamp: NOW - 35 * DAY, asOf: NOW })
      }
      if (url === "/profiles/list") return ok({ profiles: [{ id: "work", type: "claude-max", isActive: true, loggedIn: true }] })
      return ok({})
    })

    // Initial valid complete SQLite retention + valid month summary -> 30d.
    await h.refresh()
    expect(h.html()).toContain("3 requests · est. API value · 30d")
    expect(h.html()).not.toContain("partial")
    expect(h.state().lastRetention).toMatchObject({ kind: "sqlite", retentionDays: 30 })

    // Retention HTTP 500 while month summary is cached MUST downgrade to 30d · partial.
    h.advance(10_000)
    retentionMode = "fail"
    await h.refresh()
    expect(h.state().lastRetention).toBeNull()
    expect(h.html()).toContain("3 requests · est. API value · 30d · partial")
    expect(h.html()).toContain("Past usage · not a configured account · 30d · partial")
    expect(h.html()).not.toContain("3 requests · est. API value · 30d<")
    expect(h.html()).not.toContain("stale")

    // Retention malformed JSON after valid recovery MUST also downgrade to 30d · partial.
    h.advance(10_000)
    retentionMode = "ok"
    await h.refresh()
    expect(h.html()).toContain("3 requests · est. API value · 30d")
    expect(h.html()).not.toContain("partial")

    h.advance(61_000)
    retentionMode = "malformed"
    await h.refresh()
    expect(h.state().lastRetention).toBeNull()
    expect(h.html()).toContain("3 requests · est. API value · 30d · partial")

    // Recovery restores 30d.
    h.advance(10_000)
    retentionMode = "ok"
    await h.refresh()
    expect(h.state().lastRetention).toMatchObject({ kind: "sqlite", retentionDays: 30 })
    expect(h.html()).toContain("3 requests · est. API value · 30d")
    expect(h.html()).not.toContain("partial")
  })

  it("rejects malformed JSON, preserves cached data with · stale on refresh failure, and clears stale retention", async () => {
    const h = createHarness(NOW)
    let monthMode: "ok" | "malformed" | "fail" = "ok"
    let retentionMode: "ok" | "fail" | "malformed" = "ok"
    h.setResponder((url) => {
      if (url === "/health") return ok({ auth: { loggedIn: true } })
      if (url.includes("window=86400000")) return ok({ totalRequests: 1, errorCount: 0, tokenUsage: {}, costEstimate: { totalUsd: 1, byProfile: {} }, totalDuration: {} })
      if (url.includes(`window=${MONTH_WINDOW_MS}&view=cost`)) {
        if (monthMode === "fail") return fail(500)
        if (monthMode === "malformed") return ok({ unexpected: true })
        return ok({
          windowMs: MONTH_WINDOW_MS,
          truncated: false,
          costEstimate: {
            totalUsd: 9,
            unpricedRequestCount: 0,
            byModel: {},
            byProfile: { work: { requests: 3, estimatedUsd: 9 }, oldacct: { requests: 1, estimatedUsd: 0.5 } },
          },
        })
      }
      if (url === "/telemetry/retention") {
        if (retentionMode === "fail") return fail(500)
        if (retentionMode === "malformed") return ok({ error: "bad" })
        return ok({ kind: "sqlite", held: 5, retentionDays: 30, oldestTimestamp: NOW - 35 * DAY, asOf: NOW })
      }
      if (url === "/profiles/list") return ok({ profiles: [{ id: "work", type: "claude-max", isActive: true, loggedIn: true }] })
      return ok({})
    })

    await h.refresh()
    expect(h.html()).toContain("$9.00")
    expect(h.html()).toContain("3 requests · est. API value · 30d")
    expect(h.state().lastRetention).toMatchObject({ kind: "sqlite", retentionDays: 30 })
    const savedAt = h.state().lastMonthAt

    // Advance past 60s cache window; fail retention and return malformed month JSON.
    h.advance(61_000)
    monthMode = "malformed"
    retentionMode = "fail"
    await h.refresh()
    expect(h.html()).toContain("$9.00")
    expect(h.html()).toContain("3 requests · est. API value · 30d · partial · stale")
    expect(h.html()).toContain("Past usage · not a configured account · 30d · partial · stale")
    expect(h.state().lastMonthAt).toBe(savedAt)
    expect(h.state().lastRetention).toBeNull()

    // Next poll (10s later) must retry and recover month summary; malformed retention stays partial.
    h.advance(10_000)
    monthMode = "ok"
    retentionMode = "malformed"
    await h.refresh()
    expect(h.html()).toContain("3 requests · est. API value · 30d · partial")
    expect(h.html()).not.toContain("stale")
    expect(h.state().lastRetention).toBeNull()

    // Valid retention restores 30d.
    h.advance(10_000)
    retentionMode = "ok"
    await h.refresh()
    expect(h.html()).toContain("3 requests · est. API value · 30d")
    expect(h.html()).not.toContain("partial")
    expect(h.html()).not.toContain("stale")
    expect(h.state().lastRetention).toMatchObject({ kind: "sqlite", retentionDays: 30 })
  })
})

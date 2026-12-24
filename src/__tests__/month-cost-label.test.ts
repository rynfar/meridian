/**
 * Tests for 30-day account cost completeness labels and landing page failure states.
 * Evaluates the exact browser JS shipped inside landingHtml.
 */
import { describe, expect, it } from "bun:test"
import { runInNewContext } from "node:vm"
import { describeMonthCostWindow, MONTH_WINDOW_MS, monthCostLabelJs } from "../telemetry/monthCostLabel"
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
    expect(landingHtml).toContain(`var MONTH_WINDOW_MS=${MONTH_WINDOW_MS};`)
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
          ? ok({ windowMs: MONTH_WINDOW_MS, truncated: false, costEstimate: { totalUsd: 12.5, byProfile: { work: { requests: 4, estimatedUsd: 12.5 }, oldacct: { requests: 2, estimatedUsd: 1.5 } } } })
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

  it("rejects malformed JSON, preserves cached data with · stale on refresh failure, and ignores failed retention responses", async () => {
    const h = createHarness(NOW)
    let monthMode: "ok" | "malformed" | "fail" = "ok"
    let retentionMode: "ok" | "fail" | "malformed" = "ok"
    h.setResponder((url) => {
      if (url === "/health") return ok({ auth: { loggedIn: true } })
      if (url.includes("window=86400000")) return ok({ totalRequests: 1, errorCount: 0, tokenUsage: {}, costEstimate: { totalUsd: 1, byProfile: {} }, totalDuration: {} })
      if (url.includes(`window=${MONTH_WINDOW_MS}&view=cost`)) {
        if (monthMode === "fail") return fail(500)
        if (monthMode === "malformed") return ok({ unexpected: true })
        return ok({ windowMs: MONTH_WINDOW_MS, truncated: false, costEstimate: { totalUsd: 9, byProfile: { work: { requests: 3, estimatedUsd: 9 }, oldacct: { requests: 1, estimatedUsd: 0.5 } } } })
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
    expect(h.html()).toContain("3 requests · est. API value · 30d · stale")
    expect(h.html()).toContain("Past usage · not a configured account · 30d · stale")
    expect(h.state().lastMonthAt).toBe(savedAt)
    expect(h.state().lastRetention).toMatchObject({ kind: "sqlite", retentionDays: 30 })

    // Next poll (10s later) must retry and recover; malformed retention still ignored.
    h.advance(10_000)
    monthMode = "ok"
    retentionMode = "malformed"
    await h.refresh()
    expect(h.html()).toContain("3 requests · est. API value · 30d")
    expect(h.html()).not.toContain("stale")
    expect(h.state().lastRetention).toMatchObject({ kind: "sqlite", retentionDays: 30 })
  })
})

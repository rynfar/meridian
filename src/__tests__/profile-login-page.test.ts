import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import { profileFactsJs } from "../telemetry/profileFacts"
import { profilePageHtml } from "../telemetry/profilePage"
import { profileProvidersJs } from "../telemetry/profileProviders"
import { profileLoginStatesJs } from "../telemetry/profileLoginStates"
import { profileCardStatusJs } from "../telemetry/profileCardStatus"

function pageFunction(name: string): string {
  const definition = profilePageHtml.match(new RegExp(`(?:async )?function ${name}\\([^]*?^\\}`, "m"))?.[0]
  if (!definition) throw new Error(`Missing rendered page function ${name}`)
  return definition
}

function pageDictionary(name: string): string {
  const declaration = profilePageHtml.match(new RegExp(`^var ${name} = [^\\n]+;`, "m"))?.[0]
  if (!declaration) throw new Error(`Missing rendered page dictionary ${name}`)
  return declaration
}

// Execute the page's actual minting functions rather than another copy of its
// algorithm. Only the transport/DOM boundaries are fixtures; no OAuth starts.
function pageFixture() {
  const requests: string[] = []
  const ids = ["ordinary", "__proto__", "constructor"]
  const source = [pageDictionary("loginLinks"), pageDictionary("mintingLinks"),
    "var loginBlocked = null; var loopbackOk = false; function applyLoginHrefs() {}",
    pageFunction("mintLoginLink"), pageFunction("loginHrefFor"), pageFunction("ensureLoginLinks"),
    "async function exercise() { await ensureLoginLinks(profiles); await ensureLoginLinks(profiles); return profiles.map(p => loginHrefFor(p.id)); } exercise();"].join("\n")
  const result = runInNewContext(source, {
    profiles: ids.map(id => ({ id, type: "claude-max" })),
    fetch: async (_url: string, init: { body: string }) => {
      const body: { profile: string } = JSON.parse(init.body)
      requests.push(body.profile)
      return { ok: true, json: async () => ({ mode: "paste", loginId: "fixture-" + body.profile,
        pasteAuthorizeUrl: "https://fixture.invalid/" + body.profile, expiresAt: Date.now() + 600000 }) }
    },
  })
  return { requests, result, ids }
}

test("all valid profile IDs mint links once, including Object prototype names", async () => {
  const { requests, result, ids } = pageFixture()
  const hrefs = await result
  expect(requests).toEqual(ids)
  expect(hrefs).toEqual(ids.map(id => "https://fixture.invalid/" + id))
})

function pendingAddFixture() {
  const stored = new Map<string, string>()
  const flow = { innerHTML: "", querySelector: () => ({ addEventListener() {}, focus() {} }) }
  const slot = { innerHTML: "", querySelector: (selector: string) => selector === ".add-input"
    ? { value: "live-verification" } : selector === ".add-flow" ? flow : { addEventListener() {}, focus() {} } }
  const context = { activeAdd: null, sessionStorage: {
    setItem: (key: string, value: string) => stored.set(key, value),
    getItem: (key: string) => stored.get(key) ?? null,
    removeItem: (key: string) => stored.delete(key),
  }, Date, URL, document: { getElementById: () => slot }, window: { open() {} },
    renderAddPanel: () => "PENDING AUTHORIZATION", setPanelMsg() {},
    setAddFormMsg() {}, setAddFormLocked() {}, resetAddForm() {}, scheduleAddPoll() {},
    fetch: async () => ({ ok: true, json: async () => ({ addId: "isolated-add-id",
      authorizeUrl: "https://claude.com/cai/oauth/authorize?state=synthetic-state", expiresAt: Date.now() + 600000 }) }) }
  return { context, stored, slot, flow }
}

test("pending account creation survives returning from the authorization page without storing its code", async () => {
  const { context, stored, flow } = pendingAddFixture()
  const helpers = profilePageHtml.includes("function savePendingAdd(") ? pageFunction("savePendingAdd") : ""
  await runInNewContext([pageFunction("addSlot"), helpers, pageFunction("showAddPanel"), pageFunction("startAdd"), "startAdd();"].join("\n"), context)
  expect(stored.size).toBe(1)
  expect([...stored.values()].some(value => value.includes("isolated-add-id"))).toBe(true)
  expect([...stored.values()].some(value => value.includes('"code"'))).toBe(false)
  flow.innerHTML = ""
  const restored = runInNewContext([pageFunction("addSlot"), pageFunction("savePendingAdd"), pageFunction("showAddPanel"),
    pageFunction("restorePendingAdd"), "restorePendingAdd(); activeAdd;"].join("\n"), { ...context, activeAdd: null })
  expect(restored.profile).toBe("live-verification")
  expect(restored.addId).toBe("isolated-add-id")
  expect(flow.innerHTML).toBe("PENDING AUTHORIZATION")
  expect(stored.size).toBe(1)
})

for (const invalid of [
  { profile: "live-verification", addId: "unknown-expiry", authorizeUrl: "https://claude.com/cai/oauth/authorize", expiresAt: null },
  { profile: "live-verification", addId: "unsafe", authorizeUrl: "javascript:alert(1)", expiresAt: Date.now() + 600000 },
  { profile: "../unsafe", addId: "bad-name", authorizeUrl: "https://claude.com/cai/oauth/authorize", expiresAt: Date.now() + 600000 },
]) {
  test(`returning account form discards ${invalid.addId} pending state`, () => {
    const { context, stored, slot, flow } = pendingAddFixture()
    stored.set("meridian.pendingAdd", JSON.stringify(invalid))
    const result = runInNewContext([pageFunction("addSlot"), pageFunction("savePendingAdd"), pageFunction("restorePendingAdd"),
      "restorePendingAdd();"].join("\n"), context)
    expect(result).toBe(false)
    expect(stored.size).toBe(0)
    expect(slot.innerHTML).toBe("")
    expect(flow.innerHTML).toBe("")
  })
}

test("account creation remains usable when browser storage is disabled", async () => {
  const { context, flow } = pendingAddFixture()
  const disabled = { ...context, sessionStorage: { setItem() { throw Error("storage disabled") } } }
  await runInNewContext([pageFunction("addSlot"), pageFunction("savePendingAdd"), pageFunction("showAddPanel"), pageFunction("startAdd"), "startAdd();"].join("\n"), disabled)
  expect(flow.innerHTML).toBe("PENDING AUTHORIZATION")
  expect(disabled.activeAdd).not.toBeNull()
})

type FixtureReply = { ok: boolean; status?: number; json: () => Promise<unknown> }
const HOSTED_URL = "https://claude.com/cai/oauth/authorize?fixture=hosted"
const LOOPBACK_URL = "https://claude.com/cai/oauth/authorize?fixture=loopback"
const PROBE_URL = "http://localhost:3456/profiles/add/status?addId=same-add"

// The page's real startAdd and loopbackReachable choose the panel; the start
// reply and the loopback probe are the only fixtures.
async function startAddWith(mode: string, probe: () => Promise<FixtureReply>) {
  const stored = new Map<string, string>()
  const requests: string[] = []
  const opened: string[] = []
  const flow = { innerHTML: "", querySelector: () => null }
  const slot = { querySelector: (selector: string) => selector === ".add-input" ? { value: "work" } : selector === ".add-flow" ? flow : null }
  const context: Record<string, unknown> = {
    activeAdd: null, Date, URL, AbortController, setTimeout, clearTimeout,
    sessionStorage: { setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) },
    document: { getElementById: () => slot }, window: { open: (url: string) => opened.push(url) },
    esc: (text: string) => text, ADD_ACCOUNT_STEP: "account step",
    renderWaitingPanel: (o: { authorizeUrl: string; pasteUrl: string }) => `WAITING ${o.authorizeUrl} INSTEAD ${o.pasteUrl}`,
    renderAddPanel: (_id: string, url: string) => `PASTE ${url}`,
    setPanelMsg() {}, setAddFormMsg() {}, setAddFormLocked() {}, scheduleAddPoll() {},
    fetch: async (url: string) => {
      requests.push(url)
      if (url !== "/profiles/add/start") return probe()
      return { ok: true, json: async () => ({ mode, addId: "same-add", profile: "work", expiresAt: Date.now() + 600000,
        authorizeUrl: mode === "redirect" ? LOOPBACK_URL : HOSTED_URL, pasteAuthorizeUrl: HOSTED_URL,
        loopbackAuthorizeUrl: LOOPBACK_URL, loopbackProbeUrl: PROBE_URL }) }
    },
  }
  await runInNewContext([pageFunction("addSlot"), pageFunction("savePendingAdd"), pageFunction("loopbackReachable"),
    pageFunction("showAddPanel"), pageFunction("startAdd"), "startAdd();"].join("\n"), context)
  const saved = JSON.parse(stored.get("meridian.pendingAdd") ?? "null")
  return { requests, opened, panel: flow.innerHTML, saved }
}

const denied = { ok: false, status: 401, json: async () => ({ error: "Unauthorized" }) }
for (const { name, mode, probe, loopback, probed } of [
  { name: "a probe proving this add is held", mode: "paste", probe: async () => ({ ok: true, json: async () => ({ status: "waiting", profileId: "work" }) }), loopback: true, probed: true },
  { name: "an unreachable or blocked localhost probe", mode: "paste", probe: async () => { throw new TypeError("Failed to fetch") }, loopback: false, probed: true },
  { name: "a protected probe that denies this browser", mode: "paste", probe: async () => denied, loopback: false, probed: true },
  { name: "another instance answering the probe", mode: "paste", probe: async () => ({ ok: false, status: 410, json: async () => ({ code: "expired_add" }) }), loopback: false, probed: true },
  { name: "the server already deciding redirect", mode: "redirect", probe: async () => denied, loopback: true, probed: false },
]) {
  test(`account creation after ${name} opens the ${loopback ? "loopback" : "hosted"} sign-in for the same add`, async () => {
    const { requests, opened, panel, saved } = await startAddWith(mode, probe)
    const expected = loopback ? LOOPBACK_URL : HOSTED_URL
    expect(requests).toEqual(probed ? ["/profiles/add/start", PROBE_URL] : ["/profiles/add/start"])
    expect(opened).toEqual([expected])
    expect(panel).toBe(loopback ? `WAITING ${LOOPBACK_URL} INSTEAD ${HOSTED_URL}` : `PASTE ${HOSTED_URL}`)
    expect(saved).toEqual({ profile: "work", addId: "same-add", expiresAt: saved.expiresAt, authorizeUrl: expected,
      pasteAuthorizeUrl: HOSTED_URL, ...(loopback ? { loopbackAuthorizeUrl: LOOPBACK_URL } : {}) })
  })
}

// Each request stays open until the test answers it, so replies can land after
// the panel moved on, and a dropped connection is a rejected request.
function heldRequests(events: string[]) {
  const held: Array<{ resolve: (reply: FixtureReply) => void; reject: (error: Error) => void }> = []
  const request = (index: number) => {
    const open = held[index]
    if (!open) throw new Error(`No request #${index} is open`)
    return open
  }
  return {
    fetch: (url: string) => {
      events.push(`fetch ${url}`)
      return new Promise<FixtureReply>((resolve, reject) => held.push({ resolve, reject }))
    },
    reply: (index: number, ok: boolean, body: unknown) => request(index).resolve({ ok, json: async () => body }),
    drop: (index: number) => request(index).reject(new TypeError("Failed to fetch")),
  }
}

// Runs the page's real status poll and outcome handlers.
function addStatusFixture() {
  const events: string[] = []
  const requests = heldRequests(events)
  const context: Record<string, unknown> = {
    activeAdd: null, Date, window: {}, events, fetch: requests.fetch,
    addFlow: () => ({}),
    setPanelMsg: (_flow: unknown, text: string, kind: string) => events.push(`message ${kind} ${text}`),
    savePendingAdd: (add: unknown) => events.push(add ? "save" : "clear"),
    scheduleAddPoll: () => events.push("poll"), stopAddPoll: () => events.push("stop"),
    meridianCardStatus: { beginUpdate: (id: string) => events.push(`update ${id}`) },
    refresh: () => events.push("refresh"),
  }
  const page: { check: () => Promise<void>; finish: (add: unknown, profileId?: string) => void } = runInNewContext(
    [pageFunction("checkAddStatus"), pageFunction("failAdd"), pageFunction("finishAdd"),
      "function resetAddForm() { events.push('reset'); activeAdd = null; }",
      "({ check: checkAddStatus, finish: finishAdd });"].join("\n"), context)
  return { context, events, reply: requests.reply, drop: requests.drop, check: page.check, finish: page.finish }
}

// A reload after the add's local expiry: the server may still be exchanging a
// callback admitted in time, or hold its result, so the restored panel asks it.
for (const { name, ok, body, outcome } of [
  { name: "completed", ok: true, body: { status: "completed", profileId: "work" }, outcome: ["reset ", "update work", "refresh"] },
  { name: "no longer held", ok: false, body: { code: "expired_add", error: "This sign-in is no longer open. Start it again." },
    outcome: ["stop", "message err This sign-in is no longer open. Start it again."] },
]) {
  test(`a restored add past its local expiry ends as the server reports it: ${name}`, async () => {
    const events: string[] = []
    const requests = heldRequests(events)
    const stored = new Map<string, string>([["meridian.pendingAdd", JSON.stringify({ profile: "work", addId: "expired-draft",
      expiresAt: Date.now() - 60000, authorizeUrl: HOSTED_URL, pasteAuthorizeUrl: HOSTED_URL })]])
    const flow = { innerHTML: "", querySelector: () => null }
    const context: Record<string, unknown> = {
      activeAdd: null, Date, URL, window: {}, events, fetch: requests.fetch,
      sessionStorage: { setItem: (key: string, value: string) => stored.set(key, value),
        getItem: (key: string) => stored.get(key) ?? null, removeItem: (key: string) => stored.delete(key) },
      document: { getElementById: () => ({ querySelector: (selector: string) => selector === ".add-flow" ? flow : null }) },
      renderAddPanel: (_id: string, url: string) => `PASTE ${url}`, setAddFormLocked() {},
      setPanelMsg: (_flow: unknown, text: string, kind: string) => events.push(`message ${kind} ${text}`),
      scheduleAddPoll: () => events.push("poll"), stopAddPoll: () => events.push("stop"),
      meridianCardStatus: { beginUpdate: (id: string) => events.push(`update ${id}`) },
      refresh: () => events.push("refresh"),
    }
    const page: { restore: () => boolean; check: () => Promise<void> } = runInNewContext([pageFunction("addSlot"),
      pageFunction("savePendingAdd"), pageFunction("showAddPanel"), pageFunction("restorePendingAdd"),
      pageFunction("checkAddStatus"), pageFunction("failAdd"), pageFunction("finishAdd"),
      "function resetAddForm(prefill) { events.push('reset ' + prefill); activeAdd = null; savePendingAdd(null); }",
      "({ restore: restorePendingAdd, check: checkAddStatus });"].join("\n"), context)

    expect(page.restore()).toBe(true)
    expect(flow.innerHTML).toBe(`PASTE ${HOSTED_URL}`)
    expect(JSON.parse(stored.get("meridian.pendingAdd") ?? "null")?.addId).toBe("expired-draft")
    const settled = page.check()
    requests.reply(0, ok, body)
    await settled
    expect(events).toEqual(["reset work", "poll", "fetch /profiles/add/status?addId=expired-draft", ...outcome])
    expect(stored.size).toBe(0)
  })
}

test("the add status poll ignores a stale reply and finishes the live add once", async () => {
  const { context, events, reply, check, finish } = addStatusFixture()
  const cancelled = { profile: "work", addId: "cancelled", expiresAt: Date.now() + 600000 }
  const live = { profile: "work", addId: "live", expiresAt: Date.now() + 600000 }

  context.activeAdd = cancelled
  const stale = check()
  context.activeAdd = live
  reply(0, true, { status: "completed", profileId: "work" })
  await stale
  expect(events).toEqual(["fetch /profiles/add/status?addId=cancelled"])

  const waiting = check()
  reply(1, true, { status: "waiting", profileId: "work" })
  await waiting
  const completed = check()
  reply(2, true, { status: "completed", profileId: "work" })
  await completed
  // The paste for the same add answers after the poll already closed it.
  finish(live, undefined)
  expect(events.slice(1)).toEqual(["fetch /profiles/add/status?addId=live", "poll",
    "fetch /profiles/add/status?addId=live", "reset", "update work", "refresh"])
  expect(context.activeAdd).toBeNull()
})

for (const { name, ok, body } of [
  { name: "a failed add", ok: true, body: { status: "failed", profileId: "work", code: "login_denied", error: "Claude did not authorize this sign-in. Start the add again." } },
  { name: "an add the server no longer holds", ok: false, body: { code: "expired_add", error: "This sign-in is no longer open. Start it again." } },
]) {
  test(`the add status poll stops on ${name} and keeps the server's reason`, async () => {
    const { context, events, reply, check } = addStatusFixture()
    const add = { profile: "work", addId: "ended", expiresAt: Date.now() + 600000 }
    context.activeAdd = add
    const ended = check()
    reply(0, ok, body)
    await ended
    await check()
    expect(events).toEqual(["fetch /profiles/add/status?addId=ended", "stop", "clear", `message err ${body.error}`])
    expect(context.activeAdd).toBe(add)
  })
}

test("an add whose callback was admitted just before expiry still completes from the server's status", async () => {
  const { context, events, reply, check } = addStatusFixture()
  const add = { profile: "work", addId: "late", expiresAt: Date.now() - 1000 }
  context.activeAdd = add
  const exchanging = check()
  reply(0, true, { status: "waiting", profileId: "work" })
  await exchanging
  const completed = check()
  reply(1, true, { status: "completed", profileId: "work" })
  await completed
  expect(events).toEqual(["fetch /profiles/add/status?addId=late", "poll",
    "fetch /profiles/add/status?addId=late", "reset", "update work", "refresh"])
  expect(context.activeAdd).toBeNull()
})

test("an unreachable add status is retried until the add expires, then the poll ends", async () => {
  const { context, events, drop, check } = addStatusFixture()
  const add = { profile: "work", addId: "offline", expiresAt: Date.now() + 600000 }
  context.activeAdd = add
  const retried = check()
  drop(0)
  await retried
  add.expiresAt = Date.now() - 1
  const ended = check()
  drop(1)
  await ended
  await check()
  expect(events).toEqual(["fetch /profiles/add/status?addId=offline", "poll",
    "fetch /profiles/add/status?addId=offline", "stop", "clear",
    "message err Could not reach Meridian to finish this sign-in. Reload the page to see whether the profile was created."])
  expect(context.activeAdd).toBe(add)
})

// Runs the page's real renewal paste, status poll and finish; the panel's DOM
// and card refresh are the fixtures.
function renewalFixture() {
  const events: string[] = []
  const requests = heldRequests(events)
  const control = { disabled: true, value: "pasted-code#pasted-state", focus() {} }
  const context: Record<string, unknown> = {
    activeLogin: null, Date, window: {}, events, fetch: requests.fetch, loginWarnings: {},
    loginSlot: () => ({ querySelector: () => control, querySelectorAll: () => [] }),
    setLoginMsg: (text: string, kind: string) => events.push(`message ${kind} ${text}`),
    scheduleLoginPoll: () => events.push("poll"), stopLoginPoll: () => events.push("stop"),
    saveLoginWarnings: () => events.push("save warnings"), retireLoginLink: () => events.push("retire"),
    meridianCardStatus: { beginUpdate: (id: string) => events.push(`update ${id}`) },
    refresh: () => events.push("refresh"),
  }
  const page: { submit: () => Promise<void>; check: () => Promise<void> } = runInNewContext(
    [pageFunction("checkLoginStatus"), pageFunction("finishLogin"), pageFunction("submitLogin"),
      "({ submit: submitLogin, check: checkLoginStatus });"].join("\n"), context)
  return { context, events, reply: requests.reply, submit: page.submit, check: page.check }
}

test("a renewal paste that loses to the callback keeps polling and shows the winner's wrong-account warning", async () => {
  const { context, events, reply, submit, check } = renewalFixture()
  const replaced = { profile: "work", loginId: "replaced", expiresAt: Date.now() + 600000 }
  const login = { profile: "work", loginId: "live", expiresAt: Date.now() + 600000 }
  const warning = "That sign-in was personal's Claude account, so it renewed personal instead of work."

  context.activeLogin = replaced
  const stale = check()
  context.activeLogin = login
  reply(0, true, { status: "completed", profileId: "work" })
  await stale

  const pasted = submit()
  reply(1, false, { code: "expired_login", error: "This login is no longer open." })
  await pasted
  const won = check()
  reply(2, true, { status: "completed", profileId: "personal", requestedProfileId: "work", warning })
  await won

  expect(events).toEqual(["fetch /profiles/login/status?loginId=replaced",
    "message busy Exchanging…", "fetch /profiles/login/complete", "message err This login is no longer open.", "poll",
    "fetch /profiles/login/status?loginId=live", "stop", "save warnings", "update personal", "retire", "refresh"])
  expect(context.activeLogin).toBeNull()
  expect(context.loginWarnings).toEqual({ work: warning })
})

// Draws the page's real render() over a profile that lost its login and one
// whose quota read found no token, the two ways / flags an account that cannot
// serve. The provider grouping and the access wording are the page's own;
// everything else around the cards is a stub.
function renderCards(profiles: Array<Record<string, unknown>>, quota: Array<Record<string, unknown>>) {
  const content = { innerHTML: "" }
  const isUnusable = profilePageHtml.match(/^function isUnusable\(p\)\{.*\}$/m)?.[0]
  if (!isUnusable) throw new Error("Missing rendered page function isUnusable")
  const none = () => ""
  runInNewContext([profileFactsJs, profileProvidersJs, profileLoginStatesJs, profileCardStatusJs, isUnusable, pageFunction("render"), "render(data, quota);"].join("\n"), {
    data: { profiles }, quota: { profiles: quota },
    document: { getElementById: () => content },
    meridianReorder: { sortProfiles: (list: unknown[]) => list, focusAnchor: none, envPinned: () => true,
      noteHtml: none, handleHtml: none, restoreFocus: none },
    esc: (value: unknown) => String(value), profileAnchorElementId: (id: string) => "profile-" + id,
    renderSpentBadge: none, factRows: none, profileFacts: () => [],
    loginHrefFor: none, renderUsageSection: none, applyLoginHrefs: none, ensureLoginLinks: none,
    meridianPatch: { html: (target: { innerHTML: string }, markup: string) => { target.innerHTML = markup } },
    loginPanelOpen: () => false, lastProfilesRequestedAt: null, updatePollTimer: null,
    afterRender: none, loginSlot: () => null, activeLogin: null, editingProfile: null, renameError: null,
    removingProfile: null, removeError: null, renderProviderChips: none, renderLoginChips: none, providersPresent: [],
    chatGptOwnerInfo: null, renderAccessNote: none, renderLoginRows: none, renderLoginWarning: none,
    ICON_PENCIL: "", ICON_CHECK: "", ICON_X: "", ICON_TRASH: "",
  })
  const cards = content.innerHTML.split(/<div class="profile-card(?=[ "])/).slice(1)
  return Object.fromEntries(cards.map(card => [card.match(/data-id="([^"]+)"/)?.[1], card]))
}

test("a profile that cannot serve gets the needs-login border and badge, as on /, Claude and ChatGPT alike", () => {
  const owner = { name: "meridian", webSignIn: true }
  const cards = renderCards(
    [{ id: "lapsed", type: "claude-max", loggedIn: false }, { id: "tokenless", type: "claude-max", loggedIn: true },
      { id: "healthy", type: "claude-max", loggedIn: true, isActive: true }, { id: "api", type: "api", loggedIn: true },
      { id: "seat-out", provider: "chatgpt", type: "chatgpt", loggedIn: false, isActive: true, owner },
      { id: "seat-ok", provider: "chatgpt", type: "chatgpt", loggedIn: true, owner }],
    [{ id: "tokenless", error: "no_token" }, { id: "api", error: "not_oauth" }],
  )
  for (const id of ["lapsed", "tokenless", "seat-out"]) {
    expect(cards[id]).toMatch(/^ provider-(claude|chatgpt)( active)? needs-login"/)
    expect(cards[id]).toContain('class="profile-badge badge-needs-login"')
    expect(cards[id]).toContain(">needs login</span>")
  }
  expect(cards.lapsed).toContain('title="Cannot serve requests. Log in again below."')
  expect(cards["seat-out"]).toStartWith(' provider-chatgpt active needs-login"')
  for (const id of ["healthy", "api", "seat-ok"]) {
    expect(cards[id]).not.toContain("needs-login")
  }
  expect(cards.healthy).toStartWith(' provider-claude active"')
})

test("the needs-login border is solid red, and an active card keeps its brand ring", () => {
  expect(profilePageHtml).toContain(".profile-card.needs-login { border-color: var(--red); }")
  // Declared after the active rule, so red wins the border and the ring stays.
  const css = profilePageHtml.slice(0, profilePageHtml.indexOf("</style>"))
  expect(css.indexOf(".profile-card.needs-login {")).toBeGreaterThan(
    css.indexOf(".profile-card.active { border-color: var(--brand, var(--accent)); box-shadow: 0 0 0 1px var(--brand, var(--accent)); }"))
  expect(profilePageHtml).toContain(".badge-needs-login { background: rgba(248,81,73,0.12); color: var(--red);")
  expect(profilePageHtml).not.toContain("dashed")
})

test("an older /profiles/list answer landing after a newer one is not drawn", async () => {
  const pending: Array<(body: unknown) => void> = []
  const drawn: string[] = []
  const source = ["var refreshesIssued = 0; var refreshDrawn = 0;", pageFunction("refresh"),
    "var exercise = { refresh: refresh, last: function () { return lastProfiles; } };"].join("\n")
  const context: Record<string, unknown> = {
    editingProfile: null, removingProfile: null, detailFactFocused: () => false,
    lastQuota: null, lastProfiles: null, lastProfilesRequestedAt: null,
    meridianReorder: { adopt() {} }, adoptChatGpt() {}, noticeNewChatGptSeats() {},
    render: (data: { tag: string }) => { drawn.push(data.tag) },
    document: { getElementById: () => ({ innerHTML: "" }) },
    fetch: async (url: string) => url === "/profiles/list"
      ? { ok: true, json: () => new Promise(resolve => pending.push(resolve)) }
      : null,
  }
  runInNewContext(source, context)
  const page = context.exercise as { refresh: () => Promise<void>; last: () => { tag: string } | null }
  const older = page.refresh()
  const newer = page.refresh()
  for (let i = 0; i < 20 && pending.length < 2; i++) await Bun.sleep(1)
  expect(pending).toHaveLength(2)
  pending[1]!({ tag: "newer", profiles: [] })
  await newer
  pending[0]!({ tag: "older", profiles: [] })
  await older
  expect(drawn).toEqual(["newer"])
  expect(page.last()?.tag).toBe("newer")
})

// The page's own sign-in finish path, with only its transport and DOM edges as
// fixtures. A wrong-account outcome is the server's additive answer: the code
// renewed `other-b`, the profile that asked was `renew-a`.
function finishFixture(stored = new Map<string, string>()) {
  const starts: string[] = []
  const completes: Array<(body: unknown) => void> = []
  const mints: Promise<unknown>[] = []
  const beginUpdates: string[] = []
  const opened: Array<{ profile: string; loginId: string }> = []
  const calls = { refresh: 0, redraw: 0, stopPoll: 0 }
  const names = ["mintLoginLink", "loginHrefFor", "ensureLoginLinks", "retireLoginLink", "finishLogin", "submitLogin",
    "saveLoginWarnings", "restoreLoginWarnings", "renderLoginWarning", "dismissLoginWarning", "retryLogin",
    "onLoginLinkClick", "attr", "codeSpans"]
  const source = [pageDictionary("loginLinks"), pageDictionary("mintingLinks"), pageDictionary("loginWarnings"),
    "var loginBlocked = null; var loopbackOk = false;", ...names.map(pageFunction),
    "var pageEnsure = ensureLoginLinks; ensureLoginLinks = function (p) { var r = pageEnsure(p); mints.push(r); return r; };"].join("\n")
  const context: Record<string, unknown> = {
    starts, mints, activeLogin: null,
    lastProfiles: { profiles: [{ id: "renew-a", type: "claude-max" }, { id: "other-b", type: "claude-max" }] },
    esc: (value: unknown) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    sessionStorage: { setItem: (k: string, v: string) => stored.set(k, v), getItem: (k: string) => stored.get(k) ?? null },
    loginSlot: () => ({ querySelector: (s: string) => s === ".login-input" ? { value: "synthetic-code", focus() {} } : null,
      querySelectorAll: () => [] }),
    setLoginMsg() {}, showLoginMessage() {}, applyLoginHrefs() {}, window: {},
    stopLoginPoll: () => { calls.stopPoll++ }, refresh: () => { calls.refresh++ }, redraw: () => { calls.redraw++ },
    setTimeout: (fn: () => void) => fn(),
    meridianCardStatus: { beginUpdate: (id: string) => beginUpdates.push(id) },
    openLoginPanel: (profile: string, link: { loginId: string }) => opened.push({ profile, loginId: link.loginId }),
    fetch: (url: string, init: { body: string }) => {
      if (url === "/profiles/login/start") {
        const { profile } = JSON.parse(init.body)
        starts.push(profile)
        const loginId = `fresh-${profile}-${starts.length}`
        return Promise.resolve({ ok: true, json: async () => ({ mode: "paste", loginId,
          pasteAuthorizeUrl: "https://fixture.invalid/" + loginId, expiresAt: Date.now() + 600000 }) })
      }
      if (url === "/profiles/login/complete") return new Promise(resolve => completes.push(body => resolve({ ok: true, json: async () => body })))
      throw new Error("unexpected request " + url)
    },
  }
  runInNewContext(source, context)
  const later = Date.now() + 600000
  const links = context.loginLinks as Record<string, unknown>
  links["renew-a"] = { loginId: "used-a", hosted: "https://fixture.invalid/used-a", expiresAt: later }
  links["other-b"] = { loginId: "pending-b", hosted: "https://fixture.invalid/pending-b", expiresAt: later }
  type Page = { submitLogin(): Promise<void>; finishLogin(login: unknown, actual: string, outcome: unknown): void
    renderLoginWarning(p: { id: string; type: string }): string; restoreLoginWarnings(): boolean
    loginHrefFor(id: string): string; retryLogin(ev: unknown, el: unknown): boolean; dismissLoginWarning(id: string): void }
  return { page: context as unknown as Page, context, stored, starts, completes, mints, beginUpdates, opened, calls }
}

const wrongAccount = { success: true, profile: "other-b", requestedProfileId: "renew-a",
  warning: "Renewed other-b instead <img src=x onerror=alert(1)>; renew-a still needs its own account." }
const cardOf = (id: string) => ({ id, type: "claude-max" })
const anchorFor = (id: string) => ({ getAttribute: (name: string) => name === "data-profile" ? id : null })

test("a paste that signs in another profile's account warns on the one that asked and offers a fresh sign-in for it", async () => {
  const f = finishFixture()
  const login = { profile: "renew-a", loginId: "used-a" }
  f.context.activeLogin = login
  const first = f.page.submitLogin()
  await f.page.submitLogin()
  expect(f.completes).toHaveLength(1)
  f.completes[0]!(wrongAccount)
  await first
  // A retry before the fresh login is minted does not spend the warning.
  let prevented = false
  expect(f.page.retryLogin({ preventDefault: () => { prevented = true } }, anchorFor("renew-a"))).toBe(false)
  expect(prevented).toBe(true)
  await Promise.all(f.mints)

  expect(f.context.activeLogin).toBeNull()
  expect(f.beginUpdates).toEqual(["other-b"])
  expect(f.calls.refresh).toBe(1)
  expect(f.starts).toEqual(["renew-a"])
  const fresh = f.page.loginHrefFor("renew-a")
  expect(fresh).toBe("https://fixture.invalid/fresh-renew-a-1")
  const warning = f.page.renderLoginWarning(cardOf("renew-a"))
  expect(warning).toContain("Renewed other-b instead &lt;img src=x onerror=alert(1)&gt;")
  expect(warning).not.toContain("<img")
  expect(warning).toContain(`href="${fresh}"`)
  expect(warning).toContain('rel="noopener noreferrer"')
  expect(warning).toContain('data-profile="renew-a"')
  expect(warning).not.toContain("used-a")
  expect(f.page.renderLoginWarning(cardOf("other-b"))).toBe("")
  expect([...f.stored.values()].join()).not.toContain("synthetic-code")

  const reloaded = finishFixture(f.stored)
  expect(reloaded.page.restoreLoginWarnings()).toBe(true)
  expect(reloaded.page.renderLoginWarning(cardOf("renew-a"))).toContain("renew-a still needs its own account")

  expect(f.page.retryLogin({ preventDefault() { throw new Error("a minted retry must follow its href") } }, anchorFor("renew-a"))).toBe(true)
  expect(f.opened).toEqual([{ profile: "renew-a", loginId: "fresh-renew-a-1" }])
  expect(f.page.renderLoginWarning(cardOf("renew-a"))).toBe("")
  expect(f.stored.get("meridian.loginWarnings")).toBe("{}")
})

test("a paste answered after its panel was replaced applies once and leaves the newer panel open", async () => {
  const f = finishFixture()
  const login = { profile: "renew-a", loginId: "used-a" }
  f.context.activeLogin = login
  const pasted = f.page.submitLogin()
  const newer = { profile: "other-b", loginId: "pending-b" }
  f.context.activeLogin = newer
  f.completes[0]!(wrongAccount)
  await pasted
  f.page.finishLogin(login, "other-b", wrongAccount)
  await Promise.all(f.mints)
  expect(f.context.activeLogin).toBe(newer)
  expect(f.calls.stopPoll).toBe(0)
  expect(f.calls.refresh).toBe(1)
  expect(f.beginUpdates).toEqual(["other-b"])
  expect(f.page.renderLoginWarning(cardOf("renew-a"))).toContain("Renewed other-b instead")
})

test("signing the profile in as itself clears its warning, and dismiss clears it too", async () => {
  const f = finishFixture()
  f.page.finishLogin({ profile: "renew-a", loginId: "used-a" }, "other-b", wrongAccount)
  f.page.finishLogin({ profile: "renew-a", loginId: "fresh-renew-a-1" }, "renew-a", { success: true, profile: "renew-a" })
  expect(f.page.renderLoginWarning(cardOf("renew-a"))).toBe("")
  expect(f.beginUpdates).toEqual(["other-b", "renew-a"])
  f.page.finishLogin({ profile: "renew-a", loginId: "fresh-renew-a-2" }, "other-b", wrongAccount)
  f.page.dismissLoginWarning("renew-a")
  expect(f.page.renderLoginWarning(cardOf("renew-a"))).toBe("")
  expect(f.stored.get("meridian.loginWarnings")).toBe("{}")
  await Promise.all(f.mints)
})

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
    setAddFormMsg() {}, setAddFormLocked() {}, resetAddForm() {},
    fetch: async () => ({ ok: true, json: async () => ({ addId: "isolated-add-id",
      authorizeUrl: "https://claude.com/cai/oauth/authorize?state=synthetic-state", expiresAt: Date.now() + 600000 }) }) }
  return { context, stored, slot, flow }
}

test("pending account creation survives returning from the authorization page without storing its code", async () => {
  const { context, stored, flow } = pendingAddFixture()
  const helpers = profilePageHtml.includes("function savePendingAdd(") ? pageFunction("savePendingAdd") : ""
  await runInNewContext([pageFunction("addSlot"), helpers, pageFunction("startAdd"), "startAdd();"].join("\n"), context)
  expect(stored.size).toBe(1)
  expect([...stored.values()].some(value => value.includes("isolated-add-id"))).toBe(true)
  expect([...stored.values()].some(value => value.includes('"code"'))).toBe(false)
  flow.innerHTML = ""
  const restored = runInNewContext([pageFunction("addSlot"), pageFunction("savePendingAdd"), pageFunction("restorePendingAdd"),
    "restorePendingAdd(); activeAdd;"].join("\n"), { ...context, activeAdd: null })
  expect(restored.profile).toBe("live-verification")
  expect(restored.addId).toBe("isolated-add-id")
  expect(flow.innerHTML).toBe("PENDING AUTHORIZATION")
  expect(stored.size).toBe(1)
})

for (const invalid of [
  { profile: "live-verification", addId: "expired", authorizeUrl: "https://claude.com/cai/oauth/authorize", expiresAt: 1 },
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
  await runInNewContext([pageFunction("addSlot"), pageFunction("savePendingAdd"), pageFunction("startAdd"), "startAdd();"].join("\n"), disabled)
  expect(flow.innerHTML).toBe("PENDING AUTHORIZATION")
  expect(disabled.activeAdd).not.toBeNull()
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
    chatGptOwnerInfo: null, renderAccessNote: none, renderLoginRows: none,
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


// The real page's login panel and fallback functions, run against fixtures so
// the waiting panel, click freshness check and fresh-paste fallback cannot
// regress without the rendered page breaking.
test("the automatic sign-in waiting panel keeps a paste box and a fresh code-page link", () => {
  const value = runInNewContext(
    [pageFunction("renderWaitingPanel"),
      "renderWaitingPanel('socials', 'https://claude.example/loopback', 'https://claude.example/code')"].join("\n"),
    { esc: (text: unknown) => String(text), PROFILE_INPUT_ATTRS: 'autocomplete="off"' },
  )
  expect(value).toContain('aria-label="Authorization code or callback URL"')
  expect(value).toContain('onclick="submitLogin()"')
  expect(value).toContain("Waiting for you to finish signing in")
  expect(value).toContain('href="https://claude.example/code"')
  expect(value).toContain('onclick="switchToPaste();return true;"')
})

test("a stale pre-minted link is refreshed on click instead of opening a dead state", () => {
  const result = runInNewContext(
    [pageDictionary("loginLinks"),
      "var LOGIN_LINK_MIN_REMAINING_MS = 240000; var loginBlocked = null; var calls = [];",
      pageFunction("loginLinkNeedsRefresh"),
      "var refreshStaleLoginLink = () => calls.push('fresh');",
      "loginLinks.socials = { loginId: 'stale', expiresAt: Date.now() - 1 };",
      pageFunction("onLoginLinkClick"),
      `var handled = onLoginLinkClick({ preventDefault: () => calls.push('prevented') }, 'socials');
       ({ handled, calls });`].join("\n"),
    { Date },
  )
  expect(result).toEqual({ handled: false, calls: ["prevented", "fresh"] })
})

test("a fresh link lets the browser follow its href and opens the waiting panel", () => {
  const slot = { innerHTML: "" }
  const context: Record<string, unknown> = {
    loginSlot: () => slot,
    cancelLogin() {},
    bindPasteInput() {},
    scheduleLoginPoll() {},
    showLoginMessage() {},
    refreshStaleLoginLink() { throw new Error("must not refresh a fresh link") },
    esc: (text: unknown) => String(text),
    PROFILE_INPUT_ATTRS: "",
    Date,
  }
  const result = runInNewContext(
    [pageDictionary("loginLinks"),
      "var loopbackOk = true; var loginBlocked = null; var activeLogin = null;",
      "var LOGIN_LINK_MIN_REMAINING_MS = 240000;",
      "loginLinks.socials = { loginId: 'live', expiresAt: Date.now() + 600000, hosted: 'https://claude.example/code', loopback: 'https://claude.example/loopback' };",
      pageFunction("loginLinkNeedsRefresh"), pageFunction("renderWaitingPanel"),
      pageFunction("renderPastePanel"), pageFunction("renderOauthPanel"),
      pageFunction("openLoginPanel"), pageFunction("onLoginLinkClick"),
      "var handled = onLoginLinkClick({ preventDefault() { throw new Error('prevented'); } }, 'socials'); ({ handled, activeLogin });"].join("\n"),
    context,
  )
  expect(result).toMatchObject({ handled: true, activeLogin: { profile: "socials", loginId: "live", mode: "redirect" } })
  expect(slot.innerHTML).toContain('onclick="submitLogin()"')
  expect(slot.innerHTML).toContain("https://claude.example/loopback")
})

test("a failed automatic sign-in falls back to a fresh code login with an explanatory note", async () => {
  const slot = { innerHTML: "" }
  const context: Record<string, unknown> = {
    loginSlot: () => slot,
    bindPasteInput() {},
    applyLoginHrefs() {},
    scheduleLoginPoll() {},
    esc: (text: unknown) => String(text),
    PROFILE_INPUT_ATTRS: "",
    Date,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        mode: "paste",
        loginId: "fresh-login",
        pasteAuthorizeUrl: "https://claude.example/new-code-page",
        expiresAt: Date.now() + 600000,
      }),
    }),
  }
  const result = await runInNewContext(
    [pageDictionary("loginLinks"), pageDictionary("mintingLinks"),
      "var loginBlocked = null; var loopbackOk = null; var activeLogin = null;",
      "activeLogin = { profile: 'socials', loginId: 'old', pasteUrl: 'https://old', mode: 'redirect', spent: true };",
      pageFunction("renderOauthPanel"), pageFunction("renderPastePanel"),
      pageFunction("mintLoginLink"), pageFunction("startFreshPasteLogin"),
      "startFreshPasteLogin('socials', 'That sign-in is for the wrong account.').then(() => activeLogin);"].join("\n"),
    context,
  )
  expect(result).toMatchObject({ profile: "socials", loginId: "fresh-login", mode: "paste", spent: false })
  expect(slot.innerHTML).toContain("That sign-in is for the wrong account.")
  expect(slot.innerHTML).toContain("https://claude.example/new-code-page")
  expect(slot.innerHTML).toContain('onclick="submitLogin()"')
})


test("a paste losing the race to a completing callback follows the callback instead of stranding the panel", async () => {
  const calls: string[] = []
  const slot = {
    querySelector(selector: string) {
      return selector === ".login-input" ? { value: "pasted-code", focus() {} } : null
    },
    querySelectorAll() { return [] },
  }
  const context = {
    activeLogin: { profile: "socials", loginId: "shared", mode: "paste", spent: false },
    loginSlot: () => slot,
    setLoginMsg: (text: string, kind: string) => calls.push(kind + ":" + text),
    stopLoginPoll: () => calls.push("stopPoll"),
    scheduleLoginPoll: () => calls.push("schedulePoll"),
    finishLogin: () => calls.push("finishLogin"),
    applyTerminalLoginFailure: (text: string) => calls.push("terminal:" + text),
    fetch: async (url: string) => {
      calls.push(String(url))
      if (String(url).includes("/profiles/login/complete")) {
        return { ok: false, json: async () => ({ code: "expired_login", error: "This login is no longer open." }) }
      }
      return { ok: true, json: async () => ({ status: "completed", profileId: "socials" }) }
    },
  }
  await runInNewContext([
    pageFunction("submitLogin"), pageFunction("reconcileFailedCompletion"), "submitLogin();",
  ].join("\n"), context)
  expect(calls).toContain("finishLogin")
  expect(calls.some(call => call.startsWith("terminal:"))).toBe(false)
  expect(calls.some(call => call.includes("/profiles/login/status"))).toBe(true)
})

test("a paste that loses to a callback still exchanging waits for its outcome", async () => {
  const calls: string[] = []
  const context = {
    activeLogin: { profile: "socials", loginId: "shared", mode: "paste", spent: true },
    setLoginMsg: (text: string, kind: string) => calls.push(kind + ":" + text),
    scheduleLoginPoll: () => calls.push("schedulePoll"),
    finishLogin: () => calls.push("finishLogin"),
    applyTerminalLoginFailure: (text: string) => calls.push("terminal:" + text),
    fetch: async () => ({ ok: true, json: async () => ({ status: "waiting", profileId: "socials" }) }),
  }
  await runInNewContext([
    pageFunction("retainUncertainLogin"), pageFunction("reconcileFailedCompletion"),
    "reconcileFailedCompletion('shared', 'This login is no longer open.');",
  ].join("\n"), context)
  expect(context.activeLogin.spent).toBe(false)
  expect(calls).toContain("schedulePoll")
  expect(calls.some(call => call.startsWith("busy:Completing"))).toBe(true)
  expect(calls).not.toContain("finishLogin")
})


// Runs the real reconcile + poll functions when the immediate paste completion
// failed, the status check is unavailable, and a later poll sees success.
async function reconcileThenComplete(firstStatus: () => Promise<unknown>) {
  const observed = { calls: [] as string[], finished: false, phase: 0 }
  const context = {
    activeLogin: null,
    fetch: async () => {
      if (observed.phase === 0) {
        observed.phase = 1
        return await firstStatus()
      }
      return { ok: true, status: 200, json: async () => ({ status: "completed", profileId: "socials" }) }
    },
    setLoginMsg: (text: string, kind: string) => observed.calls.push(kind + ":" + text),
    scheduleLoginPoll: () => observed.calls.push("schedulePoll"),
    stopLoginPoll: () => observed.calls.push("stopPoll"),
    finishLogin: () => { observed.calls.push("finishLogin"); observed.finished = true },
    applyTerminalLoginFailure: (text: string) => observed.calls.push("terminal:" + text),
    renderLoginRetryPanel: () => observed.calls.push("retryPanel"),
  }
  const result = await runInNewContext([
    pageFunction("reconcileFailedCompletion"), pageFunction("retainUncertainLogin"),
    pageFunction("applyTerminalLoginFailure"), pageFunction("checkLoginStatus"),
    "var activeLogin = { profile: 'socials', loginId: 'shared', mode: 'paste', spent: true };",
    "reconcileFailedCompletion('shared', 'This login is no longer open.').then(async () => {",
    "  var uncertain = { spent: activeLogin.spent, calls: observed.calls.slice() };",
    "  await checkLoginStatus();",
    "  return { uncertain, finished: observed.finished, activeLogin, calls: observed.calls.slice() };",
    "});",
  ].join("\n"), { ...context, observed })
  return result as { uncertain: { spent: boolean; calls: string[] }; finished: boolean; calls: string[] }
}

test("an unavailable status check after a lost paste race keeps polling and finishes when the callback completes", async () => {
  const result = await reconcileThenComplete(async () => { throw new Error("network down") })
  expect(result.uncertain.spent).toBe(false)
  expect(result.uncertain.calls.some(call => call.startsWith("terminal:"))).toBe(false)
  expect(result.uncertain.calls.some(call => call === "schedulePoll")).toBe(true)
  expect(result.uncertain.calls.some(call => call.startsWith("busy:"))).toBe(true)
  expect(result.finished).toBe(true)
  expect(result.calls).toContain("finishLogin")
})

for (const [label, firstStatus] of [
  ["non-OK", async () => ({ ok: false, status: 502, json: async () => ({ error: "Bad gateway" }) })],
  ["non-OK 410", async () => ({ ok: false, status: 410, json: async () => ({ error: "Login is no longer open" }) })],
  ["malformed", async () => ({ ok: true, status: 200, json: async () => null })],
  ["unknown status", async () => ({ ok: true, status: 200, json: async () => ({ status: "something-new" }) })],
] as const) {
  test(`a ${label} status response after a lost paste race keeps polling and finishes when the callback completes`, async () => {
    const result = await reconcileThenComplete(firstStatus)
    expect(result.uncertain.spent).toBe(false)
    expect(result.uncertain.calls.some(call => call.startsWith("terminal:"))).toBe(false)
    expect(result.uncertain.calls.some(call => call === "schedulePoll")).toBe(true)
    expect(result.finished).toBe(true)
    expect(result.calls).toContain("finishLogin")
  })
}

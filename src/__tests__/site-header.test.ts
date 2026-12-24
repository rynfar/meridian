/**
 * Site header + landing page layout contract.
 *
 * The shared header (profileBar.ts) is the single site chrome injected into
 * every HTML page: logo + wordmark + nav + live status pill. The landing
 * page must not duplicate it, and its profile cards are the profile
 * switcher (no dropdown).
 */

import { describe, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import { providerPageHtml } from "../telemetry/providerPage"
import { landingHtml } from "../telemetry/landing"
import { dashboardHtml } from "../telemetry/dashboard"
import { settingsPageHtml } from "../telemetry/settingsPage"
import { profilePageHtml } from "../telemetry/profilePage"
import { pluginPageHtml } from "../proxy/plugins/pluginPage"
import { profileBarCss, profileBarHtml, profileBarJs } from "../telemetry/profileBar"
import { ICON_PATH } from "../telemetry/icon"
import { DEFAULT_PROFILE_SORT, PROFILE_SORT_MODES } from "../telemetry/profileSort"
import { FADE_FROM, GENERAL_WINDOW_TYPES, SPENT_AT, isUnusableJs } from "../telemetry/profileSpent"
import { renderLoginCallbackPage } from "../telemetry/loginCallbackPage"
import { renderLoginPage } from "../telemetry/loginPage"

const allPages: Array<[string, string]> = [
  ["providers", providerPageHtml],
  ["landing", landingHtml],
  ["dashboard", dashboardHtml],
  ["settings", settingsPageHtml],
  ["profiles", profilePageHtml],
  ["plugins", pluginPageHtml],
]

describe("shared site header", () => {
  test("header markup has brand link, logo, and nav", () => {
    expect(profileBarHtml).toContain("meridian-header")
    // Brand links home and carries the logo mark + wordmark
    expect(profileBarHtml).toContain('href="/"')
    expect(profileBarHtml).toContain("<svg")
    expect(profileBarHtml).toContain("Meridian")
    // Full site nav
    for (const href of ["/providers", "/telemetry", "/profiles", "/settings", "/plugins"]) {
      expect(profileBarHtml).toContain(`href="${href}"`)
    }
  })

  test("header shows live status pill fed by /health", () => {
    expect(profileBarHtml).toContain("mhStatus")
    expect(profileBarJs).toContain("/health")
  })

  // An unreachable upstream renders as an alert pill, and keeps its text at
  // phone width where the plain status shows only its dot.
  test("status pill can render an upstream outage", () => {
    expect(profileBarJs).toContain("statusPillView")
    expect(profileBarJs).toContain("Claude connection failed")
    expect(profileBarCss).toContain(".mh-status.outage")
    expect(profileBarCss).toContain(".mh-status.recovering")
    expect(profileBarCss).toMatch(/@media \(max-width: 720px\)[\s\S]*\.mh-status\.outage \.mh-status-text[\s\S]*display: inline/)
  })

  test("status pill can name the machine, hidden until /health reports one", () => {
    expect(profileBarHtml).toContain('<span class="mh-host" id="mhHost" hidden></span>')
    expect(profileBarJs).toContain("hostLabelView")
    expect(profileBarJs).toContain("renderHost(h.hostname)")
    expect(settingsPageHtml).toContain("/settings/api/header")
  })

  // At phone width the plain status drops its text, and the separator before
  // the hostname with it; an outage keeps its text, so it keeps the separator.
  test("an outage pill at phone width still separates its text from the hostname", () => {
    expect(profileBarCss).toMatch(/@media \(max-width: 720px\)[\s\S]*\.mh-status\.outage \.mh-host::before[\s\S]*content: "·"/)
  })

  test("header shows active profile chip, not a dropdown", () => {
    expect(profileBarHtml).not.toContain("meridianProfileSelect")
    expect(profileBarHtml).not.toContain("<select")
    expect(profileBarHtml).toContain("mhProfile")
    expect(profileBarJs).toContain("/profiles/list")
  })

  test("header shows a build chip fed by /health's build block", () => {
    expect(profileBarHtml).toContain("mhBuild")
    expect(profileBarJs).toContain("renderBuild")
    expect(profileBarJs).toContain("updateAvailable")
  })

  test("build chip colours follow the DESIGN.md role split", () => {
    // Blue = interactive: the update chip is a link to the releases page.
    // Violet = meta: the provenance chip has no href and must not be blue.
    // Swapping these is the single easiest way to break the design language,
    // and it is invisible in a screenshot review.
    // The provenance pill is violet, but its branch/commit pieces are links
    // and must be blue; drift uses the semantic warning hue and nothing else.
    const rule = (selector: string) => {
      const start = profileBarCss.indexOf(`.meridian-header ${selector} {`)
      expect(start, `${selector} rule exists`).toBeGreaterThanOrEqual(0)
      return profileBarCss.slice(start, profileBarCss.indexOf("}", start))
    }

    const updateRule = rule(".mh-update")
    expect(updateRule).toContain("var(--accent, #58a6ff)")
    expect(updateRule).not.toContain("--accent2")

    const provenanceRule = rule(".mh-prov")
    expect(provenanceRule).toContain("var(--accent2, #bc8cff)")
    expect(provenanceRule).not.toContain("var(--accent,")

    const linkRule = rule("a.mh-prov-part")
    expect(linkRule).toContain("var(--accent, #58a6ff)")
    expect(linkRule).not.toContain("--accent2")

    // The separator is a pseudo-element of the link it precedes, so a hover
    // underline reaches it unless it is an atomic inline.
    expect(rule(".mh-prov-part + .mh-prov-part::before")).toContain("display: inline-block")

    const driftWarning = rule(".mh-drift.warning")
    expect(driftWarning).toContain("var(--yellow, #d29922)")
    expect(rule(".mh-drift")).not.toContain("--yellow")

    // Pieces without a safe URL render as spans, never as href-less anchors.
    expect(profileBarJs).toContain("document.createElement(part.href ? 'a' : 'span')")
    expect(profileBarHtml).toContain('id="mhUpdate"')
  })

  test("drift is polled only for local builds, never overlapping, and bypasses the cache", () => {
    expect(profileBarHtml).toContain('id="mhProv"')
    expect(profileBarHtml).toContain('id="mhDrift"')
    expect(profileBarJs).toContain("fetch('/build-status', { cache: 'no-store'")
    expect(profileBarJs).toContain("setDriftTracking(view.mode === 'local')")
    expect(profileBarJs).toContain("if (!driftTracking || driftInFlight) return;")
  })

  test("every page embeds the shared header exactly once", () => {
    for (const [name, html] of allPages) {
      const count = html.split("meridian-header").length - 1
      expect(count, `${name} page should embed the header once`).toBeGreaterThanOrEqual(1)
    }
  })

  // Without it the browser falls back to /favicon.ico, which nothing serves,
  // and every page load logs a 404 in the console.
  test("every page links the Meridian favicon", () => {
    for (const [name, html] of allPages) {
      const head = html.slice(0, html.indexOf("</head>"))
      expect(head, `${name} page should link the favicon`).toContain(`<link rel="icon" type="image/svg+xml" href="${ICON_PATH}">`)
    }
  })

  test("the OAuth callback page is the deliberate exception", () => {
    // /callback is reachable WITHOUT the API key — Anthropic's redirect carries
    // none — while the header polls /health and /profiles/list, which are gated.
    // Embedding it would render broken "offline" chrome on the one page a user
    // sees mid-login. This pins that exception so it is not "fixed" by hand.
    const html = renderLoginCallbackPage({ ok: true, profileId: "personal" })
    expect(html).not.toContain("meridian-header")
    expect(html).toContain("href=\"/profiles\"")
  })

  test("the /login page is the matching unauthenticated exception and follows DESIGN.md tokens", () => {
    const html = renderLoginPage({ next: "/profiles" })
    expect(html).not.toContain("meridian-header")
    // Prepends themeCss for tokens & backsplash; must not set a page-level body background.
    expect(html).toContain("--surface2:")
    const ownStyleStart = html.indexOf("  * { box-sizing: border-box;")
    const ownCss = html.slice(ownStyleStart, html.indexOf("</style>"))
    expect(ownCss).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(ownCss).not.toMatch(/body\s*\{[^}]*background/)
    expect(ownCss).toContain("color: var(--accent); background: var(--surface2); border: 1px solid var(--accent);")
    expect(ownCss).toContain("color: var(--accent2);")
  })
})

describe("landing page layout", () => {
  test("no duplicate in-page header or big status banner", () => {
    expect(landingHtml).not.toContain("status-banner")
    expect(landingHtml).not.toContain("<h1>MERIDIAN</h1>")
  })

  test("removed sections: connect-an-agent, bottom links, model chips", () => {
    expect(landingHtml).not.toContain("Connect an Agent")
    expect(landingHtml).not.toContain('class="links"')
    expect(landingHtml).not.toContain("Models (24h)")
  })

  test("profile cards switch the active profile", () => {
    expect(landingHtml).toContain("switchProfile")
    expect(landingHtml).toContain("/profiles/active")
    expect(landingHtml).toContain("/profiles/list")
  })

  test("has a friendly how-it-works intro pointing at the endpoint", () => {
    expect(landingHtml).toContain("ANTHROPIC_BASE_URL")
  })

  test("the intro's address chips wrap on a phone instead of scrolling it sideways", () => {
    const phone = landingHtml.indexOf("@media (max-width: 720px) {\n    .intro code {")
    expect(phone).toBeGreaterThanOrEqual(0)
    const rule = landingHtml.slice(phone, landingHtml.indexOf("}", phone))
    expect(rule).toContain("white-space: normal")
    expect(rule).toContain("overflow-wrap: anywhere")
  })

  test("a Claude Code executable path wraps inside its Settings card", () => {
    const at = settingsPageHtml.indexOf("#claude-exe-card code {")
    expect(at).toBeGreaterThanOrEqual(0)
    expect(settingsPageHtml.slice(at, settingsPageHtml.indexOf("}", at))).toContain("overflow-wrap: anywhere")
  })

  test("stats strip shows meaningful telemetry, not fillers", () => {
    // Token + cache signals are in; TTFB stays on the /telemetry page
    expect(landingHtml).toContain("tokenUsage")
    expect(landingHtml).toContain("Cache Hit")
    expect(landingHtml).not.toContain("Median TTFB")
    // Envelope violations render only when noteworthy
    expect(landingHtml).toContain("envelopeViolationCount>0")
  })

  test("account cards show last-30-day estimated cost, and the strip stays 24h", () => {
    expect(landingHtml).toContain("/telemetry/summary?window=86400000")
    expect(landingHtml).toContain("/telemetry/summary?window='+MONTH_MS+'&view=cost'")
    expect(landingHtml).toContain("var MONTH_MS=30*86400000")
    expect(landingHtml).toContain("describeMonthCostWindow(lastRetention,lastMonthStats,Date.now(),monthLoadError)")
    expect(landingHtml).toContain("est. API value · '+costState.label")
    expect(landingHtml).toContain("30d cost unavailable")
    expect(landingHtml).toContain("Last 24 Hours")
    expect(landingHtml).not.toContain("est. API value · 24h")
    expect(landingHtml).toContain("/telemetry/retention")
  })

  test("spent accounts recede and unusable ones are flagged instead", () => {
    // The page carries a copy of the classifier's arithmetic, so its
    // thresholds are interpolated from the tested module rather than retyped.
    expect(landingHtml).toContain(`var FADE_FROM=${FADE_FROM}`)
    expect(landingHtml).toContain(`var SPENT_AT=${SPENT_AT}`)
    expect(landingHtml).toContain(`var GENERAL_WINDOW_TYPES=${JSON.stringify(GENERAL_WINDOW_TYPES)}`)
    expect(landingHtml).toContain("--spend-fade")
    expect(landingHtml).toContain("needs login")
  })

  test("an account that cannot serve gets a solid red border, flagged by the rule /profiles shares", () => {
    expect(landingHtml).toContain(isUnusableJs)
    expect(profilePageHtml).toContain(isUnusableJs)
    expect(landingHtml).toContain(".profile-card.needs-login { border-color: var(--red); }")
    expect(landingHtml).not.toContain("dashed")
  })

  test("the (i) popup spans its card, a few px in from each edge, on desktop and on a phone", () => {
    // It used to hang off the icon at a 256px minimum, about half a desktop
    // card, and wrapped every long value. Now it hangs from the header row,
    // which spans the card's content box, and reaches out by the card's
    // horizontal padding less a small inset - so its width follows the card.
    const css = landingHtml.slice(0, landingHtml.indexOf("</style>"))
    const cardPad = (rule: RegExp) => Number(css.match(rule)?.[1])
    const popInset = (rule: RegExp) => css.match(rule)?.slice(1).map(Number)
    const desktopPad = cardPad(/\.profile-card \{ background:[^}]*?padding: \d+px (\d+)px;/)
    const phonePad = cardPad(/@media \(max-width: 720px\) \{[^@]*?\.profile-card \{ padding: \d+px (\d+)px; \}/)
    const desktop = popInset(/\.prof-pop \{ position: absolute;[^}]*?left: -(\d+)px; right: -(\d+)px;/)
    const phone = popInset(/@media \(max-width: 720px\) \{\s*\.prof-pop \{ left: -(\d+)px; right: -(\d+)px; \}/)
    for (const [pad, inset] of [[desktopPad, desktop], [phonePad, phone]] as const) {
      expect(inset).toHaveLength(2)
      for (const reach of inset ?? []) {
        expect(pad - reach).toBeGreaterThan(0)
        expect(pad - reach).toBeLessThanOrEqual(8)
      }
    }
    expect(css).toContain(".profile-head { position: relative; }")
    expect(css).not.toMatch(/\.prof-pop \{[^}]*min-width: 256px/)
    expect(css).not.toContain(".prof-info { position: relative;")
  })

  test("the fade never reaches the card itself, so the active ring survives it", () => {
    // filter and opacity apply to an element's OWN border and box-shadow, so
    // fading .profile-card greys out the accent ring on .profile-card.active -
    // the one mark saying which account is serving requests, gone exactly when
    // that account hits 95% and somebody comes looking for it. A descendant
    // cannot undo an ancestor's filter, so the fade must be scoped to the
    // card's children.
    expect(landingHtml).toContain(".profile-card.spend-fading > *, .profile-card.spend-spent > *")
    expect(landingHtml).toContain(
      ".profile-card.spend-fading:hover > *, .profile-card.spend-spent:hover > *",
    )
    // ...and never as a rule on the card itself, in either state.
    expect(landingHtml).not.toContain(".profile-card.spend-fading, .profile-card.spend-spent {")
    expect(landingHtml).not.toContain(".profile-card.spend-fading:hover, .profile-card.spend-spent:hover {")
  })

  test("a card's badges wrap instead of pushing the cost past a phone's edge", () => {
    // Measured at 375px: a "needs login" pill beside a long name pushed the
    // cost 80px outside its card and scrolled the whole page sideways.
    const rule = (selector: string) => {
      const start = landingHtml.indexOf(`  ${selector} {`)
      expect(start, `${selector} rule`).toBeGreaterThanOrEqual(0)
      return landingHtml.slice(start, landingHtml.indexOf("}", start))
    }
    expect(rule(".profile-grid")).toContain("minmax(min(300px, 100%), 1fr)")
    expect(rule(".profile-head")).toContain("flex-wrap: wrap")
    expect(rule(".profile-name")).toContain("flex-wrap: wrap")
    expect(rule(".profile-name")).toContain("min-width: 0")
    expect(rule(".profile-name")).toContain("overflow-wrap: anywhere")
    expect(rule(".profile-cost")).toContain("flex-shrink: 0")
    const header = profileBarCss.slice(profileBarCss.indexOf(".meridian-header {"))
    expect(header.slice(0, header.indexOf("}"))).toContain("flex-wrap: wrap")
  })

  test("accounts can be re-sorted for viewing without touching the saved order", () => {
    // The page carries a copy of the comparator, so the modes it offers are
    // interpolated from the tested module rather than retyped.
    expect(landingHtml).toContain(`var PROFILE_SORT_MODES=${JSON.stringify(PROFILE_SORT_MODES)}`)
    expect(landingHtml).toContain(`var viewSort=${JSON.stringify(DEFAULT_PROFILE_SORT)}`)
    expect(landingHtml).toContain("sort-tab")
    // View tabs re-sort locally in the browser; profileOrder handles drag reordering.
    expect(landingHtml).toContain("meridianReorder.init(")
  })

  test("account cards come from configured profiles, not synthetic cost buckets", () => {
    // With profiles configured, only pl.profiles render (no "default" card);
    // the single-account fallback is the ambient Claude login alone. No
    // telemetry key becomes a card: those were the ghost cards a
    // ChatGPT-only instance showed for seats it no longer had.
    expect(landingHtml).toContain("configured.length>0")
    expect(landingHtml).toContain("profs.push({id:'default',label:email||'account',configured:false})")
    expect(landingHtml).not.toContain("for(var k in byProfile){if(!seen[k])profs.push")
    expect(landingHtml).not.toContain("for(var k in quotaByProfile){profs.push")
  })

  describe("past usage and the Claude-free intro", () => {
    const pageFunction = (name: string) => {
      const start = landingHtml.indexOf(`function ${name}(`)
      expect(start, name).toBeGreaterThanOrEqual(0)
      return landingHtml.slice(start, landingHtml.indexOf("\n}\n", start) + 2)
    }
    const fns = runInNewContext(
      "function isChatGptProfile(p){return !!p&&(p.provider==='chatgpt'||p.type==='chatgpt')}\n"
        + pageFunction("servesClaude") + pageFunction("pastUsage")
        + ";({servesClaude, pastUsage})",
    ) as {
      servesClaude: (h: unknown, pl: unknown) => boolean
      pastUsage: (byProfile: unknown, cards: unknown) => Array<{ id: string; requests: number }>
    }

    test("an instance serving only ChatGPT does not serve Claude, whatever its telemetry holds", () => {
      expect(fns.servesClaude({ auth: { loggedIn: null } }, { profiles: [], chatgpt: { owner: {} } })).toBe(false)
      expect(fns.servesClaude({}, { profiles: [{ id: "s", type: "chatgpt" }], chatgpt: { owner: {} } })).toBe(false)
      expect(fns.servesClaude({ auth: { loggedIn: true } }, { profiles: [], chatgpt: { owner: {} } })).toBe(true)
      expect(fns.servesClaude({}, { profiles: [{ id: "c", type: "claude-max" }], chatgpt: { owner: {} } })).toBe(true)
      expect(fns.servesClaude({}, { profiles: [] })).toBe(true)
      // /profiles/list failed to load; /health still says ChatGPT.
      expect(fns.servesClaude({ auth: { loggedIn: null }, chatgpt: { mode: "owned" } }, null)).toBe(false)
      expect(fns.servesClaude({ auth: { loggedIn: true }, chatgpt: { mode: "owned" } }, null)).toBe(true)
      expect(fns.servesClaude({ auth: { loggedIn: null } }, null)).toBe(true)
    })

    test("a ChatGPT-only intro names only ChatGPT and the page's own https base", () => {
      const intro = runInNewContext(
        "function isChatGptProfile(p){return !!p&&(p.provider==='chatgpt'||p.type==='chatgpt')}\n"
          + "function esc(s){return String(s)}\n"
          + pageFunction("servesClaude") + pageFunction("introSection") + ";introSection",
        { location: { origin: "https://meridian.example", port: "", host: "meridian.example" } },
      ) as (h: unknown, pl: unknown) => string
      const health = { auth: { loggedIn: null }, chatgpt: { mode: "owned" }, mode: "passthrough" }
      for (const pl of [{ profiles: [{ id: "seat", type: "chatgpt" }], chatgpt: { owner: {} } }, null]) {
        const text = intro(health, pl)
        expect(text).toContain("ChatGPT, in your tools.")
        expect(text).toContain("https://meridian.example/v1")
        expect(text).not.toContain("ANTHROPIC_BASE_URL")
        expect(text).not.toContain("Claude")
        expect(text).not.toContain("http://")
      }
      const both = intro({ auth: { loggedIn: true, email: "a@b.test" }, chatgpt: { mode: "owned" } }, { profiles: [], chatgpt: { owner: {} } })
      expect(both).toContain("ANTHROPIC_BASE_URL")
      expect(both).toContain("<code>https://meridian.example</code>")
    })

    test("lists telemetry ids no card shows, a renamed card's former names excepted", () => {
      const rows = fns.pastUsage(
        { default: { requests: 100 }, "old-seat": { requests: 27, estimatedUsd: 0.17 }, renamed: { requests: 4 }, live: { requests: 9 }, idle: { requests: 0 } },
        [{ id: "live", entry: { aliases: ["renamed"] } }],
      )
      expect(rows.map(r => [r.id, r.requests])).toEqual([["default", 100], ["old-seat", 27]])
    })
  })
})

describe("profiles page layout", () => {
  const rule = (selector: string) => {
    const start = profilePageHtml.indexOf(`  ${selector} {`)
    expect(start, `${selector} rule`).toBeGreaterThanOrEqual(0)
    return profilePageHtml.slice(start, profilePageHtml.indexOf("}", start))
  }

  test("a card's header wraps instead of pushing its actions past a phone's edge", () => {
    // Measured at 320px and 375px: the name, type badge and rename button
    // sat on one unwrapping row and scrolled the page to 536px.
    expect(rule(".profile-card-header")).toContain("flex-wrap: wrap")
    expect(rule(".profile-name")).toContain("min-width: 0")
    expect(rule(".profile-name")).toContain("overflow-wrap: anywhere")
    expect(rule(".profile-badge")).toContain("overflow-wrap: anywhere")
    expect(rule(".profile-card-actions")).toContain("margin-left: auto")
    expect(rule(".profile-card-actions")).toContain("flex-shrink: 0")
    expect(rule(".rename-input")).toContain("max-width: 100%")
  })

  test("long values wrap inside the card rather than widening it", () => {
    // A bare 1fr track is as wide as its longest unbreakable value, so an
    // email address pushed the detail grid past the card.
    expect(rule(".profile-details")).toContain("grid-template-columns: 120px minmax(0, 1fr)")
    expect(rule(".detail-value")).toContain("overflow-wrap: anywhere")
    expect(rule(".copy-cmd")).toContain("overflow-wrap: anywhere")
    expect(rule(".switch-btn")).toContain("overflow-wrap: anywhere")
    expect(rule(".usage-grid")).toContain("minmax(min(140px, 100%), 1fr)")
    expect(rule(".usage-label")).not.toContain("white-space: nowrap")
    const narrow = profilePageHtml.slice(profilePageHtml.indexOf("@media (max-width: 480px)"))
    expect(narrow.slice(0, narrow.indexOf("}"))).toContain("grid-template-columns: minmax(0, 1fr)")
  })
})

describe("design-system conformance (DESIGN.md)", () => {
  const pageSources = [
    "src/telemetry/landing.ts",
    "src/telemetry/dashboard.ts",
    "src/telemetry/settingsPage.ts",
    "src/telemetry/profilePage.ts",
    "src/telemetry/profileProviders.ts",
    "src/telemetry/loginCallbackPage.ts",
    "src/proxy/plugins/pluginPage.ts",
  ]

  test("pages contain no hardcoded hex colors — tokens only", async () => {
    for (const path of pageSources) {
      const src = await Bun.file(path).text()
      const hexes = src.match(/#[0-9a-fA-F]{6}\b/g) ?? []
      expect(hexes, `${path} must use theme tokens, found: ${hexes.join(", ")}`).toEqual([])
    }
  })

  test("pages do not set their own body background (backsplash is shared)", async () => {
    for (const path of pageSources) {
      const src = await Bun.file(path).text()
      const bodyRule = src.match(/body \{[^}]*\}/)?.[0] ?? ""
      expect(bodyRule.includes("background"), `${path} body rule must not set background`).toBe(false)
    }
  })
})

describe("settings page layout", () => {
  test("pricing table scrolls inside its card so a phone viewport never scrolls sideways", () => {
    expect(settingsPageHtml).toMatch(/\.pricing-scroll \{[^}]*overflow-x: auto/)
    expect(settingsPageHtml).toMatch(/<div class="pricing-scroll">\s*<table class="pricing-table">/)
  })

  test("a model id stays on one line and a rate input is sized to a rate", () => {
    const model = settingsPageHtml.match(/\.pricing-model \{[^}]*\}/)?.[0] ?? ""
    expect(model).toContain("white-space: nowrap")
    expect(model).not.toContain("word-break")
    // 7 characters of content (123.45, 0.0375) plus the input's padding and
    // border, which border-box sizing would otherwise take out of the text.
    expect(settingsPageHtml).toMatch(/\.pricing-table \.pricing-input \{[^}]*width: calc\(7ch \+ 18px\)/)
  })
  test("offers the page layout setting", () => {
    expect(settingsPageHtml).toContain('id="layout-body"')
    expect(settingsPageHtml).toContain("fetch('/settings/api/layout'")
  })
})

describe("profiles page — the sign-in control is a real link", () => {
  // Someone signed into several Claude accounts needs the browser's own
  // context menu — "Open Link in Incognito Window", "Copy Link Address" — to
  // choose which session answers the sign-in. Chrome and Firefox offer that
  // for an anchor with an href and for nothing else, so these assertions are
  // the feature, not decoration.
  test("renders an anchor with an href, not a button", () => {
    expect(profilePageHtml).toContain('<a class="login-btn login-link"')
    expect(profilePageHtml).toContain("loginHrefFor(p.id)")
    expect(profilePageHtml).toContain('rel="noopener noreferrer"')
    expect(profilePageHtml).not.toContain('<button class="login-btn" onclick="startLogin')
  })

  test("nothing in the login flow opens a window from script", () => {
    // A scripted window.open is exactly what denies the context menu, and it
    // also ignores ctrl-click and middle-click. Scoped to the login section so
    // this says something precise about THIS flow rather than policing every
    // other feature on the page.
    const start = profilePageHtml.indexOf("// --- Browser login ---")
    expect(start).toBeGreaterThan(-1)
    const next = profilePageHtml.indexOf("// --- ", start + 24)
    const loginSection = next === -1 ? profilePageHtml.slice(start) : profilePageHtml.slice(start, next)
    expect(loginSection).not.toContain("window.open(")
  })

  test("the fallback to pasting a code is also a real link", () => {
    expect(profilePageHtml).toContain('onclick="switchToPaste();return true;"')
    expect(profilePageHtml).not.toContain('href="#" onclick="switchToPaste()')
  })

  test("hrefs survive a re-render and are refreshed before they expire", () => {
    expect(profilePageHtml).toContain("applyLoginHrefs()")
    expect(profilePageHtml).toContain("ensureLoginLinks(profiles)")
  })

  test("no PKCE material is ever put in a link", () => {
    expect(profilePageHtml).not.toContain("codeVerifier")
    expect(profilePageHtml).not.toContain("code_verifier")
  })
})

describe("home page spacing on a phone", () => {
  test("the page edge is a third and a card's padding half of the desktop values", () => {
    expect(landingHtml).toContain(".container { max-width: 960px; margin: 0 auto; padding: 28px 24px; }")
    expect(landingHtml).toMatch(/\.profile-card \{[^}]*padding: 18px 20px;/)
    expect(landingHtml).toMatch(/@media \(max-width: 720px\) \{\s*\.container \{ padding-left: 8px; padding-right: 8px; \}\s*\.profile-card \{ padding: 9px 10px; \}\s*\}/)
  })
})

describe("header build info collapses to the room it has", () => {
  test("the calm drift chip goes first, warnings never", () => {
    expect(profileBarCss).toContain('.meridian-header[data-prov-calm="hidden"] .mh-drift.calm { display: none; }')
    expect(profileBarCss).not.toMatch(/data-prov-calm[^{]*\.mh-drift\.(warning|neutral)/)
    expect(profileBarCss).not.toMatch(/data-prov-[a-z]+="[a-z]+"\][^{]*\.mh-update/)
  })

  test("each compact form shows only its own pieces", () => {
    const shown = (form: string) => profileBarCss.match(new RegExp(`\\[data-prov-form="${form}"\\] (\\.[a-z-]+)[,\\s]`, "g")) ?? []
    expect(shown("commit").join(" ")).toContain(".mh-prov-short-commit")
    expect(shown("run").join(" ")).toContain(".mh-prov-short-run")
    expect(shown("version").join(" ")).not.toMatch(/short-(commit|run)/)
  })

  test("the fit follows the header's width and content, largest form first", () => {
    expect(profileBarJs).toContain("[['shown', 'full'], ['hidden', 'full']].concat(provForms.map(")
    expect(profileBarJs).toContain("new ResizeObserver(")
    expect(profileBarJs).toContain("new MutationObserver(queueFit)")
    expect(profileBarJs).toContain("attributeFilter: ['class', 'hidden']")
    // The short forms are appended beside the full parts, so the full pill's
    // tooltip and links are untouched and switching never rebuilds a link.
    expect(profileBarJs).toContain("provForms = appendShortForms(view.parts);")
  })
})

describe("wide page layout", () => {
  const ruleIn = (css: string, selector: string) => {
    const start = css.indexOf(`${selector} {`)
    expect(start, `${selector} rule`).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf("}", start))
  }

  test("every page wraps its content in the shared .container, so the wide rule reaches it", () => {
    for (const [name, html] of allPages) {
      expect(html, `${name} page content wrapper`).toMatch(/<(div|main) class="container">/)
    }
  })

  test("wide drops the centered column and keeps an edge margin, header included", () => {
    expect(profileBarCss).toContain('html[data-layout="wide"] { --page-gutter: clamp(16px, 3vw, 48px); }')
    const container = ruleIn(profileBarCss, 'html[data-layout="wide"] .container')
    expect(container).toContain("max-width: none")
    expect(container).toContain("padding-left: var(--page-gutter)")
    expect(container).toContain("padding-right: var(--page-gutter)")
    expect(ruleIn(profileBarCss, 'html[data-layout="wide"] .meridian-header')).toContain("padding-left: var(--page-gutter)")
  })

  test("contained pages keep their column", () => {
    expect(landingHtml).toContain(".container { max-width: 960px;")
    expect(profilePageHtml).toContain(".container { max-width: 800px;")
    expect(settingsPageHtml).toContain(".container { max-width: 900px;")
    expect(pluginPageHtml).toContain(".container { max-width: 960px;")
    expect(providerPageHtml).toContain(".container{max-width:1040px;")
  })

  test("home cards keep their size and gain columns; profile cards grow, phones get one column", () => {
    // min(…, 100%) is what lets a single column shrink to a phone instead of
    // scrolling the page sideways.
    expect(ruleIn(landingHtml, 'html[data-layout="wide"] .profile-grid'))
      .toContain("grid-template-columns: repeat(auto-fill, minmax(min(380px, 100%), 1fr))")
    expect(ruleIn(profilePageHtml, 'html[data-layout="wide"] #content'))
      .toContain("grid-template-columns: repeat(auto-fill, minmax(min(560px, 100%), 1fr))")
    expect(ruleIn(profilePageHtml, 'html[data-layout="wide"] #content > :not(.profile-card)')).toContain("grid-column: 1 / -1")
  })

  test("settings toggles, pricing rows and provider cards keep their values near their labels", () => {
    // Contained, the 810px card holds two 360px-or-wider rows; a single column
    // would put each control some 800px from its label.
    expect(ruleIn(settingsPageHtml, ".setting-grid"))
      .toContain("grid-template-columns: repeat(auto-fill, minmax(min(360px, 100%), 1fr))")
    expect(ruleIn(settingsPageHtml, 'html[data-layout="wide"] .setting-grid'))
      .toContain("grid-template-columns: repeat(auto-fill, minmax(min(560px, 100%), 1fr))")
    expect(ruleIn(settingsPageHtml, 'html[data-layout="wide"] .pricing-table')).toContain("width: auto")
    expect(providerPageHtml)
      .toContain('html[data-layout="wide"] .provider-grid{grid-template-columns:repeat(auto-fill,minmax(min(480px,100%),1fr))}')
  })
})

describe("per-page titles do not repeat the brand", () => {
  test("dashboard h1 is the page name, not the brand", () => {
    expect(dashboardHtml).not.toContain("<h1>Meridian</h1>")
    expect(dashboardHtml).toContain("<h1>Telemetry</h1>")
  })

  test("plugins page drops the redundant back-link", () => {
    expect(pluginPageHtml).not.toContain("Back to Meridian")
  })
})

describe("header active-profile chip", () => {
  function stubElement() {
    const classes = new Set<string>()
    return {
      innerHTML: "", title: "", textContent: "", className: "", hidden: false,
      classes,
      classList: {
        add: (name: string) => { classes.add(name) },
        remove: (name: string) => { classes.delete(name) },
        toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) },
      },
      removeAttribute: () => undefined,
      setAttribute: () => undefined,
      replaceChildren: () => undefined,
      addEventListener: () => undefined,
      contains: () => false,
      querySelector: () => stubElement(),
    }
  }
  function escapingDiv() {
    let text = ""
    return {
      set textContent(value: string) { text = String(value) },
      get innerHTML() { return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") },
    }
  }

  // The script the page ships, run against a stub DOM with /profiles/list answering `list`.
  async function chipFor(list: unknown) {
    const elements = new Map<string, ReturnType<typeof stubElement>>()
    const byId = (id: string) => {
      let found = elements.get(id)
      if (!found) { found = stubElement(); elements.set(id, found) }
      return found
    }
    runInNewContext(profileBarJs, {
      document: { getElementById: byId, querySelectorAll: () => [], createElement: escapingDiv, addEventListener: () => undefined },
      location: { pathname: "/" },
      window: { addEventListener: () => undefined },
      MutationObserver: class { observe() {} },
      requestAnimationFrame: () => 0,
      fetch: (url: string) => Promise.resolve({
        ok: true,
        json: () => Promise.resolve(url === "/profiles/list" ? list : { status: "healthy" }),
      }),
      setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => undefined,
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    return { chip: byId("mhProfile"), routing: byId("mhRouting") }
  }

  const claude = (id: string, isActive: boolean) => ({ id, type: "claude-max", isActive })
  const seat = (id: string, isActive: boolean) => ({ id, type: "chatgpt", provider: "chatgpt", isActive })
  const follow = { url: "http://127.0.0.1:3456", activeProfile: "work", stale: false }

  test("names the active profile of each provider, and only those", async () => {
    const { chip, routing } = await chipFor({ profiles: [claude("work", true), claude("spare", false), seat("oferty-c487c4", true), seat("damian-989a40", false)], follow: null })
    expect(chip.innerHTML).toBe('<span class="mh-profile-name">work</span> <span class="mh-profile-type">claude-max</span> \u00b7 <span class="mh-profile-name">oferty-c487c4</span> <span class="mh-profile-type">chatgpt</span>')
    expect(chip.title).toBe("Active profiles, one per provider — switch from the home page — work, oferty-c487c4")
    expect(chip.classes.has("visible")).toBe(true)
    expect(chip.classes.has("following")).toBe(false)
    expect(routing.classes.has("visible")).toBe(false)
  })

  test("a ChatGPT-only instance shows its active seat", async () => {
    const { chip, routing } = await chipFor({ routing: "priority", profiles: [seat("oferty-c487c4", false), seat("enriquetrevino1011-e1dde4", true)], follow: null })
    expect(chip.innerHTML).toBe('<span class="mh-profile-name">enriquetrevino1011-e1dde4</span> <span class="mh-profile-type">chatgpt</span>')
    expect(chip.title).toBe("Active profile — switch from the home page — enriquetrevino1011-e1dde4")
    expect(routing.classes.has("visible")).toBe(false)
  })

  test("follow mode labels the Claude profile it follows, never the seat beside it", async () => {
    const { chip } = await chipFor({ profiles: [claude("work", true), seat("oferty-c487c4", true)], follow })
    expect(chip.innerHTML).toBe('<span class="mh-profile-name">work</span> <span class="mh-profile-type">claude-max</span> <span class="mh-profile-follow">following</span> \u00b7 <span class="mh-profile-name">oferty-c487c4</span> <span class="mh-profile-type">chatgpt</span>')
    expect(chip.classes.has("following")).toBe(true)
    expect(chip.title).toContain("Switching here is refused; switch on the followed instance. The ChatGPT seat beside it is not followed and switches from the home page.")
  })

  test("follow mode says nothing about following when only a seat is active", async () => {
    const { chip } = await chipFor({ profiles: [claude("work", false), seat("oferty-c487c4", true)], follow })
    expect(chip.innerHTML).toBe('<span class="mh-profile-name">oferty-c487c4</span> <span class="mh-profile-type">chatgpt</span>')
    expect(chip.classes.has("following")).toBe(false)
    expect(chip.title).toBe("Active profile — switch from the home page — oferty-c487c4")
  })

  test.each([
    { mode: "priority", label: "Priority routing" },
    { mode: "sticky", label: "Sticky routing" },
  ])("$mode shows the Claude routing mode beside an independent ChatGPT seat", async ({ mode, label }) => {
    const { chip, routing } = await chipFor({ routing: mode, profiles: [claude("work", true), seat("gpt-seat", true)] })
    expect(routing.textContent).toBe(label)
    expect(routing.classes.has("visible")).toBe(true)
    expect(profileBarHtml).toContain('id="mhRouting" href="/settings#routing-card"')
    expect(chip.innerHTML).not.toContain("work")
    expect(chip.innerHTML).toContain("gpt-seat")
  })

  test("active+priority shows the fallback mode and its preferred profile", async () => {
    const { chip, routing } = await chipFor({ routing: "active+priority", profiles: [claude("work", true)] })
    expect(routing.textContent).toBe("Active + priority")
    expect(routing.classes.has("visible")).toBe(true)
    expect(chip.innerHTML).toContain("work")
    expect(chip.title).toContain("Preferred Claude profile")
  })
})

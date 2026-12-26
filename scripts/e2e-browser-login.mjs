/**
 * Real headless Chromium E2E proof for "Log in from browser" on /profiles (PR #1703).
 *
 * Uses only Node 22 built-ins, openssl and a local Chromium/Chrome over CDP. No real
 * account, no request to Anthropic, nothing read from the operator's configuration:
 * - Starts `<root>/dist/cli.js` with its own HOME and MERIDIAN_CONFIG_DIR on a free port.
 * - Chromium resolves claude.com and platform.claude.com to a local stand-in that shows an
 *   account chooser and really redirects to the `redirect_uri` it was given.
 * - The server's calls to the token and account endpoints go to the same stand-in, which
 *   refuses a code whose PKCE verifier or redirect_uri does not match.
 *
 * Usage: npm run build && node scripts/e2e-browser-login.mjs
 *          [--meridian-root=<dir>] [--baseline-root=<dir>] [--chrome=<path>] [--shots=<dir>]
 * `--baseline-root` is a built Meridian without the guard: proves the wrong account
 * replaced the profile's login there.
 */

import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => {
  const [key, ...rest] = a.slice(2).split("=")
  return [key, rest.join("=") || true]
}))

const ACCOUNTS = {
  right: { account: { uuid: "acct-right", email: "right@example.com" }, organization: { uuid: "org-right", organization_type: "claude_max" } },
  wrong: { account: { uuid: "acct-wrong", email: "wrong@example.com" }, organization: { uuid: "org-wrong", organization_type: "claude_max" } },
  unverified: null,
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function until(what, probe, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await probe()
      if (last) return last
    } catch (err) {
      last = err
    }
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${what}; last: ${last instanceof Error ? last.message : JSON.stringify(last)}`)
}

function findChrome() {
  for (const given of [args.chrome, process.env.MERIDIAN_E2E_CHROME]) {
    if (typeof given === "string") {
      assert.ok(existsSync(given), `Chrome not found at ${given}`)
      return given
    }
  }
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    try {
      return execFileSync("which", [name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    } catch {
      // Check next candidate binary name.
    }
  }
  const cache = join(homedir(), ".cache", "ms-playwright")
  for (const dir of existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium")).sort().reverse() : []) {
    for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-headless-shell-linux64/chrome-headless-shell"]) {
      if (existsSync(join(cache, dir, rel))) return join(cache, dir, rel)
    }
  }
  throw new Error("No Chromium/Chrome binary found; pass --chrome or set MERIDIAN_E2E_CHROME")
}

const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)))

/** The stand-in for claude.com, platform.claude.com and api.anthropic.com. */
async function startAnthropic(dir) {
  const key = join(dir, "key.pem")
  const cert = join(dir, "cert.pem")
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=claude.com", "-keyout", key, "-out", cert], { stdio: "ignore" })
  const grants = new Map()
  const page = (res, body) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(`<!doctype html><title>stand-in</title>${body}`)
  }
  const browserSide = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const url = new URL(req.url, "https://claude.com")
    if (url.pathname === "/oauth/code/callback") {
      page(res, `<code id="code">${url.searchParams.get("code")}#${url.searchParams.get("state")}</code>`)
      return
    }
    if (url.pathname !== "/cai/oauth/authorize") {
      res.writeHead(404).end()
      return
    }
    const chosen = url.searchParams.get("as")
    if (!chosen) {
      page(res, Object.keys(ACCOUNTS).map((who) => `<a id="${who}" href="${req.url.replaceAll("&", "&amp;")}&amp;as=${who}">${who}</a> `).join(""))
      return
    }
    const code = `${chosen}-${randomBytes(12).toString("hex")}`
    grants.set(code, { challenge: url.searchParams.get("code_challenge"), redirectUri: url.searchParams.get("redirect_uri") })
    const back = new URL(url.searchParams.get("redirect_uri"))
    back.searchParams.set("code", code)
    back.searchParams.set("state", url.searchParams.get("state"))
    res.writeHead(302, { location: back.href }).end()
  })
  const serverSide = http.createServer((req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" })
      res.end(JSON.stringify(body))
    }
    let raw = ""
    req.on("data", (chunk) => { raw += chunk })
    req.on("end", () => {
      if (req.url === "/v1/oauth/token") {
        const body = raw.startsWith("{") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))
        const grant = grants.get(body.code)
        grants.delete(body.code)
        const challenge = createHash("sha256").update(body.code_verifier ?? "").digest("base64url")
        if (!grant || grant.challenge !== challenge || grant.redirectUri !== body.redirect_uri) {
          reply(400, { error: "invalid_grant" })
          return
        }
        reply(200, { access_token: `access-${body.code}`, refresh_token: `refresh-${body.code}`, expires_in: 28_800, scope: "user:inference user:profile", token_type: "Bearer" })
        return
      }
      const who = /^Bearer access-([a-z]+)-/.exec(req.headers.authorization ?? "")?.[1]
      if (req.url === "/api/oauth/profile" && ACCOUNTS[who]) reply(200, ACCOUNTS[who])
      else reply(503, { error: "unavailable" })
    })
  })
  const ports = { browser: await listen(browserSide), server: await listen(serverSide) }
  return { ports, close: () => { browserSide.close(); browserSide.closeAllConnections(); serverSide.close(); serverSide.closeAllConnections() } }
}

/** Runs inside the server: Anthropic's hosts lead to the stand-in, and SIGUSR2 moves its clock 11 minutes on. */
const preload = (port) => `
const real = globalThis.fetch
globalThis.fetch = Object.assign((input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? String(input))
  if (/(^|\\.)(anthropic|claude)\\.(com|ai)$/.test(url.hostname)) return real("http://127.0.0.1:${port}" + url.pathname, init)
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) return Promise.reject(new Error("blocked by the e2e: " + url.hostname))
  return real(input, init)
}, real)
const now = Date.now
let ahead = 0
Date.now = () => now() + ahead
process.on("SIGUSR2", () => { ahead += 11 * 60_000 })
`

const OLD_LOGIN = JSON.stringify({ claudeAiOauth: { accessToken: "old-access", refreshToken: "old-refresh", expiresAt: 1, scopes: ["user:inference"] } })

async function startMeridian(root, dir, anthropicPort) {
  const profileDir = join(dir, "config", "profiles", "personal")
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(join(dir, "home"), { recursive: true })
  const credentials = join(profileDir, ".credentials.json")
  const claudeJson = join(profileDir, ".claude.json")
  const organizations = join(dir, "config", "organizations.json")
  const forget = () => {
    for (const file of [credentials, claudeJson, organizations]) rmSync(file, { force: true })
  }
  const reset = () => {
    writeFileSync(credentials, OLD_LOGIN, { mode: 0o600 })
    writeFileSync(claudeJson, JSON.stringify({ oauthAccount: { emailAddress: "right@example.com", accountUuid: "acct-right", organizationUuid: "org-right" } }))
  }
  reset()
  writeFileSync(join(dir, "config", "profiles.json"), JSON.stringify([{ id: "personal", claudeConfigDir: profileDir }]))
  writeFileSync(join(dir, "preload.mjs"), preload(anthropicPort))
  const claude = join(dir, "claude")
  writeFileSync(claude, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.0.0 (Claude Code)"; exit 0; fi\necho '{"loggedIn":false}'; exit 1\n`)
  chmodSync(claude, 0o755)

  const probe = http.createServer()
  const port = await listen(probe)
  await new Promise((done) => probe.close(done))
  let log = ""
  const child = spawn(process.execPath, ["--import", pathToFileURL(join(dir, "preload.mjs")).href, join(root, "dist", "cli.js")], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: join(dir, "home"), MERIDIAN_CONFIG_DIR: join(dir, "config"), MERIDIAN_SESSION_DIR: join(dir, "sessions"), MERIDIAN_CLAUDE_PATH: claude, MERIDIAN_HOST: "127.0.0.1", MERIDIAN_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  })
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { log += chunk })
  const origin = `http://127.0.0.1:${port}`
  try {
    await until("Meridian to answer", async () => {
      assert.equal(child.exitCode, null, `Meridian exited:\n${log}`)
      return (await fetch(`${origin}/profiles`)).ok
    }, 40_000)
  } catch (err) {
    child.kill("SIGKILL")
    throw new Error(`${err.message}\n${log}`)
  }
  return {
    origin,
    reset,
    forget,
    log: () => log,
    login: () => readFileSync(credentials, "utf8"),
    recorded: () => readFileSync(organizations, "utf8"),
    skipElevenMinutes: () => child.kill("SIGUSR2"),
    stop: async () => {
      child.kill("SIGTERM")
      await Promise.race([new Promise((done) => child.once("exit", done)), sleep(5_000)])
      child.kill("SIGKILL")
    },
  }
}

async function startBrowser(dir, anthropicPort) {
  const child = spawn(findChrome(), [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--ignore-certificate-errors", "--no-first-run",
    `--host-resolver-rules=MAP claude.com:443 127.0.0.1:${anthropicPort}, MAP platform.claude.com:443 127.0.0.1:${anthropicPort}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost`,
    "--remote-debugging-port=0", `--user-data-dir=${join(dir, "chrome")}`, "--window-size=1100,1000", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] })
  let stderr = ""
  child.stderr.on("data", (chunk) => { stderr += chunk })
  const host = await until("Chrome DevTools", () => /DevTools listening on ws:\/\/([^/]+)\//.exec(stderr)?.[1])
  const tabs = async () => (await (await fetch(`http://${host}/json/list`)).json()).filter((t) => t.type === "page")

  async function attach(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((done, fail) => {
      ws.addEventListener("open", done, { once: true })
      ws.addEventListener("error", () => fail(new Error("CDP socket failed")), { once: true })
    })
    let id = 0
    const pending = new Map()
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data))
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    })
    const send = (method, params = {}) => new Promise((done, fail) => {
      const mine = ++id
      const timer = setTimeout(() => fail(new Error(`CDP timeout on ${method}`)), 10_000)
      pending.set(mine, (message) => {
        clearTimeout(timer)
        if (message.error) fail(new Error(message.error.message))
        else done(message.result)
      })
      ws.send(JSON.stringify({ id: mine, method, params }))
    })
    const run = async (expression) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }
    return {
      run,
      go: (url) => send("Page.navigate", { url }),
      text: () => run("document.body.innerText"),
      click: (selector) => until(`a click on ${selector}`, () => run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true })()`)),
      shot: async (name) => {
        if (typeof args.shots !== "string") return
        mkdirSync(args.shots, { recursive: true })
        const { data } = await send("Page.captureScreenshot", { format: "png" })
        writeFileSync(join(args.shots, `${name}.png`), Buffer.from(data, "base64"))
      },
      close: async () => {
        await fetch(`http://${host}/json/close/${target.id}`)
        ws.close()
      },
    }
  }

  return {
    first: async () => attach((await tabs())[0]),
    /** The tab the page opens when `act` runs. */
    opened: async (act) => {
      const before = new Set((await tabs()).map((t) => t.id))
      await act()
      return attach(await until("a new tab", async () => (await tabs()).find((t) => !before.has(t.id))))
    },
    stop: () => child.kill("SIGKILL"),
  }
}

async function session(root, body) {
  const dir = mkdtempSync(join(tmpdir(), "meridian-browser-login-"))
  const cleanup = []
  try {
    const anthropic = await startAnthropic(dir)
    cleanup.push(anthropic.close)
    const meridian = await startMeridian(resolve(root), dir, anthropic.ports.server)
    cleanup.push(meridian.stop)
    const browser = await startBrowser(dir, anthropic.ports.browser)
    cleanup.push(browser.stop)
    const page = await browser.first()

    const LINK = '.login-link[data-profile="personal"]'
    const begin = async (prepare = meridian.reset) => {
      prepare()
      await page.go(`${meridian.origin}/profiles`)
      const href = await until("a loopback sign-in link", async () => {
        const found = await page.run(`document.querySelector('${LINK}')?.href ?? ""`)
        return found.includes("localhost") && found
      })
      assert.equal(new URL(new URL(href).searchParams.get("redirect_uri")).port, new URL(meridian.origin).port)
      return browser.opened(() => page.click(LINK))
    }
    const signIn = async (tab, who) => {
      await tab.click(`#${who}`)
      return until("the end of the sign-in", async () => {
        const text = await tab.text()
        return !text.includes("unverified") && text.trim() && text
      })
    }
    /** Finishes on the code page, from the paste box now on the profile page. */
    const pasteCode = async (who) => {
      const tab = await browser.opened(() => page.click(".login-panel .login-reopen"))
      const code = (await signIn(tab, who)).trim()
      await tab.close()
      await page.run(`document.querySelector(".login-panel .login-input").value = ${JSON.stringify(code)}`)
      await page.click(".login-panel .login-submit")
    }
    const panel = (needle) => until(`the panel to say "${needle}"`, async () => {
      const text = await page.run(`document.querySelector(".login-panel")?.innerText ?? ""`)
      return text.includes(needle) && text
    })
    const panelGone = () => until("the panel to close", () => page.run(`!document.querySelector(".login-panel")`))
    const holds = (who) => JSON.parse(meridian.login()).claudeAiOauth.accessToken.startsWith(`access-${who}-`)
    await body({ meridian, page, begin, signIn, pasteCode, panel, panelGone, holds })
  } finally {
    for (const stop of cleanup.reverse()) await stop()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (typeof args["baseline-root"] === "string") {
  await session(args["baseline-root"], async ({ begin, signIn, holds }) => {
    const tab = await begin()
    await signIn(tab, "wrong")
    await until("the baseline to store the wrong account", () => holds("wrong"))
    console.log("baseline: signing in as another account silently replaced the profile's login")
  })
}

await session(typeof args["meridian-root"] === "string" ? args["meridian-root"] : ".", async (s) => {
  const { meridian, page, begin, signIn, pasteCode, panel, panelGone, holds } = s

  let tab = await begin()
  await panel("Complete login")
  await page.shot("1-waiting")
  assert.match(await signIn(tab, "right"), /personal/)
  await panelGone()
  assert.ok(holds("right"))
  await tab.close()
  console.log("ok 1: the right account signs in through the redirect")

  tab = await begin()
  const refusal = await signIn(tab, "wrong")
  assert.match(refusal, /Login failed/)
  assert.match(refusal, /wrong@example\.com/)
  assert.match(refusal, /right@example\.com/)
  await tab.shot("2-refused")
  assert.equal(meridian.login(), OLD_LOGIN)
  await panel("wrong@example.com")
  await page.shot("2-paste-offered")
  await tab.close()
  await pasteCode("wrong")
  await panel("Try a fresh sign-in")
  assert.equal(meridian.login(), OLD_LOGIN)
  await page.click(".login-panel .login-retry")
  await panel("Code sign-in is ready")
  await pasteCode("right")
  await panelGone()
  assert.ok(holds("right"))
  console.log("ok 2: another account is refused by redirect and by code with the login untouched, then the right one finishes by code")

  tab = await begin()
  assert.match(await signIn(tab, "unverified"), /could not verify/i)
  assert.equal(meridian.login(), OLD_LOGIN)
  await tab.close()
  console.log("ok 3: an account that cannot be verified is refused and the login is untouched")

  tab = await begin()
  meridian.skipElevenMinutes()
  await panel("Code sign-in is ready")
  assert.match(await signIn(tab, "right"), /Login failed/)
  assert.equal(meridian.login(), OLD_LOGIN)
  await tab.close()
  await pasteCode("right")
  await panelGone()
  assert.ok(holds("right"))
  console.log("ok 4: a sign-in that outlived its link falls back to the code page and finishes there")

  tab = await begin(meridian.forget)
  assert.match(await signIn(tab, "right"), /personal/)
  await panelGone()
  assert.ok(holds("right"))
  await tab.close()
  await until("the account to be on record", () => meridian.recorded().includes("acct-right"))
  const first = meridian.login()
  tab = await begin(() => {})
  assert.match(await signIn(tab, "wrong"), /right@example\.com/)
  assert.equal(meridian.login(), first)
  await tab.close()
  console.log("ok 5: a new profile takes its first account, then refuses another")

  assert.doesNotMatch(meridian.log(), /(right|wrong|unverified)-[0-9a-f]{24}/, "a code or token reached the log")
  console.log("ok 6: no code or token in the server's log")
})

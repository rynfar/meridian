/**
 * Real headless Chromium E2E proof for admin cookie authentication (`PR #1594`).
 *
 * Uses only Node 22 built-ins + a local Chromium/Chrome binary over CDP:
 * - Optional `--baseline-root` verifies before-behavior (401 JSON on GET /profiles).
 * - Starts `--meridian-root/dist/server.js` behind a real `node:https` TLS-terminating
 *   reverse proxy preserving `Host`, plus a sibling-origin `https://127.0.0.1:<port>`
 *   server hosting auto-submitted `<form method="post">` CSRF attacks.
 * - Exercises real browser `/profiles` -> `/login?next=%2Fprofiles` -> login submit ->
 *   `HttpOnly; Secure; SameSite=Strict` cookie -> admin UI/API reads (`200`) -> `/v1/*`
 *   rejection (`401`) -> sibling-port CSRF `<form>` rejection (`403`) -> `/logout`
 *   server-side revocation + copied-cookie replay rejection (`401`).
 */

import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import { homedir, tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (!k?.startsWith("--")) continue
    const key = k.slice(2)
    const next = argv[i + 1]
    if (!next || next.startsWith("--")) {
      args[key] = true
    } else {
      args[key] = next
      i++
    }
  }
  return args
}

function findChrome(explicitPath) {
  if (explicitPath) {
    assert.ok(existsSync(explicitPath), `Chrome not found at ${explicitPath}`)
    return explicitPath
  }
  const envChrome = process.env.MERIDIAN_E2E_CHROME
  if (envChrome && existsSync(envChrome)) return envChrome

  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    try {
      const found = execFileSync("which", [name], { encoding: "utf8" }).trim()
      if (found && existsSync(found)) return found
    } catch {
      // Check next candidate binary name.
    }
  }

  const pwDir = join(homedir(), ".cache", "ms-playwright")
  if (existsSync(pwDir)) {
    const dirs = readdirSync(pwDir).filter((d) => d.startsWith("chromium-")).sort().reverse()
    for (const d of dirs) {
      for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
        const candidate = join(pwDir, d, rel)
        if (existsSync(candidate)) return candidate
      }
    }
  }
  throw new Error("No Chromium/Chrome binary found; pass --chrome or set MERIDIAN_E2E_CHROME")
}

function gitHead(root) {
  try {
    return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()
  } catch {
    return null
  }
}

function tlsRequest(port, method, path, headers = {}, body = "") {
  return new Promise((resolveReq, reject) => {
    const req = https.request({
      host: "127.0.0.1",
      port,
      method,
      path,
      headers,
      rejectUnauthorized: false,
    }, (res) => {
      const chunks = []
      res.on("data", (c) => chunks.push(c))
      res.on("end", () => {
        resolveReq({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        })
      })
    })
    req.on("error", reject)
    if (body) req.write(body)
    req.end()
  })
}

async function launchCdpBrowser(chromePath, userDataDir) {
  const proc = spawn(chromePath, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--ignore-certificate-errors",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] })

  const wsUrl = await new Promise((resolveWs, reject) => {
    let stderrBuf = ""
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome DevTools WS. stderr:\n${stderrBuf}`)), 15_000)
    const onData = (chunk) => {
      stderrBuf += chunk.toString("utf8")
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf)
      if (m) {
        clearTimeout(timer)
        resolveWs(m[1])
      }
    }
    proc.stderr.on("data", onData)
    proc.once("exit", (code) => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited early (${code}). stderr:\n${stderrBuf}`))
    })
  })

  const parsed = new URL(wsUrl)
  const listRes = await fetch(`http://${parsed.host}/json/list`)
  const targets = await listRes.json()
  const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? targets[0]
  assert.ok(pageTarget?.webSocketDebuggerUrl, "No CDP page target found")

  const versionRes = await fetch(`http://${parsed.host}/json/version`)
  const versionInfo = await versionRes.json()

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolveOpen, reject) => {
    ws.addEventListener("open", resolveOpen, { once: true })
    ws.addEventListener("error", (ev) => reject(new Error(`CDP WS error: ${ev.message ?? "unknown"}`)), { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const listeners = new Map()

  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.id !== undefined) {
      const p = pending.get(msg.id)
      if (!p) return
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`))
      else p.resolve(msg.result)
      return
    }
    if (msg.method) {
      const set = listeners.get(msg.method)
      if (set) for (const fn of set) fn(msg.params)
    }
  })

  const send = (method, params = {}) => new Promise((resolveSend, reject) => {
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP timeout on ${method}`))
    }, 15_000)
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolveSend(v) },
      reject: (e) => { clearTimeout(timer); reject(e) },
    })
    ws.send(JSON.stringify({ id, method, params }))
  })

  const on = (method, fn) => {
    let set = listeners.get(method)
    if (!set) {
      set = new Set()
      listeners.set(method, set)
    }
    set.add(fn)
    return () => set.delete(fn)
  }

  const waitForEvent = (method, predicate = () => true, timeoutMs = 15_000) => new Promise((resolveEv, reject) => {
    let off = () => {}
    const timer = setTimeout(() => {
      off()
      reject(new Error(`Timed out waiting for CDP event ${method}`))
    }, timeoutMs)
    off = on(method, (params) => {
      if (!predicate(params)) return
      clearTimeout(timer)
      off()
      resolveEv(params)
    })
  })

  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`)
    }
    return res.result?.value
  }

  await send("Page.enable")
  await send("Runtime.enable")
  await send("Network.enable")

  const close = async () => {
    try { ws.close() } catch { /* ignore close error */ }
    if (proc.exitCode === null) {
      proc.kill("SIGTERM")
      await new Promise((resolveExit) => {
        const t = setTimeout(() => {
          if (proc.exitCode === null) proc.kill("SIGKILL")
          resolveExit()
        }, 3000)
        proc.once("exit", () => { clearTimeout(t); resolveExit() })
      })
    }
  }

  return { send, on, waitForEvent, evaluate, browserVersion: versionInfo.Browser, close }
}

async function startProxyWithTls(rootDir, apiKey, configDir, tlsCert, tlsKey, observedPosts) {
  process.env.MERIDIAN_API_KEY = apiKey
  process.env.MERIDIAN_CONFIG_DIR = configDir

  const { startProxyServer } = await import(`${rootDir}/dist/server.js`)
  const proxy = await startProxyServer({
    port: 0,
    host: "127.0.0.1",
    silent: true,
    profiles: [{ id: "e2e-seat", type: "api", apiKey: "synthetic-e2e-key" }],
  })
  if (!proxy.server.listening) {
    await new Promise((resolveListen, reject) => {
      proxy.server.once("listening", resolveListen)
      proxy.server.once("error", reject)
    })
  }
  const addr = proxy.server.address()
  assert.ok(addr && typeof addr === "object")
  const meridianPort = addr.port

  const tlsServer = https.createServer({ cert: tlsCert, key: tlsKey }, (clientReq, clientRes) => {
    const reqChunks = []
    clientReq.on("data", (chunk) => reqChunks.push(chunk))
    clientReq.on("end", () => {
      const forwardReq = http.request({
        host: "127.0.0.1",
        port: meridianPort,
        method: clientReq.method,
        path: clientReq.url,
        headers: { ...clientReq.headers, host: clientReq.headers.host },
      }, (upstreamRes) => {
        if (observedPosts && clientReq.method === "POST") {
          observedPosts.push({
            path: clientReq.url,
            origin: clientReq.headers.origin ?? null,
            secFetchSite: clientReq.headers["sec-fetch-site"] ?? null,
            hadSessionCookie: String(clientReq.headers.cookie ?? "").includes("meridian_session="),
            status: upstreamRes.statusCode ?? 0,
          })
        }
        clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
        upstreamRes.pipe(clientRes)
      })
      forwardReq.on("error", (err) => {
        clientRes.writeHead(502, { "content-type": "text/plain" })
        clientRes.end(String(err))
      })
      const payload = Buffer.concat(reqChunks)
      if (payload.length > 0) forwardReq.write(payload)
      forwardReq.end()
    })
  })

  await new Promise((resolveListen) => tlsServer.listen(0, "127.0.0.1", resolveListen))
  const tlsPort = tlsServer.address().port
  const healthRes = await tlsRequest(tlsPort, "GET", "/health", { Host: `127.0.0.1:${tlsPort}` })
  assert.ok([200, 503].includes(healthRes.status), `Expected /health 200 or 503, got ${healthRes.status}`)
  const health = JSON.parse(healthRes.body)

  const close = async () => {
    if (tlsServer.listening) await new Promise((resolveClose) => tlsServer.close(resolveClose))
    await proxy.close()
  }

  return { proxy, meridianPort, tlsPort, health, close }
}

const args = parseArgs(process.argv.slice(2))
const meridianRoot = resolve(String(args["meridian-root"] ?? join(import.meta.dirname, "..")))
const baselineRoot = args["baseline-root"] ? resolve(String(args["baseline-root"])) : null
const chromePath = findChrome(typeof args.chrome === "string" ? args.chrome : undefined)
const outPath = typeof args.out === "string" ? resolve(args.out) : null

const API_KEY = "meridian-browser-e2e-secret"
const savedKey = process.env.MERIDIAN_API_KEY
const savedConfigDir = process.env.MERIDIAN_CONFIG_DIR
const tempRoot = mkdtempSync(join(tmpdir(), "meridian-1594-browser-"))
const certPath = join(tempRoot, "cert.pem")
const keyPath = join(tempRoot, "key.pem")

execFileSync("openssl", [
  "req", "-x509", "-newkey", "rsa:2048", "-nodes",
  "-keyout", keyPath, "-out", certPath,
  "-days", "1", "-subj", "/CN=127.0.0.1",
], { stdio: "ignore" })

const tlsCert = readFileSync(certPath)
const tlsKey = readFileSync(keyPath)

let baselineProof = null
let activeStop = async () => {}

try {
  // Optional BEFORE baseline check on unpatched origin/main.
  if (baselineRoot) {
    const baseStack = await startProxyWithTls(baselineRoot, API_KEY, join(tempRoot, "base-cfg"), tlsCert, tlsKey)
    const baseBrowser = await launchCdpBrowser(chromePath, join(tempRoot, "base-chrome"))
    try {
      const origin = `https://127.0.0.1:${baseStack.tlsPort}`
      const respPromise = baseBrowser.waitForEvent(
        "Network.responseReceived",
        (p) => p.response?.url === `${origin}/profiles`,
      )
      const loadPromise = baseBrowser.waitForEvent("Page.loadEventFired")
      await baseBrowser.send("Page.navigate", { url: `${origin}/profiles` })
      const [{ response }] = await Promise.all([respPromise, loadPromise])
      const loc = await baseBrowser.evaluate("({ path: location.pathname, text: document.body.innerText })")
      assert.equal(response.status, 401)
      assert.ok(loc.text.includes("authentication_error"))
      baselineProof = {
        gitHead: gitHead(baselineRoot),
        build: {
          sha: baseStack.health.build?.sha ?? null,
          dirty: baseStack.health.build?.dirty ?? null,
          sourceHash: baseStack.health.build?.sourceHash ?? null,
        },
        profilesNavigationStatus: response.status,
        renderedPath: loc.path,
        errorType: JSON.parse(loc.text).error?.type ?? null,
      }
    } finally {
      await baseBrowser.close()
      await baseStack.close()
    }
  }

  // AFTER candidate run against PR #1594.
  const stops = []
  activeStop = async () => {
    for (const fn of stops.splice(0).reverse()) {
      await fn()
    }
  }
  const observedPosts = []
  const candStack = await startProxyWithTls(meridianRoot, API_KEY, join(tempRoot, "cand-cfg"), tlsCert, tlsKey, observedPosts)
  stops.push(() => candStack.close())
  const candOrigin = `https://127.0.0.1:${candStack.tlsPort}`

  const attackerServer = https.createServer({ cert: tlsCert, key: tlsKey }, (req, res) => {
    const action = req.url === "/csrf-logout" ? `${candOrigin}/logout` : `${candOrigin}/plugins/reload`
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(`<!doctype html><html><body>
      <form id="csrf" method="post" action="${action}"></form>
      <script>document.getElementById("csrf").submit();</script>
    </body></html>`)
  })
  await new Promise((resolveListen) => attackerServer.listen(0, "127.0.0.1", resolveListen))
  stops.push(() => attackerServer.listening ? new Promise((resolveClose) => attackerServer.close(resolveClose)) : Promise.resolve())
  const attackerPort = attackerServer.address().port
  const attackerOrigin = `https://127.0.0.1:${attackerPort}`

  const browser = await launchCdpBrowser(chromePath, join(tempRoot, "cand-chrome"))
  stops.push(() => browser.close())

  // 1. Real Chromium navigation to /profiles redirects to /login?next=%2Fprofiles.
  const navLoad = browser.waitForEvent("Page.loadEventFired")
  await browser.send("Page.navigate", { url: `${candOrigin}/profiles` })
  await navLoad
  const loginView = await browser.evaluate(
    "({ path: location.pathname, search: location.search, hasForm: !!document.querySelector('form[action=\"/login\"] input[name=\"key\"]') })",
  )
  assert.equal(loginView.path, "/login")
  assert.equal(loginView.search, "?next=%2Fprofiles")
  assert.equal(loginView.hasForm, true)

  // 2. Real form sign-in redirects to /profiles, sets HttpOnly+Secure+SameSite=Strict cookie.
  const signInLoad = browser.waitForEvent("Page.loadEventFired")
  await browser.evaluate(`(() => {
    const form = document.querySelector('form[action="/login"]');
    form.querySelector('input[name="key"]').value = ${JSON.stringify(API_KEY)};
    form.submit();
  })()`)
  await signInLoad
  const afterSignIn = await browser.evaluate(
    "({ path: location.pathname, hasHeader: document.body.innerHTML.includes('meridian-header'), docCookie: document.cookie })",
  )
  assert.equal(afterSignIn.path, "/profiles")
  assert.equal(afterSignIn.hasHeader, true)
  assert.ok(!afterSignIn.docCookie.includes("meridian_session"), "HttpOnly cookie must not leak to document.cookie")

  const { cookies } = await browser.send("Network.getAllCookies")
  const sessionCookie = cookies.find((c) => c.name === "meridian_session")
  assert.ok(sessionCookie, "meridian_session cookie missing in browser jar")
  assert.equal(sessionCookie.httpOnly, true)
  assert.equal(sessionCookie.secure, true)
  assert.equal(sessionCookie.sameSite, "Strict")
  assert.notEqual(sessionCookie.value, API_KEY)
  assert.ok(sessionCookie.value.length >= 32)
  const copiedCookie = `meridian_session=${sessionCookie.value}`

  // 3. Same-origin fetches from inside Chromium verify admin scope vs forbidden API scope.
  const scopeResults = await browser.evaluate(`(async () => {
    const adminGets = ["/profiles/list", "/settings/api/features", "/build-status", "/v1/usage/quota/all", "/providers/view?provider=all", "/telemetry/summary"];
    const admin = {};
    for (const p of adminGets) {
      const r = await fetch(p);
      admin[p] = r.status;
    }
    const providersHtml = await (await fetch("/providers/view?provider=all")).text();
    const api = {};
    for (const [m, p] of [
      ["GET", "/v1/models"],
      ["POST", "/v1/messages"],
      ["POST", "/v1/sessions/s1/cancel"],
      ["GET", "/metrics"],
      ["POST", "/drain"],
      ["POST", "/auth/refresh"],
    ]) {
      const r = await fetch(p, {
        method: m,
        ...(m === "POST" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
      });
      api[m + " " + p] = r.status;
    }
    const reload = await fetch("/plugins/reload", { method: "POST" });
    return { admin, providersHasClaude: providersHtml.includes("Claude"), api, sameOriginReload: reload.status };
  })()`)
  for (const [p, st] of Object.entries(scopeResults.admin)) {
    assert.equal(st, 200, `${p} expected 200, got ${st}`)
  }
  assert.equal(scopeResults.providersHasClaude, true)
  for (const [k, st] of Object.entries(scopeResults.api)) {
    assert.equal(st, 401, `${k} expected 401, got ${st}`)
  }
  assert.equal(scopeResults.sameOriginReload, 200)

  // Navigate real Chromium to /providers and verify its client-side /providers/view fetch renders Claude in the live DOM.
  const providersLoad = browser.waitForEvent("Page.loadEventFired")
  await browser.send("Page.navigate", { url: `${candOrigin}/providers` })
  await providersLoad
  const providersDomRenderedClaude = await browser.evaluate(`(async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const container = document.getElementById("provider-content");
      const errEl = document.getElementById("provider-error");
      const card = container && container.querySelector('[data-provider-card="claude"]');
      if (card && card.innerText.includes("Claude") && (!errEl || errEl.textContent.trim() === "")) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  })()`)
  assert.equal(providersDomRenderedClaude, true, "Rendered /providers #provider-content DOM did not render [data-provider-card='claude']")

  // 4. Sibling-port CSRF <form method="post"> against /plugins/reload & /logout from attackerOrigin.
  const csrfReloadNet = browser.waitForEvent(
    "Network.responseReceived",
    (p) => p.response?.url === `${candOrigin}/plugins/reload`,
  )
  const csrfReloadNav = browser.waitForEvent(
    "Page.frameNavigated",
    (p) => p.frame?.url === `${candOrigin}/plugins/reload`,
  )
  await browser.send("Page.navigate", { url: `${attackerOrigin}/csrf-reload` })
  const [csrfReloadResp] = await Promise.all([csrfReloadNet, csrfReloadNav])
  assert.equal(csrfReloadResp.response.status, 403)

  const csrfLogoutNet = browser.waitForEvent(
    "Network.responseReceived",
    (p) => p.response?.url === `${candOrigin}/logout`,
  )
  const csrfLogoutNav = browser.waitForEvent(
    "Page.frameNavigated",
    (p) => p.frame?.url === `${candOrigin}/logout`,
  )
  await browser.send("Page.navigate", { url: `${attackerOrigin}/csrf-logout` })
  const [csrfLogoutResp] = await Promise.all([csrfLogoutNet, csrfLogoutNav])
  assert.equal(csrfLogoutResp.response.status, 403)

  // Confirm Chromium ACTUALLY sent the SameSite=Strict cookie on sibling-port POST and Meridian rejected both.
  const siblingReloadPost = observedPosts.find((p) => p.path === "/plugins/reload" && p.origin === attackerOrigin)
  const siblingLogoutPost = observedPosts.find((p) => p.path === "/logout" && p.origin === attackerOrigin)
  assert.ok(siblingReloadPost && siblingReloadPost.hadSessionCookie && siblingReloadPost.status === 403)
  assert.ok(siblingLogoutPost && siblingLogoutPost.hadSessionCookie && siblingLogoutPost.status === 403)

  // Confirm rejected sibling-port /logout did NOT revoke session: navigate back to /profiles.
  const returnLoad = browser.waitForEvent("Page.loadEventFired")
  await browser.send("Page.navigate", { url: `${candOrigin}/profiles` })
  await returnLoad
  const stillSignedIn = await browser.evaluate("({ path: location.pathname })")
  assert.equal(stillSignedIn.path, "/profiles")

  // 5. Real same-origin <form method="post" action="/logout"> revokes session and clears jar.
  const logoutLoad = browser.waitForEvent("Page.loadEventFired")
  await browser.evaluate(`(() => {
    const f = document.createElement("form");
    f.method = "post";
    f.action = "/logout";
    document.body.appendChild(f);
    f.submit();
  })()`)
  await logoutLoad
  const postLogoutPath = await browser.evaluate("location.pathname")
  assert.equal(postLogoutPath, "/login")

  const { cookies: cookiesAfterLogout } = await browser.send("Network.getAllCookies")
  assert.equal(cookiesAfterLogout.some((c) => c.name === "meridian_session"), false)

  // Replay copied pre-logout cookie directly over TLS -> MUST 401.
  const replay = await tlsRequest(candStack.tlsPort, "GET", "/profiles/list", {
    Host: `127.0.0.1:${candStack.tlsPort}`,
    Cookie: copiedCookie,
  })
  assert.equal(replay.status, 401)

  // Direct API-key header still works on /v1/models -> 200.
  const apiModels = await tlsRequest(candStack.tlsPort, "GET", "/v1/models", {
    Host: `127.0.0.1:${candStack.tlsPort}`,
    "x-api-key": API_KEY,
  })
  assert.equal(apiModels.status, 200)

  const evidence = {
    passed: true,
    browser: browser.browserVersion,
    chromeBinary: basename(chromePath),
    baseline: baselineProof,
    candidate: {
      gitHead: gitHead(meridianRoot),
      build: {
        sha: candStack.health.build?.sha ?? null,
        dirty: candStack.health.build?.dirty ?? null,
        sourceHash: candStack.health.build?.sourceHash ?? null,
      },
      tlsOrigin: candOrigin,
      attackerOrigin,
      loginRedirect: loginView,
      afterSignIn: { path: afterSignIn.path, hasHeader: afterSignIn.hasHeader, hiddenFromDocumentCookie: true },
      cookieFlags: {
        httpOnly: sessionCookie.httpOnly,
        secure: sessionCookie.secure,
        sameSite: sessionCookie.sameSite,
        containsApiKey: sessionCookie.value.includes(API_KEY),
      },
      adminStatuses: scopeResults.admin,
      providersViewRenderedClaude: scopeResults.providersHasClaude,
      providersDomRenderedClaude,
      rejectedApiStatuses: scopeResults.api,
      sameOriginReloadStatus: scopeResults.sameOriginReload,
      csrfSiblingPort: {
        reloadPost: siblingReloadPost,
        logoutPost: siblingLogoutPost,
        sessionSurvivedRejectedLogout: stillSignedIn.path === "/profiles",
      },
      postLogoutPath,
      cookieClearedFromBrowser: true,
      replayCopiedCookieAfterLogoutStatus: replay.status,
      apiKeyModelsStatus: apiModels.status,
    },
  }

  if (outPath) writeFileSync(outPath, JSON.stringify(evidence, null, 2) + "\n")
  console.log(JSON.stringify(evidence, null, 2))
} finally {
  await activeStop()
  if (savedKey !== undefined) process.env.MERIDIAN_API_KEY = savedKey
  else delete process.env.MERIDIAN_API_KEY
  if (savedConfigDir !== undefined) process.env.MERIDIAN_CONFIG_DIR = savedConfigDir
  else delete process.env.MERIDIAN_CONFIG_DIR
  rmSync(tempRoot, { recursive: true, force: true })
}

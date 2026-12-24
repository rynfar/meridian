import { installModelsMock, syntheticClaudeBoundary } from "./modelsMock"
installModelsMock(() => syntheticClaudeBoundary)
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEFAULT_PROXY_CONFIG, type ProxyInstance } from "../proxy/types"

const { createProxyServer, startProxyServer } = await import("../proxy/server")
const { runCli } = await import("../../bin/cli")
const { enableDiskProfileDiscovery, invalidateDiskProfileCache, resetDiskProfileDiscovery } = await import("../proxy/profiles")
const { setCredentialStorePlatformForTests } = await import("../proxy/tokenRefresh")
const models = await import("../proxy/models")

const stubStart = (onStart: () => void) => async (): Promise<ProxyInstance> => {
  onStart()
  return { server: createServer(), config: DEFAULT_PROXY_CONFIG, close: async () => {} }
}

describe("proxy async ops", () => {
  const originalConfigDir = process.env.MERIDIAN_CONFIG_DIR
  let configDir: string

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), "meridian-async-ops-"))
    process.env.MERIDIAN_CONFIG_DIR = configDir
    invalidateDiskProfileCache()
  })

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.MERIDIAN_CONFIG_DIR
    else process.env.MERIDIAN_CONFIG_DIR = originalConfigDir
    resetDiskProfileDiscovery()
    invalidateDiskProfileCache()
    rmSync(configDir, { recursive: true, force: true })
  })

  it("starts server with async executable resolution", async () => {
    const proxyA = await startProxyServer({ port: 0, host: "127.0.0.1" })
    const proxyB = await startProxyServer({ port: 0, host: "127.0.0.1" })

    const firstClose = proxyA.close()
    const repeatedClose = proxyA.close()
    expect(repeatedClose).toBe(firstClose)
    await Promise.all([firstClose, repeatedClose])
    await proxyA.close()
    await proxyB.close()

    expect(typeof proxyA.server.keepAliveTimeout).toBe("number")
    expect(typeof proxyB.server.keepAliveTimeout).toBe("number")
  })

  it("serves async health endpoint with correct response schema", async () => {
    const { app } = createProxyServer({ port: 0, host: "127.0.0.1" })
    const response = await app.fetch(new Request("http://localhost/health"))
    const body = await response.json() as any

    expect(typeof body.status).toBe("string")
    expect(body.backend).toBe("claude")
    expect(typeof body.version).toBe("string")
    expect(["healthy", "degraded", "unhealthy"]).toContain(body.status)

    if (body.status === "healthy") {
      expect(typeof body.mode).toBe("string")
      expect(typeof body.auth.loggedIn).toBe("boolean")
      expect(body.auth.loggedIn).toBe(true)
      // claudeExecutable is present when the resolver has run (lazy init —
      // populated on the first SDK call or eager by startProxyServer). When
      // present it carries the resolved path + which step produced it
      // (added in #478 follow-up so users can self-diagnose "wrong claude
      // got picked"). Accept either shape so this test is independent of
      // whether a sibling test already triggered resolution in the same
      // process.
      const expectedKeys = ["auth", "backend", "build", "mode", "plugin", "status", "upstream", "version"]
      if (body.claudeExecutable !== undefined) {
        expect(typeof body.claudeExecutable.path).toBe("string")
        expect([
          "env",
          "bundled",
          "platform-package",
          "path-lookup",
          "legacy-cli-js",
        ]).toContain(body.claudeExecutable.source)
        expectedKeys.push("claudeExecutable")
      }
      expect(Object.keys(body).sort()).toEqual(expectedKeys.sort())
    }

    if (body.status === "unhealthy") {
      expect(typeof body.error).toBe("string")
      expect(body.auth.loggedIn).toBe(false)
      expect(Object.keys(body).sort()).toEqual(["auth", "backend", "build", "error", "status", "upstream", "version"])
    }

    if (body.status === "degraded") {
      expect(typeof body.mode).toBe("string")
      expect(typeof body.error).toBe("string")
      expect(Object.keys(body).sort()).toEqual(["backend", "build", "error", "mode", "status", "upstream", "version"])
    }

    expect(response.status).toBe(body.status === "unhealthy" ? 503 : 200)
  })

  // "returns degraded health when auth status is null" moved to
  // proxy-health-degraded.test.ts — needs mock.module before server import

  it("keeps CLI missing-binary warning behavior", async () => {
    const errors: string[] = []
    const originalError = console.error
    console.error = (...args: any[]) => {
      errors.push(args.join(" "))
    }

    let startCalled = 0
    try {
      await runCli(
        async () => {
          startCalled += 1
          const { EventEmitter } = await import("events")
          return { server: new EventEmitter(), config: {}, close: async () => {} } as any
        },
        // Simulate the auth-status check throwing — same scenario as before
        // (binary missing / spawn error). The injection point moved from
        // `runExec` to `runAuthCheck` after #478, but the assertion is the
        // same: when the check fails, the warning fires and the proxy still
        // starts. Test name kept stable.
        (async () => {
          throw new Error("spawn ENOENT")
        }) as any
      )
    } finally {
      console.error = originalError
    }

    expect(startCalled).toBe(1)
    expect(errors.some((line) => line.includes("Could not verify Claude auth status"))).toBe(true)
  })

  it.skipIf(process.platform === "win32").each([0, 1])("serves unhealthy status and Profiles when Claude reports logout with exit %i", async (authExit) => {
    const claude = join(configDir, "claude")
    writeFileSync(claude, `#!/bin/sh
[ "$#" -eq 2 ] && [ "$1" = auth ] && [ "$2" = status ] || exit 2
printf '%s\\n' '{"loggedIn":false}'
exit ${authExit}
`, { mode: 0o700 })
    const preload = join(configDir, "file-credentials.ts")
    writeFileSync(preload, `import { setCredentialStorePlatformForTests } from ${JSON.stringify(new URL("../proxy/tokenRefresh.ts", import.meta.url).href)}
setCredentialStorePlatformForTests("linux")
`)
    const cli = join(import.meta.dir, "../../bin/cli.ts")
    const child = Bun.spawn([process.execPath, "--no-env-file", "--preload", preload, cli], {
      cwd: configDir,
      env: {
        HOME: configDir, PATH: "/usr/bin:/bin", CLAUDE_CONFIG_DIR: configDir,
        MERIDIAN_CONFIG_DIR: configDir, MERIDIAN_SESSION_DIR: join(configDir, "sessions"),
        MERIDIAN_CLAUDE_PATH: claude, MERIDIAN_CREDENTIALS_READONLY: "1", MERIDIAN_NO_UPDATE_CHECK: "1",
        MERIDIAN_HOST: "127.0.0.1", MERIDIAN_PORT: "0",
      },
      stdout: "pipe", stderr: "pipe", timeout: 10_000, killSignal: "SIGKILL",
    })
    const stderr = child.stderr.text()
    const stdout = child.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let warnings: string
    try {
      let output = ""
      let origin: string | undefined
      while (!origin) {
        const { done, value } = await stdout.read()
        if (done) throw new Error(`Meridian exited before listening (exit ${await child.exited}):\n${await stderr}`)
        output += value
        origin = /^Meridian running at (http:\/\/127\.0\.0\.1:\d+)\r?\n/m.exec(output)?.[1]
      }
      const options = { redirect: "manual", signal: AbortSignal.timeout(6_000) } as const
      const health = await fetch(new URL("/health", origin), options)
      expect(health.status).toBe(503)
      expect(await health.json()).toMatchObject({ auth: { loggedIn: false } })

      const profiles = await fetch(new URL("/profiles", origin), options)
      expect(profiles.status).toBe(200)
      expect(profiles.headers.get("content-type")).toContain("text/html")
      await profiles.body?.cancel()
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
      await child.exited
      stdout.releaseLock()
      warnings = await stderr
    }
    expect(warnings).toContain("claude login")
    expect(warnings).not.toContain("Could not verify Claude auth status")
  }, 15_000)

  it("skips the CLI pre-flight auth check when profiles are configured", async () => {
    writeFileSync(join(configDir, "profiles.json"), JSON.stringify([{ id: "p", claudeConfigDir: join(configDir, "p") }]))

    let startCalled = 0
    let authChecks = 0
    await runCli(
      stubStart(() => { startCalled += 1 }),
      async () => {
        authChecks += 1
        return { stdout: JSON.stringify({ loggedIn: true, subscriptionType: "max" }) }
      },
    )

    expect(startCalled).toBe(1)
    expect(authChecks).toBe(0)
  })

  it("runs the CLI pre-flight auth check when a profile uses the default context", async () => {
    writeFileSync(join(configDir, "profiles.json"), JSON.stringify([{ id: "p", claudeConfigDir: join(configDir, "p") }, { id: "bare" }]))

    let startCalled = 0
    let authChecks = 0
    await runCli(
      stubStart(() => { startCalled += 1 }),
      async () => {
        authChecks += 1
        return { stdout: JSON.stringify({ loggedIn: true, subscriptionType: "max" }) }
      },
    )

    expect(startCalled).toBe(1)
    expect(authChecks).toBe(1)
  })

  it("keeps each profile's auth status warm, and the default context's only once no profile is left", async () => {
    const profileDir = join(configDir, "p")
    writeFileSync(join(configDir, "profiles.json"), JSON.stringify([{ id: "p", claudeConfigDir: profileDir }]))
    enableDiskProfileDiscovery()
    // File-backed stores, so the profile token refresh armed beside the
    // keepalive never reaches the macOS Keychain when its tick runs below.
    setCredentialStorePlatformForTests("linux")

    const authCalls: Array<[string | undefined, Record<string, string> | undefined]> = []
    const authSpy = spyOn(models, "getClaudeAuthStatusAsync").mockImplementation(async (profileId, envOverrides) => {
      authCalls.push([profileId, envOverrides])
      return null
    })
    const ticks: Array<() => void> = []
    const realSetInterval = globalThis.setInterval
    const intervalSpy = spyOn(globalThis, "setInterval").mockImplementation(((handler: () => void, ms?: number) => {
      if (ms === 45_000) ticks.push(handler)
      return realSetInterval(handler, ms)
    }) as typeof setInterval)

    let proxy: ProxyInstance | undefined
    try {
      proxy = await startProxyServer({ port: 0, host: "127.0.0.1" })
      intervalSpy.mockRestore()
      const tick = () => { authCalls.length = 0; for (const run of ticks) run() }

      tick()
      expect(authCalls).toEqual([["p", { CLAUDE_CONFIG_DIR: profileDir }]])

      writeFileSync(join(configDir, "profiles.json"), "[]")
      invalidateDiskProfileCache()
      tick()
      expect(authCalls).toEqual([[undefined, undefined]])
    } finally {
      intervalSpy.mockRestore()
      authSpy.mockRestore()
      setCredentialStorePlatformForTests(null)
      await proxy?.close()
    }
  })
})

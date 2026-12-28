#!/usr/bin/env node

import { createRequire } from "module"
import { startProxyServer } from "../src/proxy/server"
import { exec as execCallback, execFile as execFileCallback } from "child_process"
import { promisify } from "util"
import { resolveClaudeExecutableAsync } from "../src/proxy/models"
import { readClaudeAuthStatus } from "../src/proxy/claudeAuthProbe"

const require = createRequire(import.meta.url)
const { version } = require("../package.json")

const args = process.argv.slice(2)

if (args.includes("--version") || args.includes("-v")) {
  console.log(version)
  process.exit(0)
}

if ((args.includes("--help") || args.includes("-h")) && args[0] !== "chatgpt-migrate" && args[0] !== "instance-import") {
  console.log(`meridian v${version}

Local API bridge for Claude and Antigravity subscriptions.

Usage: meridian [command] [options]

Commands:
  (default)        Start the proxy server
  status           Show what a running instance is doing (the / page, in the terminal)
  setup            Configure client integrations (run once after install)
  profile          Manage Claude account profiles and ChatGPT seats (add, list, switch, remove)
  refresh-token    Refresh the Claude Code OAuth token
  chatgpt-migrate  Move ChatGPT accounts from oc-codex-multi-auth into Meridian, or back with --reverse (--help)
  instance-import  Move one Meridian instance's ChatGPT seats and their history into another (--help)
  test-error-report  Crash with a test error to check error reporting reaches the collector

Setup:
  meridian setup [--client opencode|pi] [options]
  Install Meridian's integration for a client. Run again after upgrading Meridian.

  --client <opencode|pi>        Client to set up (default: opencode)

  OpenCode:
    --v1, --v2                  Install the V1 plugin or the pinned V2 beta plugin (default: detect)
    --opencode-bin <path>       OpenCode executable to detect the version from

  Antigravity (Pi, or OpenCode V1), instead of the Claude integration:
    --antigravity               Add an Antigravity model to the client
    --url <base URL>            Antigravity URL (include /antigravity in combined mode)
    --model <account slug>      Account model to add
    --config-dir <directory>    Client configuration directory (default: the client's own)
    --api-key-env <variable>    Read the Meridian API key from this environment variable
    --set-default               Also make it the client's default model

Options:
  -v, --version   Show version
  -h, --help      Show this help

Environment variables:
  MERIDIAN_PORT                     Port to listen on (default: 3456)
  MERIDIAN_HOST                     Host to bind to (default: 127.0.0.1)
  MERIDIAN_BACKEND                  claude (default), antigravity, or combined
  MERIDIAN_AGY_STATE_PATH           Optional bounded persistent state file
  MERIDIAN_AGY_TURN_MAX_DURATION_MS Absolute turn deadline including tool waits (default: 7200000)
  MERIDIAN_AGY_TURN_TIMEOUT_MS      Per-model-phase deadline, excluding client tool waits (default: 300000)
  MERIDIAN_AGY_TOOL_TIMEOUT_MS      Idle client-tool wait (default: 60000)
  MERIDIAN_AGY_STREAM_HOLD_MS       Hold SSE 200 commit until validated output (default: 45000; max: 90000; 0 disables)
  MERIDIAN_AGY_MAX_REQUEST_MIB      Maximum request body in MiB (default: 8; max: 256)
  MERIDIAN_AGY_MAX_CONCURRENT       Maximum CLI processes (default: 4)
  MERIDIAN_AGY_MAX_TOOL_CALLS       Client calls per live process (default: 256; range: 1–65536)
  MERIDIAN_AGY_PLUGIN_PATHS         JSON array of Antigravity plugin modules
  MERIDIAN_AGY_GRAMMAR_PYTHON       Local Python with Lark for custom grammars
  MERIDIAN_AGY_PATH                 Official agy executable (default: agy)
  MERIDIAN_AGY_ALLOW_TOOL_BRIDGE     Opt into Antigravity client-owned tools (1)
  MERIDIAN_AGY_ADAPT_THINKING_BUDGETS Map numeric budgets to Gemini effort (1)
  MERIDIAN_AGY_ALLOW_NATIVE_BROWSER  Opt into native browser actions (1)
  MERIDIAN_AGY_BROWSER_MCP_PATH    Installed chrome-devtools-mcp 1.9.0 executable
  MERIDIAN_AGY_ALLOW_NATIVE_SUBAGENTS Opt into native subagents (1)
  MERIDIAN_PASSTHROUGH              Enable passthrough mode (tools forwarded to client)
  MERIDIAN_IDLE_TIMEOUT_SECONDS     Idle timeout in seconds (default: 120)
  MERIDIAN_IDLE_EXIT_SECONDS        Exit after this many seconds without a model request (opt-in)
  MERIDIAN_PLUGIN_DIR               Plugin auto-discovery directory (default: <config dir>/plugins)
  MERIDIAN_PLUGIN_CONFIG            Plugin manifest path (default: <config dir>/plugins.json)
  MERIDIAN_ERROR_REPORTING_DSN      Report Meridian's own crashes to this GlitchTip/Sentry DSN (off when unset)

See https://github.com/rynfar/meridian for full documentation.`)
  process.exit(0)
}

if (args[0] === "profile") {
  const { profileAdd, profileAddOauthToken, profileList, profileRemove, profileRename, profileSwitch, profileLogin, profileHelp } = await import("../src/proxy/profileCli")
  const subcommand = args[1]
  const profileId = args[2]
  const headless = args.includes("--headless")
  const chatgpt = args.includes("--chatgpt")

  if (subcommand === "add" && profileId) {
    const oauthFlagIdx = args.indexOf("--oauth-token", 3)
    if (oauthFlagIdx >= 0) {
      const tokenArg = args[oauthFlagIdx + 1]
      await profileAddOauthToken(profileId, tokenArg?.startsWith("--") ? undefined : tokenArg)
    } else {
      await profileAdd(profileId, { headless, chatgpt })
    }
  }
  else if (subcommand === "list" || subcommand === "ls") await profileList()
  else if (subcommand === "remove" && profileId) await profileRemove(profileId)
  else if (subcommand === "rename" && profileId && args[3]) await profileRename(profileId, args[3])
  else if (subcommand === "switch" && profileId) await profileSwitch(profileId)
  else if (subcommand === "login" && profileId) await profileLogin(profileId, { headless, chatgpt })
  else profileHelp()
  process.exit(0)
}

if (args[0] === "setup" && args.includes("--antigravity")) {
  const { parseAntigravitySetupArgs, setupAntigravityClient } = await import("../src/proxy/antigravitySetup")
  try {
    const result = setupAntigravityClient(parseAntigravitySetupArgs(args.slice(1)), import.meta.url)
    console.log(`${result.changed.length ? "Configured" : "Already configured"} ${result.client} for Antigravity`)
    console.log(`  Config: ${result.configPath}`)
    console.log(`  Integration: ${result.integrationPath}`)
    for (const backup of result.backups) console.log(`  Backup: ${backup}`)
    console.log(`Restart ${result.client}, then select meridian-agy/${result.model}. Tool permissions remain in the client.`)
    process.exit(0)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

let setupClient: "opencode" | "pi" | undefined
if (args[0] === "setup") {
  const clientIndex = args.indexOf("--client")
  const inlineClient = args.find(arg => arg.startsWith("--client="))
  const client = inlineClient !== undefined
    ? inlineClient.slice("--client=".length)
    : clientIndex >= 0 ? args[clientIndex + 1] : "opencode"
  if (client !== "opencode" && client !== "pi") {
    console.error("Choose --client opencode or --client pi")
    process.exit(1)
  }
  if (client === "pi" && ["--v1", "--v2", "--opencode-bin"].some(flag => args.includes(flag))) {
    console.error("--v1, --v2 and --opencode-bin only apply to --client opencode")
    process.exit(1)
  }
  setupClient = client
}

if (setupClient === "pi") {
  const {
    assertSupportedPiVersion,
    detectPiVersion,
    findPluginRoot,
    installPiExtension,
    UnsupportedPiVersionError,
  } = await import("../src/proxy/piSetup")
  const piVersion = detectPiVersion()
  try {
    assertSupportedPiVersion(piVersion)
  } catch (err) {
    if (err instanceof UnsupportedPiVersionError) {
      console.error(`\x1b[31m✗ ${err.message}\x1b[0m`)
      console.error("  Upgrade with: npm install -g @earendil-works/pi-coding-agent")
      console.error("  Older Pi releases can still use the models.json setup in docs/agents.md.")
      process.exit(1)
    }
    throw err
  }
  if (!piVersion) {
    console.error("\x1b[33m⚠ Could not run 'pi --version'; installing anyway. The extension requires Pi 1.0 or newer.\x1b[0m")
  }
  const result = installPiExtension(findPluginRoot(import.meta.url))
  console.log(`\x1b[32m✓ Meridian extension ${result.replaced && !result.backupPath ? "updated" : "installed"} for Pi${piVersion ? ` ${piVersion}` : ""}\x1b[0m`)
  console.log(`  Extension: ${result.extensionPath}`)
  if (result.backupPath) console.log(`  Backup: ${result.backupPath} (the directory that was there was not Meridian's)`)
  console.log("\nRestart Pi or run /reload, then pick a model under the meridian provider with /model.")
  console.log("On a Claude subscription, Claude may refuse Pi's system prompt as third-party traffic unless")
  console.log("Meridian also loads the @rynfar/meridian-plugin-pi-scrub server plugin:")
  console.log("https://github.com/rynfar/meridian/blob/main/docs/plugins.md#official-plugins")
  process.exit(0)
}

if (args[0] === "setup") {
  const {
    detectOpenCodeGeneration,
    DuplicateMeridianConfigError,
    MissingV2PluginError,
    pluginPathForGeneration,
    runSetup,
    SUPPORTED_OPENCODE_V2_VERSIONS,
    UnparseableConfigError,
  } = await import("../src/proxy/setup")

  const forceV1 = args.includes("--v1")
  const forceV2 = args.includes("--v2")
  if (forceV1 && forceV2) {
    console.error("Choose only one OpenCode generation: --v1 or --v2")
    process.exit(1)
  }

  const binaryIndex = args.indexOf("--opencode-bin")
  const binary = binaryIndex >= 0 ? args[binaryIndex + 1] : undefined
  if (binaryIndex >= 0 && (!binary || binary.startsWith("--"))) {
    console.error("--opencode-bin requires an executable path")
    process.exit(1)
  }

  const environmentBinary = process.env.OPENCODE_BIN
  const commands = binary
    ? [binary]
    : environmentBinary ? [environmentBinary]
    : forceV2 ? ["opencode2", "opencode"] : undefined
  const detected = forceV1
    ? { generation: "v1" as const }
    : detectOpenCodeGeneration(commands)

  if (!forceV1 && (binary || environmentBinary) && !detected.version) {
    console.error(`Could not read a supported OpenCode version from ${binary ?? environmentBinary}.`)
    process.exit(1)
  }
  if (forceV2 && detected.generation !== "v2") {
    console.error("Could not find a qualified OpenCode V2 host. Install a supported version or pass --opencode-bin <path>.")
    process.exit(1)
  }
  if (detected.generation === "v2" && !SUPPORTED_OPENCODE_V2_VERSIONS.has(detected.version ?? "")) {
    console.error(`OpenCode V2 ${detected.version ?? "unknown"} is not supported by this Meridian build.`)
    console.error(`Install a qualified OpenCode V2 host (${[...SUPPORTED_OPENCODE_V2_VERSIONS].join(", ")}), then re-run meridian setup --v2.`)
    process.exit(1)
  }

  let pluginPath: string
  try {
    pluginPath = pluginPathForGeneration(import.meta.url, detected.generation)
  } catch (err) {
    if (err instanceof MissingV2PluginError) {
      console.error(`OpenCode V2 plugin bundle is missing: ${err.expectedPath}`)
      console.error("Reinstall Meridian, then re-run meridian setup --v2.")
      process.exit(1)
    }
    throw err
  }

  let result
  try {
    result = runSetup(pluginPath, undefined, detected.generation)
  } catch (err) {
    if (err instanceof UnparseableConfigError) {
      console.error(`\x1b[31m✗ Could not parse ${err.configPath}\x1b[0m`)
      console.error("  Your config was left untouched. Fix the syntax error, then re-run")
      console.error(`  'meridian setup' — or add this plugin manually:`)
      console.error(`    "plugin": ["${pluginPath}"]`)
      process.exit(1)
    }
    if (err instanceof DuplicateMeridianConfigError) {
      console.error("\x1b[31m✗ Meridian is already present in the other OpenCode config file\x1b[0m")
      console.error(`  OpenCode loads both ${err.configPath} and ${err.siblingPath}.`)
      console.error(`  Remove the Meridian entry from ${err.siblingPath}, then re-run 'meridian setup'.`)
      console.error("  Both files were left untouched.")
      process.exit(1)
    }
    throw err
  }

  const generationLabel = detected.generation === "v2" ? "OpenCode V2" : "OpenCode V1"
  if (result.alreadyConfigured) {
    console.log(`\x1b[32m✓ Meridian plugin already configured for ${generationLabel}\x1b[0m`)
    console.log(`  ${result.configPath}`)
  } else {
    if (result.removedStale.length > 0) {
      console.log(`  Removed ${result.removedStale.length} stale plugin entr${result.removedStale.length === 1 ? "y" : "ies"}`)
    }
    console.log(`\x1b[32m✓ Meridian plugin configured for ${generationLabel}\x1b[0m`)
    console.log(`  Config: ${result.configPath}`)
    console.log(`  Plugin: ${result.pluginPath}`)
    if (!result.created) {
      console.log(`\nRestart OpenCode for the plugin to take effect.`)
    }
  }
  process.exit(0)
}

if (args[0] === "chatgpt-migrate") {
  const { runMigrateCli } = await import("../src/proxy/chatgpt/migrate/cli")
  process.exit(await runMigrateCli(args.slice(1)))
}

if (args[0] === "instance-import") {
  const { runInstanceImportCli } = await import("../src/proxy/instanceImport/cli")
  process.exit(await runInstanceImportCli(args.slice(1)))
}

if (args[0] === "refresh-token") {
  const { refreshOAuthToken } = await import("../src/proxy/tokenRefresh")
  const success = await refreshOAuthToken()
  if (success) {
    console.log("Token refreshed successfully")
    process.exit(0)
  } else {
    console.error("Token refresh failed. If the problem persists, run: claude login")
    process.exit(1)
  }
}

if (args[0] === "test-error-report") {
  const { installErrorReporter } = await import("../src/errorReporting")
  if (!installErrorReporter({ version })) {
    console.error("Error reporting is off. Set MERIDIAN_ERROR_REPORTING_DSN, or errorReportingDsn in settings.json.")
    process.exit(1)
  }
  console.error("Crashing on purpose with a test error; the configured collector receives it within seconds.")
  // Thrown at top level rather than from a timer held open by a pending
  // top-level await: Bun does not exit on an uncaught timer exception while a
  // top-level await is outstanding, so that form would hang instead of crash.
  throw new Error("Meridian error-reporting test (meridian test-error-report)")
}

const exec = promisify(execCallback)
const execFile = promisify(execFileCallback)

// Process error handlers (SDK subprocess crash recovery, socket EPIPE, etc.)
// are installed by startProxyServer when `installProcessErrorHandlers: true`
// is passed below. Library consumers can either pass the same flag or call
// `installProxyProcessErrorHandlers()` directly.

const port = parseInt(process.env.MERIDIAN_PORT ?? process.env.CLAUDE_PROXY_PORT ?? "3456", 10)
const host = process.env.MERIDIAN_HOST ?? process.env.CLAUDE_PROXY_HOST ?? "127.0.0.1"
const idleTimeoutSeconds = parseInt(process.env.MERIDIAN_IDLE_TIMEOUT_SECONDS ?? process.env.CLAUDE_PROXY_IDLE_TIMEOUT_SECONDS ?? "120", 10)
const pluginDir = process.env.MERIDIAN_PLUGIN_DIR
const pluginConfigPath = process.env.MERIDIAN_PLUGIN_CONFIG

/**
 * Print the dashboard for the instance on `host:port`, if that is what is
 * there. Returns the probe result so each caller can decide what a
 * non-Meridian answer means — a bad `status` invocation, or a genuine
 * port conflict.
 */
async function printRunningInstance() {
  const { probeMeridian } = await import("../src/proxy/statusProbe")
  const result = await probeMeridian(host, port, { apiKey: process.env.MERIDIAN_API_KEY })
  if (result.kind === "meridian") {
    const { renderCliDashboard } = await import("../src/telemetry/cliDashboard")
    process.stdout.write(
      renderCliDashboard({ host, port, ...result.snapshot }, { color: process.stdout.isTTY === true }),
    )
  }
  return result
}

if (args[0] === "status") {
  const result = await printRunningInstance()
  if (result.kind === "meridian") process.exit(0)
  const { formatStatusMessage } = await import("../src/proxy/statusProbe")
  console.error(formatStatusMessage(result, host, port))
  process.exit(1)
}

// Load profile configuration:
//   1. MERIDIAN_PROFILES env var (JSON array) — takes precedence
//   2. ~/.config/meridian/profiles.json — written by `meridian profile add`
// fs/path/os imports removed — profile discovery now handled by the server

// Profile config: only set from MERIDIAN_PROFILES env var.
// When undefined, the server auto-discovers from ~/.config/meridian/profiles.json
// on each request (so `meridian profile add` works without restart).
import type { ProfileConfig } from "../src/proxy/profiles"
let profiles: ProfileConfig[] | undefined
let defaultProfile: string | undefined
try {
  const raw = process.env.MERIDIAN_PROFILES
  if (raw) {
    profiles = JSON.parse(raw)
    defaultProfile = process.env.MERIDIAN_DEFAULT_PROFILE || undefined
  }
  // No else — let the server auto-discover from disk
} catch (e) {
  console.error(`[meridian] Failed to parse MERIDIAN_PROFILES: ${e instanceof Error ? e.message : e}`)
}

/**
 * Run the CLI default action (start the proxy server).
 *
 * @param start  Server bootstrap (overridable for tests).
 * @param runAuthCheck  Pre-flight `claude auth status` runner. Default
 *   resolves the bundled/platform-package binary via
 *   `resolveClaudeExecutableAsync` and runs `<resolved> auth status` via
 *   `execFile` — does NOT depend on `claude` being on PATH (#478). Tests
 *   override this to simulate ENOENT / non-zero exit / malformed JSON.
 */
export async function runCli(
  start = startProxyServer,
  runAuthCheck: () => Promise<{ readonly stdout: string; readonly stderr?: string; readonly status?: number }> = async () => {
    const claudePath = await resolveClaudeExecutableAsync()
    try {
      return await execFile(claudePath, ["auth", "status"], { timeout: 5000 })
    } catch (err) {
      if (err instanceof Error && "code" in err && err.code === 1
        && !("killed" in err && err.killed === true)
        && !("signal" in err && err.signal != null)
        && "stdout" in err && typeof err.stdout === "string"
        && "stderr" in err && typeof err.stderr === "string") {
        return { status: 1, stdout: err.stdout, stderr: err.stderr }
      }
      throw err
    }
  }
) {
  // First, so a failure anywhere in startup is reported too. Off unless an
  // error-reporting DSN is configured; see src/errorReporting/index.ts.
  const { installErrorReporter } = await import("../src/errorReporting")
  installErrorReporter({ version })

  if (process.env.MERIDIAN_BACKEND !== "antigravity") {
    // Plugin check — warn if OpenCode config exists but meridian plugin is missing
    try {
      const { findOpencodeConfigPath, checkPluginConfigured, findPluginPath } = await import("../src/proxy/setup")
      const configPath = findOpencodeConfigPath()
      const { existsSync } = await import("fs")
      if (existsSync(configPath) && !checkPluginConfigured(configPath)) {
        const pluginPath = findPluginPath(import.meta.url)
        console.error("\x1b[33m⚠ Meridian plugin not found in OpenCode config.\x1b[0m")
        console.error("  Session tracking and subagent model selection won\'t work.")
        console.error(`  Fix: meridian setup`)
        console.error("")
      }
    } catch { /* non-fatal */ }

    // Pi check — warn if Pi is installed but the Meridian extension is missing or stale
    try {
      const { findPluginRoot, piStartupWarning } = await import("../src/proxy/piSetup")
      const warning = piStartupWarning(findPluginRoot(import.meta.url))
      if (warning) {
        const [headline, ...details] = warning
        console.error(`\x1b[33m${headline}\x1b[0m`)
        for (const line of details) console.error(line)
        console.error("")
      }
    } catch { /* non-fatal */ }

    // Enable disk auto-discovery when no MERIDIAN_PROFILES env var is set.
    // This lets `meridian profile add` work without restarting the server.
    if (!profiles) {
      const { enableDiskProfileDiscovery } = await import("../src/proxy/profiles")
      enableDiskProfileDiscovery()
    }

    // Pre-flight auth check — runs the resolved Claude binary's auth-status
    // subcommand. Independent of whether `claude` is on PATH (#478).
    const { usesDefaultAuthContext } = await import("../src/proxy/profiles")
    if (usesDefaultAuthContext(profiles, defaultProfile)) {
      const unverifiedWarning = "\x1b[33m⚠ Could not verify Claude auth status. If requests fail, run: claude login\x1b[0m"
      try {
        const { status = 0, stdout, stderr = "" } = await runAuthCheck()
        const auth = readClaudeAuthStatus(status, stdout, stderr)
        if (auth.kind === "unverified") {
          console.error(unverifiedWarning)
        } else if (!auth.status.loggedIn) {
          console.error("\x1b[33m⚠ Not logged in to Claude.\x1b[0m Run: claude login, or sign in from the Profiles page (/profiles).")
        } else if (auth.status.subscriptionType !== "max") {
          console.error(`\x1b[33m⚠ Claude subscription: ${auth.status.subscriptionType || "unknown"} (Max recommended)\x1b[0m`)
        }
      } catch {
        console.error(unverifiedWarning)
      }
    }
  }

  const { enableOrganizationLookup } = await import("../src/proxy/organizationName")
  enableOrganizationLookup()

  const proxy = await start({ port, host, idleTimeoutSeconds, pluginDir, pluginConfigPath, profiles, defaultProfile, version, installProcessErrorHandlers: true })

  // Handle EADDRINUSE — preserve CLI behavior of exiting on port conflict
  proxy.server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      process.exit(1)
    }
  })

  // Graceful shutdown: close() itself drains in-flight requests (bounded by
  // MERIDIAN_SHUTDOWN_GRACE_MS) before releasing the port — see close() in
  // startProxyServer. This handler just owns the process-exit decision, since
  // only the CLI (not a library consumer embedding startProxyServer) should
  // ever call process.exit() on a signal.
  let shuttingDown = false
  const handleShutdownSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      // Second signal = force. The drain window is up to 30s and a wedged
      // stream can hold it open for all of it; swallowing every later signal
      // made the process unkillable by Ctrl-C or a supervisor's retry, short
      // of SIGKILL. First signal drains, second one gives up.
      console.log(`\n[meridian] Received ${signal} again, exiting immediately.`)
      process.exit(130)
    }
    shuttingDown = true
    console.log(`\n[meridian] Received ${signal}, shutting down gracefully...`)
    proxy.close()
      .then(() => process.exit(0))
      .catch((err) => {
        console.error(`[meridian] Error during shutdown: ${err instanceof Error ? err.message : err}`)
        process.exit(1)
      })
  }
  process.on("SIGTERM", handleShutdownSignal)
  process.on("SIGINT", handleShutdownSignal)
}

if (import.meta.main) {
  // Ask before starting, because the answer changes what "port in use" means.
  // The port that Meridian wants is usually held by Meridian, and being told
  // so is not an error — it is the question `meridian status` answers, asked
  // by accident. Checking here rather than from the EADDRINUSE handler keeps
  // the dashboard as the whole output: by the time a bind fails, the
  // pre-flight auth check and the plugin loader have already printed.
  // Under systemd socket activation the port is intentionally held by the
  // .socket unit's inherited fd — the proxy adopts it instead of binding, so
  // the availability probe is meaningless (and self-deadlocking: probing the
  // port is what triggers the activation in the first place). Skip it.
  const { socketActivationFd } = await import("../src/proxy/socketActivation")
  const { isPortAvailable } = await import("../src/proxy/statusProbe")
  if (socketActivationFd() === undefined && !(await isPortAvailable(host, port))) {
    const result = await printRunningInstance()
    if (result.kind === "meridian") process.exit(0)
    const { formatConflictMessage } = await import("../src/proxy/statusProbe")
    console.error(formatConflictMessage(result, host, port))
    process.exit(1)
  }
  await runCli()
}

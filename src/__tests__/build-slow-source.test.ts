import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

// The scoped Git executable uses a POSIX shebang, like the source-recovery probes.
test.skipIf(process.platform === "win32")("a slow source snapshot still certifies the complete dirty tree", () => {
  const git = Bun.which("git")
  if (!git) throw new Error("Git is required for the source build fixture")
  const originalPath = process.env.PATH ?? ""
  const scratch = mkdtempSync(join(tmpdir(), "meridian-build-slow-source-"))
  const root = join(scratch, "source")
  const bin = join(scratch, "bin")
  const witnessed = join(scratch, "completed-status")
  const preflightDelayStarted = join(scratch, "preflight-delay-started")
  const env = {
    ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  }
  try {
    mkdirSync(root)
    mkdirSync(bin)
    writeFileSync(join(root, "package.json"), '{"version":"1.2.3"}')
    writeFileSync(join(root, ".gitignore"), "dist/\n")
    writeFileSync(join(root, "input.ts"), "export const version = 1\n")
    for (const args of [["init", "-b", "main"], ["add", "."], ["commit", "-m", "fixture"]]) {
      const result = spawnSync(git, ["-C", root, ...args], { env, encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" })
      if (result.error || result.status !== 0) throw new Error(`Fixture Git failed: ${result.stderr}`, { cause: result.error })
    }
    writeFileSync(join(root, "input.ts"), "export const version = 2\n")
    // Delay delivery only after Git exits, so a deadline can kill the wrapper without orphaning Git.
    writeFileSync(join(bin, "git"), `#!${process.execPath}
import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const result = spawnSync(${JSON.stringify(git)}, args, { env: { ...process.env, PATH: ${JSON.stringify(originalPath)} }, encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" });
if (result.error) throw result.error;
if (args[0] === "-C" && args[1] === ${JSON.stringify(root)} && args[2] === "status" && result.status === 0) {
  if (process.env.MERIDIAN_TEST_SOURCE_PHASE === "interrupted") process.kill(process.pid, "SIGKILL");
  if (process.env.MERIDIAN_TEST_SOURCE_PHASE === "preflight") writeFileSync(${JSON.stringify(preflightDelayStarted)}, "");
  await new Promise(resolve => setTimeout(resolve, 2250));
  appendFileSync(${JSON.stringify(witnessed)}, process.env.MERIDIAN_TEST_SOURCE_PHASE + "\\n");
}
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.status ?? 1;
`, { mode: 0o755 })
    const source = resolve(process.env.E2E_BUILD_SOURCE_ROOT ?? ".")
    const moduleURL = (file: string) => JSON.stringify(pathToFileURL(join(source, file)).href)
    const result = spawnSync(process.execPath, ["-e", `
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canCertifyBuild } from ${moduleURL("scripts/build.ts")};
import { certifyBuild, readCertifiedBuild } from ${moduleURL("src/proxy/buildArtifacts.ts")};
import { snapshotSource, BuildProvenanceError } from ${moduleURL("src/proxy/buildSnapshot.ts")};
const root = ${JSON.stringify(root)};
const baseline = snapshotSource(root);
process.env.PATH = ${JSON.stringify(bin + delimiter + originalPath)};
process.env.MERIDIAN_TEST_SOURCE_PHASE = "preflight";
if (!canCertifyBuild(root)) {
  if (!existsSync(${JSON.stringify(preflightDelayStarted)})) throw new Error("Fixture Git did not reach the preflight delay");
  if (existsSync(${JSON.stringify(witnessed)})) throw new Error("Git status finished but preflight still rejected the checkout");
  throw new Error("Slow Git status treated a checkout as an archive");
}
process.env.MERIDIAN_TEST_SOURCE_PHASE = "before-build";
const certified = certifyBuild(root, () => {
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist/server.js"), "export const built = true\\n");
  process.env.MERIDIAN_TEST_SOURCE_PHASE = "after-build";
});
process.env.MERIDIAN_TEST_SOURCE_PHASE = "interrupted";
let interruption;
try { canCertifyBuild(root); }
catch (error) { if (!(error instanceof BuildProvenanceError)) throw error; interruption = error.reason; }
const verified = readCertifiedBuild(root);
console.log(JSON.stringify({ sameSource: certified.build.sourceHash === baseline.sourceHash && certified.build.sha === baseline.sha,
  counter: verified.build.counter, certification: verified.build.certification, dirty: verified.build.dirty,
  completed: readFileSync(${JSON.stringify(witnessed)}, "utf8").trim().split("\\n"), interruption }));
`], { env, encoding: "utf8", timeout: 15000, killSignal: "SIGKILL" })
    if (result.error || result.status !== 0) throw new Error(`Slow source probe failed: ${result.stderr}`, { cause: result.error })
    expect(JSON.parse(result.stdout)).toEqual({ sameSource: true, counter: 1, certification: "verified", dirty: true,
      completed: ["preflight", "before-build", "after-build"], interruption: "git-interrupted" })
  } finally { rmSync(scratch, { recursive: true, force: true }) }
}, 20000)

// Shared by the install tests: the app packaged once per test file into a
// throwaway folder, an install's own throwaway places (Applications, the
// command's folder, the data folder), and a stand-in for Claude Code's claude
// command. Nothing here touches the real /Applications, ~/.local/bin, Claude
// Code's settings or your real tasks, and no real agent is started.

import assert from "node:assert/strict";
import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, type TestContext } from "node:test";
import { APP_ID, APP_NAME } from "../src/name.ts";
import { appParts, type AppParts } from "../src/install/places.ts";
import { childEnv, SCRATCH_PREFIX, scratchFolder } from "./helpers/scratch.ts";

export const ROOT = join(import.meta.dirname, "..");

/**
 * The stamp a build from this folder must carry (scripts/stamp.ts). From a
 * git checkout, the owner's or a stranger's clone: its own commit, read here from
 * git, marked +changes or not. From a copy with no repo of its own, such as
 * the public copy: "unknown" (Batch 16, item 6).
 */
export const BUILT_FROM: RegExp = existsSync(join(ROOT, ".git"))
  ? new RegExp(`^${spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim().slice(0, 7) || "no commit read"}[0-9a-f]*(\\+changes)?$`)
  : /^unknown$/;

/** Read an Info.plist. */
export function plist(file: string): Record<string, any> {
  const ran = spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" });
  if (ran.status !== 0) throw new Error(`plutil couldn't read ${file}: ${ran.stderr}`);
  return JSON.parse(ran.stdout);
}

/**
 * The ID a test's copy of the app runs under. macOS keeps an app's own files
 * (its preferences, its saved windows) by its ID, so a launched test copy
 * under the real ID would share them with the installed app. Each copy
 * gets its own ID under this one, so test files running at the same time
 * never remove each other's while an app still runs.
 */
export const TEST_APP_ID = `${APP_ID}.test`;

/** The test IDs this test file gave out, removed after its last test. */
const testIds: string[] = [];

/**
 * Give an app copy a test ID and sign it again (ad hoc, as packaging
 * does), before a test launches it. Never used on the copy a test checks
 * the real ID on.
 */
export function asTestApp(app: AppParts): AppParts {
  const id = `${TEST_APP_ID}.${process.pid}-${testIds.length + 1}`;
  testIds.push(id);
  const relabel = spawnSync("/usr/bin/plutil", ["-replace", "CFBundleIdentifier", "-string", id, app.infoPlist], { encoding: "utf8" });
  if (relabel.status !== 0) throw new Error(`Couldn't relabel ${app.app}: ${relabel.stderr}`);
  const signed = spawnSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app.app], { encoding: "utf8" });
  if (signed.status !== 0) throw new Error(`Couldn't sign ${app.app} again: ${signed.stderr}`);
  assert.equal(plist(app.infoPlist).CFBundleIdentifier, id, "the copy a test launches carries a test ID");
  return app;
}

/**
 * Remove what macOS kept for this file's test IDs, and check nothing is
 * left. Only ever a test ID: the real one is the installed app's. Emptied, a domain's
 * file stays behind, so it goes too.
 */
function forgetTestApps(): void {
  const library = join(homedir(), "Library");
  for (const id of testIds) {
    assert.ok(id.startsWith(`${TEST_APP_ID}.`));
    spawnSync("/usr/bin/defaults", ["delete", id], { encoding: "utf8" });
    rmSync(join(library, "Preferences", `${id}.plist`), { force: true });
    rmSync(join(library, "Saved Application State", `${id}.savedState`), { recursive: true, force: true });
    const left = spawnSync("/usr/bin/defaults", ["read", id], { encoding: "utf8" });
    assert.notEqual(left.status, 0, `macOS still has preferences for ${id}`);
  }
}

/**
 * Package the app with scripts/package.mjs into a throwaway folder, now (it
 * takes about a second), and remove it after this file's last test, with
 * whatever macOS kept for a test copy that was launched (asTestApp). ./check
 * has built dist/ first. It is the test copy (--test-build), which takes the
 * settings installPlaces points it with; the app people install takes none
 * (tests/shipped-app.test.ts).
 */
export function packageForThisFile(): AppParts {
  const out = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  after(() => rmSync(out, { recursive: true, force: true }));
  after(forgetTestApps);
  const ran = spawnSync(process.execPath, [join(ROOT, "scripts", "package.mjs"), "--test-build", "--out", out], { encoding: "utf8", timeout: 120_000 });
  if (ran.status !== 0) throw new Error(`Packaging failed: ${ran.stderr}${ran.stdout}`);
  return appParts(join(out, `${APP_NAME}.app`));
}

/** A copy of an app to spoil, made in a moment (a copy-on-write clone), removed after the test. */
export function cloneApp(t: TestContext, app: AppParts): AppParts {
  const copy = join(scratchFolder(t), `${APP_NAME}.app`);
  const ran = spawnSync("/bin/cp", ["-c", "-R", app.app, copy], { encoding: "utf8" });
  if (ran.status !== 0) throw new Error(`Couldn't copy the app: ${ran.stderr}`);
  return appParts(copy);
}

/** An install's throwaway places, and the environment that points setup, doctor and the command at them. */
export interface Places {
  /** Stands in for /Applications. */
  apps: string;
  /** Stands in for ~/.local/bin. */
  bin: string;
  data: string;
  /** The stand-in claude command. */
  claude: string;
  /** The app as setup installs it there. */
  installed: AppParts;
  /** The command's link. */
  link: string;
  env: NodeJS.ProcessEnv;
  /** What the stand-in claude was asked, one list of arguments per call. */
  calls(): string[][];
  /** What the stand-in claude has registered: name to { scope, config }. */
  registered(): Record<string, { scope: string; config: any }>;
}

export function installPlaces(t: TestContext): Places {
  const root = scratchFolder(t);
  const apps = join(root, "Applications");
  const bin = join(root, "bin");
  const data = join(root, "data");
  mkdirSync(apps);
  const claude = join(root, "claude");
  const callsFile = join(root, "claude-calls.jsonl");
  const serversFile = join(root, "claude-servers.json");
  writeFileSync(claude, standInClaude(callsFile, serversFile));
  chmodSync(claude, 0o755);
  return {
    apps,
    bin,
    data,
    claude,
    installed: appParts(join(apps, `${APP_NAME}.app`)),
    link: join(bin, "tasks"),
    // Only macOS's own folders and the command's folder on the PATH: no Node, no Homebrew.
    env: { ...childEnv(data), TASKS_APPS_DIR: apps, TASKS_BIN_DIR: bin, TASKS_CLAUDE: claude, PATH: `/usr/bin:/bin:${bin}` },
    calls: () =>
      existsSync(callsFile)
        ? readFileSync(callsFile, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [],
    registered: () => (existsSync(serversFile) ? JSON.parse(readFileSync(serversFile, "utf8")) : {}),
  };
}

/** Run a program with the install's environment (and `extra`). */
export function runWith(places: Places, program: string, args: string[] = [], extra: NodeJS.ProcessEnv = {}): SpawnSyncReturns<string> {
  const ran = spawnSync(program, args, { env: { ...places.env, ...extra }, encoding: "utf8", timeout: 120_000 });
  if (ran.error) throw ran.error;
  return ran;
}

/** The same, without blocking this test's own program while it runs (so the test can see an app it started close). */
export function runWithAsync(places: Places, program: string, args: string[] = []): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: places.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

/** Install with the setup inside `app` (as packaged), and check it worked. */
export function installFrom(app: AppParts) {
  return (places: Places) => {
    const ran = runWith(places, app.setup);
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.stderr, "");
    return ran;
  };
}

/** Run `tasks doctor` (through the link unless `through` says), and give back each part's line by its label. */
export function doctor(places: Places, through = places.link) {
  const ran = runWith(places, through, ["doctor"]);
  const lines = ran.stdout.split("\n");
  const part = (label: string) => lines.find((line) => line.startsWith(`${label}: `)) ?? "";
  return { code: ran.status, out: ran.stdout, err: ran.stderr, app: part("The app"), tasks: part("Your tasks"), connector: part("The connector"), command: part("The command"), reminders: part("Reminders") };
}

/**
 * A stand-in for Claude Code's claude command: it records each call, and
 * keeps registered connectors in a file of its own, answering `mcp add-json`,
 * `mcp remove` and `mcp get` the way the real one does (checked against
 * Claude Code 2.1 with a throwaway config). It runs on the Node that runs the
 * tests, named by its full path, so it works with a bare PATH.
 */
function standInClaude(callsFile: string, serversFile: string): string {
  return `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify(args) + "\\n");
const file = ${JSON.stringify(serversFile)};
const servers = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const save = () => fs.writeFileSync(file, JSON.stringify(servers));
let scope = "local";
const words = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--scope" || args[i] === "-s") scope = args[++i];
  else words.push(args[i]);
}
const [mcp, what, name, json] = words;
const fail = (text) => { process.stderr.write(text + "\\n"); process.exit(1); };
if (mcp !== "mcp") fail("The stand-in only knows mcp.");
if (what === "add-json") {
  if (servers[name]) fail("MCP server " + name + " already exists in " + scope + " config");
  servers[name] = { scope, config: JSON.parse(json) };
  save();
  console.log("Added stdio MCP server " + name + " to " + scope + " config");
} else if (what === "remove") {
  if (!servers[name] || servers[name].scope !== scope) fail('No MCP server named "' + name + '" in ' + scope + " scope");
  delete servers[name];
  save();
  console.log("Removed MCP server " + name + " from " + scope + " config");
} else if (what === "get") {
  const s = servers[name];
  if (!s) fail('No MCP server named "' + name + '".');
  console.log(name + ":");
  console.log("  Scope: " + (s.scope === "user" ? "User config (available in all your projects)" : s.scope));
  console.log("  Type: " + s.config.type);
  console.log("  Command: " + s.config.command);
  console.log("  Args: " + s.config.args.join(" "));
  console.log("  Environment:");
  for (const [k, v] of Object.entries(s.config.env || {})) console.log("    " + k + "=" + v);
} else {
  fail("The stand-in doesn't know mcp " + what + ".");
}
`;
}

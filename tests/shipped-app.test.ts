// The app people install takes none of the settings tests and trial runs use
// (security review, W-10): whatever starts it can't choose which claude it
// runs or where its tasks are through them. Where ignoring one would act on
// the real thing, setup, the tasks command, the connector and the window stop
// instead.
// The repo's own build and the test copy still take every one.
//
// How this stays safe: the shipped app's window is never opened (it would
// take the screen): its main program runs on Node, with a stand-in for
// Electron that opens nothing. Its setup runs only with NODE_TEST_CONTEXT set, so a
// broken check ends in a refusal and never at the real /Applications, and its
// command and connector run only with a throwaway home folder. The setting for
// the helper app is tried in tests/shipped-settings.test.ts, where the runner's mark
// always stays on.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build } from "esbuild";
import { PlaceError, appParts, mayStopScheduler, refuseTestCopy, type AppParts } from "../src/install/places.ts";
import { rexPlaces } from "../src/launch/setup.ts";
import { writeStartFile } from "../src/launch/startfile.ts";
import { APP_ID, APP_NAME } from "../src/name.ts";
import { TEST_ONLY } from "../src/test-settings.ts";
import { childEnv, SCRATCH_PREFIX, scratchFolder } from "./helpers/scratch.ts";
import { packageForThisFile, plist, ROOT } from "./install-helpers.ts";

/** Every test setting's name. tests/shipped-settings.test.ts has the list written out. */
const NAMES: string[] = Object.values(TEST_ONLY).sort();

const testCopy = packageForThisFile();
/** The app people install, made as the README and the download make it: no flag but the commit. */
const shipped = ((): AppParts => {
  const out = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  after(() => rmSync(out, { recursive: true, force: true }));
  const ran = spawnSync(process.execPath, [join(ROOT, "scripts", "package.mjs"), "--commit", "abc1234", "--out", out], { encoding: "utf8", timeout: 120_000 });
  if (ran.status !== 0) throw new Error(`Packaging failed: ${ran.stderr}${ran.stdout}`);
  return appParts(join(out, `${APP_NAME}.app`));
})();

const own = (app: AppParts) => join(app.app, "Contents", "Resources", "app");
/** The built files of an app, or of dist/, that name a test setting, with the names. */
function namedIn(folder: string): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => /\.(c?js|html|css|json)$|bin\//.test(f)).sort()) {
    const text = readFileSync(join(folder, file), "utf8");
    const names = NAMES.filter((name) => text.includes(name));
    if (names.length > 0) found[file] = names;
  }
  return found;
}

/** A throwaway home folder, and an environment for a shipped program: no test runner's mark, and none of the settings. */
function home(t: test.TestContext) {
  const folder = scratchFolder(t);
  const env: NodeJS.ProcessEnv = { ...childEnv(folder), HOME: folder, PATH: "/usr/bin:/bin" };
  for (const name of ["NODE_TEST_CONTEXT", ...NAMES]) delete env[name];
  // The real folder follows HOME: checked on the app's own program before anything else runs on it.
  const asked = spawnSync(shipped.binary, ["-e", 'process.stdout.write(require("node:os").homedir())'], { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 30_000 });
  assert.equal(asked.stdout, folder, "the app's home folder is the throwaway one");
  return { folder, env, data: join(folder, "Library", "Application Support", APP_ID) };
}

const run = (program: string, args: string[], env: NodeJS.ProcessEnv, input = "") => {
  const ran = spawnSync(program, args, { env, input, encoding: "utf8", timeout: 60_000 });
  if (ran.error) throw ran.error;
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
};

const refusal = (...names: string[]) =>
  `This Brega doesn't take ${names.join(" or ")}, which ${names.length === 1 ? "is" : "are"} only for its own tests. Nothing was changed. Unset ${names.length === 1 ? "it" : "them"}, then try again.`;
const UNDER_TEST = "This Brega takes no test settings, so it does nothing under a test runner (NODE_TEST_CONTEXT is set).";

test("the app people install names no test setting in any of its files, but the ones it stops at", () => {
  assert.deepEqual(namedIn(own(shipped)), {
    "dist/cli.cjs": ["TASKS_DATA_DIR"],
    "dist/connector.cjs": ["TASKS_DATA_DIR"],
    "dist/main.cjs": ["TASKS_DATA_DIR"],
    "dist/pane.cjs": ["TASKS_DATA_DIR"],
    "dist/setup.cjs": ["TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE", "TASKS_DATA_DIR"],
  });
  // The build the tests run, in dist/ at the same time, names them all: what is in dist/ doesn't matter.
  for (const folder of [own(testCopy), ROOT]) assert.deepEqual(namedIn(join(folder, "dist"))["main.cjs"], NAMES);
});

test("only the copy made for tests is marked TestBuild", () => {
  assert.equal(plist(testCopy.infoPlist).TestBuild, true);
  assert.equal("TestBuild" in plist(shipped.infoPlist), false);
  assert.equal(plist(shipped.infoPlist).BuildCommit, "abc1234");
});

test("the installed tasks command keeps to the real folder: pointed at another it stops and touches neither, pointed at the real one it works", (t) => {
  const { env, data } = home(t);
  const other = join(scratchFolder(t), "other");
  for (const args of [["add", "Renew passports"], ["list"], ["handoffs-due"]]) {
    const ran = run(shipped.command, args, { ...env, TASKS_DATA_DIR: other });
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `${refusal("TASKS_DATA_DIR")}\n`], args[0]);
  }
  assert.equal(existsSync(other), false);
  assert.equal(existsSync(data), false);

  assert.deepEqual(run(shipped.command, ["add", "Renew passports"], env), { code: 0, out: "Added T-1: Renew passports\n", err: "" });
  assert.ok(existsSync(join(data, "tasks.db")));
  // As a session an earlier Brega started passes it.
  const same = run(shipped.command, ["add", "Call the plumber"], { ...env, TASKS_DATA_DIR: `${data}/` });
  assert.deepEqual(same, { code: 0, out: "Added T-2: Call the plumber\n", err: "" });
  // The heartbeat's half-hourly check answers as before.
  assert.deepEqual(run(shipped.command, ["handoffs-due"], env), { code: 1, out: "No hand-offs are due.\n", err: "" });
  // Every setting it ignores without a word.
  const ignored = Object.fromEntries(NAMES.filter((name) => name !== "TASKS_DATA_DIR").map((name) => [name, "/made-up"]));
  assert.equal(run(shipped.command, ["list", "--json"], { ...env, ...ignored }).err, "");

  // The test copy still goes where it is told.
  assert.equal(run(testCopy.command, ["add", "Renew passports"], { ...env, TASKS_DATA_DIR: other }).code, 0);
  assert.ok(existsSync(join(other, "tasks.db")));
});

test("the installed connector does the same", (t) => {
  const { env, data } = home(t);
  const other = join(scratchFolder(t), "other");
  const node = { ...env, ELECTRON_RUN_AS_NODE: "1" };
  const call =
    [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "stand-in client", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "add_task", arguments: { title: "Renew passports" } } },
    ]
      .map((message) => JSON.stringify(message))
      .join("\n") + "\n";
  const refused = run(shipped.binary, [shipped.connector], { ...node, TASKS_DATA_DIR: other }, call);
  assert.deepEqual([refused.code, refused.out, refused.err], [2, "", `brega connector: ${refusal("TASKS_DATA_DIR")}\n`]);
  assert.equal(existsSync(other), false);
  assert.equal(existsSync(data), false);
  for (const more of [{}, { TASKS_DATA_DIR: data }]) {
    const worked = run(shipped.binary, [shipped.connector], { ...node, ...more }, call);
    assert.equal(worked.code, 0, worked.err);
    assert.match(worked.out, /"isError":false/);
  }
});

test("under the test runner the installed command and connector refuse, whatever they are told, so a forgotten setting never reaches real tasks", (t) => {
  const { env, data } = home(t);
  const other = join(scratchFolder(t), "other");
  for (const more of [{}, { TASKS_DATA_DIR: other }, { TASKS_DATA_DIR: data }]) {
    const marked = { ...env, NODE_TEST_CONTEXT: "child", ...more };
    // Doctor and start-handoffs only here: with the check broken, the runner's mark still keeps them off the real app, Rex and Claude Code.
    for (const args of [["add", "Renew passports"], ["start-handoffs"], ["doctor"]]) {
      assert.deepEqual(run(shipped.command, args, marked), { code: 2, out: "", err: `${UNDER_TEST}\n` }, args[0]);
    }
    assert.deepEqual(run(shipped.binary, [shipped.connector], { ...marked, ELECTRON_RUN_AS_NODE: "1" }), { code: 2, out: "", err: `brega connector: ${UNDER_TEST}\n` });
  }
  assert.equal(existsSync(other), false);
  assert.equal(existsSync(data), false);
});

test("the installed setup and uninstall change nothing when told other places, and say which setting to unset", (t) => {
  const { folder, env } = home(t);
  const places = join(folder, "places");
  mkdirSync(places);
  // The runner's mark stays on for every run here: without this check they would refuse for that instead.
  const setup = (args: string[], more: NodeJS.ProcessEnv) => run(shipped.setup, args, { ...env, ...more, NODE_TEST_CONTEXT: "child" });
  for (const args of [[], ["--uninstall"]]) {
    for (const name of ["TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE"]) {
      assert.deepEqual(setup(args, { [name]: join(places, "made-up") }), { code: 2, out: "", err: `${refusal(name)}\n` });
    }
    const all = setup(args, { TASKS_APPS_DIR: places, TASKS_BIN_DIR: places, TASKS_CLAUDE: "/usr/bin/true", TASKS_DATA_DIR: places });
    assert.deepEqual(all, { code: 2, out: "", err: `${refusal("TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE")}\n` });
    assert.deepEqual(setup(args, {}), { code: 2, out: "", err: `${UNDER_TEST}\n` });
  }
  assert.deepEqual(readdirSync(places), []);
  assert.deepEqual(readdirSync(folder), ["places"]);
});

/**
 * Electron's stand-in for the shipped main program: it opens nothing, and
 * writes each call to the file CALLS names. It says another copy has the lock,
 * so a run that isn't stopped ends there, before any store or window.
 */
const ELECTRON_CALLS = `
const { appendFileSync } = require("node:fs");
const said = (name, answer) => (...args) => {
  appendFileSync(process.env.CALLS, JSON.stringify([name, ...args]) + "\\n");
  return answer?.(...args);
};
const app = { requestSingleInstanceLock: said("lock", () => false), exit: said("exit", (code) => process.exit(code)) };
const any = (of, known = {}) => new Proxy(known, { get: (has, name) => has[name] ?? said(of + "." + String(name)) });
module.exports = { app: any("app", app), BrowserWindow: any("BrowserWindow"), dialog: any("dialog"), session: any("session") };
`;

test("the installed window told to use another data folder stops with one line, before its lock, its window or any file; told the real one, it opens as usual", (t) => {
  const { folder, env, data } = home(t);
  const other = join(scratchFolder(t), "other");
  // The shipped main program itself, copied out of the app, on Node: Electron never runs here.
  const at = scratchFolder(t);
  copyFileSync(join(own(shipped), "dist", "main.cjs"), join(at, "main.cjs"));
  mkdirSync(join(at, "node_modules", "electron"), { recursive: true });
  writeFileSync(join(at, "node_modules", "electron", "index.js"), ELECTRON_CALLS);
  const calls = join(at, "calls");
  const opened = (more: NodeJS.ProcessEnv) => {
    writeFileSync(calls, "");
    const ran = run(process.execPath, [join(at, "main.cjs")], { ...env, CALLS: calls, ...more });
    return { ...ran, calls: readFileSync(calls, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
  };

  // The way a trial run was once started, hidden or not: Electron is asked for nothing.
  for (const more of [{}, { TASKS_HIDDEN: "1" }]) {
    assert.deepEqual(opened({ TASKS_DATA_DIR: other, ...more }), { code: 2, out: "", err: `${refusal("TASKS_DATA_DIR")}\n`, calls: [] });
  }
  assert.deepEqual(opened({ NODE_TEST_CONTEXT: "child", TASKS_DATA_DIR: other }), { code: 2, out: "", err: `${UNDER_TEST}\n`, calls: [] });
  assert.equal(existsSync(other), false);

  // With no setting, with the real folder named, and with every other setting, which it ignores: on to the lock, not hidden.
  const usual = { code: 0, out: "", err: "", calls: [["app.setName", APP_NAME], ["app.setPath", "userData", join(data, "app")], ["lock", { hidden: false }], ["exit", 0]] };
  const ignored = Object.fromEntries(NAMES.filter((name) => name !== "TASKS_DATA_DIR").map((name) => [name, "1"]));
  for (const more of [{}, { TASKS_DATA_DIR: "" }, { TASKS_DATA_DIR: data }, { TASKS_DATA_DIR: `${data}/` }, ignored]) assert.deepEqual(opened(more), usual);
  assert.deepEqual(readdirSync(folder), [], "nothing is made in the home folder");
});

test("a copy made for tests won't install or remove anything at a real place: every one of its places must be named", () => {
  const all = { TASKS_APPS_DIR: "/made-up", TASKS_BIN_DIR: "/made-up", TASKS_CLAUDE: "/made-up", TASKS_DATA_DIR: "/made-up" };
  // Only the check is called, never setup: a broken one can't reach a real place.
  refuseTestCopy(all, false);
  for (const name of Object.keys(all)) {
    const says = `This copy of Brega is only for its own tests. Nothing was changed. A test must set ${name} to a throwaway folder or a stand-in. Make one to install with: node scripts/package.mjs`;
    const refused = (e: unknown) => e instanceof PlaceError && e.message === says;
    assert.throws(() => refuseTestCopy({ ...all, [name]: undefined }, false), refused, `${name} left out`);
    assert.throws(() => refuseTestCopy({ ...all, [name]: "" }, false), refused, `${name} empty`);
  }
  assert.throws(() => refuseTestCopy({}, false), PlaceError);
});

test("a copy made for tests leaves the Mac's own scheduler alone when it is uninstalled outside the test runner: no setting moves that", () => {
  const all = { TASKS_APPS_DIR: "/made-up", TASKS_BIN_DIR: "/made-up", TASKS_CLAUDE: "/made-up", TASKS_DATA_DIR: "/made-up", TASKS_LAUNCHCTL: "/made-up" };
  assert.equal(mayStopScheduler(all, false), false);
  assert.equal(mayStopScheduler(all, true), true);
});

test("a session the installed app starts is given no data folder, and one left in Rex's environment is taken out", (t) => {
  const { folder, env } = home(t);
  const claude = join(folder, "claude");
  writeFileSync(claude, '#!/bin/sh\necho "told: ${TASKS_DATA_DIR-nothing}"\n');
  chmodSync(claude, 0o755);
  const told = (app: AppParts) => {
    const data = join(folder, "data");
    const file = writeStartFile({ session: 1, token: "made-up", dataFolder: data, claude, args: [] });
    return run(app.binary, [join(own(app), "dist", "pane.cjs"), file], { ...env, ELECTRON_RUN_AS_NODE: "1", TASKS_DATA_DIR: "/made-up/left-over" }).out;
  };
  assert.match(told(shipped), /^told: nothing$/m);
  assert.match(told(testCopy), new RegExp(`^told: ${folder}/data$`, "m"));
});

/** What each place in the code that reads a setting answers, as JSON. Every one only looks: nothing is started. */
const PROBE = `
import { EventEmitter } from "node:events";
import { app } from "electron";
import { claudeCommand, launchSetup, openCommand, rexCommand, startNeeds } from "@/launch/setup.ts";
import { claudeCommand as setupsClaude, commandLink, installedApp } from "@/install/places.ts";
import { agentsFolder } from "@/launch/agents.ts";
import { connectorConfig } from "@/launch/message.ts";
import { ownPlaces } from "@/launch/own-scheduler.ts";
import { ownFile } from "@/launch/scheduler.ts";
import { dataFolder } from "@/store/index.ts";
import { isHidden } from "@/main/quiet.ts";
import { installShortcut, PRESS_EVENT } from "@/main/shortcut.ts";
import { linkPlaces } from "@/main/links.ts";
import { macRegion, windowClock } from "@/main/ipc.ts";
import { giveUpUnderTest } from "@/main/turn.ts";
import { refusedFolder, refusedPlaces } from "@/refused-settings.ts";
const env = process.env;
const ask = (look) => { try { return look() ?? null; } catch (e) { return "refused: " + e.message; } };
installShortcut({ hidden: true, showWindow: () => null, send: () => undefined });
console.log(JSON.stringify({
  rex: ask(() => rexCommand(env)),
  claude: ask(() => claudeCommand(env)),
  setupsClaude: ask(() => setupsClaude(env)),
  open: ask(() => openCommand(env)),
  showInRex: ask(() => launchSetup(env).open),
  agents: ask(() => agentsFolder(env)),
  launchctl: ask(() => ownPlaces(env).launchctl),
  ownFile: ask(() => ownFile(env)),
  dataDir: ask(() => dataFolder(env)),
  apps: ask(() => installedApp(env).app),
  bin: ask(() => commandLink(env)),
  hidden: ask(() => isHidden(env)),
  keysTaken: ask(() => app.listenerCount(PRESS_EVENT) === 0),
  corillo: ask(() => linkPlaces(env).corillo),
  linksHome: ask(() => linkPlaces(env).home),
  region: ask(() => macRegion(env)),
  year: ask(() => windowClock(env).getFullYear()),
  giveUpMs: ask(() => giveUpUnderTest(env)),
  passedOn: Object.keys(JSON.parse(connectorConfig("node", "connector", "/data", "/agents")).mcpServers.tasks.env).sort(),
  refusedFolder: ask(() => refusedFolder(env)),
  refusedPlaces: ask(() => refusedPlaces(env)),
}));
`;
const ELECTRON = `
import { EventEmitter } from "node:events";
export const app = Object.assign(new EventEmitter(), { getSystemLocale: () => "en-GB" });
export const BrowserWindow = { getAllWindows: () => [] };
export const [dialog, shell, globalShortcut, ipcMain, nativeTheme, Menu, clipboard, session] = Array(8).fill({});
`;

test("each test setting is still taken by the repo's build, and ignored by the app people install", async (t) => {
  // The plain-JavaScript step scripts/build.mjs --shipped builds with.
  const { noTestSettings } = await import(join(ROOT, "scripts", "no-test-settings.mjs"));
  const { folder, env } = home(t);
  const at = (name: string) => join(folder, name);
  writeFileSync(at("probe.ts"), PROBE.replaceAll("@/", `${ROOT}/src/`));
  writeFileSync(at("electron.mjs"), ELECTRON);
  const probe = async (form: "repo" | "shipped") => {
    const outfile = at(`${form}.cjs`);
    await build({ entryPoints: [at("probe.ts")], outfile, bundle: true, platform: "node", format: "cjs", target: "node24", logLevel: "error", alias: { electron: at("electron.mjs") }, plugins: form === "shipped" ? [noTestSettings] : [] });
    return (more: NodeJS.ProcessEnv) => {
      const ran = run(process.execPath, [outfile], { ...env, ...more });
      assert.equal(ran.code, 0, ran.err);
      return JSON.parse(ran.out) as Record<string, unknown>;
    };
  };
  // Stand-ins for Rex and Claude Code in their usual places in the throwaway home: found, never run.
  const usual = { rex: rexPlaces(folder)[0]!, claude: join(folder, ".local", "bin", "claude") };
  for (const file of Object.values(usual)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "#!/bin/sh\nexit 1\n");
    chmodSync(file, 0o755);
  }
  const madeUp = at("made-up");
  mkdirSync(madeUp);
  const settings = {
    ...Object.fromEntries(NAMES.map((name) => [name, madeUp])),
    TASKS_HIDDEN: "1",
    TASKS_TEST_KEYS_TAKEN: "1",
    TASKS_TEST_GIVE_UP_MS: "4321",
    TASKS_TEST_NOW: "2001-02-03T09:00",
    TASKS_TEST_REGION: "xx-made-up",
  };
  const RUNNER = { NODE_TEST_CONTEXT: "child" };

  const repo = await probe("repo");
  const taken = {
    rex: madeUp,
    claude: madeUp,
    // Setup's takes only one that can be run: a folder can't.
    setupsClaude: null,
    open: madeUp,
    showInRex: madeUp,
    agents: madeUp,
    launchctl: madeUp,
    ownFile: join(folder, "Library", "LaunchAgents", `${APP_ID}.start-handoffs.plist`),
    dataDir: madeUp,
    apps: join(madeUp, "Brega.app"),
    bin: join(madeUp, "tasks"),
    hidden: true,
    keysTaken: true,
    corillo: madeUp,
    linksHome: madeUp,
    region: "xx-made-up",
    year: 2001,
    giveUpMs: 4321,
    passedOn: ["ELECTRON_RUN_AS_NODE", "TASKS_AGENTS_DIR", "TASKS_DATA_DIR", "TASKS_SESSION_TOKEN"],
    refusedFolder: null,
    refusedPlaces: null,
  };
  assert.deepEqual(repo({ ...settings, ...RUNNER }), taken);

  const installed = await probe("shipped");
  const { ownFile: _file, launchctl: _launchctl, year, ...ignored } = installed(settings);
  assert.ok((year as number) >= 2026, "the Mac's own clock");
  assert.deepEqual(ignored, {
    ...usual,
    setupsClaude: usual.claude,
    open: "/usr/bin/open",
    showInRex: null,
    agents: join(folder, ".claude", "agents"),
    dataDir: join(folder, "Library", "Application Support", APP_ID),
    apps: "/Applications/Brega.app",
    bin: join(folder, ".local", "bin", "tasks"),
    hidden: false,
    keysTaken: false,
    corillo: existsSync("/Applications/Corillo.app") ? "/Applications/Corillo.app" : null,
    linksHome: folder,
    region: "en-GB",
    giveUpMs: null,
    passedOn: ["ELECTRON_RUN_AS_NODE", "TASKS_SESSION_TOKEN"],
    refusedFolder: refusal("TASKS_DATA_DIR"),
    refusedPlaces: refusal("TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE"),
  });
  assert.equal(_launchctl, "/bin/launchctl");
  assert.equal(installed({ TASKS_DATA_DIR: madeUp }).refusedPlaces, refusal("TASKS_DATA_DIR"), "setup stops at another data folder too");

  // The runner's mark, which anything can set, brings no setting back: it only refuses more.
  const marked = installed({ ...settings, ...RUNNER });
  const no = `refused: ${UNDER_TEST}`;
  assert.deepEqual(marked, {
    rex: no,
    claude: no,
    setupsClaude: no,
    open: no,
    showInRex: no,
    agents: null,
    launchctl: null,
    ownFile: null,
    dataDir: no,
    apps: no,
    bin: no,
    hidden: false,
    keysTaken: false,
    corillo: null,
    linksHome: null,
    region: "en-GB",
    year: marked.year,
    giveUpMs: null,
    passedOn: ["ELECTRON_RUN_AS_NODE", "TASKS_SESSION_TOKEN"],
    refusedFolder: UNDER_TEST,
    refusedPlaces: refusal("TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE"),
  });
  assert.ok((marked.year as number) >= 2026);
});

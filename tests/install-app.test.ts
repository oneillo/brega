// The app as scripts/package.mjs makes it: its name, ID and version, what it
// carries, that it opens (hidden, on a throwaway data folder), that its
// connector runs on the app's own program, and that its tasks command runs
// with no Node and no Homebrew, exiting 2 (never 1) when its files are broken.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { _electron } from "playwright-core";
import { APP_ID, APP_NAME } from "../src/name.ts";
import { YOU, openTestStore } from "./helpers/connector-client.ts";
import { assertFailsPlainly, type Ran } from "./helpers/cli-run.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { ONE_SCALE, OVERLAY_SCROLL_BARS } from "./helpers/window.ts";
import { asTestApp, BUILT_FROM, cloneApp, packageForThisFile, plist, ROOT } from "./install-helpers.ts";

const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const app = packageForThisFile();
const OWN = join(app.app, "Contents", "Resources", "app");

/** Run a command with only macOS's own folders on the PATH: no Node, no Homebrew. */
function bare(program: string, args: string[], data: string, extra: NodeJS.ProcessEnv = {}): Ran {
  const ran = spawnSync(program, args, { env: { ...childEnv(data), PATH: "/usr/bin:/bin", ...extra }, encoding: "utf8", timeout: 30_000 });
  if (ran.error) throw ran.error;
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

test("the app is named Brega, with its fixed ID and the version from package.json", () => {
  assert.equal(APP_NAME, "Brega");
  assert.equal(app.app.endsWith("/Brega.app"), true);
  const info = plist(app.infoPlist);
  assert.equal(info.CFBundleName, APP_NAME);
  assert.equal(info.CFBundleDisplayName, APP_NAME);
  assert.equal(info.CFBundleExecutable, APP_NAME);
  assert.equal(info.CFBundleIdentifier, "app.brega.tasks");
  assert.equal(info.CFBundleIdentifier, APP_ID);
  assert.equal(info.CFBundleShortVersionString, PKG.version);
  assert.match(info.BuildCommit, BUILT_FROM, "stamped with the commit it was built from, or unknown from a copy with no repo");
  assert.ok(existsSync(app.binary));
  // It asks macOS for nothing it doesn't use.
  for (const key of ["NSMicrophoneUsageDescription", "NSCameraUsageDescription", "NSBluetoothAlwaysUsageDescription"]) {
    assert.equal(info[key], undefined, key);
  }
  // The helper programs behind the window carry its name and ID too.
  const frameworks = join(app.app, "Contents", "Frameworks");
  const helpers = readdirSync(frameworks).filter((f) => f.includes("Helper")).sort();
  assert.deepEqual(helpers, [`${APP_NAME} Helper (GPU).app`, `${APP_NAME} Helper (Plugin).app`, `${APP_NAME} Helper (Renderer).app`, `${APP_NAME} Helper.app`]);
  for (const helper of helpers) assert.ok(plist(join(frameworks, helper, "Contents", "Info.plist")).CFBundleIdentifier.startsWith(`${APP_ID}.helper`));
});

test("it carries the built files, the command and setup, and Electron's notices, without source maps, and is signed", () => {
  assert.deepEqual(readdirSync(OWN).sort(), ["bin", "dist", "package.json"]);
  const dist = readdirSync(join(OWN, "dist")).sort();
  assert.deepEqual(dist, ["app.js", "cli.cjs", "connector.cjs", "help.html", "index.html", "main.cjs", "pane.cjs", "preload.cjs", "settings-preload.cjs", "settings.html", "settings.js", "setup.cjs", "style.css"]);
  assert.deepEqual(readdirSync(join(OWN, "bin")).sort(), ["setup", "tasks"]);
  for (const launcher of [app.command, app.setup]) {
    assert.ok(statSync(launcher).mode & 0o100, `${launcher} can be run`);
    const text = readFileSync(launcher, "utf8");
    assert.ok(text.includes(`/MacOS/${APP_NAME}`), "it runs the app's own program");
    assert.ok(!text.includes("homebrew") && !text.includes("@APP_NAME@"), "and nothing else");
  }
  assert.equal(JSON.parse(readFileSync(join(OWN, "package.json"), "utf8")).main, "dist/main.cjs");
  const resources = join(app.app, "Contents", "Resources");
  assert.ok(!existsSync(join(resources, "default_app.asar")), "Electron's sample app is out");
  // Its own icon (build/icon.svg, drawn in Corillo's style), not Electron's.
  assert.equal(plist(app.infoPlist).CFBundleIconFile, `${APP_NAME}.icns`);
  assert.deepEqual(readFileSync(join(resources, `${APP_NAME}.icns`)), readFileSync(join(ROOT, "build", "icon.icns")));
  assert.ok(!existsSync(join(resources, "electron.icns")));
  assert.ok(statSync(join(resources, "LICENSES.chromium.html")).size > 1_000_000, "Chromium's notices ship with it");
  assert.match(readFileSync(join(resources, "LICENSE.electron.txt"), "utf8"), /Permission is hereby granted, free of charge/);
  const signed = spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.app], { encoding: "utf8" });
  assert.equal(signed.status, 0, signed.stderr);
});

test("it carries its own licence, and a notice for each framework inside Electron that Electron's notices don't name", () => {
  const resources = join(app.app, "Contents", "Resources");
  assert.equal(readFileSync(join(resources, "LICENSE.txt"), "utf8"), readFileSync(join(ROOT, "LICENSE"), "utf8"), "the repo's own LICENSE, as it is");
  const named = readFileSync(join(resources, "LICENSES.chromium.html"), "utf8") + readFileSync(join(resources, "LICENSE.electron.txt"), "utf8");
  const notice = readFileSync(join(resources, "LICENSES.frameworks.txt"), "utf8");
  const frameworks = join(app.app, "Contents", "Frameworks");
  const inside = readdirSync(frameworks).filter((f) => f.endsWith(".framework") && f !== "Electron Framework.framework").map((f) => f.replace(/\.framework$/, ""));
  const unnamed = inside.filter((name) => !new RegExp(`\\b${name}\\b`).test(named));
  // Batch 14's audit (S-9) found these two; a newer Electron that adds or drops one fails here.
  assert.deepEqual(unnamed.sort(), ["Mantle", "ReactiveObjC"]);
  for (const name of unnamed) {
    // The version and any copyright line, as the framework's own Info.plist in the app has them.
    const info = plist(join(frameworks, `${name}.framework`, "Resources", "Info.plist"));
    const part = notice.split(/^-{20,}$/m).find((p) => new RegExp(`^${name} `, "m").test(p)) ?? "";
    assert.ok(part.includes(`${name} ${info.CFBundleShortVersionString}`), `${name} has its part, with the version on disk`);
    if (info.NSHumanReadableCopyright) assert.ok(part.includes(info.NSHumanReadableCopyright), `${name}'s copyright line on disk is in its part`);
    assert.match(part, /Permission is hereby granted, free of charge[\s\S]+THE SOFTWARE IS PROVIDED "AS IS"/, `${name}'s part has the MIT licence's words`);
  }
});

test("it opens hidden as Brega on a throwaway data folder: no window on screen, no Dock icon", async (t) => {
  const data = scratchFolder(t);
  // A copy under the test ID, so macOS keeps nothing for it under the real app's.
  const copy = asTestApp(cloneApp(t, app));
  const opened = await _electron.launch({
    executablePath: copy.binary,
    args: [ONE_SCALE, ...OVERLAY_SCROLL_BARS],
    env: { ...childEnv(data), TASKS_HIDDEN: "1" } as Record<string, string>,
    timeout: 30_000,
  });
  // Closed here rather than after the test: an app writes its own files as it closes, and the folder goes after the test.
  try {
    const page = await opened.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    const facts = await opened.evaluate(({ app: a, BrowserWindow }) => ({
      packaged: a.isPackaged,
      name: a.getName(),
      version: a.getVersion(),
      userData: a.getPath("userData"),
      visible: BrowserWindow.getAllWindows()[0]?.isVisible(),
      dock: a.dock?.isVisible(),
      program: process.execPath,
    }));
    assert.deepEqual(facts, {
      packaged: true,
      name: APP_NAME,
      version: PKG.version,
      userData: join(data, "app"),
      visible: false,
      dock: false,
      program: realpathSync(copy.binary),
    });
    assert.equal(await page.title(), APP_NAME);
    assert.ok(existsSync(join(data, "tasks.db")), "it made its tasks file in the throwaway folder");
  } finally {
    await opened.close().catch(() => undefined);
  }
});

/** Send these messages to a connector on stdin, close it, and get back its answers by ID. */
function exchange(program: string, args: string[], env: NodeJS.ProcessEnv, messages: object[]) {
  const ran = spawnSync(program, args, {
    env,
    input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n",
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(ran.status, 0, ran.stderr);
  const answers = new Map<unknown, any>();
  for (const line of ran.stdout.split("\n").filter(Boolean)) {
    const message = JSON.parse(line);
    answers.set(message.id, message);
  }
  return answers;
}

const HELLO = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "stand-in client", version: "1" } } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
];

test("its connector runs on the app's own program, answers initialize and tools/list like the repo's, and adds a task", (t) => {
  const data = scratchFolder(t);
  const inApp = exchange(app.binary, [app.connector], { ...childEnv(data), ELECTRON_RUN_AS_NODE: "1" }, [
    ...HELLO,
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "add_task", arguments: { title: "Renew passports" } } },
  ]);
  assert.equal(inApp.get(1).result.serverInfo.name, APP_NAME);
  const names = (answers: Map<unknown, any>) => answers.get(2).result.tools.map((tool: { name: string }) => tool.name);
  assert.ok(names(inApp).includes("add_task"));
  const fromRepo = exchange(process.execPath, [join(ROOT, "src", "connector", "main.ts")], childEnv(scratchFolder(t)), HELLO);
  assert.deepEqual(inApp.get(2).result.tools, fromRepo.get(2).result.tools, "the same tools as the repo's connector");
  assert.equal(inApp.get(3).result.isError, false, inApp.get(3).result.content?.[0]?.text);
  const store = openTestStore(t, data);
  assert.deepEqual(
    store.listTasks(YOU).map((task) => [task.title, task.origin.kind]),
    [["Renew passports", "own session"]],
  );
});

test("the installed command runs on the app's own program with only /usr/bin and /bin on the PATH, and sees a task added through the store", (t) => {
  const data = scratchFolder(t);
  openTestStore(t, data).addTask(YOU, { title: "Renew passports" });
  // Linked from elsewhere, as setup links it into ~/.local/bin.
  const link = join(scratchFolder(t), "tasks");
  symlinkSync(app.command, link);
  for (const command of [app.command, link]) {
    const ran = bare(command, ["list", "--json"], data);
    assert.equal(ran.code, 0, ran.err);
    assert.equal(ran.err, "");
    assert.deepEqual(JSON.parse(ran.out).map((task: { title: string }) => task.title), ["Renew passports"]);
  }
  const added = bare(link, ["add", "Call the plumber"], data);
  assert.equal(added.code, 0, added.err);
  assert.equal(added.out, "Added T-2: Call the plumber\n");
});

test("handoffs-due's answer comes through: 1 when none is due, 0 when one is", (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  const task = store.addTask(YOU, { title: "Draft the newsletter" });
  const none = bare(app.command, ["handoffs-due"], data);
  assert.equal(none.code, 1, none.err);
  assert.equal(none.out, "No hand-offs are due.\n");
  store.handOff(YOU, task.id, "writer", new Date(Date.now() - 60_000));
  const due = bare(app.command, ["handoffs-due"], data);
  assert.equal(due.code, 0, due.err);
  assert.match(due.out, /T-1 +writer +Draft the newsletter/);
});

test("a broken, empty or missing command line in the app exits 2, never 1, with one plain line", (t) => {
  const data = scratchFolder(t);
  const copy = cloneApp(t, app);
  writeFileSync(copy.cli, "this is ( not a program");
  assertFailsPlainly(bare(copy.command, ["handoffs-due"], data), /^The files of this command are broken \(.+\)\. Install Brega again\.$/m);
  writeFileSync(copy.cli, "");
  assertFailsPlainly(bare(copy.command, ["handoffs-due"], data), /broken \(it does nothing\)/);
  rmSync(copy.cli);
  assertFailsPlainly(bare(copy.command, ["handoffs-due"], data), /^This command's files are missing or can't be read \(.+cli\.cjs\)\. Install Brega again\.$/m);
  // Once it has loaded, what goes wrong later is the command line's own to report, in its own words.
  writeFileSync(
    copy.cli,
    'process.on("uncaughtException", (e) => { process.stderr.write("Something went wrong: " + e.message + "\\n"); process.exit(2); });' +
      ' setTimeout(() => { throw new Error("late"); });',
  );
  assertFailsPlainly(bare(copy.command, ["handoffs-due"], data), /^Something went wrong: late\n$/);
});

test("Node's own settings from the environment can't make the command exit 1: it runs as if they weren't set", (t) => {
  const data = scratchFolder(t);
  const spoilers = { NODE_OPTIONS: "--require=/missing", NODE_PATH: "/missing" };
  // Its tasks can't be opened (a file is where their folder goes): 2, with its own plain line.
  const blocked = join(data, "blocked");
  writeFileSync(blocked, "");
  const failed = bare(app.command, ["handoffs-due"], blocked, spoilers);
  assertFailsPlainly(failed, /^Couldn't open your tasks at .+: a file is in the way of its folder\.$/m);
  // And with nothing wrong, its real answer.
  const none = bare(app.command, ["handoffs-due"], data, spoilers);
  assert.deepEqual([none.code, none.out, none.err], [1, "No hand-offs are due.\n", ""]);
  const setup = bare(app.setup, ["--help"], data, spoilers);
  assert.equal(setup.code, 0, setup.err);
});

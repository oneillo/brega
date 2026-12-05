// Batch 38, item 1: Brega's own scheduler for hand-offs, without the window
// (the window's switch is in b38-settings-scheduler-window.test.ts). Every
// test has a made-up home folder and the stand-in launchctl
// (tests/helpers/launchctl-standin.ts): none touches the real
// ~/Library/LaunchAgents or runs the real launchctl.
// - Its file: a valid launch agent, every 30 minutes and once at load,
//   output to /dev/null, with only fixed text and the app's own path in it.
// - On writes and loads it; off unloads it and removes the file, leaving
//   nothing; a load that fails leaves no file; while the heartbeat's job
//   starts hand-offs it can't be turned on.
// - Its few lines of shell: run the app's own tasks, or, with the app gone a
//   minute later, remove the file and unload themselves.
// - Who starts hand-offs, as the Settings row says it, in each state.
// - A run of Brega's own steps aside while the heartbeat's job is on, and
//   only Settings' main-process code ever turns it on.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, userInfo } from "node:os";
import { HANDOFFS_RAN, handoffsStarter, heartbeatHomes, markHandoffsRan } from "../src/launch/scheduler.ts";
import { unwatchedSettings } from "../src/launch/guard.ts";
import {
  GONE_WAIT,
  OWN_INTERVAL,
  OWN_LABEL,
  OWN_RUN_ENV,
  OWN_SCRIPT,
  launchctl,
  ownCommand,
  ownFile,
  ownOn,
  ownPlaces,
  ownPlist,
  ranMark,
  schedulerState,
  stepAside,
  turnOff,
  turnOn,
} from "../src/launch/own-scheduler.ts";
import { launchctlStandIn, madeUpApp, type LaunchctlStandIn } from "./helpers/launchctl-standin.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { heartbeatHome, heartbeatTimer } from "./stranger-macs.ts";

const ROOT = join(import.meta.dirname, "..");
const UID = String(process.getuid!());

/** The made-up home's heartbeat, with its timer and, if asked, its hand-offs job switched on. */
function withHeartbeat(standIn: LaunchctlStandIn, job = true): string {
  const heartbeat = join(standIn.home, ".heartbeat");
  heartbeatHome(heartbeat, job);
  heartbeatTimer(standIn.home, "com.someone.heartbeat", heartbeat);
  return heartbeat;
}

const json = (file: string) => JSON.parse(spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }).stdout);

function setUp(t: TestContext) {
  const standIn = launchctlStandIn(t);
  const app = madeUpApp(t);
  const env: NodeJS.ProcessEnv = { ...process.env, ...standIn.env };
  const file = join(standIn.agents, `${OWN_LABEL}.plist`);
  return { standIn, app, env, file };
}

test("its file is a valid launch agent: the app's own tasks start-handoffs every 30 minutes and once at load, output to /dev/null, nothing else", (t) => {
  const folder = scratchFolder(t);
  const command = "/Applications/Brega.app/Contents/Resources/app/bin/tasks";
  const file = join(folder, "agent.plist");
  writeFileSync(file, ownPlist(command));
  const lint = spawnSync("/usr/bin/plutil", ["-lint", file], { encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  assert.deepEqual(json(file), {
    Label: "app.brega.tasks.start-handoffs",
    ProgramArguments: ["/bin/sh", "-c", OWN_SCRIPT, "sh", command],
    EnvironmentVariables: { [OWN_RUN_ENV]: "1", PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    StartInterval: 1800,
    RunAtLoad: true,
    StandardOutPath: "/dev/null",
    StandardErrorPath: "/dev/null",
  });
  assert.equal(OWN_INTERVAL, 30 * 60);
  assert.equal(ownCommand(file), command, "the app's path reads back");
});

test("only fixed text and the app's own path go in: two paths make files that differ in that one string, and a path full of shell and XML comes back as it was", (t) => {
  const odd = `/Users/someone/Apps & "more"/<x>/$(touch pwned)/'q'/Brega.app/Contents/Resources/app/bin/tasks`;
  const a = ownPlist("/Applications/Brega.app/Contents/Resources/app/bin/tasks");
  const b = ownPlist("/Other/Brega.app/Contents/Resources/app/bin/tasks");
  assert.equal(a.replace("/Applications/", "/Other/"), b, "nothing else changes with the path");
  assert.equal(a, ownPlist("/Applications/Brega.app/Contents/Resources/app/bin/tasks"), "the same path, the same file: no time, no environment");
  assert.ok(!OWN_SCRIPT.includes(process.env.HOME ?? "no home"), "the home folder isn't written in: the shell reads $HOME when it runs");
  const folder = scratchFolder(t);
  const file = join(folder, "odd.plist");
  writeFileSync(file, ownPlist(odd));
  assert.equal(spawnSync("/usr/bin/plutil", ["-lint", file]).status, 0);
  assert.equal(json(file).ProgramArguments[4], odd, "an argument of its own, never part of the script");
  assert.equal(json(file).ProgramArguments[2], OWN_SCRIPT);
});

test("its few lines run the app's own tasks start-handoffs, with the mark of Brega's own run, by the path given", (t) => {
  const { standIn } = setUp(t);
  const record = join(scratchFolder(t), "ran");
  const app = madeUpApp(t, record);
  const ran = spawnSync("/bin/sh", ["-c", OWN_SCRIPT, "sh", app.command], {
    encoding: "utf8",
    env: { HOME: standIn.home, PATH: `${standIn.bin}:/usr/bin:/bin`, [OWN_RUN_ENV]: "1" },
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(record, "utf8"), "start-handoffs 1\n");
  assert.deepEqual(standIn.calls(), [], "no wait, and launchctl isn't run");
});

test("with the app gone, its lines wait a minute, look again, then remove the file and unload themselves: no job that fails every 30 minutes for ever", (t) => {
  const { standIn, file } = setUp(t);
  mkdirSync(standIn.agents, { recursive: true });
  writeFileSync(file, ownPlist("/nowhere/Brega.app/Contents/Resources/app/bin/tasks"));
  writeFileSync(join(standIn.agents, "com.someone.else.plist"), "left alone");
  const ran = spawnSync("/bin/sh", ["-c", OWN_SCRIPT, "sh", "/nowhere/Brega.app/Contents/Resources/app/bin/tasks"], {
    encoding: "utf8",
    env: { HOME: standIn.home, PATH: `${standIn.bin}:/usr/bin:/bin` },
  });
  assert.equal(ran.status, 3, "the stand-in had nothing loaded, as launchd would say after a failed load");
  assert.deepEqual(standIn.calls(), [
    ["sleep", String(GONE_WAIT)],
    ["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`],
  ]);
  assert.equal(GONE_WAIT, 60, "a minute: longer than an update that replaces the app takes");
  assert.ok(!existsSync(file), "its file is gone");
  assert.deepEqual(readdirSync(standIn.agents), ["com.someone.else.plist"], "and nothing else was touched");
});

test("an app back within the minute (an update) runs as usual, and the file stays", (t) => {
  const { standIn, file } = setUp(t);
  const record = join(scratchFolder(t), "ran");
  const app = madeUpApp(t, record);
  mkdirSync(standIn.agents, { recursive: true });
  writeFileSync(file, ownPlist(app.command));
  const aside = `${app.command}.aside`;
  spawnSync("/bin/mv", [app.command, aside]);
  // The stand-in sleep puts the app back, as an update would while the run waits.
  writeFileSync(join(standIn.bin, "sleep"), `#!/bin/sh\nmv '${aside}' '${app.command}'\n`);
  const ran = spawnSync("/bin/sh", ["-c", OWN_SCRIPT, "sh", app.command], { encoding: "utf8", env: { HOME: standIn.home, PATH: `${standIn.bin}:/usr/bin:/bin`, [OWN_RUN_ENV]: "1" } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(record, "utf8"), "start-handoffs 1\n");
  assert.ok(existsSync(file));
  assert.deepEqual(standIn.calls(), []);
});

test("on: the file is written in LaunchAgents and loaded in the person's own launchd domain; off: unloaded, then removed, and nothing is left", (t) => {
  const { standIn, app, env, file } = setUp(t);
  assert.equal(ownOn(env), false);
  turnOn(env, app.command);
  assert.ok(ownOn(env));
  assert.equal(ownCommand(file), app.command);
  assert.deepEqual(standIn.calls(), [
    ["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`],
    ["launchctl", "bootstrap", `gui/${UID}`, file],
  ]);
  assert.deepEqual(standIn.loaded(), [OWN_LABEL]);
  assert.deepEqual(readdirSync(standIn.agents), [`${OWN_LABEL}.plist`], "no temporary file left beside it");
  assert.equal(readFileSync(file, "utf8"), ownPlist(app.command));

  assert.equal(turnOff(env), true);
  assert.equal(ownOn(env), false);
  assert.deepEqual(standIn.calls().at(-1), ["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`]);
  assert.deepEqual(standIn.loaded(), []);
  assert.deepEqual(readdirSync(standIn.agents), [], "off leaves nothing behind");
  assert.equal(turnOff(env), false, "off again: nothing to switch off");
  assert.equal(standIn.calls().length, 4, "launchctl is asked to unload it all the same (B38-S2), and finds nothing");
  assert.deepEqual(standIn.calls().at(-1), ["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`]);
});

test("a file left with its job no longer loaded (after a restart that failed to load it, say) still turns off cleanly", (t) => {
  const { standIn, app, env, file } = setUp(t);
  mkdirSync(standIn.agents, { recursive: true });
  writeFileSync(file, ownPlist(app.command));
  assert.equal(turnOff(env), true, "launchctl's 'No such process' counts as unloaded");
  assert.ok(!existsSync(file));
});

test("a load that fails leaves no file; an unload that fails keeps the file, so the row still shows it on; both say why", (t) => {
  const { standIn, app, env, file } = setUp(t);
  standIn.failing("bootstrap");
  assert.throws(() => turnOn(env, app.command), /launchctl couldn't load it \(Bootstrap failed: 5: Input\/output error\)/);
  assert.ok(!existsSync(file));
  assert.deepEqual(readdirSync(standIn.agents), []);

  standIn.failing(null);
  turnOn(env, app.command);
  standIn.failing("bootout");
  assert.throws(() => turnOff(env), /launchctl couldn't unload it \(Boot-out failed: 1: Operation not permitted\)/);
  assert.ok(existsSync(file), "still on, as launchd still runs it");
});

test("a load that fails but loaded it all the same is unloaded too, so nothing runs while the switch shows off (B38-S2)", (t) => {
  const { standIn, app, env, file } = setUp(t);
  standIn.failing("bootstrap-loaded");
  assert.throws(() => turnOn(env, app.command), /launchctl couldn't load it \(Bootstrap failed: 5: Input\/output error\)/);
  assert.ok(!existsSync(file));
  assert.deepEqual(standIn.loaded(), [], "unloaded");
  assert.deepEqual(standIn.calls().at(-1), ["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`]);
});

test("off unloads a job whose file is gone (removed by hand while it ran), and says there was one; with neither, nothing to say (B38-S2)", (t) => {
  const { standIn, env, file } = setUp(t);
  standIn.load(OWN_LABEL);
  assert.ok(!existsSync(file));
  assert.equal(turnOff(env), true);
  assert.deepEqual(standIn.loaded(), [], "unloaded");
  assert.deepEqual(standIn.calls(), [["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`]]);
  assert.equal(turnOff(env), false, "nothing loaded and no file: nothing to switch off");
});

test("a heartbeat home with no timer (left by an uninstall, or a job file planted there) runs nothing: Brega's own runs, the row says nothing starts them, and it turns on; the guard still fences it (B38-S1)", (t) => {
  const { standIn, app, env, file } = setUp(t);
  const data = scratchFolder(t);
  const left = join(standIn.home, ".heartbeat");
  heartbeatHome(left, true);
  assert.ok(existsSync(join(left, "jobs", "tasks-handoffs.md")), "its hand-offs job, switched on, with no timer");
  assert.equal(stepAside({ ...env, [OWN_RUN_ENV]: "1" }), null);
  assert.equal(schedulerState(env, app.command, data), "none");
  assert.equal(handoffsStarter({ ...env, TASKS_DATA_DIR: data }), false, "a hand-off's line says nothing starts it");
  turnOn(env, app.command);
  assert.ok(existsSync(file));
  assert.equal(schedulerState(env, app.command, data), "own");
  // The guard keeps sessions nobody watches out of it all the same.
  assert.deepEqual(heartbeatHomes(standIn.home, env), [left]);
  assert.ok(unwatchedSettings(data, { work: standIn.home, home: standIn.home }).sandbox.filesystem.denyWrite.includes(left));
  // Its timer back (the heartbeat installed again): its job counts again.
  heartbeatTimer(standIn.home, "com.someone.heartbeat", left);
  assert.equal(schedulerState(env, app.command, data), "aside");
  assert.match(stepAside({ ...env, [OWN_RUN_ENV]: "1" }) ?? "", /stepped aside/);
});

test("in the installed app nothing from the environment steers the switch: its own home folder, /bin/launchctl and /Applications/Brega.app; only under the test runner do HOME, TASKS_LAUNCHCTL and TASKS_APPS_DIR count (B38-S4)", () => {
  const planted: NodeJS.ProcessEnv = { HOME: "/tmp/planted-home", TASKS_LAUNCHCTL: "/tmp/planted/launchctl", TASKS_APPS_DIR: "/tmp/planted-apps" };
  assert.deepEqual(ownPlaces(planted, false), {
    home: userInfo().homedir,
    launchctl: "/bin/launchctl",
    command: "/Applications/Brega.app/Contents/Resources/app/bin/tasks",
  });
  assert.deepEqual(ownPlaces(planted, true), {
    home: "/tmp/planted-home",
    launchctl: "/tmp/planted/launchctl",
    command: "/tmp/planted-apps/Brega.app/Contents/Resources/app/bin/tasks",
  });
  assert.deepEqual(ownPlaces({}, true), { home: homedir(), launchctl: null, command: null }, "under the test runner, none named: no launchctl and no app");
});

test("never twice: while the heartbeat's job starts hand-offs it can't be turned on, and nothing is written or run", (t) => {
  const { standIn, app, env } = setUp(t);
  withHeartbeat(standIn);
  assert.throws(() => turnOn(env, app.command), /the heartbeat's job already starts them/);
  assert.equal(existsSync(standIn.agents) ? readdirSync(standIn.agents).filter((n) => n.startsWith("app.")).length : 0, 0);
  assert.deepEqual(standIn.calls(), []);
});

test("an app without its tasks command can't be put in the file", (t) => {
  const { standIn, env } = setUp(t);
  assert.throws(() => turnOn(env, join(standIn.home, "no-app", "tasks")), /the tasks command isn't in the installed app/);
  assert.throws(() => turnOn(env, null), /the tasks command isn't in the installed app/);
  assert.deepEqual(standIn.calls(), []);
});

test("under the test runner, the person's own home is never looked in and launchctl is only ever a stand-in", () => {
  const own: NodeJS.ProcessEnv = { ...process.env, HOME: userInfo().homedir };
  delete own.TASKS_LAUNCHCTL;
  assert.equal(ownFile(own), null);
  assert.equal(ownOn(own), false);
  assert.throws(() => turnOn(own, "/bin/sh"), /A test must set HOME/);
  assert.equal(turnOff(own), false);
  assert.throws(() => launchctl(own), /A test must set TASKS_LAUNCHCTL/);
});

test("who starts hand-offs, in each of the row's states", (t) => {
  const { standIn, app, env } = setUp(t);
  const data = scratchFolder(t);
  assert.equal(schedulerState(env, app.command, data), "none");
  assert.equal(schedulerState(env, null, data), "no-app");
  assert.equal(schedulerState(env, join(standIn.home, "gone"), data), "no-app");

  // Something else ran it lately: a run with no mark of Brega's own.
  markHandoffsRan(data);
  assert.equal(schedulerState(env, app.command, data), "other");
  assert.equal(schedulerState(env, null, data), "other", "something else starts them, app or no app (B38-S5)");
  assert.equal(schedulerState(env, join(standIn.home, "gone"), data), "other");
  const old = (Date.now() - 3 * 60 * 60_000) / 1000;
  utimesSync(join(data, HANDOFFS_RAN), old, old);
  assert.equal(schedulerState(env, app.command, data), "none", "more than 2 hours ago doesn't count");
  // A run of Brega's own isn't something else.
  markHandoffsRan(data, ranMark({ [OWN_RUN_ENV]: "1" }));
  assert.equal(schedulerState(env, app.command, data), "none");

  turnOn(env, app.command);
  assert.equal(schedulerState(env, app.command, data), "own");
  // The heartbeat's job switched on after it: Brega's steps aside.
  const heartbeat = withHeartbeat(standIn);
  assert.equal(schedulerState(env, app.command, data), "aside");
  turnOff(env);
  assert.equal(schedulerState(env, app.command, data), "heartbeat");
  assert.equal(schedulerState(env, null, data), "heartbeat", "the heartbeat's job counts whether or not the app is there");
  // Its job switched off: not the heartbeat's any more.
  writeFileSync(join(heartbeat, "jobs", "tasks-handoffs.md"), readFileSync(join(heartbeat, "jobs", "tasks-handoffs.md"), "utf8").replace("enabled: yes", "enabled: no"));
  assert.equal(schedulerState(env, app.command, data), "none");
});

test("a run of Brega's own steps aside while the heartbeat's job is on; any other run, or with no such job, goes on", (t) => {
  const { standIn, env } = setUp(t);
  const own = { ...env, [OWN_RUN_ENV]: "1" };
  assert.equal(stepAside(own), null, "no heartbeat");
  withHeartbeat(standIn, false);
  assert.equal(stepAside(own), null, "a heartbeat with no hand-offs job");
  rmSync(join(standIn.home, ".heartbeat"), { recursive: true });
  withHeartbeat(standIn);
  assert.match(stepAside(own)!, /^The heartbeat's job starts hand-offs on this Mac, so this run of Brega's own scheduler stepped aside\. Nothing was started\.$/);
  assert.equal(stepAside(env), null, "the heartbeat's own run, or yours, isn't Brega's");
});

test("only the Settings window's main-process code turns it on: not the connector, the command line, setup or a session", () => {
  const files = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(folder, e.name)) : e.name.endsWith(".ts") ? [join(folder, e.name)] : []));
  const callers = files(join(ROOT, "src"))
    .filter((f) => /\bturnOn\(/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(ROOT.length + 1))
    .sort();
  assert.deepEqual(callers, ["src/launch/own-scheduler.ts", "src/main/scheduler-switch.ts"]);
  const importers = files(join(ROOT, "src"))
    .filter((f) => readFileSync(f, "utf8").includes("own-scheduler.ts"))
    .map((f) => f.slice(ROOT.length + 1))
    .sort();
  for (const f of importers) assert.doesNotMatch(f, /^src\/(connector|renderer|preload)\//, `${f} reaches the scheduler`);
  // The connector's tools and the command's commands name no way to it.
  for (const f of files(join(ROOT, "src", "connector"))) assert.doesNotMatch(readFileSync(f, "utf8"), /own-scheduler|switchScheduler|LaunchAgents\/app/);
});

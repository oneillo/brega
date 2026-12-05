// Installing, checking and uninstalling, with the setup that ships inside
// the app and `tasks doctor`. Every place is a throwaway folder and Claude
// Code is a stand-in that records what it was asked, so nothing real is
// installed, registered or started.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron } from "playwright-core";
import { SEALED } from "../src/store/db.ts";
import { APP_NAME, CONNECTOR } from "../src/name.ts";
import { YOU, openTestStore } from "./helpers/connector-client.ts";
import { EM_DASH } from "./helpers/cli-run.ts";
import { ONE_SCALE } from "./helpers/window.ts";
import { launchctlStandIn } from "./helpers/launchctl-standin.ts";
import { OWN_LABEL, OWN_RUN_ENV, OWN_SCRIPT, ownCommand, turnOn } from "../src/launch/own-scheduler.ts";
import { asTestApp, BUILT_FROM, doctor, installFrom, installPlaces, packageForThisFile, plist, runWith, runWithAsync } from "./install-helpers.ts";

const built = packageForThisFile();
const install = installFrom(built);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Doctor's connector line, in order, for a Claude Code at `claude` that Start and hand-offs won't find. */
const inOrderAndStartWont = (claude: string) =>
  new RegExp(
    `^The connector: in order\\. Claude Code runs it from Brega in every new session, with \\d+ tools\\. ${escaped(
      `Start and hand-offs won't find Claude Code at ${claude}: they look only in ~/.local/bin/claude, /opt/homebrew/bin/claude, /usr/local/bin/claude and ~/.claude/local/claude.`,
    )}$`,
  );

test("setup puts Brega in Applications, links the tasks command, and registers the connector with Claude Code at user scope", (t) => {
  const places = installPlaces(t);
  const ran = install(places);
  assert.match(ran.stdout, /^Put Brega in .+\nLinked the tasks command into .+\nRegistered the connector with Claude Code\. Sessions started from now on have it\.\n$/);
  const app = places.installed;
  assert.equal(plist(app.infoPlist).CFBundleIdentifier, "app.brega.tasks");
  assert.equal(readlinkSync(places.link), app.command);
  // As the app's own program in Node mode, running the connector inside it.
  assert.deepEqual(places.registered(), {
    tasks: { scope: "user", config: { type: "stdio", command: app.binary, args: [app.connector], env: { ELECTRON_RUN_AS_NODE: "1" } } },
  });
  assert.equal(CONNECTOR, "tasks", "the connector keeps its plain name whatever the app is called");
  // The linked command works with only macOS's own folders and its own on the PATH.
  const added = runWith(places, places.link, ["add", "Renew passports"]);
  assert.equal(added.status, 0, added.stderr);
  assert.equal(openTestStore(t, places.data).listTasks(YOU)[0]?.title, "Renew passports");
});

test("running setup again upgrades in place: one app, one link, one registration, and nothing left beside them", (t) => {
  const places = installPlaces(t);
  install(places);
  install(places);
  assert.deepEqual(readdirSync(places.apps), [`${APP_NAME}.app`]);
  assert.deepEqual(readdirSync(places.bin), ["tasks"]);
  assert.deepEqual(Object.keys(places.registered()), ["tasks"]);
  // Each time Claude Code is asked first what it has; the second time, Brega's older registration is removed before the new one is added.
  assert.deepEqual(
    places.calls().map((args) => args.slice(0, 2).join(" ")),
    ["mcp get", "mcp add-json", "mcp get", "mcp remove", "mcp add-json"],
  );
  // The installed app's own setup repairs it where it is.
  rmSync(places.link);
  const repaired = runWith(places, places.installed.setup);
  assert.equal(repaired.status, 0, repaired.stderr);
  assert.match(repaired.stdout, /^Brega is in .+\n/);
  assert.equal(readlinkSync(places.link), places.installed.command);
});

test("installed from the download (dragged into Applications), its own setup leaves it in place, links the command and registers the connector", (t) => {
  const places = installPlaces(t);
  const copied = spawnSync("/usr/bin/ditto", [built.app, places.installed.app], { encoding: "utf8" });
  assert.equal(copied.status, 0, copied.stderr);
  const ran = runWith(places, places.installed.setup);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^Brega is in .+\nLinked the tasks command into .+\nRegistered the connector with Claude Code\. Sessions started from now on have it\.\n$/);
  assert.deepEqual(readdirSync(places.apps), [`${APP_NAME}.app`]);
  assert.equal(readlinkSync(places.link), places.installed.command);
  assert.deepEqual(Object.keys(places.registered()), ["tasks"]);
  assert.equal(doctor(places).code, 0);
});

test("setup and doctor in a test refuse the real Applications, ~/.local/bin and Claude Code when a place isn't set", (t) => {
  const places = installPlaces(t);
  for (const name of ["TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE"]) {
    for (const [program, args] of [[built.setup, []], [built.command, ["doctor"]]] as const) {
      const ran = runWith(places, program, [...args], { [name]: "" });
      assert.equal(ran.status, 2, `${name}: ${ran.stdout}`);
      assert.equal(ran.stderr, `A test must set ${name} to a throwaway folder or a stand-in.\n`);
    }
  }
  assert.deepEqual(readdirSync(places.apps), [], "nothing was installed");
  assert.deepEqual(places.calls(), [], "Claude Code wasn't asked anything");
});

test("when the Mac won't let setup replace the installed app, it says what to do and leaves that app as it was", (t) => {
  const places = installPlaces(t);
  install(places);
  // Locked, as macOS's App Management protection would refuse a terminal.
  runWith(places, "/usr/bin/chflags", ["uchg", places.installed.app]);
  try {
    const ran = runWith(places, built.setup);
    assert.equal(ran.status, 2);
    assert.equal(
      ran.stderr,
      `Couldn't replace Brega in ${places.apps}: the Mac didn't allow it. If macOS said it blocked it, allow your terminal under System Settings, Privacy and Security, App Management, then run setup again.\n`,
    );
  } finally {
    runWith(places, "/usr/bin/chflags", ["nouchg", places.installed.app]);
  }
  assert.deepEqual(readdirSync(places.apps), [`${APP_NAME}.app`], "the app is where it was, and no copy is left beside it");
  assert.equal(plist(places.installed.infoPlist).CFBundleIdentifier, "app.brega.tasks");
});

test("setup won't replace a file of its own where the command goes", (t) => {
  const places = installPlaces(t);
  runWith(places, "/bin/mkdir", [places.bin]);
  writeFileSync(places.link, "#!/bin/sh\necho mine\n");
  const ran = runWith(places, built.setup);
  assert.equal(ran.status, 2);
  assert.match(ran.stderr, /^There is already a file of its own at .+tasks, so the command wasn't linked\. Move it away, then run setup again\.\n$/);
  assert.equal(readFileSync(places.link, "utf8"), "#!/bin/sh\necho mine\n", "the file is untouched");
  assert.ok(existsSync(places.installed.app), "the rest was still done");
  assert.deepEqual(Object.keys(places.registered()), ["tasks"]);
});

test("setup closes an open copy of Brega before replacing it, and leaves agents' connectors running", async (t) => {
  const places = installPlaces(t);
  install(places);
  // Under the test ID, so macOS keeps nothing for it under the real app's. Setup puts the real one back.
  asTestApp(places.installed);
  const open = await _electron.launch({
    executablePath: places.installed.binary,
    args: [ONE_SCALE],
    env: { ...places.env, TASKS_HIDDEN: "1" } as Record<string, string>,
    timeout: 30_000,
  });
  t.after(() => open.close().catch(() => undefined));
  await open.firstWindow();
  const closed = new Promise((resolve) => open.process().once("exit", resolve));
  // An agent's session, running the installed connector.
  const connector = spawn(places.installed.binary, [places.installed.connector], { env: { ...places.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => connector.kill("SIGKILL"));

  const ran = await runWithAsync(places, built.setup);
  assert.equal(ran.code, 0, ran.err);
  assert.match(ran.out, /^Put Brega in .+ It was open, so it was closed to update it: open it again from Applications\.\n/);
  await closed;
  assert.equal(plist(places.installed.infoPlist).CFBundleIdentifier, "app.brega.tasks", "the real app is back in its place");
  assert.equal(connector.exitCode, null, "the connector is still running");
  const answered = new Promise<string>((resolve) => connector.stdout.setEncoding("utf8").once("data", resolve));
  connector.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "stand-in", version: "1" } } }) + "\n");
  assert.match(await answered, /"serverInfo"/, "and still answers");
});

test("tasks doctor: all in order after setup (exit 0), then each part that isn't is named with what to do (exit 2)", (t) => {
  const places = installPlaces(t);
  install(places);
  const empty = doctor(places);
  assert.equal(empty.code, 0, empty.out + empty.err);
  assert.match(empty.tasks, /^Your tasks: in order\. None yet\. The file is made at .+tasks\.db the first time the app or the tasks command opens it\.$/);
  runWith(places, places.link, ["add", "Renew passports"]);
  let ran = doctor(places);
  assert.equal(ran.code, 0, ran.out + ran.err);
  assert.equal(ran.err, "");
  // The version is package.json's, so a new version needs no change here.
  const version = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).version as string;
  const stamped = new RegExp(`^The app: in order\\. Brega ${version.replace(/\./g, "\\.")}, built from (\\S+), is in .+\\.$`).exec(ran.app);
  assert.ok(stamped, ran.app);
  assert.match(stamped[1]!, BUILT_FROM, "with the build's stamp");
  assert.match(ran.tasks, /^Your tasks: in order\. The file opens, at .+tasks\.db\.$/);
  // The stand-in claude is in a throwaway folder, not where Start looks, so the line says so (Batch 21, F-3).
  assert.match(ran.connector, inOrderAndStartWont(places.claude));
  assert.match(ran.command, /^The command: in order\. tasks runs Brega's own copy, linked from .+\.$/);
  assert.match(ran.out, /^Daily copies: in order\. None yet\. Brega makes one each day it is open, in .+copies, and keeps the last 14\.$/m);
  assert.ok(ran.out.endsWith("\nAll in order.\n"));
  assert.ok(!ran.out.includes(EM_DASH));
  const json = JSON.parse(runWith(places, places.link, ["doctor", "--json"]).stdout);
  assert.equal(json.inOrder, true);
  assert.deepEqual(json.parts.map((p: { part: string; inOrder: boolean }) => [p.part, p.inOrder]), [
    ["app", true],
    ["tasks", true],
    ["copies", true],
    ["connector", true],
    ["command", true],
    ["scheduler", true],
    ["reminders", true],
  ]);
  // No list picked in Settings: Reminders isn't set up, and nothing asked the helper anything.
  assert.equal(ran.reminders, "Reminders: in order. Not set up: no list is picked in Brega's Settings, so nothing goes to Reminders.");

  const fix = `Run setup to fix it: ${places.installed.setup}`;
  const claude = (...args: string[]) => runWith(places, places.claude, ["mcp", ...args]);
  const config = { type: "stdio", command: places.installed.binary, args: [places.installed.connector], env: { ELECTRON_RUN_AS_NODE: "1" } };

  // No link: the doctor is run by its full path.
  rmSync(places.link);
  ran = doctor(places, places.installed.command);
  assert.equal(ran.code, 2);
  assert.equal(ran.command, `The command: not in order. tasks isn't linked into ${places.bin}. ${fix}`);
  assert.match(ran.app + ran.tasks + ran.connector, /^(.+: in order\..+){3}$/);
  assert.ok(ran.out.endsWith("\n1 part isn't in order.\n"));
  symlinkSync(places.installed.command, places.link);

  // The link's folder isn't on the PATH.
  const off = runWith(places, places.link, ["doctor"], { PATH: "/usr/bin:/bin" });
  assert.equal(off.status, 2);
  assert.match(off.stdout, /The command: not in order\. It is linked into .+, but that folder isn't on your PATH, so typing tasks won't find it\./);

  // Claude Code has no connector.
  claude("remove", "--scope", "user", "tasks");
  ran = doctor(places);
  assert.equal(ran.code, 2);
  assert.equal(ran.connector, `The connector: not in order. Claude Code doesn't have it, so agents can't reach your tasks. ${fix}`);

  // A connector by that name that runs something else: setup would leave it, so the way out is by hand (B39-7).
  claude("add-json", "--scope", "user", "tasks", JSON.stringify({ type: "stdio", command: "/bin/echo", args: [] }));
  assert.equal(
    doctor(places).connector,
    `The connector: not in order. Claude Code has a connector called "tasks" that runs /bin/echo, not Brega's, so agents can't reach your tasks. To use Brega's, remove that one (claude mcp remove tasks), then run setup: ${places.installed.setup}`,
  );
  claude("remove", "--scope", "user", "tasks");
  // An older Brega's, from an app since moved: setup puts it right.
  const moved = join(places.apps, "..", "Downloads", "Brega.app");
  claude("add-json", "--scope", "user", "tasks", JSON.stringify({ ...config, command: join(moved, "Contents", "MacOS", "Brega"), args: [join(moved, "Contents", "Resources", "app", "dist", "connector.cjs")] }));
  assert.equal(doctor(places).connector, `The connector: not in order. Claude Code has a connector called "tasks", but it doesn't run Brega's. ${fix}`);
  claude("remove", "--scope", "user", "tasks");
  claude("add-json", "--scope", "user", "tasks", JSON.stringify(config));

  // No Claude Code at all.
  const without = runWith(places, places.link, ["doctor"], { TASKS_CLAUDE: join(places.apps, "no-claude-here") });
  assert.equal(without.status, 2);
  assert.match(without.stdout, /The connector: not in order\. Claude Code isn't installed \(no claude command found\), so agents can't reach your tasks\. Install it, then run setup: /);

  // A tasks file that isn't one.
  const file = join(places.data, "tasks.db");
  renameSync(file, `${file}.real`);
  writeFileSync(file, "not a database, just words");
  ran = doctor(places);
  assert.equal(ran.code, 2);
  assert.match(ran.tasks, /^Your tasks: not in order\. The file at .+tasks\.db can't be opened: file is not a database\.$/);
  renameSync(`${file}.real`, file);

  // No app: everything that hangs on it says so. The doctor is run from the built copy.
  rmSync(places.installed.app, { recursive: true });
  ran = doctor(places, built.command);
  assert.equal(ran.code, 2);
  assert.equal(ran.app, `The app: not in order. Brega isn't in ${places.apps}. Install it.`);
  assert.match(ran.connector, /^The connector: not in order\. Claude Code has it, but its files aren't in Brega\. Install Brega again\.$/);
  assert.match(ran.command, /^The command: not in order\. .+ doesn't run \(.+\)\. Install Brega again\.$/);
  assert.ok(ran.out.endsWith("\n3 parts aren't in order.\n"));
  assert.ok(!ran.out.includes(EM_DASH));
});

test("doctor says when Start and hand-offs won't find the Claude Code it found, and the connector stays in order (Batch 21, F-3)", (t) => {
  const places = installPlaces(t);
  install(places);
  // TASKS_CLAUDE names a stand-in in a throwaway folder: none of Start's places.
  const elsewhere = doctor(places);
  assert.equal(elsewhere.code, 0, elsewhere.out + elsewhere.err);
  assert.match(elsewhere.connector, inOrderAndStartWont(places.claude));
  assert.ok(elsewhere.out.endsWith("\nAll in order.\n"));
  // The same stand-in in ~/.local/bin of a throwaway home, where Start looks first: nothing more is said.
  const home = join(dirname(places.apps), "home");
  const own = join(home, ".local", "bin", "claude");
  mkdirSync(dirname(own), { recursive: true });
  copyFileSync(places.claude, own);
  chmodSync(own, 0o755);
  const there = runWith(places, places.link, ["doctor"], { HOME: home, TASKS_CLAUDE: own });
  assert.equal(there.status, 0, there.stdout + there.stderr);
  assert.match(there.stdout, /^The connector: in order\. Claude Code runs it from Brega in every new session, with \d+ tools\.$/m);
  assert.ok(!there.stdout.includes("won't find") && !elsewhere.out.includes(EM_DASH));
});

test("uninstalling removes Brega, the link and the connector, and leaves your tasks", (t) => {
  const places = installPlaces(t);
  install(places);
  assert.equal(runWith(places, places.link, ["add", "Renew passports"]).status, 0);
  const before = readdirSync(places.data).sort();

  const ran = runWith(places, places.installed.setup, ["--uninstall"]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(
    ran.stdout,
    [
      "Removed the connector from Claude Code.",
      `Removed the tasks command from ${places.bin}.`,
      `Removed Brega from ${places.apps}.`,
      `Your tasks are still in ${places.data}. Install Brega again and they are there.`,
      "",
    ].join("\n"),
  );
  assert.ok(!existsSync(places.installed.app));
  assert.ok(!existsSync(places.link));
  assert.deepEqual(places.registered(), {});
  assert.deepEqual(readdirSync(places.data).sort(), before, "the data folder is as it was");
  assert.deepEqual(openTestStore(t, places.data).listTasks(YOU).map((task) => task.title), ["Renew passports"]);

  // Installing again finds them.
  install(places);
  const listed = runWith(places, built.command, ["list"]);
  assert.match(listed.stdout, /T-1 +Renew passports/);
});

test("Brega's own scheduler, run as its launch agent runs it, works on the installed app alone; uninstalling unloads it and removes its file (Batch 38)", (t) => {
  const places = installPlaces(t);
  install(places);
  const standIn = launchctlStandIn(t);
  const env = { ...places.env, ...standIn.env };
  // Its file, as Settings writes it for the installed app.
  turnOn(env, places.installed.command);
  const file = join(standIn.agents, `${OWN_LABEL}.plist`);
  assert.equal(ownCommand(file), places.installed.command);
  // Its few lines, as launchd runs them: launchd's own PATH, no Node, no Homebrew, nothing due. The stand-ins come
  // first on it, so a broken build (a tasks that isn't runnable) waits no real minute and never reaches the real
  // launchctl (B38-S3). The rest of the environment is the test's, so the run is fenced as every test's is.
  const asLaunchd = { ...places.env, ...standIn.env, PATH: `${standIn.bin}:/usr/bin:/bin:/usr/sbin:/sbin`, [OWN_RUN_ENV]: "1" };
  const before = standIn.calls().length;
  const ran = spawnSync("/bin/sh", ["-c", OWN_SCRIPT, "sh", places.installed.command], { encoding: "utf8", env: asLaunchd });
  assert.equal(ran.status, 1, ran.stderr);
  assert.equal(ran.stdout, "No hand-offs are due.\n");
  assert.deepEqual(standIn.calls().slice(before), [], "no wait, and no launchctl");
  // The same with the installed tasks not runnable: the stand-ins are what ran, and its file and job are gone.
  chmodSync(places.installed.command, 0o644);
  const broken = spawnSync("/bin/sh", ["-c", OWN_SCRIPT, "sh", places.installed.command], { encoding: "utf8", env: asLaunchd });
  chmodSync(places.installed.command, 0o755);
  assert.equal(broken.status, 0, broken.stderr);
  assert.deepEqual(standIn.calls().slice(before), [
    ["sleep", "60"],
    ["launchctl", "bootout", `gui/${process.getuid!()}/${OWN_LABEL}`],
  ]);
  assert.ok(!existsSync(file));
  assert.deepEqual(standIn.loaded(), []);
  // On again, for uninstall to remove.
  turnOn(env, places.installed.command);

  const removed = runWith(places, places.installed.setup, ["--uninstall"], standIn.env);
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stdout, /^Removed the connector from Claude Code\.\nRemoved Brega's own scheduler for hand-offs\.\n/);
  assert.ok(!existsSync(file));
  assert.deepEqual(readdirSync(standIn.agents), [], "nothing left behind");
  assert.deepEqual(standIn.loaded(), []);
  assert.deepEqual(standIn.calls().at(-1), ["launchctl", "bootout", `gui/${process.getuid!()}/${OWN_LABEL}`]);
});

test("uninstalling leaves a command link that points somewhere else", (t) => {
  const places = installPlaces(t);
  install(places);
  rmSync(places.link);
  runWith(places, "/bin/ln", ["-s", "/usr/bin/true", places.link]);
  const ran = runWith(places, built.setup, ["--uninstall"]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /points somewhere else \(\/usr\/bin\/true\), so it was left\./);
  assert.equal(readlinkSync(places.link), "/usr/bin/true");
});

test("uninstalling removes the tasks connector only when it runs Brega's, and says so when it leaves one", (t) => {
  const places = installPlaces(t);
  install(places);
  const claude = (...args: string[]) => runWith(places, places.claude, ["mcp", ...args]);
  claude("remove", "--scope", "user", "tasks");
  const someoneElses = { type: "stdio", command: "/usr/local/bin/other-tasks", args: ["serve"] };
  claude("add-json", "--scope", "user", "tasks", JSON.stringify(someoneElses));
  const ran = runWith(places, built.setup, ["--uninstall"]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^Claude Code's connector called "tasks" doesn't run Brega's, so it was left\.\n/);
  assert.deepEqual(places.registered(), { tasks: { scope: "user", config: someoneElses } });
  // With none at all, it says so.
  claude("remove", "--scope", "user", "tasks");
  assert.match(runWith(places, built.setup, ["--uninstall"]).stdout, /^Claude Code had no connector called "tasks" to remove\.\n/);
});

test("B39-7: setup leaves a connector called tasks that isn't Brega's, registers nothing, says whose it seems to be and how to remove it, and does the rest", (t) => {
  const places = installPlaces(t);
  // Someone else's, registered at user scope before Brega came: a to-do service's, say.
  const theirs = { scope: "user", config: { type: "stdio", command: "/opt/other/bin/todo-mcp", args: ["serve"], env: { TODO_TOKEN: "made-up" } } };
  writeFileSync(join(dirname(places.claude), "claude-servers.json"), JSON.stringify({ tasks: theirs }));
  // Nothing to answer: setup runs unattended, so its input is closed.
  const ran = spawnSync(built.setup, [], { env: places.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
  assert.equal(ran.status, 2, ran.stderr);
  assert.match(ran.stdout, /^Put Brega in .+\nLinked the tasks command into .+\n$/, "the other steps are done");
  assert.equal(
    ran.stderr,
    `Claude Code already has a connector called "tasks" that runs /opt/other/bin/todo-mcp, not Brega's, so it was left and Brega's wasn't registered. To use Brega's, remove that one (claude mcp remove tasks), then run setup again.\n`,
  );
  assert.deepEqual(places.registered(), { tasks: theirs }, "theirs, as it was: its settings and key kept");
  assert.deepEqual(places.calls().map((args) => args.slice(0, 2).join(" ")), ["mcp get"], "only asked, never removed or added");
  assert.ok(!ran.stderr.includes("made-up"), "nothing of its settings but what it runs is said");
  assert.equal(readlinkSync(places.link), places.installed.command);

  // He removes it by hand, as it says: setup then registers Brega's.
  runWith(places, places.claude, ["mcp", "remove", "tasks", "--scope", "user"]);
  const again = runWith(places, places.installed.setup);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(places.registered().tasks!.config.command, places.installed.binary);
});

test("B39-7: an older Brega's connector, from an app since moved, counts as Brega's: setup replaces it as before", (t) => {
  const places = installPlaces(t);
  const moved = join(places.apps, "..", "Downloads", "Brega.app");
  const older = { scope: "user", config: { type: "stdio", command: join(moved, "Contents", "MacOS", "Brega"), args: [join(moved, "Contents", "Resources", "app", "dist", "connector.cjs")], env: { ELECTRON_RUN_AS_NODE: "1" } } };
  writeFileSync(join(dirname(places.claude), "claude-servers.json"), JSON.stringify({ tasks: older }));
  const ran = install(places);
  assert.match(ran.stdout, /\nRegistered the connector with Claude Code\. Sessions started from now on have it\.\n$/);
  assert.deepEqual(places.calls().map((args) => args.slice(0, 2).join(" ")), ["mcp get", "mcp remove", "mcp add-json"]);
  assert.deepEqual(places.registered().tasks!.config.command, places.installed.binary);
});

test("B39R-6: uninstalling removes an older Brega's connector, from an app since moved, as setup would replace it", (t) => {
  const places = installPlaces(t);
  install(places);
  const moved = join(places.apps, "..", "Downloads", "Brega.app");
  const older = { scope: "user", config: { type: "stdio", command: join(moved, "Contents", "MacOS", "Brega"), args: [join(moved, "Contents", "Resources", "app", "dist", "connector.cjs")], env: { ELECTRON_RUN_AS_NODE: "1" } } };
  writeFileSync(join(dirname(places.claude), "claude-servers.json"), JSON.stringify({ tasks: older }));
  const ran = runWith(places, places.installed.setup, ["--uninstall"]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^Removed the connector from Claude Code\.\n/);
  assert.deepEqual(places.registered(), {});
});

test("setup says when it replaced a link to something else, and a failed registration says to run setup again", (t) => {
  const places = installPlaces(t);
  runWith(places, "/bin/mkdir", [places.bin]);
  symlinkSync("/usr/bin/true", places.link);
  // A Claude Code that refuses to add it.
  const refusing = join(places.apps, "..", "claude-refusing");
  writeFileSync(refusing, `#!/bin/sh\nif [ "$2" = add-json ]; then echo "Config file is locked." >&2; exit 1; fi\nexec "${places.claude}" "$@"\n`);
  chmodSync(refusing, 0o755);
  const ran = runWith(places, built.setup, [], { TASKS_CLAUDE: refusing });
  assert.equal(ran.status, 2);
  assert.match(ran.stdout, /\nLinked the tasks command into .+, in place of a link to \/usr\/bin\/true\.\n$/);
  assert.equal(readlinkSync(places.link), places.installed.command);
  assert.equal(
    ran.stderr,
    "Claude Code didn't register the connector (it said: Config file is locked), so agents can't reach your tasks. Run setup again.\n",
  );
});

test("a step the Mac stops part way says so in plain words, and the other steps still say what they did", (t) => {
  const places = installPlaces(t);
  // A file where the command's folder would go.
  const blocker = join(places.apps, "..", "blocker");
  writeFileSync(blocker, "");
  const ran = runWith(places, built.setup, [], { TASKS_BIN_DIR: join(blocker, "bin") });
  assert.equal(ran.status, 2);
  assert.match(ran.stdout, /^Put Brega in .+\nRegistered the connector with Claude Code\. Sessions started from now on have it\.\n$/);
  assert.equal(ran.stderr, `Couldn't link the tasks command into ${join(blocker, "bin")}: a file is in the way of a folder.\n`);
});

test("an old copy that can't be removed after an upgrade is named, and the command and connector are still set up", (t) => {
  const places = installPlaces(t);
  install(places);
  rmSync(places.link);
  // One of the installed copy's files locked, so the copy put aside can't be removed.
  const locked = join(places.installed.app, "Contents", "Resources", "app", "package.json");
  const aside = join(places.apps, `.${APP_NAME}.app.old`);
  runWith(places, "/usr/bin/chflags", ["uchg", locked]);
  try {
    const ran = runWith(places, built.setup);
    assert.equal(ran.status, 2);
    assert.match(ran.stdout, /^Put Brega in .+\nLinked the tasks command into .+\nRegistered the connector with Claude Code\. Sessions started from now on have it\.\n$/);
    assert.equal(ran.stderr, `The old copy of Brega couldn't be removed (the Mac didn't allow it). It is at ${aside}: remove it before you next run setup.\n`);
    assert.equal(readlinkSync(places.link), places.installed.command);
    assert.equal(plist(places.installed.infoPlist).CFBundleIdentifier, "app.brega.tasks");
  } finally {
    runWith(places, "/usr/bin/chflags", ["-R", "nouchg", places.apps]);
  }
});

test("uninstalling moves Brega aside first, so one the Mac stops part way leaves nothing half removed in Applications", (t) => {
  const places = installPlaces(t);
  install(places);
  const locked = join(places.installed.app, "Contents", "Resources", "app", "package.json");
  const aside = join(places.apps, `.${APP_NAME}.app.old`);
  runWith(places, "/usr/bin/chflags", ["uchg", locked]);
  try {
    const ran = runWith(places, built.setup, ["--uninstall"]);
    assert.equal(ran.status, 2);
    assert.match(ran.stdout, /^Removed the connector from Claude Code\.\nRemoved the tasks command from .+\nYour tasks are still in /);
    assert.equal(ran.stderr, `Took Brega out of ${places.apps}, but couldn't remove all of it (the Mac didn't allow it). What is left is at ${aside}: run setup --uninstall again to remove it.\n`);
    assert.deepEqual(readdirSync(places.apps), [`.${APP_NAME}.app.old`], "no Brega.app is left in Applications");
  } finally {
    runWith(places, "/usr/bin/chflags", ["-R", "nouchg", places.apps]);
  }
  // Run again once the Mac allows it, it finishes the job.
  const again = runWith(places, built.setup, ["--uninstall"]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`\\nRemoved what was left of Brega from ${places.apps}\\.\\n`));
  assert.deepEqual(readdirSync(places.apps), []);
});

test("pointed at a data folder sealed when the tasks moved, setup, the command and doctor refuse it, and change nothing (Batch 19)", (t) => {
  const places = installPlaces(t);
  install(places);
  assert.equal(runWith(places, places.link, ["add", "Renew passports"]).status, 0);
  const file = join(places.data, "tasks.db");
  const sealing = new DatabaseSync(file);
  const { user_version: version } = sealing.prepare("PRAGMA user_version").get() as { user_version: number };
  sealing.exec(`PRAGMA user_version = ${SEALED + version}`);
  sealing.close();
  const rows = () => {
    const db = new DatabaseSync(file);
    try {
      return JSON.stringify([db.prepare("PRAGMA user_version").get(), db.prepare("SELECT * FROM tasks").all(), db.prepare("SELECT * FROM trail").all()]);
    } finally {
      db.close();
    }
  };
  const before = rows();
  const sealedWords = `${places.data} holds your tasks as they were before they moved to a new folder, sealed so nothing more is written there. Setup changed nothing. Point TASKS_DATA_DIR at the new folder, or leave it unset.\n`;

  for (const args of [[], ["--uninstall"]]) {
    const ran = runWith(places, places.installed.setup, args);
    assert.equal(ran.status, 2, args.join(" "));
    assert.equal(ran.stderr, sealedWords);
    assert.equal(ran.stdout, "");
  }
  assert.ok(existsSync(places.installed.app), "Brega is still installed");
  assert.equal(readlinkSync(places.link), places.installed.command, "the command is still linked");
  assert.ok(places.registered().tasks, "the connector is still registered");

  const listed = runWith(places, places.link, ["list"]);
  assert.equal(listed.status, 2);
  assert.equal(listed.stderr, `Your tasks moved to a new folder when Brega was updated, and this program still uses the old one (${places.data}), so nothing was changed. Start this session or program again.\n`);

  const checked = doctor(places);
  assert.equal(checked.code, 2);
  assert.equal(checked.tasks, `Your tasks: not in order. The file at ${join(places.data, "tasks.db")} is from before your tasks moved to a new folder, sealed so nothing more is written there. Point TASKS_DATA_DIR at the new folder, or leave it unset.`);
  assert.equal(rows(), before, "still sealed, and nothing written");
  assert.ok(!sealedWords.includes(EM_DASH) && !checked.tasks.includes(EM_DASH));
});

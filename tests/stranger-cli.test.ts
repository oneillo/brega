// Batch 14, item 3: the command line on a Mac that is not the owner's, and
// on one laid out like the owner's, each a made-up home (stranger-macs.ts).
// - None of the owner's tools (no Rex, no Claude Code, no agents folder, no
//   heartbeat, only /usr/bin:/bin on the PATH): tasks are added, listed,
//   deferred, finished and shown; an agent the Mac lacks is refused; a due
//   hand-off isn't started, and the words say Rex isn't on this Mac and where
//   to get it, not that it isn't running. Nothing changes. With Rex and
//   Claude Code but no work-folder file, a hand-off doesn't start: it is
//   tried once more, then comes back with the reason.
// - Laid out like the owner's: a hand-off started by `tasks start-handoffs` runs in
//   the workspace, with the guard exactly as it was before Batch 14.
// - The repo's own command finds Node 24 beyond Homebrew's one place, and
//   says so plainly when there is none (S-4).
// Stand-ins for Rex and Claude Code only; nothing real is started.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { REX_MISSING } from "../src/launch/index.ts";
import { NEEDS_WORK_FOLDER } from "../src/launch/setup.ts";
import { handoffsStarter } from "../src/launch/scheduler.ts";
import { BIN, storeIn, tasks, withTestNode } from "./helpers/cli-run.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually } from "./helpers/window.ts";
import { guardBefore, likeOwners, stranger, WORKSPACE, type MadeUpMac } from "./stranger-macs.ts";
import { cli as YOU } from "./helpers/store-setup.ts";

const strangerEnv = (mac: MadeUpMac): Record<string, string> => ({
  HOME: mac.home,
  PATH: "/usr/bin:/bin",
  TASKS_REX: join(mac.home, "Library", "Application Support", "com.superlogical.rex", "rex"),
  TASKS_CLAUDE: join(mac.home, ".local", "bin", "claude"),
  TASKS_AGENTS_DIR: join(mac.home, ".claude", "agents"),
});

test("on a Mac with none of the owner's tools, the command line adds, lists, defers, finishes and shows, and refuses an agent it lacks", (t) => {
  const mac = stranger(scratchFolder(t));
  const env = strangerEnv(mac);
  const added = tasks(mac.data, ["add", "Water the plants", "--due", "today"], env);
  assert.equal(added.code, 0, added.err);
  assert.equal(added.out, "Added T-1: Water the plants\n");
  assert.equal(tasks(mac.data, ["add", "Call the bank", "--defer", "tomorrow"], env).code, 0);
  const listed = tasks(mac.data, ["list"], env);
  assert.equal(listed.code, 0, listed.err);
  assert.match(listed.out, /T-1 +Water the plants/);
  assert.doesNotMatch(listed.out, /Call the bank/, "deferred, so off the list");
  assert.match(tasks(mac.data, ["list", "--deferred"], env).out, /T-2 +Call the bank/);
  assert.equal(tasks(mac.data, ["done", "T-1"], env).code, 0);
  const shown = tasks(mac.data, ["show", "T-1"], env);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /done/i);
  const writer = tasks(mac.data, ["add", "Draft a post", "--suggest", "writer"], env);
  assert.equal(writer.code, 2);
  assert.equal(writer.err, 'This Mac has no agent called "writer". Use one it has: claude.\n');
});

test("on a Mac without Rex, a due hand-off isn't started: the words say Rex isn't on this Mac and where to get it, and nothing changes", (t) => {
  const mac = stranger(scratchFolder(t));
  const env = strangerEnv(mac);
  const store = storeIn(t, mac.data);
  const task = store.addTask(YOU, { title: "Sort the receipts" });
  store.handOff(YOU, task.id, "claude");
  assert.equal(handoffsStarter({ ...process.env, ...env, TASKS_DATA_DIR: mac.data }), false, "nothing here starts hand-offs yet");

  const ran = tasks(mac.data, ["start-handoffs"], env);
  assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `${REX_MISSING}\n`]);
  assert.equal(REX_MISSING, "Rex isn't on this Mac, so nothing was started. Get it at https://www.superlogical.com/rex");
  assert.deepEqual(store.sessions(YOU), [], "no session");
  assert.equal(store.getTask(YOU, task.id).who, "claude", "still handed off");
  assert.equal(store.handoffsDue({ kind: "app", why: "checking" }).length, 1, "and still due");
  // Running it at all is a sign something does: for 2 hours, the window says nothing.
  assert.equal(handoffsStarter({ ...process.env, ...env, TASKS_DATA_DIR: mac.data }), true);
});

test("on a Mac with Rex and Claude Code but no work-folder file, a hand-off doesn't start: it is tried once more, then back with you, saying why", (t) => {
  const mac = stranger(scratchFolder(t));
  const stand = standIns(t);
  const env = { ...stand.env(), HOME: mac.home, PATH: "/usr/bin:/bin" };
  const store = storeIn(t, mac.data);
  const task = store.addTask(YOU, { title: "Sort the receipts" });
  store.handOff(YOU, task.id, "writer");

  const first = tasks(mac.data, ["start-handoffs"], env);
  assert.deepEqual([first.code, first.out, first.err], [2, "", `Couldn't start Writer on ${task.ref}: ${NEEDS_WORK_FOLDER}. It will be tried again at the next check.\n`]);
  const second = tasks(mac.data, ["start-handoffs"], env);
  assert.deepEqual([second.code, second.out, second.err], [2, "", `Couldn't start Writer on ${task.ref}: ${NEEDS_WORK_FOLDER}. It is back with you.\n`]);
  // What you can do, in the words Settings uses, not a file you never see (B40-5).
  assert.equal(NEEDS_WORK_FOLDER, "choose where sessions work first, in Brega's Settings");
  const now = store.getTask(YOU, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt], ["open", null, null], "back with you");
  assert.equal(stand.rexState().panes.length, 0, "nothing opened in Rex");
  assert.deepEqual(stand.claudeCalls(), [], "no agent was started");
});

test("on a home laid out like the owner's, a hand-off runs in the workspace with the guard exactly as it was before", async (t) => {
  const mac = likeOwners(scratchFolder(t));
  const stand = standIns(t);
  const env = { ...stand.env(), HOME: mac.home, PATH: "/usr/bin:/bin" };
  const store = storeIn(t, mac.data);
  const task = store.addTask(YOU, { title: "Draft the newsletter" });
  store.handOff(YOU, task.id, "writer");

  const ran = tasks(mac.data, ["start-handoffs"], env);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, `Started Writer on ${task.ref} in Rex: Draft the newsletter\n`);
  const call = (await eventually(() => stand.claudeCalls()[0], 15_000, "claude started in its pane"))!;
  const work = join(mac.home, WORKSPACE);
  assert.equal(call.cwd, realpathSync(work), "in the workspace, as before");
  const settings = JSON.parse(call.args[call.args.indexOf("--settings") + 1]!);
  assert.deepEqual(settings, guardBefore(mac.data, { work, home: mac.home }), "the guard, as before");
  assert.ok(settings.sandbox.filesystem.denyWrite.includes(mac.heartbeat!), "the heartbeat's home among it");
});

test("the repo's command finds Node 24 in Homebrew's two places, then on the PATH, and says plainly when there is none", (t) => {
  const script = readFileSync(BIN, "utf8");
  // On the owner's Mac, the same Node as before: Homebrew's node@24 for Apple silicon comes first.
  assert.match(script, /^places=\(\/opt\/homebrew\/opt\/node@24\/bin\/node \/usr\/local\/opt\/node@24\/bin\/node\)$/m);

  // A copy of it whose two places are missing, with a starting file that says which Node ran it.
  const root = scratchFolder(t);
  const repo = join(root, "repo");
  mkdirSync(join(repo, "bin"), { recursive: true });
  mkdirSync(join(repo, "src", "cli"), { recursive: true });
  writeFileSync(join(repo, "bin", "tasks"), script.replace(/^places=\(.*\)$/m, `places=(${root}/a/node ${root}/b/node)`));
  chmodSync(join(repo, "bin", "tasks"), 0o755);
  writeFileSync(join(repo, "src", "cli", "main.ts"), 'console.log("ran on " + process.version);\n');
  // An old Node on the PATH.
  mkdirSync(join(root, "old"));
  writeFileSync(join(root, "old", "node"), "#!/bin/sh\necho v22.3.0\n");
  chmodSync(join(root, "old", "node"), 0o755);
  const run = (path: string) => spawnSync(join(repo, "bin", "tasks"), ["help"], { env: { HOME: root, PATH: path }, encoding: "utf8" });

  for (const path of ["/usr/bin:/bin", `${root}/old:/usr/bin:/bin`]) {
    const none = run(path);
    assert.deepEqual([none.status, none.stdout], [2, ""], path);
    assert.equal(none.stderr, `This command needs Node 24 or newer, and found none (looked in ${root}/a/node, ${root}/b/node, and for node on the PATH).\n`);
  }
  // This test's own Node (24 or newer) on the PATH: used.
  const found = run(`${dirname(process.execPath)}:/usr/bin:/bin`);
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout, `ran on ${process.version}\n`);
  // In one of Homebrew's places: used before the PATH.
  mkdirSync(join(root, "b"));
  writeFileSync(join(root, "b", "node"), `#!/bin/sh\nexec ${process.execPath} "$@"\n`);
  chmodSync(join(root, "b", "node"), 0o755);
  const homebrew = run(`${root}/old:/usr/bin:/bin`);
  assert.equal(homebrew.status, 0, homebrew.stderr);
  assert.equal(homebrew.stdout, `ran on ${process.version}\n`);
});

test("the tests run the command on their own Node when Homebrew's places hold none, whatever bare PATH a test gives", (t) => {
  // A copy of the command whose Homebrew places are made up and empty, on this repo's own files.
  const root = scratchFolder(t);
  const repo = join(root, "repo");
  mkdirSync(join(repo, "bin"), { recursive: true });
  symlinkSync(join(dirname(BIN), "..", "src"), join(repo, "src"));
  const copy = join(repo, "bin", "tasks");
  writeFileSync(copy, readFileSync(BIN, "utf8").replace(/^places=\(.*\)$/m, `places=(${root}/homebrew/opt/node@24/bin/node ${root}/usr-local/opt/node@24/bin/node)`));
  chmodSync(copy, 0o755);
  const data = join(root, "data");
  mkdirSync(data);

  // Run as a test runs it, with only /usr/bin:/bin given: it works.
  const added = tasks(data, ["add", "Water the plants"], { PATH: "/usr/bin:/bin" }, copy);
  assert.deepEqual([added.code, added.out], [0, "Added T-1: Water the plants\n"], added.err);
  assert.equal(withTestNode("/usr/bin:/bin"), `/usr/bin:/bin:${dirname(process.execPath)}`);
  assert.equal(withTestNode(`${dirname(process.execPath)}:/usr/bin`), `${dirname(process.execPath)}:/usr/bin`, "not twice");
  // Without the tests' Node on the PATH, the same copy finds none: that is what the helper adds.
  const bare = spawnSync(copy, ["list"], { env: { HOME: root, PATH: "/usr/bin:/bin", TASKS_DATA_DIR: data }, encoding: "utf8" });
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /^This command needs Node 24 or newer/);
});

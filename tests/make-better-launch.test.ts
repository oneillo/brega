// Batch 8's fixes in starting sessions and the hand-off job:
// - M-4: Rex's list of panes is believed only in the shape Rex prints it
//   today. Another shape is read as "Rex can't be asked", so nothing is ended.
// - M-2: `tasks start-handoffs`, which the heartbeat runs every half hour,
//   makes the day's copy when it is missing, so a day the app stays closed
//   is copied too. A copy that fails says so and changes nothing else.
// - M-20: the direction controls a first message shows as codes.
// - M-26: a hand-off is not started twice when its starter stops.
// With stand-ins for rex and claude and throwaway data folders.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { endGoneSessions, startOnTask } from "../src/launch/index.ts";
import { firstMessage } from "../src/launch/message.ts";
import { livePanes } from "../src/launch/rex.ts";
import { localDay } from "../src/store/inputs.ts";
import { failedStartWords, stateOf, stateWords } from "../src/renderer/start/state.ts";
import type { Store, TaskId } from "../src/store/index.ts";
import type { Detail } from "../src/window/contract.ts";
import { ROOT, standIns, type StandIns } from "./helpers/launch-standins.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { storeIn, tasks } from "./helpers/cli-run.ts";
import { eventually } from "./helpers/window.ts";
import { setHandoffTimeBehindTheStore } from "./helpers/cli-database.ts";
import { app, fakeClock, MINUTE, scratchStore, window } from "./helpers/store-setup.ts";

// M-4 ------------------------------------------------------------------------

/** A stand-in rex that answers `block ls` with `printed`, and is the usual stand-in for every other call. */
function rexPrinting(stand: StandIns, name: string, printed: string): string {
  const rex = join(stand.folder, `rex-${name}`);
  writeFileSync(rex, `#!/bin/sh\ncase "$1 $2" in "block ls") printf '%s' '${printed}' ;; *) exec "${stand.rex}" "$@" ;; esac\n`);
  chmodSync(rex, 0o755);
  return rex;
}

/** Two live sessions whose panes Rex has open: a hand-off nobody watches, and one the person started. */
function twoRunning(t: test.TestContext) {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t);
  const a = store.addTask(window, { title: "A hand-off that is running" });
  store.handOff(window, a.id, "writer");
  store.setSessionPlace(app("noting where a session runs"), store.startSession(app("its time has come"), a.id, "writer", { handoff: true }).session.id, "block:here-1");
  const b = store.addTask(window, { title: "A session he is watching" });
  store.setSessionPlace(window, store.startSession(window, b.id, "writer").session.id, "block:here-2");
  return { stand, store, folder };
}

const TODAY = "block:here-1\nblock:here-2\n";
const OTHER_SHAPES = [
  ["under a heading, with a second column", "BLOCK         SESSION\nblock:here-1  session:tasks\nblock:here-2  session:tasks\n"],
  ["as JSON", '{"blocks":[{"block_id":"block:here-1"},{"block_id":"block:here-2"}]}\n'],
  ["as IDs without block:", "here-1\nhere-2\n"],
] as const;

test("M-4: Rex's list as it prints it today, one full pane ID a line, is read, and both running sessions are kept", async (t) => {
  const { stand, store, folder } = twoRunning(t);
  const rex = rexPrinting(stand, "today", TODAY);
  assert.deepEqual(await livePanes(rex), new Set(["block:here-1", "block:here-2"]));
  assert.deepEqual(await endGoneSessions(store, stand.setup(folder, { rex })), []);
  assert.equal(store.sessions(window, { live: true }).length, 2);
  assert.deepEqual(store.handoffsDue(window), []);
});

for (const [shape, printed] of OTHER_SHAPES) {
  test(`M-4: Rex's list ${shape} is read as "Rex can't be asked": no running session is ended and no hand-off is due again`, async (t) => {
    const { stand, store, folder } = twoRunning(t);
    const rex = rexPrinting(stand, "other", printed);
    assert.equal(await livePanes(rex), null);
    assert.deepEqual(await endGoneSessions(store, stand.setup(folder, { rex })), []);
    assert.equal(store.sessions(window, { live: true }).length, 2, "both still running");
    assert.deepEqual(store.handoffsDue(window), [], "nothing to start a second time");
  });
}

test("M-4: an empty list still means Rex has no panes: both sessions are ended as gone", async (t) => {
  const { stand, store, folder } = twoRunning(t);
  const rex = rexPrinting(stand, "none", "");
  assert.deepEqual(await livePanes(rex), new Set());
  const ended = await endGoneSessions(store, stand.setup(folder, { rex }));
  assert.equal(ended.length, 2);
  assert.equal(store.sessions(window, { live: true }).length, 0);
});

// M-2 ------------------------------------------------------------------------

const you = window;

/** The copies in a data folder, and the day names it may have now (a test can run across midnight). */
function copiesIn(dir: string): string[] {
  return readdirSync(join(dir, "copies")).sort();
}
const todaysNames = (before: Date) => new Set([before, new Date()].map((d) => `tasks-${localDay(d)}.db`));

/** Makes the copies folder a plain file, so no copy can be made there. */
function breakCopies(dir: string): void {
  writeFileSync(join(dir, "copies"), "not a folder\n");
}

/** The one line a copy that failed says on stderr. */
const COPY_FAILED = /^Couldn't make today's copy of your tasks[^\n]*\.\n$/;

test("M-2: start-handoffs makes the day's copy when it is missing, says nothing about it, and answers as before", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  store.addTask(you, { title: "Pay the rent" });
  const before = new Date();

  const ran = tasks(dir, ["start-handoffs"]);
  assert.deepEqual([ran.code, ran.out, ran.err], [1, "No hand-offs are due.\n", ""]);
  const [copy, ...more] = copiesIn(dir);
  assert.deepEqual(more, [], "one copy");
  assert.ok(todaysNames(before).has(copy!), `named by today: ${copy}`);
  const db = new DatabaseSync(join(dir, "copies", copy!), { readOnly: true });
  try {
    assert.deepEqual(db.prepare("SELECT title FROM tasks").all().map((r) => r.title), ["Pay the rent"], "the copy holds the tasks");
  } finally {
    db.close();
  }

  // The next check finds it made, and leaves it as it is.
  const made = statSync(join(dir, "copies", copy!)).mtimeMs;
  const again = tasks(dir, ["start-handoffs"]);
  assert.deepEqual([again.code, again.out, again.err], [1, "No hand-offs are due.\n", ""]);
  assert.deepEqual(copiesIn(dir), [copy]);
  assert.equal(statSync(join(dir, "copies", copy!)).mtimeMs, made);
});

test("M-2: a copy that fails says so in one line on stderr, and nothing due still exits 1, in words and in JSON", (t) => {
  const dir = scratchFolder(t);
  storeIn(t, dir).addTask(you, { title: "Pay the rent" });
  breakCopies(dir);

  const plain = tasks(dir, ["start-handoffs"]);
  assert.equal(plain.code, 1, plain.err);
  assert.equal(plain.out, "No hand-offs are due.\n");
  assert.match(plain.err, COPY_FAILED);

  const json = tasks(dir, ["start-handoffs", "--json"]);
  assert.equal(json.code, 1, json.err);
  assert.deepEqual(JSON.parse(json.out).started, []);
  assert.match(json.err, COPY_FAILED);
});

test("M-2: a copy that fails doesn't change a run that started a hand-off: exit 0, and the start is still the first line", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("exit");
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const task = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, task.id, "writer", new Date(Date.now() + 60_000));
  setHandoffTimeBehindTheStore(store.file, task.id, new Date(Date.now() - 1_000));
  breakCopies(dir);

  const ran = tasks(dir, ["start-handoffs"], { ...stand.handoffEnv(dir), PATH: "/usr/bin:/bin" });
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, `Started Writer on ${task.ref} in Rex: Draft the newsletter\n`);
  assert.match(ran.err, COPY_FAILED);
  await eventually(() => stand.claudeCalls().length === 1, 10_000, "claude to be started");
  stand.release();
});

// M-20 -----------------------------------------------------------------------

/** The controls that turn text right to left, by their numbers, so this file holds none of them itself. */
const DIRECTION_CONTROLS = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];

test("M-20: each direction control in a task's title, notes or trail reaches the first message only as its code", (t) => {
  const { store } = scratchStore(t);
  const made = store.addTask(window, { title: "Read the letter" });
  store.addTrailLine(window, made.id, "Started reading.");
  const { session } = store.startSession(window, made.id, "writer");
  for (const n of DIRECTION_CONTROLS) {
    const c = String.fromCodePoint(n);
    const code = `\\u${n.toString(16)}`;
    // The store takes them out of what it is given, so they are put in here as if they had got past it.
    const task = { ...store.getTask(window, made.id), title: `Read ${c}the letter`, notes: `Line ${c}one` };
    const trail = store.trail(window, made.id).map((line) => ({ ...line, text: `Step ${c}one` }));
    const message = firstMessage(task, trail, session);
    assert.ok(!message.includes(c), `U+${n.toString(16)} is taken out`);
    assert.ok(message.includes(`Read ${code}the letter`), `U+${n.toString(16)} in the title shows as ${code}`);
    assert.ok(message.includes(`Line ${code}one`), `U+${n.toString(16)} in the notes shows as ${code}`);
    assert.ok(message.includes(`Step ${code}one`), `U+${n.toString(16)} in a trail line shows as ${code}`);
  }
});

// M-26 -----------------------------------------------------------------------
// A session's pane is noted as soon as Rex answers with it, before the wait
// for its program, so a starter that stops in that wait (Brega quits, or the
// heartbeat stops the half-hourly check) can't leave a running session with
// no pane, to be ended five minutes later as "never opened" and its hand-off
// started a second time beside it. A tab whose program never starts is still
// told in the window as a start that didn't happen.

/** The task's details as the window gets them (src/main/ipc.ts, detailOf), for the words the window shows. */
function detailFrom(store: Store, id: TaskId): Detail {
  const task = store.getTask(window, id);
  const trail = store.trail(window, id);
  const [last] = store.sessions(window, { taskId: id, limit: 1 });
  const running = last && last.endedAt === null ? last : null;
  const stopped = last && last.endedUnfinished === true ? { session: last, lastLine: null } : null;
  return { task, trail, running, stopped, startWith: "writer", agents: [{ name: "writer", label: "Writer", about: "" }], guess: null, madeIn: null, links: [] } as unknown as Detail;
}
const windowSays = (store: Store, id: TaskId) => {
  const state = stateOf(detailFrom(store, id), new Date());
  return state === null ? null : stateWords(state, localDay(new Date()));
};

/** A pane program that waits for a "go" file in its folder before it runs the real one, so a test can stop the starter while it waits. */
function heldPane(stand: StandIns): { pane: string; go: () => void } {
  const pane = join(stand.folder, "held-pane.mjs");
  const real = pathToFileURL(join(ROOT, "src", "launch", "pane.ts")).href;
  writeFileSync(
    pane,
    `import { existsSync } from "node:fs";\nconst go = ${JSON.stringify(join(stand.folder, "go"))};\nconst giveUp = Date.now() + 30_000;\nwhile (!existsSync(go)) {\n  if (Date.now() > giveUp) process.exit(1);\n  await new Promise((r) => setTimeout(r, 50));\n}\nawait import(${JSON.stringify(real)});\n`,
  );
  return { pane, go: () => writeFileSync(join(stand.folder, "go"), "") };
}

/** The half-hourly check's start of one hand-off, in a program of its own that the test can stop. */
function starterProgram(stand: StandIns): string {
  const file = join(stand.folder, "starter.mjs");
  const url = (path: string) => JSON.stringify(pathToFileURL(join(ROOT, path)).href);
  writeFileSync(
    file,
    `import { openStore, databaseFile } from ${url("src/store/index.ts")};\nimport { startOnTask } from ${url("src/launch/index.ts")};\nconst [folder, setup, id] = process.argv.slice(2);\nconst store = openStore(databaseFile(folder));\nawait startOnTask(store, JSON.parse(setup), { kind: "app", why: "its hand-off was due" }, Number(id), "writer", { handoff: true });\nstore.close();\n`,
  );
  return file;
}

test("M-26: a hand-off whose starter is stopped once its tab is open runs on: not ended as never opened, not due again, and the window shows it running", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const clock = fakeClock(new Date());
  const { store, folder } = scratchStore(t, { clock });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  store.handOff(window, task.id, "writer");
  const held = heldPane(stand);
  const setup = stand.setup(folder, { pane: held.pane });

  const starter = spawn(process.execPath, [starterProgram(stand), folder, JSON.stringify(setup), String(task.id)], { env: childEnv(folder), stdio: "ignore" });
  const gone = new Promise((resolve) => starter.once("exit", resolve));
  t.after(() => starter.kill("SIGKILL"));
  await eventually(() => stand.rexState().panes.length === 1, 15_000, "Rex to have the session's pane");
  // Stopped as soon as it can be: once the pane is noted, or 2 seconds after Rex made it (never, before this fix, while the program waits).
  await eventually(() => store.sessions(window, { taskId: task.id })[0]?.place != null, 2_000).catch(() => false);
  starter.kill("SIGKILL");
  await gone;

  // The program in the pane starts after all, and the agent works.
  held.go();
  await eventually(() => stand.claudeCalls().length === 1, 10_000, "claude to start in the pane");
  const [session] = store.sessions(window, { taskId: task.id });
  assert.equal(session!.place, stand.rexState().panes[0]!.block_id, "its pane is noted");

  clock.set(new Date(Date.now() + 6 * MINUTE));
  assert.deepEqual(await endGoneSessions(store, setup), [], "nothing is ended");
  assert.equal(store.sessions(window, { live: true }).length, 1, "one session, still running");
  assert.equal(store.getTask(window, task.id).status, "in_progress");
  assert.deepEqual(store.handoffsDue(window), [], "the hand-off is not due a second time");
  assert.deepEqual(windowSays(store, task.id), ["In progress with Writer"]);
  assert.ok(detailFrom(store, task.id).running?.place, "Show in Rex is offered");
});

test("M-26: a tab whose program never starts has its pane noted and closed, and the window still says it didn't start", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const stuck = join(stand.folder, "stuck.js");
  writeFileSync(stuck, "setTimeout(() => {}, 60_000);\n");
  const result = await startOnTask(store, stand.setup(folder, { pane: stuck, startWaitMs: 1000 }), window, task.id, "writer");
  assert.equal(result.ok ? null : failedStartWords("Writer", result.message), "Writer didn't start: its session didn't start in Rex within 1 second. Try again.");
  const [session] = store.sessions(window, { taskId: task.id });
  assert.equal(session!.place, stand.rexState().panes[0]!.block_id, "its pane was noted as soon as Rex opened it");
  assert.notEqual(session!.endedAt, null);
  assert.deepEqual(windowSays(store, task.id), ["Writer didn't start. The trail says why."]);
});

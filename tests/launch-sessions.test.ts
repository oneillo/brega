// Sessions after they start: one whose tab in Rex is gone (a power cut, a
// crash) is ended so its task comes back, and "Show in Rex" brings a live
// one's tab forward, the one time the app brings Rex to the front. With the
// stand-ins for rex, claude and open (helpers/launch-standins.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { endGoneSessions, NOT_SWITCHED, notSwitchedWords, showInRex, startOnTask } from "../src/launch/index.ts";
import type { Store } from "../src/store/index.ts";
import { snapshot } from "./helpers/connector-client.ts";
import { standIns, type StandIns } from "./helpers/launch-standins.ts";
import { eventually } from "./helpers/window.ts";
import { MINUTE, scratchStore, window } from "./helpers/store-setup.ts";

/** Rex, as the stand-in keeps it, with these panes: alive ones run this test's own process, gone ones are closed. */
function rexHas(stand: StandIns, panes: { block: string; alive: boolean }[]): void {
  const state = {
    sessions: [{ session_id: "session:tasks", label: "Tasks" }],
    panes: panes.map((p) => ({ block_id: p.block, session_id: "session:tasks", window_id: `window:${p.block}`, label: "A task", pid: process.pid, run: [], cwd: null, closed: !p.alive })),
    n: 100,
  };
  writeFileSync(join(stand.folder, "rex-state.json"), JSON.stringify(state));
}

function sessionOn(store: Store, title: string, place: string | null) {
  const task = store.addTask(window, { title });
  const { session } = store.startSession(window, task.id, "writer");
  if (place) store.setSessionPlace(window, session.id, place);
  return { task, session };
}

test("a session whose tab is gone, or never opened, is ended and its task comes back; the others are left", async (t) => {
  const stand = standIns(t);
  const { store, clock, folder } = scratchStore(t);
  rexHas(stand, [
    { block: "block:here", alive: true },
    { block: "block:gone", alive: false },
  ]);
  const here = sessionOn(store, "Still running", "block:here");
  const gone = sessionOn(store, "Its tab was closed while the app was off", "block:gone");
  const never = sessionOn(store, "Its tab never opened", null);
  clock.advance(4 * MINUTE);
  const young = sessionOn(store, "Its tab is still opening", null);
  clock.advance(2 * MINUTE);

  const ended = await endGoneSessions(store, stand.setup(folder));
  assert.deepEqual(ended.map((s) => s.id).sort(), [gone.session.id, never.session.id]);
  const live = store.sessions(window, { live: true }).map((s) => s.id).sort();
  assert.deepEqual(live, [here.session.id, young.session.id]);
  for (const [one, why] of [
    [gone, "its tab in Rex is gone"],
    [never, "its tab in Rex never opened"],
  ] as const) {
    const task = store.getTask(window, one.task.id);
    assert.deepEqual([task.status, task.who], ["open", null]);
    const line = store.trail(window, one.task.id).at(-1)!;
    assert.equal(line.by.kind, "app");
    assert.equal(line.text, `Session ${one.session.ref} (Writer) ended before ${one.task.ref} was done, so it is back with you (${why}).`);
  }
});

test("when Rex can't be asked, no session is ended", async (t) => {
  const stand = standIns(t);
  const { store, clock, folder } = scratchStore(t);
  sessionOn(store, "Its tab was closed", "block:gone");
  sessionOn(store, "Its tab never opened", null);
  clock.advance(10 * MINUTE);
  stand.rexMode({ down: true });
  const before = snapshot(store);
  assert.deepEqual(await endGoneSessions(store, stand.setup(folder)), []);
  assert.equal(snapshot(store), before);
  assert.equal(store.sessions(window, { live: true }).length, 2);
});

test("Start ends a gone session first, so a task whose tab was lost can be started again", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  stand.claudeMode("wait");
  rexHas(stand, [{ block: "block:gone", alive: false }]);
  const { task, session } = sessionOn(store, "Draft the blog intro", "block:gone");
  const again = await startOnTask(store, stand.setup(folder), window, task.id, "writer");
  assert.ok(again.ok, again.ok ? "" : again.message);
  assert.notEqual(again.session.id, session.id);
  assert.notEqual(store.sessions(window, { taskId: task.id }).find((s) => s.id === session.id)!.endedAt, null);
});

test("Show in Rex brings the session's tab forward, then Rex itself", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  stand.claudeMode("wait");
  const setup = stand.setup(folder);
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const started = await startOnTask(store, setup, window, task.id, "writer");
  assert.ok(started.ok);
  const pane = stand.rexState().panes[0]!;
  const before = stand.rexCalls().length;

  assert.deepEqual(await showInRex(store, setup, window, started.session.id), { ok: true });
  const calls = stand.rexCalls().slice(before).map((c) => c.args.filter((a) => a !== "--autostart=false"));
  assert.deepEqual(calls, [
    ["block", "inspect", pane.block_id, "--json"],
    ["focus", "-s", pane.session_id, pane.block_id],
    ["do", "session.select", `session_id=${pane.session_id}`, `window_id=${pane.window_id}`],
  ]);
  assert.deepEqual(stand.openCalls(), [{ args: ["-b", "com.superlogical.rex"] }]);

  // Once it has ended, there is nothing to show.
  stand.release();
  await eventually(() => store.sessions(window, { live: true }).length === 0, 10_000, "the session to end");
  assert.deepEqual(await showInRex(store, setup, window, started.session.id), { ok: false, code: "failed", message: "Session S-1 has ended." });
  assert.equal(stand.openCalls().length, 1, "Rex wasn't brought forward again");
});

test("Show in Rex when Rex's window won't switch tabs: Rex still comes forward, and it says which tab and how to fix it (feedback 2026-11-22)", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  stand.claudeMode("wait");
  const setup = stand.setup(folder);
  // Two tasks started, so the one asked for is the second tab of the session.
  const first = store.addTask(window, { title: "Plan the week" });
  const task = store.addTask(window, { title: "Garden: order seeds" });
  assert.ok((await startOnTask(store, setup, window, first.id, "writer")).ok);
  const started = await startOnTask(store, setup, window, task.id, "writer");
  assert.ok(started.ok);
  stand.rexMode({ appOff: true });
  const before = stand.rexCalls().length;

  const shown = await showInRex(store, setup, window, started.session.id);
  assert.deepEqual(shown, {
    ok: false,
    code: "failed",
    message: `${NOT_SWITCHED} This task's tab is "Garden: order seeds", tab 2 in Rex's "Tasks" session. To have Brega switch to it for you, turn on Remote Control in Rex's Settings.`,
  });
  assert.equal(shown.ok ? "" : shown.message, `Rex is in front, but it stayed on the tab you were in. This task's tab is "Garden: order seeds", tab 2 in Rex's "Tasks" session. To have Brega switch to it for you, turn on Remote Control in Rex's Settings.`);
  // It still asked for the tab, and Rex still came forward.
  const asked = stand.rexCalls().slice(before).map((c) => c.args.filter((a) => a !== "--autostart=false")[0]);
  assert.deepEqual(asked.slice(0, 3), ["block", "focus", "do"]);
  assert.deepEqual(stand.openCalls(), [{ args: ["-b", "com.superlogical.rex"] }]);

  // Another refusal from the app gives Rex's own words instead of the setting.
  stand.rexMode({ fail: ["do"] });
  const other = await showInRex(store, setup, window, started.session.id);
  assert.match(other.ok ? "" : other.message, /tab 2 in Rex's "Tasks" session\. Rex said: the stand-in was told to fail do\.$/);
  stand.release();
});

test("a tab Rex lists only by its placeholder name is told by its place alone", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  stand.claudeMode("wait");
  const setup = stand.setup(folder);
  const task = store.addTask(window, { title: "Window 1c3d4949" });
  const started = await startOnTask(store, setup, window, task.id, "writer");
  assert.ok(started.ok);
  stand.rexMode({ appOff: true });
  const shown = await showInRex(store, setup, window, started.session.id);
  assert.match(shown.ok ? "" : shown.message, /This task's tab is tab 1 in Rex's "Tasks" session\./);
  stand.release();
});

test("Show in Rex's words without the tab's place or the session's name still read whole", () => {
  const off = { switched: false as const, appOff: true, why: "x", session: "session:1", tab: null };
  assert.equal(notSwitchedWords(off, null), `${NOT_SWITCHED} To have Brega switch to it for you, turn on Remote Control in Rex's Settings.`);
  assert.equal(notSwitchedWords({ ...off, tab: { name: "", position: 3 } }, null), `${NOT_SWITCHED} This task's tab is tab 3 in its Rex session. To have Brega switch to it for you, turn on Remote Control in Rex's Settings.`);
});

test("Show in Rex for a tab Rex no longer has says so, and brings nothing forward", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t);
  rexHas(stand, [{ block: "block:gone", alive: false }]);
  const { session } = sessionOn(store, "Its tab was closed", "block:gone");
  const shown = await showInRex(store, stand.setup(folder), window, session.id);
  assert.deepEqual(shown, { ok: false, code: "failed", message: "Couldn't find its tab in Rex (no block block:gone)." });
  const unplaced = sessionOn(store, "Not open yet", null).session;
  const notYet = await showInRex(store, stand.setup(folder), window, unplaced.id);
  assert.equal(notYet.ok ? "" : notYet.message, `Session ${unplaced.ref} hasn't opened in Rex yet.`);
  assert.equal((await showInRex(store, stand.setup(folder), window, 99)).ok, false);
  assert.deepEqual(stand.openCalls(), []);
});

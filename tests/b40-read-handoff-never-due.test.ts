// Batch 40 read, finding on hand-offs (src/store/open.ts, handOff and
// handoffsDue): a task's count of failed hand-off tries starts again only
// when the person, or a session they opened themselves, hands it off. A session
// the person started from the window with Start (one they watch) may hand a
// task off too, but its hand-off keeps the old count. On a task whose hand-off
// already failed twice, that hand-off is accepted, the trail says "Handed to
// Writer, to start now", and nothing ever starts it: it is never due.
import test from "node:test";
import assert from "node:assert/strict";
import { StoreError } from "../src/store/index.ts";
import { startDueHandoffs, type Launcher } from "../src/launch/handoffs.ts";
import type { LaunchSetup } from "../src/launch/index.ts";
import { app, asSession, MINUTE, scratchStore, window } from "./helpers/store-setup.ts";

test("B40: a hand-off the store accepts is one that can start", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft the update" });
  store.handOff(window, task.id, "writer");

  // Its hand-off runs twice, and each run ends before the task is done: it is back with the person.
  for (const why of ["its Rex pane is gone", "its Rex pane is gone"]) {
    const run = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
    clock.advance(MINUTE);
    store.endSession(app(why), run.id);
  }
  let now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.handoffTries], ["open", null, null, 2], "back with him after two tries");

  // The person presses Start in the window: a session they watch. It hands the task to the writer, to start now.
  const watched = store.startSession(window, task.id, "claude").session;
  assert.equal(watched.attended, true, "Start from the window is a session he watches");
  clock.advance(MINUTE);
  const handed = store.handOff(asSession(watched), task.id, "writer");
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Handed to Writer, to start now.", "the store accepted the hand-off, and the trail says so");
  assert.deepEqual([handed.status, handed.who, handed.handoffAt], ["open", "writer", clock().toISOString()]);
  store.endSession(app("its Rex pane is gone"), watched.id);

  // The next check for hand-offs, and every one after it.
  clock.advance(30 * MINUTE);
  now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt !== null], ["open", "writer", true], "it still waits for the writer");
  assert.deepEqual(
    store.handoffsDue(app("hand-off")).map((x) => x.ref),
    [task.ref],
    "a hand-off the store accepted, and whose time has come, is due",
  );
});

// The guards that make the fresh count safe (B40-2's fix): a run nobody
// watched still can't hand off at all, and however often a session the person
// watches hands the task off again, the day's cap on hand-off starts holds.
test("B40: the fresh count is safe: a run nobody watched can't hand off, and the day's cap still holds", async (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft the update" });
  store.handOff(window, task.id, "writer");

  // A hand-off run, nobody watching: refused, so it can't start its own count again.
  const run = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  assert.throws(
    () => store.handOff(asSession(run), task.id, "writer"),
    (e: unknown) => e instanceof StoreError && e.code === "not_allowed",
  );
  assert.equal(store.getTask(window, task.id).handoffTries, 1, "its count as it was");
  store.endSession(app("its Rex pane is gone"), run.id);

  // A launcher stand-in whose every start opens a session that ends at once, unfinished.
  const setup: LaunchSetup = { rex: "/nowhere/rex", claude: "/nowhere/claude", dataFolder: "/nowhere/data" };
  const launcher: Launcher = {
    async start(s, _setup, actor, taskId, agent, options) {
      const { session } = s.startSession(actor, taskId, agent, options);
      s.endSession(app("its Rex pane is gone"), session.id);
      return { ok: false, code: "failed", message: "its Rex pane is gone" };
    },
    endGone: async () => [],
    usage: async () => ({ unreadable: "not asked here" }),
  };
  const cap = 3;
  let last = await startDueHandoffs(store, () => setup, launcher, cap);

  // Again and again, a session the person watches hands it off once more: each time a fresh count.
  for (let round = 0; round < 4; round++) {
    clock.advance(MINUTE);
    const watched = store.startSession(window, task.id, "claude").session;
    assert.equal(store.handOff(asSession(watched), task.id, "writer").handoffTries, 0);
    store.endSession(app("its Rex pane is gone"), watched.id);
    for (let i = 0; i < 2; i++) last = await startDueHandoffs(store, () => setup, launcher, cap);
  }
  const handoffs = store.sessions(window, { taskId: task.id }).filter((s) => s.handoff);
  assert.equal(handoffs.length, cap, "no more hand-off starts in a day than the cap");
  assert.deepEqual(last.overCap.map((x) => x.ref), [task.ref], "the rest wait until tomorrow");
});

// A started session ends when its work does (review F3). Claude Code is
// interactive: once its agent has finished, it waits at its prompt. So the
// pane's program watches the task, and once it is no longer in progress
// (done, handed back, handed to another agent), the session's record ends at
// once: the window, Start and later hand-offs see it over. A session nobody
// watches then has claude stopped after a grace (10 minutes; shorter here),
// so its pane closes; one you watch is left for you to close. A hand-off
// session also stops at its time limit (2 hours; shorter here), with its
// task unfinished, so it is tried again or comes back to you. With stand-ins
// for rex and claude (helpers/launch-standins.ts) and the repo's own pane
// program and connector.
import test from "node:test";
import assert from "node:assert/strict";
import { startOnTask, type StartResult } from "../src/launch/index.ts";
import { startDueHandoffs } from "../src/launch/handoffs.ts";
import type { Actor, SessionRecord, Store } from "../src/store/index.ts";
import { standIns, type ClaudeCall, type StandIns } from "./helpers/launch-standins.ts";
import { eventually } from "./helpers/window.ts";
import { asSession, scratchStore, window } from "./helpers/store-setup.ts";

const handOffStarter: Actor = { kind: "app", why: "its hand-off was due" };

/** Short times, which only tests can give (LaunchSetup.sessionTimes). */
const TIMES = { checkMs: 100, graceMs: 1_500, limitMs: 60_000 };

function setUp(t: test.TestContext, times: Partial<typeof TIMES> = {}) {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  return { store, folder, stand, setup: stand.setup(folder, { sessionTimes: { ...TIMES, ...times } }) };
}

function started(result: StartResult): SessionRecord {
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.session;
}

const live = (store: Store) => store.sessions(window, { live: true });
const claude = (stand: StandIns, n = 1): Promise<ClaudeCall> => eventually(() => stand.claudeCalls()[n - 1], 10_000, "claude to start") as Promise<ClaudeCall>;
const signalled = (stand: StandIns, call: ClaudeCall) => stand.claudeSignals().filter((s) => s.pid === call.pid).map((s) => s.signal);
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a session you watch ends when its agent finishes, and claude stays at its prompt for you to close", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("finish then wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const session = started(await startOnTask(store, setup, window, task.id, "writer"));
  const call = await claude(stand);

  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  const ended = store.sessions(window, { taskId: task.id })[0]!;
  assert.deepEqual([ended.id, ended.endedUnfinished], [session.id, false]);
  assert.equal(store.getTask(window, task.id).status, "done");
  assert.equal(store.trail(window, task.id).at(-1)!.by.sessionId, session.id, "ended by the session itself");

  // Past the grace, claude is still there: you close a session you watch.
  await pause(TIMES.graceMs + 1_000);
  assert.ok(running(call.pid), "claude is still at its prompt");
  assert.deepEqual(signalled(stand, call), []);
  assert.ok(running(stand.rexState().panes[0]!.pid), "and its pane is open");
});

test("a session that hands its task back ends at once, and a later Start on the task works", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("hand back then wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  started(await startOnTask(store, setup, window, task.id, "writer"));
  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who], ["open", null]);
  assert.ok(store.trail(window, task.id).some((line) => line.kind === "handed_back"));

  // Start again, while the first claude still waits at its prompt.
  stand.claudeMode("wait");
  const again = started(await startOnTask(store, setup, window, task.id, "trainer"));
  assert.deepEqual([again.agent, store.getTask(window, task.id).status], ["trainer", "in_progress"]);
  assert.equal(live(store).length, 1);
});

test("a session that hands its task to another agent ends at once, so the hand-off starts at the next check", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("hand off then wait");
  const task = store.addTask(window, { title: "Plan the week's workouts" });
  started(await startOnTask(store, setup, window, task.id, "writer"));
  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  const handed = store.getTask(window, task.id);
  assert.deepEqual([handed.status, handed.who, handed.handoffAt !== null], ["open", "trainer", true]);

  stand.claudeMode("wait");
  const run = await startDueHandoffs(store, () => setup);
  assert.deepEqual([run.started.map((s) => s.session.agent), run.failed], [["trainer"], []]);
  assert.deepEqual([store.getTask(window, task.id).status, live(store)[0]?.handoff], ["in_progress", true]);
});

test("a change made as the session outside its connector (the tasks command in its shell) ends it too", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const session = started(await startOnTask(store, setup, window, task.id, "writer"));
  await claude(stand);
  await pause(500);
  assert.equal(live(store).length, 1, "still working: it goes on");
  store.finishTask(asSession(session, "command line"), task.id, "Done from the shell.");
  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  assert.equal(store.sessions(window, { taskId: task.id })[0]!.endedUnfinished, false);
});

test("a session nobody watches ends at once, then claude is stopped after the grace, so its pane closes", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("finish then wait");
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer");
  started(await startOnTask(store, setup, handOffStarter, task.id, "writer", { handoff: true }));
  const call = await claude(stand);

  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  const endedAt = Date.now();
  assert.equal(store.getTask(window, task.id).status, "done");
  assert.ok(running(call.pid), "claude is left open first, so its end can be read on the phone");
  assert.deepEqual(signalled(stand, call), []);

  await eventually(() => signalled(stand, call).includes("SIGTERM"), 10_000, "claude to be stopped");
  assert.ok(Date.now() - endedAt >= TIMES.graceMs - 200, "not before the grace");
  const pane = stand.rexState().panes[0]!;
  await eventually(() => !running(pane.pid), 10_000, "the pane's program to end, closing the pane");
  assert.deepEqual([store.getTask(window, task.id).status, store.sessions(window, { taskId: task.id })[0]!.endedUnfinished], ["done", false]);
});

test("a hand-off session that passes its time limit is stopped, and its task is tried again, then comes back to you", async (t) => {
  const { store, stand, setup } = setUp(t, { limitMs: 1_000 });
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer");
  const first = started(await startOnTask(store, setup, handOffStarter, task.id, "writer", { handoff: true }));
  const call = await claude(stand);

  await eventually(() => live(store).length === 0, 10_000, "the session to reach its limit");
  const ended = store.sessions(window, { taskId: task.id })[0]!;
  assert.deepEqual([ended.id, ended.endedUnfinished], [first.id, true]);
  let now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffTries, now.handoffAt !== null], ["open", "writer", 1, true], "due again, to be tried once more");
  const line = store.trail(window, task.id).at(-1)!;
  assert.equal(line.by.kind, "app");
  assert.equal(line.text, `Session ${first.ref} (Writer) ended before ${task.ref} was done. It will be tried once more (it reached its time limit of 1 second).`);
  await eventually(() => signalled(stand, call).includes("SIGTERM"), 10_000, "claude to be stopped");

  // The second try runs out of time too: the task comes back to you.
  const run = await startDueHandoffs(store, () => setup);
  assert.equal(run.started.length, 1);
  await eventually(() => live(store).length === 0, 10_000, "the second try to reach its limit");
  now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt], ["open", null, null]);
  assert.match(store.trail(window, task.id).at(-1)!.text, /for the second time, so it is back with you \(it reached its time limit of 1 second\)\.$/);
});

test("a session you watch has no time limit", async (t) => {
  const { store, stand, setup } = setUp(t, { limitMs: 500 });
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  started(await startOnTask(store, setup, window, task.id, "writer"));
  const call = await claude(stand);
  await pause(1_500);
  assert.equal(live(store).length, 1);
  assert.deepEqual(signalled(stand, call), []);
});

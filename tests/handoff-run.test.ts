// The run of due hand-offs (what the heartbeat's job runs): due hand-offs
// started oldest first, as the app; the daily cap; a hand-off another start
// took is skipped; a task waiting for your OK is never started; a start that
// fails is tried once more, then comes back to you with the reason; the exit
// codes the heartbeat reads. The launcher here is a stand-in that does what
// src/launch/index.ts says a start does, so no Rex and no agent is involved.
import test from "node:test";
import assert from "node:assert/strict";
import { StoreError, type Actor, type SessionRecord, type Store } from "../src/store/index.ts";
import { HANDOFFS_PER_DAY, HANDOFF_STARTER, LAUNCHER, startDueHandoffs, type Launcher } from "../src/launch/handoffs.ts";
import { agentLabel } from "../src/launch/agents.ts";
import type { LaunchSetup, StartResult } from "../src/launch/index.ts";
import { startHandoffs } from "../src/cli/handoffs.ts";
import { setHandoffTimeBehindTheStore } from "./helpers/cli-database.ts";
import { snapshot } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { MINUTE, app, asSession, scratchStore, window } from "./helpers/store-setup.ts";

const SETUP: LaunchSetup = { rex: "/nowhere/rex", claude: "/nowhere/claude", dataFolder: "/nowhere/data" };
const setup = () => SETUP;

interface Call {
  actor: Actor;
  taskId: number;
  agent: string;
  options: { handoff: boolean };
}

/**
 * A launcher that does what a start does (src/launch/index.ts): the store's
 * record first (its refusals come back as they are), then the pane, which
 * opens unless `fails` gives a reason for that task; then the session is
 * ended at once as the app with the reason, so the task goes back.
 */
function standIn(store: Store, options: { fails?: (taskId: number) => string | null; before?: (taskId: number) => void; gone?: () => SessionRecord[] } = {}) {
  const calls: Call[] = [];
  const order: string[] = [];
  const launcher: Launcher = {
    async start(s, given, actor, taskId, agent, opts) {
      assert.equal(s, store);
      assert.equal(given, SETUP);
      calls.push({ actor, taskId, agent, options: opts });
      order.push(`start T-${taskId}`);
      options.before?.(taskId);
      let session: SessionRecord;
      try {
        session = store.startSession(actor, taskId, agent, opts).session;
      } catch (error) {
        if (error instanceof StoreError) return { ok: false, code: error.code, message: error.message } satisfies StartResult;
        throw error;
      }
      const reason = options.fails?.(taskId) ?? null;
      if (reason !== null) {
        store.endSession({ kind: "app", why: reason }, session.id);
        return { ok: false, code: "failed", message: reason } satisfies StartResult;
      }
      return { ok: true, session: store.setSessionPlace(actor, session.id, `block:${session.id}`) } satisfies StartResult;
    },
    async endGone() {
      order.push("end gone");
      return options.gone?.() ?? [];
    },
    // SETUP's claude is a made-up path, so usage is never read here (handoff-usage.test.ts reads it).
    usage: async () => ({ unreadable: "not asked in these tests" }),
  };
  return { launcher, calls, order };
}

/** What the command prints, and its exit code, run in this process on this store. */
async function command(store: Store, launcher: Launcher, find: () => LaunchSetup = setup) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await startHandoffs(store, {}, { out: (t) => void out.push(t), err: (t) => void err.push(t) }, false, { launcher, setup: find });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const minutes = (store: Store, n: number) => new Date(Date.parse(store.now()) + n * MINUTE);

test("due hand-offs are started oldest first, as the app, each as a session nobody watches", async (t) => {
  const { store } = scratchStore(t);
  const newer = store.addTask(window, { title: "Draft the newsletter" });
  const older = store.addTask(window, { title: "Check the budget" });
  const later = store.addTask(window, { title: "Plan next week" });
  const notHandedOff = store.addTask(window, { title: "Call the plumber", who: "claude" });
  store.handOff(window, newer.id, "writer", minutes(store, -10));
  store.handOff(window, older.id, "financial-advisor", minutes(store, -30));
  store.handOff(window, later.id, "trainer", minutes(store, 60));

  const { launcher, calls } = standIn(store);
  const ran = await command(store, launcher);

  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, ["Started Financial advisor on T-2 in Rex: Check the budget", "Started Writer on T-1 in Rex: Draft the newsletter"].join("\n"));
  assert.equal(ran.err, "");
  assert.deepEqual(calls.map((c) => [c.taskId, c.agent]), [[older.id, "financial-advisor"], [newer.id, "writer"]]);
  for (const call of calls) {
    assert.deepEqual(call.actor, HANDOFF_STARTER);
    assert.equal(call.actor.kind, "app", "never as you");
    assert.deepEqual(call.options, { handoff: true });
  }
  for (const id of [older.id, newer.id]) {
    const [session] = store.sessions(window, { taskId: id });
    assert.deepEqual([session!.handoff, session!.attended, session!.startedBy], [true, false, "app"]);
    const task = store.getTask(window, id);
    assert.equal(task.status, "in_progress");
    const line = store.trail(window, id).at(-1)!;
    assert.equal(line.by.kind, "app");
    assert.equal(line.text, `Started ${agentLabel(task.who!)} on it in session ${session!.ref}, with nobody watching (its hand-off was due).`);
  }
  // Not due yet, or never handed off: left alone.
  assert.equal(store.getTask(window, later.id).status, "open");
  assert.equal(store.getTask(window, notHandedOff.id).status, "open");
  assert.deepEqual(store.sessions(window, { taskId: later.id }), []);

  // Run again: nothing more to start.
  const again = await command(store, launcher);
  assert.deepEqual([again.code, again.out], [1, "No hand-offs are due."]);
});

test(`the daily cap: ${HANDOFFS_PER_DAY} hand-off sessions a day, tries included; yesterday's don't count; the rest wait until tomorrow`, async (t) => {
  const { store, clock } = scratchStore(t);
  // One yesterday, and all but one of today's allowance already used today (each finished, so none is running).
  const used = (n: number) => {
    for (let i = 0; i < n; i++) {
      const task = store.addTask(window, { title: `Earlier ${i}` });
      store.handOff(window, task.id, "claude");
      const { session } = store.startSession(app("hand-off"), task.id, "claude", { handoff: true });
      store.finishTask(asSession(session), task.id, "Done.");
      store.endSession(asSession(session), session.id);
    }
  };
  clock.set(new Date(2026, 10, 11, 23, 30));
  used(1);
  clock.set(new Date(2026, 10, 12, 9, 0));
  used(HANDOFFS_PER_DAY - 1);
  // A session Start opened from the window doesn't count: it isn't a hand-off.
  const own = store.addTask(window, { title: "Mine" });
  store.startSession(window, own.id, "writer");

  const due = ["First", "Second", "Third"].map((title, i) => {
    const task = store.addTask(window, { title });
    store.handOff(window, task.id, "writer", minutes(store, -10 + i));
    return task;
  });
  const { launcher, calls } = standIn(store);
  const ran = await command(store, launcher);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, [
    `Started Writer on ${due[0]!.ref} in Rex: First`,
    `Today's limit of ${HANDOFFS_PER_DAY} hand-offs is reached, so 2 hand-offs wait until tomorrow.`,
  ].join("\n"));
  assert.deepEqual(calls.map((c) => c.taskId), [due[0]!.id]);
  // The others are untouched: still due, no try counted.
  for (const task of due.slice(1)) {
    const now = store.getTask(window, task.id);
    assert.deepEqual([now.status, now.handoffTries, now.handoffAt !== null], ["open", 0, true]);
  }

  // Later today: none starts, quietly (exit 1), and it says why.
  clock.advance(60 * MINUTE);
  const capped = await command(store, launcher);
  assert.equal(capped.code, 1);
  assert.equal(capped.out, `Today's limit of ${HANDOFFS_PER_DAY} hand-offs is reached, so 2 hand-offs wait until tomorrow.`);

  // Tomorrow, the oldest first.
  clock.set(new Date(2026, 10, 13, 0, 5));
  const tomorrow = await command(store, launcher);
  assert.equal(tomorrow.code, 0, tomorrow.err);
  assert.deepEqual(calls.map((c) => c.taskId), due.map((d) => d.id));
});

test("a hand-off another start took, or that was called off, is skipped quietly", async (t) => {
  const { store } = scratchStore(t);
  const taken = store.addTask(window, { title: "Draft" });
  const calledOff = store.addTask(window, { title: "Budget" });
  store.handOff(window, taken.id, "writer", minutes(store, -2));
  store.handOff(window, calledOff.id, "financial-advisor", minutes(store, -1));
  // Between the run's list and each start: you click Start on one, and hand the other back.
  const { launcher, calls } = standIn(store, {
    before: (id) => {
      if (id === taken.id) store.startSession(window, taken.id, "writer");
      if (id === calledOff.id) store.handBack(window, calledOff.id, "I'll do it myself.");
    },
  });
  const ran = await command(store, launcher);
  assert.equal(calls.length, 2, "both were tried");
  assert.equal(ran.code, 1, "nothing to start is not a failure");
  assert.equal(ran.out, "Nothing was started: each due hand-off was taken by another start or called off.");
  assert.equal(ran.err, "");
  // Only your own session is on the first; the second is back with you, its tries untouched.
  assert.deepEqual(store.sessions(window, { taskId: taken.id }).map((s) => s.startedBy), ["window"]);
  assert.deepEqual(store.sessions(window, { taskId: calledOff.id }), []);
  assert.equal(store.getTask(window, calledOff.id).handoffTries, 0);
});

test("a task waiting for your OK is never started, whatever asks", async (t) => {
  const { store } = scratchStore(t);
  // A session nobody watched made a task for an agent: it waits for your OK.
  const inbox = store.addTask(window, { title: "Read the inbox" });
  const { session } = store.startSession(app("hand-off"), inbox.id, "claude");
  const waiting = store.addTask(asSession(session), { title: "Wire the money", who: "financial-advisor" });
  assert.equal(waiting.waitingForOk, true);
  // Nobody can hand it off: not you, not the session.
  for (const actor of [window, asSession(session)]) {
    assert.throws(() => store.handOff(actor, waiting.id, "financial-advisor"), /waiting for your OK/);
  }
  // A start time put on it behind the store's back, as a bug might.
  setHandoffTimeBehindTheStore(store.file, waiting.id, minutes(store, -5));

  // The run never tries it.
  const { launcher, calls } = standIn(store);
  const ran = await command(store, launcher);
  assert.deepEqual([ran.code, ran.out, calls.length], [1, "No hand-offs are due.", 0]);
  // And if anything asked anyway, the store refuses: a hand-off's start, and Start in the window.
  const refusedForOk = (e: unknown) => e instanceof StoreError && e.code === "waiting_for_ok" && /Approve it in the window/.test(e.message);
  assert.throws(() => store.startSession(HANDOFF_STARTER, waiting.id, "financial-advisor", { handoff: true }), refusedForOk);
  assert.throws(() => store.startSession(window, waiting.id, "financial-advisor"), refusedForOk);
  assert.deepEqual(store.sessions(window, { taskId: waiting.id }), []);
  assert.equal(store.getTask(window, waiting.id).status, "open");
});

test("a start that fails is tried once more at the next check, then comes back to you with the reason", async (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer", minutes(store, -1));
  const reason = "Rex couldn't open a pane (Rex isn't running)";
  const { launcher, calls } = standIn(store, { fails: () => reason });

  const first = await command(store, launcher);
  assert.equal(first.code, 2, "a failure, so the heartbeat counts it");
  assert.equal(first.out, "");
  assert.equal(first.err, `Couldn't start Writer on T-1: ${reason}. It will be tried again at the next check.`);
  let now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffTries, now.handoffAt !== null], ["open", "writer", 1, true]);
  assert.match(store.trail(window, task.id).at(-1)!.text, /ended before T-1 was done\. It will be tried once more \(Rex couldn't open a pane \(Rex isn't running\)\)\.$/);

  clock.advance(30 * MINUTE);
  const second = await command(store, launcher);
  assert.equal(second.code, 2);
  assert.equal(second.err, `Couldn't start Writer on T-1: ${reason}. It is back with you.`);
  now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffTries, now.handoffAt], ["open", null, 2, null]);
  const last = store.trail(window, task.id).at(-1)!;
  assert.match(last.text, /for the second time, so it is back with you \(Rex couldn't open a pane \(Rex isn't running\)\)\.$/);

  clock.advance(30 * MINUTE);
  const third = await command(store, launcher);
  assert.deepEqual([third.code, third.out], [1, "No hand-offs are due."]);
  assert.equal(calls.length, 2, "two tries, no more");
});

test("exit codes: 0 when one started even if another failed, 1 with nothing to start, 2 when nothing could start", async (t) => {
  const { store } = scratchStore(t);
  const ok = store.addTask(window, { title: "Works" });
  const bad = store.addTask(window, { title: "Breaks" });
  store.handOff(window, bad.id, "trainer", minutes(store, -2));
  store.handOff(window, ok.id, "writer", minutes(store, -1));
  const mixed = await command(store, standIn(store, { fails: (id) => (id === bad.id ? "The trainer agent wasn't found" : null) }).launcher);
  assert.equal(mixed.code, 0, "the news goes to you");
  assert.equal(mixed.out, [
    `Started Writer on ${ok.ref} in Rex: Works`,
    `Couldn't start Trainer on ${bad.ref}: The trainer agent wasn't found. It will be tried again at the next check.`,
  ].join("\n"));

  // Rex or Claude Code not found: nothing is started, and no try is used.
  const { store: other } = scratchStore(t);
  const lonely = other.addTask(window, { title: "Draft" });
  const { launcher, calls } = standIn(other);
  const noRex = () => {
    throw new Error("Rex isn't installed where it was looked for (/opt/homebrew/bin/rex).");
  };
  const idle = await command(other, launcher, noRex);
  assert.deepEqual([idle.code, idle.out], [1, "No hand-offs are due."], "nothing due: no failure, whatever is missing");
  other.handOff(window, lonely.id, "writer", minutes(other, -1));
  const missing = await command(other, launcher, noRex);
  assert.deepEqual([missing.code, missing.out, missing.err], [2, "", "Rex isn't installed where it was looked for (/opt/homebrew/bin/rex)."]);
  assert.equal(calls.length, 0);
  const still = other.getTask(window, lonely.id);
  assert.deepEqual([still.status, still.handoffTries, still.handoffAt !== null], ["open", 0, true]);

  // A launcher that throws instead of answering is a failure too.
  const throwing: Launcher = { start: async () => Promise.reject(new Error("pane went away\nstack")), endGone: async () => [], usage: async () => ({ week: 0, fiveHours: 0 }) };
  const threw = await command(other, throwing);
  assert.deepEqual([threw.code, threw.err], [2, "Couldn't start Writer on T-1: pane went away. It will be tried again at the next check."]);
});

test("sessions whose Rex pane is gone are ended first, so a hand-off they left unfinished starts again in the same run", async (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer", minutes(store, -60));
  const lost = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  // Without the clean-up it would be "running" and skipped.
  const { launcher, order } = standIn(store, { gone: () => [store.endSession({ kind: "app", why: "its Rex pane is gone" }, lost.id)] });
  const ran = await command(store, launcher);
  assert.deepEqual(order, ["end gone", "start T-1"]);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, ["Started Writer on T-1 in Rex: Draft", "Ended session S-1 on T-1: its Rex pane was gone."].join("\n"));
  assert.equal(store.getTask(window, task.id).handoffTries, 2, "the second and last try");

  // A clean-up that fails doesn't stop the starts, and says so.
  const other = store.addTask(window, { title: "Budget" });
  store.handOff(window, other.id, "financial-advisor", minutes(store, -1));
  const broken: Launcher = { ...standIn(store).launcher, endGone: async () => Promise.reject(new Error("rex isn't answering")) };
  const run = await startDueHandoffs(store, setup, broken);
  assert.equal(run.started.length, 1);
  assert.equal(run.problem, "Couldn't check for sessions whose Rex pane is gone: rex isn't answering");
});

test("the cap counts days on the store's clock: a run just after midnight starts afresh", async (t) => {
  const { store, clock } = scratchStore(t);
  clock.set(new Date(2026, 10, 12, 23, 58));
  for (const title of ["Late", "Later"]) {
    const task = store.addTask(window, { title });
    store.handOff(window, task.id, "writer", minutes(store, -1));
  }
  const { launcher } = standIn(store);
  const before = await startDueHandoffs(store, setup, launcher, 1);
  assert.deepEqual([before.started.length, before.overCap.map((x) => x.title)], [1, ["Later"]]);
  clock.set(new Date(2026, 10, 13, 0, 1));
  const after = await startDueHandoffs(store, setup, launcher, 1);
  assert.deepEqual(after.started.map((x) => x.task.title), ["Later"]);
});

test("with Rex not running, due hand-offs wait: exit 1 with one plain line, no try used, nothing changed", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  stand.rexMode({ down: true });
  const one = store.addTask(window, { title: "Draft the newsletter" });
  const two = store.addTask(window, { title: "Check the budget" });
  store.handOff(window, one.id, "writer", minutes(store, -2));
  store.handOff(window, two.id, "trainer", minutes(store, -1));
  const before = snapshot(store);

  // The real launcher, with Rex down: the heartbeat counts no failure, so the job never pauses itself for it.
  const ran = await command(store, LAUNCHER, () => stand.setup(folder));
  assert.deepEqual([ran.code, ran.out, ran.err], [1, "Rex isn't running, so 2 hand-offs wait until it is open. Nothing was changed.", ""]);
  assert.equal(snapshot(store), before, "both still due, with no try counted");
  assert.equal(stand.rexCalls().filter((c) => c.args[0] === "ls").length, 1, "Rex is asked once, not once per hand-off");

  // One due: it names it.
  store.dropTask(window, two.id);
  const single = await command(store, LAUNCHER, () => stand.setup(folder));
  assert.deepEqual([single.code, single.out], [1, `Rex isn't running, so ${one.ref} waits until it is open. Nothing was changed.`]);

  // Rex is back: it starts.
  stand.rexMode({});
  stand.claudeMode("wait");
  const back = await command(store, LAUNCHER, () => stand.setup(folder));
  assert.deepEqual([back.code, back.out], [0, `Started Writer on ${one.ref} in Rex: Draft the newsletter`]);
});

test("a start that fails says its reason once, in one line", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  stand.rexMode({ fail: ["new", "window new"] });
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer", minutes(store, -1));
  const ran = await command(store, LAUNCHER, () => stand.setup(folder));
  assert.deepEqual(
    [ran.code, ran.err],
    [2, `Couldn't start Writer on ${task.ref}: Rex couldn't open a tab for it (the stand-in was told to fail new). It will be tried again at the next check.`],
  );
});

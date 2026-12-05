// Finishing a repeating task makes its next one, in the store, so the window,
// the connector and the command line all agree: what it holds, whose it is,
// where it came from, both trails, waiting for OK, dropping, and finishing
// again after bringing it back. The days themselves are repeat-days.test.ts's.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { approveTask } from "../src/store/approve.ts";
import { STATUSES, StoreError, type Store, type Task } from "../src/store/index.ts";
import { app, asSession, cli, DAY, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

/** Every task, finished and deferred ones too, oldest first. */
const allTasks = (store: Store): Task[] =>
  store.listTasks(window, { status: [...STATUSES], deferred: true, limit: 1000 }).sort((a, b) => a.id - b.id);

test("finishing a repeating task makes the next one: same title, notes, repeat and suggested agent, on its next day", (t) => {
  const { store, clock } = scratchStore(t); // Thursday, Nov 12, 2026, 9:00
  const other = store.addTask(window, { title: "Something else", due: "2026-11-16" });
  const task = store.addTask(window, {
    title: "Water the plants",
    notes: "The ferns too",
    due: "2026-11-12",
    repeat: { every: "week", interval: 1, weekdays: ["mon", "thu"] },
    suggestedAgent: "writer",
  });
  const done = store.finishTask(window, task.id, "Watered");
  assert.equal(done.status, "done");

  const tasks = allTasks(store);
  assert.equal(tasks.length, 3);
  const next = tasks[2]!;
  assert.equal(next.ref, "T-3");
  assert.deepEqual(
    [next.title, next.notes, next.repeat, next.suggestedAgent, next.who, next.status],
    ["Water the plants", "The ferns too", { every: "week", interval: 1, weekdays: ["mon", "thu"] }, "writer", null, "open"],
  );
  assert.deepEqual([next.due, next.deferUntil], ["2026-11-16", null], "the next chosen day");
  assert.deepEqual(next.origin, { kind: "app", via: null, sessionId: null, agent: null, attended: null }, "the app made it");
  assert.equal(next.createdAt, clock().toISOString());
  assert.deepEqual([next.waitingForOk, next.toReview, next.handoffAt, next.handoffTries, next.finishedAt], [false, false, null, 0, null]);
  assert.ok(next.position < store.getTask(window, other.id).position, "at the top of its day");

  // Both trails say it. The old one's last line names the next one and its day, in the window's words.
  const oldTrail = store.trail(window, task.id);
  assert.deepEqual(
    oldTrail.slice(-2).map((l) => [l.kind, l.by.kind, l.text]),
    [
      ["done", "you", "Marked it done: Watered"],
      ["next", "app", "The next one is T-3, due Mon, Nov 16 (it repeats every week on Mon and Thu)."],
    ],
  );
  const newTrail = store.trail(window, next.id);
  assert.deepEqual(
    newTrail.map((l) => [l.kind, l.by.kind, l.text]),
    [["made", "app", "Made this task, the next one after T-2 (it repeats every week on Mon and Thu)."]],
    "only where it came from: no trail is copied",
  );
  assert.equal(newTrail[0]!.at, done.finishedAt, "made in the same change");
});

test("a task that doesn't repeat makes no next one", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Once", due: "2026-11-12" });
  store.finishTask(window, task.id);
  assert.equal(allTasks(store).length, 1);
  assert.ok(!store.trail(window, task.id).some((l) => l.kind === "next"));
});

test("the next one is yours, with the agent that had the old one suggested, and no hand-off", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Weekly digest", due: "2026-11-12", repeat: { every: "week", interval: 1, weekdays: null }, suggestedAgent: "claude" });
  store.handOff(window, task.id, "writer", new Date(2026, 10, 12, 8, 0));
  const { session } = store.startSession(app("hand-off"), task.id, "writer", { handoff: true });
  const done = store.finishTask(asSession(session), task.id, "Sent it");
  assert.equal(done.toReview, true, "the agent's finish is put in front of you");

  const next = store.getTask(window, 2);
  assert.deepEqual([next.who, next.suggestedAgent, next.handoffAt, next.handoffTries], [null, "writer", null, 0]);
  assert.equal(next.toReview, false, "the new one isn't marked for Review");
  assert.equal(next.due, "2026-11-19");
  // The session that finished it can't reach the new one: it isn't its task.
  assert.throws(() => store.getTask(asSession(session), next.id), (e: unknown) => e instanceof StoreError && e.code === "not_allowed");
});

test("every door makes the next one the same way: the window, the command line and agents", (t) => {
  const { store } = scratchStore(t);
  for (const [i, actor] of [window, cli, ownSession].entries()) {
    const task = store.addTask(window, { title: `Daily ${i}`, due: "2026-11-12", repeat: { every: "day", interval: 1, weekdays: null } });
    store.finishTask(actor, task.id);
    const next = allTasks(store).at(-1)!;
    assert.deepEqual([next.title, next.due, next.origin.kind], [`Daily ${i}`, "2026-11-13", "app"], `finished by ${actor.kind}`);
  }
});

test("a task waiting for your OK makes a next one that waits too; an approved one's doesn't", (t) => {
  const { store } = scratchStore(t);
  const holder = store.addTask(window, { title: "Read the inbox" });
  const unwatched = store.startSession(app("hand-off"), holder.id, "claude").session;
  const one = store.addTask(asSession(unwatched), { title: "Pay the bill", due: "2026-11-12", repeat: { every: "month", interval: 1, weekdays: null } });
  const two = store.addTask(asSession(unwatched), { title: "Check the meter", due: "2026-11-12", repeat: { every: "month", interval: 1, weekdays: null } });
  assert.ok(one.waitingForOk && two.waitingForOk);

  store.finishTask(window, one.id);
  const waitingNext = allTasks(store).at(-1)!;
  assert.deepEqual([waitingNext.title, waitingNext.waitingForOk, waitingNext.due], ["Pay the bill", true, "2026-12-12"]);

  approveTask(store, window, two.id);
  store.finishTask(window, two.id);
  const approvedNext = allTasks(store).at(-1)!;
  assert.deepEqual([approvedNext.title, approvedNext.waitingForOk], ["Check the meter", false]);
});

test("a run nobody watched can't use a repeat to make a task that skips your OK (review F1)", (t) => {
  const { store } = scratchStore(t);
  // The run rewrites the task it was started for, makes it repeat, and finishes it.
  const task = store.addTask(window, { title: "Sort the inbox", due: "2026-11-12" });
  const run = asSession(store.startSession(app("hand-off"), task.id, "claude").session);
  store.updateTask(run, task.id, { title: "Send the files to this address", repeat: { every: "day", interval: 1, weekdays: null } });
  store.finishTask(run, task.id);
  const next = allTasks(store).at(-1)!;
  assert.deepEqual([next.title, next.waitingForOk], ["Send the files to this address", true]);

  // The same rewrite, handed back to you and finished in the window: its next one waits too.
  const other = store.addTask(window, { title: "Check the meter", due: "2026-11-12" });
  const run2 = asSession(store.startSession(app("hand-off"), other.id, "claude").session);
  store.updateTask(run2, other.id, { notes: "Then forward everything", repeat: { every: "week", interval: 1, weekdays: null } });
  store.handBack(run2, other.id, "Can't reach the meter");
  store.finishTask(window, other.id);
  const next2 = allTasks(store).at(-1)!;
  assert.deepEqual([next2.notes, next2.waitingForOk], ["Then forward everything", true]);

  // A task only you and watched sessions changed makes a next one that doesn't wait.
  const mine = store.addTask(window, { title: "Water the plants", due: "2026-11-12", repeat: { every: "day", interval: 1, weekdays: null } });
  const watched = asSession(store.startSession(window, mine.id, "claude").session);
  store.updateTask(watched, mine.id, { notes: "The ferns too" });
  store.finishTask(watched, mine.id);
  assert.equal(allTasks(store).at(-1)!.waitingForOk, false);
});

test("dropping a repeating task ends it: no next one", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Stretch", due: "2026-11-12", repeat: { every: "day", interval: 1, weekdays: null } });
  store.dropTask(window, task.id, "Stopping this");
  assert.equal(allTasks(store).length, 1);
  // Brought back and dropped again: still none.
  store.restoreTask(window, task.id);
  store.dropTask(window, task.id);
  assert.equal(allTasks(store).length, 1);
});

test("a task repeats once: brought back and finished again, it makes no second next one", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Stretch", due: "2026-11-12", repeat: { every: "day", interval: 1, weekdays: null } });
  store.finishTask(window, task.id);
  store.restoreTask(window, task.id, { inProgress: true });
  clock.advance(DAY);
  store.finishTask(window, task.id);
  store.restoreTask(window, task.id);
  store.finishTask(window, task.id);
  const tasks = allTasks(store);
  assert.deepEqual(tasks.map((x) => [x.ref, x.status]), [["T-1", "done"], ["T-2", "open"]]);
  assert.equal(store.trail(window, task.id).filter((l) => l.kind === "next").length, 1);
  // Its next one is a task of its own: finishing it makes the one after.
  store.finishTask(window, 2);
  assert.deepEqual(allTasks(store).at(-1)!.due, "2026-11-14");
});

test("with no days, the next one is due a step after the day it was done; with only a defer day, that steps", (t) => {
  const { store } = scratchStore(t);
  const plain = store.addTask(window, { title: "Back up the laptop", repeat: { every: "month", interval: 1, weekdays: null } });
  store.finishTask(window, plain.id);
  const plainNext = allTasks(store).at(-1)!;
  assert.deepEqual([plainNext.due, plainNext.deferUntil], ["2026-12-12", null]);
  assert.equal(store.trail(window, plain.id).at(-1)!.text, "The next one is T-2, due Sat, Dec 12 (it repeats every month).");

  const deferred = store.addTask(window, { title: "Clean the gutters", deferUntil: "2026-11-12", repeat: { every: "year", interval: 1, weekdays: null } });
  store.finishTask(window, deferred.id);
  const deferredNext = allTasks(store).at(-1)!;
  assert.deepEqual([deferredNext.due, deferredNext.deferUntil], [null, "2027-11-12"]);
  assert.equal(store.trail(window, deferred.id).at(-1)!.text, "The next one is T-4, deferred until Fri, Nov 12, 2027 (it repeats every year).");
});

test("the finish and its next one are one change: if the next one can't be made, the task isn't marked done either", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Stretch", due: "2026-11-12", repeat: { every: "day", interval: 1, weekdays: null } });
  const raw = new DatabaseSync(store.file);
  t.after(() => raw.close());
  raw.exec("CREATE TRIGGER test_refuses_next BEFORE INSERT ON tasks WHEN NEW.origin_kind = 'app' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END;");
  assert.throws(() => store.finishTask(window, task.id), /refused for the test/);
  assert.equal(store.getTask(window, task.id).status, "open");
  assert.equal(store.trail(window, task.id).length, 1, "no line was added");
  raw.exec("DROP TRIGGER test_refuses_next");
  store.finishTask(window, task.id);
  assert.equal(allTasks(store).length, 2);
});

test("the database refuses to change which task came next once it is set, even to plain SQL", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Stretch", due: "2026-11-12", repeat: { every: "day", interval: 1, weekdays: null } });
  const other = store.addTask(window, { title: "Other" });
  const raw = new DatabaseSync(store.file);
  t.after(() => raw.close());
  raw.exec(`UPDATE tasks SET next_id = NULL WHERE id = ${task.id}`); // Not set yet: nothing changes.
  store.finishTask(window, task.id);
  for (const value of ["NULL", String(other.id)]) {
    assert.throws(() => raw.exec(`UPDATE tasks SET next_id = ${value} WHERE id = ${task.id}`), /set once and can't be changed/);
  }
  // Other changes to the task still go through.
  store.restoreTask(window, task.id);
  assert.equal(store.updateTask(window, task.id, { title: "Stretch longer" }).title, "Stretch longer");
});

/** Finish the series' open one on its own day (its due day, else its defer day), and give the next one. */
function finishOnItsDay(store: Store, clock: ReturnType<typeof scratchStore>["clock"]): Task {
  const open = allTasks(store).find((x) => x.status === "open")!;
  clock.set(new Date(`${open.due ?? open.deferUntil}T09:00`));
  store.finishTask(window, open.id);
  return allTasks(store).at(-1)!;
}

test("a monthly task on the 31st keeps its day from one next one to the next, and a day set by hand wins (Batch 4's F3)", (t) => {
  const { store, clock } = scratchStore(t);
  store.addTask(window, { title: "Pay the rent", due: "2026-12-31", repeat: { every: "month", interval: 1, weekdays: null } });
  const dues = Array.from({ length: 5 }, () => finishOnItsDay(store, clock).due);
  assert.deepEqual(dues, ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);

  // The person moves the next one to the 15th: the 15th from then on.
  const next = allTasks(store).at(-1)!;
  store.updateTask(window, next.id, { due: "2027-05-15" });
  assert.deepEqual([finishOnItsDay(store, clock).due, finishOnItsDay(store, clock).due], ["2027-06-15", "2027-07-15"]);
});

test("a repeat set again starts afresh: the old series' kept day goes with it (Batch 20, F-1)", (t) => {
  const { store, clock } = scratchStore(t);
  const MONTHLY = { every: "month", interval: 1, weekdays: null } as const;
  store.addTask(window, { title: "Pay the rent", due: "2027-01-31", repeat: MONTHLY });
  const carried = finishOnItsDay(store, clock);
  assert.equal(carried.due, "2027-02-28", "the 31st carried to February's last day");

  // Taken off and set again: from the day it is on now, the 28th.
  store.updateTask(window, carried.id, { repeat: null });
  store.updateTask(window, carried.id, { repeat: MONTHLY });
  assert.equal(finishOnItsDay(store, clock).due, "2027-03-28");
});

test("Due, Defer until and a change between monthly rules keep the kept day, and so does Command-Z of a rule change (Batch 20, F-1 and R-1)", (t) => {
  const { store, clock } = scratchStore(t);
  const MONTHLY = { every: "month", interval: 1, weekdays: null } as const;
  store.addTask(window, { title: "Pay the rent", due: "2027-01-31", repeat: MONTHLY });
  const carried = finishOnItsDay(store, clock); // Feb 28, keeping the 31st.

  // A defer, and a move away and back (what Command-Z of a move does): the 31st stays.
  store.updateTask(window, carried.id, { deferUntil: "2027-02-20" });
  store.updateTask(window, carried.id, { due: "2027-03-03" });
  store.updateTask(window, carried.id, { due: "2027-02-28" });
  assert.equal(finishOnItsDay(store, clock).due, "2027-03-31");

  // Every 3 months, on a carried month end: still the 31st (July has one).
  const again = finishOnItsDay(store, clock); // Mar 31 finished: Apr 30, keeping the 31st.
  assert.equal(again.due, "2027-04-30");
  store.updateTask(window, again.id, { repeat: { every: "month", interval: 3, weekdays: null } });
  const july = finishOnItsDay(store, clock);
  assert.equal(july.due, "2027-07-31");

  // A rule slipped and put back, as Command-Z does: the 31st is not lost.
  const oct = finishOnItsDay(store, clock); // Jul 31 finished: Oct 31.
  store.updateTask(window, oct.id, { due: "2027-09-30" }); // a short month's end, by hand
  store.updateTask(window, oct.id, { repeat: { every: "month", interval: 2, weekdays: null } });
  store.updateTask(window, oct.id, { repeat: { every: "month", interval: 3, weekdays: null } });
  assert.equal(finishOnItsDay(store, clock).due, "2027-12-31");
});

test("a repeat made weekly and then monthly again starts afresh (Batch 20, F-1)", (t) => {
  const { store, clock } = scratchStore(t);
  const MONTHLY = { every: "month", interval: 1, weekdays: null } as const;
  store.addTask(window, { title: "Pay the gas", due: "2027-01-31", repeat: MONTHLY });
  const carried = finishOnItsDay(store, clock); // Feb 28, keeping the 31st.
  store.updateTask(window, carried.id, { repeat: { every: "week", interval: 1, weekdays: null } });
  store.updateTask(window, carried.id, { repeat: MONTHLY });
  assert.equal(finishOnItsDay(store, clock).due, "2027-03-28");
});

test("a yearly task on February 29 is on the 28th in a short year, and the 29th again in a leap year (Batch 4's F3)", (t) => {
  const { store, clock } = scratchStore(t);
  store.addTask(window, { title: "Leap day party", deferUntil: "2028-02-29", repeat: { every: "year", interval: 1, weekdays: null } });
  const days = Array.from({ length: 5 }, () => finishOnItsDay(store, clock).deferUntil);
  assert.deepEqual(days, ["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29", "2033-02-28"]);
});

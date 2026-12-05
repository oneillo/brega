// Undoing the window's finish of a repeating task puts things back (Batch 4's
// F5): the next one that finish made goes too, if nobody touched it, and it
// stays if someone did. Nothing is removed for good: the next one is dropped
// by the app, with a line that says why, and the old one's trail says what
// happened. The store's side; the window's notice is window-undo-repeat's.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { approveTask } from "../src/store/approve.ts";
import { STATUSES, StoreError, type Store, type Task } from "../src/store/index.ts";
import { nextUndone } from "../src/store/repeat.ts";
import { app, asSession, cli, MINUTE, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const DAILY = { every: "day", interval: 1, weekdays: null } as const;

/** Every task, finished and deferred ones too, oldest first. */
const allTasks = (store: Store): Task[] =>
  store.listTasks(window, { status: [...STATUSES], deferred: true, limit: 1000 }).sort((a, b) => a.id - b.id);

/** A daily task due today, done in the window: T-1, and its next one T-2 (or later numbers, after `before` other tasks). */
function finishedDaily(store: Store, title = "Water the plants"): { task: Task; next: Task } {
  const task = store.addTask(window, { title, due: "2026-11-12", repeat: DAILY });
  store.finishTask(window, task.id);
  return { task, next: allTasks(store).at(-1)! };
}

/** What the window's undo of that finish does. */
const undoFinish = (store: Store, id: number) => store.restoreTask(window, id, { takeBackNext: true });

test("undoing the finish takes back the next one it made: dropped by the app, with a line saying why, and finishing again makes it again", (t) => {
  const { store } = scratchStore(t);
  const { task, next } = finishedDaily(store);
  assert.equal(next.ref, "T-2");

  const back = undoFinish(store, task.id);
  assert.equal(back.status, "open");
  const gone = store.getTask(window, next.id);
  assert.deepEqual([gone.status, gone.finishedBy?.kind, gone.toReview], ["dropped", "app", false], "dropped, never removed, and not put in Review");
  assert.deepEqual(
    store.trail(window, next.id).map((l) => [l.kind, l.by.kind, l.text]),
    [
      ["made", "app", "Made this task, the next one after T-1 (it repeats every day)."],
      ["dropped", "app", "Taken back: the finish of T-1 that made it was undone."],
    ],
  );
  assert.deepEqual(
    store.trail(window, task.id).slice(-2).map((l) => [l.kind, l.by.kind, l.text]),
    [
      ["restored", "you", "Brought it back."],
      ["next", "app", "Its next one, T-2, was taken back too."],
    ],
  );
  assert.equal(nextUndone(back, store.trail(window, task.id)), "Its next one, T-2, was taken back too.", "what the window's notice says");
  assert.deepEqual(allTasks(store).filter((x) => x.status === "open").map((x) => x.ref), ["T-1"], "as it was before the finish");

  // Done again: the next one is made again, once.
  store.finishTask(window, task.id);
  const again = allTasks(store).at(-1)!;
  assert.deepEqual([again.ref, again.status, again.due, again.title], ["T-3", "open", "2026-11-13", "Water the plants"]);
  assert.match(store.trail(window, task.id).at(-1)!.text, /^The next one is T-3, due /);
  store.restoreTask(window, task.id);
  store.finishTask(window, task.id);
  assert.equal(allTasks(store).length, 3, "brought back from Done and done again: no other");
});

test("a next one someone touched stays, and the trail says so: changed, written on, started, approved, finished or dropped", (t) => {
  const { store } = scratchStore(t);
  const holder = store.addTask(window, { title: "Read the inbox" });
  const unwatched = asSession(store.startSession(app("hand-off"), holder.id, "claude").session);
  const touches: [string, (next: Task) => void, boolean?][] = [
    ["you changed its title", (next) => void store.updateTask(window, next.id, { title: "Water the ferns" })],
    ["you deferred it", (next) => void store.updateTask(cli, next.id, { deferUntil: "2026-11-20" })],
    ["an agent wrote on it", (next) => void store.addTrailLine(ownSession, next.id, "Bought more soil.")],
    ["an agent started on it", (next) => void store.startWork(ownSession, next.id)],
    ["you finished it", (next) => void store.finishTask(window, next.id)],
    ["you dropped it", (next) => void store.dropTask(window, next.id)],
    ["you approved it", (next) => void approveTask(store, window, next.id), true],
  ];
  for (const [what, touch, waiting] of touches) {
    // A task a run nobody watched made waits, and so does its next one: approving that touches it.
    const task = waiting ? store.addTask(unwatched, { title: what, due: "2026-11-12", repeat: DAILY }) : store.addTask(window, { title: what, due: "2026-11-12", repeat: DAILY });
    store.finishTask(window, task.id);
    const next = allTasks(store).at(-1)!;
    touch(next);
    const touched = store.getTask(window, next.id);

    const back = undoFinish(store, task.id);
    assert.equal(back.status, "open", what);
    assert.deepEqual(store.getTask(window, next.id), touched, `${what}: it stays as it was`);
    const said = `Its next one, ${next.ref}, stays: it was changed after it was made.`;
    assert.equal(store.trail(window, task.id).at(-1)!.text, said, what);
    assert.equal(nextUndone(back, store.trail(window, task.id)), said, what);

    // A task repeats once: done again, it makes no other.
    const count = allTasks(store).length;
    store.finishTask(window, task.id);
    assert.equal(allTasks(store).length, count, `${what}: no second next one`);
  }
});

test("only the finish that made the next one takes it back, and only one done in the window", (t) => {
  const { store, clock } = scratchStore(t);
  // Done, brought back from Done (the next one stays), and done again: undoing that finish leaves the next one.
  const { task, next } = finishedDaily(store);
  clock.advance(MINUTE);
  store.restoreTask(window, task.id);
  store.finishTask(window, task.id);
  const lines = store.trail(window, task.id).length;
  const back = undoFinish(store, task.id);
  assert.equal(store.getTask(window, next.id).status, "open");
  // It stays, and the notice says why, so a next one is never left without a word (review B6-2).
  assert.equal(store.trail(window, task.id).length, lines + 2, "the line that brings it back, and one about its next one");
  assert.equal(nextUndone(back, store.trail(window, task.id)), `Its next one, ${next.ref}, stays: an earlier finish made it.`);

  // Done by an agent: the window doesn't undo an agent's finish, and the store takes nothing back for it.
  const theirs = store.addTask(window, { title: "Stretch", due: "2026-11-12", repeat: DAILY });
  store.finishTask(ownSession, theirs.id);
  const theirNext = allTasks(store).at(-1)!;
  undoFinish(store, theirs.id);
  assert.equal(store.getTask(window, theirNext.id).status, "open");

  // A task that doesn't repeat: brought back, and nothing more.
  const once = store.addTask(window, { title: "Call the bank", due: "2026-11-12" });
  store.finishTask(window, once.id);
  assert.equal(undoFinish(store, once.id).status, "open");
  assert.deepEqual(store.trail(window, once.id).map((l) => l.kind), ["made", "done", "restored"]);
});

test("dropping the task the undo brought back ends the series, as dropping any repeating task does", (t) => {
  const { store } = scratchStore(t);
  const { task } = finishedDaily(store);
  undoFinish(store, task.id);
  store.dropTask(window, task.id);
  assert.deepEqual(allTasks(store).map((x) => [x.ref, x.status]), [["T-1", "dropped"], ["T-2", "dropped"]], "nothing of it is left open");
});

test("only undo in the window takes back a next one: the command line and agents are refused, and change nothing", (t) => {
  const { store } = scratchStore(t);
  const { task, next } = finishedDaily(store);
  for (const actor of [cli, ownSession]) {
    assert.throws(
      () => store.restoreTask(actor, task.id, { takeBackNext: true }),
      (e: unknown) => e instanceof StoreError && e.code === "not_allowed" && /Only undo in the window/.test(e.message),
    );
  }
  assert.equal(store.getTask(window, task.id).status, "done");
  assert.equal(store.getTask(window, next.id).status, "open");
});

test("the database lets the link to a next one be cleared only when the app dropped that one, even to plain SQL", (t) => {
  const { store } = scratchStore(t);
  const { task, next } = finishedDaily(store);
  const other = store.addTask(window, { title: "Other" });
  const raw = new DatabaseSync(store.file);
  t.after(() => raw.close());
  // The next one is open: the link can't be cleared or changed.
  assert.throws(() => raw.exec(`UPDATE tasks SET next_id = NULL WHERE id = ${task.id}`), /set once and can't be changed/);
  // Dropped by you, not the app: still not.
  store.dropTask(window, next.id);
  assert.throws(() => raw.exec(`UPDATE tasks SET next_id = NULL WHERE id = ${task.id}`), /set once and can't be changed/);

  // Taken back by undo, the store cleared it; once cleared, it can be set again, once.
  const second = finishedDaily(store, "Stretch");
  undoFinish(store, second.task.id);
  assert.equal(raw.prepare(`SELECT next_id FROM tasks WHERE id = ${second.task.id}`).get()!.next_id, null);
  store.finishTask(window, second.task.id);
  const made = allTasks(store).at(-1)!;
  assert.equal(raw.prepare(`SELECT next_id FROM tasks WHERE id = ${second.task.id}`).get()!.next_id, made.id);
  assert.throws(() => raw.exec(`UPDATE tasks SET next_id = ${other.id} WHERE id = ${second.task.id}`), /set once and can't be changed/);
});

test("finish, bring back, then undo both: the next one stays and the notice says so (review B6-2)", (t) => {
  const { store, clock } = scratchStore(t);
  const { task, next } = finishedDaily(store);
  clock.advance(MINUTE);
  store.restoreTask(window, task.id); // Bring back, from Done.
  clock.advance(MINUTE);
  store.finishTask(window, task.id); // Command-Z: the bring back undone.
  clock.advance(MINUTE);
  const back = undoFinish(store, task.id); // Command-Z again: the finish undone.
  assert.equal(back.status, "open");
  assert.equal(store.getTask(window, next.id).status, "open", "an earlier finish made it, so it stays");
  assert.equal(nextUndone(back, store.trail(window, task.id)), `Its next one, ${next.ref}, stays: an earlier finish made it.`);
});

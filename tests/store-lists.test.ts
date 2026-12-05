// What the store keeps for the lists by time: deferred tasks left out until
// their day, the Done tab's order, repeat rules, the suggested agent, and
// the order you drag tasks into.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { compareInGroup, openStore, StoreError, type ErrorCode, type RepeatRule, type Store, type Task, type TaskFilter } from "../src/store/index.ts";
import { listQuery, TOP } from "../src/store/open.ts";
import { asSession, cli, DAY, MINUTE, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const refused = (code: ErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof StoreError && e.code === code && (message === undefined || message.test(e.message));

const refs = (tasks: Task[]) => tasks.map((x) => x.ref);

// The test clock starts on 2026-11-12, 09:00, the Mac's own time.

test("a task deferred to a later day is left out of lists until that day, unless you ask for deferred tasks too", (t) => {
  const { store, clock } = scratchStore(t);
  store.addTask(window, { title: "Plain" });
  store.addTask(window, { title: "Deferred to tomorrow", deferUntil: "2026-11-13" });
  store.addTask(window, { title: "Deferred to today", deferUntil: "2026-11-12" });
  store.addTask(window, { title: "Deferred, due today", deferUntil: "2026-11-20", due: "2026-11-12" });
  store.addTask(window, { title: "Was deferred to yesterday", deferUntil: "2026-11-11" });

  assert.deepEqual(refs(store.listTasks(window)), ["T-5", "T-3", "T-1"]);
  assert.deepEqual(refs(store.listTasks(window, { deferred: false })), ["T-5", "T-3", "T-1"]);
  assert.deepEqual(refs(store.listTasks(window, { deferred: true })), ["T-5", "T-4", "T-3", "T-2", "T-1"]);
  // Search and who are lists too.
  assert.deepEqual(refs(store.listTasks(window, { text: "deferred" })), ["T-5", "T-3"]);
  assert.deepEqual(refs(store.listTasks(window, { text: "deferred", deferred: true })), ["T-5", "T-4", "T-3", "T-2"]);

  // The next morning, the one deferred to tomorrow comes back by itself.
  clock.advance(DAY);
  assert.deepEqual(refs(store.listTasks(window)), ["T-5", "T-3", "T-2", "T-1"]);
  assert.throws(() => store.listTasks(window, { deferred: "yes" as never }), refused("invalid", /true or false/));
});

test("a deferred task is still found by its ID, and done or dropped tasks are never left out for being deferred", (t) => {
  const { store } = scratchStore(t);
  const later = store.addTask(window, { title: "Book the flights", deferUntil: "2026-12-01" });
  assert.equal(store.getTask(ownSession, later.id).deferUntil, "2026-12-01");
  store.finishTask(window, later.id);
  assert.deepEqual(refs(store.listTasks(window, { status: ["done"] })), ["T-1"]);
});

test("the Done tab's order: newest finished first", (t) => {
  const { store, clock } = scratchStore(t);
  for (const title of ["A", "B", "C", "D"]) store.addTask(window, { title });
  for (const id of [3, 1, 4, 2]) {
    clock.advance(MINUTE);
    if (id === 4) store.dropTask(window, id);
    else store.finishTask(window, id);
  }
  assert.deepEqual(refs(store.listTasks(window, { status: ["done", "dropped"], order: "finished" })), ["T-2", "T-4", "T-1", "T-3"]);
  assert.deepEqual(refs(store.listTasks(window, { status: ["done", "dropped"], order: "made" })), ["T-4", "T-3", "T-2", "T-1"]);
  assert.deepEqual(refs(store.listTasks(window, { status: ["done", "dropped"], order: "finished", limit: 2 })), ["T-2", "T-4"]);
  // Brought back and finished again, it is the newest.
  store.restoreTask(window, 3);
  clock.advance(MINUTE);
  store.finishTask(window, 3);
  assert.deepEqual(refs(store.listTasks(window, { status: ["done", "dropped"], order: "finished" })), ["T-3", "T-2", "T-4", "T-1"]);
  assert.throws(() => store.listTasks(window, { order: "due" as never }), refused("invalid", /"made", "finished" or "list"/));
});

test("every repeat rule is kept: every day, week on chosen days, month or year, and every N of those", (t) => {
  const { store } = scratchStore(t);
  const rules: RepeatRule[] = [
    { every: "day", interval: 1, weekdays: null },
    { every: "day", interval: 3, weekdays: null },
    { every: "week", interval: 1, weekdays: null },
    { every: "week", interval: 1, weekdays: ["mon", "tue"] },
    { every: "week", interval: 2, weekdays: ["mon", "wed", "fri", "sun"] },
    { every: "month", interval: 1, weekdays: null },
    { every: "month", interval: 6, weekdays: null },
    { every: "year", interval: 1, weekdays: null },
    { every: "year", interval: 99, weekdays: null },
  ];
  for (const repeat of rules) {
    const task = store.addTask(window, { title: "Repeats", repeat });
    assert.deepEqual(task.repeat, repeat);
    assert.deepEqual(store.getTask(window, task.id).repeat, repeat, "read back from the file");
  }
  // The interval and weekdays may be left out, and weekdays come in any order and are kept in week order, once each.
  const plain = store.addTask(window, { title: "Weekly", repeat: { every: "week" } as never });
  assert.deepEqual(plain.repeat, { every: "week", interval: 1, weekdays: null });
  const days = store.updateTask(window, plain.id, { repeat: { every: "week", interval: 1, weekdays: ["sun", "thu", "mon", "thu"] } });
  assert.deepEqual(days.repeat, { every: "week", interval: 1, weekdays: ["mon", "thu", "sun"] });
  assert.equal(store.updateTask(window, plain.id, { repeat: null }).repeat, null);
});

test("a repeat that isn't a rule is refused in plain words, and nothing is written", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Water the plants" });
  const bad: [unknown, RegExp][] = [
    ["weekly", /A repeat is a rule like/],
    [["week"], /A repeat is a rule like/],
    [7, /A repeat is a rule like/],
    [{}, /"every" must be one of: day, week, month, year/],
    [{ every: "hour" }, /"every" must be one of: day, week, month, year/],
    [{ every: "weekly" }, /"every" must be one of/],
    [{ every: "week", interval: 0 }, /whole number from 1 to 99/],
    [{ every: "week", interval: 100 }, /whole number from 1 to 99/],
    [{ every: "week", interval: 1.5 }, /whole number from 1 to 99/],
    [{ every: "week", interval: "2" }, /whole number from 1 to 99/],
    [{ every: "month", interval: 1, weekdays: ["mon"] }, /Only a weekly repeat can have weekdays\. This one is every month\./],
    [{ every: "day", weekdays: ["mon"] }, /Only a weekly repeat can have weekdays/],
    [{ every: "week", weekdays: [] }, /needs at least one day/],
    [{ every: "week", weekdays: ["monday"] }, /"weekdays" must be a list of: mon, tue, wed, thu, fri, sat, sun/],
    [{ every: "week", weekdays: "mon" }, /"weekdays" must be a list of/],
    [{ every: "week", on: ["mon"] }, /"on" can't be set here\. A repeat can have: every, interval, weekdays/],
  ];
  for (const [repeat, says] of bad) {
    assert.throws(() => store.updateTask(window, task.id, { repeat: repeat as RepeatRule }), refused("invalid", says), JSON.stringify(repeat));
    assert.throws(() => store.addTask(window, { title: "x", repeat: repeat as RepeatRule }), refused("invalid", says), JSON.stringify(repeat));
  }
  assert.equal(store.getTask(window, task.id).repeat, null);
  assert.equal(store.trail(window, task.id).length, 1);
  assert.equal(store.listTasks(window).length, 1, "no task was made");
});

test("a suggested agent: whoever adds or changes a task may set it, and it is on the trail", (t) => {
  const { store } = scratchStore(t);
  const fromAgent = store.addTask(ownSession, { title: "Draft the newsletter", suggestedAgent: "writer" });
  assert.equal(fromAgent.suggestedAgent, "writer");
  assert.equal(fromAgent.who, null, "suggesting an agent doesn't give it the task");
  const mine = store.addTask(window, { title: "Plan the week" });
  assert.equal(mine.suggestedAgent, null);
  assert.equal(store.updateTask(window, fromAgent.id, { suggestedAgent: "trainer" }).suggestedAgent, "trainer");
  const session = asSession(store.startSession(window, mine.id, "claude").session);
  assert.equal(store.updateTask(session, mine.id, { suggestedAgent: "financial-advisor" }).suggestedAgent, "financial-advisor");
  assert.equal(store.updateTask(cli, mine.id, { suggestedAgent: "" }).suggestedAgent, null, "blank clears it");
  assert.deepEqual(store.trail(window, mine.id).map((l) => l.text).slice(-2), [
    "Suggested Financial advisor for it.",
    "Cleared the suggested agent.",
  ]);
});

test("a new task goes to the top of its day", (t) => {
  const { store } = scratchStore(t);
  const day = "2026-11-20";
  const first = store.addTask(window, { title: "First", due: day });
  const other = store.addTask(window, { title: "Other day", due: "2026-11-21" });
  const second = store.addTask(cli, { title: "Second", due: day });
  const third = store.addTask(ownSession, { title: "Third", due: day });
  const ordered = (due: string | null) => store.listTasks(window).filter((x) => x.due === due).sort(compareInGroup).map((x) => x.title);
  assert.deepEqual(ordered(day), ["Third", "Second", "First"]);
  assert.ok(first.position > second.position && second.position > third.position);
  assert.ok(other.position > second.position);
  // No due day is a day of its own too.
  store.addTask(window, { title: "Undated one" });
  store.addTask(window, { title: "Undated two" });
  assert.deepEqual(ordered(null), ["Undated two", "Undated one"]);
});

test("the order you drag tasks into is kept, within their day", (t) => {
  const made = scratchStore(t);
  let store: Store = made.store;
  const day = "2026-11-20";
  for (const title of ["A", "B", "C", "D"]) store.addTask(window, { title, due: day });
  const ordered = () => store.listTasks(window).filter((x) => x.due === day).sort(compareInGroup).map((x) => x.title);
  const id = (title: string) => store.listTasks(window).find((x) => x.title === title)!.id;
  assert.deepEqual(ordered(), ["D", "C", "B", "A"]);

  store.moveTask(window, id("A"), id("D"));
  assert.deepEqual(ordered(), ["A", "D", "C", "B"]);
  store.moveTask(window, id("A"), null); // After all the others of its day.
  assert.deepEqual(ordered(), ["D", "C", "B", "A"]);
  store.moveTask(cli, id("D"), id("A"));
  assert.deepEqual(ordered(), ["C", "B", "D", "A"]);
  store.moveTask(window, id("B"), id("C"));
  assert.deepEqual(ordered(), ["B", "C", "D", "A"]);
  // Moving to where it already is changes nothing.
  store.moveTask(window, id("C"), id("D"));
  assert.deepEqual(ordered(), ["B", "C", "D", "A"]);

  // It stays after the file is closed and opened, and a new task still goes on top.
  store.close();
  store = openStore(made.store.file, { now: made.clock });
  t.after(() => store.close());
  assert.deepEqual(ordered(), ["B", "C", "D", "A"]);
  store.addTask(window, { title: "E", due: day });
  assert.deepEqual(ordered(), ["E", "B", "C", "D", "A"]);

  // Moving says nothing about the task: no trail line, and it isn't marked as changed.
  const before = store.getTask(window, id("A"));
  store.moveTask(window, id("A"), id("E"));
  const after = store.getTask(window, id("A"));
  assert.deepEqual(store.trail(window, after.id).map((l) => l.kind), ["made"]);
  assert.equal(after.updatedAt, before.updatedAt);
  assert.deepEqual(ordered(), ["A", "E", "B", "C", "D"]);
});

test("changing a task's due day puts it at the top of its new day", (t) => {
  const { store } = scratchStore(t);
  for (const title of ["A", "B"]) store.addTask(window, { title, due: "2026-11-20" });
  const moving = store.addTask(window, { title: "Moving", due: "2026-11-18" });
  store.moveTask(window, moving.id, null);
  store.updateTask(window, moving.id, { due: "2026-11-20" });
  const ordered = store.listTasks(window).filter((x) => x.due === "2026-11-20").sort(compareInGroup).map((x) => x.title);
  assert.deepEqual(ordered, ["Moving", "B", "A"]);
});

test("only you arrange your tasks, and a move that makes no sense is refused in plain words", (t) => {
  const { store } = scratchStore(t);
  const a = store.addTask(window, { title: "A", due: "2026-11-20" });
  const b = store.addTask(window, { title: "B", due: "2026-11-20" });
  const other = store.addTask(window, { title: "Other day", due: "2026-11-21" });
  const done = store.addTask(window, { title: "Done", due: "2026-11-20" });
  store.finishTask(window, done.id);
  const session = asSession(store.startSession(window, a.id, "writer").session);
  const positions = () => store.listTasks(window, { status: ["open", "in_progress", "done"] }).map((x) => [x.ref, x.position]);
  const before = positions();

  for (const agent of [ownSession, session, { kind: "app" as const, why: "tidying" }]) {
    assert.throws(() => store.moveTask(agent, a.id, b.id), refused("not_allowed", /Only you arrange the order of your tasks/), agent.kind);
  }
  assert.throws(() => store.moveTask(window, a.id, other.id), refused("invalid", /due on different days\. Change its due day first/));
  assert.throws(() => store.moveTask(window, a.id, a.id), refused("invalid", /can't go before itself/));
  assert.throws(() => store.moveTask(window, a.id, done.id), refused("invalid", /T-4 is done/));
  assert.throws(() => store.moveTask(window, done.id, a.id), refused("invalid", /T-4 is done\. Bring it back before moving it/));
  assert.throws(() => store.moveTask(window, a.id, 99), refused("not_found", /T-99/));
  assert.throws(() => store.moveTask(window, 99, null), refused("not_found", /T-99/));
  assert.deepEqual(positions(), before, "nothing moved");
});

test("the Done tab, Review and a new task's place each follow an index, so they stay quick however many tasks are finished", (t) => {
  const { store } = scratchStore(t);
  for (let i = 0; i < 300; i++) {
    const task = store.addTask(window, { title: `Chore ${i}` });
    if (i % 3 === 0) store.finishTask(ownSession, task.id);
    else store.finishTask(window, task.id);
  }
  const raw = new DatabaseSync(store.file, { readOnly: true });
  t.after(() => raw.close());
  const plan = (sql: string, params: (string | number | null)[] = []) =>
    raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r) => String(r.detail)).join("\n");
  const query = (filter: TaskFilter) => {
    const { sql, params } = listQuery(window, filter, "2026-11-12");
    return plan(sql, params);
  };

  const done = query({ status: ["done", "dropped"], order: "finished", limit: 200 });
  assert.doesNotMatch(done, /TEMP B-TREE/, "the newest finished are read in order, not sorted from all of them");
  assert.match(done, /tasks_by_finished/);
  const review = query({ status: ["done", "dropped"], order: "finished", review: "2026-11-12", limit: 1000 });
  assert.doesNotMatch(review, /TEMP B-TREE/);
  assert.match(review, /tasks_to_review/, "Review is found from its mark");
  assert.match(plan(`SELECT ${TOP}`), /COVERING INDEX tasks_by_position/, "a new task finds the top without reading every task");
});

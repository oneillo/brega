// Store faults the make-better plan found (Batch 8):
// a long list cut before it was put in order (M-3, M-18, and its review's
// B8R-6: a task the person dragged to the top cut past 1,000), several search
// words taken as one phrase (M-5), a session's end putting Who back over their
// change (M-7), and a store left open while a newer app moved the file on
// (M-8, M-15). Each test failed before its fix.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { buildView } from "../src/main/views.ts";
import { CURRENT_VERSION } from "../src/store/db.ts";
import { inListOrder, StoreError, type ErrorCode, type TaskFilter } from "../src/store/index.ts";
import { listQuery } from "../src/store/open.ts";
import { app, cli, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const refused = (code: ErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof StoreError && e.code === code && (message === undefined || message.test(e.message));

test("M-3: a list in list order starts at past due and today, however many newer tasks there are", (t) => {
  const { store, clock } = scratchStore(t); // The store's day is 2026-11-12.
  const rent = store.addTask(cli, { title: "Pay the rent", due: "2026-11-01" });
  const bank = store.addTask(cli, { title: "Call the bank", due: "2026-11-12" });
  // More than the store ever reads at once (1,000), all newer, with no day.
  for (let n = 1; n <= 1005; n++) store.addTask(cli, { title: `Someday ${n}` });

  const first = store.listTasks(window, { order: "list", limit: 3 }).map((x) => x.title);
  assert.deepEqual(first, ["Pay the rent", "Call the bank", "Someday 1005"], "past due, then today, then the newest with no day");
  assert.equal(store.listTasks(window, { order: "list", limit: 200 }).length, 200, "the limit cuts after ordering");

  // The window's Tasks tab reads the same way: past due and today are never the ones left out.
  const view = buildView(store, window, { tab: "tasks", whose: "mine", showDeferred: false }, clock());
  const refs = (key: string) => view.groups.find((g) => g.key === key)!.rows.map((r) => r.ref);
  assert.deepEqual(refs("past_due"), [rent.ref]);
  assert.deepEqual(refs("today"), [bank.ref]);
  assert.equal(view.more, true, "and it still says there are more than it shows");
});

// B8R-6: past 1,000 open tasks the store read the first 1,000 in a near order
// whose tie-break was newest made, not the person's drag order, so a task they dragged
// to the top could be cut. The read now has the exact order. Shown at a cut
// of a few tasks: the store's own query, run with a smaller limit.
test("B8R-6: the list order's read is the exact list order, so a cut never leaves out a task the person dragged to the top", (t) => {
  const { store, clock } = scratchStore(t); // The store's day is 2026-11-12.
  const day = "2026-11-12";
  const raw = new DatabaseSync(store.file, { readOnly: true });
  t.after(() => raw.close());
  /** The store's query for `filter`, run as it is but cut at `limit`, in the order SQLite gives. */
  const read = (filter: TaskFilter, limit: number) => {
    const { sql, params } = listQuery(window, filter, day);
    return raw.prepare(sql).all(...params.slice(0, -1), limit).map((r) => `T-${String(r.id)}`);
  };

  // The finding's case: an old task dragged to the top of No date, behind newer ones.
  store.addTask(cli, { title: "Pay the rent", due: "2026-11-01" }); // T-1, past due
  store.addTask(cli, { title: "Call the bank", due: day }); // T-2, today
  store.addTask(cli, { title: "An old idea" }); // T-3, no date
  for (let n = 1; n <= 9; n++) store.addTask(cli, { title: `Someday ${n}` }); // T-4 to T-12, newer
  store.moveTask(window, 3, 12); // The person drags T-3 to the top of No date.
  assert.deepEqual(read({ order: "list" }, 4), ["T-1", "T-2", "T-3", "T-12"]);

  // Every group, both days, drags, a task in progress and finished ones: the
  // read's own order is inListOrder's (src/store/groups.ts), task for task.
  for (const task of [
    { title: "Due tomorrow", due: "2026-11-13" },
    { title: "Due next week", due: "2026-11-19" },
    { title: "Deferred, its day come", deferUntil: "2026-11-10" },
    { title: "Deferred to today", deferUntil: day },
    { title: "Deferred to tomorrow", deferUntil: "2026-11-13" },
    { title: "Deferred to next week", deferUntil: "2026-11-20" },
    { title: "Deferred, due today", deferUntil: "2026-11-15", due: day },
    { title: "Deferred, due past", deferUntil: "2026-11-05", due: "2026-11-03" },
    { title: "Also today", due: day },
    { title: "Also past due", due: "2026-11-01" },
    { title: "Due later still", due: "2027-01-04" },
  ]) {
    store.addTask(cli, task);
  }
  store.moveTask(window, 21, 2); // "Also today" above "Call the bank",
  store.moveTask(window, 16, 15); // "Deferred to today" above "Deferred, its day come",
  store.startWork(ownSession, 14); // "Due next week" in progress,
  for (const id of [5, 6, 7]) store.finishTask(cli, id); // three finished at one moment,
  clock.advance(60_000);
  store.dropTask(cli, 8); // and one dropped a minute later.

  const all: TaskFilter = { status: ["open", "in_progress", "done", "dropped"], deferred: true };
  const exact = inListOrder(store.listTasks(window, { ...all, limit: 1000 }), day).map((x) => x.ref);
  assert.equal(exact.length, 23);
  assert.deepEqual(read({ ...all, order: "list" }, 1000), exact);
  for (const cut of [1, 3, 7, 12, 20]) assert.deepEqual(read({ ...all, order: "list" }, cut), exact.slice(0, cut), `cut at ${cut}`);
});

test("M-5: search finds each word, in the title or the notes, in any order", (t) => {
  const { store } = scratchStore(t);
  store.addTask(window, { title: "Plan the trip to Ponce", notes: "Ask about the ferry" });
  store.addTask(window, { title: "Trip photos" });
  const find = (text: string) => store.listTasks(window, { text }).map((x) => x.ref);
  assert.deepEqual(find("trip plan"), ["T-1"], "two words, in another order than the title has them");
  assert.deepEqual(find("ferry  TRIP"), ["T-1"], "one word in the notes, one in the title");
  assert.deepEqual(find("trip"), ["T-2", "T-1"]);
  assert.deepEqual(find("trip boat"), [], "every word must be found");
});

test("M-7: a session that ends unfinished leaves Who alone when the person changed it while it ran", (t) => {
  const { store } = scratchStore(t);
  const lastLine = (id: number) => store.trail(window, id).at(-1)!.text;

  // A hand-off is running; the person takes the task back (Who: You); its tab closes.
  const a = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, a.id, "writer");
  const first = store.startSession(app("its time has come"), a.id, "writer", { handoff: true }).session;
  store.updateTask(window, a.id, { who: null });
  store.endSession(app("its tab in Rex is gone"), first.id);
  const afterA = store.getTask(window, a.id);
  assert.deepEqual([afterA.status, afterA.who, afterA.handoffAt], ["open", null, null], "the person's, open, and not tried again");
  assert.deepEqual(store.handoffsDue(window), [], "the heartbeat starts nothing");
  assert.equal(lastLine(a.id), "Session S-1 (Writer) ended before T-1 was done. It stays with you (its tab in Rex is gone).");

  // A session the person started is running; they give the task to Trainer; its tab closes.
  const b = store.addTask(window, { title: "Plan next week" });
  const second = store.startSession(window, b.id, "writer").session;
  store.updateTask(window, b.id, { who: "trainer" });
  store.endSession(app("its tab in Rex is gone"), second.id);
  const afterB = store.getTask(window, b.id);
  assert.deepEqual([afterB.status, afterB.who, afterB.handoffAt], ["open", "trainer", null]);
  assert.equal(lastLine(b.id), "Session S-2 (Writer) ended before T-2 was done. It stays with Trainer (its tab in Rex is gone).");

  // Who still the session's agent, whatever its capitals: the hand-off is tried once more, as before.
  const c = store.addTask(window, { title: "Sort the photos" });
  store.handOff(window, c.id, "writer");
  const third = store.startSession(app("its time has come"), c.id, "writer", { handoff: true }).session;
  store.updateTask(window, c.id, { who: "Writer" });
  store.endSession(app("its tab in Rex is gone"), third.id);
  assert.deepEqual(store.handoffsDue(window).map((x) => x.ref), [c.ref]);
});

test("M-8: a store left open is refused a write once a newer app has moved the file on, and writes nothing", (t) => {
  const { store } = scratchStore(t);
  store.addTask(cli, { title: "Made before the upgrade" });
  const raw = new DatabaseSync(store.file);
  t.after(() => raw.close());
  raw.exec(`PRAGMA user_version = ${CURRENT_VERSION + 1}`); // What a newer build leaves.

  const newer = refused("newer_file", /^Your tasks file was updated by a newer Brega\b.*\. Start this session or program again\.$/);
  assert.throws(() => store.addTask(cli, { title: "Made after it" }), newer);
  assert.throws(() => store.updateTask(cli, 1, { title: "Changed after it" }), newer);
  assert.throws(() => store.finishTask(cli, 1), newer);
  const rows = raw.prepare("SELECT title, status FROM tasks").all().map((row) => ({ ...row }));
  assert.deepEqual(rows, [{ title: "Made before the upgrade", status: "open" }], "nothing was written");
  assert.equal((raw.prepare("SELECT count(*) AS n FROM trail").get() as { n: number }).n, 1);
});

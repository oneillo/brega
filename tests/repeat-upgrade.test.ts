// A tasks file from before repeating tasks made their next one (layout
// version 5, Batch 3's) is upgraded in place: every task kept, none with a
// next one yet, and a repeating task finished after the upgrade makes its
// next one, once.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CURRENT_VERSION, fileVersion, upgrade } from "../src/store/db.ts";
import { openStore, STATUSES } from "../src/store/index.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { fakeClock, window } from "./helpers/store-setup.ts";

/** A file as Batch 3 left it: a weekly task due Monday, and one done long ago that repeated. */
function batchThreeFile(file: string): void {
  const old = new DatabaseSync(file);
  upgrade(old, file, 5);
  old.exec(`
    INSERT INTO tasks (title, notes, due_day, repeat_every, repeat_interval, repeat_weekdays, status, position, origin_kind, origin_via, created_at, updated_at)
      VALUES ('Take out the bins', 'Blue ones', '2026-11-09', 'week', 1, 'mon', 'open', -1, 'you', 'window', '2026-11-01T09:00:00.000Z', '2026-11-01T09:00:00.000Z');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (1, '2026-11-01T09:00:00.000Z', 'you', 'window', 'made', 'Made this task.');
    INSERT INTO tasks (title, due_day, repeat_every, repeat_interval, status, position, origin_kind, origin_via, created_at, updated_at, finished_at,
                       finished_by_kind, finished_by_via)
      VALUES ('Old monthly', '2026-10-01', 'month', 1, 'done', -2, 'you', 'window', '2026-09-01T09:00:00.000Z', '2026-10-01T09:00:00.000Z',
              '2026-10-01T09:00:00.000Z', 'you', 'window');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (2, '2026-09-01T09:00:00.000Z', 'you', 'window', 'made', 'Made this task.');
  `);
  assert.equal(fileVersion(old), 5);
  old.close();
}

test("a file from Batch 3 is upgraded: tasks kept, and a repeating one finished after makes its next one, once", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  batchThreeFile(file);
  const store = openStore(file, { now: fakeClock() }); // Thursday, Nov 12, 2026
  t.after(() => store.close());

  const raw = new DatabaseSync(file);
  t.after(() => raw.close());
  assert.equal(fileVersion(raw), CURRENT_VERSION);
  assert.deepEqual(
    raw.prepare("SELECT id, next_id FROM tasks ORDER BY id").all().map((r) => [r.id, r.next_id]),
    [[1, null], [2, null]],
    "no task has a next one yet",
  );
  const kept = store.getTask(window, 1);
  assert.deepEqual([kept.title, kept.notes, kept.due, kept.repeat], ["Take out the bins", "Blue ones", "2026-11-09", { every: "week", interval: 1, weekdays: ["mon"] }]);

  // Done three days late: the next Monday after today.
  store.finishTask(window, 1);
  const next = store.getTask(window, 3);
  assert.deepEqual([next.title, next.due, next.origin.kind], ["Take out the bins", "2026-11-16", "app"]);
  assert.equal(raw.prepare("SELECT next_id FROM tasks WHERE id = 1").get()!.next_id, 3);
  store.restoreTask(window, 1);
  store.finishTask(window, 1);
  assert.equal(store.listTasks(window, { status: [...STATUSES], deferred: true }).length, 3, "no second next one");

  // The one done before the upgrade, brought back and done again, makes its next one now (it never had one).
  store.restoreTask(window, 2);
  store.finishTask(window, 2);
  assert.equal(store.getTask(window, 4).due, "2026-12-01");

  // The new rule is kept by the database.
  assert.throws(() => raw.exec("UPDATE tasks SET next_id = NULL WHERE id = 1"), /set once and can't be changed/);
});

/**
 * A file as Batch 5 left it (layout version 7): a monthly task due on the
 * 30th, one on Feb 28 that once was the 31st (nothing says so), a yearly one
 * on a defer day, a weekly one, one that doesn't repeat, and a monthly one
 * that is done.
 */
function batchFiveFile(file: string): void {
  const old = new DatabaseSync(file);
  upgrade(old, file, 7);
  const add = old.prepare(
    `INSERT INTO tasks (title, defer_day, due_day, repeat_every, repeat_interval, repeat_weekdays, status, position, origin_kind, origin_via, created_at, updated_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'you', 'window', '2026-11-01T09:00:00.000Z', '2026-11-01T09:00:00.000Z', ?)`,
  );
  const rows: [string, string | null, string | null, string | null, number | null, string | null, string, string | null][] = [
    ["Pay the rent", null, "2026-11-30", "month", 1, null, "open", null],
    ["Water bill", null, "2027-02-28", "month", 1, null, "open", null],
    ["Renew the passport", "2027-03-31", null, "year", 1, null, "open", null],
    ["Take out the bins", null, "2026-11-16", "week", 1, "mon", "open", null],
    ["Call the bank", null, "2026-11-20", null, null, null, "open", null],
    ["Old monthly", null, "2026-10-31", "month", 1, null, "done", "2026-10-31T09:00:00.000Z"],
  ];
  rows.forEach((r, i) => {
    add.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], -(i + 1), r[7]);
    old.prepare("INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (?, '2026-11-01T09:00:00.000Z', 'you', 'window', 'made', 'Made this task.')").run(i + 1);
  });
  assert.equal(fileVersion(old), 7);
  old.close();
}

test("a file from Batch 5 is upgraded: every task kept, each repeating one keeps its rule and the day it is on (Batch 6)", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  batchFiveFile(file);
  const before = new DatabaseSync(file);
  const rowsBefore = before.prepare("SELECT * FROM tasks ORDER BY id").all();
  const trailBefore = before.prepare("SELECT * FROM trail ORDER BY id").all();
  before.close();

  const clock = fakeClock(); // Thursday, Nov 12, 2026
  const store = openStore(file, { now: clock });
  t.after(() => store.close());
  const raw = new DatabaseSync(file);
  t.after(() => raw.close());
  assert.equal(fileVersion(raw), CURRENT_VERSION);

  // Nothing else changed: each task as it was, with no day of the month of its own yet, and every trail line.
  const rowsAfter = raw.prepare("SELECT * FROM tasks ORDER BY id").all();
  assert.equal(rowsAfter.length, 6);
  assert.deepEqual(
    rowsAfter.map((r) => r.repeat_day),
    [null, null, null, null, null, null],
  );
  assert.deepEqual(rowsAfter.map(({ repeat_day: _, ...rest }) => rest), rowsBefore.map((r) => ({ ...r })));
  assert.deepEqual(raw.prepare("SELECT * FROM trail ORDER BY id").all(), trailBefore);

  // Each one takes its day from the day it is on: the 30th stays the 30th, past February too.
  const series = (id: number, count: number): (string | null)[] => {
    const days: (string | null)[] = [];
    let open = store.getTask(window, id);
    for (let i = 0; i < count; i++) {
      clock.set(new Date(`${open.due ?? open.deferUntil}T09:00`));
      store.finishTask(window, open.id);
      open = store.listTasks(window, { status: [...STATUSES], deferred: true, limit: 1000 }).sort((a, b) => b.id - a.id)[0]!;
      days.push(open.due ?? open.deferUntil);
    }
    return days;
  };
  assert.deepEqual(series(1, 4), ["2026-12-30", "2027-01-30", "2027-02-28", "2027-03-30"]);
  assert.deepEqual(series(2, 2), ["2027-03-28", "2027-04-28"], "Feb 28 was the day it was on: nothing says it was ever the 31st");
  assert.deepEqual(series(3, 2), ["2028-03-31", "2029-03-31"]);
  assert.deepEqual(series(4, 2), ["2026-11-23", "2026-11-30"]);
  assert.equal(store.getTask(window, 5).repeat, null);
});

test("a file from Batch 5 missing its next-once rule still upgrades, and gets every rule back (Batch 6 review, B6-1)", (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  batchFiveFile(file);
  const old = new DatabaseSync(file);
  old.exec("DROP TRIGGER tasks_next_once;"); // Another program took the rule out.
  old.close();

  const store = openStore(file, { now: fakeClock() });
  t.after(() => store.close());
  assert.equal(store.listTasks(window, { status: [...STATUSES], deferred: true, limit: 1000 }).length, 6, "every task, in a file that opens");

  const fresh = openStore(join(folder, "fresh.db"), { now: fakeClock() });
  fresh.close();
  const rules = (path: string) => {
    const raw = new DatabaseSync(path);
    try {
      assert.equal(fileVersion(raw), CURRENT_VERSION);
      return raw.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all();
    } finally {
      raw.close();
    }
  };
  assert.deepEqual(rules(file), rules(join(folder, "fresh.db")), "the same rules as a new file");
});

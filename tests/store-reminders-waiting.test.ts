// Reminders that wait for the person's OK (Batch 34): a run nobody watched adds
// one, and only the window sees it whole, approves it (it goes to Reminders, to
// the list it was added for, and leaves Brega), dismisses it (its words
// leave the file) or brings it back with Undo. The file's new layout step
// keeps a copy of the file before it changes anything. Every test uses a
// throwaway data folder and a stand-in for the Reminders helper.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openBridge } from "../src/reminders/bridge.ts";
import { approveReminder, dismissReminder, undoDismissReminder, waitingReminders } from "../src/store/approve.ts";
import { BEFORE_UPDATE_COPY, CURRENT_VERSION, fileVersion, upgrade } from "../src/store/db.ts";
import { copiesFolder, openStore, type Actor, type Store } from "../src/store/index.ts";
import { addReminder, changeReminder, deleteReminder } from "../src/store/reminders.ts";
import { chooseLists } from "./helpers/reminder-lists.ts";
import { remindersStandIn, type RemindersStandIn } from "./helpers/reminders-standin.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { asSession, cli, MINUTE, ownSession, scratchStore, window, type FakeClock } from "./helpers/store-setup.ts";

const HEARTBEAT: Actor = { kind: "app", why: "a hand-off came due" };

interface Setup {
  store: Store;
  clock: FakeClock;
  folder: string;
  reminders: RemindersStandIn;
  bridge: ReturnType<typeof openBridge>;
  /** A run nobody watched, started for T-1. */
  run: Actor;
  runSessionId: number;
}

function setup(t: TestContext): Setup {
  const { store, clock, folder } = scratchStore(t);
  const reminders = remindersStandIn(t, { access: "allowed", dataFolder: folder });
  chooseLists(folder, { personal: { id: "list-1", name: "Errands" }, shared: { id: "list-2", name: "Family" } });
  const bridge = openBridge(folder, reminders.env);
  const seed = store.addTask(window, { title: "Plan the week" });
  store.handOff(window, seed.id, "claude");
  const { session } = store.startSession(HEARTBEAT, seed.id, "claude", { handoff: true });
  assert.equal(session.attended, false);
  return { store, clock, folder, reminders, bridge, run: asSession(session), runSessionId: session.id };
}

/** Straight from the file, behind the store's back. */
function raw(folder: string, sql: string, ...params: (string | number)[]): unknown[] {
  const db = new DatabaseSync(join(folder, "tasks.db"), { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

const adds = (r: RemindersStandIn) => r.calls().filter((c) => c.op === "add");

test("a run nobody watched adds a reminder that waits for his OK: nothing goes to Reminders, and its task's trail says so without its words", async (t) => {
  const s = setup(t);
  const out = await addReminder(s.store, s.bridge, s.run, null, "shared", { title: "Pick up the cake", note: "From the bakery on Main.", day: "2026-11-14", time: "16:30" });
  assert.equal(out.kind, "waiting");
  assert.ok(out.kind === "waiting");
  const w = out.waiting;
  assert.equal(w.ref, "R-1");
  assert.deepEqual([w.role, w.listId, w.title, w.note, w.day, w.time], ["shared", "list-2", "Pick up the cake", "From the bakery on Main.", "2026-11-14", "16:30"]);
  assert.deepEqual(w.by, { kind: "started session", via: "connector", sessionId: s.runSessionId, agent: "claude", attended: false });
  assert.equal(w.taskId, 1);
  assert.equal(w.sendFailure, null);
  assert.equal(w.createdAt, w.updatedAt);
  assert.deepEqual(adds(s.reminders), [], "nothing reached Reminders");
  assert.deepEqual(s.reminders.calls(), [], "the helper wasn't even started");

  const line = s.store.trail(window, 1).at(-1)!;
  assert.equal(line.kind, "note");
  assert.equal(line.by.sessionId, s.runSessionId);
  assert.match(line.text, /shared list/);
  assert.match(line.text, /R-1/);
  assert.doesNotMatch(line.text, /cake|bakery/i, "no words of the reminder on the trail");
});

test("only you, in the window, see the waiting ones, approve, dismiss or bring one back", async (t) => {
  const s = setup(t);
  const out = await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Call the plumber" });
  assert.ok(out.kind === "waiting");
  const others: Actor[] = [s.run, ownSession, cli, { kind: "own session", via: "command line" }, HEARTBEAT];
  for (const actor of others) {
    assert.throws(() => waitingReminders(s.store, actor), { code: "not_allowed" });
    await assert.rejects(approveReminder(s.store, s.bridge, actor, out.waiting.id, out.waiting.updatedAt), { code: "not_allowed" });
    assert.throws(() => dismissReminder(s.store, actor, out.waiting.id), { code: "not_allowed" });
    assert.throws(() => undoDismissReminder(s.store, actor, out.waiting), { code: "not_allowed" });
  }
  assert.deepEqual(adds(s.reminders), []);
  assert.deepEqual(waitingReminders(s.store, window).map((w) => w.ref), ["R-1"]);
});

test("Approve sends it as he read it, to the list it was added for, and its words leave the file", async (t) => {
  const s = setup(t);
  const out = await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Renew the parking permit", note: "Online form.", day: "2026-11-20" });
  assert.ok(out.kind === "waiting");
  const [seen] = waitingReminders(s.store, window);
  await approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt);
  assert.deepEqual(waitingReminders(s.store, window), []);
  const sent = s.reminders.state().reminders["list-1"]!;
  assert.deepEqual(sent.map((r) => [r.title, r.note, r.day, r.time]), [["Renew the parking permit", "Online form.", "2026-11-20", null]]);
  assert.deepEqual(s.reminders.state().reminders["list-2"], [], "not the other list");
  assert.deepEqual(raw(s.folder, "SELECT * FROM waiting_reminders"), [], "its words are gone from the file");
  // Approved, it can't be approved again, changed or withdrawn by the session.
  await assert.rejects(approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt), { code: "not_found" });
  await assert.rejects(changeReminder(s.store, s.bridge, s.run, null, "R-1", { title: "Changed after" }), { code: "not_allowed" });
  assert.equal(adds(s.reminders).length, 1);
});

test("Approve is refused if the session changed it after he opened it", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Book the vet" });
  const [seen] = waitingReminders(s.store, window);
  s.clock.advance(MINUTE);
  await changeReminder(s.store, s.bridge, s.run, null, "R-1", { title: "Book the vet and the groomer" });
  await assert.rejects(approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt), /changed it after you opened it/);
  assert.deepEqual(adds(s.reminders), [], "nothing sent");
  const [now] = waitingReminders(s.store, window);
  assert.equal(now!.title, "Book the vet and the groomer");
  assert.notEqual(now!.updatedAt, seen!.updatedAt);
  await approveReminder(s.store, s.bridge, window, now!.id, now!.updatedAt);
  assert.deepEqual(s.reminders.state().reminders["list-1"]!.map((r) => r.title), ["Book the vet and the groomer"]);
});

test("a change in the same millisecond still moves updatedAt on, so Approve can tell", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Water the plants" });
  const [seen] = waitingReminders(s.store, window);
  await changeReminder(s.store, s.bridge, s.run, null, "R-1", { note: "The ferns too." });
  const [now] = waitingReminders(s.store, window);
  assert.ok(now!.updatedAt > seen!.updatedAt);
  await assert.rejects(approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt), { code: "invalid" });
});

test("a list swapped in Settings since it was added: Approve sends nothing, and it stays waiting with the reason", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Buy stamps" });
  const other = s.reminders.addList("Someone else's list");
  chooseLists(s.folder, { personal: other, shared: { id: "list-2", name: "Family" } });
  const [seen] = waitingReminders(s.store, window);
  await assert.rejects(approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt), /isn't the one it was added for/);
  assert.deepEqual(adds(s.reminders), [], "nothing reached any list");
  const [still] = waitingReminders(s.store, window);
  assert.match(still!.sendFailure!, /isn't the one it was added for/);
  assert.equal(still!.listId, "list-1", "it keeps the list it was added for");
  assert.doesNotMatch(still!.sendFailure!, /\n/);

  // The list set to None: the same, with its own reason.
  chooseLists(s.folder, { personal: null, shared: null });
  await assert.rejects(approveReminder(s.store, s.bridge, window, still!.id, still!.updatedAt), /No personal list is set/);
  assert.match(waitingReminders(s.store, window)[0]!.sendFailure!, /No personal list is set/);

  // Picked again: it goes.
  chooseLists(s.folder, { personal: { id: "list-1", name: "Errands" }, shared: null });
  await approveReminder(s.store, s.bridge, window, still!.id, still!.updatedAt);
  assert.deepEqual(s.reminders.state().reminders["list-1"]!.map((r) => r.title), ["Buy stamps"]);
});

test("the list gone from Reminders, or no access: it stays waiting with the reason in one line", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "shared", { title: "Bring the chairs" });
  const [seen] = waitingReminders(s.store, window);
  s.reminders.deleteList("list-2");
  await assert.rejects(approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt), /gone from Reminders/);
  assert.match(waitingReminders(s.store, window)[0]!.sendFailure!, /gone from Reminders.*pick it again/i);

  s.reminders.setAccess("denied");
  await assert.rejects(approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt), /no access to Reminders/);
  const [still] = waitingReminders(s.store, window);
  assert.match(still!.sendFailure!, /no access to Reminders\. Turn it on in System Settings/);
  assert.ok(!s.reminders.calls().some((c) => c.op === "ask_for_access"), "Approve never asks macOS for access");
});

test("two Approves at once send it once", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Order the new filter" });
  const [seen] = waitingReminders(s.store, window);
  const results = await Promise.allSettled([
    approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt),
    approveReminder(s.store, s.bridge, window, seen!.id, seen!.updatedAt),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(adds(s.reminders).length, 1, "sent once");
  assert.deepEqual(waitingReminders(s.store, window), []);
});

test("while it is being sent, the session can't change or withdraw it, and he can't dismiss it", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Return the library books" });
  const [seen] = waitingReminders(s.store, window);
  s.reminders.mode("hangs");
  const slow = openBridge(s.folder, s.reminders.env, { waitMs: 1500 });
  const sending = approveReminder(s.store, slow, window, seen!.id, seen!.updatedAt);
  await new Promise((r) => setTimeout(r, 300));
  await assert.rejects(changeReminder(s.store, s.bridge, s.run, null, "R-1", { title: "Something else" }), { code: "not_allowed" });
  assert.throws(() => dismissReminder(s.store, window, seen!.id), /being sent/);
  await assert.rejects(sending, { code: "not_allowed" });
  // The send failed (no answer in time): it waits again, with the reason, and can be approved again.
  const [still] = waitingReminders(s.store, window);
  assert.equal(still!.title, "Return the library books");
  assert.match(still!.sendFailure!, /didn't answer in time/);
});

test("Dismiss takes its words out of the file, and Undo puts it back under the same number", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Cancel the gym trial", note: "Before Friday." });
  await addReminder(s.store, s.bridge, s.run, null, "shared", { title: "Second one" });
  const dismissed = dismissReminder(s.store, window, 1);
  assert.equal(dismissed.ref, "R-1");
  assert.equal(dismissed.title, "Cancel the gym trial");
  assert.deepEqual(waitingReminders(s.store, window).map((w) => w.ref), ["R-2"]);
  assert.deepEqual(raw(s.folder, "SELECT id FROM waiting_reminders WHERE title LIKE '%gym%'"), [], "its words left the file");
  assert.throws(() => dismissReminder(s.store, window, 1), { code: "not_found" });
  await assert.rejects(approveReminder(s.store, s.bridge, window, 1, dismissed.updatedAt), { code: "not_found" });

  const back = undoDismissReminder(s.store, window, dismissed);
  assert.deepEqual(back, dismissed, "as it was, same number, same everything");
  assert.deepEqual(waitingReminders(s.store, window).map((w) => w.ref), ["R-1", "R-2"]);
  assert.throws(() => undoDismissReminder(s.store, window, dismissed), /waiting already/);
  // A number the file never gave out can't be made up through Undo.
  assert.throws(() => undoDismissReminder(s.store, window, { ...dismissed, id: 99, ref: "R-99" }), { code: "invalid" });
  // A new one after all this gets a new number: numbers are never reused.
  const third = await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Third" });
  assert.ok(third.kind === "waiting");
  assert.equal(third.waiting.ref, "R-3");
  assert.deepEqual(adds(s.reminders), []);
});

test("once approved, dismissed or withdrawn, its words are nowhere in the file, free space included", async (t) => {
  const s = setup(t);
  const words = ["Zanzibar-approved", "Quixotic-dismissed", "Marmalade-withdrawn"];
  for (const title of words) await addReminder(s.store, s.bridge, s.run, null, "personal", { title, note: `${title} note` });
  const [first] = waitingReminders(s.store, window);
  await approveReminder(s.store, s.bridge, window, first!.id, first!.updatedAt);
  dismissReminder(s.store, window, 2);
  await deleteReminder(s.store, s.bridge, s.run, null, "R-3");
  // Fold anything still in the write-ahead log into the file, so this reads the file's own pages,
  // free space included. SQLite never does this by itself while the file is open: its own
  // checkpoints leave the log as long as it was. The store empties the log after each of these
  // (B34-S4), and tests/b34-security-wal.test.ts checks the log with nothing forced.
  const db = new DatabaseSync(join(s.folder, "tasks.db"), { timeout: 10_000 });
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  const bytes = readFileSync(join(s.folder, "tasks.db")).toString("latin1");
  for (const title of words) assert.ok(!bytes.includes(title), `${title} is gone from the file`);
});

test("the database itself keeps where a waiting reminder came from: only a run nobody watched makes one, and its list and session are set once", async (t) => {
  const s = setup(t);
  await addReminder(s.store, s.bridge, s.run, null, "personal", { title: "Feed the cat" });
  const db = new DatabaseSync(join(s.folder, "tasks.db"), { timeout: 10_000 });
  t.after(() => db.close());
  for (const sql of ["UPDATE waiting_reminders SET list_id = 'list-9'", "UPDATE waiting_reminders SET session_id = 99", "UPDATE waiting_reminders SET role = 'shared'", "UPDATE waiting_reminders SET created_at = '2030-01-01T00:00:00.000Z'"]) {
    assert.throws(() => db.exec(sql), /set once/, sql);
  }
  // A watched session's record can't be made to own one.
  const watched = s.store.startSession(window, s.store.addTask(window, { title: "Watched" }).id, "claude").session;
  assert.throws(
    () =>
      db.exec(
        `INSERT INTO waiting_reminders (role, list_id, title, session_id, task_id, created_at, updated_at) VALUES ('personal', 'list-1', 'x', ${watched.id}, ${watched.taskId}, 'a', 'a')`,
      ),
    /nobody watched/,
  );
  assert.throws(() => db.exec("INSERT INTO waiting_reminders (role, list_id, title, day, time, session_id, task_id, created_at, updated_at) VALUES ('personal', 'list-1', 'x', NULL, '09:00', 1, 1, 'a', 'a')"), /CHECK/);
});

test("the layout step: a file from before reminders gets a whole copy as it was, then the new tables", (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  const old = new DatabaseSync(file);
  upgrade(old, file, CURRENT_VERSION - 1);
  old.prepare("INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at) VALUES ('Renew the lease', 'open', 'you', 'window', 'a', 'a')").run();
  old.close();
  const store = openStore(file);
  t.after(() => store.close());
  const copy = join(copiesFolder(folder), BEFORE_UPDATE_COPY);
  assert.ok(existsSync(copy), "the copy before the update is there");
  const before = new DatabaseSync(copy, { readOnly: true });
  t.after(() => before.close());
  assert.equal(fileVersion(before), CURRENT_VERSION - 1);
  assert.equal((before.prepare("SELECT title FROM tasks").get() as { title: string }).title, "Renew the lease");
  const tables = raw(folder, "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%reminder%' ORDER BY name").map((r) => (r as { name: string }).name);
  assert.deepEqual(tables, ["reminder_counts", "reminder_records", "waiting_reminders"]);
  // The record of who added what has no place for a title or a note.
  const columns = raw(folder, "SELECT name FROM pragma_table_info('reminder_records')").map((r) => (r as { name: string }).name);
  assert.deepEqual(columns.sort(), ["added_at", "list_id", "reminder_id", "role", "session_key"]);
  const counts = raw(folder, "SELECT name FROM pragma_table_info('reminder_counts')").map((r) => (r as { name: string }).name);
  assert.deepEqual(counts.sort(), ["added", "last_at", "session_key"]);
  const rules = raw(folder, "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%reminder%' ORDER BY name").map((r) => (r as { name: string }).name);
  assert.deepEqual(rules, ["waiting_reminders_fixed", "waiting_reminders_made"]);
});

test("a file made by the first layout step and upgraded all the way has the same reminder tables and rules", (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  const old = new DatabaseSync(file);
  upgrade(old, file, 1);
  old.close();
  openStore(file).close();
  const names = (type: string) => raw(folder, `SELECT name FROM sqlite_master WHERE type = '${type}' AND name LIKE '%reminder%' ORDER BY name`).map((r) => (r as { name: string }).name);
  assert.deepEqual(names("table"), ["reminder_counts", "reminder_records", "waiting_reminders"]);
  assert.deepEqual(names("trigger"), ["waiting_reminders_fixed", "waiting_reminders_made"]);
});

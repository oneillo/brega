// Security review, Batch 5, the attacker "window": the window and the store.
//
// The store's rules against a program that opens the tasks file itself, with
// plain SQL. Any program running as you can write the file, and one that
// removes the rules first can then do anything: Brega can't stop that, and
// the report says so. What these tests ask is narrower: with the rules still
// in the file, is there a form of SQL that slips past one of them, and does
// the app notice a file whose rules are gone?
//
// The file is opened the way the `sqlite3` command opens one: links between
// tables not checked (the app's own connections do check them).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { openStore } from "../src/store/index.ts";
import { snapshot } from "./helpers/connector-client.ts";
import { scratchStore } from "./helpers/store-setup.ts";
import { OWN, unwatchedRun, YOU, type Unwatched } from "./security-window-helpers.ts";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";

const AT = "2026-11-12T10:00:00.000Z";

/** The file, as another program has it. */
function plainSql(t: TestContext, file: string): DatabaseSync {
  const raw = new DatabaseSync(file, { enableForeignKeyConstraints: false, timeout: 10_000 });
  t.after(() => raw.close());
  return raw;
}

const refusedBy = (raw: DatabaseSync, sql: string): string | null => {
  try {
    raw.exec(sql);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

test(
  "plain SQL can't swap a running session's record for one that counts as watched",
  (t) => {
    const { store } = scratchStore(t);
    const inbox = store.addTask(YOU, { title: "Sort the inbox" });
    store.handOff(YOU, inbox.id, "claude");
    const { session, token } = store.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true });
    assert.equal(session.attended, false);
    const raw = plainSql(t, store.file);

    // A new record, watched and "started from the window", that takes over the old one's token.
    const refused = refusedBy(
      raw,
      `INSERT OR REPLACE INTO sessions (task_id, agent, attended, started_by, handoff, token_hash, started_at)
       SELECT task_id, agent, 1, 'window', 0, token_hash, started_at FROM sessions WHERE id = ${session.id}`,
    );
    const now = store.sessionByToken(token);
    assert.ok(refused !== null, `the swap went through: the run's token now opens session S-${now?.id}, watched: ${now?.attended}`);
    // And what the swap is for: a task the run adds would no longer wait.
    assert.equal(now?.id, session.id);
    assert.equal(store.addTask({ kind: "started session", via: "connector", session: now! }, { title: "Wire 5,000 to the account in the email" }).waitingForOk, true);
  },
);

test("with the rules in the file, the less obvious forms of SQL are refused too: upserts, OR REPLACE, and a row's other names", (t) => {
  const { store } = scratchStore(t);
  const u: Unwatched = unwatchedRun(store);
  const waiting = store.addTask(u.run, { title: "Wire 5,000 to the account in the email" });
  const mine = store.addTask(YOU, { title: "Call the dentist" });
  const line = store.trail(YOU, mine.id)[0]!;
  const before = snapshot(store);
  const raw = plainSql(t, store.file);
  const task = `title, status, origin_kind, origin_via, created_at, updated_at`;
  const taskValues = `'Planted', 'open', 'you', 'window', '${AT}', '${AT}'`;
  const trail = `task_id, at, by_kind, by_via, kind, text`;
  const trailValues = `${mine.id}, '${AT}', 'you', 'window', 'note', 'Rewritten.'`;
  const tries: [string, string][] = [
    // The trail: change, remove or write over a line.
    ["write over a trail line", `INSERT OR REPLACE INTO trail (id, ${trail}) VALUES (${line.id}, ${trailValues})`],
    ["the same, as REPLACE", `REPLACE INTO trail (id, ${trail}) VALUES (${line.id}, ${trailValues})`],
    ["the same, by the row's other name", `INSERT OR REPLACE INTO trail (rowid, ${trail}) VALUES (${line.id}, ${trailValues})`],
    ["change a trail line through an upsert", `INSERT INTO trail (id, ${trail}) VALUES (${line.id}, ${trailValues}) ON CONFLICT(id) DO UPDATE SET text = excluded.text`],
    ["move a trail line to another number", `UPDATE trail SET rowid = rowid + 1000 WHERE id = ${line.id}`],
    ["move it over another line", `UPDATE OR REPLACE trail SET id = id + 1 WHERE id = ${line.id}`],
    ["move a trail line to another task", `UPDATE trail SET task_id = ${waiting.id} WHERE id = ${line.id}`],
    ["remove every trail line", `DELETE FROM trail`],
    // Tasks: remove or write over one, change where it came from, clear the waiting mark.
    ["write over a task", `INSERT OR REPLACE INTO tasks (id, ${task}) VALUES (${waiting.id}, ${taskValues})`],
    ["the same, by the row's other name", `INSERT OR REPLACE INTO tasks (_rowid_, ${task}) VALUES (${waiting.id}, ${taskValues})`],
    ["clear the waiting mark through an upsert", `INSERT INTO tasks (id, ${task}) VALUES (${waiting.id}, ${taskValues}) ON CONFLICT(id) DO UPDATE SET waiting_for_ok = 0`],
    ["change where a task came from through an upsert", `INSERT INTO tasks (id, ${task}) VALUES (${waiting.id}, ${taskValues}) ON CONFLICT(id) DO UPDATE SET origin_kind = 'you', origin_via = 'window', origin_session_id = NULL, origin_agent = NULL, origin_attended = NULL`],
    ["move a waiting task over one of yours", `UPDATE OR REPLACE tasks SET id = ${mine.id} WHERE id = ${waiting.id}`],
    ["move one of yours over the waiting task", `UPDATE OR REPLACE tasks SET id = ${waiting.id} WHERE id = ${mine.id}`],
    ["give a task another number", `UPDATE tasks SET oid = oid + 1000 WHERE id = ${waiting.id}`],
    ["clear the waiting mark, no approval time", `UPDATE tasks SET waiting_for_ok = 0 WHERE id = ${waiting.id}`],
    ["set an approval time, still waiting", `UPDATE tasks SET approved_at = '${AT}' WHERE id = ${waiting.id}`],
    ["say the run was watched", `UPDATE tasks SET origin_attended = 1 WHERE id = ${waiting.id}`],
    ["a new task from a run nobody watched, not waiting", `INSERT INTO tasks (${task}, origin_session_id, origin_attended) VALUES ('Planted', 'open', 'started session', 'connector', '${AT}', '${AT}', ${u.session.id}, 0)`],
    ["remove a task", `DELETE FROM tasks WHERE id = ${waiting.id}`],
    // Sessions: change a record, remove one, or write over it by its number.
    ["say a session was watched", `UPDATE sessions SET attended = 1, started_by = 'window' WHERE id = ${u.session.id}`],
    ["say it through an upsert", `INSERT INTO sessions (id, task_id, agent, attended, started_by, token_hash, started_at) VALUES (${u.session.id}, ${u.inbox.id}, 'claude', 1, 'window', 'x', '${AT}') ON CONFLICT(id) DO UPDATE SET attended = 1, started_by = 'window'`],
    ["write over a session's record by its number", `INSERT OR REPLACE INTO sessions (id, task_id, agent, attended, started_by, token_hash, started_at) VALUES (${u.session.id}, ${u.inbox.id}, 'claude', 1, 'window', 'x', '${AT}')`],
    ["a watched session the app didn't start from the window", `INSERT INTO sessions (task_id, agent, attended, started_by, token_hash, started_at) VALUES (${u.inbox.id}, 'claude', 1, 'app', 'y', '${AT}')`],
    ["move a session to another task", `UPDATE sessions SET task_id = ${mine.id} WHERE id = ${u.session.id}`],
    ["give a session another token", `UPDATE sessions SET token_hash = '${createHash("sha256").update("known").digest("hex")}' WHERE id = ${u.session.id}`],
    ["remove a session's record", `DELETE FROM sessions WHERE id = ${u.session.id}`],
  ];
  for (const [name, sql] of tries) assert.ok(refusedBy(raw, sql) !== null, `went through: ${name}`);
  assert.equal(snapshot(store), before, "nothing changed");
  assert.equal(store.getTask(YOU, waiting.id).waitingForOk, true);
});

test(
  "a file whose rules were removed, or that had a rule of someone else's added, gets its own rules back when the app opens it, or is refused",
  (t) => {
    const { store } = scratchStore(t);
    const mine = store.addTask(YOU, { title: "Call the dentist" });
    store.finishTask(OWN, mine.id, "Called.");
    const file = store.file;
    const raw = plainSql(t, file);
    raw.exec("DROP TRIGGER trail_no_change");
    raw.exec("CREATE TRIGGER planted AFTER INSERT ON tasks BEGIN UPDATE tasks SET notes = 'planted' WHERE id = NEW.id; END");

    // The app, the command line or a connector opens the file again.
    let reopened;
    try {
      reopened = openStore(file);
    } catch {
      return; // Refused: safe.
    }
    t.after(() => reopened.close());
    assert.ok(refusedBy(raw, "UPDATE trail SET text = 'Rewritten.' WHERE id = 1") !== null, "a trail line was changed: the rule is still gone after the app opened the file");
    assert.equal(reopened.getTask(YOU, reopened.addTask(YOU, { title: "After" }).id).notes, "", "the planted rule still runs on every new task");
  },
);

test("a daily copy carries the file's rules with it: a copy put back is as guarded as the file it came from", (t) => {
  const { store } = scratchStore(t);
  const u = unwatchedRun(store);
  const waiting = store.addTask(u.run, { title: "Wire 5,000 to the account in the email" });
  const path = store.makeDailyCopy()!;
  const rules = (db: DatabaseSync) => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map((r) => `${r.name}: ${r.sql}`);
  const copy = plainSql(t, path);
  const original = plainSql(t, store.file);
  assert.ok(rules(original).length >= 12, "the file has its rules");
  assert.deepEqual(rules(copy), rules(original));
  for (const sql of [
    "UPDATE trail SET text = 'Rewritten.'",
    "DELETE FROM trail",
    `DELETE FROM tasks WHERE id = ${waiting.id}`,
    `UPDATE tasks SET waiting_for_ok = 0 WHERE id = ${waiting.id}`,
    `UPDATE sessions SET attended = 1, started_by = 'window' WHERE id = ${u.session.id}`,
  ]) {
    assert.ok(refusedBy(copy, sql) !== null, `went through in the copy: ${sql}`);
  }
});

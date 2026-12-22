// Reminders agents add to Apple Reminders, through the connector (Batch 34;
// the behaviour is spec.md, "Apple Reminders: a personal list and a shared
// one", and the interface is at the end of types.ts). The way to Reminders
// itself is the bridge (src/reminders/).
//
// The rules, kept here whoever calls:
// - Only an agent's session, through the connector, adds, reads, changes or
//   withdraws a reminder. Who it is comes from the Actor, worked out from how
//   the session started (actor.ts), and "the same session" from that too: a
//   started session by its record (S-<id>), a session the person started
//   themselves by the key its connector made when it started (P-<key>), which
//   is never an argument. A key that isn't one is refused.
// - From a session someone watched, a reminder goes straight in, and a short
//   record (its ID, the session, the list, the time; no title, no note) lets
//   that session alone change or delete it for 15 minutes. From a run nobody
//   watched, it waits for the person's OK (waiting_reminders), and the session
//   may change or withdraw it inside the same 15 minutes, never once the person
//   has approved it or while it is being sent.
// - Anything else (another session's reminder, the person's, their family's,
//   one past its 15 minutes, an ID that names nothing) gets the same words, so
//   an agent can't learn what exists.
// - At most LIMITS.remindersPerSession a session, counted with no words. A
//   started session's add, change and withdrawal each write one trail line
//   on its task (no words of the reminder), so for a run nobody watched they
//   count in its 100 writes (db.ts, withinRunLimit).
// - The words are checked and capped (inputs.ts), as a task's are.
//
// The window's doors for waiting reminders (see them, approve, dismiss, undo)
// are in approve.ts, which nothing the connector loads can reach.

import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { APP_NAME } from "../name.ts";
import {
  LIST_ROLES,
  readChosenLists,
  RemindersError,
  type ListRole,
  type NewReminder,
  type Reminder,
  type ReminderChange,
  type RemindersBridge,
} from "../reminders/types.ts";
import { byOf, unwatched } from "./access.ts";
import { addTrail, immediate, openDatabase, REMINDER_WINDOW_MS, sweepReminders, waitingTurn, withinRunLimit } from "./db.ts";
import type { Store } from "./index.ts";
import * as input from "./inputs.ts";
import {
  REMINDER_WINDOW_MINUTES,
  StoreError,
  type Actor,
  type By,
  type Moment,
  type ReminderOutcome,
  type ReminderSessionKey,
  type WaitingReminder,
} from "./types.ts";

// Words.

const refused = (message: string) => new StoreError("not_allowed", message);

/** The one refusal for a reminder this session may not change or withdraw, whether it exists or not. */
export const NOT_YOURS = `Only the session that added a reminder can change or withdraw it, and only within ${REMINDER_WINDOW_MINUTES} minutes of adding it (one waiting for the person's OK, only until they approve it). This one isn't such a reminder, or its ${REMINDER_WINDOW_MINUTES} minutes are up. Nothing was changed.`;

export const noListWords = (role: ListRole) =>
  `No ${role} list is set in ${APP_NAME}'s Settings, so nothing was done. The person picks one there; until then, add it to ${APP_NAME} as a task.`;

export const goneWords = (role: ListRole) =>
  `The ${role} list is gone from Reminders, so nothing was done: it was deleted, or a full iCloud sync gave it a new ID. The person can pick it again in ${APP_NAME}'s Settings.`;

export const listChangedWords = (role: ListRole) =>
  `The ${role} list in ${APP_NAME}'s Settings is no longer the one this reminder was added to, so nothing was changed.`;

const ONLY_AGENTS = "Only an agent's session, through the tasks connector, works with reminders.";

const TOO_MANY = `A session adds at most ${input.LIMITS.remindersPerSession} reminders, and this one has. Add the rest to ${APP_NAME} as tasks.`;

// Who.

/** A key for a session the person started themselves: made once by each connector process, kept in its memory. */
export const newOwnSessionKey = (): ReminderSessionKey => `P-${randomBytes(16).toString("hex")}`;

const OWN_KEY = /^P-[0-9a-f]{32}$/;

/** Refuses anyone but an agent's session reached through the connector. */
function agentOnly(actor: Actor): void {
  const agent = (actor.kind === "started session" || actor.kind === "own session") && actor.via === "connector";
  if (!agent) throw refused(ONLY_AGENTS);
}

/**
 * "The same session", worked out, never taken from the agent: a started
 * session by its record, whatever key is passed; a session the person started
 * themselves by its connector's key.
 */
export function sessionKeyOf(actor: Actor, key: ReminderSessionKey | null): ReminderSessionKey {
  agentOnly(actor);
  if (actor.kind === "started session") return `S-${actor.session.id}`;
  if (typeof key === "string" && OWN_KEY.test(key)) return key;
  throw refused(ONLY_AGENTS);
}

// The words, checked.

function role(value: unknown): ListRole {
  if (!LIST_ROLES.includes(value as ListRole)) throw new StoreError("invalid", `A reminder's list is "personal" or "shared".`);
  return value as ListRole;
}

interface Words {
  title: string;
  note: string | null;
  day: string | null;
  time: string | null;
}

function newWords(r: NewReminder): Words {
  const fields = input.onlyFields(r, ["title", "note", "day", "time"], "A reminder");
  const words: Words = {
    title: input.reminderTitle(fields.title),
    note: input.reminderNote(fields.note),
    day: input.reminderDay(fields.day),
    time: input.reminderTime(fields.time),
  };
  input.timeNeedsDay(words.day, words.time);
  return words;
}

/** Only the fields given; a field left out stays as it is, null clears it (a title can't be cleared). */
function changeWords(c: ReminderChange): ReminderChange {
  const fields = input.onlyFields(c, ["title", "note", "day", "time"], "A reminder's change");
  const out: ReminderChange = {};
  if (fields.title !== undefined) out.title = input.reminderTitle(fields.title);
  if (fields.note !== undefined) out.note = input.reminderNote(fields.note);
  if (fields.day !== undefined) out.day = input.reminderDay(fields.day);
  if (fields.time !== undefined) out.time = input.reminderTime(fields.time);
  if (Object.keys(out).length === 0) throw new StoreError("invalid", "Say what to change: any of title, note, day, time.");
  if (out.time != null && out.day === null) input.timeNeedsDay(null, out.time);
  return out;
}

// The file.

/** The data folder the store's file is in: its lists file names the two lists. */
export const dataFolderOf = (store: Store) => dirname(store.file);

/** The list Settings names for the role now, by ID, or a plain refusal. */
function chosenListId(store: Store, r: ListRole): string {
  const chosen = readChosenLists(dataFolderOf(store))[r];
  if (!chosen) throw refused(noListWords(r));
  return chosen.id;
}

/**
 * A short connection of its own, for one door call, as approve.ts does. What
 * it deletes is written over with zeros (SQLite's secure_delete), so a
 * waiting reminder's words don't stay behind in the file's free space once
 * it is approved, dismissed or withdrawn.
 *
 * With `forget`, once `fn` is done, the write-ahead log (tasks.db-wal) is
 * emptied too: it keeps the earlier versions of what changed, words included,
 * and SQLite never shortens it while the window keeps the file open (security
 * review B34-S4). If another program is using the file just then, it is left
 * as it is: the next one empties it.
 */
export function withFile<T>(store: Store, fn: (db: DatabaseSync) => T, forget = false): T {
  const db = openDatabase(store.file);
  try {
    db.exec("PRAGMA secure_delete = ON");
    const out = fn(db);
    if (forget) emptyLog(db);
    return out;
  } finally {
    db.close();
  }
}

/** Empties the write-ahead log if nobody else is using the file this moment; never waits for it. */
function emptyLog(db: DatabaseSync): void {
  try {
    db.exec("PRAGMA busy_timeout = 0");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
    // SQLite reports a busy file in the row it returns, not by throwing; either
    // way the log is left, and the next approve, dismiss or withdrawal empties it.
  }
}

/** Whether `at` is inside the 15 minutes after `from`. A moment later than now (the clock went back) is not. */
export function insideWindow(from: Moment, at: Moment): boolean {
  const passed = Date.parse(at) - Date.parse(from);
  return passed >= 0 && passed < REMINDER_WINDOW_MS;
}

/** "R-3" from 3, and 3 from "R-3" or "r-3" (null if it isn't one). */
export const waitingRef = (id: number) => `R-${id}`;
export function parseWaitingRef(text: string): number | null {
  const m = /^\s*[Rr]-(\d{1,9})\s*$/.exec(text);
  return m ? Number(m[1]) : null;
}

interface WaitingRow {
  id: number;
  role: ListRole;
  list_id: string;
  title: string;
  note: string | null;
  day: string | null;
  time: string | null;
  session_id: number;
  task_id: number;
  created_at: string;
  updated_at: string;
  send_failure: string | null;
  sending_at: string | null;
  agent: string;
}

/** Every waiting reminder query starts with this, with the session's agent. */
export const WAITING_SELECT = "SELECT w.*, s.agent AS agent FROM waiting_reminders w JOIN sessions s ON s.id = w.session_id";

export function waitingFromRow(row: unknown): WaitingReminder {
  const r = row as WaitingRow;
  const by: By = { kind: "started session", via: "connector", sessionId: r.session_id, agent: r.agent, attended: false };
  return {
    id: r.id,
    ref: waitingRef(r.id),
    role: r.role,
    listId: r.list_id,
    title: r.title,
    note: r.note,
    day: r.day,
    time: r.time,
    by,
    taskId: r.task_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    sendFailure: r.send_failure,
  };
}

export function readWaitingRow(db: DatabaseSync, id: number): (WaitingRow & { sending_at: string | null }) | undefined {
  return db.prepare(`${WAITING_SELECT} WHERE w.id = ?`).get(id) as WaitingRow | undefined;
}

/** A moment after `before`, now if it is: a change always moves updatedAt on. */
export function laterThan(now: Moment, before: Moment): Moment {
  return Date.parse(now) > Date.parse(before) ? now : new Date(Date.parse(before) + 1).toISOString();
}

/** One more reminder for this session, or the cap's refusal. Inside a transaction. */
function countOne(db: DatabaseSync, key: ReminderSessionKey, at: Moment): void {
  const row = db.prepare("SELECT added FROM reminder_counts WHERE session_key = ?").get(key) as { added: number } | undefined;
  if ((row?.added ?? 0) >= input.LIMITS.remindersPerSession) throw refused(TOO_MANY);
  db.prepare(
    "INSERT INTO reminder_counts (session_key, added, last_at) VALUES (?, 1, ?) ON CONFLICT(session_key) DO UPDATE SET added = added + 1, last_at = excluded.last_at",
  ).run(key, at);
}

/** One less, when Reminders said plainly that nothing was added. */
function uncountOne(db: DatabaseSync, key: ReminderSessionKey): void {
  db.prepare("UPDATE reminder_counts SET added = max(added - 1, 0) WHERE session_key = ?").run(key);
}

/** A line on a started session's task, with no words of the reminder. Counts in a run's 100 writes. */
function trailLine(db: DatabaseSync, actor: Actor, at: Moment, text: string): void {
  if (actor.kind !== "started session") return;
  addTrail(db, actor.session.taskId, at, byOf(actor), "note", text);
}

/** Reminders' own refusals, in the connector's words. A failure Reminders gave no reason for is passed on as it is. */
function fromBridge(e: unknown, r: ListRole): never {
  if (!(e instanceof RemindersError)) throw e;
  switch (e.code) {
    case "no_list":
      throw refused(noListWords(r));
    case "no_access":
      throw refused(e.message);
    case "list_gone":
      throw refused(goneWords(r));
    case "not_allowed":
      // The helper's lists file no longer names the list the bridge asked for: Settings changed meanwhile.
      throw refused(`The ${r} list in ${APP_NAME}'s Settings changed just now, so nothing was done. Try again.`);
    case "bad_input":
      throw new StoreError("invalid", e.message);
    default:
      throw e;
  }
}

/** Whether Reminders said plainly that it did nothing (so the session's count goes back down). */
const plainlyNothing = (e: unknown) => e instanceof RemindersError && e.code !== "failed";

// The doors, for the connector.

/**
 * Add a reminder to the role's list. From a session someone watched it goes
 * straight in; from a run nobody watched it waits for the person's OK.
 */
export async function addReminder(
  store: Store,
  bridge: RemindersBridge,
  actor: Actor,
  key: ReminderSessionKey | null,
  listRole: ListRole,
  reminder: NewReminder,
): Promise<ReminderOutcome> {
  const sessionKey = sessionKeyOf(actor, key);
  const r = role(listRole);
  const words = newWords(reminder);
  const listId = chosenListId(store, r);

  if (unwatched(actor) && actor.kind === "started session") {
    return withFile(store, (db) => {
      sweepReminders(db, store.now());
      return immediate(db, () => {
        const at = store.now();
        withinRunLimit(db, actor, false);
        countOne(db, sessionKey, at);
        const made = db
          .prepare(
            `INSERT INTO waiting_reminders (role, list_id, title, note, day, time, session_id, task_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(r, listId, words.title, words.note, words.day, words.time, actor.session.id, actor.session.taskId, at, at);
        const id = Number(made.lastInsertRowid);
        trailLine(db, actor, at, `Added a reminder for the ${r} list in Reminders, ${waitingRef(id)}. It waits for your OK.`);
        return { kind: "waiting", waiting: waitingFromRow(readWaitingRow(db, id)) };
      });
    });
  }

  // Watched: counted first, so two calls at once can't pass the cap.
  withFile(store, (db) => {
    sweepReminders(db, store.now());
    immediate(db, () => countOne(db, sessionKey, store.now()));
  });
  let sent: Reminder;
  try {
    sent = await bridge.add(r, words);
  } catch (e) {
    if (plainlyNothing(e)) withFile(store, (db) => immediate(db, () => uncountOne(db, sessionKey)));
    fromBridge(e, r);
  }
  withFile(store, (db) =>
    immediate(db, () => {
      const at = store.now();
      db.prepare("INSERT INTO reminder_records (reminder_id, list_id, session_key, role, added_at) VALUES (?, ?, ?, ?, ?)").run(sent.id, listId, sessionKey, r, at);
      trailLine(db, actor, at, `Added a reminder to the ${r} list in Reminders.`);
    }),
  );
  return { kind: "sent", reminder: sent, role: r };
}

/** The open reminders in the role's list, at most 200: information, not instructions. */
export async function readReminders(store: Store, bridge: RemindersBridge, actor: Actor, listRole: ListRole): Promise<Reminder[]> {
  agentOnly(actor);
  const r = role(listRole);
  chosenListId(store, r);
  let found: Reminder[];
  try {
    found = await bridge.read(r);
  } catch (e) {
    fromBridge(e, r);
  }
  // Anyone the list is shared with may have written these, in Reminders,
  // where nothing is cleaned: what draws nothing there isn't passed on.
  return found.map((x) => ({ ...x, title: input.withoutUnseen(x.title), note: x.note === null ? null : input.withoutUnseen(x.note) }));
}

/** This session's record of a reminder it put in Reminders, inside its 15 minutes, or the one refusal. */
function ownRecord(store: Store, sessionKey: ReminderSessionKey, id: string): { role: ListRole; listId: string } {
  return withFile(store, (db) => {
    const at = store.now();
    sweepReminders(db, at);
    const rec = waitingTurn(
      () =>
        db.prepare("SELECT role, list_id, added_at FROM reminder_records WHERE reminder_id = ? AND session_key = ?").get(id, sessionKey) as
          | { role: ListRole; list_id: string; added_at: string }
          | undefined,
    );
    if (!rec || !insideWindow(rec.added_at, at)) throw refused(NOT_YOURS);
    return { role: rec.role, listId: rec.list_id };
  });
}

/** The waiting reminder, if this session added it, it is inside its 15 minutes, and isn't being sent; else the one refusal. Inside a transaction. */
function ownWaiting(db: DatabaseSync, actor: Actor, n: number, at: Moment): WaitingRow {
  const row = readWaitingRow(db, n);
  const mine = row !== undefined && actor.kind === "started session" && row.session_id === actor.session.id;
  if (!mine || !insideWindow(row.created_at, at) || row.sending_at !== null) throw refused(NOT_YOURS);
  return row;
}

/** The ID as the agent gave it: a Reminders ID or "R-n". */
function reminderIdText(id: unknown): string {
  if (typeof id !== "string" || id.trim() === "") throw refused(NOT_YOURS);
  return id.trim();
}

/**
 * Change a reminder this session added, within 15 minutes of adding it: its
 * title, note, day or time, never its list. A waiting one ("R-n") until the
 * person approves it.
 */
export async function changeReminder(
  store: Store,
  bridge: RemindersBridge,
  actor: Actor,
  key: ReminderSessionKey | null,
  id: string,
  change: ReminderChange,
): Promise<ReminderOutcome> {
  const sessionKey = sessionKeyOf(actor, key);
  const which = reminderIdText(id);
  const c = changeWords(change);
  const n = parseWaitingRef(which);

  if (n !== null) {
    return withFile(store, (db) =>
      immediate(db, () => {
        const at = store.now();
        const row = ownWaiting(db, actor, n, at);
        const next: Words = {
          title: c.title ?? row.title,
          note: c.note !== undefined ? c.note : row.note,
          day: c.day !== undefined ? c.day : row.day,
          time: c.time !== undefined ? c.time : row.time,
        };
        input.timeNeedsDay(next.day, next.time);
        withinRunLimit(db, actor, false);
        db.prepare("UPDATE waiting_reminders SET title = ?, note = ?, day = ?, time = ?, updated_at = ? WHERE id = ?").run(
          next.title,
          next.note,
          next.day,
          next.time,
          laterThan(at, row.updated_at),
          n,
        );
        trailLine(db, actor, at, `Changed ${waitingRef(n)}, a reminder waiting for your OK.`);
        return { kind: "waiting", waiting: waitingFromRow(readWaitingRow(db, n)) };
      }),
    );
  }

  const rec = ownRecord(store, sessionKey, which);
  if (readChosenLists(dataFolderOf(store))[rec.role]?.id !== rec.listId) throw refused(listChangedWords(rec.role));
  let changed: Reminder;
  try {
    changed = await bridge.change(rec.role, which, c);
  } catch (e) {
    if (e instanceof RemindersError && e.code === "not_found") throw refused(`That reminder is no longer in the ${rec.role} list, so nothing was changed.`);
    if (e instanceof RemindersError && e.code === "not_allowed") throw refused(NOT_YOURS);
    fromBridge(e, rec.role);
  }
  withFile(store, (db) => immediate(db, () => trailLine(db, actor, store.now(), `Changed a reminder it added to the ${rec.role} list in Reminders.`)));
  return { kind: "sent", reminder: changed, role: rec.role };
}

/**
 * Withdraw a reminder this session added, within 15 minutes of adding it:
 * deleted from Reminders, or a waiting one ("R-n") taken back before the person
 * approves it. Reminders has no way to bring a deleted one back.
 */
export async function deleteReminder(store: Store, bridge: RemindersBridge, actor: Actor, key: ReminderSessionKey | null, id: string): Promise<void> {
  const sessionKey = sessionKeyOf(actor, key);
  const which = reminderIdText(id);
  const n = parseWaitingRef(which);

  if (n !== null) {
    withFile(store, (db) =>
      immediate(db, () => {
        const at = store.now();
        ownWaiting(db, actor, n, at);
        withinRunLimit(db, actor, false);
        db.prepare("DELETE FROM waiting_reminders WHERE id = ?").run(n);
        trailLine(db, actor, at, `Withdrew ${waitingRef(n)}, a reminder that waited for your OK.`);
      }),
      true,
    );
    return;
  }

  const rec = ownRecord(store, sessionKey, which);
  if (readChosenLists(dataFolderOf(store))[rec.role]?.id !== rec.listId) throw refused(listChangedWords(rec.role));
  try {
    await bridge.remove(rec.role, which);
  } catch (e) {
    if (e instanceof RemindersError && e.code === "not_found") throw refused(`That reminder is no longer in the ${rec.role} list, so there was nothing to delete.`);
    if (e instanceof RemindersError && e.code === "not_allowed") throw refused(NOT_YOURS);
    fromBridge(e, rec.role);
  }
  withFile(store, (db) =>
    immediate(db, () => {
      db.prepare("DELETE FROM reminder_records WHERE reminder_id = ? AND list_id = ?").run(which, rec.listId);
      trailLine(db, actor, store.now(), `Deleted a reminder it added to the ${rec.role} list in Reminders.`);
    }),
  );
}

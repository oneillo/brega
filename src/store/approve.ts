// Approving a task that waits for your OK (spec, Safety rule 3).
//
// This is its own door, kept off the Store interface: only the window
// imports it. Nothing the command line or the connector loads can reach
// this file (tests/store-doors.test.ts walks their imports to prove it), and
// no other file writes the approval (the same test checks). It opens its own
// short connection to the store's file, so the store needs no hidden
// back door for it.

import { readChosenLists, RemindersError, type ListRole, type RemindersBridge } from "../reminders/types.ts";
import { byOf } from "./access.ts";
import { addTrail, checkAccess, immediate, openDatabase, readTask, sweepReminders, waitingTurn } from "./db.ts";
import type { Store } from "./index.ts";
import { reminderDay, reminderNote, reminderTime, reminderTitle, timeNeedsDay } from "./inputs.ts";
import { dataFolderOf, readWaitingRow, WAITING_SELECT, waitingFromRow, waitingRef, withFile } from "./reminders.ts";
import { StoreError, type Actor, type Moment, type Task, type TaskId, type WaitingReminder } from "./types.ts";

/**
 * Approve a waiting task: clears the mark, records when, and adds an
 * "approved" line to its trail. Only you in the window may (access.ts);
 * anyone else gets StoreError "not_allowed". A task that isn't waiting is
 * "invalid".
 */
export function approveTask(store: Store, actor: Actor, id: TaskId): Task {
  const db = openDatabase(store.file);
  try {
    return immediate(db, () => {
      const task = readTask(db, id);
      checkAccess(actor, "approve", task);
      if (!task.waitingForOk) throw new StoreError("invalid", `${task.ref} isn't waiting for your OK.`);
      const at = store.now();
      db.prepare("UPDATE tasks SET waiting_for_ok = 0, approved_at = ?, updated_at = ? WHERE id = ?").run(at, at, task.id);
      addTrail(db, task.id, at, byOf(actor), "approved", "Approved it.");
      return readTask(db, task.id);
    });
  } finally {
    db.close();
  }
}

// Reminders that wait for your OK (Batch 34; spec, Apple Reminders). Only the
// window may see them whole, approve, dismiss, or undo a dismiss: these are
// doors of this file for the same reason approving a task is.

/** Only you, in the window. */
function windowOnly(actor: Actor, what: string): void {
  if (actor.kind === "you" && actor.via === "window") return;
  throw new StoreError("not_allowed", `Only you can ${what} a reminder that waits for your OK, in the window.`);
}

/** How long a send may take before another Approve may try again, or Dismiss may take it out: past the bridge's own wait for the helper. */
export const SENDING_STALE_MS = 2 * 60_000;

/**
 * Whether an Approve is sending it now: one began (`sendingAt`) less than
 * SENDING_STALE_MS ago. One that began earlier, or "later" than now (the
 * clock was moved back), never came back: the app closed mid-send (B39-2).
 * Approve and Dismiss both go by this.
 */
function sendUnderWay(sendingAt: string | null, at: Moment): boolean {
  if (sendingAt === null) return false;
  const since = Date.parse(at) - Date.parse(sendingAt);
  return since >= 0 && since < SENDING_STALE_MS;
}

/** A waiting reminder as the window sees it: and whether a send began and never came back, so it may be in Reminders already. */
export type ShownWaiting = WaitingReminder & { staleSend: boolean };

const notWaiting = () => new StoreError("not_found", "That reminder isn't waiting any more: the session that added it took it back, or it was sent or dismissed.");

/** The reminders that wait for your OK, oldest first. */
export function waitingReminders(store: Store, actor: Actor): ShownWaiting[] {
  windowOnly(actor, "see");
  return withFile(store, (db) => {
    const at = store.now();
    sweepReminders(db, at);
    return waitingTurn(() =>
      db
        .prepare(`${WAITING_SELECT} ORDER BY w.created_at, w.id`)
        .all()
        .map((row) => {
          const sendingAt = (row as { sending_at: string | null }).sending_at;
          return { ...waitingFromRow(row), staleSend: sendingAt !== null && !sendUnderWay(sendingAt, at) };
        }),
    );
  });
}

/**
 * Approve one: it goes to Reminders, to the list it was added for, and leaves
 * Brega. `seenUpdatedAt` is the updatedAt the window showed: if the session
 * changed it since, nothing is sent (what goes is what you read). It is
 * sent only if Settings still names the list it was added for. If it can't
 * be sent, it stays waiting, with the reason (sendFailure), and the same
 * reason is thrown as a StoreError "not_allowed". Two Approves at once send
 * it once: the second is refused while the first sends.
 */
export async function approveReminder(store: Store, bridge: RemindersBridge, actor: Actor, id: number, seenUpdatedAt: Moment): Promise<void> {
  windowOnly(actor, "approve");
  const row = withFile(store, (db) =>
    immediate(db, () => {
      const at = store.now();
      const found = readWaitingRow(db, id);
      if (!found) throw notWaiting();
      if (found.updated_at !== seenUpdatedAt) {
        throw new StoreError("invalid", `The session that added ${waitingRef(id)} changed it after you opened it, so nothing was sent. Read it again, then approve it.`);
      }
      if (sendUnderWay(found.sending_at, at)) {
        throw new StoreError("invalid", `${waitingRef(id)} is being sent to Reminders already.`);
      }
      const chosen = readChosenLists(dataFolderOf(store))[found.role];
      const why =
        chosen === null
          ? `No ${found.role} list is set in Settings, so it can't be sent. Pick one there, then approve it again.`
          : chosen.id !== found.list_id
            ? `The ${found.role} list in Settings isn't the one it was added for, so it wasn't sent. Dismiss it, or pick that list again.`
            : null;
      if (why !== null) {
        db.prepare("UPDATE waiting_reminders SET send_failure = ? WHERE id = ?").run(why, id);
        return { failed: why } as const;
      }
      db.prepare("UPDATE waiting_reminders SET sending_at = ? WHERE id = ?").run(at, id);
      return { failed: null, row: found } as const;
    }),
  );
  if (row.failed !== null) throw new StoreError("not_allowed", row.failed);

  const r = row.row;
  try {
    await bridge.add(r.role, { title: r.title, note: r.note, day: r.day, time: r.time });
  } catch (e) {
    const why = e instanceof RemindersError ? sendFailureWords(e, r.role) : `It couldn't be sent: ${e instanceof Error ? e.message : String(e)}`;
    withFile(store, (db) => immediate(db, () => db.prepare("UPDATE waiting_reminders SET sending_at = NULL, send_failure = ? WHERE id = ?").run(oneLine(why), id)));
    throw new StoreError("not_allowed", oneLine(why));
  }
  // Sent: its words leave the file.
  withFile(store, (db) => immediate(db, () => db.prepare("DELETE FROM waiting_reminders WHERE id = ?").run(id)), true);
}

/** Why a send failed, in one plain line for the window. */
function sendFailureWords(e: RemindersError, role: ListRole): string {
  switch (e.code) {
    case "no_list":
      return `No ${role} list is set in Settings, so it can't be sent. Pick one there, then approve it again.`;
    case "list_gone":
    case "not_allowed":
      return `The ${role} list is gone from Reminders, so it wasn't sent. Pick it again in Settings, then approve it again.`;
    default:
      return e.message;
  }
}

/** A moment as the store writes them: an ISO time in UTC. */
const isMoment = (text: string) => !Number.isNaN(Date.parse(text)) && new Date(Date.parse(text)).toISOString() === text;

/** At most one line of 300 characters. */
const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
};

/**
 * What Dismiss hands back for Undo: the reminder, and when a send began that
 * never came back (null if none), so Undo keeps its "Check Reminders" warning
 * (Batch 40, B40-3). Only the window holds it; agents never see sendingAt.
 */
export type DismissedReminder = WaitingReminder & { sendingAt: Moment | null };

/**
 * Dismiss one: it never goes, and its words leave the file. Returns it as it
 * was, for the notice's Undo (undoDismissReminder). One being sent can't be
 * dismissed; one whose send never came back can (sendUnderWay).
 */
export function dismissReminder(store: Store, actor: Actor, id: number): DismissedReminder {
  windowOnly(actor, "dismiss");
  return withFile(store, (db) =>
    immediate(db, () => {
      const found = readWaitingRow(db, id);
      if (!found) throw notWaiting();
      if (sendUnderWay(found.sending_at, store.now())) throw new StoreError("invalid", `${waitingRef(id)} is being sent to Reminders, so it can't be dismissed.`);
      db.prepare("DELETE FROM waiting_reminders WHERE id = ?").run(id);
      return { ...waitingFromRow(found), sendingAt: found.sending_at };
    }),
    true,
  );
}

/**
 * Undo a dismiss: puts it back as it was, under the same number, waiting
 * again. Only one this file gave out and that isn't there now, and its words
 * are checked again as an agent's are.
 */
export function undoDismissReminder(store: Store, actor: Actor, dismissed: WaitingReminder & { sendingAt?: Moment | null }): DismissedReminder {
  windowOnly(actor, "bring back");
  const notDismissed = () => new StoreError("invalid", "That isn't a reminder that was dismissed.");
  if (!dismissed || typeof dismissed !== "object") throw notDismissed();
  const id = dismissed.id;
  if (!Number.isInteger(id) || id < 1 || !Number.isInteger(dismissed.by?.sessionId) || !Number.isInteger(dismissed.taskId)) throw notDismissed();
  const title = reminderTitle(dismissed.title);
  const note = reminderNote(dismissed.note);
  const day = reminderDay(dismissed.day);
  const time = reminderTime(dismissed.time);
  timeNeedsDay(day, time);
  // A send that never came back stays on it, as it was: any well-formed moment.
  // One later than now (the clock moved back) still counts as never come back
  // (sendUnderWay), as it did before Dismiss; set to now, it would read as a
  // send under way for two minutes, its warning gone (Batch 40 review, B40R-2).
  const sendingAt = dismissed.sendingAt ?? null;
  if (sendingAt !== null && !(typeof sendingAt === "string" && isMoment(sendingAt))) throw notDismissed();
  return withFile(store, (db) =>
    immediate(db, () => {
      if (readWaitingRow(db, id)) throw new StoreError("invalid", `${waitingRef(id)} is waiting already.`);
      const given = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'waiting_reminders'").get() as { seq: number } | undefined;
      if (given === undefined || id > given.seq) throw notDismissed();
      const by = dismissed.by;
      db.prepare(
        `INSERT INTO waiting_reminders (id, role, list_id, title, note, day, time, session_id, task_id, created_at, updated_at, send_failure, sending_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        dismissed.role,
        dismissed.listId,
        title,
        note,
        day,
        time,
        by?.sessionId ?? null,
        dismissed.taskId,
        dismissed.createdAt,
        dismissed.updatedAt,
        dismissed.sendFailure ?? null,
        sendingAt,
      );
      const back = readWaitingRow(db, id)!;
      return { ...waitingFromRow(back), sendingAt: back.sending_at };
    }),
  );
}

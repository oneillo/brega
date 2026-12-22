// The main process's side of Review's "Finished by agents" (spec, "Review").
//
// reviewAnswer answers the window's review() call (contract: ReviewAction):
// "Looks good" and "Clear all", as you in the window, through the
// window's own door, src/store/review.ts, and Command-Z after either
// ("back-to-review", Batch 10, F-2). It takes exactly those two shapes
// and refuses anything else. Nothing but this file loads that door (a test
// says so), and the command line and the connector can't reach it at all
// (tests/store-doors.test.ts). "Reopen" isn't here: it is a change (restore).
//
// It also answers "Approve" in "Waiting for your OK" (Batch 4), through the
// other window-only door, src/store/approve.ts. "Dismiss" is a change (drop).
//
// Since Batch 34, reminderAnswers answers the three actions on a reminder
// waiting for your OK: Approve (sent through the bridge to Reminders, only if
// it is still what the opened view showed), Dismiss, and the notice's Undo
// after Dismiss, which puts back the copy kept here: the window sends only
// the number, never the words. Approving never asks macOS for access.
//
// whatTheAgentDid gives each finished row what the agent said it did
// (contract: Row.summary). views.ts calls it for Review's rows only.

import { StoreError, today, type Actor, type Looked, type Store, type Task } from "../store/index.ts";
import { LIMITS } from "../store/inputs.ts";
import { approveReminder, approveTask, dismissReminder, undoDismissReminder, waitingReminders } from "../store/approve.ts";
import type { WaitingReminder } from "../store/types.ts";
import type { ChosenLists, RemindersBridge } from "../reminders/types.ts";
import { CANT_BRING_BACK, changedNotice, NOT_WAITING, notSentNotice, sentWords } from "../renderer/waiting/words.ts";
import { clearAllLooked, lookedOf, markForReviewAgain, markLooked } from "../store/review.ts";
import { finishingWords } from "../renderer/trail/words.ts";
import type { ActionResult } from "../window/contract.ts";
import { named } from "../window/words.ts";
import { forWindow } from "./said.ts";
import { isId, YOU } from "./you.ts";

const NOT_REVIEW: ActionResult = { ok: false, code: "invalid", message: "That isn't something Review does." };

/** The most rows Clear all can send: what Review's "Finished by agents" holds at most (views.ts, OPEN_LIMIT, the store's own most). */
const MOST_SHOWN = LIMITS.listMax;
/** The most tasks Command-Z can put back in Review at once: what Clear all shows, and marks too old to show with them. */
const MOST_PUT_BACK = 10 * MOST_SHOWN;

/** A task as Looks good or Clear all left it: its id and when it last changed, and nothing else. */
const isLooked = (value: unknown): value is Looked =>
  shaped(value, ["id", "updatedAt"]) && isId(value.id) && typeof value.updatedAt === "string" && value.updatedAt.length <= 40;

/** Exactly these keys, and no others. */
const shaped = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join();

/** "Cleared 3 tasks. They are still in Done." */
function clearedWords(n: number): string {
  if (n === 0) return "Nothing to clear.";
  return n === 1 ? "Cleared 1 task. It is still in Done." : `Cleared ${n} tasks. They are still in Done.`;
}

export function reviewAnswer(store: Store, action: unknown): ActionResult {
  try {
    if (shaped(action, ["op", "id"]) && action.op === "looks-good") {
      const id = action.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return NOT_REVIEW;
      const task = markLooked(store, YOU, id);
      return { ok: true, message: `Cleared ${named(task.title)}. It is still in Done.`, looked: [lookedOf(task)] };
    }
    if (shaped(action, ["op", "id"]) && action.op === "approve") {
      const id = action.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return NOT_REVIEW;
      const task = approveTask(store, YOU, id);
      return { ok: true, message: `Approved ${named(task.title)}. Agents can work on it now.` };
    }
    if (shaped(action, ["op", "ids"]) && action.op === "clear-all") {
      // Only what the window showed, so a task finished since stays to look at. Older marks (past 14 days) are cleared too, unseen.
      const ids = action.ids;
      if (!Array.isArray(ids) || ids.length > MOST_SHOWN || !ids.every(isId)) return NOT_REVIEW;
      const cleared = clearAllLooked(store, YOU, { ids, day: today(new Date(store.now())) });
      return { ok: true, message: clearedWords(cleared.shown), looked: cleared.looked };
    }
    if (shaped(action, ["op", "looked"]) && action.op === "back-to-review") {
      // Command-Z after Looks good or Clear all: the window says what came back.
      const looked = action.looked;
      if (!Array.isArray(looked) || looked.length > MOST_PUT_BACK || !looked.every(isLooked)) return NOT_REVIEW;
      return { ok: true, looked: markForReviewAgain(store, YOU, looked).map(lookedOf) };
    }
    return NOT_REVIEW;
  } catch (e) {
    // The store's words name tasks by number, for agents: the window names them by title (Batch 10, F-7).
    if (e instanceof StoreError) return { ok: false, code: e.code, message: forWindow(store, e.message, e.code) };
    console.error(e);
    return { ok: false, code: "failed", message: "Something went wrong, and Review wasn't changed." };
  }
}

/** What the agent said it did on a task it finished or dropped, in its own words. Null if it said nothing. */
export function whatTheAgentDid(store: Store, actor: Actor, task: Task): string | null {
  return finishingWords(store.trail(actor, task.id));
}

// Reminders waiting for your OK (Batch 34) -------------------------------------------

const REMINDER_OPS = ["approve-reminder", "dismiss-reminder", "undo-dismiss-reminder"];

/** Whether the window's Review action is one for a waiting reminder: reminderAnswers takes it. */
export const isReminderAction = (action: unknown): boolean =>
  typeof action === "object" && action !== null && REMINDER_OPS.includes((action as { op?: unknown }).op as string);

/** How many dismissed reminders are kept for the notice's Undo: the latest. A notice shows one at a time. */
export const KEPT_FOR_UNDO = 20;

const isNumber = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

/**
 * The answers to Approve, Dismiss and Undo on a waiting reminder, as you in
 * the window. `bridge` is the way to Reminders, `lists` the two lists as
 * Settings keeps them, both read at each call.
 */
export function reminderAnswers(store: Store, bridge: () => RemindersBridge, lists: () => ChosenLists) {
  /** What Dismiss took out, for its Undo: the window holds only the number. */
  const dismissed = new Map<number, WaitingReminder>();
  const waitingNow = (id: number) => waitingReminders(store, YOU).find((r) => r.id === id) ?? null;

  async function approve(id: number, seen: string): Promise<ActionResult> {
    const shown = waitingNow(id);
    if (shown === null) return { ok: false, code: "not_found", message: NOT_WAITING };
    // Changed since the opened view drew it: nothing is sent, and the view shows the new text.
    if (shown.updatedAt !== seen) return { ok: false, code: "invalid", message: changedNotice(shown.title), changed: true };
    const kept = lists()[shown.role];
    const listName = kept !== null && kept.id === shown.listId ? kept.name : null;
    try {
      await approveReminder(store, bridge(), YOU, id, seen);
      return { ok: true, message: sentWords(shown.title, listName) };
    } catch (e) {
      const now = waitingNow(id);
      if (now !== null && now.updatedAt !== seen) return { ok: false, code: "invalid", message: changedNotice(now.title), changed: true };
      if (now === null && e instanceof StoreError && e.code === "not_found") return { ok: false, code: "not_found", message: NOT_WAITING };
      if (!(e instanceof Error)) throw e;
      // It stays waiting, with the reason the store kept: else what the send said.
      const reason = now?.sendFailure ?? (e instanceof StoreError ? forWindow(store, e.message, e.code) : e.message);
      if (!(e instanceof StoreError) && now?.sendFailure == null) console.error(e);
      return { ok: false, code: e instanceof StoreError ? e.code : "failed", message: notSentNotice(shown.title, reason) };
    }
  }

  function dismiss(id: number): ActionResult {
    const gone = dismissReminder(store, YOU, id);
    dismissed.delete(gone.id);
    dismissed.set(gone.id, gone);
    // The oldest go first: Undo is for the notice showing now.
    while (dismissed.size > KEPT_FOR_UNDO) dismissed.delete(dismissed.keys().next().value!);
    return { ok: true };
  }

  function bringBack(id: number): ActionResult {
    const kept = dismissed.get(id);
    if (kept === undefined) return { ok: false, code: "not_found", message: CANT_BRING_BACK };
    undoDismissReminder(store, YOU, kept);
    dismissed.delete(id);
    return { ok: true };
  }

  return async function answer(action: unknown): Promise<ActionResult> {
    try {
      if (shaped(action, ["op", "id", "seen"]) && action.op === "approve-reminder") {
        const { id, seen } = action;
        if (!isNumber(id) || typeof seen !== "string" || seen.length > 40) return NOT_REVIEW;
        return await approve(id, seen);
      }
      if (shaped(action, ["op", "id"]) && action.op === "dismiss-reminder") return isNumber(action.id) ? dismiss(action.id) : NOT_REVIEW;
      if (shaped(action, ["op", "id"]) && action.op === "undo-dismiss-reminder") return isNumber(action.id) ? bringBack(action.id) : NOT_REVIEW;
      return NOT_REVIEW;
    } catch (e) {
      if (e instanceof StoreError) return { ok: false, code: e.code, message: forWindow(store, e.message, e.code) };
      console.error(e);
      return { ok: false, code: "failed", message: "Something went wrong, and Review wasn't changed." };
    }
  };
}

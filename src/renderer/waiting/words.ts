// The words for a reminder waiting for your OK (Batch 34; spec, "Apple
// Reminders"): its row in Review, its opened view, and the notices. The main
// process's answers (src/main/review.ts) use them too, so each is written once.
import type { ListRole, ReminderRow } from "../../window/contract.ts";
import { APP_NAME } from "../../name.ts";
import { named } from "../../window/words.ts";
import { dayWords } from "../lists/words.ts";

/** The mark on its row, and the opened view's heading: where it goes. */
export const FOR_REMINDERS = "For Reminders";

/** Each list by its row in Settings, for when Settings names another list now. */
const ROLE_NAMES: Readonly<Record<ListRole, string>> = { personal: "Personal list", shared: "Shared list" };

/**
 * Its list: the name Settings keeps for it. When Settings names another list
 * for its role now, or none, the role and that it changed: Approve can't send it.
 */
export const listWords = (row: Pick<ReminderRow, "listName" | "role">) => row.listName ?? `${ROLE_NAMES[row.role]} changed in Settings`;

/** "Personal list in Reminders": the list's tooltip, so a name you gave says which of the two it is. */
export const roleWords = (role: ListRole) => `${ROLE_NAMES[role]} in Reminders`;

/** A time of day, "HH:MM", as the Mac writes one: "9:00 AM". */
export function clockWords(time: string, locale?: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, h, m));
}

/** Its day and time, as the lists say a day: "Today, 9:00 AM", "Dec 3", or null with no day. */
export function whenWords(row: Pick<ReminderRow, "day" | "time">, today: string, locale?: string): string | null {
  if (row.day === null) return null;
  const day = dayWords(row.day, today, locale);
  return row.time === null ? day : `${day}, ${clockWords(row.time, locale)}`;
}

/** On its row, when its day (and time) went by while it waited. */
export const TIME_PASSED = "Time passed";

/** In the opened view, for a time that passed. */
export const TIME_PASSED_LINE = "Its time passed while it waited. Approve still sends it as written, and Reminders shows it as overdue.";

/** A failed send, on its row and in the opened view: the reason in one line. */
export const notSentWords = (reason: string) => `Not sent: ${reason.replace(/\s+/g, " ").trim()}`;

/** On its row and in the opened view, when an Approve began sending it and never came back (the app closed mid-send): it may be in Reminders already. */
export const STALE_SEND_LINE = `${APP_NAME} closed while this was being sent. Check Reminders before you approve it again.`;

/** In the opened view, once its session changed it while it was open, whether or not you pressed Approve. */
export const CHANGED_LINE = "It changed since you opened it. This is the new text.";

/** Approve's tooltip. */
export const APPROVE_REMINDER_TIP = "Send it to Reminders. Sending can't be undone.";
/** Dismiss's tooltip. */
export const DISMISS_REMINDER_TIP = "Drop it. It won't go to Reminders.";

/** The notice after Approve. No Undo: it is in Reminders now. */
export const sentWords = (title: string, list: string | null) => (list === null ? `Sent ${named(title)} to Reminders.` : `Sent ${named(title)} to Reminders, in ${list}.`);
/** Command-Z right after Approve. */
export const sentNoUndo = (title: string) => `Sending ${named(title)} to Reminders can't be undone.`;
/** The notice after Approve failed. */
export const notSentNotice = (title: string, reason: string) => `Couldn't send ${named(title)}. ${reason.replace(/\s+/g, " ").trim()}`;
/** The notice when Approve was refused because its session changed it since the view showed it. */
export const changedNotice = (title: string) => `${named(title)} changed since you opened it, so nothing was sent. Read it again, then approve.`;
/** The notice after Dismiss, with Undo. */
export const dismissedWords = (title: string) => `Dismissed ${named(title)}. It won't go to Reminders.`;
/** Command-Z right after Dismiss: Undo is on the notice. */
export const dismissedNoUndo = (title: string) => `To bring back ${named(title)}, use Undo on the notice.`;
/** The notice after its Undo. */
export const broughtBackWords = (title: string) => `Brought back ${named(title)}. It waits for your OK.`;
/** Undo came too late, or the reminder can't come back. */
export const CANT_BRING_BACK = "That reminder can't be brought back now.";
/** It isn't waiting any more: approved, dismissed, or taken back by its session. */
export const NOT_WAITING = "That reminder isn't waiting for your OK any more.";

/**
 * Its row, as VoiceOver reads it: "Pick up the cake, for Reminders, Errands,
 * today, 5:00 PM, time passed, not sent: ...".
 */
export function reminderRowName(row: ReminderRow, today: string): string {
  const parts = [row.title.trim().replace(/\s+/g, " "), FOR_REMINDERS.toLowerCase(), listWords(row)];
  const when = whenWords(row, today);
  if (when !== null) parts.push(when.replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase()));
  if (row.passed) parts.push(TIME_PASSED.toLowerCase());
  if (row.staleSend) parts.push(STALE_SEND_LINE);
  else if (row.sendFailure !== null) parts.push(notSentWords(row.sendFailure).replace(/^Not/, "not"));
  return parts.join(", ");
}

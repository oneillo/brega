// A reminder waiting for your OK (Batch 34; spec, "Apple Reminders"): a run
// nobody watched asked for it, and it goes to Reminders only once you
// approve it here. Its row is drawn by the lists (src/renderer/lists/);
// this adds the row's Dismiss and draws it opened, in #detail-reminder.
//
// - Opened: where it stands, its whole title, its list, day and time, its
//   whole note, then the box with who asked for it and Approve, as a waiting
//   task's. Approve names the version of it you may send, and the main process
//   refuses it if the session changed it since. If the session changes it
//   while it is open, the view shows the new text and says so in one line,
//   but Approve still names the text first shown: the first press is refused
//   ("nothing was sent"), and only a press after that refusal may send the
//   text it left on screen. So one click never sends words you may not have
//   reread (security review B34-S2). After such a refusal, and the redraw
//   that shows the new text, Approve does nothing for SETTLE_MS: a double
//   click's second press, or a held Return, can't send words that were on
//   screen for a split second (its retest).
//   Approve can't be undone: it is in Reminders now, and leaves Brega.
// - Dismiss (on the row, and in the box): it never goes. The notice's Undo
//   brings it back while the notice shows.
// - A send that failed (no access, the list gone, Settings names another
//   list) stays waiting, with the reason in one line on the row and here.
// - Its time passed while it waited: the row and the view say so; Approve
//   still sends it as written.
// - Escape in the view closes it, and the keys go back to its row.
// - Approve or Dismiss in the view closes it: the keys go to the row now in
//   its row's place in Review, else the list, and settle there, so a quick
//   second Return or Space acts on nothing (B40-4).
// - Approve settles like a waiting task's (installWaiting, index.ts): its
//   focus key starts "approve:", so a click where it just came under the
//   resting pointer is ignored for a moment.
//
// Everything an agent wrote goes in as text, never as HTML.
import type { ReminderRow, View } from "../../window/contract.ts";
import { ownButton } from "../agents/index.ts";
import { make } from "../edit/dom.ts";
import { installedEdits } from "../edit/edits.ts";
import { landOn } from "../keys/land.ts";
import { agentName, byWords, forTask, fullTime } from "../lists/words.ts";
import type { Shell } from "../shell/shell.ts";
import { pastInSentence } from "../trail/words.ts";
import { SETTLE_MS } from "./index.ts";
import {
  APPROVE_REMINDER_TIP,
  broughtBackWords,
  CHANGED_LINE,
  dismissedNoUndo,
  dismissedWords,
  DISMISS_REMINDER_TIP,
  FOR_REMINDERS,
  listWords,
  notSentWords,
  roleWords,
  sentNoUndo,
  STALE_SEND_LINE,
  TIME_PASSED_LINE,
  whenWords,
} from "./words.ts";

/** Where it stands, at the top of the opened view. */
export const REMINDER_WAITING = "Waiting for your OK";
/** Under it: what Approve does. */
export const REMINDER_WAITING_WHY = "It goes to Reminders only once you approve it below.";

/**
 * What the opened view remembers between redraws: which reminder, the version
 * Approve may send (the one first shown, until a refusal has shown a newer
 * one), whether Approve was refused as changed, and whether the next drawing
 * is the one that refusal left on screen.
 */
const opened = { id: null as number | null, sendable: "", refused: false, takeNext: false, holdUntil: 0, rowAt: -1, left: false };

/** Approve does nothing for SETTLE_MS from now. */
const hold = () => void (opened.holdUntil = performance.now() + SETTLE_MS);

/** Return from the open reminder's row puts the keys on Approve: it waits too, so a quick second Return approves nothing (Batch 37). */
export const holdApprove = hold;

/** The rows the arrows stop on in the list: a task's, a waiting reminder's, a decision's. */
const ROWS = ".row:is([data-task-id], [data-reminder-id], [data-decision-id])";

/** The waiting reminders the view holds, by number. */
function remindersOf(view: View | null): Map<number, ReminderRow> {
  const all = view?.groups.flatMap((g) => g.reminders ?? []) ?? [];
  return new Map(all.map((r) => [r.id, r] as const));
}

/** The reminder open in the pane, as the view has it now. */
const openOne = (shell: Shell): ReminderRow | null => (shell.state.reminder === null ? null : (remindersOf(shell.state.view).get(shell.state.reminder) ?? null));

/** Dismiss: it never goes. The notice's Undo brings it back. */
async function dismiss(shell: Shell, row: ReminderRow): Promise<void> {
  const going = shell.api.review({ op: "dismiss-reminder", id: row.id });
  const edits = installedEdits();
  const result = await (edits ? edits.cantUndo(going, (r) => (r.ok ? dismissedNoUndo(row.title) : null)) : going);
  if (result.ok && opened.id === row.id) opened.left = true;
  await shell.reload();
  if (!result.ok) return shell.say(result.message, "failed");
  shell.say(dismissedWords(row.title), "worked", () => void bringBack(shell, row));
}

/** The notice's Undo after Dismiss. */
async function bringBack(shell: Shell, row: ReminderRow): Promise<void> {
  shell.dropUndo();
  const result = await shell.api.review({ op: "undo-dismiss-reminder", id: row.id });
  await shell.reload();
  shell.say(result.ok ? broughtBackWords(row.title) : result.message, result.ok ? "worked" : "failed");
}

/** Approve the open reminder as the view showed it. */
async function approve(shell: Shell, row: ReminderRow): Promise<void> {
  if (opened.id === row.id && performance.now() < opened.holdUntil) return;
  const seen = opened.id === row.id ? opened.sendable : row.updatedAt;
  const going = shell.api.review({ op: "approve-reminder", id: row.id, seen });
  const edits = installedEdits();
  const result = await (edits ? edits.cantUndo(going, (r) => (r.ok ? sentNoUndo(row.title) : null)) : going);
  // Changed since it was drawn: the view shows the new text, and says so.
  // The next drawing shows the text the refusal was about, so it is the one Approve may send next.
  if (!result.ok && result.changed === true && opened.id === row.id) {
    opened.refused = true;
    opened.takeNext = true;
    hold();
  }
  if (result.ok && opened.id === row.id) opened.left = true;
  await shell.reload();
  if (result.message) shell.say(result.message, result.ok ? "worked" : "failed");
}

/** Add Dismiss to the waiting reminders' rows under `root` (#view): the lists put it under the title, with a waiting task's. */
export function drawReminderParts(shell: Shell, root: HTMLElement): void {
  const rows = remindersOf(shell.state.view);
  if (rows.size === 0) return;
  for (const li of root.querySelectorAll<HTMLElement>('section.group[data-group="waiting"] .row[data-reminder-id]')) {
    const row = rows.get(Number(li.dataset.reminderId));
    const meta = li.querySelector<HTMLElement>(".row-meta");
    if (!row || !meta) continue;
    const no = ownButton("Dismiss", "row-dismiss link-button", `dismiss-reminder:${row.id}`, () => dismiss(shell, row));
    no.title = DISMISS_REMINDER_TIP;
    no.setAttribute("aria-label", forTask("Dismiss", row.title));
    meta.append(no);
  }
}

/** "today, 9:14 AM", with the moment it means. */
function when(moment: string, now: Date): HTMLTimeElement {
  const el = make("time", "waiting-when", pastInSentence(moment, now));
  el.dateTime = moment;
  el.title = fullTime(moment);
  return el;
}

/** "Writer asked for it in a run nobody watched, today, 9:14 AM.", as a waiting task says it (B40-8). */
function askedBy(row: ReminderRow, now: Date): HTMLElement {
  const line = make("p", "waiting-made");
  const session = row.by.kind === "started session" && row.by.agent !== null;
  line.append(session ? `${agentName(row.by.agent!)} asked for it in a run nobody watched, ` : `Asked for by ${byWords(row.by)}, `, when(row.createdAt, now), ".");
  return line;
}

/** The open reminder, drawn into #detail-reminder (the shell's drawer). Nothing open: empty. */
export function renderReminder(shell: Shell): void {
  const root = shell.parts.reminder;
  const row = openOne(shell);
  if (row === null) {
    const hadKeys = root.contains(document.activeElement);
    const at = opened.rowAt;
    const left = opened.left;
    opened.id = null;
    opened.rowAt = -1;
    opened.left = false;
    root.replaceChildren();
    // Approved or dismissed with the keys in it: they go to the row now where its row was, else the list.
    // Only then: closed with Escape or a tab's key, the keys go where those put them, with no pause (B40R-5).
    if (hadKeys && left && at >= 0) {
      const rows = shell.parts.view.querySelectorAll<HTMLElement>(ROWS);
      landOn(rows[Math.min(at, rows.length - 1)] ?? shell.parts.view, { settle: SETTLE_MS });
    }
    return;
  }
  // Still in the list: it didn't leave, whatever was pressed.
  opened.left = false;
  opened.rowAt = [...shell.parts.view.querySelectorAll(ROWS)].findIndex((el) => el instanceof HTMLElement && el.dataset.reminderId === String(row.id));
  if (opened.id !== row.id) {
    opened.id = row.id;
    opened.sendable = row.updatedAt;
    opened.refused = false;
    opened.takeNext = false;
    opened.holdUntil = 0;
  } else if (opened.takeNext) {
    opened.sendable = row.updatedAt;
    opened.takeNext = false;
    hold();
  }
  const had = root.contains(document.activeElement) ? ((document.activeElement as HTMLElement).dataset.focusKey ?? null) : null;
  const now = new Date();
  const today = shell.state.view?.today ?? "";
  const box = make("section", "reminder-open");
  box.setAttribute("aria-label", `${FOR_REMINDERS}, waiting for your OK`);

  // Where it stands, calmly, as a waiting task's (F-17).
  const state = make("div", "start-running reminder-state");
  const dot = make("span", "start-dot");
  dot.setAttribute("aria-hidden", "true");
  state.append(dot, make("span", "start-status", REMINDER_WAITING), make("span", "start-why", REMINDER_WAITING_WHY));
  box.append(state);

  // Changed while open: the new text, said in one line (the call made for Approve).
  if (opened.refused || row.updatedAt !== opened.sendable) box.append(make("p", "reminder-changed", CHANGED_LINE));

  // Its whole title, then where it goes and when.
  box.append(make("h2", "reminder-title", row.title));
  const facts = make("p", "reminder-facts");
  const list = make("span", row.listName === null ? "reminder-list changed" : "reminder-list", listWords(row));
  list.title = roleWords(row.role);
  facts.append(make("span", "row-tag row-for-reminders", FOR_REMINDERS), list);
  const day = whenWords(row, today);
  if (day !== null) facts.append(make("span", row.passed ? "reminder-when late" : "reminder-when", day));
  box.append(facts);
  if (row.note !== null && row.note !== "") box.append(make("p", "reminder-note", row.note));
  if (row.passed) box.append(make("p", "reminder-passed", TIME_PASSED_LINE));
  if (row.staleSend) box.append(make("p", "reminder-failure", STALE_SEND_LINE));
  else if (row.sendFailure !== null) box.append(make("p", "reminder-failure", notSentWords(row.sendFailure)));

  // Who asked for it, and what that run was working on (set apart: its words may be the run's, W-5), then Approve.
  const waiting = make("div", "facts-waiting");
  waiting.append(askedBy(row, now));
  if (row.startedFor !== null && row.by.agent !== null) {
    const was = make("p", "waiting-for waiting-quote", `${agentName(row.by.agent)} was working on `);
    was.append(make("span", "quoted", row.startedFor));
    was.title = row.startedFor;
    waiting.append(was);
  }
  const actions = make("div", "waiting-actions");
  const yes = ownButton("Approve", "primary waiting-approve", `approve:reminder-${row.id}`, () => approve(shell, row));
  yes.title = APPROVE_REMINDER_TIP;
  const no = ownButton("Dismiss", "link-button reminder-dismiss", `dismiss-open-reminder:${row.id}`, () => dismiss(shell, row));
  no.title = DISMISS_REMINDER_TIP;
  actions.append(yes, no);
  waiting.append(actions);
  box.append(waiting);

  root.replaceChildren(box);
  // The keys stay where they were in it across a redraw.
  if (had !== null) landOn(root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(had)}"]`));
}

/** Escape in the opened reminder closes it, and the keys go back to its row. */
export function installReminders(shell: Shell): void {
  shell.parts.reminder.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
    const id = shell.state.reminder;
    if (id === null) return;
    event.preventDefault();
    void shell.openReminder(null).then(() => {
      const row = shell.parts.view.querySelector<HTMLElement>(`.row[data-reminder-id="${id}"]`);
      if (row) landOn(row);
    });
  });
}

// What the window's notices say after a change the person made: where a task went,
// and what will happen to it. Plain functions, no page, so the tests read
// them directly (tests/words-notices.test.ts). A task is named by its title
// (src/window/words.ts), never by its number (Batch 10, F-7).
import { addDays, GROUP_NAMES, timeGroup } from "../../store/groups.ts";
import type { Day, Task, ViewRequest } from "../../window/contract.ts";
import { named } from "../../window/words.ts";
import { dayLabel } from "./days.ts";

export { named };

/** A day in a notice: "today", "tomorrow", "yesterday", else "Fri, Nov 20" (with the year when it isn't this one). */
export function noticeDay(day: Day, today: Day): string {
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  if (day === addDays(today, -1)) return "yesterday";
  return dayLabel(day, today);
}

/** Whether the list shows the person's own tasks now: the Tasks tab, on Mine or All. */
const showsMine = (request: ViewRequest) => "tab" in request && request.tab === "tasks" && request.whose !== "agents";

/**
 * Quick add (F-3): the task and the group it went to, as the list names it,
 * so one that lands in a closed group isn't lost: `Added "Call the plumber"
 * to Upcoming, due Fri, Nov 20.` The day only where the group holds many.
 * When the list shows something else (Agents, Review, Done, a search), where
 * the person's tasks are too: "to Upcoming in Mine".
 */
export function addedWords(task: Pick<Task, "title" | "status" | "due" | "deferUntil">, today: Day, request: ViewRequest): string {
  const group = timeGroup(task, today);
  if (group === null) return `Added ${named(task.title)}.`;
  const where = `${GROUP_NAMES[group]}${showsMine(request) ? "" : " in Mine"}`;
  const day = task.due !== null && (group === "upcoming" || group === "past_due") ? `, due ${noticeDay(task.due, today)}` : "";
  return `Added ${named(task.title)} to ${where}${day}.`;
}

/**
 * Put off until a day still to come (F-4): where it went. If that is after
 * its due day, it comes back past due, and the notice says so (F-38; Defer
 * itself is as T3 decided). Null when it isn't put off: no defer day, or one
 * that has come.
 */
export function deferredWords(task: Pick<Task, "title" | "due" | "deferUntil">, today: Day): string | null {
  const until = task.deferUntil;
  if (until === null || until <= today) return null;
  const due = task.due;
  const late = due !== null && due < until ? ` It ${due < today ? "was" : "is"} due ${noticeDay(due, today)}, so it comes back past due.` : "";
  return `Deferred ${named(task.title)} until ${noticeDay(until, today)}.${late}`;
}

/**
 * Who changed (F-4, F-12): where the task is now. Given to an agent, that
 * nothing starts it by itself, as the details say under Who. Null when Who
 * didn't change.
 */
export function whoWords(before: Pick<Task, "who">, after: Pick<Task, "title" | "who" | "handoffAt">, label: (agent: string) => string): string | null {
  if (before.who === after.who) return null;
  if (after.who === null) return `${named(after.title)} is now under Mine.`;
  const starts = after.handoffAt === null ? ` ${label(after.who)} won't start on it by itself: press Start.` : "";
  return `${named(after.title)} is now under Agents.${starts}`;
}

/** After a part of a task changed in its details: where it went, if it went anywhere. */
export function changedWords(
  before: Pick<Task, "who" | "deferUntil">,
  after: Pick<Task, "title" | "who" | "due" | "deferUntil" | "handoffAt">,
  today: Day,
  label: (agent: string) => string,
): string | null {
  if (before.deferUntil !== after.deferUntil) return deferredWords(after, today);
  return whoWords(before, after, label);
}

/**
 * Command-Z right after a change undo can't take back (Batch 10 review,
 * R-4): it says so, instead of taking back an older change, and the next
 * Command-Z goes on as before.
 */
export const approvedNoUndo = (title: string) => `Approving ${named(title)} can't be undone.`;
export const startedNoUndo = (agent: string, title: string) => `Starting ${agent} on ${named(title)} can't be undone.`;
export const pickedNoUndo = (agent: string, title: string) => `Picking ${agent} for ${named(title)} can't be undone. To change it, pick another beside Start.`;

/**
 * After Undo put back a change that had called off a hand-off (a change of
 * Who, a finish or a drop; make-better M-6): undo can't hand a task off, so
 * the notice says what wasn't put back, and what to do, in the words the
 * details show under Who for an agent nothing will start.
 */
export const handoffStillOff = (agent: string) => `Its hand-off is still off: ${agent} won't start on it by itself. Press Start, or ask an agent to hand it off.`;

/**
 * What the store wrote about a repeating task's next one, without its
 * number: "The next one is due Mon, Nov 16 (...)", "Its next one was taken
 * back too." (src/store/repeat.ts writes them with numbers, for the trail and agents).
 */
export const withoutNumbers = (text: string): string => text.replace(/,? T-\d+,/g, "");

/**
 * A change made outside the window to a row the person can see on the Tasks
 * tab (Batch 26, A-1): a task added (by whom, as the page names them), moved
 * to another group, or gone from the list.
 */
export type Outside = { kind: "added"; title: string; by: string } | { kind: "moved"; title: string; to: string } | { kind: "left"; title: string };

/**
 * One short notice for a burst of such changes: "Trainer added 2 tasks.",
 * `"Call the bank" moved to Tomorrow.`, `"Order more coffee beans" left the
 * list. It's in Review.` Who moved a task or took it away isn't in the views
 * the page gets, so those say only what happened. `intoReview` is how many
 * more Review holds since the burst began. Several kinds at once: how many
 * changed, as the rows show the rest.
 */
export function outsideWords(changes: readonly Outside[], intoReview: number): string {
  const n = changes.length;
  const first = changes[0]!;
  if (changes.some((c) => c.kind !== first.kind)) return `${n} tasks changed in this list.`;
  if (first.kind === "added") {
    const by = new Set(changes.map((c) => (c.kind === "added" ? c.by : "")));
    if (by.size > 1) return `${n} tasks were added.`;
    return n === 1 ? `${first.by} added ${named(first.title)}.` : `${first.by} added ${n} tasks.`;
  }
  if (first.kind === "moved") {
    if (n === 1) return `${named(first.title)} moved to ${first.to}.`;
    const to = new Set(changes.map((c) => (c.kind === "moved" ? c.to : "")));
    return to.size === 1 ? `${n} tasks moved to ${first.to}.` : `${n} tasks moved.`;
  }
  if (n === 1) return `${named(first.title)} left the list.${intoReview > 0 ? " It's in Review." : ""}`;
  const review = intoReview >= n ? " They're in Review." : intoReview === 1 ? " 1 is in Review." : intoReview > 1 ? ` ${intoReview} are in Review.` : "";
  return `${n} tasks left the list.${review}`;
}

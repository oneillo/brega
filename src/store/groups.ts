// Where a task sits in the lists by time, and how its repeat reads, as plain
// functions with no database. The command line, the connector and the
// window's drag and notices use timeGroup. The window's groups, their counts
// and the list order come from the same rule written as SQL (GROUP_RANK in
// open.ts). tests/store-groups-agree.test.ts checks the two agree, case for
// case: change one, change the other.
//
// The window's own bundle imports this file, so it imports only types.

import type { Day, RepeatRule, Task, Weekday } from "./types.ts";

/** The groups of the Tasks tab (spec: "Tasks"), in the order they show. */
export type TimeGroup = "past_due" | "today" | "tomorrow" | "upcoming" | "no_date";
export const TIME_GROUPS: readonly TimeGroup[] = ["past_due", "today", "tomorrow", "upcoming", "no_date"];

/** Each group's name, as you read it. */
export const GROUP_NAMES: Readonly<Record<TimeGroup, string>> = {
  past_due: "Past due",
  today: "Today",
  tomorrow: "Tomorrow",
  upcoming: "Upcoming",
  no_date: "No date",
};

/** How long a task an agent finished stays in Review if you don't say you have looked. */
export const REVIEW_DAYS = 14;

const two = (n: number) => String(n).padStart(2, "0");

/** The Mac's own day at `now`, "YYYY-MM-DD". */
export function today(now: Date): Day {
  return dayOf(now);
}

function dayOf(date: Date): Day {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The day `n` days after `day` (before, if `n` is negative). */
export function addDays(day: Day, n: number): Day {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + n));
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
}

/** Whether the task is hidden from lists today: its defer day is still to come. */
export function isDeferred(task: Task, today: Day): boolean {
  return task.deferUntil !== null && task.deferUntil > today;
}

/**
 * The group a task is in on `today`, per the spec's "Tasks" table. Null for
 * a task that is done or dropped.
 *
 * - Past due: due before today.
 * - Today: due today, or no due day and a defer day that has come.
 * - Tomorrow: due tomorrow.
 * - Upcoming: due later.
 * - No date: no due day and no defer day.
 *
 * A deferred task is put where it will be once its day comes: by its due
 * day if it has one, else by its defer day (deferred to tomorrow with no due
 * day is in Tomorrow). The window shows it greyed (isDeferred).
 */
export function timeGroup(task: Pick<Task, "status" | "due" | "deferUntil">, today: Day): TimeGroup | null {
  if (task.status === "done" || task.status === "dropped") return null;
  const day = task.due ?? task.deferUntil;
  if (day === null) return "no_date";
  if (task.due === null && day < today) return "today"; // A defer day that has come counts as today, never past due.
  if (day < today) return "past_due";
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  return "upcoming";
}

/**
 * The order within a group: due day first, soonest first, with no due day
 * last; then the order you dragged them into (position); then the ID.
 */
export function compareInGroup(a: Task, b: Task): number {
  if (a.due !== b.due) {
    if (a.due === null) return 1;
    if (b.due === null) return -1;
    return a.due < b.due ? -1 : 1;
  }
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id - b.id;
}

/**
 * Tasks in the order a list shows them: open and in-progress ones by group
 * and in each group's order, then done and dropped ones, newest finished
 * first. Gives a new array.
 */
export function inListOrder(tasks: readonly Task[], today: Day): Task[] {
  const rank = (task: Task) => {
    const group = timeGroup(task, today);
    return group === null ? TIME_GROUPS.length : TIME_GROUPS.indexOf(group);
  };
  return [...tasks].sort((a, b) => {
    const byGroup = rank(a) - rank(b);
    if (byGroup !== 0) return byGroup;
    if (rank(a) < TIME_GROUPS.length) return compareInGroup(a, b);
    const [x, y] = [a.finishedAt ?? "", b.finishedAt ?? ""];
    return x === y ? b.id - a.id : x < y ? 1 : -1;
  });
}

/** Whose a task is, for the Mine / Agents switch: yours when no agent has it. */
export function whose(task: Task): "mine" | "agents" {
  return task.who === null ? "mine" : "agents";
}

/**
 * Whether the task is in Review under "Finished by agents" on `today`: an
 * agent finished or dropped it, you haven't said you have looked, and it
 * was finished less than REVIEW_DAYS days ago. Leaving after that needs no
 * change to the task: it is worked out here, when read.
 */
export function inReview(task: Task, today: Day): boolean {
  if (task.status !== "done" && task.status !== "dropped") return false;
  if (!task.toReview || task.finishedAt === null) return false;
  const finished = new Date(task.finishedAt);
  if (Number.isNaN(finished.getTime())) return false;
  return today < addDays(dayOf(finished), REVIEW_DAYS);
}

/** A weekday's short name, as the window and the trail write it: "Mon". */
export const DAY_NAMES: Readonly<Record<Weekday, string>> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

/** A repeat in plain words: "every day", "every 2 weeks", "every week on Mon and Thu". */
export function repeatWords(rule: RepeatRule): string {
  const every = rule.interval === 1 ? `every ${rule.every}` : `every ${rule.interval} ${rule.every}s`;
  if (!rule.weekdays || rule.weekdays.length === 0) return every;
  const days = rule.weekdays.map((d) => DAY_NAMES[d]);
  const list = days.length === 1 ? days[0]! : `${days.slice(0, -1).join(", ")} and ${days.at(-1)!}`;
  return `${every} on ${list}`;
}

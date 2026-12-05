// When a repeating task's next one is due (spec: "What a task holds", T4),
// as plain functions with no database. The store calls nextDays when a
// repeating task is done (open.ts, finishTask); the tests read them directly.
//
// The rules (decided by the Batch 4 lead):
// - The next day steps from the old one by the rule until it is after today:
//   never in the past, and never today, so a late finish counts for today too.
// - Due and defer both set: the next due day steps, and the defer day keeps
//   its gap to it. Only a defer day: it steps. Neither: the next one is due a
//   step after the day it was finished.
// - Weekly on chosen days goes to the next chosen day. With every N weeks,
//   weeks run Monday to Sunday. Weekly with no days keeps the old weekday.
// - Monthly on a day a month lacks (the 31st) goes to that month's last day;
//   yearly on Feb 29 goes to Feb 28 in a short year. The next one keeps the
//   day it was given (the store keeps it with the task, repeat_day), so the
//   one after is on the 31st again, or on Feb 29 in a leap year (Batch 6,
//   fixing Batch 4's F3). A day set by hand wins: the day kept counts only
//   while the task is on the last day of a month too short for it, and a
//   repeat taken off or made daily or weekly drops it (Batch 20, F-1).
//
// Days are counted as whole numbers (days since 1970-01-01, by the civil
// calendar), so no time zone or clock change can move one.
//
// The window's bundle may import this file, so it imports only from types.ts.

import { WEEKDAYS, type Day, type RepeatRule, type Task, type TrailEntry, type Weekday } from "./types.ts";

/** The last day the store keeps: a day is written with a four-figure year. */
const LAST_YEAR = 9999;

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const two = (n: number) => String(n).padStart(2, "0");

function parts(day: Day): [number, number, number] {
  return day.split("-").map(Number) as [number, number, number];
}

/** The day's number: days since 1970-01-01 (negative before). */
export function dayNumber(day: Day): number {
  const [year, m, d] = parts(day);
  const y = m <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The day with this number. */
export function dayFromNumber(n: number): Day {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return `${String(y).padStart(4, "0")}-${two(m)}-${two(d)}`;
}

/** 0 for Monday to 6 for Sunday. 1970-01-01 was a Thursday. */
const weekdayIndex = (n: number) => (((n + 3) % 7) + 7) % 7;

const isLeap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

function daysIn(y: number, m: number): number {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;
}

/** `months` months after `day`, on day `dom` of the month, or that month's last day if it is shorter. */
function addMonths(day: Day, months: number, dom: number): Day {
  const [y, m] = parts(day);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, "0")}-${two(month)}-${two(Math.min(dom, daysIn(year, month)))}`;
}

/**
 * The day of the month a monthly or yearly repeat keeps, for a task on
 * `day`: `kept` (the day it was given) while `day` is the last day of a
 * month too short for it, else `day`'s own. So the 31st carried through
 * February is the 31st again in March, and a day the person set by hand (the 15th,
 * or the 27th) is the day from then on.
 */
export function dayKept(day: Day, kept: number | null): number {
  const [y, m, d] = parts(day);
  return kept !== null && d === daysIn(y, m) && kept > d ? kept : d;
}

/** The next day on one of `days` after day number `n`: later in its week, else in the week `weeks` on. */
function nextChosenDay(n: number, days: readonly Weekday[], weeks: number): number {
  const at = weekdayIndex(n);
  const chosen = WEEKDAYS.map((d, i) => (days.includes(d) ? i : -1)).filter((i) => i >= 0);
  const later = chosen.find((i) => i > at);
  if (later !== undefined) return n + (later - at);
  return n - at + 7 * weeks + chosen[0]!;
}

/**
 * The first day by the rule after `from` that is also after `after`: at
 * least one step from `from`. Monthly and yearly, on the day of the month
 * `from` keeps (dayKept). Null past the last day the store keeps.
 */
export function nextAfter(rule: RepeatRule, from: Day, after: Day, kept: number | null = null): Day | null {
  const start = dayNumber(from);
  const limit = dayNumber(after);
  let next: Day;
  if (rule.every === "day" || (rule.every === "week" && !rule.weekdays)) {
    const step = rule.every === "day" ? rule.interval : 7 * rule.interval;
    const steps = Math.max(1, Math.floor((limit - start) / step) + 1);
    next = dayFromNumber(start + steps * step);
  } else if (rule.every === "week") {
    const cycle = 7 * rule.interval;
    // Whole cycles at once while far behind: each keeps the weekday and which weeks count.
    let n = start + Math.max(0, Math.floor((limit - start) / cycle) - 1) * cycle;
    do n = nextChosenDay(n, rule.weekdays!, rule.interval);
    while (n <= limit);
    next = dayFromNumber(n);
  } else {
    // Months and years step from the old day itself, so a run of steps never drifts.
    const months = rule.every === "month" ? rule.interval : 12 * rule.interval;
    const dom = dayKept(from, kept);
    const [fy, fm] = parts(from);
    const [ay, am] = parts(after);
    let steps = Math.max(1, Math.floor((ay * 12 + am - (fy * 12 + fm)) / months));
    // By number, not as text: past year 9999 the text no longer sorts.
    while (dayNumber(addMonths(from, steps * months, dom)) <= limit) steps++;
    next = addMonths(from, steps * months, dom);
  }
  return parts(next)[0] > LAST_YEAR ? null : next;
}

/** A repeating task's next one: its days, and the day of the month it keeps (null unless it repeats monthly or yearly). */
export interface NextDays {
  due: Day | null;
  deferUntil: Day | null;
  repeatDay: number | null;
}

/**
 * The next one's days, for a repeating task done on `today` (see the rules
 * at the top), with `kept` the day of the month the task keeps (null for
 * its own). Null if it doesn't repeat, or its next day would be past the
 * last day the store keeps.
 */
export function nextDays(task: Pick<Task, "repeat" | "due" | "deferUntil">, today: Day, kept: number | null = null): NextDays | null {
  const rule = task.repeat;
  if (rule === null) return null;
  // The day it steps from: the due day, else the defer day, else the day it was done.
  const from = task.due ?? task.deferUntil ?? today;
  const repeatDay = rule.every === "month" || rule.every === "year" ? dayKept(from, kept) : null;
  if (task.due !== null) {
    const due = nextAfter(rule, task.due, today, kept);
    if (due === null) return null;
    if (task.deferUntil === null) return { due, deferUntil: null, repeatDay };
    const deferUntil = dayFromNumber(dayNumber(due) - (dayNumber(task.due) - dayNumber(task.deferUntil)));
    return parts(deferUntil)[0] > LAST_YEAR || parts(deferUntil)[0] < 1 ? { due, deferUntil: null, repeatDay } : { due, deferUntil, repeatDay };
  }
  if (task.deferUntil !== null) {
    const deferUntil = nextAfter(rule, task.deferUntil, today, kept);
    return deferUntil === null ? null : { due: null, deferUntil, repeatDay };
  }
  const due = nextAfter(rule, today, today, kept);
  return due === null ? null : { due, deferUntil: null, repeatDay };
}

/** A day as the window shows it and the trail says it: "Mon, Nov 16", with the year when it isn't `today`'s. */
export function shortDay(day: Day, today: Day): string {
  const [y, m, d] = parts(day);
  const label = `${WEEKDAY_NAMES[weekdayIndex(dayNumber(day))]}, ${MONTH_NAMES[m - 1]} ${d}`;
  return y === parts(today)[0] ? label : `${label}, ${y}`;
}

/**
 * What a done task's trail says about the next one its finish made ("The
 * next one is T-9, due Mon, Nov 16 (it repeats every week)."), or null if
 * that finish made none. The window, the connector and the command line all
 * say it in these words.
 */
export function nextMade(task: Pick<Task, "status" | "finishedAt">, trail: readonly Pick<TrailEntry, "kind" | "at" | "by" | "text">[]): string | null {
  if (task.status !== "done" || task.finishedAt === null) return null;
  return trail.findLast((line) => line.kind === "next" && line.by.kind === "app" && line.at === task.finishedAt)?.text ?? null;
}

/**
 * What a task's trail says, and the window's notice after it, when the
 * window undid the finish that made `next` (open.ts, #takeBackNext): it was
 * taken back, or it stays because someone touched it.
 */
export function nextUndoneWords(next: string, outcome: "taken back" | "changed" | "earlier"): string {
  if (outcome === "taken back") return `Its next one, ${next}, was taken back too.`;
  if (outcome === "changed") return `Its next one, ${next}, stays: it was changed after it was made.`;
  return `Its next one, ${next}, stays: an earlier finish made it.`;
}

/** Those words, for a task the window's undo just brought back, from its trail; null if that undo had none. */
export function nextUndone(task: Pick<Task, "status" | "updatedAt">, trail: readonly Pick<TrailEntry, "kind" | "at" | "by" | "text">[]): string | null {
  if (task.status !== "open" && task.status !== "in_progress") return null;
  return trail.findLast((line) => line.kind === "next" && line.by.kind === "app" && line.at === task.updatedAt)?.text ?? null;
}

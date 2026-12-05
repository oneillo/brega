// Reading a day the person types, in one place for the window's day boxes, quick add
// and the command line (Batch 12, item 6): "tomorrow", "fri", "next tue",
// "in 3 days", "next month", "nov 20", "20 nov", "12/1" or 2026-11-20. Plain functions
// with no page and no store, so the window's bundle, the command line and the
// tests all load this file. The connector takes only YYYY-MM-DD
// (src/store/inputs.ts): agents write a day exactly.
import { addDays } from "./store/groups.ts";
import type { Day } from "./store/types.ts";

const WEEKDAY_WORDS: readonly string[][] = [
  ["sun", "sunday"],
  ["mon", "monday"],
  ["tue", "tues", "tuesday"],
  ["wed", "weds", "wednesday"],
  ["thu", "thur", "thurs", "thursday"],
  ["fri", "friday"],
  ["sat", "saturday"],
];
const MONTH_WORDS: readonly string[][] = [
  ["jan", "january"],
  ["feb", "february"],
  ["mar", "march"],
  ["apr", "april"],
  ["may"],
  ["jun", "june"],
  ["jul", "july"],
  ["aug", "august"],
  ["sep", "sept", "september"],
  ["oct", "october"],
  ["nov", "november"],
  ["dec", "december"],
];

/** A day's year, month (1 to 12) and day of the month. */
export const dayParts = (day: Day) => day.split("-").map(Number) as [number, number, number];
const two = (n: number) => String(n).padStart(2, "0");
/** 0 for Sunday to 6 for Saturday. */
export const weekdayOf = (day: Day) => {
  const [y, m, d] = dayParts(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** The day for year, month (1 to 12) and day, or null if there is no such day (Feb 30). */
function realDay(y: number, m: number, d: number): Day | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 1 || y > 9999 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${two(m)}-${two(d)}`;
}

/** The next month and day there is, today included: "nov 1" read on Nov 12 is next year's. */
function nextOf(month: number, day: number, today: Day): Day | null {
  const [year] = dayParts(today);
  const thisYear = realDay(year, month, day);
  if (thisYear !== null && thisYear >= today) return thisYear;
  // Already gone this year (or Feb 29 in a short year): the next one there is.
  for (let y = year + 1; y <= year + 8; y++) {
    const next = realDay(y, month, day);
    if (next !== null) return next;
  }
  return null;
}

/** `months` months after `day`, on the same day of the month, or that month's last day when it is shorter (Jan 31 and a month: Feb 28). */
function addMonths(day: Day, months: number): Day | null {
  const [y, m, d] = dayParts(day);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return realDay(year, month, Math.min(d, last));
}

/** Monday 0 to Sunday 6: weeks run Monday to Sunday, as repeats count them (src/store/repeat.ts). */
const fromMonday = (weekday: number) => (weekday + 6) % 7;

/**
 * Whether the region writes the day before the month ("1/12" for December 1),
 * as `locale` does: in the window, the Mac's region, which the main process
 * gives it (review B12-R3). Left out, the place this runs in: at the command
 * line, its shell's language setting. A locale it can't read counts as month
 * first.
 */
export function dayFirst(locale?: string): boolean {
  try {
    const parts = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric" }).formatToParts(new Date(2026, 11, 1));
    return parts.findIndex((p) => p.type === "day") < parts.findIndex((p) => p.type === "month");
  } catch {
    return false;
  }
}

/**
 * The day some words name, or null if they don't name one. Case and extra
 * spaces don't matter.
 * - today, tomorrow, yesterday
 * - a weekday (fri, friday): the next one after today, so "fri" on a Friday is a week away
 * - next and a weekday (next tue): that day in next week, weeks running Monday to Sunday
 * - next week (a week from today, as the Next week button), next month (the same day a month on)
 * - in and a number of days, weeks or months: in 3 days, in 2 weeks, in a month
 * - a month and day (nov 20, november 20th): the next one, today included
 * - a day and month (20 nov, 20th november, fri 20 nov), in every region:
 *   a number then a month's name can't mean anything else
 * - a short date with slashes (12/1, 12/1/2026, 12/1/26), month and day in
 *   the order the region writes them (see dayFirst); without a year, the next one
 * - 2026-11-20
 */
export function dayFromWords(words: string, today: Day, locale?: string): Day | null {
  const text = words.trim().toLowerCase().replace(/\s+/g, " ");
  if (text === "today") return today;
  if (text === "tomorrow") return addDays(today, 1);
  if (text === "yesterday") return addDays(today, -1);
  const weekday = WEEKDAY_WORDS.findIndex((names) => names.includes(text));
  if (weekday >= 0) return addDays(today, ((weekday - weekdayOf(today) + 6) % 7) + 1);
  if (text === "next week") return addDays(today, 7);
  if (text === "next month") return addMonths(today, 1);
  const next = /^next (.+)$/.exec(text);
  const nextDay = next ? WEEKDAY_WORDS.findIndex((names) => names.includes(next[1]!)) : -1;
  if (nextDay >= 0) return addDays(today, 7 - fromMonday(weekdayOf(today)) + fromMonday(nextDay));
  const count = /^in (\d{1,3}|an?|one) (day|week|month)s?$/.exec(text);
  if (count) {
    const n = /^\d/.test(count[1]!) ? Number(count[1]) : 1;
    return count[2] === "month" ? addMonths(today, n) : addDays(today, count[2] === "week" ? n * 7 : n);
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return realDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(text);
  if (slash) {
    const [first, second] = [Number(slash[1]), Number(slash[2])];
    const [month, day] = dayFirst(locale) ? [second, first] : [first, second];
    if (slash[3] === undefined) return nextOf(month, day, today);
    return realDay(slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]), month, day);
  }
  // "nov 20", "november 20th", and the window's own "Fri, Nov 20" and "Fri, Jan 8, 2027".
  const md = /^(?:([a-z]+), )?([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(text);
  const month = md ? MONTH_WORDS.findIndex((names) => names.includes(md[2]!)) : -1;
  if (md && month >= 0 && (md[1] === undefined || WEEKDAY_WORDS.some((names) => names.includes(md[1]!)))) {
    const day = Number(md[3]);
    if (md[4] !== undefined) return realDay(Number(md[4]), month + 1, day);
    return nextOf(month + 1, day, today);
  }
  // The day first, in every region (B39-20): "20 nov", "20th november", "fri 20 nov", "8 jan 2027".
  const dm = /^(?:([a-z]+),? )?(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.?(?:,? (\d{4}))?$/.exec(text);
  const dmMonth = dm ? MONTH_WORDS.findIndex((names) => names.includes(dm[3]!)) : -1;
  if (dm && dmMonth >= 0 && (dm[1] === undefined || WEEKDAY_WORDS.some((names) => names.includes(dm[1]!)))) {
    const day = Number(dm[2]);
    if (dm[4] !== undefined) return realDay(Number(dm[4]), dmMonth + 1, day);
    return nextOf(dmMonth + 1, day, today);
  }
  return null;
}

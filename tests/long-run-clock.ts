// The long run's time zone and calendar. Imported first by every long-run
// file, so the Mac's own time zone never changes a result: the rehearsal runs
// in America/Los_Angeles, with its two clock changes a year, and
// so does every program it starts (they inherit this environment).
//
// The calendar here is the test's own: plain day counting through Date.UTC,
// written apart from the store's (src/store/repeat.ts, groups.ts), so the
// rehearsal checks the app against something it doesn't share code with.

process.env.TZ = "America/Los_Angeles";

export type Day = string;

const two = (n: number) => String(n).padStart(2, "0");

/** The local day a moment falls on, "YYYY-MM-DD". */
export function localDay(at: Date): Day {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

export function partsOf(day: Day): [number, number, number] {
  return day.split("-").map(Number) as [number, number, number];
}

/** The day `n` days after `day`. */
export function plusDays(day: Day, n: number): Day {
  const [y, m, d] = partsOf(day);
  const at = new Date(Date.UTC(y, m - 1, d + n));
  return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
}

/** Days from `a` to `b`. */
export function daysBetween(a: Day, b: Day): number {
  const [ay, am, ad] = partsOf(a);
  const [by, bm, bd] = partsOf(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** 0 Sunday to 6 Saturday. */
export function weekdayOf(day: Day): number {
  const [y, m, d] = partsOf(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** How many days the month of `day` has. */
export function monthLength(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A moment at a wall-clock time on a local day. A time a clock change skips comes out an hour later, as on the Mac. */
export function at(day: Day, hour: number, minute = 0): Date {
  const [y, m, d] = partsOf(day);
  return new Date(y, m - 1, d, hour, minute);
}

/** The local midnight that starts `day`. */
export const midnight = (day: Day) => at(day, 0, 0);

/** How many hours `day` has on the Mac's clock: 23 when the clocks go forward, 25 when they go back. */
export function hoursIn(day: Day): number {
  return Math.round((midnight(plusDays(day, 1)).getTime() - midnight(day).getTime()) / 3_600_000);
}

/** The time zone really is America/Los_Angeles: the clocks went forward on Mar 14, 2027 and back on Nov 7, 2027. */
export function assertLosAngeles(): void {
  if (hoursIn("2027-03-14") !== 23 || hoursIn("2027-11-07") !== 25 || hoursIn("2027-06-01") !== 24) {
    throw new Error(`The long run needs the America/Los_Angeles time zone, and got ${process.env.TZ}.`);
  }
}

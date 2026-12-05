// When a repeating task's next one is due, as a table: each rule, month
// ends, leap years, every N, and late and early finishes. Today in these
// tables is Thursday, Nov 12, 2026, unless a row says otherwise.
import test from "node:test";
import assert from "node:assert/strict";
import { dayFromNumber, dayNumber, nextAfter, nextDays, shortDay, type NextDays } from "../src/store/repeat.ts";
import type { Day, RepeatRule, Weekday } from "../src/store/types.ts";

const TODAY = "2026-11-12";

const every = (unit: RepeatRule["every"], interval = 1, weekdays: Weekday[] | null = null): RepeatRule => ({ every: unit, interval, weekdays });

test("days are counted right across months, leap years and centuries", () => {
  // The same days as JavaScript's own calendar, every day for 200 years.
  const start = Date.UTC(1950, 0, 1);
  for (let i = 0; i < 365 * 200; i++) {
    const date = new Date(start + i * 86_400_000);
    const day = date.toISOString().slice(0, 10);
    const n = dayNumber(day);
    assert.equal(n, Math.round(date.getTime() / 86_400_000), day);
    assert.equal(dayFromNumber(n), day);
  }
  for (const day of ["0001-01-01", "0004-02-29", "1600-02-29", "9999-12-31"]) assert.equal(dayFromNumber(dayNumber(day)), day);
  assert.equal(dayFromNumber(dayNumber("1900-02-28") + 1), "1900-03-01", "1900 has no Feb 29");
  assert.equal(dayFromNumber(dayNumber("2000-02-28") + 1), "2000-02-29", "2000 has one");
});

// [what it is, the rule, the old day, after this day, the next day]
const TABLE: [string, RepeatRule, Day, Day, Day | null][] = [
  // Every day.
  ["every day, done on its day", every("day"), "2026-11-12", TODAY, "2026-11-13"],
  ["every day, done two days late: never in the past, and never today", every("day"), "2026-11-10", TODAY, "2026-11-13"],
  ["every day, done early", every("day"), "2026-11-20", TODAY, "2026-11-21"],
  ["every 3 days, done late", every("day", 3), "2026-11-08", TODAY, "2026-11-14"],
  ["every 3 days, the first step is after today", every("day", 3), "2026-11-10", TODAY, "2026-11-13"],
  ["every day, at the end of a year", every("day"), "2026-12-31", "2026-12-31", "2027-01-01"],
  ["every day, into a leap day", every("day"), "2028-02-28", "2028-02-28", "2028-02-29"],

  // Every week, no days chosen: the old day's weekday.
  ["every week", every("week"), "2026-11-12", TODAY, "2026-11-19"],
  ["every 2 weeks", every("week", 2), "2026-11-12", TODAY, "2026-11-26"],
  ["every week, done 10 days late", every("week"), "2026-11-02", TODAY, "2026-11-16"],
  ["every 3 weeks, done late", every("week", 3), "2026-11-02", TODAY, "2026-11-23"],
  ["every week, done early", every("week"), "2026-11-16", TODAY, "2026-11-23"],

  // Every week on chosen days.
  ["Mondays and Thursdays, done Thursday", every("week", 1, ["mon", "thu"]), "2026-11-12", TODAY, "2026-11-16"],
  ["Mondays and Thursdays, done early on Thursday for Monday", every("week", 1, ["mon", "thu"]), "2026-11-16", TODAY, "2026-11-19"],
  ["Mondays and Thursdays, Monday's done late on Thursday", every("week", 1, ["mon", "thu"]), "2026-11-09", TODAY, "2026-11-16"],
  ["every 2 weeks on Mon and Thu, after Thursday: Monday two weeks on", every("week", 2, ["mon", "thu"]), "2026-11-12", TODAY, "2026-11-23"],
  ["every 2 weeks on Mon and Thu, after Monday: Thursday that week", every("week", 2, ["mon", "thu"]), "2026-11-09", "2026-11-08", "2026-11-12"],
  ["every 2 weeks on Sunday: weeks run Monday to Sunday", every("week", 2, ["sun"]), "2026-11-15", TODAY, "2026-11-29"],
  ["Fridays, from a Wednesday", every("week", 1, ["fri"]), "2026-11-11", "2026-11-10", "2026-11-13"],
  ["every 2 weeks on Tuesday, ten months late: still its own weeks", every("week", 2, ["tue"]), "2026-01-06", TODAY, "2026-11-24"],
  ["Mondays, across the new year", every("week", 1, ["mon"]), "2026-12-31", "2026-12-31", "2027-01-04"],

  // Every month.
  ["every month", every("month"), "2026-11-12", TODAY, "2026-12-12"],
  ["every month on the 31st, into February: its last day", every("month"), "2026-01-31", "2026-01-31", "2026-02-28"],
  ["every month on the 31st, done in March: back to the 31st", every("month"), "2026-01-31", "2026-03-05", "2026-03-31"],
  ["every month on the 31st, into a leap February", every("month"), "2028-01-31", "2028-01-31", "2028-02-29"],
  ["every month from Feb 28, with no other day kept: the 28th", every("month"), "2026-02-28", "2026-02-28", "2026-03-28"],
  ["every month on the 31st, into April", every("month"), "2026-03-31", "2026-03-31", "2026-04-30"],
  ["every 3 months from Nov 30", every("month", 3), "2026-11-30", "2026-11-30", "2027-02-28"],
  ["every 2 months, across the new year", every("month", 2), "2026-12-15", "2026-12-15", "2027-02-15"],
  ["every month, done a month late", every("month"), "2026-10-12", TODAY, "2026-12-12"],
  ["every month, done early", every("month"), "2026-11-20", TODAY, "2026-12-20"],

  // Every year.
  ["every year", every("year"), "2026-11-12", TODAY, "2027-11-12"],
  ["every year on Feb 29: Feb 28 in a short year", every("year"), "2028-02-29", "2028-02-29", "2029-02-28"],
  ["every 4 years on Feb 29", every("year", 4), "2028-02-29", "2028-02-29", "2032-02-29"],
  ["every year, done late", every("year"), "2025-02-28", TODAY, "2027-02-28"],
  ["every 2 years on Feb 29, done late", every("year", 2), "2024-02-29", TODAY, "2028-02-29"],
  ["past the last day the store keeps: none", every("year"), "9999-06-01", "9999-06-01", null],
];

test("the next day for each rule, month end, leap year, every N, and late and early finish", () => {
  for (const [what, rule, from, after, next] of TABLE) {
    assert.equal(nextAfter(rule, from, after), next, what);
  }
});

test("a far-late task is caught up at once, to the first day after today", () => {
  assert.equal(nextAfter(every("day"), "0001-01-01", TODAY), "2026-11-13");
  assert.equal(nextAfter(every("week", 1, ["mon", "fri"]), "1900-01-01", TODAY), "2026-11-13");
  assert.equal(nextAfter(every("month"), "1900-01-31", TODAY), "2026-11-30");
});

// [what it is, the task's days and rule, today, the next one's days and the day of the month it keeps]
type Next = { due: Day | null; deferUntil: Day | null; repeatDay: number | null } | null;
const DAYS: [string, { due: Day | null; deferUntil: Day | null; repeat: RepeatRule | null }, Day, Next][] = [
  ["due only", { due: "2026-11-12", deferUntil: null, repeat: every("day") }, TODAY, { due: "2026-11-13", deferUntil: null, repeatDay: null }],
  ["due and defer: the defer day keeps its gap", { due: "2026-11-16", deferUntil: "2026-11-13", repeat: every("week") }, TODAY, { due: "2026-11-23", deferUntil: "2026-11-20", repeatDay: null }],
  ["due and defer, done late", { due: "2026-11-02", deferUntil: "2026-10-30", repeat: every("week") }, TODAY, { due: "2026-11-16", deferUntil: "2026-11-13", repeatDay: null }],
  ["defer only: it steps", { due: null, deferUntil: "2026-11-12", repeat: every("week") }, TODAY, { due: null, deferUntil: "2026-11-19", repeatDay: null }],
  ["defer only, done late", { due: null, deferUntil: "2026-11-01", repeat: every("week") }, TODAY, { due: null, deferUntil: "2026-11-15", repeatDay: null }],
  ["neither: due a step after the day it was done", { due: null, deferUntil: null, repeat: every("month") }, TODAY, { due: "2026-12-12", deferUntil: null, repeatDay: 12 }],
  ["neither, on chosen days: the next chosen day", { due: null, deferUntil: null, repeat: every("week", 1, ["mon", "thu"]) }, TODAY, { due: "2026-11-16", deferUntil: null, repeatDay: null }],
  ["neither, every 2 weeks on Monday: this week counts as the first", { due: null, deferUntil: null, repeat: every("week", 2, ["mon"]) }, TODAY, { due: "2026-11-23", deferUntil: null, repeatDay: null }],
  ["monthly: the next one keeps the day of the month", { due: "2026-11-12", deferUntil: null, repeat: every("month") }, TODAY, { due: "2026-12-12", deferUntil: null, repeatDay: 12 }],
  ["yearly, only a defer day: it keeps that day", { due: null, deferUntil: "2026-11-12", repeat: every("year") }, TODAY, { due: null, deferUntil: "2027-11-12", repeatDay: 12 }],
  ["monthly, done on the 31st with no days: the next one keeps the 31st", { due: null, deferUntil: null, repeat: every("month") }, "2027-01-31", { due: "2027-02-28", deferUntil: null, repeatDay: 31 }],
  ["not repeating: none", { due: "2026-11-12", deferUntil: null, repeat: null }, TODAY, null],
];

test("the next one's days: due, defer and the gap between them, or a due day from the day it was done", () => {
  for (const [what, task, today, next] of DAYS) assert.deepEqual(nextDays(task, today), next, what);
});

/**
 * A run of next ones, each made from the one before as the store makes them
 * (its days, and the day of the month it keeps), each done on its own day.
 * Gives each one's due day, or its defer day when it has none.
 */
function series(first: { due: Day | null; deferUntil: Day | null; repeat: RepeatRule }, count: number): Day[] {
  let task: { due: Day | null; deferUntil: Day | null; repeat: RepeatRule } = first;
  let kept: number | null = null;
  const days: Day[] = [];
  for (let i = 0; i < count; i++) {
    const next: NextDays = nextDays(task, (task.due ?? task.deferUntil)!, kept)!;
    days.push((next.due ?? next.deferUntil)!);
    task = { ...task, due: next.due, deferUntil: next.deferUntil };
    kept = next.repeatDay;
  }
  return days;
}

test("every month on the 31st keeps its day: the last day of a shorter month, then the 31st again (Batch 4's F3)", () => {
  assert.deepEqual(series({ due: "2026-01-31", deferUntil: null, repeat: every("month") }, 26), [
    "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30", "2026-12-31",
    "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31", "2027-08-31", "2027-09-30", "2027-10-31", "2027-11-30", "2027-12-31",
    "2028-01-31", "2028-02-29", "2028-03-31",
  ]);
  // Only a defer day: the same.
  assert.deepEqual(series({ due: null, deferUntil: "2026-01-31", repeat: every("month") }, 3), ["2026-02-28", "2026-03-31", "2026-04-30"]);
  // The 30th, every 3 months: the 30th again after February.
  assert.deepEqual(series({ due: "2026-11-30", deferUntil: null, repeat: every("month", 3) }, 6), [
    "2027-02-28", "2027-05-30", "2027-08-30", "2027-11-30", "2028-02-29", "2028-05-30",
  ]);
});

test("due and defer on a month end: the due day keeps its day, and the defer day keeps its gap", () => {
  let task = { due: "2026-01-31" as Day | null, deferUntil: "2026-01-29" as Day | null, repeat: every("month") };
  let kept: number | null = null;
  const seen: [Day | null, Day | null][] = [];
  for (let i = 0; i < 3; i++) {
    const next: NextDays = nextDays(task, task.due!, kept)!;
    seen.push([next.due, next.deferUntil]);
    task = { ...task, due: next.due, deferUntil: next.deferUntil };
    kept = next.repeatDay;
  }
  assert.deepEqual(seen, [["2026-02-28", "2026-02-26"], ["2026-03-31", "2026-03-29"], ["2026-04-30", "2026-04-28"]]);
});

test("every year on February 29: February 28 in a short year, and February 29 again in a leap year", () => {
  assert.deepEqual(series({ due: "2028-02-29", deferUntil: null, repeat: every("year") }, 5), ["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29", "2033-02-28"]);
});

test("the day a monthly repeat keeps gives way to a day set by hand", () => {
  // [the day it is on, the day of the month kept, the day of the month the next one is on]
  const cases: [Day, number | null, number][] = [
    ["2026-02-28", 31, 31], // A short month's last day, for the 31st.
    ["2026-04-30", 31, 31],
    ["2026-02-28", null, 28], // Nothing kept: its own day.
    ["2026-03-15", 31, 15], // Moved by hand to the 15th: the 15th from now on.
    ["2026-04-30", 15, 30], // Moved by hand to a month's last day: that day.
    ["2026-02-27", 31, 27], // Not a month's last day: its own day.
  ];
  for (const [day, kept, expected] of cases) {
    const next = nextDays({ due: day, deferUntil: null, repeat: every("month") }, day, kept)!;
    assert.equal(next.repeatDay, expected, `${day} keeping ${kept}`);
  }
  assert.equal(nextDays({ due: "2026-02-28", deferUntil: null, repeat: every("month") }, "2026-02-28", 31)!.due, "2026-03-31");
  assert.equal(nextDays({ due: "2026-02-28", deferUntil: null, repeat: every("month") }, "2026-02-28", null)!.due, "2026-03-28");
  assert.equal(nextDays({ due: "2026-03-15", deferUntil: null, repeat: every("month") }, "2026-03-15", 31)!.due, "2026-04-15");
  assert.equal(nextDays({ due: "2026-02-27", deferUntil: null, repeat: every("month") }, "2026-02-27", 31)!.due, "2026-03-27");
  assert.equal(nextDays({ due: "2026-04-30", deferUntil: null, repeat: every("month") }, "2026-04-30", 15)!.due, "2026-05-30");
  // Weekly and daily repeats keep no day of the month.
  assert.equal(nextDays({ due: "2026-01-31", deferUntil: null, repeat: every("week") }, "2026-01-31", 31)!.repeatDay, null);
});

test("a day reads as the window shows it, with the year only when it isn't this one", () => {
  assert.equal(shortDay("2026-11-16", TODAY), "Mon, Nov 16");
  assert.equal(shortDay("2026-11-12", TODAY), "Thu, Nov 12");
  assert.equal(shortDay("2027-01-04", TODAY), "Mon, Jan 4, 2027");
  assert.equal(shortDay("2028-02-29", "2028-01-01"), "Tue, Feb 29");
});

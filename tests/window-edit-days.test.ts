// Days in words, as quick add and the day fields read them, and as the
// window writes them. The command line's day words mean the same day here.
import test from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../src/cli/args.ts";
import { dayFromWords, dayLabel, daySaid, nextWeek, readQuickAdd } from "../src/renderer/edit/days.ts";

// Thursday 12 November 2026.
const THU = "2026-11-12";

test("simple words name a day: today, tomorrow, a weekday, a month and day, or the date", () => {
  const cases: [string, string | null][] = [
    ["today", "2026-11-12"],
    ["Tomorrow", "2026-11-13"],
    ["yesterday", "2026-11-11"],
    ["fri", "2026-11-13"],
    ["friday", "2026-11-13"],
    ["mon", "2026-11-16"],
    ["thu", "2026-11-19"], // a weekday is the next one: on a Thursday, "thu" is a week away
    ["nov 20", "2026-11-20"],
    ["November 20th", "2026-11-20"],
    ["nov 12", "2026-11-12"], // today counts
    ["nov 1", "2027-11-01"], // already gone this year: next year's
    ["jan 8", "2027-01-08"],
    ["feb 29", "2028-02-29"],
    ["2026-12-01", "2026-12-01"],
    ["2026-02-30", null],
    ["nov 31", null],
    ["someday", null],
    ["plumber", null],
    ["may", null],
  ];
  for (const [words, day] of cases) assert.equal(dayFromWords(words, THU), day, words);
});

test("the window writes a day as Fri, Nov 20, with the year only when it isn't this one, and reads it back", () => {
  assert.equal(dayLabel("2026-11-20", THU), "Fri, Nov 20");
  assert.equal(dayLabel("2027-01-08", THU), "Fri, Jan 8, 2027");
  for (const day of ["2026-11-20", "2026-12-31", "2027-01-08", "2030-06-15"]) assert.equal(dayFromWords(dayLabel(day, THU), THU), day);
  assert.equal(nextWeek(THU), "2026-11-19");
});

test("in a sentence a day is said as the rows say it: today, tomorrow, the weekday this week, then the date", () => {
  assert.equal(daySaid(THU, THU, "en-US"), "today");
  assert.equal(daySaid("2026-11-13", THU, "en-US"), "tomorrow");
  assert.equal(daySaid("2026-11-11", THU, "en-US"), "yesterday");
  assert.equal(daySaid("2026-11-16", THU, "en-US"), "Monday");
  assert.equal(daySaid("2026-11-18", THU, "en-US"), "Wednesday");
  assert.equal(daySaid("2026-11-19", THU, "en-US"), "Nov 19");
  assert.equal(daySaid("2026-11-01", THU, "en-US"), "Nov 1");
  assert.equal(daySaid("2027-01-08", THU, "en-US"), "Jan 8, 2027");
});

test("the window's day words and the command line's agree", () => {
  const now = new Date(2026, 10, 12, 9, 30);
  for (const words of ["today", "tomorrow", "TODAY", " tomorrow ", "2026-12-01", "2027-02-28"]) {
    const cli = parseCommand(["add", "A task", "--due", words], now);
    assert.equal(cli.name, "add");
    assert.equal(cli.name === "add" && cli.due, dayFromWords(words, THU), words);
  }
  // A day neither can read is refused by both.
  assert.throws(() => parseCommand(["add", "A task", "--due", "2026-02-30"], now));
  assert.equal(dayFromWords("2026-02-30", THU), null);
});

test("quick add takes the last words as the due day, and leaves the rest as the title", () => {
  assert.deepEqual(readQuickAdd("Call the plumber fri", THU), { title: "Call the plumber", due: "2026-11-13", words: "fri" });
  assert.deepEqual(readQuickAdd("Pay rent nov 20", THU), { title: "Pay rent", due: "2026-11-20", words: "nov 20" });
  assert.deepEqual(readQuickAdd("Renew passports by dec 1", THU), { title: "Renew passports", due: "2026-12-01", words: "by dec 1" });
  assert.deepEqual(readQuickAdd("Send the report due tomorrow", THU), { title: "Send the report", due: "2026-11-13", words: "due tomorrow" });
  assert.deepEqual(readQuickAdd("Book flights 2026-12-20", THU), { title: "Book flights", due: "2026-12-20", words: "2026-12-20" });
  // Nothing at the end names a day, or nothing would be left for the title.
  assert.equal(readQuickAdd("Call the plumber", THU), null);
  assert.equal(readQuickAdd("tomorrow", THU), null);
  assert.equal(readQuickAdd("Friday plans", THU), null);
  assert.equal(readQuickAdd("", THU), null);
});

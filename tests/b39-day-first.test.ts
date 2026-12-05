// Batch 39, B39-20: a number and then a month's name ("20 nov", "20
// november", "20th nov", "fri 20 nov", "8 jan 2027") is a day in every
// region, as "nov 20" is: it can't mean anything else. Quick add then takes
// "20 nov" off a title's end, with the same rules as the other day words,
// and the command line reads it too. Dotted dates ("20.11.2027") are left
// out.
import test from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../src/cli/args.ts";
import { dayFromWords } from "../src/days.ts";
import { readQuickAdd } from "../src/renderer/edit/days.ts";

const THU = "2026-11-12";
const REGIONS = ["en-US", "en-GB", "de-DE", "fr-FR", undefined];

test("B39-20: a number then a month's name is a day in every region", () => {
  const cases: [string, string | null][] = [
    ["20 nov", "2026-11-20"],
    ["20 november", "2026-11-20"],
    ["20th nov", "2026-11-20"],
    ["1st dec", "2026-12-01"],
    ["20 Nov", "2026-11-20"],
    ["20 nov.", "2026-11-20"],
    ["fri 20 nov", "2026-11-20"],
    ["Fri, 20 Nov", "2026-11-20"],
    ["8 jan 2027", "2027-01-08"],
    ["Fri 8 Jan 2027", "2027-01-08"],
    ["8 jan, 2027", "2027-01-08"],
    // The next one, today included: Nov 1 read on Nov 12 is next year's.
    ["1 nov", "2027-11-01"],
    ["12 nov", "2026-11-12"],
    // No such day, or not a month's name, or not a weekday before it.
    ["30 feb", null],
    ["32 jan", null],
    ["0 jan", null],
    ["20 nev", null],
    ["soon 20 nov", null],
    ["20 nov 27", null],
    // Dotted dates stay out.
    ["20.11.2027", null],
    ["20. nov.", null],
  ];
  for (const region of REGIONS) {
    for (const [words, day] of cases) assert.equal(dayFromWords(words, THU, region), day, `${words} in ${region ?? "this shell's region"}`);
  }
});

test("B39-20: quick add takes 20 nov off a title's end, as it does nov 20, and leaves it after for, from and the like", () => {
  for (const region of ["en-US", "en-GB"]) {
    assert.deepEqual(readQuickAdd("Call the plumber 20 nov", THU, region), { title: "Call the plumber", due: "2026-11-20", words: "20 nov" });
    assert.deepEqual(readQuickAdd("Send the forms by 20 november", THU, region), { title: "Send the forms", due: "2026-11-20", words: "by 20 november" });
    assert.deepEqual(readQuickAdd("Book the vet fri 20 nov", THU, region), { title: "Book the vet", due: "2026-11-20", words: "fri 20 nov" });
    assert.equal(readQuickAdd("Notes from 20 nov", THU, region), null);
    assert.equal(readQuickAdd("Plan the party for 20 nov", THU, region), null);
    assert.equal(readQuickAdd("20 nov", THU, region), null, "nothing would be left for the title");
  }
});

test("B39-20: the command line reads 20 nov as the window does", () => {
  const cli = parseCommand(["add", "A task", "--due", "20 nov"], new Date(2026, 10, 12, 9, 30));
  assert.equal(cli.name === "add" && cli.due, "2026-11-20");
});

// Batch 12, item 6: more ways to type a day, read by one parser (src/days.ts)
// wherever a typed day is read: the window's day boxes, quick add and the
// command line. "next tue", "next week", "next month", "in 3 days", "in 2
// weeks", and a short date with a slash in the order the region writes it
// ("12/1" is December 1 in the US, January 12 in the UK). Each form, the turn
// of a month and of a year, a region that puts the day first, quick add's
// three-word reading, and titles whose end only looks like a day. The
// connector still takes only YYYY-MM-DD. The window's own boxes are in
// days-window.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { parseCommand, UsageError } from "../src/cli/args.ts";
import { dayFirst, dayFromWords } from "../src/days.ts";
import { nextWeek, readQuickAdd } from "../src/renderer/edit/days.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { connect, TEST_AGENTS } from "./helpers/connector-client.ts";
import { tasksJson } from "./helpers/cli-run.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { ELECTRON, ROOT } from "./helpers/window.ts";

// Thursday 12 November 2026.
const THU = "2026-11-12";
const US = "en-US";
const UK = "en-GB";

test("the new forms: next and a weekday, next week, next month, in a number of days, weeks or months", () => {
  const cases: [string, string | null][] = [
    // That day in next week; weeks run Monday to Sunday, as repeats count them.
    ["next tue", "2026-11-17"],
    ["next Tuesday", "2026-11-17"],
    ["next fri", "2026-11-20"], // "fri" alone is tomorrow
    ["next thu", "2026-11-19"],
    ["next sun", "2026-11-22"],
    ["next  week", "2026-11-19"], // as the Next week button
    ["next month", "2026-12-12"],
    ["in 3 days", "2026-11-15"],
    ["in 1 day", "2026-11-13"],
    ["In 2 Weeks", "2026-11-26"],
    ["in a week", "2026-11-19"],
    ["in 1 month", "2026-12-12"],
    ["in 2 months", "2027-01-12"],
    ["in 0 days", THU],
    // Not days.
    ["next", null],
    ["next someday", null],
    ["in days", null],
    ["in 3", null],
    ["in 3 hours", null],
    ["in 1000 days", null],
    ["in -3 days", null],
  ];
  for (const [words, day] of cases) assert.equal(dayFromWords(words, THU, US), day, words);
  assert.equal(dayFromWords("next week", THU), nextWeek(THU), "typed or pressed, next week is the same day");
});

test("next and a weekday on each day of a week: the day in the week after, Monday to Sunday", () => {
  // Monday 16 to Sunday 22 November 2026: "next tue" is Tuesday 24 from each of them, "next mon" Monday 23.
  for (const today of ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]) {
    assert.equal(dayFromWords("next tue", today), "2026-11-24", `next tue on ${today}`);
    assert.equal(dayFromWords("next mon", today), "2026-11-23", `next mon on ${today}`);
  }
});

test("the turn of a month and of a year, and a month too short for the day", () => {
  // Wednesday 30 December 2026.
  const DEC30 = "2026-12-30";
  assert.equal(dayFromWords("in 3 days", DEC30), "2027-01-02");
  assert.equal(dayFromWords("in 2 weeks", DEC30), "2027-01-13");
  assert.equal(dayFromWords("next month", DEC30), "2027-01-30");
  assert.equal(dayFromWords("next mon", DEC30), "2027-01-04");
  assert.equal(dayFromWords("next sun", DEC30), "2027-01-10");
  assert.equal(dayFromWords("12/1", DEC30, US), "2027-12-01", "gone this year: next year's");
  assert.equal(dayFromWords("1/5", DEC30, US), "2027-01-05");
  assert.equal(dayFromWords("12/30", DEC30, US), DEC30, "today counts");
  // A month on from the 31st: the shorter month's last day.
  assert.equal(dayFromWords("next month", "2027-01-31"), "2027-02-28");
  assert.equal(dayFromWords("in 1 month", "2028-01-31"), "2028-02-29");
  assert.equal(dayFromWords("next month", "2026-10-31"), "2026-11-30");
  assert.equal(dayFromWords("in 2 months", "2026-12-31"), "2027-02-28");
});

test("a short date with a slash reads in the order the region writes it: month first in the US, day first in the UK", () => {
  assert.equal(dayFirst(US), false);
  assert.equal(dayFirst(UK), true);
  assert.equal(dayFirst("de-DE"), true);
  assert.equal(dayFirst("not a place"), false, "a region it can't read counts as month first");
  const cases: [string, string | null, string | null][] = [
    // words, in the US, in the UK
    ["12/1", "2026-12-01", "2027-01-12"],
    ["1/12", "2027-01-12", "2026-12-01"],
    ["11/20", "2026-11-20", null],
    ["20/11", null, "2026-11-20"],
    ["12/1/2026", "2026-12-01", "2026-01-12"],
    ["12/1/26", "2026-12-01", "2026-01-12"],
    ["2/29/2028", "2028-02-29", null],
    ["2/29", "2028-02-29", null],
    ["2/30", null, null],
    ["13/13", null, null],
    ["0/5", null, null],
    ["12/1/226", null, null],
    ["50/50", null, null],
  ];
  for (const [words, us, uk] of cases) {
    assert.equal(dayFromWords(words, THU, US), us, `${words} in the US`);
    assert.equal(dayFromWords(words, THU, UK), uk, `${words} in the UK`);
  }
});

test("what it read before still reads the same", () => {
  for (const [words, day] of [
    ["today", THU],
    ["tomorrow", "2026-11-13"],
    ["fri", "2026-11-13"],
    ["nov 20", "2026-11-20"],
    ["Fri, Jan 8, 2027", "2027-01-08"],
    ["2026-12-01", "2026-12-01"],
  ] as const) {
    assert.equal(dayFromWords(words, THU), day, words);
  }
});

test("quick add reads up to three words at the end as the due day, and leaves a title whose end only looks like a day whole", () => {
  assert.deepEqual(readQuickAdd("Renew the lease in 2 weeks", THU, US), { title: "Renew the lease", due: "2026-11-26", words: "in 2 weeks" });
  assert.deepEqual(readQuickAdd("Call Ana due in 3 days", THU, US), { title: "Call Ana", due: "2026-11-15", words: "due in 3 days" });
  assert.deepEqual(readQuickAdd("Pay rent next fri", THU, US), { title: "Pay rent", due: "2026-11-20", words: "next fri" });
  assert.deepEqual(readQuickAdd("Book the vet by next month", THU, US), { title: "Book the vet", due: "2026-12-12", words: "by next month" });
  // A short date with a slash only after "due", "by" or "on" (review B12-R1): bare, it is as often a score or a fraction.
  assert.deepEqual(readQuickAdd("Send the forms by 12/1", THU, US), { title: "Send the forms", due: "2026-12-01", words: "by 12/1" });
  assert.deepEqual(readQuickAdd("Send the forms by 12/1", THU, UK), { title: "Send the forms", due: "2027-01-12", words: "by 12/1" });
  assert.deepEqual(readQuickAdd("Pay the fee due 12/1/26", THU, US), { title: "Pay the fee", due: "2026-12-01", words: "due 12/1/26" });
  assert.deepEqual(readQuickAdd("Call Ana on 4/5", THU, US), { title: "Call Ana", due: "2027-04-05", words: "on 4/5" });
  assert.deepEqual(readQuickAdd("Water the plants in a week", THU, US), { title: "Water the plants", due: "2026-11-19", words: "in a week" });
  // The longest reading wins: "in 3 days", not "3 days" (not a day) or "days".
  assert.equal(readQuickAdd("Plan in 3 days", THU, US)?.title, "Plan");
  // A day after "for", "from" and the like is what the task is about, not when it is due: the title stays whole.
  for (const title of ["Plan meals for next week", "Notes from nov 20", "Prep for tomorrow", "Gifts for next fri", "Call about the 12/1 bill", "Book a table for fri", "Wait until next month"]) {
    assert.equal(readQuickAdd(title, THU, US), null, title);
  }
  // A number, and words that aren't a day, stay in the title.
  for (const title of ["Read chapter 3", "Plan the next steps", "Sleep in 3 hours", "next week"]) {
    assert.equal(readQuickAdd(title, THU, US), null, title);
  }
  // A score, a fraction or a ratio at the end stays in the title, even one whose numbers could be a month and a day,
  // in either order of region; and so does a bare short date (review B12-R1).
  for (const region of [US, UK]) {
    for (const title of ["Rate the talk 4/5", "Read pages 1/2", "Episode 3/10", "Support 24/7", "Score 10/10", "Split it 50/50", "Send the forms 12/1", "Send the forms 12/1/26"]) {
      assert.equal(readQuickAdd(title, THU, region), null, `${title} in ${region}`);
    }
  }
});

test("the day boxes and the command line still read a bare short date (only quick add asks for due, by or on)", () => {
  assert.equal(dayFromWords("4/5", THU, US), "2027-04-05");
  assert.equal(dayFromWords("12/1", THU, UK), "2027-01-12");
  const cli = parseCommand(["add", "A task", "--due", "12/1"], new Date(2026, 10, 12, 9, 30));
  assert.equal(cli.name === "add" && cli.due, dayFromWords("12/1", THU));
});

test("the command line reads the same words as the window, in its own region; a word neither reads is refused with the new forms named", () => {
  const now = new Date(2026, 10, 12, 9, 30);
  for (const words of ["next tue", "next week", "next month", "in 3 days", "in 2 weeks", "fri", "nov 20", "12/1", "2026-12-01"]) {
    const cli = parseCommand(["add", "A task", "--due", words], now);
    assert.equal(cli.name === "add" && cli.due, dayFromWords(words, THU), words);
    const deferred = parseCommand(["add", "A task", "--defer", words], now);
    assert.equal(deferred.name === "add" && deferred.deferUntil, dayFromWords(words, THU), `--defer ${words}`);
  }
  assert.throws(() => parseCommand(["add", "A task", "--due", "someday"], now), (error: unknown) => {
    assert.ok(error instanceof UsageError);
    assert.equal(error.message, '--due takes a day like 2026-12-01, tomorrow, fri or "in 3 days", not "someday".');
    return true;
  });
});

test("the command line on the app's own runtime reads 1/12 as December 1 in a region that puts the day first, and 12/1 as December 1 in the US", (t) => {
  const dir = scratchFolder(t);
  const cli = join(ROOT, "dist", "cli.cjs");
  const add = (region: string, day: string) => {
    const env = { ...childEnv(dir, { TASKS_AGENTS_DIR: TEST_AGENTS, ELECTRON_RUN_AS_NODE: "1", LANG: `${region}.UTF-8`, LC_ALL: `${region}.UTF-8` }) };
    const ran = spawnSync(ELECTRON, [cli, "add", `Due ${day} in ${region}`, "--due", day, "--json"], { env, encoding: "utf8", timeout: 30_000 });
    assert.equal(ran.status, 0, ran.stderr);
    return (JSON.parse(ran.stdout) as { due: string }).due;
  };
  const year = new Date().getFullYear();
  const december1 = (due: string) => due.endsWith("-12-01") && Number(due.slice(0, 4)) >= year;
  assert.ok(december1(add("en_GB", "1/12")), "1/12 in the UK");
  assert.ok(december1(add("en_US", "12/1")), "12/1 in the US");
  // On Homebrew's Node from the repo (bin/tasks), the same.
  const repo = tasksJson<{ due: string }>(dir, ["add", "From the repo", "--due", "1/12"], { LANG: "en_GB.UTF-8", LC_ALL: "en_GB.UTF-8" });
  assert.ok(december1(repo.due), "1/12 in the UK, from the repo");
});

test("the connector still takes only YYYY-MM-DD", async (t) => {
  const c = await connect(t, scratchFolder(t));
  for (const words of ["tomorrow", "next tue", "in 3 days", "12/1"]) {
    const refused = await c.call("add_task", { title: "A task", due: words });
    assert.equal(refused.isError, true, words);
    assert.match(refused.text, /YYYY-MM-DD/, words);
  }
  assert.equal((await c.call("add_task", { title: "A task", due: "2026-12-01" })).data.due, "2026-12-01");
  await c.close();
});

test("every form the window and Help name as an example reads as a day", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "");
  const listed = /Type a day: ([^.]+)\./.exec(text);
  assert.ok(listed, "Help says how to type a day");
  const forms = listed[1]!.split(/, | or /);
  assert.ok(forms.includes("in 3 days") && forms.includes("next tue") && forms.includes("12/1"), `the new forms are named: ${forms.join(" | ")}`);
  for (const form of forms) assert.notEqual(dayFromWords(form, THU), null, form);
});

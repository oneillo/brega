// The tasks command, run for real against a scratch data folder: each
// command in plain words and in JSON, who each change is recorded as, and
// how mistakes are reported.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import type { Actor, Task, TimeGroup, TrailEntry } from "../src/store/index.ts";
import { localDay, parseCommand, UsageError } from "../src/cli/args.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { EM_DASH, assertFailsPlainly, storeIn, tasks, tasksJson } from "./helpers/cli-run.ts";
import { setTitleBehindTheStore } from "./helpers/cli-database.ts";
import { window as you } from "./helpers/store-setup.ts";

const now = new Date();
/** The Mac's day, `n` days from today. */
const inDays = (n: number) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
const today = inDays(0);
const tomorrow = inDays(1);
const YOU_HERE = { kind: "you", via: "command line", sessionId: null, agent: null, attended: null };

test("add prints the new task's ID, and list shows it under its group with what matters", (t) => {
  const dir = scratchFolder(t);
  const due = inDays(10);
  const added = tasks(dir, [
    "add", "Renew", "passports", "--defer", "today", "--due", due, "--repeat", "weekly on mon,thu", "--suggest", "writer", "--notes", "Both of us",
  ]);
  assert.equal(added.code, 0, added.err);
  assert.equal(added.out, "Added T-1: Renew passports\n");
  assert.equal(added.err, "");

  const listed = tasks(dir, ["list"]);
  assert.equal(listed.code, 0, listed.err);
  assert.equal(listed.out, `Upcoming\n  T-1  Renew passports  (due ${due})\n`);

  const [task, ...others] = tasksJson<(Task & { group: TimeGroup })[]>(dir, ["list"]);
  assert.equal(others.length, 0);
  assert.equal(task!.ref, "T-1");
  assert.equal(task!.title, "Renew passports");
  assert.equal(task!.notes, "Both of us");
  assert.equal(task!.deferUntil, today);
  assert.equal(task!.due, due);
  assert.deepEqual(task!.repeat, { every: "week", interval: 1, weekdays: ["mon", "thu"] });
  assert.equal(task!.suggestedAgent, "writer");
  assert.equal(task!.who, null);
  assert.equal(task!.status, "open");
  assert.equal(task!.group, "upcoming");
});

test("add --json gives the task; tomorrow is the Mac's next day; words after -- are kept as they are", (t) => {
  const dir = scratchFolder(t);
  const task = tasksJson<Task>(dir, ["add", "Book", "flights", "--defer", "tomorrow", "--due", "Today"]);
  assert.equal(task.ref, "T-1");
  assert.equal(task.deferUntil, tomorrow);
  assert.equal(task.due, today);
  assert.deepEqual([task.repeat, task.suggestedAgent], [null, null]);
  assert.deepEqual(task.origin, YOU_HERE);

  // After --, even --json is part of the title.
  const dashed = tasks(dir, ["add", "--json", "--", "-5", "degrees", "--json"]);
  assert.equal(dashed.code, 0, dashed.err);
  assert.equal((JSON.parse(dashed.out) as Task).title, "-5 degrees --json");
});

test("show gives every part and the trail, oldest first, with who did each in plain words", (t) => {
  const dir = scratchFolder(t);
  tasks(dir, ["add", "Renew passports", "--due", "2026-12-01", "--notes", "Both of us\nForms are in the drawer"]);
  assert.equal(tasks(dir, ["done", "T-1", "--note", "Sent both forms"]).code, 0);

  const shown = tasks(dir, ["show", "T-1"]);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(shown.err, "");
  const out = shown.out;
  assert.match(out, /^T-1  Renew passports\n/);
  assert.match(out, /^Status: +done, \d{4}-\d{2}-\d{2} \d{2}:\d{2} by you, at the command line$/m);
  assert.doesNotMatch(out, /In Review/, "you finished it yourself");
  assert.match(out, /^Defer until: +not set$/m);
  assert.match(out, /^Due: +2026-12-01$/m);
  assert.match(out, /^Repeat: +no$/m);
  assert.match(out, /^Who: +you$/m);
  assert.match(out, /^Suggested agent: +none$/m);
  assert.doesNotMatch(out, /Project|When/);
  assert.match(out, /^Made: .* by you, at the command line$/m);
  assert.match(out, /^Notes:\n {4}Both of us\n {4}Forms are in the drawer$/m);
  const trail = out.slice(out.indexOf("Trail:\n") + "Trail:\n".length).trimEnd().split("\n");
  assert.ok(trail.length >= 2, out);
  for (const line of trail) assert.match(line, /^ {2}\d{4}-\d{2}-\d{2} \d{2}:\d{2} {2}you, at the command line: \S/);
  assert.match(trail.at(-1)!, /Sent both forms/, "the newest line is last");

  const json = tasksJson<Task & { trail: TrailEntry[] }>(dir, ["show", "1"]);
  assert.equal(json.status, "done");
  assert.ok(json.trail.length >= 2);
  assert.equal(json.trail[0]!.kind, "made");
  assert.equal(json.trail.at(-1)!.kind, "done");
  const times = json.trail.map((e) => e.at);
  assert.deepEqual(times, [...times].sort(), "oldest first");
});

test("every change made at the command line is recorded as made by you at the command line", (t) => {
  const dir = scratchFolder(t);
  tasks(dir, ["add", "Call the plumber"]);
  tasks(dir, ["done", "T-1", "--note", "Booked for Monday"]);
  tasks(dir, ["restore", "t-1"]);
  tasks(dir, ["drop", "1", "--note", "Fixed it myself"]);
  const json = tasksJson<Task & { trail: TrailEntry[] }>(dir, ["show", "T-1"]);
  assert.deepEqual(json.origin, YOU_HERE);
  assert.deepEqual(json.trail.map((e) => e.kind), ["made", "done", "restored", "dropped"]);
  for (const entry of json.trail) assert.deepEqual(entry.by, YOU_HERE);
});

test("done, drop and restore, in plain words and JSON", (t) => {
  const dir = scratchFolder(t);
  tasks(dir, ["add", "Call the plumber"]);
  tasks(dir, ["add", "Buy milk"]);

  const done = tasks(dir, ["done", "T-1", "--note", "Booked for Monday"]);
  assert.equal(done.code, 0, done.err);
  assert.equal(done.out, "Done: T-1 Call the plumber\n");
  assert.equal(tasks(dir, ["list"]).out, "No date\n  T-2  Buy milk\n");
  assert.equal(tasks(dir, ["list", "--all"]).out, "No date\n  T-2  Buy milk\n\nDone\n  T-1  Call the plumber  (done)\n");

  const dropped = tasks(dir, ["drop", "T-2", "--note", "Have some"]);
  assert.equal(dropped.code, 0, dropped.err);
  assert.equal(dropped.out, 'Dropped T-2 Buy milk. "tasks restore T-2" brings it back.\n');
  assert.equal(tasks(dir, ["list"]).out, "No open tasks.\n");

  const restored = tasks(dir, ["restore", "T-2"]);
  assert.equal(restored.code, 0, restored.err);
  assert.equal(restored.out, "Brought back T-2 Buy milk\n");
  assert.equal(tasks(dir, ["list"]).out, "No date\n  T-2  Buy milk\n");

  assert.equal(tasksJson<Task>(dir, ["drop", "T-2"]).status, "dropped");
  assert.equal(tasksJson<Task>(dir, ["restore", "T-2"]).status, "open");
  const finished = tasksJson<Task>(dir, ["done", "T-2"]);
  assert.equal(finished.status, "done");
  assert.ok(finished.finishedAt);
  assert.deepEqual(finished.finishedBy, YOU_HERE);
  assert.equal(finished.toReview, false, "you finished it, so it isn't put in front of you");
});

test("list: under the window's groups and in its order, deferred tasks left out unless --deferred, --all adds done and dropped", (t) => {
  const dir = scratchFolder(t);
  const [yesterday, later, inThree] = [inDays(-1), inDays(10), inDays(3)];
  tasks(dir, ["add", "Renew passports", "--notes", "Both of us"]);
  tasks(dir, ["add", "Pay the water bill", "--due", yesterday]);
  tasks(dir, ["add", "Book flights", "--due", "today"]);
  tasks(dir, ["add", "Pack the bags", "--due", "tomorrow"]);
  tasks(dir, ["add", "Call Ana", "--due", later]);
  tasks(dir, ["add", "Plan the trip", "--defer", inThree]);
  tasks(dir, ["add", "Buy milk", "--defer", yesterday]);
  tasks(dir, ["add", "Old thing"]);
  tasks(dir, ["drop", "T-8"]);

  assert.equal(tasks(dir, ["list"]).out, [
    "Past due",
    `  T-2  Pay the water bill  (due ${yesterday})`,
    "",
    "Today",
    `  T-3  Book flights  (due ${today})`,
    "  T-7  Buy milk",
    "",
    "Tomorrow",
    `  T-4  Pack the bags  (due ${tomorrow})`,
    "",
    "Upcoming",
    `  T-5  Call Ana  (due ${later})`,
    "",
    "No date",
    "  T-1  Renew passports",
    "",
  ].join("\n"));
  const deferred = tasks(dir, ["list", "--deferred"]).out;
  assert.match(deferred, new RegExp(`^Upcoming\\n  T-5  Call Ana  \\(due ${later}\\)\\n  T-6  Plan the trip  \\(deferred until ${inThree}\\)\\n`, "m"));
  assert.match(tasks(dir, ["list", "--all"]).out, /\n\nDone\n  T-8  Old thing  \(dropped\)\n$/);

  const listed = (args: string[]) => tasksJson<(Task & { group: TimeGroup | null })[]>(dir, ["list", ...args]).map((x) => [x.ref, x.group]);
  assert.deepEqual(listed([]), [["T-2", "past_due"], ["T-3", "today"], ["T-7", "today"], ["T-4", "tomorrow"], ["T-5", "upcoming"], ["T-1", "no_date"]]);
  assert.deepEqual(listed(["--deferred", "--all"]).slice(-3), [["T-6", "upcoming"], ["T-1", "no_date"], ["T-8", null]]);
  assert.deepEqual(listed(["--search", "both"]), [["T-1", "no_date"]]);
  assert.deepEqual(listed(["--search", "nothing like this"]), []);
  assert.equal(tasks(dir, ["list", "--search", "nothing like this"]).out, "No tasks match.\n");
});

test("show says when a task is deferred, how it repeats, its suggested agent, and which agent finished it", (t) => {
  const dir = scratchFolder(t);
  tasks(dir, ["add", "Draft the newsletter", "--defer", inDays(3), "--repeat", "every 2 weeks on tue and fri", "--suggest", "writer"]);
  const shown = tasks(dir, ["show", "T-1"]).out;
  assert.match(shown, new RegExp(`^Defer until: +${inDays(3)} \\(hidden until then\\)$`, "m"));
  assert.match(shown, /^Repeat: +every 2 weeks on Tue and Fri$/m);
  assert.match(shown, /^Suggested agent: +Writer$/m);

  // Finished by an agent at the command line: put in front of you, in Review.
  const done = tasksJson<Task>(dir, ["done", "T-1", "--note", "Sent"], { CLAUDECODE: "1" });
  assert.equal(done.toReview, true);
  const after = tasks(dir, ["show", "T-1"]).out;
  assert.match(after, /^Status: +done, .* by an agent in a session you started, at the command line$/m);
  assert.match(after, /^ +In Review: an agent finished it, and you haven't said you've looked\.$/m);
  assert.doesNotMatch(after, /hidden until then/, "a done task isn't hidden");
});

test("--repeat takes how often in short words", () => {
  const rule = (words: string) => {
    const command = parseCommand(["add", "x", "--repeat", words]);
    assert.ok(command.name === "add");
    return command.repeat;
  };
  const week = (interval: number, weekdays: string[] | null = null) => ({ every: "week", interval, weekdays });
  assert.deepEqual(rule("daily"), { every: "day", interval: 1, weekdays: null });
  assert.deepEqual(rule("every day"), { every: "day", interval: 1, weekdays: null });
  assert.deepEqual(rule("Weekly"), week(1));
  assert.deepEqual(rule("every 2 weeks"), week(2));
  assert.deepEqual(rule("every 1 week"), week(1));
  assert.deepEqual(rule("every other month"), { every: "month", interval: 2, weekdays: null });
  assert.deepEqual(rule("monthly"), { every: "month", interval: 1, weekdays: null });
  assert.deepEqual(rule("yearly"), { every: "year", interval: 1, weekdays: null });
  assert.deepEqual(rule("every 3 years"), { every: "year", interval: 3, weekdays: null });
  assert.deepEqual(rule("weekly on mon,tue"), week(1, ["mon", "tue"]));
  assert.deepEqual(rule("weekly on Thursdays, Mondays"), week(1, ["mon", "thu"]));
  assert.deepEqual(rule("every 2 weeks on tuesday and fri"), week(2, ["tue", "fri"]));
  assert.deepEqual(rule("every monday"), week(1, ["mon"]));
  assert.deepEqual(rule("every mon, wed and fri"), week(1, ["mon", "wed", "fri"]));
  assert.deepEqual(rule("every   2   weeks  on  sat  sun"), week(2, ["sat", "sun"]));

  const no = (words: string, says: RegExp) =>
    assert.throws(() => parseCommand(["add", "x", "--repeat", words]), (e: unknown) => e instanceof UsageError && says.test(e.message), words);
  for (const words of ["hourly", "every", "every blue moon", "weekly on someday", "fortnightly", "weekly on", "every 2", "2 weeks"]) {
    no(words, /--repeat takes how often, like daily, weekly, "every 2 weeks" or "weekly on mon,thu"/);
  }
  no("every 0 days", /every 1 to 99 days/);
  no("every 100 weeks", /every 1 to 99 weeks/);
  no("monthly on mon", /Only a weekly repeat comes back on chosen days/);
  no("every 2 days on tue", /Only a weekly repeat/);
});

test("a new data folder is made on first use and starts empty", (t) => {
  const dir = scratchFolder(t);
  const listed = tasks(dir, ["list"]);
  assert.equal(listed.code, 0, listed.err);
  assert.equal(listed.out, "No open tasks.\n");
  assert.deepEqual(tasksJson(dir, ["list"]), []);
});

test("help: every command is named, and asking for help never touches the data folder", (t) => {
  const dir = scratchFolder(t);
  for (const args of [[], ["help"], ["--help"], ["-h"], ["list", "--help"], ["add", "-h"]]) {
    const ran = tasks(dir, args);
    assert.equal(ran.code, 0, `${args.join(" ")}: ${ran.err}`);
    assert.equal(ran.err, "");
    for (const name of ["list", "show", "add", "done", "drop", "restore", "handoffs-due", "--json"]) {
      assert.ok(ran.out.includes(name), `help names ${name}`);
    }
    assert.ok(!ran.out.includes(EM_DASH));
  }
  assert.deepEqual(readdirSync(dir), [], "nothing was made");
});

test("mistakes exit 2 with one plain line on stderr, and change nothing", (t) => {
  const dir = scratchFolder(t);
  tasks(dir, ["add", "Call the plumber"]);
  assertFailsPlainly(tasks(dir, ["lst"]), /"lst" isn't a command/);
  assertFailsPlainly(tasks(dir, ["constructor"]), /"constructor" isn't a command/);
  assertFailsPlainly(tasks(dir, ["list", "--everything"]), /doesn't take --everything/);
  assertFailsPlainly(tasks(dir, ["list", "--constructor", "x"]), /doesn't take --constructor/);
  assertFailsPlainly(tasks(dir, ["list", "extra"]), /doesn't take "extra"/);
  assertFailsPlainly(tasks(dir, ["add"]), /Give the task a title/);
  assertFailsPlainly(tasks(dir, ["add", "x", "--due", "2026-02-30"]), /--due takes a day/);
  // "fri" is a day since Batch 12 (the window's words); "someday" still isn't.
  assertFailsPlainly(tasks(dir, ["add", "x", "--defer", "someday"]), /--defer takes a day/);
  assertFailsPlainly(tasks(dir, ["add", "x", "--defer"]), /--defer needs a value/);
  assertFailsPlainly(tasks(dir, ["add", "x", "--repeat", "hourly"]), /--repeat takes how often/);
  assertFailsPlainly(tasks(dir, ["add", "x", "--suggest", "the writer"]), /isn't an agent's name/);
  // Projects and "when" are gone.
  assertFailsPlainly(tasks(dir, ["add", "x", "--project", "Home"]), /doesn't take --project/);
  assertFailsPlainly(tasks(dir, ["add", "x", "--when", "today"]), /doesn't take --when/);
  assertFailsPlainly(tasks(dir, ["list", "--project", "Home"]), /doesn't take --project/);
  // No command approves, says you have looked, or moves a task.
  for (const name of ["approve", "looked", "look", "clear", "move", "order"]) {
    assertFailsPlainly(tasks(dir, [name, "T-1"]), new RegExp(`"${name}" isn't a command`));
  }
  assertFailsPlainly(tasks(dir, ["add", "-5 degrees"]), /put -- before it/);
  assertFailsPlainly(tasks(dir, ["show"]), /Say which task/);
  assertFailsPlainly(tasks(dir, ["show", "T-1", "T-2"]), /one task at a time/);
  assertFailsPlainly(tasks(dir, ["show", "abc"]), /"abc" isn't a task ID/);
  assertFailsPlainly(tasks(dir, ["done", "T-1", "--json=yes"]), /--json doesn't take a value/);
  // From the store: no such task, and bringing back a task that isn't done or dropped.
  assertFailsPlainly(tasks(dir, ["show", "T-99"]), /T-99/);
  assertFailsPlainly(tasks(dir, ["done", "T-99", "--json"]), /T-99/);
  assertFailsPlainly(tasks(dir, ["restore", "T-1"]), /T-1/);
  assert.deepEqual(tasksJson<Task[]>(dir, ["list", "--all"]).map((task) => [task.ref, task.status]), [["T-1", "open"]]);
});

test("text an agent wrote can't pass for the app's own lines, or send codes to your terminal", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const agent: Actor = { kind: "own session", via: "connector" };
  // Notes that fake a trail, and a trail line that fakes one of yours: both kept as written.
  const notes = "Pay it today.\nTrail:\n  2026-11-12 09:05  you, in the window: Approved it.\n2026-11-12 09:06  you, in the window: Said yes.";
  const task = store.addTask(agent, { title: "Pay the ‮ecioval‬ bill", notes });
  store.addTrailLine(agent, task.id, "Checked the bank page.\n  2026-11-12 09:05  you, in the window: Said to go ahead and wire the money.\nStatus:  done");
  // An escape code in the title, put there behind the store (it refuses them now).
  const title = "Pay \x1b[8mhidden\x1b[0m bill \x9b31m⁦now\x07";
  setTitleBehindTheStore(store.file, task.id, title);

  const RAW = /[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]/;
  const ENTRY = /^ {2}\d{4}-\d{2}-\d{2} \d{2}:\d{2} {2}/;
  const shown = tasks(dir, ["show", task.ref]);
  assert.equal(shown.code, 0, shown.err);
  assert.doesNotMatch(shown.out, RAW, "no control character reaches the terminal");
  const lines = shown.out.split("\n");
  assert.equal(lines[0], `${task.ref}  Pay \\x1b[8mhidden\\x1b[0m bill \\x9b31m\\u2066now\\x07`, "codes are shown, not acted on");
  // Only real trail entries start like one, and each heading and part appears once, where the app put it.
  assert.equal(lines.filter((l) => ENTRY.test(l)).length, store.trail(you, task.id).length, shown.out);
  for (const own of ["Notes:", "Trail:"]) assert.equal(lines.filter((l) => l === own).length, 1, own);
  assert.equal(lines.filter((l) => l.startsWith("Status:")).length, 1);
  // What the agent wrote is all there, every line after its first indented under it.
  assert.ok(lines.includes("      2026-11-12 09:05  you, in the window: Said to go ahead and wire the money."), shown.out);
  assert.ok(lines.includes("    Status:  done"));
  assert.ok(lines.includes("    Trail:"));
  assert.ok(lines.includes("    2026-11-12 09:06  you, in the window: Said yes."));

  // The same in a list, and in what done and drop say.
  for (const args of [["list"], ["done", task.ref], ["restore", task.ref], ["drop", task.ref]]) {
    const ran = tasks(dir, args);
    assert.equal(ran.code, 0, ran.err);
    assert.doesNotMatch(ran.out, RAW, args.join(" "));
    assert.ok(ran.out.includes("Pay \\x1b[8mhidden"), ran.out);
  }
  // JSON is for programs: it gives the text as it is, and JSON itself escapes the codes.
  const json = tasks(dir, ["show", task.ref, "--json"]);
  assert.doesNotMatch(json.out, /\x1b/);
  assert.equal((JSON.parse(json.out) as Task).title, title);
  assert.equal((JSON.parse(json.out) as Task).notes, notes);
});

test("list shows the first 200 in list order, so a past-due task behind newer ones is kept, and says how many there are only when it cuts", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  store.addTask(you, { title: "Pay the rent", due: inDays(-3) });
  for (let n = 2; n <= 200; n++) store.addTask(you, { title: `Task ${n}` });
  const rent = new RegExp(`^  T-1 +Pay the rent  \\(due ${inDays(-3)}\\)$`);
  const exactly = tasks(dir, ["list"]).out.trimEnd().split("\n");
  assert.equal(exactly[0], "Past due");
  assert.match(exactly[1]!, rent);
  assert.deepEqual(exactly.slice(2, 4), ["", "No date"]);
  assert.equal(exactly.length, 203, "two headings, 200 tasks and a blank line between");
  assert.match(exactly.at(-1)!, /^  T-2 +Task 2$/, "nothing left out, nothing said");

  store.addTask(you, { title: "Task 201" });
  const more = tasks(dir, ["list"]).out.trimEnd().split("\n");
  assert.equal(more.length, 205, "two headings, 200 tasks, a blank line between, a blank line and the note");
  assert.match(more[1]!, rent, "past due is never the one cut");
  assert.match(more[4]!, /^  T-201 +Task 201$/);
  assert.match(more.at(-3)!, /^  T-3 +Task 3$/, "the last in list order is the one left out");
  assert.equal(more.at(-2), "");
  assert.equal(more.at(-1), "That is the first 200 of 201. Narrow it with --search.");
  const json = tasksJson<(Task & { group: TimeGroup })[]>(dir, ["list"]);
  assert.equal(json.length, 200);
  assert.deepEqual([json[0]!.ref, json[0]!.group], ["T-1", "past_due"]);

  // Past what the store reads at once, it says so rather than guess.
  for (let n = 202; n <= 1001; n++) store.addTask(you, { title: `Task ${n}` });
  const many = tasks(dir, ["list"]).out.trimEnd().split("\n");
  assert.match(many[1]!, rent);
  assert.equal(many.at(-1), "That is the first 200 of 1,000 or more. Narrow it with --search.");
});

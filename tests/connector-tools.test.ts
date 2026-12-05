// Every tool, called the way an agent calls it, from a session the person
// started themselves (no token): each one works, each change is on the trail
// as made by that session, and every bad call is refused with nothing changed.
import test from "node:test";
import assert from "node:assert/strict";
import { localDay } from "../src/cli/args.ts";
import { connect, openTestStore, snapshot, YOU } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const now = new Date();
/** The Mac's day, `n` days from today. */
const inDays = (n: number) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));

test("every tool works for a session the person started themselves", async (t) => {
  const data = scratchFolder(t);
  const c = await connect(t, data);

  const added = await c.call("add_task", {
    title: "Renew passports",
    notes: "Both of them. Forms are online.",
    defer: inDays(-3),
    due: inDays(20),
    repeat: { every: "year" },
    suggested_agent: "writer",
  });
  assert.equal(added.isError, false, added.text);
  assert.match(added.text, /^Added T-1\.$/m);
  assert.equal(added.data.ref, "T-1");
  assert.equal(added.data.title, "Renew passports");
  assert.equal(added.data.notes, "Both of them. Forms are online.");
  assert.equal(added.data.deferUntil, inDays(-3));
  assert.equal(added.data.due, inDays(20));
  assert.deepEqual(added.data.repeat, { every: "year", interval: 1, weekdays: null });
  assert.equal(added.data.suggestedAgent, "writer");
  assert.equal(added.data.group, "upcoming");
  assert.equal(added.data.who, null);
  assert.equal(added.data.status, "open");
  assert.equal(added.data.waitingForOk, false);
  assert.equal(added.data.origin.kind, "own session");
  assert.equal(added.data.origin.via, "connector");

  const undated = await c.call("add_task", { title: "Call the dentist" });
  assert.equal(undated.data.ref, "T-2");
  assert.deepEqual([undated.data.deferUntil, undated.data.due, undated.data.group], [null, null, "no_date"]);

  // Listing and searching: each task with its group, in the order the person sees them.
  assert.deepEqual((await c.call("list_tasks")).data.map((x: { ref: string; group: string }) => [x.ref, x.group]), [["T-1", "upcoming"], ["T-2", "no_date"]]);
  assert.match((await c.call("list_tasks", {})).text, /^2 tasks\./);
  assert.deepEqual((await c.call("list_tasks", { search: "PASSPORTS" })).data.map((x: { ref: string }) => x.ref), ["T-1"]);
  assert.equal((await c.call("list_tasks", { who: null })).data.length, 2);
  assert.equal((await c.call("list_tasks", { who: "writer" })).data.length, 0);
  assert.equal((await c.call("list_tasks", { limit: 1 })).data.length, 1);
  assert.match((await c.call("list_tasks", { search: "nothing like this" })).text, /^No tasks match\./);

  // Reading, by any form of the id.
  for (const id of ["T-1", "t-1", 1, "1"]) {
    const read = await c.call("read_task", { id });
    assert.equal(read.isError, false, read.text);
    assert.equal(read.data.task.ref, "T-1");
    assert.equal(read.data.task.group, "upcoming");
    assert.equal(read.data.trail[0].kind, "made");
  }

  // Changing: setting who starts nothing.
  const changed = await c.call("change_task", {
    id: "T-2",
    title: "Call the dentist about Friday",
    who: "writer",
    suggested_agent: "writer",
    repeat: { every: "week", interval: 2, weekdays: ["fri", "tue"] },
  });
  assert.equal(changed.isError, false, changed.text);
  assert.equal(changed.data.title, "Call the dentist about Friday");
  assert.equal(changed.data.who, "writer");
  assert.equal(changed.data.suggestedAgent, "writer");
  assert.deepEqual(changed.data.repeat, { every: "week", interval: 2, weekdays: ["tue", "fri"] });
  assert.equal(changed.data.handoffAt, null, "setting who hands nothing off");
  assert.equal(changed.data.status, "open");
  const cleared = await c.call("change_task", { id: 2, suggested_agent: null, who: null, repeat: null, defer: inDays(2) });
  assert.deepEqual([cleared.data.suggestedAgent, cleared.data.who, cleared.data.repeat], [null, null, null]);
  assert.equal(cleared.data.deferUntil, inDays(2));
  assert.match(cleared.text, new RegExp(`deferred: off the person's list until ${inDays(2)}`));

  // Working on a task, then finishing it with a note.
  assert.equal((await c.call("start_work", { id: "T-1" })).data.status, "in_progress");
  const line = await c.call("add_trail_line", { id: "T-1", text: "Found both forms." });
  assert.equal(line.isError, false, line.text);
  assert.equal(line.data.text, "Found both forms.");
  assert.equal(line.data.by.kind, "own session");
  const done = await c.call("finish_task", { id: "T-1", note: "Sent both forms." });
  assert.equal(done.data.status, "done");
  assert.ok(done.data.finishedAt);
  assert.equal(done.data.finishedBy.kind, "own session");
  assert.equal(done.data.toReview, true, "what an agent finishes is put in front of the person");

  // Dropping: it stays, and shows with the done ones.
  const dropped = await c.call("drop_task", { id: "T-2", note: "Not needed after all." });
  assert.equal(dropped.data.status, "dropped");
  assert.equal(dropped.data.toReview, true);
  assert.match(dropped.text, /can bring it back/);
  assert.equal((await c.call("list_tasks")).data.length, 0);
  assert.equal((await c.call("list_tasks", { status: ["done", "dropped"] })).data.length, 2);

  // Handing off, now and later, and handing back.
  // T-1 repeats, so finishing it made T-3, its next one: this is T-4.
  assert.equal((await c.call("add_task", { title: "Draft the newsletter" })).data.ref, "T-4");
  const before = Date.now();
  const now = await c.call("hand_off", { id: "T-4", agent: "writer" });
  assert.equal(now.isError, false, now.text);
  assert.equal(now.data.who, "writer");
  assert.ok(Math.abs(Date.parse(now.data.handoffAt) - before) < 60_000, "starts now");
  const later = await c.call("hand_off", { id: "T-4", agent: "writer", at: "2026-11-20T09:00" });
  assert.equal(later.data.handoffAt, new Date("2026-11-20T09:00").toISOString(), "a time with no zone is the Mac's own");
  const zoned = await c.call("hand_off", { id: "T-4", agent: "writer", at: "2026-11-20T09:00:00Z" });
  assert.equal(zoned.data.handoffAt, "2026-11-20T09:00:00.000Z");
  const back = await c.call("hand_back", { id: "T-4", reason: "It needs your login." });
  assert.equal(back.isError, false, back.text);
  assert.equal(back.data.who, null);
  assert.equal(back.data.handoffAt, null);
  assert.equal(back.data.status, "open");

  // Every change is on the trail, made by this session through the connector,
  // apart from the app's own last line on T-1, which names its next one.
  await c.close();
  const store = openTestStore(t, data);
  for (const id of [1, 2, 4]) {
    const trail = store.trail(YOU, id);
    assert.ok(trail.length >= 2, `T-${id} has a trail`);
    for (const entry of trail) {
      if (id === 1 && entry.kind === "next") {
        assert.equal(entry.by.kind, "app");
        continue;
      }
      assert.equal(entry.by.kind, "own session", `T-${id}: ${entry.kind}`);
      assert.equal(entry.by.via, "connector");
    }
  }
  const kinds = store.trail(YOU, 4).map((e) => e.kind);
  assert.deepEqual(kinds, ["made", "handed_off", "handed_off", "handed_off", "handed_back"]);
  assert.ok(store.trail(YOU, 1).some((e) => e.text.includes("Sent both forms.")), "the note of what was done is kept");
  assert.ok(store.trail(YOU, 2).some((e) => e.text.includes("Not needed after all.")), "the note of why it was dropped is kept");
});

test("an agent that replaces or clears the notes can't lose the old ones: each is on the trail", async (t) => {
  const data = scratchFolder(t);
  const c = await connect(t, data);
  const versions = ["Both of us. Forms are online.", "n".repeat(100_000), "Only mine now."];
  assert.equal((await c.call("add_task", { title: "Renew passports", notes: versions[0] })).isError, false);
  for (const notes of [...versions.slice(1), ""]) {
    const changed = await c.call("change_task", { id: 1, notes });
    assert.equal(changed.isError, false, changed.text);
  }
  // Long lines come a few at a time (Batch 17, item 4): every page back, to line 1.
  const trail: { text: string }[] = [];
  let before: number | undefined;
  do {
    const page = (await c.call("read_task", before === undefined ? { id: 1 } : { id: 1, trail_before: before })).data;
    trail.unshift(...page.trail);
    before = page.trail_lines.from;
  } while (before! > 1);
  const kept = trail.map((e) => /^(?:Changed|Cleared) the notes\. They were: ([\s\S]*)$/.exec(e.text)?.[1]).filter((x) => x !== undefined);
  assert.deepEqual(kept, versions, "every earlier text reads back whole, oldest first");
});

test("a long list is cut at 50 by default after ordering, so a past-due task behind newer ones comes first, and it says how many there are", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Pay the rent", due: inDays(-3) });
  for (let i = 2; i <= 53; i++) store.addTask(YOU, { title: `Task number ${i}` });
  const c = await connect(t, data);
  const first = await c.call("list_tasks");
  assert.equal(first.data.length, 50);
  assert.deepEqual([first.data[0].ref, first.data[0].group], ["T-1", "past_due"], "past due first, however old");
  assert.equal(first.data[1].ref, "T-53", "then the newest with no day, as the person sees them");
  assert.match(first.text, /^The first 50 of 53: narrow the search or raise limit to see the rest\./);
  const all = await c.call("list_tasks", { limit: 53 });
  assert.equal(all.data.length, 53);
  assert.match(all.text, /^53 tasks\./);
  const two = await c.call("list_tasks", { limit: 2 });
  assert.deepEqual(two.data.map((x: { ref: string }) => x.ref), ["T-1", "T-53"]);
  assert.match(two.text, /^The first 2 of 53:/);
});

test("bad calls are refused in plain words, and change nothing", async (t) => {
  const data = scratchFolder(t);
  const c = await connect(t, data);
  assert.equal((await c.call("add_task", { title: "Pay the water bill" })).isError, false);
  assert.equal((await c.call("add_task", { title: "Already done" })).isError, false);
  assert.equal((await c.call("finish_task", { id: 2, note: "Paid." })).isError, false);
  const store = openTestStore(t, data);
  const before = snapshot(store);

  const refused = async (name: string, args: unknown, pattern: RegExp) => {
    const result = await c.call(name, args);
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args)} should be refused, got: ${result.text}`);
    assert.match(result.text, pattern, `${name} ${JSON.stringify(args)}`);
    assert.doesNotMatch(result.text, /\n\s+at /, "no stack trace");
  };

  // Ids.
  await refused("read_task", { id: "T-x" }, /isn't a task id/);
  await refused("read_task", { id: "five" }, /isn't a task id/);
  await refused("read_task", { id: 0 }, /isn't a task id/);
  await refused("read_task", { id: -3 }, /isn't a task id/);
  await refused("read_task", { id: 1.5 }, /must be a task's id/);
  await refused("read_task", { id: true }, /must be a task's id/);
  await refused("read_task", { id: "T-999" }, /no task T-999/);
  await refused("finish_task", { id: 999 }, /no task T-999/);

  // Days and times.
  await refused("add_task", { title: "x", defer: "tomorrow" }, /YYYY-MM-DD/);
  await refused("add_task", { title: "x", due: "14/11/2026" }, /YYYY-MM-DD/);
  await refused("add_task", { title: "x", due: "2026-13-45" }, /real day/);
  await refused("change_task", { id: 1, defer: "2026-02-30" }, /real day/);
  await refused("hand_off", { id: 1, agent: "writer", at: "next week" }, /date and time/);
  await refused("hand_off", { id: 1, agent: "writer", at: "2026-11-20" }, /date and time/);
  await refused("hand_off", { id: 1, agent: "writer", at: "2026-02-30T09:00" }, /isn't a real date/);

  // Arguments that aren't there, are missing or are the wrong kind.
  await refused("add_task", { title: "x", colour: "red" }, /no argument "colour"/);
  await refused("change_task", { id: 1, status: "open" }, /no argument "status"/);
  await refused("add_task", {}, /needs "title"/);
  await refused("add_task", undefined, /needs "title"/);
  await refused("hand_off", { id: 1 }, /needs "agent"/);
  await refused("hand_back", { id: 1 }, /needs "reason"/);
  await refused("add_trail_line", { id: 1 }, /needs "text"/);
  await refused("add_task", { title: 5 }, /"title" must be text/);
  await refused("add_task", { title: "" }, /can't be empty/);
  // Repeats.
  await refused("add_task", { title: "x", repeat: "weekly" }, /"repeat" must be an object or null/);
  await refused("add_task", { title: "x", repeat: { interval: 2 } }, /"repeat" needs "every"/);
  await refused("add_task", { title: "x", repeat: { every: "hour" } }, /"repeat\.every" must be one of: day, week, month, year/);
  await refused("add_task", { title: "x", repeat: { every: "week", interval: 0 } }, /"repeat\.interval" must be from 1 to 99/);
  await refused("add_task", { title: "x", repeat: { every: "week", interval: 100 } }, /"repeat\.interval" must be from 1 to 99/);
  await refused("add_task", { title: "x", repeat: { every: "week", weekdays: [] } }, /"repeat\.weekdays" can't be an empty list/);
  await refused("add_task", { title: "x", repeat: { every: "week", weekdays: ["monday"] } }, /"repeat\.weekdays" can only hold: mon, tue/);
  await refused("change_task", { id: 1, repeat: { every: "month", weekdays: ["mon"] } }, /Only a weekly repeat can have weekdays/);
  await refused("change_task", { id: 1, repeat: { every: "week", on: ["mon"] } }, /"repeat" has no "on"/);
  // What is gone, and a suggested agent that isn't a name.
  await refused("add_task", { title: "x", project: "Home" }, /no argument "project"/);
  await refused("add_task", { title: "x", when: "2026-11-20" }, /no argument "when"/);
  await refused("list_tasks", { project: "Home" }, /no argument "project"/);
  await refused("add_task", { title: "x", suggested_agent: "the writer" }, /isn't an agent's name/);
  await refused("list_tasks", { deferred: "yes" }, /"deferred" must be true or false/);
  await refused("change_task", { id: 1, title: null }, /"title" must be text/);
  await refused("change_task", { id: 1 }, /Say what to change/);
  await refused("list_tasks", { status: "open" }, /"status" must be a list/);
  await refused("list_tasks", { status: ["later"] }, /can only hold/);
  await refused("list_tasks", { status: [] }, /empty list/);
  await refused("list_tasks", { limit: 0 }, /from 1 to 500/);
  await refused("add_trail_line", { id: 1, text: "" }, /can't be empty/);

  // A done task can't be finished again.
  await refused("finish_task", { id: 2, note: "Paid again." }, /already done/);

  assert.equal(snapshot(store), before, "nothing changed");
  assert.equal((await c.call("list_tasks")).data.length, 1, "still working after the refusals");
});

test("list_tasks leaves out tasks deferred to a later day unless asked, and puts each in its group", async (t) => {
  const data = scratchFolder(t);
  const c = await connect(t, data);
  await c.call("add_task", { title: "Pay the water bill", due: inDays(-1) });
  const later = await c.call("add_task", { title: "Plan the trip", defer: inDays(3) });
  assert.match(later.text, new RegExp(`^Added T-2\\. It is deferred: off the person's list until ${inDays(3)}\\.`));
  assert.equal(later.data.group, "upcoming");
  await c.call("add_task", { title: "Book flights", defer: inDays(1), due: inDays(0) });
  await c.call("add_task", { title: "Buy milk", defer: inDays(-2) });
  await c.call("add_task", { title: "Pack the bags", defer: inDays(1) });

  const groups = async (args: Record<string, unknown> = {}) =>
    (await c.call("list_tasks", args)).data.map((x: { ref: string; group: string }) => `${x.ref} ${x.group}`);
  assert.deepEqual(await groups(), ["T-1 past_due", "T-4 today"]);
  assert.deepEqual(await groups({ deferred: false }), ["T-1 past_due", "T-4 today"]);
  assert.deepEqual(await groups({ deferred: true }), ["T-1 past_due", "T-3 today", "T-4 today", "T-5 tomorrow", "T-2 upcoming"]);
  // A deferred task can still be read by its id.
  const read = await c.call("read_task", { id: "T-2" });
  assert.match(read.text, /It is deferred/);
  assert.equal(read.data.task.group, "upcoming");
});

// Batch 17, item 4: a long trail in one answer. Claude Code puts a tool's
// answer over 25,000 tokens in a file, which a session nobody watches may not
// be able to open, so read_task gives a trail's latest lines and pages back.

/** Tokens, roughly: characters over 4. */
const tokens = (text: string) => Math.ceil(text.length / 4);

test("read_task gives a 1,000-line trail's latest 100 lines in one answer under 25,000 tokens, names the 900 before, and pages back to line 1", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  const task = store.addTask(YOU, { title: "Weigh in every morning", notes: "Log the number." });
  // The task's own "made" line is line 1; 999 more make 1,000.
  for (let n = 2; n <= 1000; n++) store.addTrailLine(YOU, task.id, `Day ${n}: weighed in and logged the number, with a word on how the night went.`);
  const whole = store.trail(YOU, task.id);
  assert.equal(whole.length, 1000);
  const c = await connect(t, data);

  const latest = await c.call("read_task", { id: task.ref });
  assert.equal(latest.isError, false, latest.text);
  assert.ok(tokens(latest.text) < 25_000, `${tokens(latest.text)} tokens`);
  assert.deepEqual(latest.data.trail.map((l: { id: number }) => l.id), whole.slice(900).map((l) => l.id), "the latest 100, oldest of them first");
  assert.deepEqual(latest.data.trail_lines, { from: 901, to: 1000, of: 1000 });
  assert.match(latest.text.split("\n")[0]!, /The trail's latest 100 lines of 1,000: 900 earlier ones\. For them, read_task with trail_before 901\./);

  // Paging back reaches line 1, and every line comes once, in order.
  const read: number[] = latest.data.trail.map((l: { id: number }) => l.id);
  let before: number = latest.data.trail_lines.from;
  while (before > 1) {
    const page = await c.call("read_task", { id: task.id, trail_before: before });
    assert.equal(page.isError, false, page.text);
    assert.ok(tokens(page.text) < 25_000);
    read.unshift(...page.data.trail.map((l: { id: number }) => l.id));
    assert.equal(page.data.trail_lines.to, before - 1);
    before = page.data.trail_lines.from;
  }
  assert.deepEqual(read, whole.map((l) => l.id));
  const first = await c.call("read_task", { id: task.id, trail_before: 101 });
  assert.deepEqual(first.data.trail_lines, { from: 1, to: 100, of: 1000 });
  assert.equal(first.data.trail[0].kind, "made");
  assert.doesNotMatch(first.text.split("\n")[0]!, /earlier/, "nothing before line 1");
});

test("read_task: a short trail comes whole, as before; a trail of long lines is cut sooner, never to nothing; bad trail_before is refused", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  const short = store.addTask(YOU, { title: "Call the dentist" });
  store.addTrailLine(YOU, short.id, "Left a message.");
  const long = store.addTask(YOU, { title: "Keep the reading log" });
  for (let n = 2; n <= 100; n++) store.addTrailLine(YOU, long.id, `Page ${n}. ${"A long thought about the chapter. ".repeat(290)}`);
  const c = await connect(t, data);

  const whole = await c.call("read_task", { id: short.id });
  assert.equal(whole.text.split("\n")[0], "T-1: Call the dentist (open).");
  assert.deepEqual(whole.data.trail_lines, { from: 1, to: 2, of: 2 });
  assert.equal(whole.data.trail.length, 2);

  // 100 lines of about 10,000 characters each: fewer than 100, still under the limit, and the rest a page back.
  const cut = await c.call("read_task", { id: long.id });
  assert.ok(tokens(cut.text) < 25_000, `${tokens(cut.text)} tokens`);
  const { from, to, of } = cut.data.trail_lines;
  assert.deepEqual([to, of], [100, 100]);
  assert.ok(from > 1 && from < 100, `from line ${from}`);
  assert.match(cut.text.split("\n")[0]!, new RegExp(`For them, read_task with trail_before ${from}\\.`));

  // A page of one line too long for the budget still gives that line.
  const huge = store.addTask(YOU, { title: "Old notes", notes: "x".repeat(90_000) });
  store.updateTask(YOU, huge.id, { notes: "" });
  const one = await c.call("read_task", { id: huge.id });
  assert.ok(one.data.trail.length >= 1);
  assert.equal(one.data.trail_lines.to, one.data.trail_lines.of);

  for (const bad of [0, 1, -2, 2.5, "3"]) {
    const refused = await c.call("read_task", { id: short.id, trail_before: bad });
    assert.equal(refused.isError, true, `trail_before ${JSON.stringify(bad)}`);
  }
  // Past the end: the latest lines, as with none.
  assert.deepEqual((await c.call("read_task", { id: short.id, trail_before: 99 })).data.trail_lines, { from: 1, to: 2, of: 2 });
});

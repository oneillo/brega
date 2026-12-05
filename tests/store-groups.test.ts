// The lists by time (src/store/groups.ts): which group a task is in on a
// given day, the order within a group, deferred tasks, whose a task is, and
// how long a finished task stays in Review. The window, the command line and
// the connector all use these, so they never disagree.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  addDays,
  compareInGroup,
  GROUP_NAMES,
  inListOrder,
  inReview,
  isDeferred,
  REVIEW_DAYS,
  repeatWords,
  TIME_GROUPS,
  timeGroup,
  today,
  whose,
} from "../src/store/groups.ts";
import type { Task } from "../src/store/types.ts";

const TODAY = "2026-11-12";

let next = 1;
const task = (over: Partial<Task> = {}): Task => {
  const id = over.id ?? next++;
  return {
    id, ref: `T-${id}`, title: `Task ${id}`, notes: "", deferUntil: null, due: null, repeat: null, who: null,
    suggestedAgent: null, status: "open", handoffAt: null, handoffTries: 0, waitingForOk: false, approvedAt: null,
    origin: { kind: "you", via: "window", sessionId: null, agent: null, attended: null },
    createdAt: "", updatedAt: "", finishedAt: null, finishedBy: null, toReview: false, position: 0, ...over,
  };
};

test("the groups, in the order they show, with the names you read", () => {
  assert.deepEqual(TIME_GROUPS, ["past_due", "today", "tomorrow", "upcoming", "no_date"]);
  assert.deepEqual(TIME_GROUPS.map((g) => GROUP_NAMES[g]), ["Past due", "Today", "Tomorrow", "Upcoming", "No date"]);
});

test("by due day: yesterday is past due, then today, tomorrow, and the day after is upcoming", () => {
  const group = (due: string | null) => timeGroup(task({ due }), TODAY);
  assert.equal(group("2026-10-01"), "past_due");
  assert.equal(group("2026-11-11"), "past_due");
  assert.equal(group("2026-11-12"), "today");
  assert.equal(group("2026-11-13"), "tomorrow");
  assert.equal(group("2026-11-14"), "upcoming");
  assert.equal(group("2027-06-01"), "upcoming");
  assert.equal(group(null), "no_date");
  // In progress is grouped like open.
  assert.equal(timeGroup(task({ due: "2026-11-12", status: "in_progress" }), TODAY), "today");
});

test("no due day: a defer day that has come is today, never past due; one still to come is where it will be", () => {
  const group = (deferUntil: string) => timeGroup(task({ deferUntil }), TODAY);
  assert.equal(group("2026-11-01"), "today");
  assert.equal(group("2026-11-11"), "today");
  assert.equal(group("2026-11-12"), "today");
  assert.equal(group("2026-11-13"), "tomorrow");
  assert.equal(group("2026-11-14"), "upcoming");
});

test("a deferred task with a due day is grouped by its due day", () => {
  const dueToday = task({ due: "2026-11-12", deferUntil: "2026-11-13" });
  assert.equal(timeGroup(dueToday, TODAY), "today");
  assert.equal(isDeferred(dueToday, TODAY), true);
  const late = task({ due: "2026-11-10", deferUntil: "2026-11-20" });
  assert.equal(timeGroup(late, TODAY), "past_due");
  assert.equal(timeGroup(task({ due: "2026-11-30", deferUntil: "2026-11-01" }), TODAY), "upcoming");
});

test("a task is deferred only while its defer day is still to come", () => {
  assert.equal(isDeferred(task({ deferUntil: "2026-11-13" }), TODAY), true);
  assert.equal(isDeferred(task({ deferUntil: "2026-11-12" }), TODAY), false);
  assert.equal(isDeferred(task({ deferUntil: "2026-11-11" }), TODAY), false);
  assert.equal(isDeferred(task(), TODAY), false);
});

test("done and dropped tasks are in no group", () => {
  assert.equal(timeGroup(task({ status: "done", due: TODAY }), TODAY), null);
  assert.equal(timeGroup(task({ status: "dropped" }), TODAY), null);
});

test("days count across months, years and leap days, in the Mac's own time", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2026-11-12", 14), "2026-11-26");
  assert.equal(timeGroup(task({ due: "2027-01-01" }), "2026-12-31"), "tomorrow");
  assert.equal(today(new Date(2026, 10, 12, 23, 59)), "2026-11-12");
  assert.equal(today(new Date(2026, 10, 13, 0, 0)), "2026-11-13");
});

test("within a group: due day first with none last, then the order you dragged them into, then the ID", () => {
  const a = task({ id: 101, due: "2026-11-20", position: 5 });
  const b = task({ id: 102, due: "2026-11-18", position: 9 });
  const c = task({ id: 103, due: null, position: -3 });
  const d = task({ id: 104, due: "2026-11-20", position: 2 });
  const e = task({ id: 105, due: "2026-11-20", position: 2 });
  assert.deepEqual([a, b, c, d, e].sort(compareInGroup).map((x) => x.id), [102, 104, 105, 101, 103]);
});

test("a list's order: by group, each in its order, then done and dropped, newest finished first", () => {
  const later = task({ id: 201, due: "2026-11-30" });
  const none = task({ id: 202 });
  const late = task({ id: 203, due: "2026-11-01" });
  const todayLow = task({ id: 204, due: TODAY, position: 1 });
  const todayHigh = task({ id: 205, due: TODAY, position: -1 });
  const deferCame = task({ id: 206, deferUntil: "2026-11-02" });
  const doneOld = task({ id: 207, status: "done", finishedAt: "2026-11-01T10:00:00.000Z" });
  const droppedNew = task({ id: 208, status: "dropped", finishedAt: "2026-11-10T10:00:00.000Z" });
  const tomorrow = task({ id: 209, due: "2026-11-13" });
  const all = [later, none, late, todayLow, todayHigh, deferCame, doneOld, droppedNew, tomorrow];
  assert.deepEqual(inListOrder(all, TODAY).map((x) => x.id), [203, 205, 204, 206, 209, 201, 202, 208, 207]);
  assert.equal(all[0], later, "the list given is left as it was");
});

test("whose: yours when no agent has it, the agents' when one does", () => {
  assert.equal(whose(task()), "mine");
  assert.equal(whose(task({ who: "writer" })), "agents");
});

test("a task an agent finished is in Review until you have looked, or for 14 days, worked out when read", () => {
  assert.equal(REVIEW_DAYS, 14);
  const finished = new Date(2026, 10, 1, 23, 30).toISOString(); // Late on Nov 1, the Mac's own time.
  const done = task({ status: "done", toReview: true, finishedAt: finished });
  assert.equal(inReview(done, "2026-11-01"), true);
  assert.equal(inReview(done, "2026-11-14"), true, "13 days after");
  assert.equal(inReview(done, "2026-11-15"), false, "14 days after, it has left");
  assert.equal(inReview(task({ status: "dropped", toReview: true, finishedAt: finished }), "2026-11-05"), true);
  assert.equal(inReview(task({ status: "done", toReview: false, finishedAt: finished }), "2026-11-05"), false, "you have looked");
  assert.equal(inReview(task({ status: "open", toReview: true, finishedAt: null }), "2026-11-05"), false);
});

test("a repeat in plain words", () => {
  assert.equal(repeatWords({ every: "day", interval: 1, weekdays: null }), "every day");
  assert.equal(repeatWords({ every: "week", interval: 2, weekdays: null }), "every 2 weeks");
  assert.equal(repeatWords({ every: "week", interval: 1, weekdays: ["tue"] }), "every week on Tue");
  assert.equal(repeatWords({ every: "week", interval: 1, weekdays: ["mon", "tue"] }), "every week on Mon and Tue");
  assert.equal(repeatWords({ every: "week", interval: 3, weekdays: ["mon", "wed", "fri"] }), "every 3 weeks on Mon, Wed and Fri");
  assert.equal(repeatWords({ every: "month", interval: 1, weekdays: null }), "every month");
  assert.equal(repeatWords({ every: "year", interval: 10, weekdays: null }), "every 10 years");
});

test("the window's own bundle can use groups.ts: it imports only types", () => {
  const text = readFileSync(join(import.meta.dirname, "..", "src", "store", "groups.ts"), "utf8");
  const imports = text.split("\n").filter((line) => /^\s*import\b/.test(line));
  assert.ok(imports.length > 0);
  for (const line of imports) assert.match(line, /^import type /, line);
});

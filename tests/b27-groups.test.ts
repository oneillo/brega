// Batch 27, Part A: every group on the Tasks tab shows at any size. Each
// group is read on its own, the window's OPEN_LIMIT shared out between the
// groups (a floor each, then the rest in list order), and carries its total, counted by the store. Before, the window took the first OPEN_LIMIT open
// tasks in list order, so with more past due than that, Today and every
// later group showed empty. A throwaway store just past the limit, on a
// fixed clock, with days relative to it.
import test from "node:test";
import assert from "node:assert/strict";
import { buildView, OPEN_LIMIT } from "../src/main/views.ts";
import { shares } from "../src/store/tasks-tab.ts";
import { addDays, compareInGroup, timeGroup, today as todayOf, TIME_GROUPS, type Store, type TimeGroup } from "../src/store/index.ts";
import type { View, ViewRequest, Whose } from "../src/window/contract.ts";
import { asSession, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

/** What the store holds, group by group: yours and agents' apart, and the deferred ones apart. */
type Plan = Record<TimeGroup, { mine: number; agents: number; deferredMine: number }>;

const PLAN: Plan = {
  past_due: { mine: OPEN_LIMIT + 10, agents: 4, deferredMine: 0 },
  today: { mine: 30, agents: 3, deferredMine: 0 },
  tomorrow: { mine: 20, agents: 2, deferredMine: 0 },
  upcoming: { mine: 25, agents: 5, deferredMine: 6 },
  no_date: { mine: 15, agents: 1, deferredMine: 0 },
};

/** Fill the store as PLAN says, on the clock's day; a few done ones too, which never count. */
function fill(store: Store, today: string): void {
  const dayFor: Record<TimeGroup, (i: number) => string | null> = {
    past_due: (i) => addDays(today, -1 - (i % 20)),
    today: () => today,
    tomorrow: () => addDays(today, 1),
    upcoming: (i) => addDays(today, 2 + (i % 30)),
    no_date: () => null,
  };
  for (const key of TIME_GROUPS) {
    const { mine, agents, deferredMine } = PLAN[key];
    for (let i = 0; i < mine + agents; i++) {
      store.addTask(window, { title: `${key} ${i}`, due: dayFor[key](i), who: i < agents ? "writer" : null });
    }
    // Deferred to a later day, due later still: in Upcoming, shown only with Show deferred.
    for (let i = 0; i < deferredMine; i++) store.addTask(window, { title: `${key} deferred ${i}`, due: addDays(today, 40), deferUntil: addDays(today, 3) });
  }
  for (let i = 0; i < 3; i++) store.finishTask(window, store.addTask(window, { title: `Done ${i}`, due: today }).id);
}

/** The total PLAN gives a group for this position of the switch. */
function planned(key: TimeGroup, whose: Whose, showDeferred: boolean): number {
  const { mine, agents, deferredMine } = PLAN[key];
  const yours = mine + (showDeferred ? deferredMine : 0);
  return whose === "mine" ? yours : whose === "agents" ? agents : yours + agents;
}

function checkGroups(view: Omit<View, "region">, whose: Whose, showDeferred: boolean, today: string): void {
  assert.deepEqual(
    view.groups.map((g) => g.key),
    [...TIME_GROUPS],
    "all five groups, in order",
  );
  const what = (key: string) => `${key}, ${whose}${showDeferred ? ", with deferred" : ""}`;
  // First what shows: every group with tasks holds its own, its share of OPEN_LIMIT.
  const held = shares(TIME_GROUPS.map((key) => planned(key, whose, showDeferred)), OPEN_LIMIT);
  view.groups.forEach((g, i) => {
    assert.equal(g.rows.length, held[i], `${what(g.key)}: its share of the tasks the window holds`);
    if (g.total > 0) assert.ok(g.rows.length >= Math.min(g.total, 100), `${what(g.key)}: shows its tasks`);
  });
  for (const g of view.groups) {
    const key = g.key as TimeGroup;
    assert.equal(g.total, planned(key, whose, showDeferred), `${what(key)}: the group's count is the store's`);
    for (const row of g.rows) {
      assert.equal(timeGroup(row as never, today), key, `${what(key)}: T-${row.id} belongs here`);
      if (whose !== "all") assert.equal(row.who === null ? "mine" : "agents", whose, `${what(key)}: T-${row.id} is ${whose}`);
      if (!showDeferred) assert.equal(row.deferred, false, `${what(key)}: T-${row.id} is not deferred`);
    }
    const sorted = [...g.rows].sort((a, b) => compareInGroup(a as never, b as never));
    assert.deepEqual(
      g.rows.map((r) => r.id),
      sorted.map((r) => r.id),
      `${what(key)}: in the group's own order`,
    );
  }
  // More than the window holds: only when the groups have more than OPEN_LIMIT together.
  assert.equal(view.more, view.groups.reduce((n, g) => n + g.total, 0) > OPEN_LIMIT);
  assert.ok(view.groups.reduce((n, g) => n + g.rows.length, 0) <= OPEN_LIMIT, "never more rows than before");
}

test("past OPEN_LIMIT past due, Today and every later group show their own tasks, and each group's count is the store's", (t) => {
  const { store, clock } = scratchStore(t);
  const today = todayOf(clock());
  fill(store, today);
  for (const whose of ["mine", "agents", "all"] as const) {
    for (const showDeferred of [false, true]) {
      const request: ViewRequest = { tab: "tasks", whose, showDeferred };
      const view = buildView(store, window, request, clock());
      checkGroups(view, whose, showDeferred, today);
      // The switch's counts are the groups' totals, added up, for each position.
      for (const w of ["mine", "agents", "all"] as const) {
        assert.equal(view.whoseCounts[w], TIME_GROUPS.reduce((n, key) => n + planned(key, w, showDeferred), 0), `${w}'s count`);
      }
    }
  }
  const mine = buildView(store, window, { tab: "tasks", whose: "mine", showDeferred: false }, clock());
  assert.equal(mine.more, true, "Past due has more than the window holds");
  const pastDue = mine.groups[0]!;
  // The others are whole (30 + 20 + 25 + 15), and Past due holds the rest of OPEN_LIMIT.
  assert.equal(pastDue.rows.length, OPEN_LIMIT - 90);
  assert.equal(pastDue.total - pastDue.rows.length, 100, "a hundred past due tasks the window doesn't hold");
  // The ones held are the first in Past due's order: the oldest day first.
  assert.equal(pastDue.rows[0]!.due, addDays(today, -20));
});

test("the counts on the other tabs are the same, and the store's own count agrees", (t) => {
  const { store, clock } = scratchStore(t);
  const today = todayOf(clock());
  fill(store, today);
  const counts = buildView(store, window, { tab: "tasks", whose: "mine", showDeferred: false }, clock()).whoseCounts;
  for (const request of [{ tab: "review" }, { tab: "done" }, { search: "today" }] satisfies ViewRequest[]) {
    assert.deepEqual(buildView(store, window, request, clock()).whoseCounts, counts, JSON.stringify(request));
  }
  assert.equal(counts.all, store.countTasks(window, { status: ["open", "in_progress"], waiting: false }));
  assert.equal(counts.mine, store.countTasks(window, { status: ["open", "in_progress"], waiting: false, who: null }));
});

test("the window's OPEN_LIMIT: first a floor of 100 for each group with tasks, then the rest in list order, Past due first", () => {
  assert.deepEqual(shares([0, 0, 0, 0, 0], 1000), [0, 0, 0, 0, 0]);
  assert.deepEqual(shares([8, 4, 0, 10, 9], 1000), [8, 4, 0, 10, 9], "under the limit, every task");
  assert.deepEqual(shares([1010, 30, 20, 25, 15], 1000), [910, 30, 20, 25, 15], "the small ones whole, the big one the rest");
  assert.deepEqual(shares([835, 500, 0, 1332, 1166], 1000), [700, 100, 0, 100, 100], "5,000 open: Past due keeps most, every other group 100");
  assert.deepEqual(shares([834, 501, 2, 1332, 1166], 1000), [698, 100, 2, 100, 100], "the review's 5,000: Tomorrow whole");
  assert.deepEqual(shares([1001, 500, 0, 1499, 1500], 1000), [700, 100, 0, 100, 100]);
  assert.deepEqual(shares([600, 2000, 0, 50, 2000], 1000), [600, 250, 0, 50, 100], "Past due whole, then Today takes what is left");
  assert.deepEqual(shares([2000, 2000, 2000, 0, 0], 1000), [800, 100, 100, 0, 0]);
  assert.deepEqual(shares([2000, 100, 2000, 5, 0], 1000), [795, 100, 100, 5, 0]);
  assert.deepEqual(shares([50, 50, 50, 50, 50], 10), [2, 2, 2, 2, 2], "a limit smaller than five floors: the floor shrinks to fit");
  for (const totals of [[3000, 1, 2, 999, 1000], [1000, 1000, 1000, 1000, 1000], [7, 7, 7, 7, 7], [5000, 0, 0, 0, 1]]) {
    const held = shares(totals, 1000);
    assert.equal(held.reduce((a, b) => a + b, 0), Math.min(1000, totals.reduce((a, b) => a + b, 0)), String(totals));
    held.forEach((h, i) => {
      assert.ok(h <= totals[i]!);
      assert.ok(h >= Math.min(totals[i]!, 100), `${totals}: group ${i} holds at least its floor`);
    });
  }
});

test("Today past OPEN_LIMIT still leaves Upcoming whole, and holds the rest in its own order", (t) => {
  const { store, clock } = scratchStore(t);
  const today = todayOf(clock());
  for (let i = 0; i < OPEN_LIMIT + 5; i++) store.addTask(window, { title: `Today ${i}`, due: today });
  for (let i = 0; i < 3; i++) store.addTask(window, { title: `Later ${i}`, due: addDays(today, 9) });
  const view = buildView(store, window, { tab: "tasks", whose: "all", showDeferred: false }, clock());
  const by = Object.fromEntries(view.groups.map((g) => [g.key, { rows: g.rows.length, total: g.total }]));
  assert.deepEqual(by, {
    past_due: { rows: 0, total: 0 },
    today: { rows: OPEN_LIMIT - 3, total: OPEN_LIMIT + 5 },
    tomorrow: { rows: 0, total: 0 },
    upcoming: { rows: 3, total: 3 },
    no_date: { rows: 0, total: 0 },
  });
  // Today's first tasks in its own order (a new task goes on top of its day).
  const rows = view.groups[1]!.rows;
  assert.deepEqual(rows.map((r) => r.id), [...rows].sort((a, b) => compareInGroup(a as never, b as never)).map((r) => r.id));
  assert.equal(view.more, true);
});

test("a task an agent handed back, far down a group bigger than the window holds of it, is still held, first (spec: N more never hides it)", (t) => {
  const { store, clock } = scratchStore(t);
  const today = todayOf(clock());
  // Past due, oldest day first: the one due yesterday comes last, past the cut.
  for (let i = 0; i < OPEN_LIMIT + 10; i++) store.addTask(window, { title: `Past due ${i}`, due: addDays(today, -2 - (i % 20)) });
  for (let i = 0; i < 5; i++) store.addTask(window, { title: `Today ${i}`, due: today });
  const back = store.addTask(window, { title: "Rebalance the IRA", due: addDays(today, -1) }).id;
  const { session } = store.startSession(window, back, "writer");
  store.handBack(asSession(session), back, "Sell in the IRA, or move new money only?");
  store.endSession(window, session.id);

  const view = buildView(store, window, { tab: "tasks", whose: "mine", showDeferred: false }, clock());
  const pastDue = view.groups[0]!;
  assert.equal(pastDue.total, OPEN_LIMIT + 11);
  assert.equal(pastDue.rows.length, OPEN_LIMIT - 5, "as many held as before");
  assert.equal(pastDue.rows[0]!.id, back, "held, and first");
  assert.ok(pastDue.rows[0]!.handedBack, "with its mark");
  // The rest in Past due's own order, the oldest day first.
  const rest = pastDue.rows.slice(1);
  assert.deepEqual(rest.map((r) => r.id), [...rest].sort((a, b) => compareInGroup(a as never, b as never)).map((r) => r.id));
  assert.equal(rest[0]!.due, addDays(today, -21));
});

test("in a group the window holds whole, the store's order is the group's own, a task handed back included (the page puts it first)", (t) => {
  const { store, clock } = scratchStore(t);
  const today = todayOf(clock());
  for (let i = 0; i < 9; i++) store.addTask(window, { title: `Past due ${i}`, due: addDays(today, -10 + i) });
  const back = store.addTask(window, { title: "Rebalance the IRA", due: addDays(today, -1) }).id;
  const { session } = store.startSession(window, back, "writer");
  store.handBack(asSession(session), back, "Sell, or move new money only?");
  store.endSession(window, session.id);
  const rows = buildView(store, window, { tab: "tasks", whose: "mine", showDeferred: false }, clock()).groups[0]!.rows;
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.map((r) => r.id), [...rows].sort((a, b) => compareInGroup(a as never, b as never)).map((r) => r.id));
});

test("Review, Done and a search carry a total that is their rows' number", (t) => {
  const { store, clock } = scratchStore(t);
  const today = todayOf(clock());
  store.finishTask(window, store.addTask(window, { title: "Pay rent", due: today }).id);
  store.finishTask(ownSession, store.addTask(window, { title: "Draft the update", due: today }).id);
  for (const request of [{ tab: "review" }, { tab: "done" }, { search: "rent" }] satisfies ViewRequest[]) {
    for (const g of buildView(store, window, request, clock()).groups) assert.equal(g.total, g.rows.length, `${JSON.stringify(request)} ${g.key}`);
  }
});

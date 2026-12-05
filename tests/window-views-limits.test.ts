// The window's lists at their limits (Batch 20, F-4): "more" only when a
// task is left out, and the Mine / Agents / All counts are of every open
// task, not of the first OPEN_LIMIT the list holds.
import test from "node:test";
import assert from "node:assert/strict";
import { buildView, FINISHED_LIMIT, OPEN_LIMIT } from "../src/main/views.ts";
import type { Store } from "../src/store/index.ts";
import type { ViewRequest } from "../src/window/contract.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

const TASKS: ViewRequest = { tab: "tasks", whose: "all", showDeferred: false };

/** `n` open tasks due today, one in ten the writer's; with `deferred`, deferred to next week. */
function addOpen(store: Store, n: number, deferred = false): void {
  for (let i = 0; i < n; i++) {
    store.addTask(window, { title: `Task ${i}`, due: "2026-11-12", who: i % 10 === 0 ? "writer" : null, deferUntil: deferred ? "2026-11-19" : null });
  }
}

test("exactly OPEN_LIMIT open tasks: nothing is left out, so no \"more\"", (t) => {
  const { store, clock } = scratchStore(t);
  addOpen(store, OPEN_LIMIT);
  const view = buildView(store, window, TASKS, clock());
  assert.equal(view.more, false);
  assert.deepEqual(view.whoseCounts, { mine: 900, agents: 100, all: 1000 });
});

test("past OPEN_LIMIT, \"more\" shows and the counts are of every open task, deferred ones only with Show deferred", (t) => {
  const { store, clock } = scratchStore(t);
  addOpen(store, 1100);
  addOpen(store, 50, true);
  const view = buildView(store, window, TASKS, clock());
  assert.equal(view.more, true);
  assert.deepEqual(view.whoseCounts, { mine: 990, agents: 110, all: 1100 });
  const withDeferred = buildView(store, window, { ...TASKS, showDeferred: true }, clock());
  assert.deepEqual(withDeferred.whoseCounts, { mine: 1035, agents: 115, all: 1150 });
});

test("exactly FINISHED_LIMIT in Done or a search: no \"more\"; one past it: \"more\", and FINISHED_LIMIT shown", (t) => {
  const { store, clock } = scratchStore(t);
  for (let i = 0; i < FINISHED_LIMIT; i++) store.finishTask(window, store.addTask(window, { title: `Chore ${i}` }).id);
  const rowsOf = (request: ViewRequest) => {
    const view = buildView(store, window, request, clock());
    return { more: view.more, rows: view.groups.reduce((n, g) => n + g.rows.length, 0) };
  };
  assert.deepEqual(rowsOf({ tab: "done" }), { more: false, rows: FINISHED_LIMIT });
  assert.deepEqual(rowsOf({ search: "chore" }), { more: false, rows: FINISHED_LIMIT });

  store.finishTask(window, store.addTask(window, { title: `Chore ${FINISHED_LIMIT}` }).id);
  assert.deepEqual(rowsOf({ tab: "done" }), { more: true, rows: FINISHED_LIMIT });
  assert.deepEqual(rowsOf({ search: "chore" }), { more: true, rows: FINISHED_LIMIT });
});

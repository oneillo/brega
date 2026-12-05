// The window's search shows what matters first (Batch 17, item 1): open
// matches in the order the Tasks tab shows them, then done and dropped ones,
// newest finished first, and only then the cut of 200. Before, it took the
// newest 200 made, so with a long history a past-due match could be left out
// while old finished ones filled the list.
import test from "node:test";
import assert from "node:assert/strict";
import { buildView, FINISHED_LIMIT } from "../src/main/views.ts";
import { DAY, scratchStore, window } from "./helpers/store-setup.ts";

test("a search with 300 matches shows the oldest, past-due match first and every open match before any done one", (t) => {
  const { store, clock } = scratchStore(t); // 2026-11-12
  // Made first, so the oldest: due ten days ago.
  const pastDue = store.addTask(window, { title: "Renew the parking permit", due: "2026-11-02" }).id;
  // 150 matches finished over the months since, then 148 open ones with no day,
  // and one due today, made last.
  const done: number[] = [];
  for (let i = 1; i <= 150; i++) {
    const id = store.addTask(window, { title: `Permit form ${i}` }).id;
    if (i % 10 === 0) store.dropTask(window, id);
    else store.finishTask(window, id);
    done.push(id);
    clock.advance(DAY / 100);
  }
  const open: number[] = [];
  for (let i = 1; i <= 148; i++) open.push(store.addTask(window, { title: `Ask about permit ${i}` }).id);
  const today = store.addTask(window, { title: "Pay the permit fee", due: "2026-11-12" }).id;

  const view = buildView(store, window, { search: "permit" }, clock());
  const ids = view.groups.flatMap((g) => g.rows.map((r) => r.id));
  assert.equal(ids.length, FINISHED_LIMIT, "the cut of 200 stays");
  assert.equal(view.more, true, "and the more line with it");
  assert.equal(ids[0], pastDue, "the past-due match is first");
  assert.equal(ids[1], today, "then today's");
  const onTasks = buildView(store, window, { tab: "tasks", whose: "all", showDeferred: false }, clock()).groups.flatMap((g) => g.rows.map((r) => r.id));
  assert.deepEqual(ids.slice(0, 150), onTasks, "then the open ones, in the Tasks tab's order");
  assert.deepEqual(ids.slice(2, 150).toSorted((a, b) => a - b), open);
  // Done and dropped after every open one, newest finished first.
  assert.deepEqual(ids.slice(150), done.toReversed().slice(0, 50));
});

test("a search with few matches still lists open ones before finished ones, and finds them all", (t) => {
  const { store, clock } = scratchStore(t);
  const finished = store.addTask(window, { title: "Book the vet" }).id;
  store.finishTask(window, finished);
  clock.advance(DAY);
  const later = store.addTask(window, { title: "Vet again in spring", due: "2026-12-01" }).id;
  const deferred = store.addTask(window, { title: "Vet bill", deferUntil: "2026-11-20" }).id;
  const tomorrow = store.addTask(window, { title: "Call the vet", due: "2026-11-14" }).id;
  const noDay = store.addTask(window, { title: "Find a new vet" }).id;

  const view = buildView(store, window, { search: "vet" }, clock()); // 2026-11-13
  assert.deepEqual(
    view.groups.flatMap((g) => g.rows.map((r) => r.id)),
    [tomorrow, later, deferred, noDay, finished],
  );
  assert.equal(view.more, false);
});

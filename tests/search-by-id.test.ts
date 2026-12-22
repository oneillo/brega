// Search finds a task by its ID (feedback 2026-11-22: an agent told the person
// a task was "T-43", and searching for "T-43" found nothing). The ID as agents
// write it, in small letters, or as a bare number all find it, first, in any
// state; the tasks with those words in their title or notes follow.
import test from "node:test";
import assert from "node:assert/strict";
import { buildView } from "../src/main/views.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

const found = (view: ReturnType<typeof buildView>) => view.groups.flatMap((g) => g.rows.map((r) => r.id));

test("T-3, t-3, T3 and 3 each find task 3 first", (t) => {
  const { store, clock } = scratchStore(t);
  store.addTask(window, { title: "Book the vet" });
  store.addTask(window, { title: "Renew the parking permit" });
  const three = store.addTask(window, { title: "Garden: order seeds" }).id;
  assert.equal(three, 3);
  for (const search of ["T-3", "t-3", "T3", "3", " T-3 "]) {
    assert.deepEqual(found(buildView(store, window, { search }, clock())), [3], search);
  }
});

test("a bare number finds that task first, then the tasks with the number in their words", (t) => {
  const { store, clock } = scratchStore(t);
  const ids: number[] = [];
  for (let i = 1; i <= 13; i++) ids.push(store.addTask(window, { title: `Errand ${i === 2 ? "for 13 neighbours" : i}` }).id);
  // Task 13 is "Errand 13"; task 2 holds "13" in its words.
  assert.deepEqual(found(buildView(store, window, { search: "13" }, clock())), [13, 2]);
});

test("a done or dropped task is found by its ID too", (t) => {
  const { store, clock } = scratchStore(t);
  const done = store.addTask(window, { title: "Pay the fee" }).id;
  store.finishTask(window, done);
  const dropped = store.addTask(window, { title: "Old idea" }).id;
  store.dropTask(window, dropped);
  assert.deepEqual(found(buildView(store, window, { search: `T-${done}` }, clock())), [done]);
  assert.deepEqual(found(buildView(store, window, { search: `t-${dropped}` }, clock())), [dropped]);
});

test("an ID no task has finds only what its words find, and words that only look like an ID are searched as words", (t) => {
  const { store, clock } = scratchStore(t);
  store.addTask(window, { title: "Book the vet" });
  const form = store.addTask(window, { title: "Send form T-99 to the city" }).id;
  assert.deepEqual(found(buildView(store, window, { search: "T-99" }, clock())), [form]);
  assert.deepEqual(found(buildView(store, window, { search: "T-0" }, clock())), []);
  assert.deepEqual(found(buildView(store, window, { search: "T-1 vet" }, clock())), [], "two words are words, and no task holds t-1");
});

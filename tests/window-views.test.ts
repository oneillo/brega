// What the main process builds for each tab (src/main/views.ts), run on
// every change: it reads only what the tab needs, and Review finds what
// agents finished from its mark, however many other tasks were finished since.
import test from "node:test";
import assert from "node:assert/strict";
import { buildView, FINISHED_LIMIT } from "../src/main/views.ts";
import type { Store, TaskFilter } from "../src/store/index.ts";
import type { ViewRequest } from "../src/window/contract.ts";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { asSession, DAY, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const TASKS: ViewRequest = { tab: "tasks", whose: "all", showDeferred: false };

/** The store, noting every list it is asked for. */
function noting(store: Store) {
  const asked: TaskFilter[] = [];
  const spy = new Proxy(store, {
    get(target, name) {
      if (name === "listTasks") {
        return (actor: Parameters<Store["listTasks"]>[0], filter: TaskFilter = {}) => {
          asked.push(filter);
          return target.listTasks(actor, filter);
        };
      }
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  /** The lists asked for that read finished tasks other than Review's. */
  const finishedReads = () => asked.filter((f) => f.status?.some((s) => s === "done" || s === "dropped") && f.review === undefined);
  return { spy, asked, finishedReads };
}

test("an agent's task finished yesterday is in Review, behind 250 tasks finished since", (t) => {
  const { store, clock } = scratchStore(t);
  const receipts = store.addTask(window, { title: "Sort the receipts" });
  store.finishTask(ownSession, receipts.id, "Sorted by month.");
  clock.advance(DAY);
  for (let i = 0; i < 250; i++) store.finishTask(window, store.addTask(window, { title: `Chore ${i}` }).id);

  const review = buildView(store, window, { tab: "review" }, clock());
  assert.deepEqual(
    review.groups.find((g) => g.key === "finished")?.rows.map((r) => r.title),
    ["Sort the receipts"],
  );
  assert.equal(review.reviewCount, 1);
  assert.equal(buildView(store, window, TASKS, clock()).reviewCount, 1, "the count on the tab, from any tab");
  const done = buildView(store, window, { tab: "done" }, clock());
  assert.equal(done.groups[0]?.rows.length, FINISHED_LIMIT, "Done still shows the newest");
  assert.equal(done.more, true);
});

test("the Tasks and Review tabs read no finished tasks but Review's, and rows leave the notes out", (t) => {
  const { store } = scratchStore(t);
  store.addTask(window, { title: "Call the plumber", notes: "Ask about the boiler too." });
  store.finishTask(window, store.addTask(window, { title: "Pay the water bill", notes: "Paid online." }).id);
  store.finishTask(ownSession, store.addTask(window, { title: "Find the warranty", notes: "In the drawer." }).id);
  const { spy, asked, finishedReads } = noting(store);

  for (const request of [TASKS, { tab: "review" } as const]) {
    asked.length = 0;
    const view = buildView(spy, window, request, new Date(2026, 10, 12, 9, 30));
    assert.deepEqual(finishedReads(), [], `the ${"tab" in request ? request.tab : ""} tab`);
    const rows = view.groups.flatMap((g) => g.rows);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => !("notes" in r)), "the detail pane fetches the notes");
  }
  asked.length = 0;
  const done = buildView(spy, window, { tab: "done" }, new Date(2026, 10, 12, 9, 30));
  assert.equal(finishedReads().length, 1, "only the Done tab reads the finished tasks");
  assert.deepEqual(done.groups[0]?.rows.map((r) => r.title), ["Find the warranty", "Pay the water bill"]);
});

test("your own tasks stay on the Tasks tab, with their counts, however many waiting tasks runs nobody watched add (security review, W-4)", (t) => {
  const { store, clock } = scratchStore(t);
  const dentist = store.addTask(window, { title: "Call the dentist", due: "2026-11-12" }).id;
  // Fifty hand-offs nobody watched, each adding twenty tasks: a thousand in all, so a cap on one run doesn't hide the window's part.
  const inboxes: number[] = [];
  for (let run = 1; run <= 50; run++) {
    const inbox = store.addTask(window, { title: `Sort inbox ${run}` }).id;
    inboxes.push(inbox);
    store.handOff(window, inbox, "claude");
    const { session } = store.startSession(HANDOFF_STARTER, inbox, "claude", { handoff: true });
    for (let n = 1; n <= 20; n++) store.addTask(asSession(session), { title: `Planted ${run}.${n}` });
  }

  const tasks = buildView(store, window, TASKS, clock());
  const shown = tasks.groups.flatMap((g) => g.rows.map((r) => r.id));
  assert.ok(shown.includes(dentist), `your own task is on the Tasks tab (it shows ${shown.length} tasks)`);
  assert.deepEqual(inboxes.filter((id) => !shown.includes(id)), [], "and every task you handed off");
  assert.deepEqual(tasks.whoseCounts, { mine: 1, agents: 50, all: 51 });
  assert.equal(tasks.more, false);
  assert.equal(tasks.reviewCount, 1000);
  const review = buildView(store, window, { tab: "review" }, clock());
  assert.equal(review.groups.find((g) => g.key === "waiting")?.rows.length, 1000, "Review has the waiting ones");
});

test("with Show deferred on, the counts on Mine, Agents and All take in the deferred tasks shown; off, they leave them out (Batch 13, L-12)", (t) => {
  const { store, clock } = scratchStore(t);
  const [today, tomorrow] = ["2026-11-12", "2026-11-13"];
  store.addTask(window, { title: "Call the dentist", due: today });
  store.addTask(window, { title: "Water the ferns", due: today, deferUntil: tomorrow });
  store.addTask(window, { title: "Ask Writer for the intro", due: today, deferUntil: tomorrow, who: "writer" });
  store.addTask(window, { title: "Draft the newsletter", who: "writer" });
  // A run nobody watched adds a deferred task: it waits for your OK in Review
  // and is in no count here, with Show deferred on or off (W-4).
  const inbox = store.addTask(window, { title: "Sort the inbox" }).id;
  store.handOff(window, inbox, "claude");
  const { session } = store.startSession(HANDOFF_STARTER, inbox, "claude", { handoff: true });
  store.addTask(asSession(session), { title: "Planted, back tomorrow", due: today, deferUntil: tomorrow });

  for (const showDeferred of [false, true]) {
    const counts = buildView(store, window, { tab: "tasks", whose: "all", showDeferred }, clock()).whoseCounts;
    for (const whose of ["mine", "agents", "all"] as const) {
      const groups = buildView(store, window, { tab: "tasks", whose, showDeferred }, clock()).groups;
      const rows = groups.flatMap((g) => g.rows);
      assert.equal(counts[whose], rows.length, `${whose}, Show deferred ${showDeferred ? "on" : "off"}: the count is the tasks shown (${rows.map((r) => r.title).join(", ")})`);
      assert.ok(!rows.some((r) => r.title.startsWith("Planted")), "the waiting task is not on the Tasks tab");
    }
    assert.deepEqual(counts, showDeferred ? { mine: 2, agents: 3, all: 5 } : { mine: 1, agents: 2, all: 3 });
  }
  assert.equal(buildView(store, window, TASKS, clock()).reviewCount, 1, "the waiting task is in Review");
});

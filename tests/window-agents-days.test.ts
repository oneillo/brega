// A task an agent finished leaves Review by itself 14 days after it was
// finished, if you haven't looked (spec, "Review"; roadmap T5), and stays in
// Done. Nothing has to change on the task for it to leave.
import test from "node:test";
import assert from "node:assert/strict";
import { buildView } from "../src/main/views.ts";
import { openStore, REVIEW_DAYS, today } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { scratchStore } from "./helpers/store-setup.ts";
import { OWN, readFinished, YOU } from "./window-agents-helpers.ts";
import { firstDrawn, readScreen, waitForScreen } from "./window-lists-screen.ts";

/** This time of day, `n` days ago on the Mac's calendar. */
function daysAgo(n: number): Date {
  const then = new Date();
  then.setDate(then.getDate() - n);
  return then;
}

test("the window: finished 13 days ago is still in Review; finished 14 days ago has left it and is in Done", async (t) => {
  assert.equal(REVIEW_DAYS, 14);
  const ids: number[] = [];
  const { page } = await launchApp(t, {
    prepare: (store) => {
      // The agent finished each on its day: a store with that day's clock, on the same file.
      for (const [title, n] of [["Finished 14 days ago", 14], ["Finished 13 days ago", 13]] as const) {
        const then = openStore(store.file, { now: () => daysAgo(n) });
        try {
          const id = then.addTask(YOU, { title }).id;
          then.finishTask(OWN, id, "Did it.");
          ids.push(id);
        } finally {
          then.close();
        }
      }
    },
  });
  await firstDrawn(page);
  assert.equal((await readScreen(page)).reviewCount, 1);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  assert.deepEqual((await readFinished(page)).rows.map((r) => r.title), ["Finished 13 days ago"]);

  // In Done, each under its own day, more than a week ago, so closed until clicked (Batch 12, item 5).
  await page.click(".tab[data-tab='done']");
  const [thirteen, fourteen] = [`done:${today(daysAgo(13))}`, `done:${today(daysAgo(14))}`];
  const done = await waitForScreen(page, (s) => s.tab === "done" && s.groups.length === 2, "Done");
  assert.deepEqual(done.groups.map((g) => [g.key, g.count, g.open]), [[thirteen, 1, false], [fourteen, 1, false]]);
  await page.click(`.group[data-group='${thirteen}'] .group-heading`);
  await page.click(`.group[data-group='${fourteen}'] .group-heading`);
  const opened = await waitForScreen(page, (s) => s.groups.every((g) => g.open), "both days opened");
  assert.deepEqual(opened.groups.flatMap((g) => g.rows.map((r) => r.title)), ["Finished 13 days ago", "Finished 14 days ago"]);
});

test("the same task, as the days pass: in Review through day 13, gone on day 14 with nothing changed, and in Done throughout", (t) => {
  const { store, clock } = scratchStore(t);
  clock.set(new Date(2026, 10, 12, 18, 30));
  const id = store.addTask(YOU, { title: "Sort the receipts" }).id;
  store.finishTask(OWN, id, "Sorted by month.");
  const kept = JSON.stringify(store.getTask(YOU, id));

  const on = (day: number) => {
    const now = new Date(2026, 10, 12 + day, 9, 0);
    const review = buildView(store, YOU, { tab: "review" }, now);
    const done = buildView(store, YOU, { tab: "done" }, now);
    return {
      inReview: review.groups.find((g) => g.key === "finished")!.rows.some((r) => r.id === id),
      count: review.reviewCount,
      inDone: done.groups[0]!.rows.some((r) => r.id === id),
    };
  };
  assert.deepEqual(on(0), { inReview: true, count: 1, inDone: true });
  assert.deepEqual(on(13), { inReview: true, count: 1, inDone: true });
  assert.deepEqual(on(14), { inReview: false, count: 0, inDone: true });
  assert.deepEqual(on(30), { inReview: false, count: 0, inDone: true });
  assert.equal(JSON.stringify(store.getTask(YOU, id)), kept, "it left without any change to the task");
});

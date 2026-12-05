// Batch 10 (builder W), F-2, which changes how the person works: Command-Z after
// Looks good or Clear all puts those tasks back in Review as they were. Before,
// those two went past the window's list of changes, so Command-Z reached
// past them and took back an older change instead. Undo takes back the
// latest change it can and nothing else, and leaves a task that has changed
// since as it is. Putting a task back in Review is the window's alone, as
// clearing it is (tests/store-doors.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { reviewAnswer } from "../src/main/review.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { clearAllLooked, markLooked, markForReviewAgain } from "../src/store/review.ts";
import { StoreError, type Store } from "../src/store/index.ts";
import { MINUTE, scratchStore } from "./helpers/store-setup.ts";
import { launchApp } from "./helpers/window.ts";
import { inSession, OWN, readFinished, waitForFinished, YOU } from "./window-agents-helpers.ts";
import { chooseMenu, CLI, noticeSays, rowOf, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

/** Three tasks agents finished or dropped, and one of the person's own for today. */
function prepare(store: Store) {
  const plants = store.addTask(CLI, { title: "Water the plants", due: TODAY }).id;
  const warranty = store.addTask(YOU, { title: "Find the warranty" }).id;
  store.finishTask(OWN, warranty, "Found it in the receipts folder.");
  const post = store.addTask(YOU, { title: "Draft the post" }).id;
  const { session } = store.startSession(YOU, post, "writer");
  store.finishTask(inSession(session), post, "Wrote the first draft.");
  const desks = store.addTask(YOU, { title: "Compare desks" }).id;
  store.dropTask(OWN, desks);
  return { plants, warranty, post, desks };
}

test("Command-Z after Looks good or Clear all puts them back in Review as they were, and reaches no further", async (t) => {
  let ids = { plants: 0, warranty: 0, post: 0, desks: 0 };
  const { app, page, store } = await launchApp(t, { prepare: (s) => void (ids = prepare(s)) });
  await firstDrawn(page);
  const marked = () => [ids.warranty, ids.post, ids.desks].map((id) => store.getTask(CLI, id).toReview);

  // An older change of the person's: the plants, done.
  await rowOf(page, ids.plants).locator(".row-done").click();
  await storeHas(store, ids.plants, (x) => x.status === "done", "the plants done");

  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  const drawn = (await readFinished(page)).rows.map((r) => r.title);
  assert.deepEqual(drawn, ["Compare desks", "Draft the post", "Find the warranty"]);

  // Looks good, then Command-Z: back in Review, and the plants stay done.
  await page.click(`.row[data-task-id='${ids.post}'] .row-looks-good`);
  await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.post), "Draft the post to leave Review");
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid clearing "Draft the post". It is back in Review.');
  await waitForFinished(page, (rows) => rows.map((r) => r.title).join() === drawn.join(), "Draft the post back in Review, where it was");
  assert.deepEqual(marked(), [true, true, true]);
  assert.equal(store.getTask(CLI, ids.plants).status, "done", "undo didn't reach past Looks good");

  // Clear all, then Command-Z: all of them back, as they were.
  await page.click(".review-clear-all");
  await waitForFinished(page, (rows) => rows.length === 0, "Review to empty");
  assert.deepEqual(marked(), [false, false, false]);
  await chooseMenu(app, "undo");
  await noticeSays(page, "Undid clearing 3 tasks. They are back in Review.");
  await waitForFinished(page, (rows) => rows.map((r) => r.title).join() === drawn.join(), "all three back in Review, as they were");
  assert.deepEqual(marked(), [true, true, true]);
  assert.equal(store.getTask(CLI, ids.plants).status, "done", "undo didn't reach past Clear all");

  // Only now does Command-Z reach the plants, and then there is nothing left.
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid marking "Water the plants" done.');
  await storeHas(store, ids.plants, (x) => x.status === "open", "the plants open again");
  await chooseMenu(app, "undo");
  await noticeSays(page, "Nothing to undo.");
  assert.deepEqual(marked(), [true, true, true], "Review as it was");
});

test("a task that changed after Looks good stays out of Review on Command-Z, and the notice says why", async (t) => {
  let ids = { plants: 0, warranty: 0, post: 0, desks: 0 };
  const { app, page, store } = await launchApp(t, { prepare: (s) => void (ids = prepare(s)) });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await page.click(`.row[data-task-id='${ids.warranty}'] .row-looks-good`);
  await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.warranty), "the warranty to leave Review");
  // Reopened from the command line meanwhile: it is the person's again, and open.
  store.restoreTask(CLI, ids.warranty);
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Nothing to undo: "Find the warranty" has changed since.');
  const task = store.getTask(CLI, ids.warranty);
  assert.deepEqual([task.status, task.toReview], ["open", false]);
});

test("putting tasks back in Review is the window's alone, and only for tasks as the window left them", (t) => {
  const { store, clock } = scratchStore(t);
  const ids = prepare(store);
  const cleared = markLooked(store, YOU, ids.post);
  const mark = { id: ids.post, updatedAt: cleared.updatedAt };
  for (const actor of [CLI, OWN]) {
    assert.throws(() => markForReviewAgain(store, actor, [mark]), (e: unknown) => e instanceof StoreError && e.code === "not_allowed");
  }
  assert.equal(store.getTask(CLI, ids.post).toReview, false, "not put back by anyone but the window");
  // Changed since (a line on its trail): left as it is. As left: put back.
  clearAllLooked(store, YOU);
  const before = [ids.warranty, ids.desks].map((id) => ({ id, updatedAt: store.getTask(CLI, id).updatedAt }));
  clock.advance(MINUTE);
  store.addTrailLine(OWN, ids.desks, "One more thought.");
  assert.deepEqual(markForReviewAgain(store, YOU, [...before, mark]).map((x) => x.id), [ids.warranty, ids.post]);
  assert.deepEqual([ids.warranty, ids.post, ids.desks].map((id) => store.getTask(CLI, id).toReview), [true, true, false]);
  // Never on a task that is open, nor twice.
  assert.deepEqual(markForReviewAgain(store, YOU, [{ id: ids.plants, updatedAt: store.getTask(CLI, ids.plants).updatedAt }, mark]), []);
  assert.equal(store.getTask(CLI, ids.plants).toReview, false);
});

test("Review's answers give back what they cleared, and take back only what they gave", (t) => {
  const { store } = scratchStore(t);
  const ids = prepare(store);
  const one = reviewAnswer(store, { op: "looks-good", id: ids.post });
  assert.ok(one.ok);
  assert.deepEqual(one.looked, [{ id: ids.post, updatedAt: store.getTask(CLI, ids.post).updatedAt }]);
  const all = reviewAnswer(store, { op: "clear-all", ids: [ids.warranty, ids.desks] });
  assert.ok(all.ok);
  assert.deepEqual(all.looked?.map((m) => m.id).sort(), [ids.warranty, ids.desks].sort());
  const back = reviewAnswer(store, { op: "back-to-review", looked: [...one.looked!, ...all.looked!] });
  assert.ok(back.ok);
  assert.deepEqual(back.looked?.map((m) => m.id).sort(), [ids.warranty, ids.post, ids.desks].sort(), "what was put back, for the notice");
  assert.deepEqual([ids.warranty, ids.post, ids.desks].map((id) => store.getTask(CLI, id).toReview), [true, true, true]);
  for (const bad of [
    { op: "back-to-review", looked: [{ id: ids.post }] },
    { op: "back-to-review", looked: [{ id: "T-2", updatedAt: "x" }] },
    { op: "back-to-review", looked: "all" },
    { op: "back-to-review", looked: [], also: 1 },
  ]) {
    assert.deepEqual(reviewAnswer(store, bad), { ok: false, code: "invalid", message: "That isn't something Review does." }, JSON.stringify(bad));
  }
});

test("Help says Command-Z brings back what Looks good and Clear all cleared", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "");
  assert.ok(text.includes("Looks good clears one, Clear all clears them all (Command-Z brings them back), and Reopen puts one back on your list."));
});

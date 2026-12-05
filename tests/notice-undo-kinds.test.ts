// Batch 12, item 3, a change to how the person works: a notice about a change
// Command-Z would take back has an Undo button, and pressing it does what
// Command-Z does. Each kind of change the window makes and says in a notice:
// quick add, a tick, Mark done, Drop, Bring back, a defer with T, a change
// of Who, a drag onto another day, and in Review, Looks good, Clear all,
// Reopen and Dismiss. After it, the notice says what was undone, with no
// button of its own. The real app, hidden, on a throwaway folder, with the
// test agents.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { undoButton, saysWithUndo, hasUndo } from "./notice-undo-helpers.ts";
import { openReview, unwatchedRun } from "./security-window-helpers.ts";
import { inSession, OWN, readFinished, waitForFinished, YOU } from "./window-agents-helpers.ts";
import { CLI, openTask, rowOf, storeHas, TODAY, TOMORROW } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

/** Press the notice's Undo, then wait for what it says after. It has no Undo of its own: an undo isn't taken back by Undo. */
async function pressUndo(page: Page, said: string | RegExp): Promise<void> {
  await undoButton(page).click();
  assert.equal(await saysWithUndo(page, said), false, `no Undo on "${String(said)}"`);
}

/** Drag a task's row onto a group, as the page gets a drag from the mouse (as tests/window-edit-drag.test.ts does). */
function dragOnto(page: Page, id: number, group: string): Promise<boolean> {
  return page.evaluate(
    ({ id, group }) => {
      const source = document.querySelector(`.row[data-task-id="${id}"]`)!;
      const to = document.querySelector(`.group[data-group="${group}"]`)!;
      const data = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data }));
      const box = to.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 10, clientY: box.top + 1 };
      const over = new DragEvent("dragover", at);
      to.dispatchEvent(over);
      if (over.defaultPrevented) to.dispatchEvent(new DragEvent("drop", at));
      source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
      return over.defaultPrevented;
    },
    { id, group },
  );
}

test("Undo on the notice takes back an add, a tick, Mark done, Drop, Bring back, a defer, a change of Who and a drag, each as Command-Z does", async (t) => {
  const ids = { lawn: 0, bank: 0, later: 0 };
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => {
      ids.lawn = s.addTask(CLI, { title: "Mow the lawn", due: TODAY }).id;
      ids.bank = s.addTask(CLI, { title: "Call the bank", due: TODAY }).id;
      ids.later = s.addTask(CLI, { title: "Book the dentist", due: TOMORROW }).id;
    },
  });
  await firstDrawn(page);

  // Quick add.
  await page.locator(".quick-add-input").fill("Buy stamps");
  await page.locator(".quick-add-input").press("Enter");
  assert.ok(await saysWithUndo(page, /^Added "Buy stamps"/), "Undo on Added");
  const stamps = store.listTasks(CLI).find((x) => x.title === "Buy stamps")!.id;
  await pressUndo(page, 'Undid adding "Buy stamps".');
  await storeHas(store, stamps, (x) => x.status === "dropped", "the add taken back");

  // A tick in the done box.
  await rowOf(page, ids.bank).locator(".row-done").click();
  assert.ok(await saysWithUndo(page, 'Marked "Call the bank" done.'), "Undo on a tick's notice");
  await storeHas(store, ids.bank, (x) => x.status === "done", "ticked");
  await pressUndo(page, 'Undid marking "Call the bank" done.');
  await storeHas(store, ids.bank, (x) => x.status === "open", "the tick taken back");

  // Mark done, Drop and Bring back, in the open task's row of actions.
  await openTask(page, ids.lawn);
  const actions = page.locator("#detail .task-actions");
  await actions.getByRole("button", { name: "Mark done" }).click();
  assert.ok(await saysWithUndo(page, 'Marked "Mow the lawn" done.'));
  await pressUndo(page, 'Undid marking "Mow the lawn" done.');
  await storeHas(store, ids.lawn, (x) => x.status === "open", "Mark done taken back");

  await actions.getByRole("button", { name: "Drop" }).click();
  assert.ok(await saysWithUndo(page, 'Dropped "Mow the lawn". It is in Done, where you can bring it back.'));
  await pressUndo(page, 'Undid dropping "Mow the lawn".');
  await storeHas(store, ids.lawn, (x) => x.status === "open", "Drop taken back");

  await actions.getByRole("button", { name: "Drop" }).click();
  await storeHas(store, ids.lawn, (x) => x.status === "dropped", "dropped again");
  await actions.getByRole("button", { name: "Bring back" }).click();
  assert.ok(await saysWithUndo(page, 'Brought back "Mow the lawn".'));
  await pressUndo(page, 'Undid bringing back "Mow the lawn".');
  await storeHas(store, ids.lawn, (x) => x.status === "dropped", "Bring back taken back");
  await actions.getByRole("button", { name: "Bring back" }).click();
  await storeHas(store, ids.lawn, (x) => x.status === "open", "brought back again");

  // A defer with T, the keys on the open task.
  await rowOf(page, ids.lawn).focus();
  await page.keyboard.press("t");
  assert.ok(await saysWithUndo(page, 'Deferred "Mow the lawn" until tomorrow.'));
  await pressUndo(page, 'Undid deferring "Mow the lawn".');
  await storeHas(store, ids.lawn, (x) => x.deferUntil === null, "the defer taken back");

  // A change of Who, said by the details.
  await page.locator("#detail-fields").getByLabel("Who", { exact: true }).selectOption({ label: "Writer" });
  assert.ok(await saysWithUndo(page, /^"Mow the lawn" is now under Agents\./));
  await pressUndo(page, 'Undid the change to "Mow the lawn".');
  await storeHas(store, ids.lawn, (x) => x.who === null, "Who taken back");

  // A drag onto Tomorrow, said by the rows.
  assert.equal(await dragOnto(page, ids.bank, "tomorrow"), true, "the window takes it there");
  assert.ok(await saysWithUndo(page, '"Call the bank" is now due tomorrow.'));
  await pressUndo(page, 'Undid moving "Call the bank".');
  await storeHas(store, ids.bank, (x) => x.due === TODAY, "the drag taken back");
  assert.equal(store.getTask(CLI, ids.later).due, TOMORROW, "nothing else moved");
});

test("in Review, Undo on the notice puts back what Looks good, Clear all, Reopen and Dismiss did", async (t) => {
  const ids = { warranty: 0, post: 0, receipts: 0 };
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      ids.warranty = s.addTask(YOU, { title: "Find the warranty" }).id;
      s.finishTask(OWN, ids.warranty, "Found it in the receipts folder.");
      ids.post = s.addTask(YOU, { title: "Draft the post" }).id;
      const { session } = s.startSession(YOU, ids.post, "writer");
      s.finishTask(inSession(session), ids.post, "Wrote the first draft.");
      ids.receipts = s.addTask(unwatchedRun(s).run, { title: "Sort the receipts" }).id;
    },
  });
  await firstDrawn(page);
  await openReview(page);
  const inReview = () => [ids.warranty, ids.post].map((id) => store.getTask(CLI, id).toReview);

  // Looks good.
  await page.click(`.row[data-task-id='${ids.post}'] .row-looks-good`);
  assert.ok(await saysWithUndo(page, 'Cleared "Draft the post". It is still in Done.'));
  await pressUndo(page, 'Undid clearing "Draft the post". It is back in Review.');
  await waitForFinished(page, (rows) => rows.length === 2, "both back in Review");

  // Clear all.
  await page.click(".review-clear-all");
  assert.ok(await saysWithUndo(page, "Cleared 2 tasks. They are still in Done."));
  assert.deepEqual(inReview(), [false, false]);
  await pressUndo(page, "Undid clearing 2 tasks. They are back in Review.");
  assert.deepEqual(inReview(), [true, true]);

  // Reopen.
  await waitForFinished(page, (rows) => rows.length === 2, "both drawn again");
  await page.click(`.row[data-task-id='${ids.warranty}'] .row-reopen`);
  assert.ok(await saysWithUndo(page, 'Reopened "Find the warranty". It is back on your list.'));
  await storeHas(store, ids.warranty, (x) => x.status === "open", "reopened");
  await pressUndo(page, 'Undid reopening "Find the warranty".');
  await storeHas(store, ids.warranty, (x) => x.status === "done", "done again");

  // Dismiss, on a task waiting for the person's OK.
  await page.click(`.row[data-task-id='${ids.receipts}'] .row-dismiss`);
  assert.ok(await saysWithUndo(page, 'Dismissed "Sort the receipts". It is in Done, where you can bring it back.'));
  await pressUndo(page, 'Undid dismissing "Sort the receipts".');
  await storeHas(store, ids.receipts, (x) => x.status === "open" && x.waitingForOk, "back, still waiting for the person's OK");
  assert.equal((await readFinished(page)).rows.length >= 1, true);
  assert.equal(await hasUndo(page), false);
});

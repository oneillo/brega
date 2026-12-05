// Batch 12, item 3: where the notice has no Undo button. None where the
// notice says a change can't be undone (Approve, a Start), none on a
// failure, none on a notice that isn't about a change (a key on a task
// waiting for your OK, "Nothing to undo", the tasks file busy), and none
// once a newer change is sent: the button would take back something other
// than its notice says. A notice that waited for the busy file gets its
// button when the change is made. The real app, hidden, on a throwaway
// folder, with stand-ins for rex and claude.
import test from "node:test";
import assert from "node:assert/strict";
import { approvedNoUndo } from "../src/renderer/edit/notices.ts";
import { WAITING_FOR_FILE } from "../src/window/words.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { hasUndo, holdFile, pause, saysWithUndo } from "./notice-undo-helpers.ts";
import { openReview, unwatchedRun } from "./security-window-helpers.ts";
import { chooseMenu, CLI, notice, openTask, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("no Undo on Approve, a Start, a failure, a key on a task waiting for your OK, or Nothing to undo; and none left once a newer change is sent", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const ids = { trip: 0, intro: 0, receipts: 0, bank: 0 };
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      ids.trip = s.addTask(CLI, { title: "Plan the trip", due: TODAY }).id;
      ids.intro = s.addTask(CLI, { title: "Draft the blog intro", due: TODAY, suggestedAgent: "trainer" }).id;
      ids.receipts = s.addTask(unwatchedRun(s).run, { title: "Sort the receipts" }).id;
      ids.bank = s.addTask(CLI, { title: "Call the bank", due: TODAY }).id;
    },
  });
  await firstDrawn(page);
  const undo = () => chooseMenu(app, "undo");

  // A change with no notice of its own (a new title), then a notice that isn't about it: a key on a task waiting for the person's OK.
  await openTask(page, ids.trip);
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Plan the Lisbon trip");
  await title.press("Enter");
  await storeHas(store, ids.trip, (x) => x.title === "Plan the Lisbon trip", "the rename");
  await title.blur();
  await openReview(page);
  await openTask(page, ids.receipts);
  await page.keyboard.press("t");
  assert.equal(await saysWithUndo(page, '"Sort the receipts" waits for your OK. Approve it first.'), false, "a notice that isn't about a change");

  // Approve, and Command-Z right after it.
  await page.click("#detail .waiting-approve");
  assert.equal(await saysWithUndo(page, /^Approved "Sort the receipts"/), false, "Approve can't be undone");
  await undo();
  assert.equal(await saysWithUndo(page, approvedNoUndo("Sort the receipts")), false);

  // A failure: the store refuses a title too long.
  await page.click(".tab[data-tab='tasks']");
  await openTask(page, ids.trip);
  await title.fill("x".repeat(501));
  await title.press("Tab");
  assert.equal(await saysWithUndo(page, /at most 500 characters/), false, "none on a failure");
  assert.equal(await page.locator("#notice .notice-close").count(), 1, "it has its Close");
  await title.fill("Plan the Lisbon trip");
  await title.blur();

  // A Start.
  await openTask(page, ids.intro);
  await page.click("#detail-start .start-button");
  await eventually(() => store.sessions(CLI, { taskId: ids.intro }).length === 1, 10_000, "the session");
  assert.equal(await saysWithUndo(page, 'Started Trainer on "Draft the blog intro" in Rex. It is now under Agents.'), false, "a Start can't be undone");

  // A change the person can take back, then a newer one with no notice: the button goes, the words stay.
  await openTask(page, ids.trip);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Mark done" }).click();
  assert.ok(await saysWithUndo(page, 'Marked "Plan the Lisbon trip" done.'), "Undo on Mark done");
  await openTask(page, ids.bank);
  const bank = page.locator("#detail-fields .edit-title");
  await bank.fill("Call the bank about the card");
  await bank.press("Enter");
  await storeHas(store, ids.bank, (x) => x.title === "Call the bank about the card", "the newer change");
  await eventually(async () => !(await hasUndo(page)), 5_000, "the Undo button to go");
  assert.equal(await notice(page), 'Marked "Plan the Lisbon trip" done.', "the words stay");
  // Command-Z takes back the newer one, as the button would no longer have said.
  await bank.blur();
  await undo();
  await storeHas(store, ids.bank, (x) => x.title === "Call the bank", "the newer change taken back");
  assert.equal(taskIn(store, ids.trip).status, "done", "Mark done stays");

  // Nothing left to take back: no Undo on saying so.
  await eventually(
    async () => {
      await undo();
      await pause(100);
      return (await notice(page)) === "Nothing to undo.";
    },
    10_000,
    "Nothing to undo",
  );
  assert.equal(await saysWithUndo(page, "Nothing to undo."), false);
});

test("while the tasks file is busy, the waiting notice has no Undo; the change's own notice has it once it is made", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Water the plants", due: TODAY }) });
  await openTask(page, 1);
  const held = holdFile(t, store.file);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Mark done" }).click();
  assert.equal(await saysWithUndo(page, WAITING_FOR_FILE), false, "none while it waits");
  await pause(300);
  held.release();
  assert.ok(await saysWithUndo(page, 'Marked "Water the plants" done.'), "Undo once it is made");
});

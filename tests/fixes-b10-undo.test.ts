// Batch 10's review, R-4: Approve, Start and an agent picked beside Start
// can't be undone. Command-Z right after one says so, instead of taking back
// an older change, and the next Command-Z goes on as before. The real app,
// hidden, on a throwaway folder, with stand-ins for rex and claude.
import test from "node:test";
import assert from "node:assert/strict";
import { approvedNoUndo, pickedNoUndo, startedNoUndo } from "../src/renderer/edit/notices.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { openReview, unwatchedRun } from "./security-window-helpers.ts";
import { chooseMenu, CLI, noticeSays, openTask, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

test("R-4: the words say which change can't be undone, by its title", () => {
  assert.equal(approvedNoUndo("Sort the receipts"), 'Approving "Sort the receipts" can\'t be undone.');
  assert.equal(startedNoUndo("Trainer", "Draft the blog intro"), 'Starting Trainer on "Draft the blog intro" can\'t be undone.');
  assert.equal(pickedNoUndo("Trainer", "Draft the blog intro"), 'Picking Trainer for "Draft the blog intro" can\'t be undone. To change it, pick another beside Start.');
});

test("R-4: Command-Z right after Approve, a pick beside Start, or Start says it can't be undone; the next Command-Z takes back the change before", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const ids = { mine: 0, intro: 0, waiting: 0 };
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      ids.mine = s.addTask(CLI, { title: "Plan the trip", due: TODAY }).id;
      ids.intro = s.addTask(CLI, { title: "Draft the blog intro", due: TODAY }).id;
      ids.waiting = s.addTask(unwatchedRun(s).run, { title: "Sort the receipts" }).id;
    },
  });
  const undo = () => chooseMenu(app, "undo");

  // A change undo can take back.
  await openTask(page, ids.mine);
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Plan the Lisbon trip");
  await title.press("Enter");
  await storeHas(store, ids.mine, (x) => x.title === "Plan the Lisbon trip", "the rename");
  await title.blur();

  // Approve, then Command-Z.
  await openReview(page);
  await openTask(page, ids.waiting);
  await page.click("#detail .waiting-approve");
  await storeHas(store, ids.waiting, (x) => !x.waitingForOk, "approved");
  await noticeSays(page, /^Approved "Sort the receipts"/);
  await undo();
  await noticeSays(page, approvedNoUndo("Sort the receipts"));
  assert.equal(taskIn(store, ids.mine).title, "Plan the Lisbon trip", "the rename stays");
  assert.equal(taskIn(store, ids.waiting).waitingForOk, false, "and it stays approved");

  // Another agent picked beside Start, then Command-Z (the keys gone from the list to pick from).
  await page.click(".tab[data-tab='tasks']");
  await openTask(page, ids.intro);
  await eventually(async () => (await page.locator("#detail-start .start-pick-list option").count()) > 1, 5_000, "the agents");
  await page.selectOption("#detail-start .start-pick-list", "trainer");
  await storeHas(store, ids.intro, (x) => x.suggestedAgent === "trainer", "the pick kept");
  await page.locator("#detail-start .start-pick-list").blur();
  await undo();
  await noticeSays(page, pickedNoUndo("Trainer", "Draft the blog intro"));
  assert.equal(taskIn(store, ids.mine).title, "Plan the Lisbon trip", "the rename stays");

  // Start, then Command-Z.
  await page.click("#detail-start .start-button");
  await eventually(() => store.sessions(CLI, { taskId: ids.intro }).length === 1, 10_000, "the session");
  await undo();
  await noticeSays(page, startedNoUndo("Trainer", "Draft the blog intro"));
  assert.equal(taskIn(store, ids.mine).title, "Plan the Lisbon trip", "the rename stays");

  // The next Command-Z goes on as before.
  await undo();
  await storeHas(store, ids.mine, (x) => x.title === "Plan the trip", "the rename taken back");
});

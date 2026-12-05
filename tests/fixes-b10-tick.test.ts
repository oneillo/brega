// Batch 10's review, R-1 and part of R-4: a tick in the done box marks the
// task done at once, so closing the window or quitting right after loses
// nothing; its row stays, ticked, for its moment. A second tick in that
// moment takes the finish back, as Command-Z would. Command-Z in that moment
// takes back the tick, not an older change. The real app, hidden, on a
// throwaway folder; it never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import type { Store } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, rowOf, rowShown, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** T-1 "Call the bank", T-2 "Order coffee beans", T-3 "Write the weekly update", all due today. */
const threeToday = (store: Store) => {
  for (const title of ["Call the bank", "Order coffee beans", "Write the weekly update"]) store.addTask(CLI, { title, due: TODAY });
};

/** What the main process does when the person closes the window or quits. */
async function closeOrQuit(app: ElectronApplication, how: "close" | "quit"): Promise<void> {
  await app
    .evaluate(({ app, BrowserWindow }, how) => {
      if (how === "quit") app.quit();
      else BrowserWindow.getAllWindows()[0]!.close();
    }, how)
    .catch(() => undefined); // A quit can end the app before it answers.
}

const top = (page: Page, id: number) => rowOf(page, id).evaluate((el) => el.getBoundingClientRect().top);

for (const how of ["close", "quit"] as const) {
  test(`R-1: a tick is kept when ${how === "close" ? "the window closes" : "the app quits"} right after it`, async (t) => {
    const { app, page, store } = await launchApp(t, { prepare: threeToday });
    await rowShown(page, 2);
    await rowOf(page, 2).locator(".row-done").click();
    await pause(100);
    await closeOrQuit(app, how);
    await storeHas(store, 2, (x) => x.status === "done", "the tick to be kept");
  });
}

test("R-1: the row shows its tick for its moment with nothing moving, a second tick takes the finish back, and Command-Z in the moment takes back the tick (R-4)", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);

  // Ticked: done in the store at once, while its row stays, ticked, and the row under it stays put.
  const below = await top(page, 1);
  await rowOf(page, 2).locator(".row-done").click();
  await storeHas(store, 2, (x) => x.status === "done", "T-2 done at once");
  await pause(150);
  assert.equal(await rowOf(page, 2).count(), 1, "its row is still there");
  assert.equal(await rowOf(page, 2).locator(".row-done").isChecked(), true, "still ticked");
  assert.equal(await top(page, 1), below, "the row under it hasn't moved");
  await eventually(async () => (await rowOf(page, 2).count()) === 0, 5_000, "its row to leave after its moment");

  // Ticked twice in the moment: the finish is taken back, and the trail keeps both.
  await rowOf(page, 3).locator(".row-done").click();
  await storeHas(store, 3, (x) => x.status === "done", "T-3 done");
  await rowOf(page, 3).locator(".row-done").click();
  await storeHas(store, 3, (x) => x.status === "open", "T-3 open again");
  await noticeSays(page, 'Undid marking "Write the weekly update" done.');
  await pause(700);
  assert.equal(await rowOf(page, 3).count(), 1, "its row is there");
  assert.equal(await rowOf(page, 3).locator(".row-done").isChecked(), false, "and its box empty");
  const lines = store.trail(CLI, 3).map((line) => line.text);
  assert.ok(lines.some((l) => /done/i.test(l)) && lines.some((l) => /back/i.test(l)), `the trail keeps both: ${lines.join(" | ")}`);

  // An older change, then a tick, then Command-Z in the tick's moment: the tick is taken back, the older change stays.
  await openTask(page, 1);
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Call the bank about the card");
  await title.press("Enter");
  await storeHas(store, 1, (x) => x.title === "Call the bank about the card", "the rename");
  await page.locator("#detail-fields .edit-title").blur();
  await rowOf(page, 3).locator(".row-done").click();
  await pause(100);
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid marking "Write the weekly update" done.');
  await storeHas(store, 3, (x) => x.status === "open", "the tick taken back");
  assert.equal(taskIn(store, 1).title, "Call the bank about the card", "the older change stays");
});

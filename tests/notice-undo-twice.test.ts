// Batch 12, item 3: the notice's Undo is Command-Z, through the same path,
// so pressing Undo and then Command-Z never takes back two things at once,
// nor one thing twice: Command-Z pressed while Undo's change is on its way
// does nothing, and the next one takes back the change before. After Undo,
// the notice says what was not put back: a hand-off that a change of Who,
// a finish or a drop called off stays off (make-better M-6), since the
// window can't hand a task off; Command-Z says the same. The real app,
// hidden, on a throwaway folder, with the test agents.
import test from "node:test";
import assert from "node:assert/strict";
import { handoffStillOff } from "../src/renderer/edit/notices.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { holdFile, pause, saysWithUndo, undoButton } from "./notice-undo-helpers.ts";
import { chooseMenu, CLI, noticeSays, openTask, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

test("M-6: the words say the hand-off is still off, and what to press", () => {
  assert.equal(handoffStillOff("Writer"), "Its hand-off is still off: Writer won't start on it by itself. Press Start, or ask an agent to hand it off.");
});

test("Undo, then Command-Z while it is on its way, takes back one change; the next Command-Z the one before; never one twice", async (t) => {
  const ids = { trip: 0, plants: 0 };
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      ids.trip = s.addTask(CLI, { title: "Plan the trip", due: TODAY }).id;
      ids.plants = s.addTask(CLI, { title: "Water the plants", due: TODAY }).id;
    },
  });
  const undo = () => chooseMenu(app, "undo");

  // Two changes: a new title, then Mark done.
  await openTask(page, ids.trip);
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Plan the Lisbon trip");
  await title.press("Enter");
  await storeHas(store, ids.trip, (x) => x.title === "Plan the Lisbon trip", "the rename");
  await title.blur();
  await openTask(page, ids.plants);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Mark done" }).click();
  assert.ok(await saysWithUndo(page, 'Marked "Water the plants" done.'));

  // The file is busy, so Undo's change waits; Command-Z is pressed meanwhile.
  const held = holdFile(t, store.file);
  await undoButton(page).click();
  assert.equal(await undoButton(page).count(), 0, "the button goes once pressed");
  await undo();
  await pause(300);
  held.release();
  await noticeSays(page, 'Undid marking "Water the plants" done.');
  await storeHas(store, ids.plants, (x) => x.status === "open", "Mark done taken back");
  await pause(500);
  assert.equal(taskIn(store, ids.trip).title, "Plan the Lisbon trip", "Command-Z on Undo's heels took back nothing more");

  // The next Command-Z takes back the change before, and then there is nothing: Mark done isn't taken back twice.
  await undo();
  await noticeSays(page, 'Undid the change to "Plan the trip".');
  await storeHas(store, ids.trip, (x) => x.title === "Plan the trip", "the rename taken back");
  await undo();
  await noticeSays(page, "Nothing to undo.");
  assert.equal(taskIn(store, ids.plants).status, "open");
  assert.deepEqual(
    store.trail(CLI, ids.plants).map((l) => l.kind),
    ["made", "done", "restored"],
    "one finish, one undo",
  );
});

test("M-6: after Undo of a change of Who, or Command-Z of a finish, on a task handed off for later, the notice says the hand-off is still off", async (t) => {
  const ids = { newsletter: 0, slides: 0 };
  const tomorrow = new Date(Date.now() + 86_400_000);
  const { app, page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => {
      ids.newsletter = s.addTask(CLI, { title: "Draft the newsletter", due: TODAY }).id;
      s.handOff(CLI, ids.newsletter, "writer", tomorrow);
      ids.slides = s.addTask(CLI, { title: "Make the slides", due: TODAY }).id;
      s.handOff(CLI, ids.slides, "writer", tomorrow);
    },
  });
  // All: the tasks stay in sight whoever has them.
  await page.click(".whose-switch [data-whose='all']");
  await openTask(page, ids.newsletter);

  // Who set to you calls the hand-off off. Undo puts Writer back, and says the hand-off isn't.
  await page.locator("#detail-fields").getByLabel("Who", { exact: true }).selectOption("");
  assert.ok(await saysWithUndo(page, '"Draft the newsletter" is now under Mine.'));
  await storeHas(store, ids.newsletter, (x) => x.who === null && x.handoffAt === null, "the hand-off called off");
  await undoButton(page).click();
  await noticeSays(page, `Undid the change to "Draft the newsletter". ${handoffStillOff("Writer")}`);
  const back = await storeHas(store, ids.newsletter, (x) => x.who === "writer", "Writer back on it");
  assert.equal(back.handoffAt, null, "and the hand-off still off, as the notice says");

  // Mark done calls it off too; Command-Z says the same.
  await openTask(page, ids.slides);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Mark done" }).click();
  await noticeSays(page, 'Marked "Make the slides" done.');
  await chooseMenu(app, "undo");
  await noticeSays(page, `Undid marking "Make the slides" done. ${handoffStillOff("Writer")}`);
  const open = await storeHas(store, ids.slides, (x) => x.status === "open", "open again");
  assert.deepEqual([open.who, open.handoffAt], ["writer", null]);

  // A change that called nothing off says nothing of a hand-off.
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Make the launch slides");
  await title.press("Enter");
  await storeHas(store, ids.slides, (x) => x.title === "Make the launch slides", "the rename");
  await title.blur();
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid the change to "Make the slides".');
  assert.ok(!(await page.locator("#notice").textContent())!.includes("hand-off"));
});

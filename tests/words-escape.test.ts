// Batch 10 (builder W), F-1, which changes how the person works: Escape in a task's
// title or notes keeps what the person typed, as leaving the box any other way does,
// and Command-Z takes it back. The task stays open. Help says so. Batch 12
// made the day boxes and Add a task do the same (tests/days-escape.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, storeHas, TODAY } from "./window-edit-helpers.ts";

test("Escape in the title or the notes keeps what the person typed, the task stays open, and Command-Z takes it back", async (t) => {
  let id = 0;
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => void (id = s.addTask(CLI, { title: "Water the plants", due: TODAY, notes: "The ones on the porch." }).id),
  });
  await openTask(page, id);
  const pane = page.locator("#detail-fields");
  const stillOpen = async (what: string) =>
    assert.equal(await page.locator(`#detail-fields .edit[data-task-id="${id}"]`).count(), 1, `the task is still open after Escape in ${what}`);

  // The title.
  const title = pane.getByLabel("Title", { exact: true });
  await title.click();
  await title.fill("Water the ferns");
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.title === "Water the ferns", "the title the person typed");
  assert.equal(await title.evaluate((el) => el === document.activeElement), false, "Escape left the title");
  assert.equal(await title.inputValue(), "Water the ferns", "the box shows what was kept");
  await stillOpen("the title");
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid the change to "Water the plants".');
  await storeHas(store, id, (x) => x.title === "Water the plants", "the title back as it was");

  // The notes.
  const notes = pane.getByLabel("Notes", { exact: true });
  await notes.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" And the fern.");
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.notes === "The ones on the porch. And the fern.", "the notes the person typed");
  assert.equal(await notes.evaluate((el) => el === document.activeElement), false, "Escape left the notes");
  await stillOpen("the notes");
  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.notes === "The ones on the porch.", "the notes back as they were");
  assert.equal(store.getTask(CLI, id).title, "Water the plants", "only the latest change was taken back");
});

test("Help says Escape saves each part, as leaving it does", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "");
  assert.ok(text.includes("Each part is saved when you leave it, press Return or press Escape."));
});

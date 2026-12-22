// Batch 40 read, finding on a tab's key pressed while the keys are on a
// button in a task's details: the task closes (it isn't in the new list) and
// the keys land on nothing, so no ring shows and Return does nothing. From a
// row, or from nowhere, the same key lands them on the new list's first row.
//
// The real window, hidden, on a throwaway data folder: it never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { today } from "../src/store/index.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("B40: Command-2 with the keys on Start, in a task's details, lands them on Review's list", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (s) => {
      const day = today(new Date());
      s.addTask(YOU, { title: "Call the bank", due: day });
      s.addTask(YOU, { title: "Write the update", due: day });
      const done = s.addTask(OWN, { title: "Summarise the reading notes" }).id;
      s.finishTask(OWN, done, "Wrote the summary.");
    },
  });
  await firstDrawn(page);
  await page.focus("#tabs [data-tab='tasks']");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#detail-fields .edit-notes");
  // Return on the open row goes into its details, onto Start.
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement?.classList.contains("start-button") === true || (document.activeElement?.closest("#detail") ?? null) !== null);
  await page.keyboard.press("Meta+2");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "review");
  await page.waitForTimeout(500);
  const keysOn = await page.evaluate(() => {
    const el = document.activeElement;
    return el === null || el === document.body ? "nothing" : `${el.tagName.toLowerCase()}.${String(el.className)}`;
  });
  assert.notEqual(keysOn, "nothing", "after Command-2 from a task's details, the keys are on something in the window");
});

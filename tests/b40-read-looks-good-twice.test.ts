// Batch 40 read, finding on Return pressed twice on Looks good in an opened
// task's details (Review, Finished by agents): the first Return clears the
// task and the keys land on Bring back, which takes Looks good's place, so
// the second Return brings the finished task back, open, onto your list. The
// spec's rule for these actions: pressed twice, they act once ("for half a
// second after one acts, both keys do nothing, as with a double click").
//
// The real window, hidden, on a throwaway data folder: it never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { today } from "../src/store/index.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("B40: Return twice on Looks good, in the details, clears the task once and leaves it done", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      id = s.addTask(OWN, { title: "Summarise the reading notes" }).id;
      s.finishTask(OWN, id, "Wrote the summary.");
    },
  });
  await firstDrawn(page);
  const inReview = () => store.listTasks(YOU, { status: ["done", "dropped"], order: "finished", review: today(new Date()), limit: 10 }).some((task) => task.id === id);
  await page.click("#tabs [data-tab='review']");
  await page.locator(`.row[data-task-id='${id}']`).waitFor({ state: "attached" });
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  const looksGood = page.locator("#detail button", { hasText: "Looks good" }).first();
  await looksGood.waitFor({ state: "visible" });
  assert.equal(inReview(), true, "before the keys, it waits in Review");
  await looksGood.focus();
  // Past the moment a button newly under the keys does nothing.
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  await page.keyboard.press("Enter");
  await eventually(() => !inReview(), 5_000, "the first Return clears it from Review");
  await page.waitForTimeout(500);
  assert.equal(store.getTask(YOU, id).status, "done", "after Return twice on Looks good, the task is still done, not brought back");
});

test("B40: Space twice on a row's Looks good clears that task and leaves the next finished task done", async (t) => {
  let first = 0;
  let second = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      second = s.addTask(OWN, { title: "File the receipts" }).id;
      s.finishTask(OWN, second, "Filed them.");
      first = s.addTask(OWN, { title: "Summarise the reading notes" }).id;
      s.finishTask(OWN, first, "Wrote the summary.");
    },
  });
  await firstDrawn(page);
  const inReview = (id: number) => store.listTasks(YOU, { status: ["done", "dropped"], order: "finished", review: today(new Date()), limit: 10 }).some((task) => task.id === id);
  await page.click("#tabs [data-tab='review']");
  const looksGood = page.locator(`.row[data-task-id='${first}'] .row-looks-good`);
  await looksGood.waitFor({ state: "attached" });
  await looksGood.focus();
  // Past the moment a button newly under the keys does nothing.
  await page.waitForTimeout(700);
  await page.keyboard.press(" ");
  await page.waitForTimeout(120);
  await page.keyboard.press(" ");
  await eventually(() => !inReview(first), 5_000, "the first Space clears it from Review");
  await page.waitForTimeout(800);
  assert.deepEqual(
    [store.getTask(YOU, first).status, store.getTask(YOU, second).status],
    ["done", "done"],
    "after Space twice on one row's Looks good, both finished tasks are still done: the second Space reopened no other task",
  );
});

test("B40: after Looks good on a row, Down then Return opens the next task at once: only the landing waits, not the arrows", async (t) => {
  let first = 0;
  let second = 0;
  let third = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      third = s.addTask(OWN, { title: "Book the dentist" }).id;
      s.finishTask(OWN, third, "Booked it.");
      second = s.addTask(OWN, { title: "File the receipts" }).id;
      s.finishTask(OWN, second, "Filed them.");
      first = s.addTask(OWN, { title: "Summarise the reading notes" }).id;
      s.finishTask(OWN, first, "Wrote the summary.");
    },
  });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  const looksGood = page.locator(`.row[data-task-id='${first}'] .row-looks-good`);
  await looksGood.waitFor({ state: "attached" });
  await looksGood.focus();
  // Past the moment a button newly under the keys does nothing.
  await page.waitForTimeout(700);
  await page.keyboard.press(" ");
  // The keys land on the row now in its place, and settle there.
  await page.waitForFunction((id) => (document.activeElement as HTMLElement | null)?.dataset.taskId === String(id), second);
  const landed = Date.now();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const pressed = Date.now() - landed;
  await page.waitForSelector(`.row[data-task-id='${third}'][aria-selected='true']`, { timeout: 2_000 });
  assert.ok(pressed < 400, `Down and Return came within the landing's pause (${pressed} ms), so the test shows they weren't held`);
  assert.deepEqual(
    [store.getTask(YOU, first).status, store.getTask(YOU, second).status, store.getTask(YOU, third).status],
    ["done", "done", "done"],
    "Return opened the task the arrow reached, and reopened none",
  );
});

// Repeating tasks in the window: setting each kind of repeat, Mark done
// making the next one and saying which it is, undo of that finish taking the
// next one back too (Batch 6; when someone touched it, window-undo-repeat's),
// and the quiet mark on a repeating row. The window
// stays hidden and works on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { weekdayOf } from "../src/days.ts";
import { addDays, STATUSES, WEEKDAYS } from "../src/store/index.ts";
import { shortDay } from "../src/store/repeat.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, rowOf, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

const DAILY = { every: "day", interval: 1, weekdays: null } as const;

test("the Repeat field sets every day, week (on chosen days), month and year, and every N of them", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Pay rent", due: TODAY }) });
  await openTask(page, 1);
  const pane = page.locator("#detail-fields");
  const repeat = pane.getByLabel("Repeat");

  await repeat.selectOption("month");
  await storeHas(store, 1, (x) => x.repeat?.every === "month", "every month");
  await pane.getByLabel("How many").fill("3");
  await pane.getByLabel("How many").press("Enter");
  const quarterly = await storeHas(store, 1, (x) => x.repeat?.interval === 3, "every 3 months");
  assert.deepEqual(quarterly.repeat, { every: "month", interval: 3, weekdays: null });
  assert.equal(await repeat.locator("option:checked").textContent(), "months", "the unit reads in the plural");

  await repeat.selectOption("year");
  const yearly = await storeHas(store, 1, (x) => x.repeat?.every === "year", "every 3 years");
  assert.deepEqual(yearly.repeat, { every: "year", interval: 3, weekdays: null });

  // The days show only for a week, which starts on the due day's weekday
  // (Batch 26, S-13; before, on no day): unticked, it is once a week. A day
  // ticked and unticked again is once a week.
  assert.equal(await pane.locator(".edit-repeat-days").isHidden(), true);
  await repeat.selectOption("week");
  const dueDay = WEEKDAYS[(weekdayOf(TODAY) + 6) % 7]!;
  await storeHas(store, 1, (x) => x.repeat?.every === "week" && x.repeat.weekdays?.join() === dueDay, "every 3 weeks, on the due day's weekday");
  assert.equal(await pane.locator(".edit-repeat-days").isVisible(), true);
  await pane.locator(`.edit-repeat-day[data-weekday="${dueDay}"]`).click();
  await storeHas(store, 1, (x) => x.repeat?.weekdays === null, "once a week");
  await pane.locator('.edit-repeat-day[data-weekday="sat"]').click();
  await storeHas(store, 1, (x) => x.repeat?.weekdays?.join() === "sat", "on Saturdays");
  await pane.locator('.edit-repeat-day[data-weekday="sat"]').click();
  const weekly = await storeHas(store, 1, (x) => x.repeat?.weekdays === null, "once a week again");
  assert.deepEqual(weekly.repeat, { every: "week", interval: 3, weekdays: null });

  await pane.getByLabel("How many").fill("1");
  await pane.getByLabel("How many").press("Enter");
  await repeat.selectOption("day");
  const daily = await storeHas(store, 1, (x) => x.repeat?.every === "day", "every day");
  assert.deepEqual(daily.repeat, DAILY);
});

test("Mark done makes the next one and says so; undo takes the next one back too and says so; done again makes it again", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => void s.addTask(CLI, { title: "Water the plants", due: TODAY, repeat: DAILY, suggestedAgent: "writer" }),
  });
  await openTask(page, 1);
  // The row has a quiet mark that it repeats, with its words on hover.
  const mark = rowOf(page, 1).locator(".row-repeat");
  assert.equal(await mark.getAttribute("title"), "Repeats every day");

  await page.locator("#detail .edit-finish").click();
  const tomorrow = addDays(TODAY, 1);
  const said = `Marked "Water the plants" done. The next one is due ${shortDay(tomorrow, TODAY)} (it repeats every day).`;
  await noticeSays(page, said);
  const next = await storeHas(store, 2, (x) => x.status === "open", "the next one");
  assert.deepEqual([next.title, next.due, next.suggestedAgent, next.origin.kind], ["Water the plants", tomorrow, "writer", "app"]);
  // It is in Tomorrow, a group that opens closed, with its count.
  await eventually(async () => (await page.locator('.group[data-group="tomorrow"] .group-count').textContent()) === "1", 5_000, "Tomorrow's count");

  // Undo brings T-1 back and takes the next one back too: it is dropped, so nothing is lost, and the notice says so (Batch 4's F5).
  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.status === "open", "the finish undone");
  await noticeSays(page, /^Undid marking "Water the plants" done\. Its next one was taken back too\.$/);
  assert.equal(taskIn(store, 2).status, "dropped");
  assert.equal(store.trail(CLI, 2).at(-1)!.text, "Taken back: the finish of T-1 that made it was undone.");
  await eventually(async () => (await page.locator('.group[data-group="tomorrow"] .group-count').textContent()) === "0", 5_000, "Tomorrow empty again");

  // Done again, with the row's box this time: the next one is made again, once.
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 1, (x) => x.status === "done", "done again");
  await noticeSays(page, `Marked "Water the plants" done. The next one is due ${shortDay(tomorrow, TODAY)} (it repeats every day).`);
  const again = await storeHas(store, 3, (x) => x.status === "open", "the next one, made again");
  assert.deepEqual([again.title, again.due], ["Water the plants", tomorrow]);
  assert.equal(store.listTasks(CLI, { status: [...STATUSES], deferred: true }).length, 3);
});

test("a task that doesn't repeat has no repeat mark, and Mark done says only that", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the bank", due: TODAY }) });
  await openTask(page, 1);
  assert.equal(await rowOf(page, 1).locator(".row-repeat").count(), 0);
  await page.locator("#detail .edit-finish").click();
  await noticeSays(page, /^Marked "Call the bank" done\.$/);
  assert.equal(store.listTasks(CLI, { status: [...STATUSES] }).length, 1);
});

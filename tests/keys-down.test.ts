// Down and Up stop on a closed group's heading and on the "N more" line, as
// well as on the rows, so Return opens them and every task can be reached
// by the arrows (Batch 11, G-8, a change to how the person works). With a task open,
// the open task follows the keys from row to row, and stays as it is on a
// heading or a "more" line. The menu's Next Task and Previous Task still go
// from task to task. The window stays hidden, on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, TODAY } from "./window-edit-helpers.ts";

/** What has the keys: "row:3", "heading:tomorrow", "more:today", "fewer:today", "list", or the tag and class of anything else. */
const keys = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "nowhere";
    if (el.id === "view") return "list";
    const group = el.closest<HTMLElement>(".group")?.dataset.group;
    if (el.matches(".row[data-task-id]")) return `row:${el.dataset.taskId}`;
    if (el.matches(".group-heading")) return `heading:${group}`;
    if (el.matches(".group-more")) return `more:${group}`;
    if (el.matches(".group-fewer")) return `fewer:${group}`;
    return `${el.tagName.toLowerCase()}.${el.className}`;
  });
const keysTo = (page: Page, want: string) => eventually(async () => (await keys(page)) === want, 5_000, `the keys on ${want}`).catch(async () => assert.fail(`the keys on ${await keys(page)}, not ${want}`));
/** The task open in the pane, or null. */
const openId = (page: Page) => page.evaluate(() => (document.getElementById("detail")!.hidden ? null : Number(document.querySelector<HTMLElement>("#detail-fields .edit")?.dataset.taskId ?? -1)));
const isOpen = (page: Page, id: number | null) => eventually(async () => (await openId(page)) === id, 5_000, `task ${id} open`);

test("G-8: Down and Up stop on a closed group's heading and on the more line; Return opens them; a task open stays open on them", async (t) => {
  const { app, page } = await launchApp(t, {
    prepare: (s) => {
      // Nine today: seven show, then "2 more". One tomorrow and one with no day: both groups closed.
      for (let i = 1; i <= 9; i++) s.addTask(CLI, { title: `Today ${i}`, due: TODAY });
      s.addTask(CLI, { title: "Tomorrow's", due: addDays(TODAY, 1) });
      s.addTask(CLI, { title: "Someday" });
    },
  });
  /** Today's rows, in the order they show. */
  const today = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#view .group[data-group="today"] .row')].map((row) => Number(row.dataset.taskId)));
  await eventually(async () => (await today()).length === 7, 5_000, "seven rows today");
  const shown = await today();
  const [first, sixth, seventh] = [shown[0]!, shown[5]!, shown[6]!];
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // Down from nowhere starts at the top, then row by row to the seventh.
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${first}`);
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${seventh}`);

  // With the seventh open: Down stops on "2 more", and it stays open; then on the closed headings.
  await page.keyboard.press("Enter");
  await isOpen(page, seventh);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "more:today");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "heading:tomorrow");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "heading:no_date");
  // At the end, it stays.
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "heading:no_date");
  assert.equal(await openId(page), seventh, "the open task stays open on the more line and the headings");
  // Up goes back the same way, and on a row the open task follows again.
  await page.keyboard.press("ArrowUp");
  await keysTo(page, "heading:tomorrow");
  await page.keyboard.press("ArrowUp");
  await keysTo(page, "more:today");
  await page.keyboard.press("ArrowUp");
  await keysTo(page, `row:${seventh}`);
  await page.keyboard.press("ArrowUp");
  await keysTo(page, `row:${sixth}`);
  await isOpen(page, sixth);

  // The menu's Next Task goes from task to task: never onto the more line or a heading.
  await chooseMenu(app, "next-task");
  await keysTo(page, `row:${seventh}`);
  await chooseMenu(app, "next-task");
  await keysTo(page, `row:${seventh}`);
  await page.keyboard.press("Escape");
  await isOpen(page, null);

  // Return on the more line shows the rest, and the keys go to the first task it had hidden.
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "more:today");
  await page.keyboard.press("Enter");
  await eventually(async () => (await today()).length === 9, 5_000, "all nine today");
  const all = await today();
  await keysTo(page, `row:${all[7]}`);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${all[8]}`);
  // "Show fewer" isn't a stop: Down goes past it, to the closed heading.
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "heading:tomorrow");
  // Return opens the group, the keys stay on its heading, and Down goes into it.
  await page.keyboard.press("Enter");
  await page.locator('#view .row[data-task-id="10"]').waitFor({ state: "attached" });
  await keysTo(page, "heading:tomorrow");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "row:10");
  // An open group's heading isn't a stop: Up goes past it, and past "Show fewer", to the last row of today.
  await page.keyboard.press("ArrowUp");
  await keysTo(page, `row:${all[8]}`);
  // Space opens the last group too.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "heading:no_date");
  await page.keyboard.press("Space");
  await page.locator('#view .row[data-task-id="11"]').waitFor({ state: "attached" });
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "row:11");
});

test("G-8: from an open task that left the list, Down and Up go on from where it was, stopping on a closed heading as well", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Call the bank", due: addDays(TODAY, -1) });
      s.addTask(CLI, { title: "Book the flights", due: TODAY });
      s.addTask(CLI, { title: "Tomorrow's", due: addDays(TODAY, 1) });
    },
  });
  await page.locator('#view .row[data-task-id="2"]').waitFor({ state: "attached" });
  // T-2, the last row shown, open with the keys on it; T defers it out of the list.
  await page.locator('#view .row[data-task-id="2"]').click();
  await isOpen(page, 2);
  await page.keyboard.press("t");
  await keysTo(page, "list");
  // Down: the closed heading now right after where it was. The open task stays.
  await page.keyboard.press("ArrowDown");
  await keysTo(page, "heading:tomorrow");
  assert.equal(await openId(page), 2);

  // Again from a gap, Up: the row above.
  await page.keyboard.press("ArrowUp");
  await keysTo(page, "row:1");
  await isOpen(page, 1);
});

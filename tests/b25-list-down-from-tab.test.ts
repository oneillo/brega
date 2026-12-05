// Batch 25, F-20, a change to how the person works: Down Arrow on a tab takes the
// keys into that tab's list, in Review and Done as in Tasks: onto the open
// task's row, else where the keys were last in it, else its first row. Past
// the switch and Show deferred, which keep their own Tab stops. The window
// stays hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { OWN, unwatchedRun, YOU } from "./security-window-helpers.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, openTask, TODAY } from "./window-edit-helpers.ts";

/** The row the keys are on, or what has them. */
const keys = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const row = el?.closest<HTMLElement>(".row[data-task-id]");
    return row ? `row:${row.dataset.taskId}` : (el?.dataset.tab ? `tab:${el.dataset.tab}` : (el?.className ?? null));
  });
const keysOn = (page: Page, want: string, what: string) => eventually(async () => (await keys(page)) === want, 5_000, what).catch(async () => assert.equal(await keys(page), want, what));

test("Down Arrow on a tab goes into its list: Tasks, Review and Done", async (t) => {
  let first = 0;
  let second = 0;
  let waiting = 0;
  let done = 0;
  const { page } = await launchApp(t, {
    prepare: (s) => {
      first = s.addTask(CLI, { title: "Call the bank", due: TODAY }).id;
      second = s.addTask(CLI, { title: "Pay the rent", due: TODAY }).id;
      waiting = s.addTask(unwatchedRun(s).run, { title: "Renew both passports" }).id;
      const finished = s.addTask(YOU, { title: "List gift ideas" }).id;
      s.finishTask(OWN, finished, "Eight ideas.");
      done = s.addTask(YOU, { title: "Pay the electricity bill" }).id;
      s.finishTask(YOU, done);
    },
  });
  await page.locator(`.row[data-task-id="${first}"]`).waitFor({ state: "attached" });

  const firstDrawn = await page.evaluate(() => document.querySelector<HTMLElement>("#view .row[data-task-id]")!.dataset.taskId);
  await page.focus(".tab[data-tab='tasks']");
  await page.keyboard.press("ArrowDown");
  await keysOn(page, `row:${firstDrawn}`, "Tasks: its first row, past the switch");

  await page.focus(".tab[data-tab='tasks']");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await keysOn(page, `row:${waiting}`, "Review: its first row");

  await page.keyboard.press("Meta+Digit4");
  await page.focus(".tab[data-tab='done']");
  await page.keyboard.press("ArrowDown");
  await keysOn(page, `row:${done}`, "Done: its first row");

  // With a task open: onto its row.
  await page.keyboard.press("Meta+Digit1");
  const other = firstDrawn === String(first) ? second : first;
  await openTask(page, other);
  await page.focus(".tab[data-tab='tasks']");
  await page.keyboard.press("ArrowDown");
  await keysOn(page, `row:${other}`, "Tasks: the open task's row");
});

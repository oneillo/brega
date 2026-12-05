// Batch 11, G-10 (keys-only K-9; Batch 10's B-22 and N-35): the Task menu's
// items are greyed when they can't act. With nothing open and no row holding
// the keys, Start, Mark Done, Drop and the three Defers are greyed; Close
// Task is greyed with nothing open; and Start stays greyed on a row until
// its task is open (Command-R needs an open task, and still says so). The
// window tells the main process only when this changes. Read from the app's
// menu as other tests do: a hidden window can't show a native menu.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication } from "playwright-core";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, noticeSays, rowOf, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const ITEMS = ["open-task", "close-task", "next-task", "previous-task", "start", "mark-done", "drop", "defer-tomorrow", "defer-week", "defer-day"] as const;

/** Which of the Task menu's items can be chosen now. */
const enabled = (app: ElectronApplication) =>
  app.evaluate(({ Menu }, ids) => ids.filter((id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled), [...ITEMS]);

/** Wait until exactly these items can be chosen. */
async function onlyThese(app: ElectronApplication, want: readonly string[], what: string): Promise<void> {
  let last: string[] = [];
  try {
    await eventually(async () => JSON.stringify((last = await enabled(app))) === JSON.stringify(want), 5_000, what);
  } catch {
    assert.deepEqual(last, want, what);
  }
}

const MOVES = ["open-task", "next-task", "previous-task"];
const CHANGES = ["mark-done", "drop", "defer-tomorrow", "defer-week", "defer-day"];
/** In the menu's order. */
const inOrder = (ids: string[]) => ITEMS.filter((id) => ids.includes(id));

test("the Task menu greys what can't act: nothing open and no row holding the keys, Close Task with nothing open, and Start until a task is open", async (t) => {
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(CLI, { title: "Call the plumber", due: TODAY });
      store.addTask(CLI, { title: "Pay the rent", due: TODAY });
    },
  });
  await firstDrawn(page);

  // Nothing open, the keys nowhere: only moving in the list.
  await onlyThese(app, MOVES, "only the moves, at first");

  // The keys on a row: what changes a task acts on it. Start and Close Task wait for an open task.
  await page.keyboard.press("ArrowDown");
  await onlyThese(app, inOrder([...MOVES, ...CHANGES]), "a row holds the keys");
  // Command-R still needs the task open, and says so.
  await page.keyboard.press("Meta+r");
  await noticeSays(page, "Open a task first.");

  // Open: everything.
  await page.keyboard.press("Enter");
  await page.locator("#detail-fields .edit").waitFor({ state: "attached", timeout: 5_000 });
  await onlyThese(app, [...ITEMS], "a task open");

  // Closed again, the keys back on its row.
  await page.keyboard.press("Escape");
  await eventually(() => page.evaluate(() => document.querySelector("#detail-fields .edit") === null), 5_000, "the task to close");
  await onlyThese(app, inOrder([...MOVES, ...CHANGES]), "closed, its row holds the keys");

  // The keys in a box, nothing open: greyed again.
  await page.locator(".search-input").focus();
  await onlyThese(app, MOVES, "the keys in Search, nothing open");

  // A click on a row opens it: everything again.
  await rowOf(page, 2).locator(".row-title").click();
  await onlyThese(app, [...ITEMS], "a task opened by a click");
});

test("the window tells the menu only when what it can act on changes, not on every move", async (t) => {
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      for (const title of ["Call the plumber", "Pay the rent", "Book the vet"]) store.addTask(CLI, { title, due: TODAY });
    },
  });
  await firstDrawn(page);
  await page.keyboard.press("ArrowDown");
  await onlyThese(app, inOrder([...MOVES, ...CHANGES]), "a row holds the keys");
  // Count what the window tells the main process from here.
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as { told?: number };
    g.told = 0;
    ipcMain.prependListener("tasks:menu-state", () => void (g.told! += 1));
  });
  const told = () => app.evaluate(() => (globalThis as { told?: number }).told ?? -1);
  // From row to row: the menu stays as it is, so nothing is sent.
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp"]) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  assert.equal(await told(), 0, "nothing sent while the keys only move between rows");
  // Opening the task changes it: one message.
  await page.keyboard.press("Enter");
  await onlyThese(app, [...ITEMS], "a task open");
  assert.equal(await told(), 1, "one message for the change");
});

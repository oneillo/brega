// What the editing tests share: driving the hidden window the way you
// would (typing, clicking, the menu, the keys), and reading what it says.
// The window never shows and never takes the Mac's focus (helpers/window.ts).
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, today as todayOf, type Day, type Store, type Task } from "../src/store/index.ts";
import type { WindowCommand } from "../src/window/contract.ts";
import { eventually } from "./helpers/window.ts";
import { cli as CLI } from "./helpers/store-setup.ts";

/** The command line, to set things up in the test's own store as you. */
export { CLI };
/** How the window records you. */
export const IN_WINDOW = { kind: "you", via: "window", sessionId: null, agent: null, attended: null };

export const TODAY: Day = todayOf(new Date());
export const TOMORROW: Day = addDays(TODAY, 1);

/** A row in the window. */
export const rowOf = (page: Page, id: number) => page.locator(`.row[data-task-id="${id}"]`);

/** Wait until the window shows the task's row. */
export async function rowShown(page: Page, id: number): Promise<void> {
  await rowOf(page, id).waitFor({ state: "attached", timeout: 5_000 });
}

/** Open a task in the detail pane, by clicking its row, and wait for its parts. */
export async function openTask(page: Page, id: number): Promise<void> {
  await rowShown(page, id);
  await rowOf(page, id).click();
  await page.locator(`#detail-fields .edit[data-task-id="${id}"]`).waitFor({ state: "attached", timeout: 5_000 });
}

/** Find a task with search, wherever it is (another switch, Done), and open it. */
export async function findAndOpen(page: Page, words: string, id: number): Promise<void> {
  await page.locator(".search-input").fill(words);
  await page.locator(`.group[data-group="found"] .row[data-task-id="${id}"]`).waitFor({ state: "attached", timeout: 5_000 });
  await openTask(page, id);
}

/** The line at the bottom of the window. */
export const notice = (page: Page) => page.locator("#notice").textContent().then((t) => t ?? "");

/** Wait until the notice says something with `words`. */
export async function noticeSays(page: Page, words: string | RegExp): Promise<string> {
  const said = await eventually(
    async () => {
      const text = await notice(page);
      return (typeof words === "string" ? text.includes(words) : words.test(text)) ? text : null;
    },
    5_000,
    `the notice to say ${String(words)}`,
  );
  return said!;
}

/** Choose a menu item, as from the menu bar. */
export async function chooseMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    if (!item) throw new Error(`No menu item ${itemId}`);
    item.click();
  }, id);
}

/** Ask the window to do something, as the main process does. */
export async function command(app: ElectronApplication, what: WindowCommand): Promise<void> {
  await app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0]!.webContents.send("tasks:command", c), what);
}

/** The task as the store has it now. */
export const taskIn = (store: Store, id: number): Task => store.getTask(CLI, id);

/** Wait until the store's task passes `check`. A task not made yet is waited for too: a ticked box's finish, and the next one a repeat makes, goes in a moment after the tick (Batch 10, F-14). */
export async function storeHas(store: Store, id: number, check: (task: Task) => boolean, what = "the change"): Promise<Task> {
  const task = await eventually(() => {
    let now: Task;
    try {
      now = taskIn(store, id);
    } catch (error) {
      if ((error as { code?: string }).code === "not_found") return null;
      throw error;
    }
    return check(now) ? now : null;
  }, 5_000, what);
  return task!;
}

/** The trail's last line. */
export const lastLine = (store: Store, id: number) => store.trail(CLI, id).at(-1)!;

/** The element that has the keys, by its class. */
export const focused = (page: Page) => page.evaluate(() => document.activeElement?.className ?? "");

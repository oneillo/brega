// Quick add, the shortcut that opens it from any app, the menu bar, and
// search. In a test the shortcut's keys are never taken from macOS: a
// stand-in is pressed instead (src/main/shortcut.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { APP_NAME } from "../src/name.ts";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { KEYS_TAKEN } from "../src/renderer/edit/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, focused, IN_WINDOW, notice, noticeSays, storeHas, TODAY, TOMORROW } from "./window-edit-helpers.ts";

const hint = ".quick-add-hint";
// From src/main/shortcut.ts (it can't be loaded outside the app): the stand-in for the keys in a test.
const PRESS_EVENT = "tasks-test:press-quick-add-keys";
const KEYS_TAKEN_ENV = "TASKS_TEST_KEYS_TAKEN";

test("quick add makes a task from a title alone, as you in the window, and stays ready for the next", async (t) => {
  const { page, store } = await launchApp(t);
  const box = page.locator(".quick-add-input");
  await box.fill("Water the plants");
  assert.equal(await page.locator(hint).isVisible(), false, "no day in it, so nothing to show");
  await box.press("Enter");
  const task = await storeHas(store, 1, (x) => x.title === "Water the plants", "the task to be added");
  assert.equal(task.due, null);
  assert.equal(task.deferUntil, null);
  assert.deepEqual(task.origin, IN_WINDOW);
  await noticeSays(page, 'Added "Water the plants" to No date.');
  assert.equal(await box.inputValue(), "");
  assert.match(await focused(page), /quick-add-input/, "the box keeps the keys for the next task");
  // Return on an empty box adds nothing.
  await box.press("Enter");
  assert.equal(store.listTasks(CLI).length, 1);
});

test("a day at the end of the title becomes the due day, and quick add shows what it understood before adding", async (t) => {
  const { page, store } = await launchApp(t);
  const box = page.locator(".quick-add-input");
  await box.fill("Call the plumber tomorrow");
  assert.equal(await page.locator(hint).isVisible(), true);
  // The day as the Due box writes it, with its weekday (Batch 10, F-34). On one line, the link in shorter words
  // where the room is short, and whole in its tooltip (the review's R-12).
  // In Search's room since Batch 11's last look (L-1): "Due" and the link's words go first, the weekday stays.
  assert.match((await page.locator(".quick-add-said").textContent()) ?? "", new RegExp(`^(Due )?${dayLabel(TOMORROW, TODAY)}$`));
  assert.match((await page.locator(".quick-add-keep").textContent()) ?? "", /^Keep( "tomorrow"( in the title)?)?$/);
  assert.equal(await page.locator(".quick-add-keep").getAttribute("title"), 'Keep "tomorrow" in the title');
  await box.press("Enter");
  const task = await storeHas(store, 1, (x) => x.title === "Call the plumber", "the task to be added");
  assert.equal(task.due, TOMORROW);
  await noticeSays(page, 'Added "Call the plumber" to Tomorrow.');
  assert.equal(await page.locator(hint).isVisible(), false);

  await box.fill("Pay rent by today");
  await box.press("Enter");
  const rent = await storeHas(store, 2, (x) => x.title === "Pay rent");
  assert.equal(rent.due, TODAY);
});

test("a title that happens to end in a day word is kept whole when the person says so", async (t) => {
  const { page, store } = await launchApp(t);
  const box = page.locator(".quick-add-input");
  await box.fill("Get ready for black friday");
  const keep = page.locator(".quick-add-keep");
  assert.match((await keep.textContent()) ?? "", /^Keep( "friday"( in the title)?)?$/); // In Search's room (Batch 11, L-1).
  await keep.click();
  // Said in fewer words where the room is short (the review's R-12).
  assert.match((await page.locator(".quick-add-said").textContent()) ?? "", /^("friday" stays in the title\.|Kept "friday"|Kept)$/);
  assert.match(await focused(page), /quick-add-input/, "the keys stay in the box");
  await box.press("Enter");
  const task = await storeHas(store, 1, (x) => x.title === "Get ready for black friday", "the whole title");
  assert.equal(task.due, null);
  await noticeSays(page, 'Added "Get ready for black friday" to No date.');

  // The person can change their mind back before adding.
  await box.fill("Send the invoice fri");
  await keep.click();
  await page.locator(".quick-add-keep").click();
  await box.press("Enter");
  const invoice = await storeHas(store, 2, (x) => x.title === "Send the invoice");
  assert.notEqual(invoice.due, null);
});

test("the shortcut from any app brings up quick add, even after the window was closed, and in a test never shows the window", async (t) => {
  const { app, page, store } = await launchApp(t);
  const press = () => app.evaluate(({ app: a }, event) => void a.emit(event), PRESS_EVENT);
  await press();
  await eventually(async () => /quick-add-input/.test(await focused(page)), 5_000, "quick add to have the keys");

  // Closed, the window is made again, and quick add is ready in it.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    return new Promise<void>((resolve) => {
      w.once("closed", () => resolve());
      w.close();
    });
  });
  await eventually(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0), 5_000, "the window to close");
  const reopened = app.waitForEvent("window");
  await press();
  const again = await reopened;
  await eventually(async () => /quick-add-input/.test(await focused(again)), 5_000, "quick add to have the keys in the new window");
  await again.locator(".quick-add-input").fill("Added from another app");
  await again.locator(".quick-add-input").press("Enter");
  await storeHas(store, 1, (x) => x.title === "Added from another app");

  const state = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), focused: w.isFocused() })));
  assert.deepEqual(state, [{ visible: false, focused: false }]);
});

test("when another app has the keys, the window says so plainly, once", async (t) => {
  const { app, page } = await launchApp(t, { env: { [KEYS_TAKEN_ENV]: "1" } });
  await noticeSays(page, KEYS_TAKEN);
  assert.match(KEYS_TAKEN, /Control-Option-Space is taken by another app/);
  // Pressing does nothing now: quick add doesn't take the keys, and nothing is added.
  await page.locator(".search-input").focus();
  await app.evaluate(({ app: a }, event) => void a.emit(event), PRESS_EVENT);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.match(await focused(page), /search-input/, "the keys stay where they were");
  // A window opened again doesn't say it again. Closing takes a moment: the app is asked again only once it has closed.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    return new Promise<void>((resolve) => {
      w.once("closed", () => resolve());
      w.close();
    });
  });
  const reopened = app.waitForEvent("window");
  await app.evaluate(({ app: a }) => void a.emit("activate"));
  const again = await reopened;
  await again.waitForLoadState("load");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await notice(again), "");
});

test("the menu bar: the app's name, File > New Task, Edit with Undo and Find, View with the tabs and Appearance, Task, Window and Help", async (t) => {
  const { app, page } = await launchApp(t);
  const menus = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()!.items.map((m) => ({
      label: m.label,
      items: m.submenu!.items.filter((i) => i.type !== "separator").map((i) => [i.label, i.accelerator ?? ""]),
    })),
  );
  assert.deepEqual(
    menus.map((m) => m.label),
    [APP_NAME, "File", "Edit", "View", "Task", "Window", "Help"],
  );
  const items = Object.fromEntries(menus.map((m) => [m.label, m.items]));
  assert.deepEqual(items.File, [["New Task", "CmdOrCtrl+N"], ["Close Window", "CommandOrControl+W"]]);
  assert.deepEqual(
    items.Edit!.map(([label]) => label),
    ["Undo", "Redo", "Cut", "Copy", "Paste", "Select All", "Find"],
  );
  assert.deepEqual(items.Edit![0], ["Undo", "CmdOrCtrl+Z"]);
  assert.deepEqual(items.Edit!.at(-1), ["Find", "CmdOrCtrl+F"]);
  assert.ok(items[APP_NAME]!.some(([label]) => label === `Quit ${APP_NAME}`));
  // The window's keys (Batch 9, item 11): tests/window-keys.test.ts has them whole.
  assert.deepEqual(items.View!.at(-1), ["Appearance", ""]);
  assert.deepEqual(items.View![0], ["Tasks", "CmdOrCtrl+1"]);
  assert.deepEqual(items.Task![0], ["Open Task", "CmdOrCtrl+Down"]);
  assert.deepEqual(items.Help, [[`${APP_NAME} Help`, ""]]);

  await chooseMenu(app, "new-task");
  await eventually(async () => /quick-add-input/.test(await focused(page)), 5_000, "New Task to open quick add");
});

test("search: Find puts the keys in the search box, it shows what has the words, done tasks too, and Escape goes back", async (t) => {
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(CLI, { title: "Call the plumber", due: TODAY });
      store.addTask(CLI, { title: "Renew passports", due: TODAY });
      store.addTask(CLI, { title: "Buy paint", notes: "Ask the plumber which colour" });
      store.finishTask(CLI, store.addTask(CLI, { title: "Plumber came on Monday" }).id);
    },
  });
  const groups = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".group[data-group]")].map((g) => g.dataset.group));
  const found = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.group[data-group="found"] .row')].map((r) => Number(r.dataset.taskId)).sort());
  await eventually(async () => (await groups()).includes("today"), 5_000, "the Tasks tab");

  await chooseMenu(app, "find");
  await eventually(async () => /search-input/.test(await focused(page)), 5_000, "search to have the keys");
  await page.keyboard.type("plumber");
  await eventually(async () => (await found()).join() === "1,3,4", 5_000, "the tasks with the word");
  assert.equal((await groups()).join(), "found");

  await page.keyboard.press("Escape");
  await eventually(async () => (await groups()).includes("today"), 5_000, "the Tasks tab again");
  assert.equal(await page.locator(".search-input").inputValue(), "");
  assert.doesNotMatch(await focused(page), /search-input/);
});

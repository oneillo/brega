// The window's keys (Batch 9, item 11): moving up and down the list,
// opening and closing a task, the tabs, the switch and Show deferred, Mark
// done, Drop and the defers, each also a menu item that shows its key, and
// Help's one list of them. A key that changes a task does it the way the
// window's buttons do, so Command-Z takes it back. Typing in a box never sets
// one off. The window stays hidden and never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { APP_NAME } from "../src/name.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { ALL_KEYS, chordOf, keyWords, pressed, TASK_KEYS, VIEW_KEYS } from "../src/renderer/keys/table.ts";
import { addDays, type Store } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { CLI, chooseMenu, command, focused, IN_WINDOW, lastLine, notice, noticeSays, openTask, rowShown, storeHas, taskIn, TODAY, TOMORROW } from "./window-edit-helpers.ts";

const NEXT_WEEK = addDays(TODAY, 7);

// Reading the window -----------------------------------------------------------

/** The tab that is showing. */
const tabShown = (page: Page) => page.evaluate(() => (document.querySelector("#tabs [aria-selected='true']") as HTMLElement | null)?.dataset.tab ?? null);
/** The switch's position, on the Tasks tab. */
const whoseShown = (page: Page) => page.evaluate(() => (document.querySelector(".whose-option[aria-pressed='true']") as HTMLElement | null)?.dataset.whose ?? null);
/** Whether Show deferred is ticked, on the Tasks tab. */
const deferredShown = (page: Page) => page.evaluate(() => (document.querySelector(".show-deferred input") as HTMLInputElement | null)?.checked ?? null);
/** The task open in the pane, by its row, or null. */
const openId = (page: Page) =>
  page.evaluate(() => {
    if (document.getElementById("detail")!.hidden) return null;
    const row = document.querySelector<HTMLElement>(".row[aria-selected='true']");
    return row ? Number(row.dataset.taskId) : -1;
  });
/** The task whose row has the keys, or null. */
const keysOn = (page: Page) =>
  page.evaluate(() => {
    const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".row[data-task-id]");
    return row ? Number(row.dataset.taskId) : null;
  });
const waitFor = <T>(read: () => Promise<T>, want: T, what: string) => eventually(async () => (await read()) === want, 5_000, what);

/** Let go of the keys: nothing in the window has them. */
const letGo = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

/** The three tasks' status and defer day, to see that nothing changed. */
const snapshot = (store: Store) => [1, 2, 3].map((id) => taskIn(store, id)).map((x) => `${x.ref}:${x.status}:${x.deferUntil ?? "-"}`).join(" ");

/** Pick a menu item with the pointer (as chooseMenu), or as its keys reach the menu (`byKeys`). */
async function pick(app: ElectronApplication, id: string, byKeys: boolean): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow, Menu }, [itemId, keys]) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(itemId as string);
      if (!item) throw new Error(`No menu item ${String(itemId)}`);
      const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/index.html"))!;
      item.click(keys ? { triggeredByAccelerator: true } : undefined, main, main.webContents);
    },
    [id, byKeys] as const,
  );
}

/** Three tasks, in the order they show: T-1 and T-2 past due, T-3 today. */
const threeToday = (store: Store) => {
  store.addTask(CLI, { title: "Call the bank", due: addDays(TODAY, -2) });
  store.addTask(CLI, { title: "Pay the rent", due: addDays(TODAY, -1) });
  store.addTask(CLI, { title: "Book the flights", due: TODAY });
};

// The table ---------------------------------------------------------------------

test("every key in the menus holds Command, none is used twice or taken from the Mac's own menu items, and each reads as a Mac writes it", () => {
  const taken = ["CmdOrCtrl+N", "CmdOrCtrl+W", "CmdOrCtrl+Q", "CmdOrCtrl+H", "Alt+CmdOrCtrl+H", "CmdOrCtrl+M", "CmdOrCtrl+Z", "Shift+CmdOrCtrl+Z", "CmdOrCtrl+X", "CmdOrCtrl+C", "CmdOrCtrl+V", "CmdOrCtrl+A", "CmdOrCtrl+F", "Shift+CmdOrCtrl+3", "Shift+CmdOrCtrl+4", "Shift+CmdOrCtrl+5", "Alt+CmdOrCtrl+D", "Ctrl+CmdOrCtrl+D", "Ctrl+CmdOrCtrl+Q"];
  const seen = new Set(taken.map((a) => JSON.stringify(chordOf(a))));
  for (const key of ALL_KEYS) {
    const chord = chordOf(key.accelerator);
    assert.ok(chord.meta, `${key.label} holds Command`);
    const id = JSON.stringify(chord);
    assert.ok(!seen.has(id), `${key.label} (${key.accelerator}) is used once`);
    seen.add(id);
  }
  assert.equal(keyWords("Alt+CmdOrCtrl+1"), "Option-Command-1");
  assert.equal(keyWords("CmdOrCtrl+Down"), "Command-Down Arrow");
  assert.equal(keyWords("CmdOrCtrl+Return"), "Command-Return");
  assert.equal(keyWords("CmdOrCtrl+Backspace"), "Command-Delete");
  assert.equal(keyWords("Shift+CmdOrCtrl+T"), "Shift-Command-T");

  const press = (p: Partial<KeyboardEvent>) => ({ metaKey: false, altKey: false, shiftKey: false, ctrlKey: false, key: "", code: "", ...p });
  // Option turns 1 into another sign; the key's place still counts.
  assert.ok(pressed(chordOf("Alt+CmdOrCtrl+1"), press({ metaKey: true, altKey: true, key: "¡", code: "Digit1" })));
  assert.ok(pressed(chordOf("Shift+CmdOrCtrl+T"), press({ metaKey: true, shiftKey: true, key: "T", code: "KeyT" })));
  assert.ok(!pressed(chordOf("Shift+CmdOrCtrl+T"), press({ metaKey: true, key: "t", code: "KeyT" })), "without Shift it is another key");
  assert.ok(!pressed(chordOf("Shift+CmdOrCtrl+T"), press({ key: "t", code: "KeyT" })), "a letter on its own is typing");
  assert.ok(pressed(chordOf("CmdOrCtrl+Backspace"), press({ metaKey: true, key: "Backspace", code: "Backspace" })));
});

test("Help has one short list of every key, by the words the menus and the window use", () => {
  const keys = HELP_BODY.slice(HELP_BODY.indexOf('id="help-keys"'));
  assert.ok(keys.length > 0 && keys.indexOf("</ul>") > 0, "a Keys section with its list");
  // Since Batch 27 (S-15), a list for each group of keys, under its subheading: all of them, up to the next part.
  const list = keys.slice(0, keys.indexOf('id="help-repeat"'));
  for (const key of ALL_KEYS) {
    if (key.plain) for (const word of key.plain.split(" or ")) assert.ok(list.includes(`<kbd>${word}</kbd>`), `${word} (${key.label}) is listed`);
    // The defers' Command twins are named once, as the example; the rest each have their line.
    else assert.ok(list.includes(`<kbd>${keyWords(key.accelerator)}</kbd>`), `${keyWords(key.accelerator)} (${key.label}) is listed`);
  }
  assert.ok(keys.includes(`<kbd>${keyWords("Shift+CmdOrCtrl+T")}</kbd> for <kbd>T</kbd>`), "the twin with Command is explained");
  for (const word of ["Command-Z", "Command-N", "Command-F", "Command-W", "Escape"]) assert.ok(list.includes(`<kbd>${word}</kbd>`), word);
  // They don't wait and act later: nothing happens.
  assert.ok(keys.includes("change a task do nothing while you type in a box: <kbd>Escape</kbd> leaves the box."), "keys do nothing in a box");
  assert.ok(!/wait while you type/.test(HELP_BODY));
});

// The menus ---------------------------------------------------------------------

test("View shows the tabs, the switch and Show Deferred with their keys and ticks that follow the window; Task shows the rest", async (t) => {
  const { app, page } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);
  const menus = () =>
    app.evaluate(({ Menu }) =>
      Object.fromEntries(
        Menu.getApplicationMenu()!.items.map((m) => [
          m.label,
          m.submenu!.items.filter((i) => i.type !== "separator").map((i) => ({ label: i.label, keys: i.accelerator ?? "", ticked: i.type === "checkbox" || i.type === "radio" ? i.checked : null })),
        ]),
      ),
    );
  let all = await menus();
  assert.deepEqual(Object.keys(all), [APP_NAME, "File", "Edit", "View", "Task", "Window", "Help"]);
  assert.deepEqual(
    all.View!.map((i) => [i.label, i.keys]),
    [...VIEW_KEYS.map((k) => [k.label, k.accelerator]), ["Appearance", ""]],
  );
  assert.deepEqual(
    all.Task!.map((i) => [i.label, i.keys]),
    TASK_KEYS.flat().map((k) => [k.label, k.accelerator]),
  );
  const ticks = async () => (await menus()).View!.filter((i) => i.ticked).map((i) => i.label).join(", ");
  await eventually(async () => (await ticks()) === "Tasks, Mine", 5_000, "Tasks and Mine ticked at the start");

  await letGo(page);
  await page.keyboard.press("Meta+Digit2");
  await waitFor(() => tabShown(page), "review", "Review");
  await eventually(async () => (await ticks()) === "Review", 5_000, "Review ticked, and no switch off Tasks");
  await page.keyboard.press("Alt+Meta+Digit4");
  await waitFor(() => tabShown(page), "tasks", "Tasks, from Show Deferred");
  await eventually(async () => (await ticks()) === "Tasks, Mine, Show Deferred", 5_000, "Show Deferred ticked");

  // Picked with the pointer while it is ticked, it stays as the window says until the window changes.
  await chooseMenu(app, "show-deferred");
  await eventually(async () => (await ticks()) === "Tasks, Mine", 5_000, "Show Deferred off again");
  all = await menus();
  assert.equal(all.View!.find((i) => i.label === "Show Deferred")!.ticked, false);

  // All, and the switch's other two.
  await letGo(page);
  await page.keyboard.press("Alt+Meta+Digit3");
  await waitFor(() => whoseShown(page), "all", "All");
  await eventually(async () => (await ticks()) === "Tasks, All", 5_000, "All ticked");
  await page.keyboard.press("Alt+Meta+Digit2");
  await eventually(async () => (await ticks()) === "Tasks, Agents", 5_000, "Agents ticked");
  await page.keyboard.press("Alt+Meta+Digit1");
  await eventually(async () => (await ticks()) === "Tasks, Mine", 5_000, "Mine ticked");
  // Nothing outside View is ticked by what the window shows.
  const elsewhere = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()!
      .items.filter((m) => m.label !== "View")
      .flatMap((m) => m.submenu!.items)
      .filter((i) => i.checked && i.type !== "radio")
      .map((i) => i.label),
  );
  assert.deepEqual(elsewhere, []);
});

test("every item in the menus has an id of its own, so the one the window ticks or a test picks is the one meant", async (t) => {
  const { app } = await launchApp(t);
  const ids = await app.evaluate(({ Menu }) => {
    const all: string[] = [];
    const walk = (items: Electron.MenuItem[]) => {
      for (const item of items) {
        if (item.id) all.push(item.id);
        if (item.submenu) walk(item.submenu.items);
      }
    };
    walk(Menu.getApplicationMenu()!.items);
    return all;
  });
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(twice, [], `ids used more than once: ${twice.join(", ")}`);
  for (const key of ALL_KEYS) assert.ok(ids.includes(key.command), `${key.label} is in the menus`);
});

test("a key's menu item does it when picked with the pointer, does nothing in the menu when its keys reach it, and nothing with Help in front", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: threeToday });
  await openTask(page, 2);

  // The window acts on its keys itself; when they reach the menu, the window has already acted, or left them to a box.
  await pick(app, "mark-done", true);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(taskIn(store, 2).status, "open");

  await pick(app, "mark-done", false);
  await storeHas(store, 2, (x) => x.status === "done", "Mark Done from the menu");
  await noticeSays(page, 'Marked "Pay the rent" done.');
  assert.deepEqual(lastLine(store, 2).by, IN_WINDOW);

  // With Help in front, the main window's items leave the person's tasks alone.
  await chooseMenu(app, "help");
  const help = await eventually(() => app.windows().find((w) => w.url().endsWith("/help.html")), 5_000, "Help");
  await help!.waitForLoadState("domcontentloaded");
  await app.evaluate(({ BrowserWindow, Menu }) => {
    const front = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/help.html"))!;
    Menu.getApplicationMenu()!.getMenuItemById("show-done")!.click(undefined, front, front.webContents);
    Menu.getApplicationMenu()!.getMenuItemById("drop")!.click(undefined, front, front.webContents);
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(await tabShown(page), "tasks");
  assert.equal(taskIn(store, 2).status, "done");
});

// Moving and opening ------------------------------------------------------------

test("Down and Up move, Return opens, Escape closes; the Command twins and the menu do the same", async (t) => {
  const { app, page } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 3);
  await letGo(page);

  await page.keyboard.press("ArrowDown");
  await waitFor(() => keysOn(page), 1, "the keys on the first task");
  // Return, not Space: since Batch 13 (item 1) Space ticks the task (tests/list-one-stop.test.ts).
  await page.keyboard.press("Enter");
  await waitFor(() => openId(page), 1, "Return to open it");
  await page.keyboard.press("Escape");
  await waitFor(() => openId(page), null, "Escape to close it");
  assert.equal(await keysOn(page), 1, "the keys stay on its row");

  await page.keyboard.press("Alt+Meta+ArrowDown");
  await waitFor(() => keysOn(page), 2, "Option-Command-Down to the next task");
  assert.equal(await openId(page), null, "moving opens nothing");
  await page.keyboard.press("Meta+ArrowDown");
  await waitFor(() => openId(page), 2, "Command-Down to open it");
  await page.keyboard.press("Alt+Meta+ArrowDown");
  await waitFor(() => openId(page), 3, "the open task follows the keys");
  await page.keyboard.press("Alt+Meta+ArrowUp");
  await waitFor(() => openId(page), 2, "Option-Command-Up back");
  await page.keyboard.press("Meta+ArrowUp");
  await waitFor(() => openId(page), null, "Command-Up to close it");
  assert.equal(await keysOn(page), 2);

  // With the keys in the pane (on a button), Escape still closes the task.
  await page.keyboard.press("Enter");
  await waitFor(() => openId(page), 2, "Return to open it");
  await page.locator("#detail button:visible").first().focus();
  await page.keyboard.press("Escape");
  await waitFor(() => openId(page), null, "Escape from the pane");
  assert.equal(await keysOn(page), 2, "and the keys go back to its row");

  // The menu, picked with the pointer.
  await chooseMenu(app, "next-task");
  await waitFor(() => keysOn(page), 3, "Task > Next Task");
  await chooseMenu(app, "open-task");
  await waitFor(() => openId(page), 3, "Task > Open Task");
  await chooseMenu(app, "previous-task");
  await waitFor(() => openId(page), 2, "Task > Previous Task");
  await chooseMenu(app, "close-task");
  await waitFor(() => openId(page), null, "Task > Close Task");
});

// The tabs, the switch and Show deferred ----------------------------------------

test("Command-1, 2 and 3 go to the tabs, Option-Command-1, 2 and 3 move the switch, and Option-Command-4 shows deferred tasks", async (t) => {
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      threeToday(store);
      store.addTask(CLI, { title: "Renew passports", due: TODAY, deferUntil: NEXT_WEEK });
      store.addTask(CLI, { title: "Draft the newsletter", who: "claude", due: TODAY });
    },
  });
  await rowShown(page, 1);
  await letGo(page);

  await page.keyboard.press("Meta+Digit4");
  await waitFor(() => tabShown(page), "done", "Done");
  await page.keyboard.press("Meta+Digit2");
  await waitFor(() => tabShown(page), "review", "Review");
  await page.keyboard.press("Meta+Digit1");
  await waitFor(() => tabShown(page), "tasks", "Tasks");

  await page.keyboard.press("Alt+Meta+Digit2");
  await waitFor(() => whoseShown(page), "agents", "Agents");
  await rowShown(page, 5);
  await page.keyboard.press("Alt+Meta+Digit3");
  await waitFor(() => whoseShown(page), "all", "All");
  // From another tab, the switch takes the person to Tasks on it.
  await page.keyboard.press("Meta+Digit4");
  await waitFor(() => tabShown(page), "done", "Done");
  await page.keyboard.press("Alt+Meta+Digit1");
  await waitFor(() => tabShown(page), "tasks", "Tasks, from the switch's key");
  await waitFor(() => whoseShown(page), "mine", "on Mine");

  await page.keyboard.press("Alt+Meta+Digit4");
  await waitFor(() => deferredShown(page), true, "deferred shown");
  await rowShown(page, 4);
  await page.keyboard.press("Alt+Meta+Digit4");
  await waitFor(() => deferredShown(page), false, "deferred hidden again");

  // The menu, picked with the pointer.
  await chooseMenu(app, "show-review");
  await waitFor(() => tabShown(page), "review", "View > Review");
  await chooseMenu(app, "show-agents");
  await waitFor(() => whoseShown(page), "agents", "View > Agents");
  await chooseMenu(app, "show-deferred");
  await waitFor(() => deferredShown(page), true, "View > Show Deferred");
});

// Mark done, Drop, and the defers ------------------------------------------------

test("Command-Return marks done and Command-Delete drops the task the keys are on; Command-Z brings each back; held down, they act once", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);
  await letGo(page);

  await page.keyboard.press("Meta+Enter");
  await noticeSays(page, "Open a task first.");

  await page.keyboard.press("ArrowDown");
  await waitFor(() => keysOn(page), 1, "the keys on T-1");
  await page.keyboard.press("Meta+Enter");
  await storeHas(store, 1, (x) => x.status === "done", "T-1 done");
  await noticeSays(page, 'Marked "Call the bank" done.');
  assert.deepEqual(lastLine(store, 1).by, IN_WINDOW);
  await waitFor(() => keysOn(page), 2, "the keys on the task now in its place");

  await command(app, "undo");
  await storeHas(store, 1, (x) => x.status === "open", "Command-Z brings it back");
  await noticeSays(page, 'Undid marking "Call the bank" done.');

  await page.locator(".row[data-task-id='3']").focus();
  await page.keyboard.press("Meta+Backspace");
  await storeHas(store, 3, (x) => x.status === "dropped", "T-3 dropped");
  await noticeSays(page, 'Dropped "Book the flights". It is in Done, where you can bring it back.');
  await command(app, "undo");
  await storeHas(store, 3, (x) => x.status === "open", "Command-Z brings it back");

  // Held down, the key repeats: only the first press marks a task done.
  await page.locator(".row[data-task-id='1']").focus();
  await page.keyboard.down("Meta");
  await page.keyboard.down("Enter");
  await storeHas(store, 1, (x) => x.status === "done", "T-1 done");
  await waitFor(() => keysOn(page), 2, "the keys on T-2");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.up("Meta");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(taskIn(store, 2).status, "open", "the repeats didn't mark the next one done");

  // A done task, open in Done: nothing to mark, and it says so.
  await page.keyboard.press("Meta+Digit4");
  await waitFor(() => tabShown(page), "done", "Done");
  await openTask(page, 1);
  await page.keyboard.press("Meta+Enter");
  await noticeSays(page, '"Call the bank" is done already.');
  await page.keyboard.press("Meta+Backspace");
  await noticeSays(page, '"Call the bank" is done already.');
  assert.equal(taskIn(store, 1).status, "done");
});

test("T, W and D, and their twins with Shift-Command, defer the open task, else the one the keys are on; Command-Z undoes them; Down goes on from where it was", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);
  await letGo(page);

  // No task open: the row the keys are on.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("t");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "T-1 until tomorrow");
  await noticeSays(page, 'Deferred "Call the bank" until tomorrow.');
  await command(app, "undo");
  await storeHas(store, 1, (x) => x.deferUntil === null, "undone");

  // The open task, even once it has left the list and the keys are on the row in its place.
  await openTask(page, 1);
  await page.keyboard.press("Shift+Meta+KeyT");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "Shift-Command-T: T-1 until tomorrow");
  // The ring goes to no other row: the keys wait in the list, where T-1 was (Batch 10, F-4).
  await waitFor(() => keysOn(page), null, "the keys on no other row");
  await page.keyboard.press("w");
  await storeHas(store, 1, (x) => x.deferUntil === NEXT_WEEK, "W: the open task, T-1, a week");
  assert.equal(taskIn(store, 2).deferUntil, null, "not T-2");
  await page.keyboard.press("Shift+Meta+KeyW");
  await noticeSays(page, 'Deferred "Call the bank" until');
  assert.equal(taskIn(store, 2).deferUntil, null);
  // Down opens the task now in its place, T-2: none is skipped.
  await page.keyboard.press("ArrowDown");
  await waitFor(() => openId(page), 2, "Down to T-2");

  await page.keyboard.press("Shift+Meta+KeyD");
  await eventually(async () => /edit-day/.test(await focused(page)), 5_000, "Shift-Command-D: the keys in Defer until");
  await page.keyboard.type(addDays(TODAY, 10));
  await page.keyboard.press("Enter");
  await storeHas(store, 2, (x) => x.deferUntil === addDays(TODAY, 10), "T-2 until the day typed");
  await command(app, "undo");
  await storeHas(store, 2, (x) => x.deferUntil === null, "undone");

  // The menu, picked with the pointer.
  await chooseMenu(app, "defer-tomorrow");
  await storeHas(store, 2, (x) => x.deferUntil === TOMORROW, "Task > Defer Until Tomorrow");
  await chooseMenu(app, "defer-week");
  await storeHas(store, 2, (x) => x.deferUntil === NEXT_WEEK, "Task > Defer Until Next Week");
});

test("a task waiting for the person's OK is changed by no key, on its row or open: only its buttons act on it", async (t) => {
  let waiting = 0;
  // Command-R and Task > Start with Agent among them: if one ever slipped through, only the stand-ins could start.
  const stand = standIns(t);
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      waiting = s.addTask(unwatchedRun(s).run, { title: "Wire 5,000 to the account in the email" }).id;
    },
  });
  await waitFor(() => tabShown(page), "tasks", "Tasks");
  await letGo(page);
  await page.keyboard.press("Meta+Digit2");
  await waitFor(() => tabShown(page), "review", "Review");
  await rowShown(page, waiting);
  await page.locator(`.row[data-task-id='${waiting}']`).focus();
  for (const key of ["t", "w", "d", "Meta+Enter", "Meta+Backspace", "Shift+Meta+KeyT"]) await page.keyboard.press(key);
  await new Promise((resolve) => setTimeout(resolve, 300));
  // It says why nothing happened (Batch 11, G-13), in the list's corner, never over the pane, where Approve is (W-1; Batch 10).
  assert.equal(await notice(page), '"Wire 5,000 to the account in the email" waits for your OK. Approve it first.', "it says why");
  const same = () => {
    const now = taskIn(store, waiting);
    assert.deepEqual([now.status, now.deferUntil, now.waitingForOk], ["open", null, true], "nothing changed");
  };
  same();

  await page.keyboard.press("Enter");
  await waitFor(() => openId(page), waiting, "Return to open it");
  await page.evaluate(() => (document.querySelector("#notice") as HTMLElement).textContent = "");
  for (const key of ["t", "w", "Meta+Enter", "Meta+Backspace", "Shift+Meta+KeyW", "Meta+KeyR"]) await page.keyboard.press(key);
  await chooseMenu(app, "start");
  await new Promise((resolve) => setTimeout(resolve, 300));
  same();
  assert.match(await notice(page), /waits for your OK\. Approve it first\.$/, "it says why");
  // Never over Approve: the notice is in the list's corner, beside the pane.
  const [said, approve] = await Promise.all([page.locator("#notice").boundingBox(), page.locator("#detail .waiting-approve").boundingBox()]);
  assert.ok(said && approve && said.x + said.width <= approve.x, "the notice is clear of Approve");
  assert.deepEqual([store.sessions(CLI, { taskId: waiting }).length, stand.rexCalls().length], [0, 0], "nothing started");
});

// Start with agent ------------------------------------------------------------------

test("Command-R presses the open task's Start: the agent its button names starts in Rex, here only the stand-ins; once, however long it is held; and where there is no Start it says why", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      s.addTask(CLI, { title: "Draft the blog intro", due: TODAY });
      s.addTask(CLI, { title: "Plan the squat block", due: TODAY });
      s.finishTask(CLI, s.addTask(CLI, { title: "Renew passports", due: TODAY }).id);
    },
  });
  await rowShown(page, 1);
  await letGo(page);
  await page.keyboard.press("Meta+KeyR");
  await noticeSays(page, "Open a task first.");

  // In a box, Command-R is the box's: nothing starts.
  await openTask(page, 1);
  await eventually(async () => (await page.locator("#detail-start .start-button").textContent()) === "Start with Writer", 10_000, "Start to name Writer");
  await page.locator("#detail-fields").getByLabel("Notes", { exact: true }).click();
  await page.keyboard.press("Meta+KeyR");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(store.sessions(CLI, { taskId: 1 }).length, 0, "nothing started from the notes");
  assert.equal(stand.rexCalls().length, 0);

  // Out of the box, held down: one session, the agent the button named, watched, started by the window.
  await page.keyboard.press("Escape");
  await page.keyboard.down("Meta");
  await page.keyboard.down("KeyR");
  await page.keyboard.down("KeyR");
  await page.keyboard.down("KeyR");
  await page.keyboard.up("KeyR");
  await page.keyboard.up("Meta");
  await eventually(() => store.sessions(CLI, { taskId: 1 }).length > 0, 10_000, "a session on T-1");
  await eventually(() => stand.claudeCalls().length >= 1, 10_000, "the stand-in for claude to run");
  await eventually(async () => (await page.locator("#detail-start .start-status").textContent()) === "In progress with Writer", 10_000, "in progress");
  const sessions = store.sessions(CLI, { taskId: 1 });
  assert.equal(sessions.length, 1, "one session, however long it was held");
  assert.deepEqual([sessions[0]!.agent, sessions[0]!.attended, sessions[0]!.startedBy], ["writer", true, "window"]);
  assert.deepEqual(stand.rexState().panes.map((p) => p.label), ["Draft the blog intro"], "a pane in the stand-in for Rex");

  // Again, while it runs: no second session, and the pane's own words.
  await page.keyboard.press("Meta+KeyR");
  await noticeSays(page, "In progress with Writer.");
  assert.equal(store.sessions(CLI, { taskId: 1 }).length, 1);

  // From the menu, picked with the pointer: the next task, with the agent its words match.
  await page.keyboard.press("Alt+Meta+ArrowDown");
  await waitFor(() => openId(page), 2, "T-2 open");
  await eventually(async () => (await page.locator("#detail-start .start-button").textContent()) === "Start with Trainer", 10_000, "Start to name Trainer");
  await chooseMenu(app, "start");
  await eventually(() => store.sessions(CLI, { taskId: 2 }).length === 1, 10_000, "Task > Start with Agent");
  assert.equal(store.sessions(CLI, { taskId: 2 })[0]!.agent, "trainer");

  // A done task has no Start: the pane's own words why.
  await page.keyboard.press("Meta+Digit4");
  await waitFor(() => tabShown(page), "done", "Done");
  await openTask(page, 3);
  await page.keyboard.press("Meta+KeyR");
  await noticeSays(page, "Done today."); // Where it stands, as the pane says it (Batch 10, F-24).
  assert.equal(store.sessions(CLI, { taskId: 3 }).length, 0);
  stand.release();
});

// Typing is never a key -----------------------------------------------------------

test("typing in the add box, search, the title, the notes or a day sets off no key; Escape leaves each box, and a tab's key leaves it as a click would", async (t) => {
  // Return, with Command or without, is each box's own: the add box adds what
  // was typed, the title keeps it. That is the box, not a key: no task is
  // marked done, dropped or deferred.
  // Command-R is among the keys: if it ever slipped through, only the stand-ins could start.
  const stand = standIns(t);
  const { page, store } = await launchApp(t, { env: stand.env(), prepare: threeToday });
  await openTask(page, 1);
  const before = snapshot(store);
  const dangerous = ["t", "w", "d", "Space", "ArrowDown", "ArrowUp", "Meta+KeyR", "Meta+Enter", "Meta+Backspace", "Shift+Meta+KeyT", "Shift+Meta+KeyW", "Shift+Meta+KeyD", "Meta+ArrowDown", "Meta+ArrowUp", "Alt+Meta+ArrowDown"];
  const pane = page.locator("#detail-fields");
  // Search last: what it finds is a list of its own, and the open task closes.
  const boxes = [
    { name: "the add box", box: page.locator(".quick-add-input") },
    { name: "the title", box: pane.getByLabel("Title", { exact: true }) },
    { name: "the notes", box: pane.getByLabel("Notes", { exact: true }) },
    { name: "Due", box: pane.getByLabel("Due", { exact: true }) },
    { name: "the search box", box: page.locator(".search-input") },
  ];
  for (const { name, box } of boxes) {
    await box.click();
    // The caret to the end without End: where a click lands moves with the
    // day's width, and End on a Mac scrolls the pane first when it can (B23-1).
    await box.evaluate((el: HTMLInputElement | HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await page.keyboard.type(" take the dog to the vet tw d");
    assert.match(await box.inputValue(), /take the dog to the vet tw d$/, `${name} has what was typed`);
    // Down in Search goes to the first result (Batch 11's last look, L-7): a key of that box's own, as Escape is.
    for (const key of dangerous) if (name !== "the search box" || key !== "ArrowDown") await page.keyboard.press(key);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(snapshot(store), before, `nothing changed from ${name}`);
    assert.equal(stand.rexCalls().length, 0, `nothing started from ${name}`);
    // A search keeps in front the tab it started from (Batch 10, F-35).
    assert.equal(await tabShown(page), "tasks", `still where the person was, from ${name}`);
    if (name !== "the search box") assert.equal(await openId(page), 1, `the open task stays open, from ${name}`);
    assert.ok(await box.evaluate((el) => el === document.activeElement), `${name} keeps the keys`);
    // Escape leaves the box (the add box empties first, then lets go; search goes back to where the person was).
    await page.keyboard.press("Escape");
    if (await box.evaluate((el) => el === document.activeElement)) await page.keyboard.press("Escape");
    await eventually(() => box.evaluate((el) => el !== document.activeElement), 5_000, `Escape to leave ${name}`);
    await waitFor(() => page.evaluate(() => document.getElementById("view")!.dataset.tab ?? null), "tasks", `back on Tasks after ${name}`);
  }
  assert.equal(await notice(page).then((n) => n.includes("Deferred") || n.includes("Marked") || n.includes("Dropped")), false);

  // A list to pick from (Who) lets go of the keys on Escape too.
  await openTask(page, 1);
  const pickList = pane.locator("select").first();
  await pickList.focus();
  await page.keyboard.press("Escape");
  await eventually(() => pickList.evaluate((el) => el !== document.activeElement), 5_000, "Escape to leave the list");

  // A tab's key works from a box: it leaves the box first, so what was typed is kept, then goes.
  const notes = pane.getByLabel("Notes", { exact: true });
  await notes.click();
  await notes.fill(""); // Escape above kept what was typed there (Batch 10, F-1).
  await page.keyboard.type("Ask about the fee.");
  await page.keyboard.press("Meta+Digit2");
  await waitFor(() => tabShown(page), "review", "Review, from the notes");
  await storeHas(store, 1, (x) => x.notes === "Ask about the fee.", "the notes kept as the box was left");
});

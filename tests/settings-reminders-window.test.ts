// Batch 33, item 2: the Reminders part of Settings, in the real app, hidden,
// on a throwaway data folder, with the bridge pointed at the stand-in for
// the helper (tests/helpers/reminders-standin.ts): nothing reaches Apple
// Reminders, nothing asks macOS for anything, and nothing takes the Mac's
// focus. The main process's part is tried whole in settings-reminder-lists.test.ts.
// - Both rows start at None, with the line about sharing, and opening
//   Settings never asks for access; the main window alone never reaches
//   Reminders at all.
// - "Choose a list…" asks, then your lists fill the menus; a pick and a new
//   list are kept by ID, and the window stays as tall as its words.
// - A rename shows, a gone list shows as gone, refused access says so.
// - The page's script alone can't pick: only after your click or key press.
// - VoiceOver names each control, and Escape and Command-W still close Settings.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { readChosenLists } from "../src/reminders/types.ts";
import { LIST_NOT_CLICKED, NO_ACCESS, REMINDERS_WORDS as WORDS } from "../src/window/settings.ts";
import { remindersStandIn } from "./helpers/reminders-standin.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

const isSettings = (url: string) => url.endsWith("/settings.html");

/** The app, hidden, with the stand-in for Reminders. */
async function launch(t: TestContext, start: Parameters<typeof remindersStandIn>[1] = {}) {
  const reminders = remindersStandIn(t, start);
  const running = await launchApp(t, { env: reminders.env });
  const ops = () => reminders.calls().map((c) => c.op);
  return { ...running, reminders, ops };
}

/** Open Settings from the menu, once both its parts are drawn. */
async function openSettings(app: ElectronApplication): Promise<Page> {
  await chooseMenu(app, "settings");
  const page = (await eventually(() => app.windows().find((w) => isSettings(w.url())), 5_000, "Settings"))!;
  await page.waitForFunction(() => document.getElementById("work-note")!.textContent !== "" && document.getElementById("reminders")!.hasAttribute("data-drawn"));
  return page;
}

/** Close Settings with Command-W, as the Mac hands it the keys, and wait for it to go. */
async function closeSettings(app: ElectronApplication, key: "w" | "Escape" = "w"): Promise<boolean> {
  const stopped = await app.evaluate(({ BrowserWindow }, k) => {
    const settings = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!;
    let prevented = false;
    const input = { type: "keyDown", key: k, code: k === "w" ? "KeyW" : "Escape", meta: k === "w", alt: false, control: false, shift: false, isAutoRepeat: false };
    settings.webContents.emit("before-input-event", { preventDefault: () => (prevented = true) }, input);
    return prevented;
  }, key);
  await eventually(async () => (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 5_000, "Settings to close");
  return stopped;
}

/** What a row shows: its menu's entries, the one picked, and whether a name box is open. */
const row = (page: Page, role: "personal" | "shared") =>
  page.evaluate((r) => {
    const menu = document.getElementById(`list-${r}`) as HTMLSelectElement;
    return {
      entries: [...menu.options].map((o) => o.textContent),
      picked: menu.selectedOptions[0]?.textContent ?? null,
      typing: !(document.getElementById(`new-${r}`) as HTMLElement).hidden,
    };
  }, role);

/** The line under the rows, if it shows. */
const said = (page: Page) => page.evaluate(() => ((document.getElementById("reminders-said") as HTMLElement).hidden ? null : document.getElementById("reminders-said")!.textContent));

/** Your pick in a row's menu: a click in the window first (your hand), then the menu's entry. Waits for the answer. */
async function pick(page: Page, role: "personal" | "shared", value: string): Promise<void> {
  await page.click(`#list-${role}-label`);
  await page.selectOption(`#list-${role}`, value);
  await page.waitForFunction((r) => !(document.getElementById(`list-${r}`) as HTMLSelectElement).disabled, role);
  await page.waitForTimeout(50);
}

/** The window's inside against the page's words: as tall as they are. */
async function fits(app: ElectronApplication, page: Page, what: string): Promise<void> {
  let last = "";
  await eventually(
    async () => {
      const [inside, words] = await Promise.all([
        app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!.getContentSize()[1]),
        page.evaluate(() => Math.ceil(document.querySelector("main.settings")!.getBoundingClientRect().bottom)),
      ]);
      last = `${inside} tall for words ending at ${words}`;
      return inside === words;
    },
    5_000,
    what,
  ).catch(() => assert.fail(`${what}: ${last}`));
}

test("both rows start at None with the line about sharing; opening Settings never asks for access, and the main window never reaches Reminders", async (t) => {
  const { app, ops, page: main } = await launch(t);
  await main.waitForTimeout(300);
  assert.deepEqual(ops(), [], "the main window alone asks Reminders nothing");

  const page = await openSettings(app);
  assert.equal(await page.locator("#reminders-heading").textContent(), WORDS.heading);
  for (const role of ["personal", "shared"] as const) {
    assert.deepEqual(await row(page, role), { entries: [WORDS.none, WORDS.chooseList, WORDS.newList], picked: WORDS.none, typing: false });
  }
  assert.equal(await page.locator("#reminders-note").textContent(), WORDS.sharedNote);
  assert.equal(await said(page), null);
  await fits(app, page, "both None");
  assert.deepEqual(ops(), [], "with both None, the helper isn't started before his first pick");

  // Opened again: still nothing.
  await closeSettings(app);
  await openSettings(app);
  assert.deepEqual(ops(), []);
  // Nothing was shown or took the focus.
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => [w.isVisible(), w.isFocused()])), [
    [false, false],
    [false, false],
  ]);
});

test("'Choose a list…' asks once, his lists fill the menus, a pick and a new list are kept by ID, and the window fits its words", async (t) => {
  const { app, folder, ops, reminders } = await launch(t);
  const page = await openSettings(app);

  await pick(page, "personal", "ask");
  assert.deepEqual(ops().filter((op) => op === "ask_for_access"), ["ask_for_access"]);
  assert.deepEqual(await row(page, "personal"), { entries: [WORDS.none, "Errands", "Family", WORDS.newList], picked: WORDS.none, typing: false });
  assert.deepEqual((await row(page, "shared")).entries, [WORDS.none, "Errands", "Family", WORDS.newList]);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "list-personal", "the menu he used keeps the keys");

  await pick(page, "personal", "list:list-2");
  assert.equal((await row(page, "personal")).picked, "Family");
  assert.deepEqual(readChosenLists(folder), { personal: { id: "list-2", name: "Family" }, shared: null });

  // New list…: a name box in the menu's place, the window the same height.
  const tall = await page.evaluate(() => document.documentElement.getBoundingClientRect().height);
  await pick(page, "shared", "new");
  assert.equal((await row(page, "shared")).typing, true);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "new-shared-name");
  assert.equal(await page.evaluate(() => document.documentElement.getBoundingClientRect().height), tall, "the name box takes the menu's place");
  await page.keyboard.type("Our home");
  await page.keyboard.press("Enter");
  await eventually(async () => !(await row(page, "shared")).typing, 5_000, "the new list");
  const made = reminders.state().lists.find((l) => l.name === "Our home");
  assert.ok(made, "made in Reminders");
  assert.deepEqual(readChosenLists(folder), { personal: { id: "list-2", name: "Family" }, shared: { id: made.id, name: "Our home" } });
  assert.equal((await row(page, "shared")).picked, "Our home");
  assert.ok((await row(page, "personal")).entries.includes("Our home"), "in both menus now");

  // New list…, then Cancel: nothing made, the row as it was.
  const lists = reminders.state().lists.length;
  await pick(page, "personal", "new");
  await page.click("#new-personal-cancel");
  assert.deepEqual(await row(page, "personal"), { entries: [WORDS.none, "Errands", "Family", "Our home", WORDS.newList], picked: "Family", typing: false });
  assert.equal(reminders.state().lists.length, lists);

  // None again.
  await pick(page, "personal", "none");
  assert.deepEqual(readChosenLists(folder).personal, null);
  await fits(app, page, "after the picks");
  assert.equal(ops().filter((op) => op === "ask_for_access").length, 1, "asked once in all");
});

test("a rename in Reminders shows, a list gone shows as gone and stays picked, and refused access says so with where to turn it on", async (t) => {
  const { app, folder, reminders, ops } = await launch(t, { access: "allowed" });
  let page = await openSettings(app);
  await pick(page, "personal", "ask");
  await pick(page, "personal", "list:list-1");
  await pick(page, "shared", "list:list-2");
  // The window coming forward reads Reminders no more: once as it opens, and after each pick, is enough.
  const before = ops().length;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(300);
  assert.equal(ops().length, before, ops().join(", "));

  reminders.renameList("list-1", "Groceries");
  reminders.deleteList("list-2");
  await closeSettings(app, "Escape");
  page = await openSettings(app);
  assert.equal((await row(page, "personal")).picked, "Groceries");
  assert.equal(readChosenLists(folder).personal?.name, "Groceries");
  assert.equal((await row(page, "shared")).picked, WORDS.gone("Family"));
  assert.deepEqual(readChosenLists(folder).shared, { id: "list-2", name: "Family" });

  // Access turned off in System Settings: opening says so, in one line.
  reminders.setAccess("denied");
  await closeSettings(app);
  page = await openSettings(app);
  assert.equal(await said(page), NO_ACCESS);
  assert.equal(await page.locator("#reminders-said").getAttribute("role"), "alert");
  assert.equal((await row(page, "personal")).picked, "Groceries", "the name last seen");
  await fits(app, page, "no access");
});

test("refused at the first pick: one line says so; the page's script alone can't pick, only after his click or key press", async (t) => {
  const { app, folder, ops } = await launch(t, { askAnswer: "denied" });
  await chooseMenu(app, "settings");
  // Driven from the main process only, so nothing counts as your click in the page (the test driver's own reads would).
  const settingsScript = <T>(js: string) =>
    app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))?.webContents.executeJavaScript(code, false), js) as Promise<T>;
  await eventually(async () => (await settingsScript<boolean | undefined>("document.getElementById('reminders').hasAttribute('data-drawn')")) === true, 5_000, "Settings");
  const asked = await settingsScript<{ message: string }>("window.settings.chooseList('personal', { kind: 'ask' })");
  assert.equal(asked.message, LIST_NOT_CLICKED);
  assert.ok(!ops().includes("ask_for_access"), "never reached macOS");

  const page = (await eventually(() => app.windows().find((w) => isSettings(w.url())), 5_000, "Settings"))!;
  await pick(page, "personal", "ask");
  assert.equal(await said(page), NO_ACCESS);
  assert.deepEqual((await row(page, "personal")).entries, [WORDS.none, WORDS.chooseList, WORDS.newList]);
  assert.equal(ops().filter((op) => op === "ask_for_access").length, 1);
  assert.deepEqual(readChosenLists(folder), { personal: null, shared: null });
  await fits(app, page, "refused");
});

test("VoiceOver names each control, the keyboard reaches each, and Escape and Command-W still close Settings", async (t) => {
  const { app } = await launch(t, { access: "allowed" });
  let page = await openSettings(app);
  for (const role of ["personal", "shared"] as const) {
    const named = WORDS.rows[role];
    assert.equal(await page.getByRole("combobox", { name: named, exact: true }).count(), 1, named);
    await pick(page, role, "new");
    assert.equal(await page.getByRole("textbox", { name: WORDS.nameLabel(named) }).count(), 1);
    assert.equal(await page.getByRole("button", { name: WORDS.makeName(named) }).count(), 1);
    assert.equal(await page.getByRole("button", { name: WORDS.cancelName(named) }).count(), 1);
    await page.click(`#new-${role}-cancel`);
  }
  assert.equal(await page.getByRole("group", { name: WORDS.heading }).count() + (await page.getByRole("region", { name: WORDS.heading }).count()), 1, "the part is named");

  // Tab from Choose reaches both menus, in order.
  await page.focus("#work-choose");
  const reached: string[] = [];
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => document.activeElement?.id ?? ""));
  }
  assert.deepEqual(reached, ["list-personal", "list-shared"]);

  assert.equal(await closeSettings(app, "Escape"), true);
  page = await openSettings(app);
  assert.equal(await closeSettings(app, "w"), true);
});

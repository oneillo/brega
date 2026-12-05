// Batch 19, item 2: Settings, in its own window, in the real app, hidden, on
// a made-up home with a throwaway data folder. The Mac's folder picker is
// stood in by the test (no real picker ever shows), and nothing takes the
// Mac's focus.
// - Brega > Settings… (Command-comma) opens one window, Settings, and
//   Command-W closes it.
// - Without a folder it says sessions work in the home folder and hand-offs
//   won't start until one is chosen.
// - Choose: a folder inside the home folder lands in the file and shows as
//   ~/...; the home folder, the data folder, a place kept from agents, a
//   folder outside the home folder and a link out of it are each refused in
//   words, the file left as it was.
// - The page's call takes nothing: what the page passes is never read, and
//   without the person's click the picker never opens.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { WORK_FOLDER_FILE } from "../src/launch/setup.ts";
import { shownFolder } from "../src/main/work-folder.ts";
import { NOT_CLICKED, refusalWords, SETTINGS_TITLE, WORK_FOLDER_WORDS } from "../src/window/settings.ts";
import { removeQuietly, SCRATCH_PREFIX } from "./helpers/scratch.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { stranger } from "./stranger-macs.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

/** Every made-up home this file made: none may be left once its test is over. */
const made: string[] = [];

/** A made-up home with a folder to work in, a place kept from agents, and a link out of it; and a folder outside it. */
function madeUp(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  made.push(root);
  t.after(() => removeQuietly(root));
  const mac = stranger(root);
  const desk = join(mac.home, "desk");
  const outside = join(root, "elsewhere");
  for (const folder of [desk, join(mac.home, ".ssh"), join(mac.home, ".config", "git"), outside]) mkdirSync(folder, { recursive: true });
  symlinkSync(outside, join(mac.home, "way-out"));
  return { ...mac, root, desk, outside };
}

/**
 * The app on a made-up home. The home is removed again once the app has
 * closed: a quitting app writes into it, after the removal madeUp set.
 */
async function launchOn(t: TestContext, h: ReturnType<typeof madeUp>) {
  const running = await launchApp(t, { folder: h.data, env: { HOME: h.home } });
  t.after(() => removeQuietly(h.root));
  return running;
}

/** The Mac's folder picker, stood in: it gives `folder` (null: cancelled) and counts how often it opened. */
export async function pickerGives(app: ElectronApplication, folder: string | null): Promise<void> {
  await app.evaluate(({ dialog }, given) => {
    const own = globalThis as { picked?: number };
    own.picked = own.picked ?? 0;
    dialog.showOpenDialog = (async () => {
      own.picked!++;
      return given === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [given] };
    }) as typeof dialog.showOpenDialog;
  }, folder);
}

const timesPicked = (app: ElectronApplication) => app.evaluate(() => (globalThis as { picked?: number }).picked ?? 0);

/** Open Settings from the menu: its window, once its words are in. */
export async function openSettings(app: ElectronApplication): Promise<Page> {
  await chooseMenu(app, "settings");
  const page = await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings");
  await page!.waitForFunction(() => document.getElementById("work-note")!.textContent !== "");
  return page!;
}

/** What the row says now. */
const row = (page: Page) =>
  page.evaluate(() => ({
    label: document.getElementById("work-label")!.textContent,
    folder: document.getElementById("work-folder")!.textContent,
    note: document.getElementById("work-note")!.textContent,
    refused: (document.getElementById("work-refused") as HTMLElement).hidden ? null : document.getElementById("work-refused")!.textContent,
  }));

/** Click Choose, as the person does, and wait for its answer to show. */
async function choose(page: Page, before: () => Promise<number>, app: ElectronApplication): Promise<void> {
  const opened = await before();
  await page.click("#work-choose");
  await eventually(async () => (await timesPicked(app)) > opened, 5_000, "the picker");
  await page.waitForTimeout(150);
}

test("Settings opens from the menu with Command-comma, once, and without a folder says where sessions work and that hand-offs wait", async (t) => {
  const h = madeUp(t);
  const { app } = await launchOn(t, h);
  const item = await app.evaluate(({ Menu }) => {
    const found = Menu.getApplicationMenu()!.getMenuItemById("settings")!;
    return { label: found.label, accelerator: found.accelerator, menu: Menu.getApplicationMenu()!.items[0]!.submenu!.items.map((i) => i.id) };
  });
  assert.equal(item.label, "Settings…");
  assert.equal(item.accelerator, "CmdOrCtrl+,");
  assert.equal(item.menu[0], "about");
  assert.equal(item.menu.indexOf("settings"), 2, "after About and a line, as on a Mac");

  const page = await openSettings(app);
  assert.equal(await page.title(), SETTINGS_TITLE);
  assert.deepEqual(await row(page), { label: WORK_FOLDER_WORDS.label, folder: WORK_FOLDER_WORDS.home, note: WORK_FOLDER_WORDS.homeNote, refused: null });
  // Asked for again: the same window.
  await chooseMenu(app, "settings");
  await page.waitForTimeout(200);
  assert.equal(app.windows().filter((w) => w.url().endsWith("/settings.html")).length, 1);
  // It is never shown in a hidden run, and nothing took the focus.
  assert.deepEqual(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => [w.isVisible(), w.isFocused()])),
    [
      [false, false],
      [false, false],
    ],
  );
  // Command-W, as the Mac hands the keys to Settings, before the page or the menus see them: it closes Settings, and only it.
  const stopped = await app.evaluate(({ BrowserWindow }) => {
    const settings = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!;
    let prevented = false;
    const input = { type: "keyDown", key: "w", code: "KeyW", meta: true, alt: false, control: false, shift: false, isAutoRepeat: false };
    settings.webContents.emit("before-input-event", { preventDefault: () => (prevented = true) }, input);
    return prevented;
  });
  assert.equal(stopped, true);
  await eventually(async () => (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 5_000, "Settings to close");
  assert.ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getURL().endsWith("/index.html")), "the main window stays");
});

test("a folder chosen inside the home folder lands in the file and shows; each refused folder says why and leaves the file as it was", async (t) => {
  const h = madeUp(t);
  const { app } = await launchOn(t, h);
  const page = await openSettings(app);
  const file = join(h.data, WORK_FOLDER_FILE);
  const opened = () => timesPicked(app);

  // Cancelled: nothing changes, and no file is made.
  await pickerGives(app, null);
  await choose(page, opened, app);
  assert.equal(existsSync(file), false);
  assert.equal((await row(page)).folder, WORK_FOLDER_WORDS.home);

  await pickerGives(app, h.desk);
  await choose(page, opened, app);
  assert.equal(readFileSync(file, "utf8"), "~/desk\n");
  assert.deepEqual(await row(page), { label: WORK_FOLDER_WORDS.label, folder: "~/desk", note: WORK_FOLDER_WORDS.chosenNote, refused: null });

  const refusals: [string, string, Parameters<typeof refusalWords>[0]][] = [
    ["the home folder", h.home, "home"],
    ["the data folder", h.data, "data"],
    ["a place kept from agents", join(h.home, ".ssh"), "fenced"],
    ["a place agents can't write (git's settings)", join(h.home, ".config", "git"), "unwritable"],
    ["a folder outside the home folder", h.outside, "outside-home"],
    ["a link out of the home folder", join(h.home, "way-out"), "outside-home"],
  ];
  for (const [what, folder, why] of refusals) {
    await pickerGives(app, folder);
    await choose(page, opened, app);
    assert.deepEqual(await row(page), { label: WORK_FOLDER_WORDS.label, folder: "~/desk", note: WORK_FOLDER_WORDS.chosenNote, refused: refusalWords(why, shownFolder(folder, h.home)) }, what);
    assert.equal(readFileSync(file, "utf8"), "~/desk\n", `${what}: the file as it was`);
  }
  // A good choice after a refusal clears the refusal.
  mkdirSync(join(h.home, "Projects"));
  await pickerGives(app, join(h.home, "Projects"));
  await choose(page, opened, app);
  assert.deepEqual(await row(page), { label: WORK_FOLDER_WORDS.label, folder: "~/Projects", note: WORK_FOLDER_WORDS.chosenNote, refused: null });
  assert.equal(readFileSync(file, "utf8"), "~/Projects\n");
});

test("the page passes nothing: what it sends is never read, and without the person's click the picker never opens", async (t) => {
  const h = madeUp(t);
  writeFileSync(join(h.data, WORK_FOLDER_FILE), "~/desk\n");
  const { app, page: main } = await launchOn(t, h);
  await pickerGives(app, h.outside);
  // Driven from the main process only, so nothing counts as a click in the page (the test driver's own reads would).
  const settingsScript = <T>(js: string) =>
    app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))?.webContents.executeJavaScript(code, false), js) as Promise<T>;
  await chooseMenu(app, "settings");
  await eventually(async () => (await settingsScript<string | undefined>("document.getElementById('work-folder').textContent")) === "~/desk", 5_000, "Settings");

  // The page's script asking on its own, with a folder of its choosing: refused before the picker.
  const asked = await settingsScript(`window.settings.chooseWorkFolder(${JSON.stringify(h.outside)})`);
  assert.deepEqual(asked, { outcome: "refused", message: NOT_CLICKED, folder: "~/desk" });
  assert.equal(await timesPicked(app), 0);
  const page = (await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings"))!;

  // With the click, the folder is the picker's only, whatever the page passes.
  mkdirSync(join(h.home, "Projects"));
  await pickerGives(app, join(h.home, "Projects"));
  await page.evaluate((folder) => {
    const settings = (window as unknown as { settings: { chooseWorkFolder(f: string): Promise<unknown> } }).settings;
    document.getElementById("work-choose")!.addEventListener("click", () => void settings.chooseWorkFolder(folder), { once: true });
  }, h.outside);
  await page.click("#work-choose");
  await eventually(async () => (await timesPicked(app)) >= 1, 5_000, "the picker");
  await page.waitForTimeout(200);
  assert.equal(readFileSync(join(h.data, WORK_FOLDER_FILE), "utf8"), "~/Projects\n");

  // The main window has no way to ask at all, and its page can't reach Settings' channels.
  assert.equal(await main.evaluate(() => "settings" in window), false);
  const keys = await main.evaluate(() => Object.keys((window as unknown as { tasks: object }).tasks).sort());
  assert.ok(!keys.some((k) => /folder|setting/i.test(k)), keys.join(", "));
});

test("each made-up home is gone once its test is over, the app's last writes as it quit included", () => {
  assert.ok(made.length > 0);
  assert.deepEqual(made.filter((root) => existsSync(root)), []);
});

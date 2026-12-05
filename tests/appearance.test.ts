// View > Appearance (Batch 9, item 2): Match the Mac, Light or Dark, one
// ticked. A choice takes effect at once in the window, a task's details and
// Help, whatever the Mac is set to; it is kept in the test's throwaway data
// folder, and Brega opens in it, each window made in its colours so nothing
// flashes the other. Hidden windows, never the Mac's focus, never the person's
// real settings.
//
// The test driver shows every page light unless told otherwise, so each page
// here is first set back to what the app gives it (emulateMedia null).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, openTask, TODAY } from "./window-edit-helpers.ts";

/** The page's own colour, light and dark (style.css, --page; src/main/appearance.ts). */
const PAGE = { light: "#FFFFFF", dark: "#262D31" };

type Choice = "system" | "light" | "dark";

/** The kept choice's file in a data folder: in Electron's own folder there (src/main/main.ts). */
const keptFile = (folder: string) => join(folder, "app", "view.json");

/** How light a colour the page computes is, 0 to 1. */
const lightness = (rgb: string) => {
  const [r, g, b] = rgb.match(/\d+/g)!.map(Number);
  return (r! + g! + b!) / 765;
};

const hex = (rgb: string) => "#" + rgb.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0").toUpperCase()).join("");

/** What a page shows: whether it is in dark colours, and the background of the page and of one part. */
const looks = (page: Page, part: string) =>
  page.evaluate((selector) => {
    const of = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : "missing");
    return { dark: matchMedia("(prefers-color-scheme: dark)").matches, page: of(document.body), part: of(document.querySelector(selector)), ink: getComputedStyle(document.body).color };
  }, part);

/** The menu's three choices: labels, and which is ticked. */
const menu = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu()!.getMenuItemById("view-menu")!;
    const appearance = Menu.getApplicationMenu()!.getMenuItemById("appearance")!;
    return {
      view: view.label,
      appearance: appearance.label,
      choices: appearance.submenu!.items.map((i) => ({ id: i.id, label: i.label, type: i.type, ticked: i.checked })),
    };
  });

const ticked = async (app: ElectronApplication) => (await menu(app)).choices.filter((c) => c.ticked).map((c) => c.id);

/** What the app has in use, and each window's own colour behind its page. */
const inUse = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, nativeTheme }) => ({
    source: nativeTheme.themeSource,
    macDark: nativeTheme.shouldUseDarkColors,
    windows: BrowserWindow.getAllWindows().map((w) => w.getBackgroundColor().toUpperCase()),
  }));

async function openHelp(app: ElectronApplication): Promise<Page> {
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.locator("h1").waitFor({ state: "attached" });
  return help;
}

test("View > Appearance has Match the Mac, Light and Dark, with Match the Mac ticked until the person chooses", async (t) => {
  const { app } = await launchApp(t);
  assert.deepEqual(await menu(app), {
    view: "View",
    appearance: "Appearance",
    choices: [
      { id: "appearance-system", label: "Match the Mac", type: "radio", ticked: true },
      { id: "appearance-light", label: "Light", type: "radio", ticked: false },
      { id: "appearance-dark", label: "Dark", type: "radio", ticked: false },
    ],
  });
  assert.equal((await inUse(app)).source, "system");
});

test("Dark and Light take effect at once in the window, a task's details and Help, whatever the Mac is set to, and Match the Mac follows the Mac again", async (t) => {
  const { app, page } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the plumber", due: TODAY }) });
  await openTask(page, 1);
  const help = await openHelp(app);
  for (const p of [page, help]) await p.emulateMedia({ colorScheme: null });

  for (const choice of ["dark", "light", "system", "light", "dark"] as Choice[]) {
    await chooseMenu(app, `appearance-${choice}`);
    const now = await inUse(app);
    assert.equal(now.source, choice);
    assert.deepEqual(await ticked(app), [`appearance-${choice}`], `only ${choice} is ticked`);
    const dark = choice === "system" ? now.macDark : choice === "dark";
    const colour = dark ? PAGE.dark : PAGE.light;

    // Each page hears of the change on its own, a moment later: wait for both to be in it.
    const wanted = (seen: { dark: boolean; page: string }) => seen.dark === dark && hex(seen.page) === colour;
    const settled = (p: Page, part: string, what: string) =>
      eventually(async () => { const s = await looks(p, part); return wanted(s) ? s : null; }, 5_000, what).then((s) => s!, () => looks(p, part));
    const main = await settled(page, "#detail", `the window in ${choice}`);
    const helpLooks = await settled(help, ".help-body code", `Help in ${choice}`);
    for (const [where, seen] of [["the window", main], ["Help", helpLooks]] as const) {
      assert.equal(seen.dark, dark, `${where} is ${dark ? "dark" : "light"} after ${choice}`);
      assert.equal(hex(seen.page), colour, `${where}'s page colour after ${choice}`);
      assert.ok(dark ? lightness(seen.ink) > 0.7 : lightness(seen.ink) < 0.3, `${where}'s words read on it after ${choice}`);
      assert.ok(dark ? lightness(seen.part) < 0.3 : lightness(seen.part) > 0.7, `${where}'s ${where === "Help" ? "code" : "details"} after ${choice}`);
    }
    // Each window's own colour behind its page is the page's, so a resize shows no strip of the other.
    assert.deepEqual(now.windows, [colour, colour], `both windows' colour after ${choice}`);
  }
});

test("the choice is kept in the data folder, and Brega opens in it, its windows made in its colours", async (t) => {
  const folder = scratchFolder(t);
  let run = await launchApp(t, { folder });
  // Electron's own folder is inside the test's throwaway one: the person's real settings are never read or written.
  const own = await run.app.evaluate(({ app }) => app.getPath("userData"));
  assert.ok(!relative(folder, own).startsWith(".."), `${own} is inside the test's folder`);
  assert.equal(existsSync(keptFile(folder)), false, "nothing kept until the person chooses");

  for (const choice of ["dark", "light", "system"] as Choice[]) {
    await chooseMenu(run.app, `appearance-${choice}`);
    assert.deepEqual(JSON.parse(readFileSync(keptFile(folder), "utf8")), { appearance: choice });
    await run.app.close();

    run = await launchApp(t, { folder });
    await run.page.emulateMedia({ colorScheme: null });
    const now = await inUse(run.app);
    assert.equal(now.source, choice, `opens in ${choice}`);
    assert.deepEqual(await ticked(run.app), [`appearance-${choice}`]);
    const dark = choice === "system" ? now.macDark : choice === "dark";
    const colour = dark ? PAGE.dark : PAGE.light;
    // Made in that colour (no flash of the other while the page loads), and the page's own is the same.
    assert.deepEqual(now.windows, [colour], `the window is made ${dark ? "dark" : "light"}`);
    assert.equal(hex((await looks(run.page, "#view")).page), colour);
    const help = await openHelp(run.app);
    await help.emulateMedia({ colorScheme: null });
    assert.equal((await looks(help, "h1")).dark, dark, "Help opens in it too");
    assert.deepEqual((await inUse(run.app)).windows, [colour, colour], "and its window is made in it");
  }
});

test("a kept file that is broken or holds something else opens in Match the Mac, and the next choice mends it", async (t) => {
  const folder = scratchFolder(t);
  mkdirSync(join(folder, "app"), { recursive: true });
  for (const kept of ['{"appearance": "purple"}', "{ not json", '["dark"]']) {
    writeFileSync(keptFile(folder), kept);
    const run = await launchApp(t, { folder });
    assert.equal((await inUse(run.app)).source, "system", kept);
    assert.deepEqual(await ticked(run.app), ["appearance-system"], kept);
    await run.app.close();
  }
  writeFileSync(keptFile(folder), '{"appearance": "purple", "other": 1}');
  const run = await launchApp(t, { folder });
  await chooseMenu(run.app, "appearance-light");
  assert.deepEqual(JSON.parse(readFileSync(keptFile(folder), "utf8")), { appearance: "light", other: 1 }, "what else is in the file stays");
});

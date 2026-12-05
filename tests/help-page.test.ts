// Help in a window of its own (Batch 9, item 12; it was a page inside the
// main window before). Help > (the app's) Help opens it from the menu, with
// the main window open or closed. The person's tasks stay as they were behind it, and
// it has nothing of the main window. Asked for again, it is the one window.
// File > Close Window (Command-W) closes it, and the next launch doesn't
// bring it back. It is locked down as the main window is, and its words name
// the app by APP_NAME and say where things are as the code has them, with no
// em dash. Every window stays hidden and never takes focus.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ElectronApplication, Page } from "playwright-core";
import { appParts } from "../src/install/places.ts";
import { APP_ID, APP_NAME, COMMAND } from "../src/name.ts";
import { copiesFolder, databaseFile } from "../src/store/index.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp, ROOT } from "./helpers/window.ts";
import { chooseMenu, CLI, openTask, rowOf, storeHas, taskIn, TODAY, TOMORROW } from "./window-edit-helpers.ts";

/** The long dash, made from its code so this file doesn't carry one. */
const EM_DASH = String.fromCharCode(0x2014);

const HELP_URL = pathToFileURL(join(ROOT, "dist", "help.html")).href;
const MAIN_URL = pathToFileURL(join(ROOT, "dist", "index.html")).href;

/** Choose Help > (the app's) Help, and get the page of the window it opened. */
async function openHelp(app: ElectronApplication): Promise<Page> {
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.waitForLoadState("domcontentloaded");
  await help.locator("h1").waitFor({ state: "attached" });
  return help;
}

/**
 * Every window, the main one first: its page, and whether it is on screen or has the Mac's focus.
 * A window that is closing can still be listed after its page is gone, and reading it throws:
 * it is left out, so a wait looks again (Batch 23, B23-17).
 */
const windows = (app: ElectronApplication) =>
  app
    .evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().flatMap((w) => {
        try {
          if (w.isDestroyed() || w.webContents.isDestroyed()) return [];
          return [{ url: w.webContents.getURL(), visible: w.isVisible(), focused: w.isFocused() }];
        } catch {
          return [];
        }
      }),
    )
    .then((all) => all.sort((a, b) => Number(a.url !== MAIN_URL) - Number(b.url !== MAIN_URL)));

/** Choose a menu item as if the Help window were in front (what Command-W and the other keys do there). */
const chooseWithHelpInFront = (app: ElectronApplication, id: string) =>
  app.evaluate(({ BrowserWindow, Menu }, [itemId, url]) => {
    const help = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url)!;
    Menu.getApplicationMenu()!.getMenuItemById(itemId!)!.click(undefined, help, help.webContents);
  }, [id, HELP_URL]);

const helpText = (help: Page) => help.locator(".help-body").evaluate((el) => (el as HTMLElement).innerText);

test("Help opens in a window of its own, hidden and unfocused, with nothing of the main window, and the person's tasks stay as they were behind it", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the plumber", due: TODAY }) });
  await openTask(page, 1);

  const label = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("help")?.label);
  assert.equal(label, `${APP_NAME} Help`);
  const help = await openHelp(app);

  assert.equal(help.url(), HELP_URL, "only the app's own help page");
  assert.equal(await help.locator("h1").textContent(), `${APP_NAME} Help`);
  assert.equal(await help.title(), `${APP_NAME} Help`, "the window's title");
  // Nothing of the main window: no tabs, Add a task, Search, list, details or buttons.
  assert.equal(await help.locator("#top, #tabs, #tools, #view, #detail, input, textarea, button, [role='tab']").count(), 0);

  // The main window as it was: the same tab, the same open task, nothing changed.
  assert.equal(await page.locator("#tabs .tab[aria-selected='true']").getAttribute("data-tab"), "tasks");
  assert.equal(await page.locator("#detail-fields .edit").getAttribute("data-task-id"), "1");
  assert.equal(await rowOf(page, 1).count(), 1);
  assert.equal(await page.locator("#help").count(), 0, "no help page inside the main window any more");
  assert.equal(taskIn(store, 1).title, "Call the plumber");

  assert.deepEqual(await windows(app), [
    { url: MAIN_URL, visible: false, focused: false },
    { url: HELP_URL, visible: false, focused: false },
  ]);
});

test("asked for again, it is the one Help window; Command-W closes it and leaves the main window; and it opens again after", async (t) => {
  const { app, page } = await launchApp(t);
  await openHelp(app);
  await chooseMenu(app, "help");
  await chooseMenu(app, "help");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await windows(app)).length, 2, "still one Help window, and the main one");

  // Command-W, as the Mac hands the keys to Help, before the page or the menus see them.
  const stopped = await app.evaluate(({ BrowserWindow }, url) => {
    const help = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url)!;
    let prevented = false;
    const input = { type: "keyDown", key: "w", code: "KeyW", meta: true, alt: false, control: false, shift: false, isAutoRepeat: false };
    help.webContents.emit("before-input-event", { preventDefault: () => (prevented = true) }, input);
    return prevented;
  }, HELP_URL);
  assert.equal(stopped, true, "so File > Close Window never also closes the main window");
  await eventually(async () => (await windows(app)).length === 1, 5_000, "Help to close");
  assert.deepEqual(await windows(app), [{ url: MAIN_URL, visible: false, focused: false }], "the main window stays");
  assert.equal(await page.locator("#view").count(), 1);

  const again = await openHelp(app);
  assert.equal(again.url(), HELP_URL);
  assert.equal((await windows(app)).length, 2);
});

test("with Help in front, the main window's Undo and Find leave the person's tasks alone", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Pay the rent", due: TODAY }) });
  await openTask(page, 1);
  await page.keyboard.press("t");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "the defer");
  await openHelp(app);

  await chooseWithHelpInFront(app, "undo");
  await chooseWithHelpInFront(app, "find");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(taskIn(store, 1).deferUntil, TOMORROW, "not undone unseen");
  assert.notEqual(await page.evaluate(() => document.activeElement?.className ?? ""), "search-input", "the keys didn't go to Search");

  // From the main window, Undo works as ever.
  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.deferUntil === null, "the defer undone");
});

test("Help opens while the main window is closed, without bringing it back, and the next launch opens only the main window", async (t) => {
  const folder = scratchFolder(t);
  const first = await launchApp(t, { folder });
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await eventually(async () => (await windows(first.app)).length === 0, 5_000, "the main window to close");

  const help = await openHelp(first.app);
  assert.equal(await help.locator("h1").textContent(), `${APP_NAME} Help`);
  assert.deepEqual(await windows(first.app), [{ url: HELP_URL, visible: false, focused: false }], "only Help");
  await first.app.close();

  const second = await launchApp(t, { folder });
  await second.page.locator("#view").waitFor({ state: "attached" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(await windows(second.app), [{ url: MAIN_URL, visible: false, focused: false }], "Help isn't open again");
});

test("Help's window is locked down as the main one: the same settings, no bridge and no script, its page's rule refuses code and loads, and it can't be taken elsewhere", async (t) => {
  const outside = scratchFolder(t);
  writeFileSync(join(outside, "planted.js"), "document.body.dataset.file = 'ran';");
  writeFileSync(join(outside, "other.html"), "<!doctype html><title>Other</title>");
  const other = pathToFileURL(join(outside, "other.html")).href;
  const { app, page } = await launchApp(t);
  await page.locator("#view").waitFor({ state: "attached" });
  const help = await openHelp(app);

  // The settings each window runs with, as Electron itself holds them (a call its types leave out).
  const settings = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => {
      const p = (w.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> | null }).getLastWebPreferences();
      return {
        contextIsolation: p?.contextIsolation,
        sandbox: p?.sandbox,
        nodeIntegration: p?.nodeIntegration,
        webSecurity: p?.webSecurity,
        webviewTag: p?.webviewTag,
        insecure: p?.allowRunningInsecureContent,
      };
    }),
  );
  const locked = { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, insecure: false };
  assert.deepEqual(settings, [locked, locked]);

  // Nothing of Node, Electron or the bridge, no script, and no stylesheet but the app's.
  const has = await help.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return {
      node: ["require", "process", "module", "Buffer", "global", "__dirname", "ipcRenderer", "electron", "tasks"].filter((name) => typeof w[name] !== "undefined"),
      scripts: document.scripts.length,
      sheets: [...document.styleSheets].map((s) => s.href),
    };
  });
  assert.deepEqual(has, { node: [], scripts: 0, sheets: [pathToFileURL(join(ROOT, "dist", "style.css")).href] });

  // The main page's rule, with no script allowed at all.
  const rule = (p: Page) =>
    p.evaluate(() =>
      Object.fromEntries(
        document
          .querySelector<HTMLMetaElement>("meta[http-equiv='Content-Security-Policy']")!
          .content.split(";")
          .map((part) => part.trim().split(/\s+/))
          .map(([name, ...values]) => [name!, values.join(" ")]),
      ),
    );
  const [mainRule, helpRule] = [await rule(page), await rule(help)];
  assert.match(mainRule["script-src"]!, /^'sha256-/);
  assert.deepEqual(helpRule, { ...mainRule, "script-src": "'none'" });

  // Code and loads put straight into the page are refused.
  const tried = await help.evaluate(
    async ({ script }) => {
      const refused: string[] = [];
      document.addEventListener("securitypolicyviolation", (e) => refused.push(e.violatedDirective));
      let evaled = "ran";
      await new Promise<void>((done) =>
        setTimeout(() => {
          try {
            (0, eval)("1");
          } catch (e) {
            evaled = (e as Error).name;
          }
          done();
        }, 0),
      );
      const add = (html: string) => document.body.insertAdjacentHTML("beforeend", html);
      const inline = document.createElement("script");
      inline.textContent = "document.body.dataset.inline = 'ran'";
      document.body.append(inline);
      const file = document.createElement("script");
      file.src = script;
      document.body.append(file);
      add(`<img src="x" onerror="document.body.dataset.handler = 'ran'">`);
      add(`<img src="http://127.0.0.1:9/planted.png">`);
      add(`<iframe src="http://127.0.0.1:9/"></iframe>`);
      const fetched = await fetch("http://127.0.0.1:9/out").then(() => "sent", () => "refused");
      await new Promise((done) => setTimeout(done, 500));
      const d = document.body.dataset;
      return { evaled, fetched, ran: [d.inline, d.handler, d.file].filter(Boolean), refused: [...new Set(refused)].sort() };
    },
    { script: pathToFileURL(join(outside, "planted.js")).href },
  );
  assert.deepEqual(tried, {
    evaled: "EvalError",
    fetched: "refused",
    ran: [],
    refused: ["connect-src", "frame-src", "img-src", "script-src", "script-src-attr", "script-src-elem"],
  });

  // It can't be taken elsewhere, opens no window, and opens nothing in another app.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { opened: string[] }).opened = opened;
    shell.openExternal = async (url: string) => void opened.push(url);
    shell.openPath = async (path: string) => (opened.push(path), "");
  });
  const opened = await help.evaluate((to) => {
    const result = window.open(to) === null ? "refused" : "opened";
    setTimeout(() => (location.href = to), 0);
    const link = document.createElement("a");
    link.href = to;
    link.target = "_blank";
    document.body.append(link);
    link.click();
    return result;
  }, other);
  assert.equal(opened, "refused");
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.deepEqual((await windows(app)).map((w) => w.url), [MAIN_URL, HELP_URL]);
  assert.deepEqual(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened), []);

  // And every permission is refused, as in the main window (W-8).
  const states = await help.evaluate(async () => {
    const out: Record<string, string> = {};
    for (const name of ["camera", "microphone", "geolocation", "notifications", "clipboard-read"]) {
      out[name] = await navigator.permissions.query({ name: name as PermissionName }).then((s) => s.state, () => "not known here");
    }
    return out;
  });
  for (const [name, state] of Object.entries(states)) assert.notEqual(state, "granted", name);
});

test("the page names the app by APP_NAME, and its paths and file names are the ones the code uses", async (t) => {
  const { app, store } = await launchApp(t);
  const help = await openHelp(app);
  const text = await helpText(help);

  assert.ok(text.includes(APP_NAME));
  assert.ok(text.includes(appParts(join("/Applications", `${APP_NAME}.app`)).setup), "setup, where the installed app has it");
  const folder = `~/Library/Application Support/${APP_ID}`;
  assert.ok(text.includes(`${folder}/${basename(databaseFile(folder))}`), "the tasks file, where the store keeps it");
  assert.ok(text.includes(`${folder}/${basename(copiesFolder(folder))}`), "the daily copies' folder");
  // B8R-5: as README.md says, a day the app stays closed is copied too, by the half-hourly run of start-handoffs (Batch 14: whatever runs it).
  assert.ok(text.includes(`${COMMAND} start-handoffs makes it when it runs, so a day`), "copies made while the app is closed");
  assert.ok(!text.includes(`While ${APP_NAME} is open, it copies`), "not the old rule");
  assert.ok(text.includes(`${COMMAND} doctor`));
  // Batch 6: what undo does for a repeat and for Dismiss, and the month-end rule.
  assert.ok(text.includes("Command-Z undoes it"), "Command-Z undoes Dismiss");
  assert.ok(text.includes("the next one is taken back too"), "undoing a repeating finish");
  assert.ok(text.includes("back on the 31st the month after"), "a 31st keeps its day");
  // Batch 7 (fresh reader, R-6): the next one counts from its due day, so one done early doesn't come straight back.
  const next = "on the next day the rule gives after its due day, or after today if it was finished late.";
  assert.ok(text.includes(next), "when the next repeat comes");
  assert.ok(readFileSync(join(ROOT, "README.md"), "utf8").includes(next), "README.md says the same");
  // A daily copy's name, as the store makes one (the app may have made today's already, at start).
  store.makeDailyCopy();
  const made = readdirSync(copiesFolder(dirname(store.file))).find((name) => name.endsWith(".db"));
  assert.ok(made, "a daily copy is there");
  const shape = (name: string) => name.replace(/\d/g, "0");
  const example = /tasks-\d{4}-\d{2}-\d{2}\.db/.exec(text)?.[0];
  assert.ok(example, "the page shows what a copy is named");
  assert.equal(shape(example), shape(made));

  // The name is never typed in the help's own files: it comes from src/name.ts.
  const own = join(ROOT, "src", "renderer", "help");
  for (const file of readdirSync(own)) {
    assert.ok(!readFileSync(join(own, file), "utf8").includes(APP_NAME), `${file} doesn't type the name`);
  }
});

test("the diagram is in the window's own colours, light and dark", async (t) => {
  const { app } = await launchApp(t);
  const help = await openHelp(app);
  const colours = () =>
    help.evaluate(() => {
      // A token's colour, as the page computes it.
      const token = (name: string) => {
        const probe = document.createElement("div");
        probe.style.setProperty("color", `var(${name})`);
        document.body.append(probe);
        const rgb = getComputedStyle(probe).color;
        probe.remove();
        return rgb;
      };
      const box = document.querySelector(".help-diagram-store")!;
      const words = document.querySelector(".help-diagram-name")!;
      return { box: getComputedStyle(box).fill, tint: token("--accent-tint"), words: getComputedStyle(words).fill, ink: token("--ink") };
    });
  await help.emulateMedia({ colorScheme: "light" });
  const light = await colours();
  assert.equal(light.box, light.tint);
  assert.equal(light.words, light.ink);
  await help.emulateMedia({ colorScheme: "dark" });
  const dark = await colours();
  assert.equal(dark.box, dark.tint);
  assert.equal(dark.words, dark.ink);
  assert.notEqual(dark.box, light.box, "the file's box changes with the appearance");
});

test("no word on the page, or in README.md, has an em dash", async (t) => {
  const { app } = await launchApp(t);
  const help = await openHelp(app);
  // Everything, the diagram's words and the page's title included.
  const html = await help.evaluate(() => document.documentElement.outerHTML);
  assert.ok(html.length > 1_000, "the page has its words");
  assert.ok(!html.includes(EM_DASH), "no em dash on the help page");
  assert.ok(!readFileSync(join(ROOT, "README.md"), "utf8").includes(EM_DASH), "no em dash in README.md");
});

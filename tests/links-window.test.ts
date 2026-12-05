// Links in a task's notes, through the real app (Batch 9, item 8): what the
// window is given for a task, and the bridge's one way to open a link. The
// app runs hidden on a throwaway folder, with stand-ins for `open` and for
// Corillo: nothing real opens.
//
// - The details carry a task's links, and none for a task waiting for the person's OK.
// - The bridge opens a link only while the person's click is in effect. Called by the
//   page's own script with no click, it refuses, and nothing opens.
// - The app opens nothing by itself, and the menu has no way to.
// - A file set to open in an app of its own is refused in the window's notice (Batch 17, item 5).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication } from "playwright-core";
import { OPEN_WITH, XATTR } from "../src/links/files.ts";
import { OWN_APP_WORDS } from "../src/main/links.ts";
import { today } from "../src/store/index.ts";
import type { ActionResult, Detail } from "../src/window/contract.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { CLI } from "./window-edit-helpers.ts";

/** Run `code` in the page as its own script would, with no click or key press behind it. */
function pageScript<T>(app: ElectronApplication, code: string): Promise<T> {
  return app.evaluate(({ BrowserWindow }, js) => BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(js, false), code) as Promise<T>;
}

/** A home for the test: a Markdown file and a folder standing in for Corillo. */
function files(t: Parameters<typeof scratchFolder>[0]) {
  const home = scratchFolder(t);
  const spec = join(home, "spec.md");
  writeFileSync(spec, "# Spec\n");
  const corillo = join(home, "Corillo.app");
  mkdirSync(corillo);
  return { spec, corillo };
}

test("a task's details carry its links, the window opens one through the stand-in, and a waiting task has none", async (t) => {
  const stand = standIns(t);
  const { spec, corillo } = files(t);
  let mine = 0;
  let waiting = 0;
  const { page } = await launchApp(t, {
    env: { ...stand.env(), TASKS_CORILLO: corillo },
    prepare: (s) => {
      mine = s.addTask(CLI, { title: "Review the spec", notes: `Comment on it.\n${spec}\nSee https://example.com/guide too.` }).id;
      waiting = s.addTask(unwatchedRun(s).run, { title: "Planted", notes: `${spec}\nhttps://example.com/phish` }).id;
    },
  });

  const detail = (await page.evaluate((id) => window.tasks.detail(id), mine)) as Detail;
  assert.deepEqual(
    detail.links.map((l) => [l.kind, l.target, l.app, l.ownLine]),
    [
      ["file", spec, "Corillo", true],
      ["web", "https://example.com/guide", null, false],
    ],
  );
  const held = (await page.evaluate((id) => window.tasks.detail(id), waiting)) as Detail;
  assert.equal(held.task.waitingForOk, true);
  assert.deepEqual(held.links, [], "a task waiting for the person's OK has its links off");

  // page.evaluate counts as the person's click (Playwright marks it as a user's), so the bridge sends it on.
  const opened = await page.evaluate(([id, target]) => window.tasks.openLink(id as number, target as string), [mine, spec] as const);
  assert.deepEqual(opened, { ok: true });
  const web = await page.evaluate((id) => window.tasks.openLink(id, "https://example.com/guide"), mine);
  assert.deepEqual(web, { ok: true });
  const refused = await page.evaluate((id) => window.tasks.openLink(id, "https://example.com/phish"), waiting);
  assert.equal((refused as ActionResult).ok, false);
  assert.deepEqual(
    stand.openCalls().map((c) => c.args),
    [
      ["-a", corillo, spec],
      ["-u", "https://example.com/guide"],
    ],
  );
});

test("the page's own script, with no click behind it, can't open a link; nor does the app open one by itself", async (t) => {
  const stand = standIns(t);
  const { spec, corillo } = files(t);
  let id = 0;
  const { app } = await launchApp(t, {
    env: { ...stand.env(), TASKS_CORILLO: corillo },
    prepare: (s) => void (id = s.addTask(CLI, { title: "Review the spec", notes: `${spec}\nhttps://example.com/guide` }).id),
  });
  // Driven from the main process only: nothing here counts as a click in the page.
  await eventually(() => pageScript<boolean>(app, "typeof window.tasks === 'object' && document.readyState === 'complete'"), 10_000, "the page");
  const links = await pageScript<Detail>(app, `window.tasks.detail(${id})`).then((d) => d.links.length);
  assert.equal(links, 2, "the task has two links");
  const answers = await pageScript<ActionResult[]>(
    app,
    `Promise.all([window.tasks.openLink(${id}, ${JSON.stringify(spec)}), window.tasks.openLink(${id}, "https://example.com/guide")])`,
  );
  for (const answer of answers) assert.deepEqual(answer, { ok: false, code: "invalid", message: "A link opens only when you click it." });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(stand.openCalls(), [], "nothing was opened");
});

test("no menu item opens a link", async (t) => {
  const { app } = await launchApp(t);
  const items = await app.evaluate(({ Menu }) => {
    const out: string[] = [];
    const walk = (menu: Electron.Menu | null | undefined) => {
      for (const item of menu?.items ?? []) {
        out.push(`${item.id ?? ""} ${item.label ?? ""} ${item.role ?? ""}`);
        walk(item.submenu);
      }
    };
    walk(Menu.getApplicationMenu());
    return out;
  });
  assert.ok(items.length > 10, "the menu was read");
  // Task > Open Task (item 11's keys) opens the selected task in the window's own pane, not a link.
  // Task > Reopen (Batch 26, A-5) puts a finished task back on the list: "open" is in its word, not a link.
  const ownPane = new Set(["open-task", "reopen"]);
  for (const item of items) if (!ownPane.has(item.split(" ")[0]!)) assert.doesNotMatch(item, /link|url|browser|open|corillo/i, item);
  assert.ok(items.some((i) => i.startsWith("open-task ")), "the window's Open Task is still there");
  assert.ok(items.some((i) => i.startsWith("reopen Reopen")), "Reopen is still the menu's Reopen");
});

test("clicking the button of a file set to open in an app of its own says so in the notice, and nothing opens", async (t) => {
  const stand = standIns(t);
  const home = scratchFolder(t);
  const file = join(home, "lease-2025.pdf");
  writeFileSync(file, "%PDF-1.4\n");
  execFileSync(XATTR, ["-w", OPEN_WITH, "made-up app", file]);
  let id = 0;
  const { page } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => void (id = s.addTask(CLI, { title: "Read last year's lease", due: today(new Date()), notes: file }).id),
  });
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await page.click("#detail-fields .open-button");
  await eventually(async () => (await page.locator("#notice").textContent())?.includes(OWN_APP_WORDS), 5_000, "the refusal in the notice");
  assert.deepEqual(stand.openCalls(), [], "nothing was opened");
});

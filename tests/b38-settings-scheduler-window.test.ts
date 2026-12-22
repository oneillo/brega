// Batch 38, item 1: the hand-offs row in Settings, in the real app, hidden,
// on a made-up home folder with the stand-in launchctl and a made-up
// installed app (tests/helpers/launchctl-standin.ts): no test touches the
// real ~/Library/LaunchAgents or runs the real launchctl, and nothing takes
// the Mac's focus.
// - With nothing starting hand-offs, the row says so and the switch is off;
//   the person's click turns it on (the launch agent written and loaded), and
//   off again (unloaded, the file gone).
// - The heartbeat's job: off and greyed, saying the heartbeat already does it.
// - Something else ran it lately; Brega's own with the heartbeat's job on
//   after it (it steps aside, and can be turned off); no app to run.
// - The page's script alone can't switch it: only the person's click.
// - A load that fails says why, and the switch stays off.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { OWN_LABEL, ownPlist } from "../src/launch/own-scheduler.ts";
import { markHandoffsRan } from "../src/launch/scheduler.ts";
import { SCHEDULER_NOT_CLICKED, SCHEDULER_WORDS, schedulerRefused, type SettingsApi } from "../src/window/settings.ts";
import { launchctlStandIn, madeUpApp, type LaunchctlStandIn } from "./helpers/launchctl-standin.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { heartbeatHome, heartbeatTimer } from "./stranger-macs.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

const UID = String(process.getuid!());

/** The app, hidden, on a made-up home with the stand-in launchctl and, unless `noApp`, a made-up installed app. */
async function launch(t: TestContext, set: (standIn: LaunchctlStandIn, data: string) => void = () => {}, noApp = false) {
  const standIn = launchctlStandIn(t);
  const app = madeUpApp(t);
  const env = { ...standIn.env, ...(noApp ? {} : { TASKS_APPS_DIR: app.apps }) };
  const running = await launchApp(t, { env, prepare: (store) => set(standIn, join(store.file, "..")) });
  return { ...running, standIn, installed: app, file: join(standIn.agents, `${OWN_LABEL}.plist`) };
}

function withHeartbeat(standIn: LaunchctlStandIn): void {
  heartbeatHome(join(standIn.home, ".heartbeat"), true);
  heartbeatTimer(standIn.home, "com.someone.heartbeat", join(standIn.home, ".heartbeat"));
}

async function openSettings(app: ElectronApplication): Promise<Page> {
  await chooseMenu(app, "settings");
  const page = (await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings"))!;
  await page.waitForFunction(() => document.getElementById("scheduler")!.hasAttribute("data-state"));
  return page;
}

/** What the row shows. */
const row = (page: Page) =>
  page.evaluate(() => {
    const s = document.getElementById("scheduler-switch") as HTMLButtonElement;
    const said = document.getElementById("scheduler-said") as HTMLElement;
    return {
      heading: document.getElementById("scheduler-heading")!.textContent,
      label: document.getElementById("scheduler-label")!.textContent,
      on: s.getAttribute("aria-checked"),
      disabled: s.disabled,
      note: document.getElementById("scheduler-note")!.textContent,
      said: said.hidden ? null : said.textContent,
    };
  });

/** The person's click on the switch, and the answer drawn. */
async function click(page: Page, then: string): Promise<void> {
  await page.click("#scheduler-switch");
  await page.waitForFunction((on) => document.getElementById("scheduler-switch")!.getAttribute("aria-checked") === on || !(document.getElementById("scheduler-said") as HTMLElement).hidden, then);
}

/** The window's inside against the page's words: as tall as they are. */
async function fits(app: ElectronApplication, page: Page): Promise<void> {
  await eventually(async () => {
    const [inside, words] = await Promise.all([
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!.getContentSize()[1]),
      page.evaluate(() => Math.ceil(document.querySelector("main.settings")!.getBoundingClientRect().bottom)),
    ]);
    return inside === words;
  }, 5_000, "Settings to fit its words");
}

test("nothing starts them: the row says so, off; his click turns Brega's own on, loaded, and off again, leaving nothing", async (t) => {
  const { app, standIn, file } = await launch(t);
  const page = await openSettings(app);
  assert.deepEqual(await row(page), {
    heading: SCHEDULER_WORDS.heading,
    label: "Start hand-offs at their time",
    on: "false",
    disabled: false,
    note: "Handed-off tasks won't start on their own.",
    said: null,
  });
  assert.equal(await page.evaluate(() => document.getElementById("scheduler-switch")!.getAttribute("role")), "switch");
  assert.deepEqual(standIn.calls(), [], "opening Settings runs nothing");
  await fits(app, page);

  await click(page, "true");
  // No folder is chosen on this made-up Mac, so hand-offs wait for one (B40-5).
  assert.deepEqual(await row(page), { heading: "Hand-offs", label: SCHEDULER_WORDS.label, on: "true", disabled: false, note: SCHEDULER_WORDS.ownNoFolder, said: null });
  assert.ok(existsSync(file), "the launch agent is written");
  assert.deepEqual(standIn.calls().at(-1), ["launchctl", "bootstrap", `gui/${UID}`, file]);
  assert.deepEqual(standIn.loaded(), [OWN_LABEL]);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "scheduler-switch", "the switch keeps the keys");
  await fits(app, page);

  // Off with the keyboard: Space on the switch.
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.getElementById("scheduler-switch")!.getAttribute("aria-checked") === "false");
  assert.equal((await row(page)).note, SCHEDULER_WORDS.notes.none);
  assert.deepEqual(standIn.calls().at(-1), ["launchctl", "bootout", `gui/${UID}/${OWN_LABEL}`]);
  assert.deepEqual(standIn.loaded(), []);
  assert.deepEqual(readdirSync(standIn.agents), [], "off leaves nothing behind");

  // Nothing was shown or took the focus.
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => [w.isVisible(), w.isFocused()])), [
    [false, false],
    [false, false],
  ]);
});

test("the heartbeat's job: off and greyed, saying the heartbeat already does it, and nothing can switch it on", async (t) => {
  const { app, standIn, file } = await launch(t, (s) => withHeartbeat(s));
  const page = await openSettings(app);
  assert.deepEqual(await row(page), { heading: "Hand-offs", label: SCHEDULER_WORDS.label, on: "false", disabled: true, note: "The heartbeat's job starts them on this Mac, so this stays off.", said: null });
  // Even a call that got past the greyed switch: the main process checks again.
  await page.evaluate(() => (document.getElementById("scheduler-switch") as HTMLButtonElement).removeAttribute("disabled"));
  await page.click("#scheduler-switch");
  await page.waitForFunction(() => (document.getElementById("scheduler-switch") as HTMLButtonElement).disabled);
  assert.ok(!existsSync(file));
  assert.deepEqual(standIn.calls(), []);
});

test("something else ran it lately; Brega's own with the heartbeat's job on after it, which can still be turned off; and no app to run", async (t) => {
  const other = await launch(t, (_s, data) => markHandoffsRan(data));
  const otherPage = await openSettings(other.app);
  assert.deepEqual(await row(otherPage), { heading: "Hand-offs", label: SCHEDULER_WORDS.label, on: "false", disabled: false, note: "Something else on this Mac checked for them in the last 2 hours. Turn this on only if that stops.", said: null });

  const aside = await launch(t, (s) => {
    mkdirSync(s.agents, { recursive: true });
    writeFileSync(join(s.agents, `${OWN_LABEL}.plist`), ownPlist("/Applications/Brega.app/Contents/Resources/app/bin/tasks"));
    withHeartbeat(s);
  });
  const asidePage = await openSettings(aside.app);
  assert.deepEqual(await row(asidePage), { heading: "Hand-offs", label: SCHEDULER_WORDS.label, on: "true", disabled: false, note: "The heartbeat's job starts them, so Brega's own steps aside. You can turn this off.", said: null });
  await click(asidePage, "false");
  assert.equal((await row(asidePage)).note, SCHEDULER_WORDS.notes.heartbeat);
  assert.ok(!existsSync(aside.file));

  const none = await launch(t, () => {}, true);
  const nonePage = await openSettings(none.app);
  assert.deepEqual(await row(nonePage), { heading: "Hand-offs", label: SCHEDULER_WORDS.label, on: "false", disabled: true, note: "Handed-off tasks won't start on their own. To turn this on, put Brega in Applications first.", said: null });
});

test("the page's script alone can't switch it, and a load that fails says why with the switch left off", async (t) => {
  const { app, standIn, file } = await launch(t);
  // Run as the page's own script, with no click or key press in effect: nothing here goes through
  // Playwright's page calls first, which count as a press.
  const script = <T>(code: string) =>
    app.evaluate(({ BrowserWindow }, js) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))?.webContents.executeJavaScript(js, false), code) as Promise<T>;
  await chooseMenu(app, "settings");
  await eventually(() => script<boolean | undefined>("document.getElementById('scheduler').hasAttribute('data-state')"), 5_000, "Settings");
  const shown = await script<Awaited<ReturnType<SettingsApi["switchScheduler"]>>>("window.settings.switchScheduler(true)");
  assert.equal(shown.message, SCHEDULER_NOT_CLICKED);
  assert.equal(shown.on, false);
  assert.ok(!existsSync(file));
  assert.deepEqual(standIn.calls(), []);
  const page = (await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings"))!;

  standIn.failing("bootstrap");
  await click(page, "true");
  assert.deepEqual(await row(page), {
    heading: "Hand-offs",
    label: SCHEDULER_WORDS.label,
    on: "false",
    disabled: false,
    note: SCHEDULER_WORDS.notes.none,
    said: schedulerRefused(true, "launchctl couldn't load it (Bootstrap failed: 5: Input/output error)"),
  });
  assert.equal(said(await row(page)), "Couldn't turn it on: launchctl couldn't load it (Bootstrap failed: 5: Input/output error). Nothing was changed.");
  assert.ok(!existsSync(file));
  await fits(app, page);
});

const said = (r: { said: string | null }) => r.said;

// Batch 39, the scheduler builder's two lines in Settings, in the real app,
// hidden, on a made-up home with the stand-in launchctl and a made-up
// installed app: no real ~/Library/LaunchAgents or launchctl, and nothing
// takes the Mac's focus.
// - B39-3: while the last check of hand-offs couldn't read Claude Code's
//   usage, the hand-offs row says so under who starts them.
// - B39-5: a work folder chosen and since gone is named, under "Your home
//   folder", told apart from none chosen.
// Both lines go once the cause is gone.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { OWN_LABEL, OWN_RUN_ENV, ownPlist, ranMark } from "../src/launch/own-scheduler.ts";
import { markHandoffsRan } from "../src/launch/scheduler.ts";
import { WORK_FOLDER_FILE } from "../src/launch/setup.ts";
import { SCHEDULER_WORDS, WORK_FOLDER_WORDS } from "../src/window/settings.ts";
import { launchctlStandIn, madeUpApp } from "./helpers/launchctl-standin.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

async function openSettings(app: ElectronApplication): Promise<Page> {
  await chooseMenu(app, "settings");
  const page = (await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings"))!;
  await page.waitForFunction(() => document.getElementById("scheduler")!.hasAttribute("data-state") && document.getElementById("work-note")!.textContent !== "");
  return page;
}

/** The lines, as you see them: null for one that is hidden. */
const lines = (page: Page) =>
  page.evaluate(() => {
    const shown = (id: string) => {
      const p = document.getElementById(id) as HTMLElement;
      return p.hidden ? null : p.textContent;
    };
    return {
      folder: document.getElementById("work-folder")!.textContent,
      note: document.getElementById("work-note")!.textContent,
      lost: shown("work-lost"),
      who: document.getElementById("scheduler-note")!.textContent,
      held: shown("scheduler-held"),
    };
  });

test("Settings names a work folder chosen and since gone, and says hand-offs wait while usage couldn't be read; both go once the cause is gone", async (t) => {
  const standIn = launchctlStandIn(t);
  const installed = madeUpApp(t);
  let data = "";
  const { app } = await launchApp(t, {
    env: { ...standIn.env, TASKS_APPS_DIR: installed.apps },
    prepare: (store) => {
      data = join(store.file, "..");
      // Brega's own scheduler is on, and its last run couldn't read usage.
      mkdirSync(standIn.agents, { recursive: true });
      writeFileSync(join(standIn.agents, `${OWN_LABEL}.plist`), ownPlist(installed.command));
      markHandoffsRan(data, ranMark({ [OWN_RUN_ENV]: "1" }), "usage-unread");
      // You chose ~/Projects, then renamed it.
      writeFileSync(join(data, WORK_FOLDER_FILE), "~/Projects\n");
    },
  });
  const page = await openSettings(app);
  assert.deepEqual(await lines(page), {
    folder: WORK_FOLDER_WORDS.home,
    note: WORK_FOLDER_WORDS.homeNote,
    lost: "Your work folder, ~/Projects, isn't there any more. Sessions you start work in your home folder until you choose one.",
    // Hand-offs wait for a folder, so the switch's line doesn't say they start (B40-5).
    who: SCHEDULER_WORDS.ownNoFolder,
    held: "At the last check, Claude Code's usage couldn't be read, so hand-offs wait. Is it signed in with your plan?",
  });
  // VoiceOver hears both with the control they are about.
  assert.equal(await page.getAttribute("#work-choose", "aria-describedby"), "work-lost work-note");
  assert.equal(await page.getAttribute("#scheduler-switch", "aria-describedby"), "scheduler-note scheduler-held");

  // The folder is back, and the next check held nothing: read again as the window comes forward.
  mkdirSync(join(standIn.home, "Projects"));
  markHandoffsRan(data, ranMark({ [OWN_RUN_ENV]: "1" }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() => document.getElementById("work-folder")!.textContent === "~/Projects");
  await eventually(async () => (await lines(page)).held === null, 5_000, "the held line to go");
  assert.deepEqual(await lines(page), { folder: "~/Projects", note: WORK_FOLDER_WORDS.chosenNote, lost: null, who: SCHEDULER_WORDS.notes.own, held: null });
});

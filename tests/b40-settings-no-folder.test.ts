// Batch 40, B40-5: with no folder chosen for sessions to work in (how every
// new Mac starts), Settings said under the folder that hand-offs won't start,
// and under the switch, on, that Brega "starts the ones that are due". Now,
// while no folder is chosen, the switch's line says hand-offs wait until you
// choose one above; once you choose one, the line says they start, without
// Settings being opened again.
// The real app, hidden, on a made-up home with the stand-in launchctl and a
// made-up installed app, the Mac's folder picker stood in: nothing real is
// touched, and nothing takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { OWN_LABEL, ownPlist } from "../src/launch/own-scheduler.ts";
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

const lines = (page: Page) =>
  page.evaluate(() => ({
    folder: document.getElementById("work-folder")!.textContent,
    note: document.getElementById("work-note")!.textContent,
    on: document.getElementById("scheduler-switch")!.getAttribute("aria-checked"),
    who: document.getElementById("scheduler-note")!.textContent,
  }));

test("with no folder chosen, the switch's line says hand-offs wait until he chooses one above; once chosen, that they start", async (t) => {
  const standIn = launchctlStandIn(t);
  const installed = madeUpApp(t);
  mkdirSync(join(standIn.home, "Projects"), { recursive: true });
  const { app } = await launchApp(t, {
    env: { ...standIn.env, TASKS_APPS_DIR: installed.apps },
    prepare: () => {
      // Brega's own scheduler is on; no folder is chosen.
      mkdirSync(standIn.agents, { recursive: true });
      writeFileSync(join(standIn.agents, `${OWN_LABEL}.plist`), ownPlist(installed.command));
    },
  });
  const page = await openSettings(app);
  assert.deepEqual(await lines(page), {
    folder: WORK_FOLDER_WORDS.home,
    note: WORK_FOLDER_WORDS.homeNote,
    on: "true",
    who: "Brega checks every 30 minutes, also while its window is closed, but hand\u2011offs wait until you choose a folder above.",
  });
  assert.doesNotMatch((await lines(page)).who!, /starts/, "no promise that they start");

  // You choose ~/Projects in the Mac's picker (stood in): the line under the switch follows at once.
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [`${process.env.HOME}/Projects`] })) as typeof dialog.showOpenDialog;
  });
  await page.click("#work-choose");
  await page.waitForFunction(() => document.getElementById("work-folder")!.textContent === "~/Projects");
  assert.deepEqual(await lines(page), { folder: "~/Projects", note: WORK_FOLDER_WORDS.chosenNote, on: "true", who: SCHEDULER_WORDS.notes.own });
  assert.match(SCHEDULER_WORDS.notes.own, /starts the ones that are due\.$/);
});

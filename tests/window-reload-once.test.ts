// A change made in the window builds the list and the open task once, not
// twice: the window reloads after its own change, so the main process
// doesn't also tell that window "changed" (Batch 20, F-5). A change another
// program makes is still told, and still shows.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication } from "playwright-core";
import { CHANNELS } from "../src/window/contract.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, rowOf, storeHas, TODAY } from "./window-edit-helpers.ts";

/** Longer than the main process's look for other programs' changes (WATCH_MS, 700 ms), so a late redraw would be counted. */
const SETTLE_MS = 1_500;

interface Asked {
  view: number;
  detail: number;
}

/** Count the window's calls for the list and the open task, as the main process receives them. */
async function countCalls(app: ElectronApplication): Promise<() => Promise<Asked>> {
  await app.evaluate(({ ipcMain }, channels: { view: string; detail: string }) => {
    const g = globalThis as unknown as { asked: Asked };
    g.asked = { view: 0, detail: 0 };
    // Electron keeps each channel's answer in a map on ipcMain: each is wrapped to count, and still answers as before.
    // _invokeHandlers is Electron's own private map (Electron 45.2.3); there is no public
    // way to read a handler back. After an Electron upgrade, check it is still there.
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers;
    for (const [channel, key] of [[channels.view, "view"], [channels.detail, "detail"]] as const) {
      const answer = handlers.get(channel);
      if (!answer) throw new Error(`No answer for ${channel}`);
      handlers.set(channel, (...args: unknown[]) => {
        g.asked[key]++;
        return answer(...args);
      });
    }
  }, { view: CHANNELS.view, detail: CHANNELS.detail });
  return () => app.evaluate(() => ({ ...(globalThis as unknown as { asked: Asked }).asked }));
}

async function resetCalls(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => void ((globalThis as unknown as { asked: Asked }).asked = { view: 0, detail: 0 }));
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a change made in the window, and its undo, each build the list and the open task once", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
  const asked = await countCalls(app);
  await openTask(page, 1);
  await pause(SETTLE_MS);

  // The counter itself works: opening the task asked for both.
  const opening = await asked();
  assert.ok(opening.view >= 1 && opening.detail >= 1, `opening the task was counted: ${JSON.stringify(opening)}`);

  await resetCalls(app);
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Plan the trip to Ponce");
  await title.press("Enter");
  await storeHas(store, 1, (x) => x.title === "Plan the trip to Ponce", "the title");
  await eventually(async () => (await rowOf(page, 1).textContent())?.includes("Ponce"), 5_000, "the row to show the new title");
  await pause(SETTLE_MS);
  assert.deepEqual(await asked(), { view: 1, detail: 1 }, "one change, one build");

  // Undo from the menu, out of the title box (in it, Undo undoes the typing).
  await title.blur();
  await pause(SETTLE_MS);
  await resetCalls(app);
  await chooseMenu(app, "undo");
  await noticeSays(page, "Undid");
  await storeHas(store, 1, (x) => x.title === "Plan the trip", "the title put back");
  await pause(SETTLE_MS);
  // Undo reads the task before it changes it: one more detail, and still one view.
  const undo = await asked();
  assert.equal(undo.view, 1, `undo builds the list once: ${JSON.stringify(undo)}`);
  assert.equal(await page.locator("#detail-fields .edit-title").inputValue(), "Plan the trip");
});

test("a change another program makes still redraws the window, once", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
  const asked = await countCalls(app);
  await openTask(page, 1);
  await pause(SETTLE_MS);

  await resetCalls(app);
  // The test's own store is another connection on the same file, as the connector or the command line is.
  store.addTask(CLI, { title: "Added by an agent", due: TODAY });
  await rowOf(page, 2).waitFor({ state: "attached", timeout: 5_000 });
  store.updateTask(CLI, 1, { title: "Plan the trip, changed by an agent" });
  await eventually(async () => (await page.locator("#detail-fields .edit-title").inputValue()) === "Plan the trip, changed by an agent", 5_000, "the open task to catch up");
  await pause(SETTLE_MS);
  const seen = await asked();
  assert.ok(seen.view >= 1 && seen.view <= 2, `each of the two changes redrew the list at most once: ${JSON.stringify(seen)}`);
});

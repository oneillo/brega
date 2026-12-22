// Batch 40 read: Return pressed twice on Approve in the details of a task
// waiting for your OK. Approve leaves the keys on Start (Batch 11, G-4), and
// landOn only drops the repeats of a key held down as they land
// (src/renderer/keys/land.ts): a second press goes to Start. Approving says
// an agent may be started on the task; it must not start one.
//
// The real window, hidden, on a throwaway data folder, with the stand-ins for
// Rex and Claude Code: it never takes the Mac's focus and starts no real agent.
import test from "node:test";
import assert from "node:assert/strict";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import type { Actor } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("B40: Return twice on Approve approves the task and starts no agent", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  let id = 0;
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      // A task a hand-off nobody watched made: it waits for your OK.
      const inbox = s.addTask(YOU, { title: "Sort the inbox" });
      s.handOff(YOU, inbox.id, "claude");
      const { session } = s.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true });
      const run: Actor = { kind: "started session", via: "connector", session };
      id = s.addTask(run, { title: "Renew both passports before March", notes: "Both expire in March." }).id;
      s.endSession(YOU, session.id);
    },
  });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  await page.locator(`.row[data-task-id='${id}']`).waitFor({ state: "attached" });
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  const approve = page.locator("#detail button", { hasText: "Approve" }).first();
  await approve.waitFor({ state: "visible" });
  await approve.focus();
  // Past the moment a button newly under the pointer or the keys does nothing.
  await page.waitForTimeout(900);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  await page.keyboard.press("Enter");
  await eventually(() => store.getTask(YOU, id).waitingForOk === false, 5_000, "the first Return approves it");
  await page.waitForTimeout(1500);
  const keysOn = await page.evaluate(() => {
    const el = document.activeElement;
    return el === null || el === document.body ? "nothing" : `${el.tagName.toLowerCase()}.${String(el.className)} "${el.textContent?.trim().slice(0, 30)}"`;
  });
  assert.deepEqual(
    [store.getTask(YOU, id).status, store.sessions(YOU, { taskId: id }).length, stand.rexCalls().length],
    ["open", 0, 0],
    `after Return twice on Approve, the task is approved, still open, and no agent was started (the keys are on ${keysOn})`,
  );
});

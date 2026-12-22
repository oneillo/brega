// Batch 40 read: Return pressed twice on Reopen in an opened task's details
// (Review, Finished by agents). Reopen puts the task back on your list, and
// its details then show Start where Reopen was. The second Return must start
// nothing: pressed twice, Reopen acts once.
//
// The real window, hidden, on a throwaway data folder, with the stand-ins for
// Rex and Claude Code: it never takes the Mac's focus and starts no real agent.
import test from "node:test";
import assert from "node:assert/strict";
import { standIns } from "./helpers/launch-standins.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("B40: Return twice on Reopen, in the details, reopens the task and starts no agent", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  let id = 0;
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      id = s.addTask(OWN, { title: "Summarise the reading notes" }).id;
      s.finishTask(OWN, id, "Wrote the summary.");
    },
  });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  await page.locator(`.row[data-task-id='${id}']`).waitFor({ state: "attached" });
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  const reopen = page.locator("#detail button", { hasText: "Reopen" }).first();
  await reopen.waitFor({ state: "visible" });
  await reopen.focus();
  // Past the moment a button newly under the keys does nothing.
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  await page.keyboard.press("Enter");
  await eventually(() => store.getTask(YOU, id).status !== "done", 5_000, "the first Return reopens it");
  await page.waitForTimeout(1500);
  const keysOn = await page.evaluate(() => {
    const el = document.activeElement;
    return el === null || el === document.body ? "nothing" : `${el.tagName.toLowerCase()}.${String(el.className)} "${el.textContent?.trim().slice(0, 30)}"`;
  });
  assert.deepEqual(
    [store.getTask(YOU, id).status, store.sessions(YOU, { taskId: id }).length, stand.rexCalls().length],
    ["open", 0, 0],
    `after Return twice on Reopen, the task is open and no agent was started (the keys are on ${keysOn})`,
  );
});

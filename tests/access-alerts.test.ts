// Batch 11, G-11 (access review A-4): what goes wrong is said to VoiceOver as
// it appears, not only shown. A Start that fails is an alert when its line
// appears, and only then: drawn again for another reason, it isn't said
// again. "Not a day" under a day box is an alert too, said as it shows,
// wherever the keys are by then. Read from Chromium's accessibility tree
// (helpers/access-tree.ts); VoiceOver itself is never turned on.
import test from "node:test";
import assert from "node:assert/strict";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { launchApp } from "./helpers/window.ts";
import { CLI, openTask, TODAY } from "./window-edit-helpers.ts";

test("a failed Start is an alert as it appears, and isn't said again when the pane is drawn again", async (t) => {
  const stand = standIns(t);
  stand.rexMode({ fail: ["new", "window new"] });
  const { page } = await launchApp(t, { env: stand.env(), prepare: (s) => void s.addTask(CLI, { title: "Draft the blog intro", due: TODAY }) });
  await openTask(page, 1);
  await page.click("#detail-start .start-button");
  await page.locator("#detail-start .start-said").waitFor({ state: "attached", timeout: 10_000 });
  const box = await nodeFor(page, await axTree(page), "#detail-start .start-failed");
  assert.equal(box?.role, "alert", "said as it appears");
  assert.equal(box?.props.live, "assertive");

  // The window comes back to the front: Start's agents are read again and the
  // row drawn afresh. The line is the same one, not a new alert to be said again.
  await page.evaluate(() => {
    (document.querySelector("#detail-start .start-failed") as HTMLElement & { seen?: boolean }).seen = true;
    (document.querySelector("#detail-start .task-actions") as HTMLElement & { old?: boolean }).old = true;
    window.dispatchEvent(new Event("focus"));
  });
  await page.waitForFunction(() => !(document.querySelector("#detail-start .task-actions") as HTMLElement & { old?: boolean }).old, undefined, { timeout: 5_000 });
  assert.equal(await page.evaluate(() => (document.querySelector("#detail-start .start-failed") as HTMLElement & { seen?: boolean }).seen === true), true, "the same line");
  const again = await nodeFor(page, await axTree(page), "#detail-start .start-failed");
  assert.equal(again?.id, box?.id, "the same node to VoiceOver: nothing new to say");
  assert.match((await page.locator("#detail-start .start-said").textContent()) ?? "", /didn't start/, "still shown");
});

test("\"Not a day\" under a day box is an alert as it shows", async (t) => {
  const { page } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Renew passports", due: TODAY }) });
  await openTask(page, 1);
  const due = page.locator('#detail-fields .edit-day[aria-label="Due"]');
  await due.fill("someday");
  await due.press("Tab");
  await page.locator("#detail-fields .edit-field-due .edit-day-bad:not([hidden])").waitFor({ state: "attached", timeout: 5_000 });
  const line = await nodeFor(page, await axTree(page), "#detail-fields .edit-field-due .edit-day-bad");
  assert.equal(line?.role, "alert");
  assert.equal(line?.props.live, "assertive");
});

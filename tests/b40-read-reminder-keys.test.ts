// Batch 40 read, finding on the keys after Approve and Dismiss in an opened
// waiting reminder (src/renderer/waiting/reminders.ts): both take the opened
// view off the screen, and the keys with it. They must land somewhere in the
// window (the next row in Review, say), as Dismiss on a row leaves them on
// the next row and Approve on a task leaves them on Start.
//
// The real window, hidden, on a throwaway data folder, with the stand-in for
// Reminders: it never takes the Mac's focus and never reaches your Reminders.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays, today } from "../src/store/index.ts";
import { launchWithReminders, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const TOMORROW = addDays(today(new Date()), 1);

const keysOn = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el === null || el === document.body ? "nothing" : `${el.tagName.toLowerCase()}.${String(el.className)}`;
  });

/** Review, with two reminders waiting, the first one opened by the keys and the keys on its Approve. */
async function onApprove(t: test.TestContext): Promise<Page> {
  const { page } = await launchWithReminders(t, {
    reminders: async (store) => {
      const run = unwatchedRunOn(store, "Plan the week");
      await waitingReminder(store, run, "personal", { title: "Pick up the cake", day: TOMORROW });
      await waitingReminder(store, run, "personal", { title: "Take the bins out", day: TOMORROW });
    },
  });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "review");
  await page.focus("#tabs [data-tab='review']");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "visible" });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.dataset.focusKey?.startsWith("approve:reminder-") === true);
  // Past the moment a button newly under the keys does nothing.
  await page.waitForTimeout(700);
  return page;
}

test("B40: Approve on an opened reminder, by the keys, leaves them somewhere in the window", async (t) => {
  const page = await onApprove(t);
  await page.keyboard.press("Enter");
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  assert.notEqual(await keysOn(page), "nothing", "after Approve, the keys are on something in the window");
});

test("B40: Dismiss in an opened reminder, by the keys, leaves them somewhere in the window", async (t) => {
  const page = await onApprove(t);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Dismiss", "Tab from Approve: the opened view's Dismiss");
  await page.keyboard.press("Enter");
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  assert.notEqual(await keysOn(page), "nothing", "after Dismiss, the keys are on something in the window");
});

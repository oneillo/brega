// Batch 37, item 3: a quick double Return on an open waiting reminder's row
// can't approve it. The first Return takes the keys onto Approve; Approve
// then waits the half-second an answer to a decision waits (B36-S9), so the
// second press sends nothing. In the real app, hidden, on a throwaway data
// folder with the stand-in for Reminders: nothing reaches Apple Reminders,
// nothing takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { eventually } from "./helpers/window.ts";
import { launchWithReminders, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import type { Actor } from "../src/store/index.ts";

test("on an open waiting reminder's row, a quick double Return doesn't approve it; a later Return on Approve does", async (t) => {
  let id = 0;
  let run: Actor | null = null;
  const { page, standIn } = await launchWithReminders(t, {
    prepare: (store) => void (run = unwatchedRunOn(store, "Plan the family week")),
    reminders: async (store) => void (id = (await waitingReminder(store, run!, "personal", { title: "Pick up the cake" })).id),
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  const row = page.locator(`.row[data-reminder-id="${id}"]`);
  const pane = page.locator("#detail-reminder");
  const added = () => standIn.calls().filter((c) => c.op === "add");
  await row.locator(".row-title").click();
  await pane.locator(".reminder-open").waitFor({ state: "visible", timeout: 5_000 });
  await page.waitForTimeout(600);
  // The keys on its row: Return takes them onto Approve, and a quick second Return would press it.
  await row.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  assert.deepEqual(added(), [], "a double Return sent it to Reminders");
  assert.equal(await row.count(), 1, "it still waits for his OK");
  // Past the pause, Return on Approve sends it.
  const keysOn = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.focusKey ?? "");
  assert.equal(await keysOn(), `approve:reminder-${id}`);
  await page.keyboard.press("Enter");
  await eventually(async () => added().length === 1, 5_000, "sent once Approve is pressed past the pause");
});

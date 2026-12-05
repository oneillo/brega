// Batch 39, B39-2, in the real app, hidden, on a throwaway data folder with
// two made-up lists picked and the stand-in for Reminders: a waiting
// reminder whose send never came back (the app closed mid-send an hour ago)
// says so in one line on its row and in the opened view, and Dismiss takes
// it out. Nothing reaches Apple Reminders and nothing takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Page } from "playwright-core";
import { STALE_SEND_LINE } from "../src/renderer/waiting/words.ts";
import type { Actor } from "../src/store/index.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { launchWithReminders, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";
import { noticeSays } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

const reminderRow = (page: Page, id: number) => page.locator(`.row[data-reminder-id="${id}"]`);
const pane = (page: Page) => page.locator("#detail-reminder");

test("B39-2: a send that never came back says so on its row and in the opened view, and Dismiss takes it out", async (t) => {
  const folder = scratchFolder(t);
  let run: Actor | null = null;
  let id = 0;
  const { page, standIn } = await launchWithReminders(t, {
    folder,
    prepare: (store) => void (run = unwatchedRunOn(store, "Plan the family week")),
    reminders: async (store) => {
      id = (await waitingReminder(store, run!, "personal", { title: "Call the plumber" })).id;
      // An Approve began an hour ago and never came back: the app closed while it sent.
      const db = new DatabaseSync(join(folder, "tasks.db"));
      try {
        db.prepare("UPDATE waiting_reminders SET sending_at = ? WHERE id = ?").run(new Date(Date.now() - 60 * 60_000).toISOString(), id);
      } finally {
        db.close();
      }
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");

  const row = reminderRow(page, id);
  await row.waitFor({ state: "attached" });
  assert.equal(await row.locator(".row-failure").textContent(), STALE_SEND_LINE);
  assert.ok(((await row.getAttribute("aria-label")) ?? "").endsWith(`, ${STALE_SEND_LINE}`));

  await row.locator(".row-title").click();
  await pane(page).locator(".reminder-open").waitFor({ state: "visible", timeout: 5_000 });
  assert.equal(await pane(page).locator(".reminder-failure").textContent(), STALE_SEND_LINE);

  await page.mouse.move(2, 2);
  await pane(page).locator(".reminder-dismiss").click();
  await noticeSays(page, `Dismissed "Call the plumber". It won't go to Reminders.`);
  await row.waitFor({ state: "detached" });
  assert.deepEqual(standIn.calls(), [], "nothing reached Reminders");
});

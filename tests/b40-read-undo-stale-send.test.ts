// Batch 40 read, B40 finding on Undo after Dismiss (src/store/approve.ts,
// undoDismissReminder): a waiting reminder whose send never came back says
// "Check Reminders before you approve it again." Dismissed and brought back
// with the notice's Undo, it must still say so: it may be in Reminders
// already, and a plain Approve would add it twice.
import test from "node:test";
import assert from "node:assert/strict";
import type { RemindersBridge } from "../src/reminders/types.ts";
import { approveReminder, dismissReminder, SENDING_STALE_MS, undoDismissReminder, waitingReminders } from "../src/store/approve.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";
import { picked, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";

/** A bridge whose send never comes back: the app quit while the helper was asked. */
const NEVER: RemindersBridge = { add: () => new Promise<never>(() => {}) } as unknown as RemindersBridge;

test("B40: Undo after dismissing a reminder whose send never came back keeps its warning", async (t) => {
  const { store, clock, folder } = scratchStore(t);
  picked(t, folder);
  const run = unwatchedRunOn(store, "Plan the week");
  const added = await waitingReminder(store, run, "personal", { title: "Call the plumber" });
  const [seen] = waitingReminders(store, window);
  void approveReminder(store, NEVER, window, seen!.id, seen!.updatedAt);
  await new Promise((r) => setTimeout(r, 50));
  clock.advance(SENDING_STALE_MS);
  assert.equal(waitingReminders(store, window)[0]!.staleSend, true, "before Dismiss, its row says the send never came back");

  const dismissed = dismissReminder(store, window, added.id);
  undoDismissReminder(store, window, dismissed);

  const [back] = waitingReminders(store, window);
  assert.equal(back!.id, added.id, "Undo brought it back");
  assert.equal(back!.staleSend, true, "brought back, it still says to check Reminders before approving it again");
});

// Batch 40 review, B40R-2: the clock moved back after a send that never came
// back, so the reminder's send time is later than now. Dismiss allows it
// (B39-2), and Undo must bring it back too, still saying to check Reminders.
test("B40R-2: Undo brings back a reminder whose stale send time is later than now", async (t) => {
  const { store, clock, folder } = scratchStore(t);
  picked(t, folder);
  const run = unwatchedRunOn(store, "Plan the week");
  const added = await waitingReminder(store, run, "personal", { title: "Call the plumber" });
  const [seen] = waitingReminders(store, window);
  void approveReminder(store, NEVER, window, seen!.id, seen!.updatedAt);
  await new Promise((r) => setTimeout(r, 50));
  clock.advance(-60 * 60_000);
  assert.equal(waitingReminders(store, window)[0]!.staleSend, true, "with the clock moved back, the send counts as never come back");

  const dismissed = dismissReminder(store, window, added.id);
  undoDismissReminder(store, window, dismissed);

  const [back] = waitingReminders(store, window);
  assert.equal(back?.id, added.id, "Undo brought it back");
  assert.equal(back!.staleSend, true, "brought back, it still says to check Reminders before approving it again");
});

// Batch 39, B39-2: a waiting reminder whose send never came back (Brega
// quit while Approve was sending it) can be dismissed once the send is
// stale, as it can already be approved again, by one shared rule. Its row
// says so in one line. A send still under way still can't be dismissed, and
// the agent's withdraw stays as it was: a send that began, stale or not,
// takes the reminder out of its session's hands.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { buildView } from "../src/main/views.ts";
import { APP_NAME } from "../src/name.ts";
import { readChosenLists, type RemindersBridge } from "../src/reminders/types.ts";
import { approveReminder, dismissReminder, SENDING_STALE_MS, waitingReminders } from "../src/store/approve.ts";
import { deleteReminder } from "../src/store/reminders.ts";
import { reminderRowName, STALE_SEND_LINE } from "../src/renderer/waiting/words.ts";
import { MINUTE, scratchStore, window } from "./helpers/store-setup.ts";
import { picked, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";

/** A bridge whose send never comes back: Brega quit while the helper was asked. */
const NEVER: RemindersBridge = { add: () => new Promise<never>(() => {}) } as unknown as RemindersBridge;

async function stuckSend(t: TestContext) {
  const { store, clock, folder } = scratchStore(t);
  picked(t, folder);
  const run = unwatchedRunOn(store, "Plan the week");
  const added = await waitingReminder(store, run, "personal", { title: "Call the plumber" });
  const [seen] = waitingReminders(store, window);
  void approveReminder(store, NEVER, window, seen!.id, seen!.updatedAt);
  await new Promise((r) => setTimeout(r, 50));
  return { store, clock, folder, run, id: added.id };
}

test("B39-2: a send that never came back can be dismissed once it is stale", async (t) => {
  const { store, clock, id } = await stuckSend(t);
  clock.advance(24 * 60 * MINUTE);
  assert.doesNotThrow(() => dismissReminder(store, window, id));
  assert.deepEqual(waitingReminders(store, window), [], "it is gone");
});

test("B39-2: a send still under way can't be dismissed, up to the same moment Approve may try again", async (t) => {
  const { store, clock, id } = await stuckSend(t);
  assert.throws(() => dismissReminder(store, window, id), /is being sent to Reminders, so it can't be dismissed/);
  clock.advance(SENDING_STALE_MS - 1);
  assert.throws(() => dismissReminder(store, window, id), /is being sent/);
  clock.advance(1);
  assert.doesNotThrow(() => dismissReminder(store, window, id));
});

test("B39-2: a stale send says so on its row, in Review's view and in what VoiceOver reads", async (t) => {
  const { store, clock, folder, id } = await stuckSend(t);
  const row = () => buildView(store, window, { tab: "review" }, clock(), () => readChosenLists(folder)).groups.find((g) => g.key === "waiting")!.reminders!.find((r) => r.id === id)!;
  assert.equal(waitingReminders(store, window)[0]!.staleSend, false, "not while it may still be sending");
  assert.equal(row().staleSend, false);
  clock.advance(SENDING_STALE_MS);
  assert.equal(waitingReminders(store, window)[0]!.staleSend, true);
  assert.equal(row().staleSend, true);
  assert.equal(STALE_SEND_LINE, `${APP_NAME} closed while this was being sent. Check Reminders before you approve it again.`);
  assert.ok(reminderRowName(row(), "2026-11-12").endsWith(`, ${STALE_SEND_LINE}`));
});

test("B39-2: the agent's withdraw stays as it was: a send that began, stale or not, can't be withdrawn", async (t) => {
  const { store, clock, run, id } = await stuckSend(t);
  clock.advance(SENDING_STALE_MS + MINUTE);
  await assert.rejects(deleteReminder(store, NEVER, run, null, `R-${id}`));
  assert.equal(waitingReminders(store, window).length, 1, "still waiting for him");
});

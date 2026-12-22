// Security review of Batch 34 (security/reminders.md, B34-S4). A waiting
// reminder's words should leave Brega's file once the person approves or
// dismisses it, or its run withdraws it. The store deletes the row with
// SQLite's secure_delete, and the batch's own test reads tasks.db for the
// words, but only after forcing a checkpoint that empties the write-ahead log
// (wal_checkpoint(TRUNCATE)), which SQLite never does by itself: its own
// checkpoints leave the -wal file as long as it is, to be written over
// later, and the last program to close the file removes it. Brega's window
// keeps the file open all day, so the words stay in tasks.db-wal, next to
// tasks.db, long after they "left the file".
//
// Here a store stays open the whole time, as the window does, and nothing
// forces a checkpoint. A throwaway data folder and the stand-in only.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openBridge } from "../src/reminders/bridge.ts";
import { approveReminder, dismissReminder, waitingReminders } from "../src/store/approve.ts";
import type { Actor } from "../src/store/index.ts";
import { addReminder, deleteReminder } from "../src/store/reminders.ts";
import { chooseLists } from "./helpers/reminder-lists.ts";
import { remindersStandIn } from "./helpers/reminders-standin.ts";
import { asSession, scratchStore, window } from "./helpers/store-setup.ts";

const HEARTBEAT: Actor = { kind: "app", why: "a hand-off came due" };

test("B34-S4: once approved, dismissed or withdrawn, a waiting reminder's words are in neither tasks.db nor its write-ahead log, while the window keeps the file open", async (t) => {
  const { store, folder } = scratchStore(t);
  const reminders = remindersStandIn(t, { access: "allowed", dataFolder: folder });
  chooseLists(folder, { personal: { id: "list-1", name: "Errands" }, shared: { id: "list-2", name: "Family" } });
  const bridge = openBridge(folder, reminders.env);
  const seed = store.addTask(window, { title: "Plan the week" });
  store.handOff(window, seed.id, "claude");
  const run = asSession(store.startSession(HEARTBEAT, seed.id, "claude", { handoff: true }).session);

  const words = ["Zanzibar-approved", "Quixotic-dismissed", "Marmalade-withdrawn"];
  for (const title of words) await addReminder(store, bridge, run, null, "personal", { title, note: `${title} note` });
  const [first] = waitingReminders(store, window);
  await approveReminder(store, bridge, window, first!.id, first!.updatedAt);
  dismissReminder(store, window, 2);
  await deleteReminder(store, bridge, run, null, "R-3");
  assert.deepEqual(waitingReminders(store, window), [], "none waits");

  // The store is still open, as the window's is: no checkpoint is forced.
  for (const name of ["tasks.db", "tasks.db-wal"]) {
    const file = join(folder, name);
    if (!existsSync(file)) continue;
    const bytes = readFileSync(file).toString("latin1");
    const left = words.filter((w) => bytes.includes(w));
    assert.deepEqual(left, [], `words still in ${name}`);
  }
});

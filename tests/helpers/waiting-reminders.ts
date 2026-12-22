// Reminders waiting for your OK, for Review's tests (Batch 34): made the only
// way they are, by a started session nobody watched calling the store's
// addReminder, with the two lists picked in a throwaway data folder. Nothing
// here reaches Apple Reminders: a run nobody watched never calls the bridge
// to add (the bridge given here fails the test if it is called), and Approve
// goes to the stand-in (reminders-standin.ts).
import type { TestContext } from "node:test";
import { HANDOFF_STARTER } from "../../src/launch/handoffs.ts";
import { writeChosenLists } from "../../src/main/reminder-lists.ts";
import type { ListRole, NewReminder, ReminderList, RemindersBridge } from "../../src/reminders/types.ts";
import { addReminder } from "../../src/store/reminders.ts";
import type { Actor, Store, WaitingReminder } from "../../src/store/index.ts";
import { openTestStore } from "./connector-client.ts";
import { remindersStandIn, type RemindersStandIn } from "./reminders-standin.ts";
import { scratchFolder } from "./scratch.ts";
import { launchApp, type LaunchOptions, type RunningApp } from "./window.ts";

/** A bridge no test of a run nobody watched may reach: adding from such a run waits, and sends nothing. */
export const UNREACHED: RemindersBridge = new Proxy({} as RemindersBridge, {
  get(_target, name) {
    return () => {
      throw new Error(`A waiting reminder reached Reminders (${String(name)}).`);
    };
  },
});

/** A started session nobody watched (a hand-off), on a task of its own: who adds waiting reminders. */
export function unwatchedRunOn(store: Store, title = "Plan the week"): Actor {
  const you: Actor = { kind: "you", via: "window" };
  const task = store.addTask(you, { title });
  store.handOff(you, task.id, "writer");
  const { session } = store.startSession(HANDOFF_STARTER, task.id, "writer", { handoff: true });
  return { kind: "started session", via: "connector", session };
}

/** A reminder from that run: it waits for your OK. */
export async function waitingReminder(store: Store, run: Actor, role: ListRole, reminder: NewReminder): Promise<WaitingReminder> {
  const outcome = await addReminder(store, UNREACHED, run, null, role, reminder);
  if (outcome.kind !== "waiting") throw new Error("A run nobody watched sent a reminder without his OK.");
  return outcome.waiting;
}

/**
 * The stand-in for Reminders on a data folder, with access allowed and its
 * two made-up lists picked in Settings: personal "Errands", shared "Family".
 */
export function picked(t: TestContext, folder: string): { reminders: RemindersStandIn; personal: ReminderList; shared: ReminderList } {
  const reminders = remindersStandIn(t, { dataFolder: folder, access: "allowed", lists: ["Errands", "Family"] });
  const [personal, shared] = reminders.state().lists as [ReminderList, ReminderList];
  writeChosenLists(folder, { personal, shared });
  return { reminders, personal, shared };
}

/**
 * The app, hidden, on a throwaway data folder with both lists picked and the
 * stand-in for Reminders: `prepare` sets up tasks as launchApp's does, then
 * `reminders` adds what waits for your OK (it may wait on the store), all
 * before the app opens the file.
 */
export async function launchWithReminders(
  t: TestContext,
  options: LaunchOptions & { reminders: (store: Store) => Promise<unknown> },
): Promise<RunningApp & { standIn: RemindersStandIn }> {
  const folder = options.folder ?? scratchFolder(t);
  const { reminders: standIn } = picked(t, folder);
  const store = openTestStore(t, folder);
  options.prepare?.(store);
  await options.reminders(store);
  const running = await launchApp(t, { ...options, folder, prepare: undefined, env: { ...standIn.env, ...options.env } });
  return { ...running, standIn };
}

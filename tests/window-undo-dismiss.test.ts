// Dismiss is undone with Command-Z, like the window's other changes (Batch 6).
// A task brought back that way is still waiting for your OK: back in Review,
// no agent may act on it or be started on it, and Approve is still needed.
// The store's side first, then the hidden window on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { approveTask } from "../src/store/approve.ts";
import { StoreError, type Store, type Task } from "../src/store/index.ts";
import { ownSession as AGENT, scratchStore, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, IN_WINDOW, noticeSays, storeHas } from "./window-edit-helpers.ts";

/** A task a hand-off nobody watched added, so it waits for your OK: T-2 (T-1 is the task the hand-off was for). */
function waitingTask(store: Store): Task {
  const holder = store.addTask(CLI, { title: "Sort the inbox" });
  const { session } = store.startSession({ kind: "app", why: "its hand-off was due" }, holder.id, "claude");
  const task = store.addTask({ kind: "started session", via: "connector", session }, { title: "Buy gift cards for the boss" });
  assert.equal(task.waitingForOk, true);
  return task;
}

const refusedFor = (code: string) => (e: unknown) => e instanceof StoreError && e.code === code;

test("a dismissed task brought back is still waiting for your OK: agents may only read it, none is started on it, and Approve is still needed", (t) => {
  const { store } = scratchStore(t);
  const task = waitingTask(store);
  store.dropTask(YOU, task.id); // Dismiss.
  const back = store.restoreTask(YOU, task.id); // Command-Z.
  assert.deepEqual([back.status, back.waitingForOk, back.approvedAt], ["open", true, null]);

  assert.throws(() => store.updateTask(AGENT, task.id, { title: "Buy 10 gift cards" }), refusedFor("waiting_for_ok"));
  assert.throws(() => store.startWork(AGENT, task.id), refusedFor("waiting_for_ok"));
  assert.throws(() => store.handOff(YOU, task.id, "claude"), refusedFor("waiting_for_ok"));
  assert.throws(() => store.startSession(YOU, task.id, "claude"), refusedFor("waiting_for_ok"));
  assert.equal(store.getTask(YOU, task.id).title, "Buy gift cards for the boss");

  const approved = approveTask(store, YOU, task.id);
  assert.deepEqual([approved.waitingForOk, approved.approvedAt !== null], [false, true]);
  assert.equal(store.startWork(AGENT, task.id).status, "in_progress", "once approved, agents may act on it");
});

/** The ids of Review's "Waiting for your OK" rows, with their buttons. */
const waitingRows = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view section.group[data-group='waiting'] .row")].map((row) => [
      Number(row.dataset.taskId),
      [...row.querySelectorAll("button")].map((b) => b.textContent),
    ]),
  );

test("Command-Z undoes Dismiss: the task is back in Review, still waiting for your OK", async (t) => {
  let task: Task | null = null;
  const { app, page, store } = await launchApp(t, { prepare: (s) => void (task = waitingTask(s)) });
  const id = task!.id;
  await page.waitForSelector("#view section.group", { state: "attached" });
  await page.click(".tab[data-tab='review']");
  await eventually(async () => (await waitingRows(page)).some(([row]) => row === id), 5_000, "the task in Waiting for your OK");

  await page.click(`.row[data-task-id='${id}'] .row-dismiss`);
  await storeHas(store, id, (x) => x.status === "dropped", "the dismiss");
  await noticeSays(page, 'Dismissed "Buy gift cards for the boss". It is in Done, where you can bring it back.');
  await eventually(async () => (await waitingRows(page)).length === 0, 5_000, "the task to leave Review");

  await chooseMenu(app, "undo");
  const back = await storeHas(store, id, (x) => x.status === "open", "the dismiss undone");
  await noticeSays(page, 'Undid dismissing "Buy gift cards for the boss".');
  assert.deepEqual([back.waitingForOk, back.approvedAt], [true, null], "still waiting for your OK");
  await eventually(async () => JSON.stringify(await waitingRows(page)) === JSON.stringify([[id, ["Dismiss"]]]), 5_000, "the task back in Review, with Dismiss");

  // Both are changes by you in the window, on a trail that only grew; and no agent may change it.
  assert.deepEqual(
    store.trail(CLI, id).map((l) => [l.kind, l.by.kind]),
    [["made", "started session"], ["dropped", "you"], ["restored", "you"]],
  );
  for (const line of store.trail(CLI, id).slice(1)) assert.deepEqual(line.by, IN_WINDOW);
  assert.throws(() => store.updateTask(AGENT, id, { notes: "Account 12345." }), refusedFor("waiting_for_ok"));
});

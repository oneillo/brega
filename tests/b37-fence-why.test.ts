// Batch 37's review, B37-S6: Start fenced by B36-S6 says why, truly. A change
// by a session with the mark shows "A run nobody watched changed this task"
// above Start, as a hand-off's change does. When the only reason is a decision
// about the task that such a run asked, the task's words are untouched, so
// neither the first message nor the window says it was changed: both say a
// decision was asked. A throwaway data folder and a hidden window; no agent.
import test from "node:test";
import assert from "node:assert/strict";
import { fenceLine, fenceWhy, wordsFrom } from "../src/launch/fence.ts";
import { firstMessage } from "../src/launch/message.ts";
import { askDecision } from "../src/store/decisions.ts";
import { newOwnSessionKey } from "../src/store/reminders.ts";
import type { Actor, Store } from "../src/store/index.ts";
import { ASKED_UNWATCHED, CHANGED_UNWATCHED } from "../src/renderer/start/index.ts";
import { ownSession, scratchStore, window } from "./helpers/store-setup.ts";
import { launchApp } from "./helpers/window.ts";
import { openTask } from "./window-agents-helpers.ts";
import { today } from "./security-window-helpers.ts";

/** A session the person started, with the mark: its change_task, as the connector calls the store. */
const marked: Actor = { kind: "own session", via: "connector", marked: true };

const decisionWords = (task: number) => ({
  name: "Home office",
  question: "Buy the standing desk now?",
  reason: "spends_money",
  reasonWhy: "It costs 600 dollars.",
  whatWaits: "Setting up the office.",
  options: [
    { name: "Buy it now", means: "Order it today.", changes: "600 dollars spent this month." },
    { name: "Wait for a sale", means: "Watch the price for a month.", changes: "The office waits a month." },
  ],
  pick: 0,
  pickWhy: "The old chair hurts.",
  task,
});

/** Three of the person's tasks: one a marked session changed, one a marked session only asked a decision about, one untouched. */
function threeTasks(store: Store) {
  const changed = store.addTask(window, { title: "Renew the passports", due: today() });
  store.updateTask(marked, changed.id, { notes: "The relay's." });
  const asked = store.addTask(window, { title: "Set up the office", due: today() });
  askDecision(store, ownSession, newOwnSessionKey(), true, decisionWords(asked.id));
  const untouched = store.addTask(window, { title: "Call the dentist", due: today() });
  return { changed: changed.id, asked: asked.id, untouched: untouched.id };
}

test("B37-S6: a fence from a decision alone says a decision was asked, not that the task was changed", (t) => {
  const { store } = scratchStore(t);
  const ids = threeTasks(store);
  assert.equal(store.runTouched(window, ids.changed), "changed");
  assert.equal(store.runTouched(window, ids.asked), "asked");
  assert.equal(store.runTouched(window, ids.untouched), null);
  assert.equal(store.changedByRun(window, ids.asked), true, "still fenced");
  assert.equal(fenceWhy(wordsFrom(store, window, ids.changed)), "changed");
  assert.equal(fenceWhy(wordsFrom(store, window, ids.asked)), "asked");
  assert.equal(fenceWhy(wordsFrom(store, window, ids.untouched)), null);
  const line = fenceLine("T-2", "asked");
  assert.ok(line.startsWith("A run nobody watched asked a decision about this task, so that decision's words may not be the person's. So this session has"), line);
  assert.doesNotMatch(line, /changed this task/);
  const task = store.getTask(window, ids.asked);
  const session = { id: 1, taskId: task.id, agent: "claude", attended: true } as never;
  const message = firstMessage(task, store.trail(window, task.id), session, "asked");
  assert.ok(message.includes(line), "the first message says why");
  assert.doesNotMatch(message, /changed this task/);
});

test("B37-S6 in the window: a marked session's change shows the changed line above Start, a decision alone shows the asked line", async (t) => {
  let ids = { changed: 0, asked: 0, untouched: 0 };
  const { page } = await launchApp(t, { prepare: (s) => (ids = threeTasks(s)) });
  const above = async (id: number) => {
    await openTask(page, id);
    await page.waitForSelector("#detail-start .start-button", { timeout: 5_000 });
    return (await page.textContent("#detail-start")) ?? "";
  };
  const changed = await above(ids.changed);
  assert.ok(changed.includes(CHANGED_UNWATCHED), changed);
  const asked = await above(ids.asked);
  assert.ok(asked.includes(ASKED_UNWATCHED), asked);
  assert.ok(!asked.includes(CHANGED_UNWATCHED), asked);
  const untouched = await above(ids.untouched);
  assert.ok(!untouched.includes("A run nobody watched"), untouched);
});

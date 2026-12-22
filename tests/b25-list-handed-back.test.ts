// Batch 25, F-1, a change to how the person works: a task an agent handed back is
// never hidden behind "N more". It is drawn first in its group, so the one
// task waiting on the person's answer is seen at once. An open group still
// shows seven, and the later groups still start closed (spec, T13). Once the
// person changes the task, the mark goes and it is back in its place. The
// window stays hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { SHOWN_IN_GROUP } from "../src/renderer/lists/index.ts";
import { addDays } from "../src/store/index.ts";
import { asSession, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, TODAY } from "./window-edit-helpers.ts";

test("a task an agent handed back shows first in its group, never behind N more; changed, it goes back to its place", async (t) => {
  let back = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      for (let i = 0; i < 9; i++) s.addTask(CLI, { title: `Past due ${i + 1}`, due: addDays(TODAY, -10 + i) });
      back = s.addTask(CLI, { title: "Rebalance the IRA", due: addDays(TODAY, -1) }).id;
      const { session } = s.startSession(YOU, back, "writer");
      s.handBack(asSession(session), back, "Sell in the IRA, or move new money only?");
      s.endSession(YOU, session.id);
    },
  });
  const pastDue = () =>
    page.evaluate(() => {
      const group = document.querySelector('section.group[data-group="past_due"]')!;
      return { rows: [...group.querySelectorAll<HTMLElement>(".row")].map((r) => Number(r.dataset.taskId)), more: group.querySelector(".group-more")?.textContent ?? null };
    });
  await page.locator('section.group[data-group="past_due"] .row').first().waitFor({ state: "attached" });
  let now = await pastDue();
  assert.equal(now.rows.length, SHOWN_IN_GROUP, "still seven to a group");
  assert.equal(now.rows[0], back, "first in Past due, though due last");
  assert.ok(now.more !== null, "with its N more line");
  assert.equal(await page.locator(`.row[data-task-id="${back}"] .row-handed-back`).count(), 1, "with its mark");
  // The keys go down the list in the order drawn: from nothing, Down reaches it first.
  await page.keyboard.press("ArrowDown");
  await eventually(() => page.evaluate((id) => (document.activeElement as HTMLElement | null)?.dataset.taskId === String(id), back), 5_000, "Down to it first");

  // The person answers in its notes: the mark goes, and it is back among the tasks due when it is.
  store.updateTask(YOU, back, { notes: "Move new money only." });
  await eventually(async () => !(await pastDue()).rows.includes(back), 5_000, "back in its place, past the first seven");
});

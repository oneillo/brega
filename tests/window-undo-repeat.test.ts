// Undo of a repeating finish in the window, when the next one was touched
// (Batch 4's F5): it stays, and the notice says so. And dropping the task the
// undo brought back ends the series. The plain case, where the next one is
// taken back, is repeat-window's. The window stays hidden, on a throwaway
// data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { databaseFile, openStore, STATUSES } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, rowOf, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";
import { ownSession as AGENT } from "./helpers/store-setup.ts";

const DAILY = { every: "day", interval: 1, weekdays: null } as const;

test("undo leaves a next one an agent touched, and says so; dropping a task the undo brought back ends its series", async (t) => {
  const { app, page, store, folder } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Water the plants", due: TODAY, repeat: DAILY });
      s.addTask(CLI, { title: "Stretch", due: TODAY, repeat: DAILY });
    },
  });
  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());

  // The person marks T-1 done, and an agent writes on its next one, T-3, before they undo.
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 3, (x) => x.status === "open", "the next one");
  agent.addTrailLine(AGENT, 3, "Bought more soil for tomorrow.");
  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.status === "open", "the finish undone");
  await noticeSays(page, /^Undid marking "Water the plants" done\. Its next one stays: it was changed after it was made\.$/);
  assert.equal(taskIn(store, 3).status, "open", "the agent's work stands");

  // The person marks T-2 done, undoes it (its next one, T-4, is taken back), and drops T-2: nothing of that series is left open.
  await rowOf(page, 2).locator(".row-done").click();
  await storeHas(store, 4, (x) => x.status === "open", "T-2's next one");
  await chooseMenu(app, "undo");
  await noticeSays(page, /^Undid marking "Stretch" done\. Its next one was taken back too\.$/);
  await openTask(page, 2);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Drop" }).click();
  await storeHas(store, 2, (x) => x.status === "dropped", "T-2 dropped");
  const stretch = store.listTasks(CLI, { status: [...STATUSES], deferred: true }).filter((x) => x.title === "Stretch");
  assert.deepEqual(stretch.map((x) => [x.ref, x.status]).sort(), [["T-2", "dropped"], ["T-4", "dropped"]]);
});

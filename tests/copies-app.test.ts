// The app itself makes the day's copy of your tasks when it starts, and a
// copy that can't be made doesn't stop it or its window. Hidden window,
// throwaway data folder. A new day, the 14 kept and the failure's log line
// are copies-daily.test.ts's, with a clock of its own.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiesFolder } from "../src/store/index.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, rowShown, storeHas, TODAY } from "./window-edit-helpers.ts";

test("Brega makes today's copy of your tasks when it opens", async (t) => {
  const { folder } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Renew passports", due: TODAY }) });
  const copy = join(copiesFolder(folder), `tasks-${TODAY}.db`);
  await eventually(() => existsSync(copy), 10_000, "today's copy");
  assert.deepEqual(readdirSync(copiesFolder(folder)), [`tasks-${TODAY}.db`]);
});

test("a copy that can't be made doesn't stop Brega or its window", async (t) => {
  const folder = scratchFolder(t);
  mkdirSync(folder, { recursive: true });
  // A file where the copies' folder should be: the copy fails.
  writeFileSync(copiesFolder(folder), "in the way");
  const { page, store } = await launchApp(t, { folder, prepare: (s) => void s.addTask(CLI, { title: "Renew passports", due: TODAY }) });

  // The window works: it shows the list, and a change made in it reaches the store.
  await rowShown(page, 1);
  await page.locator(`.row[data-task-id="1"] .row-done`).click();
  await storeHas(store, 1, (x) => x.status === "done", "the task done from the window");
  assert.equal(readdirSync(folder).includes("copies"), true);
  assert.equal(existsSync(join(copiesFolder(folder), `tasks-${TODAY}.db`)), false);
});

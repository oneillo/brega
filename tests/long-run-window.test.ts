// The window on a big store, the short form of the long run's size checks
// (roadmap Batch 6, item 3; the full sizes and their numbers are in
// long-run-year.ts): years of tasks still open short, on Mine, and a task
// with a long trail costs nothing on every other change.
import "./long-run-clock.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { SHOWN_IN_GROUP } from "../src/renderer/lists/index.ts";
import { today } from "../src/store/index.ts";
import { buildBigStore } from "./long-run-size.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { launchApp, eventually } from "./helpers/window.ts";
import { OWN, YOU } from "./window-agents-helpers.ts";
import { firstDrawn, readScreen } from "./window-lists-screen.ts";

/** Each part of the trail on screen gets a mark only this test knows; a trail drawn again has none. */
const markTrail = (page: import("playwright-core").Page) =>
  page.evaluate(() => {
    for (const li of document.querySelectorAll("#detail-trail .trail-line")) (li as unknown as { kept: boolean }).kept = true;
  });
const trailKept = (page: import("playwright-core").Page) =>
  page.evaluate(() => [...document.querySelectorAll("#detail-trail .trail-line")].map((li) => (li as unknown as { kept?: boolean }).kept === true));

test("years of tasks: the window still opens short, on Mine, with Past due and Today open and seven tasks to a group", async (t) => {
  const folder = scratchFolder(t);
  const big = buildBigStore(folder, { tasks: 1500, open: 120, trailLines: 50 });
  const { page, store } = await launchApp(t, { folder });
  await firstDrawn(page);
  const screen = await readScreen(page);
  assert.equal(screen.tab, "tasks");
  assert.equal(screen.whose, "mine");
  assert.equal(screen.showDeferred, false);
  const open = screen.groups.filter((g) => g.open && !g.hidden).map((g) => g.key);
  assert.deepEqual(open, ["past_due", "today"]);
  for (const g of screen.groups) {
    assert.ok(g.rows.length <= (g.open ? SHOWN_IN_GROUP : 0), `${g.key} shows ${g.rows.length} rows`);
    for (const row of g.rows) assert.equal(row.who, null, "only the person's own tasks");
  }
  const mine = store.listTasks(YOU, { who: null, waiting: false, limit: 1000 }).length;
  assert.equal(screen.counts.mine, mine, "the switch counts all of the person's");
  assert.ok(screen.groups.find((g) => g.key === "today")!.rows.some((r) => r.id === big.longTrail), "the long-trail task is at the top of Today");
});

test("with a long trail open, a change elsewhere doesn't draw the trail again; a new line on it does", async (t) => {
  const folder = scratchFolder(t);
  const big = buildBigStore(folder, { tasks: 300, open: 40, trailLines: 300 });
  const { page, store } = await launchApp(t, { folder });
  await firstDrawn(page);
  await page.click(`.row[data-task-id='${big.longTrail}'] .row-title`);
  await page.waitForFunction((n) => document.querySelectorAll("#detail-trail .trail-line").length === n, big.trailLines);
  await markTrail(page);

  // Another program changes another task: the list shows it, and the trail on screen is the one already drawn.
  const other = store.addTask(YOU, { title: "Made in another program", due: today(new Date()) });
  await page.waitForSelector(`.row[data-task-id='${other.id}']`, { state: "attached" });
  // A change in the window itself, too.
  await page.click(`.row[data-task-id='${other.id}'] .row-done`);
  await eventually(() => store.getTask(YOU, other.id).status === "done", 5_000, "the task to be done");
  await page.waitForSelector(`.row[data-task-id='${other.id}']`, { state: "detached" });
  const kept = await trailKept(page);
  assert.equal(kept.length, big.trailLines);
  assert.ok(kept.every(Boolean), "the trail wasn't drawn again");

  // A new line on this task's trail shows, at the end.
  store.addTrailLine(OWN, big.longTrail, "One more step, just now.");
  await page.waitForFunction((n) => document.querySelectorAll("#detail-trail .trail-line").length === n, big.trailLines + 1);
  const last = await page.evaluate(() => document.querySelector("#detail-trail .trail-line:last-child")?.textContent ?? "");
  assert.match(last, /One more step, just now\./);
});

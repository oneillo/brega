// The long run in full (roadmap Batch 6, item 3), a command of its own, not
// part of ./check (which runs the short form, long-run-month.test.ts):
//
//   npm run long-run
//
// 1. A year of use rehearsed: Feb 15, 2027 to Feb 15, 2028, across both
//    clock changes (Mar 14 and Nov 7, 2027), the turn of the year, a yearly
//    task on Feb 29 and two and a half weeks away in August.
// 2. A big store: 5,000 tasks and one with a 2,000-line trail. It measures
//    how long the window takes to open and to show that task, the size of the
//    tasks file, and how much `tasks start-handoffs`, `tasks show` and the
//    connector print. The run prints the numbers.
// 3. The window, three connectors and the command line writing together for
//    a minute.
// It takes about a minute and a half, and everything it makes is removed as it ends.
import "./long-run-clock.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Page } from "playwright-core";
import { buildBigStore, fileBytes } from "./long-run-size.ts";
import { rehearsalTests } from "./long-run-rehearsal.ts";
import { togetherSaid, writeTogether } from "./long-run-writers.ts";
import { tasks } from "./helpers/cli-run.ts";
import { connect } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn, readScreen } from "./window-lists-screen.ts";

rehearsalTests({ from: "2027-02-15", days: 366, addsPerDay: 4, away: { from: 170, days: 17 }, burstEvery: 9 }, ["2027-03-14", "2027-11-07"]);

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
const bytes = (text: string) => Buffer.byteLength(text);

/** Main-thread stalls over 50 ms in the window from now on, as the page itself records them. */
const watchStalls = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { stalls: number[] };
    w.stalls = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.stalls.push(Math.round(entry.duration));
    }).observe({ type: "longtask" });
  });
const stalls = (page: Page) => page.evaluate(() => (window as unknown as { stalls: number[] }).stalls.splice(0));

test("5,000 tasks and one with a 2,000-line trail: the window, the file, and what the commands and the connector print", async (t) => {
  const folder = scratchFolder(t);
  const big = buildBigStore(folder, { tasks: 5000, open: 300, trailLines: 2000, lineLength: 300, due: 200, dueTitleLength: 500 });
  const numbers: string[] = [`Built ${big.tasks} tasks (${big.open} open, ${big.due} hand-offs due) in ${(big.buildMs / 1000).toFixed(1)} s. The file: ${mb(fileBytes(folder))}.`];

  // The hand-off run, as the heartbeat runs it (Batch 3's F8: a check may print at most 10 MB).
  const s = standIns(t);
  s.claudeMode("exit");
  const first = tasks(folder, ["start-handoffs"], s.handoffEnv(folder));
  assert.equal(first.code, 0, first.err);
  const capped = tasks(folder, ["start-handoffs"], s.handoffEnv(folder));
  const json = tasks(folder, ["start-handoffs", "--json"], s.handoffEnv(folder));
  numbers.push(
    `tasks start-handoffs with ${big.due} due and titles of 500 characters: ${kb(bytes(first.out + first.err))} the first run (${first.out.trim().split("\n").length} lines), ${kb(bytes(capped.out + capped.err))} once the day's cap is reached, ${kb(bytes(json.out))} with --json.`,
  );
  for (const ran of [first, capped, json]) assert.ok(bytes(ran.out + ran.err) < 1_048_576, "far below the 10 MB a check may print");

  // The long trail, read by an agent and at the command line.
  const shown = tasks(folder, ["show", String(big.longTrail)]);
  assert.equal(shown.code, 0, shown.err);
  const agent = await connect(t, folder);
  const read = await agent.call("read_task", { id: big.longTrail });
  const listed = await agent.call("list_tasks", {});
  await agent.close();
  numbers.push(
    `The 2,000-line trail: ${kb(bytes(shown.out))} from tasks show; ${kb(bytes(read.text))} from the connector's read_task (Claude Code puts a result over 25,000 tokens in a file and gives the agent its path). list_tasks: ${kb(bytes(listed.text))}.`,
  );

  // The window: an empty store first, for comparison, then the big one.
  const empty = scratchFolder(t);
  let began = performance.now();
  const blank = await launchApp(t, { folder: empty });
  await firstDrawn(blank.page);
  const emptyMs = performance.now() - began;
  await blank.app.close();

  began = performance.now();
  const { page, app } = await launchApp(t, { folder });
  await firstDrawn(page);
  const openMs = performance.now() - began;
  const screen = await readScreen(page);
  assert.equal(screen.whose, "mine");
  assert.deepEqual(screen.groups.filter((g) => g.open && !g.hidden).map((g) => g.key), ["past_due", "today"]);

  await watchStalls(page);
  began = performance.now();
  await page.click(`.row[data-task-id='${big.longTrail}'] .row-title`);
  await page.waitForFunction((n) => document.querySelectorAll("#detail-trail .trail-line").length === n, big.trailLines, { timeout: 30_000, polling: "raf" });
  const trailMs = performance.now() - began;
  const showStalls = await stalls(page);

  // A change elsewhere while that task is open: the trail isn't drawn again.
  await sleep(500);
  await stalls(page);
  const other = screen.groups.flatMap((g) => g.rows).find((r) => r.id !== big.longTrail)!;
  await page.click(`.row[data-task-id='${other.id}'] .row-done`);
  await page.waitForSelector(`.row[data-task-id='${other.id}']`, { state: "detached" });
  await sleep(500);
  const changeStalls = await stalls(page);

  began = performance.now();
  await page.click(".tab[data-tab='done']");
  await page.waitForFunction(() => document.querySelector(".tab[data-tab='done']")?.getAttribute("aria-selected") === "true" && document.querySelector("#view section.group[data-group^='done:'] .row") !== null, undefined, { polling: "raf" });
  const doneMs = performance.now() - began;
  const memory = await app.evaluate(({ app }) => app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize * 1024, 0));

  numbers.push(
    `The window opened in ${Math.round(openMs)} ms (${Math.round(emptyMs)} ms with no tasks), on Mine, short. The 2,000-line task showed in ${Math.round(trailMs)} ms (longest stall ${Math.max(0, ...showStalls)} ms). With it open, a task ticked off elsewhere stalled the window ${changeStalls.length === 0 ? "not at all" : `${Math.max(...changeStalls)} ms`}. Done opened in ${Math.round(doneMs)} ms. The app's memory: ${mb(memory)}.`,
  );
  t.diagnostic(numbers.join("\n"));
  assert.ok(openMs < 5_000 && trailMs < 5_000, "the window opens and shows the task in seconds at most");
  assert.ok(changeStalls.every((ms) => ms < 75), `no stall like the trail drawn again: ${changeStalls.join(", ")} ms`);
});

test("the window, three connectors and the command line write together for a minute: no write is lost, none fails", async (t) => {
  const run = await writeTogether(t, 60, 5);
  t.diagnostic(togetherSaid(run));
  assert.deepEqual(run.tallies.flatMap((x) => x.failed), []);
  assert.deepEqual(run.lost, []);
  for (const x of run.tallies) assert.ok(x.writes > 0, `${x.who} wrote`);
});

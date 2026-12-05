// Batch 13, item 1 (Batch 11's last look, L-5), a change to how the person works:
// the list is one Tab stop, as a list on the Mac is. Tab goes from the open
// task's row to the first control of its details in one press, and
// Shift-Tab comes back to it. The divider comes after the details in the Tab
// order, though it stays between them on screen: a split view's divider on
// the Mac isn't in the way between two panes. Down and Up move inside the
// list as before (tests/keys-down.test.ts). Space ticks the task the keys
// are on, as a click on its box does: a done or dropped one comes back, and
// one waiting for the person's OK is left alone, with a notice. Left goes from a
// task to its group's name, so a group can still be closed by keys, and
// Tab from there reaches its "Show fewer". A row's own buttons (Review's
// Dismiss, Looks good and Reopen) come right after it. Where the keys were
// last in the list is where Tab comes back to, after a redraw too.
// Hidden window, throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { CLI, command, noticeSays, openTask, rowShown, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";
import { ownSession as OWN } from "./helpers/store-setup.ts";

/** What has the keys: "row:3", "heading:today", "more:today", "fewer:today", "clear-all", "dismiss:3", "divider", "pane-first" (the details' first control), "pane", "outside", or "nowhere". */
const keys = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "nowhere";
    if (el.id === "divider") return "divider";
    const first = [...document.querySelectorAll<HTMLElement>("#detail *")].find((c) => c.tabIndex >= 0 && !(c as HTMLButtonElement).disabled && c.getClientRects().length > 0);
    if (el === first) return "pane-first";
    if (el.closest("#detail")) return "pane";
    const group = el.closest<HTMLElement>(".group")?.dataset.group;
    if (!group) return "outside";
    if (el.matches(".row[data-task-id]")) return `row:${el.dataset.taskId}`;
    if (el.matches(".group-heading")) return `heading:${group}`;
    if (el.matches(".group-more")) return `more:${group}`;
    if (el.matches(".group-fewer")) return `fewer:${group}`;
    return el.dataset.focusKey ?? `${el.tagName.toLowerCase()}.${el.className}`;
  });
const keysTo = (page: Page, want: string) =>
  eventually(async () => (await keys(page)) === want, 5_000, `the keys on ${want}`).catch(async () => assert.fail(`the keys on ${await keys(page)}, not ${want}`));
const letGo = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Today's rows, once seven show. */
const sevenToday = (page: Page) =>
  eventually(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#view .group[data-group="today"] .row')].map((r) => Number(r.dataset.taskId))).then((ids) => (ids.length === 7 ? ids : null)), 5_000, "seven today");

test("L-5: from the open task's row, one Tab lands on the details' first control and Shift-Tab comes back; from the top, the list is one stop; the divider comes after the details", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Call the bank", due: addDays(TODAY, -1) });
      // Fifteen today, as in L-5: seven show, then "8 more".
      for (let i = 1; i <= 15; i++) s.addTask(CLI, { title: `Today ${i}`, due: TODAY });
      s.addTask(CLI, { title: "Tomorrow's", due: addDays(TODAY, 1) });
    },
  });
  const today = (await sevenToday(page))!;
  const third = today[2]!;
  await openTask(page, third);
  // The keys on its row, as the arrows leave them.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${third}`);

  // One press from the list to the details' first control; one back.
  await page.keyboard.press("Tab");
  await keysTo(page, "pane-first");
  await page.keyboard.press("Shift+Tab");
  await keysTo(page, `row:${third}`);

  // From the top: the list's groups take one Tab stop, the open task's row.
  await page.mouse.click(2, 2);
  await letGo(page);
  const walked: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const now = await keys(page);
    if (now === "pane-first") break;
    walked.push(now);
  }
  const inList = walked.filter((k) => !["outside", "divider", "nowhere"].includes(k));
  assert.deepEqual(inList, [`row:${third}`], `in the list, Tab stopped on: ${inList.join(", ")}`);
  assert.equal(walked.at(-1), `row:${third}`, "then the details");

  // The divider is still reached, after the details, and Shift-Tab from it goes back into them.
  let last = "";
  for (let i = 0; i < 60 && last !== "divider"; i++) {
    await page.keyboard.press("Tab");
    last = await keys(page);
    if (last !== "divider") assert.ok(last === "pane" || last === "pane-first", `between the details and the divider, Tab stopped on ${last}`);
  }
  assert.equal(last, "divider", "Tab reaches the divider after the details");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await keys(page), "pane", "Shift-Tab from the divider goes back into the details");
});

test("Space ticks the task the keys are on, as a click on its box does: once when held, Command-Z takes it back, a dropped one comes back, one waiting for your OK is left alone", async (t) => {
  let ids = { first: 0, second: 0, dropped: 0, waiting: 0 };
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      const first = s.addTask(CLI, { title: "Pay the rent", due: TODAY }).id;
      const second = s.addTask(CLI, { title: "Book the flights", due: TODAY }).id;
      s.addTask(CLI, { title: "Water the plants", due: TODAY });
      const dropped = s.addTask(CLI, { title: "Return the library books", due: TODAY }).id;
      s.dropTask(CLI, dropped);
      const waiting = s.addTask(unwatchedRun(s).run, { title: "Renew both passports", due: TODAY }).id;
      ids = { first, second, dropped, waiting };
    },
  });
  await rowShown(page, ids.first);
  // Today's three in the order they show: the first two are ticked in turn.
  const order = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#view .group[data-group="today"] .row')].map((r) => Number(r.dataset.taskId)));
  ids = { ...ids, first: order[0]!, second: order[1]! };
  await letGo(page);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${ids.first}`);

  // Space: done. Its row stays a moment, ticked, then leaves; the keys go to the row now in its place.
  await page.keyboard.press("Space");
  await storeHas(store, ids.first, (task) => task.status === "done", "Space to mark it done");
  assert.equal(await page.evaluate(() => document.getElementById("detail")!.hidden), true, "Space opens nothing");
  await keysTo(page, `row:${ids.second}`);
  // That row is now the list's one stop: Tab leaves the list at once.
  await page.keyboard.press("Tab");
  await keysTo(page, "divider");
  await page.keyboard.press("Shift+Tab");
  await keysTo(page, `row:${ids.second}`);

  // Command-Z takes the tick back (the Edit menu's, as the main process sends it).
  await command(app, "undo");
  await storeHas(store, ids.first, (task) => task.status === "open", "Command-Z to take the tick back");

  // Held down, it ticks once: a second tick in its moment would take it back.
  await keysTo(page, `row:${ids.second}`);
  await page.keyboard.down(" ");
  await page.keyboard.down(" ");
  await page.keyboard.down(" ");
  await page.keyboard.up(" ");
  await storeHas(store, ids.second, (task) => task.status === "done", "a held Space to mark it done");
  await pause(800);
  assert.equal(taskIn(store, ids.second).status, "done", "and done it stays");

  // In Done, Space on a dropped task brings it back, as its mark does.
  await page.click(".tab[data-tab='done']");
  await rowShown(page, ids.dropped);
  await page.locator(`.row[data-task-id="${ids.dropped}"]`).focus();
  await page.keyboard.press("Space");
  await storeHas(store, ids.dropped, (task) => task.status === "open", "Space to bring the dropped task back");

  // In Review, a task waiting for the person's OK: no key changes it, so Space says why.
  await page.click(".tab[data-tab='review']");
  await rowShown(page, ids.waiting);
  await page.locator(`.row[data-task-id="${ids.waiting}"]`).focus();
  await page.keyboard.press("Space");
  await noticeSays(page, "waits for your OK");
  await pause(300);
  const waiting = taskIn(store, ids.waiting);
  assert.deepEqual([waiting.status, waiting.waitingForOk], ["open", true], "left as it was");
});

test("Left goes to the group's name: Return closes and opens it there, Tab goes on to its Show fewer; in Review to Clear all; a row's own buttons come right after it; Tab comes back where the keys were", async (t) => {
  let finished: number[] = [];
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      for (let i = 1; i <= 9; i++) s.addTask(CLI, { title: `Today ${i}`, due: TODAY });
      s.addTask(CLI, { title: "Tomorrow's", due: addDays(TODAY, 1) });
      finished = ["Summarise the notes", "Compare the desks"].map((title) => {
        const id = s.addTask(OWN, { title, due: TODAY }).id;
        s.finishTask(OWN, id, "Done.");
        return id;
      });
    },
  });
  const today = (await sevenToday(page))!;
  await letGo(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${today[1]}`);

  // Left: Today's name. Return closes the group, and the keys stay on its name.
  await page.keyboard.press("ArrowLeft");
  await keysTo(page, "heading:today");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#view .group[data-group="today"].closed');
  await keysTo(page, "heading:today");
  // The name is now the list's one stop: Tab leaves, Shift-Tab comes back to it.
  await page.keyboard.press("Tab");
  await keysTo(page, "divider");
  // Drawn again meanwhile (a task added from the command line): Shift-Tab still comes back to it.
  store.addTask(CLI, { title: "Another for tomorrow", due: addDays(TODAY, 1) });
  await page.waitForFunction(() => document.querySelector('#view .group[data-group="tomorrow"] .group-count')?.textContent === "2");
  await page.keyboard.press("Shift+Tab");
  await keysTo(page, "heading:today");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#view .group[data-group="today"]:not(.closed) .row');

  // "N more", then Left and Tab to Show fewer, which takes it back to seven.
  // From the open group's name, Down goes to its first task, then on: seven tasks, then the line.
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
  await keysTo(page, "more:today");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#view .group[data-group="today"] .group-fewer');
  await page.keyboard.press("ArrowLeft");
  await keysTo(page, "heading:today");
  await page.keyboard.press("Tab");
  await keysTo(page, "fewer:today");
  await page.keyboard.press("Enter");
  await keysTo(page, "more:today");
  assert.equal(await page.locator('#view .group[data-group="today"] .row').count(), 7, "back to seven");

  // Review: a finished row's own buttons right after it, then out of the list.
  await page.click(".tab[data-tab='review']");
  await rowShown(page, finished[1]!);
  await letGo(page);
  await page.keyboard.press("ArrowDown");
  const first = Number((await keys(page)).replace("row:", ""));
  assert.ok(finished.includes(first), `the keys on a finished row (${await keys(page)})`);
  await page.keyboard.press("Tab");
  await keysTo(page, `looks-good:${first}`);
  await page.keyboard.press("Tab");
  await keysTo(page, `reopen:${first}`);
  await page.keyboard.press("Tab");
  await keysTo(page, "divider");
  // Left: Clear all, beside the group's name. Down comes back to the first row.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await keysTo(page, `row:${first}`);
  await page.keyboard.press("ArrowLeft");
  await keysTo(page, "clear-all");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${first}`);
  for (const id of finished) assert.equal(taskIn(store, id).status, "done", "nothing cleared or changed on the way");
});

test("R-1: a row the keys never went to isn't kept as their Tab stop: a task drawn above, then Down, lands on the new first row; a list asked for afresh starts at the top", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Book the flights", due: TODAY });
      s.addTask(CLI, { title: "Pay the rent", due: TODAY });
      // An agent's, due yesterday: in All above Mine's rows, not in Mine.
      s.addTask(CLI, { title: "Draft the blog intro", who: "claude", due: addDays(TODAY, -1) });
    },
  });
  const firstRow = () => page.evaluate(() => Number(document.querySelector<HTMLElement>("#view .row[data-task-id]")?.dataset.taskId));
  const rowIds = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#view .row[data-task-id]")].map((r) => Number(r.dataset.taskId)));
  await eventually(async () => (await rowIds()).length === 2, 5_000, "Mine's two rows");
  await letGo(page);

  // With nothing open and the keys nowhere, a task comes in from the command line above them.
  const renew = store.addTask(CLI, { title: "Renew the car registration", due: addDays(TODAY, -2) }).id;
  await rowShown(page, renew);
  assert.equal(await firstRow(), renew, "the new task is Mine's first row");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${renew}`);

  // The keys go down one, then nowhere. All, asked for afresh: its first row, not the one they were on in Mine.
  await page.keyboard.press("ArrowDown");
  const second = (await rowIds())[1]!;
  await keysTo(page, `row:${second}`);
  await letGo(page);
  await page.keyboard.press("Alt+Meta+Digit3");
  await eventually(async () => (await rowIds()).length === 4, 5_000, "All's four rows");
  const allFirst = await firstRow();
  assert.notEqual(allFirst, second, "All's first row is another than the one the keys were on");
  await keysTo(page, `row:${allFirst}`);

  // With the keys on a row, a list asked for afresh keeps them there (as before this batch): All's last, which is also in Mine.
  const allLast = (await rowIds()).at(-1)!;
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${allLast}`);
  await page.keyboard.press("Alt+Meta+Digit1");
  await eventually(async () => (await rowIds()).length === 3, 5_000, "Mine's three rows");
  assert.ok((await rowIds()).includes(allLast), "All's last row is one of Mine's");
  await keysTo(page, `row:${allLast}`);
});

test("in a search, Space on an open result leaves the keys on the result that took its place, so Space, Down goes over each open one in turn; a click leaves the keys alone (review B17-R2)", async (t) => {
  const open: number[] = [];
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      for (const title of ["Pay the fee for parking", "Ask about the fee", "Fee for the gym"]) open.push(s.addTask(CLI, { title, due: TODAY }).id);
      for (const title of ["Old fee paid", "Late fee paid"]) s.finishTask(CLI, s.addTask(CLI, { title }).id);
    },
  });
  await rowShown(page, open[0]!);
  await page.locator(".search-input").fill("fee");
  const found = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#view .group[data-group="found"] .row')].map((r) => Number(r.dataset.taskId)));
  await eventually(async () => (await found()).length === 5, 5_000, "five results");
  const [a, b, c] = (await found()).slice(0, 3) as [number, number, number];
  assert.deepEqual([a, b, c].toSorted(), open.toSorted(), "the three open ones first");

  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${a}`);
  await page.keyboard.press("Space");
  await storeHas(store, a, (task) => task.status === "done", "Space to mark it done");
  // It moves down among the done ones; the keys stay where it was, on the next open result.
  await eventually(async () => (await found()).indexOf(a) > 1, 5_000, "the done result below the open ones");
  await keysTo(page, `row:${b}`);
  await pause(800);
  await keysTo(page, `row:${b}`);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${c}`);

  // A click on a box: the keys are left as they were (mouse behaviour unchanged).
  await page.locator(`.row[data-task-id="${c}"] .row-done`).click();
  await storeHas(store, c, (task) => task.status === "done", "a click to mark it done");
  await pause(800);
  const after = await keys(page);
  assert.ok([`row:${c}`, `done:${c}`].includes(after), `a click leaves the keys on what was clicked, not on ${after}`);
});

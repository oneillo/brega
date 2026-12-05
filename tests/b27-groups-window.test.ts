// Batch 27, Part A, in the window: with more past due tasks than the window
// takes of a group, Today and every later group still show their tasks, each
// heading's count is the store's, and "N more" on Past due counts every task
// it has. Opened, it draws every task the window holds of it (its share of
// OPEN_LIMIT) and says, in
// plain words, how many more there are. The keys go on from its last row to
// the next group, as at any group's end. The window stays hidden, on a
// throwaway data folder, with its clock fixed and days relative to it.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { OPEN_LIMIT } from "../src/main/views.ts";
import { moreWords, notHeldWords } from "../src/renderer/lists/words.ts";
import { shares } from "../src/store/tasks-tab.ts";
import { addDays } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI } from "./window-edit-helpers.ts";

const DAY = "2026-11-12";
const PAST_DUE = OPEN_LIMIT + 10;
/** What the window holds of Past due: the rest of OPEN_LIMIT once the other groups (3, 2, 2, 2) are whole. */
const HELD = shares([PAST_DUE, 3, 2, 2, 2], OPEN_LIMIT)[0]!;

/** Each group as drawn: its count, its name for VoiceOver, its rows, and its lines under them. */
const drawn = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>("#view .group")].map((g) => [
        g.dataset.group,
        {
          count: g.querySelector(".group-count")?.textContent,
          name: g.querySelector(".group-heading")?.getAttribute("aria-label"),
          rows: g.querySelectorAll(".row[data-task-id]").length,
          more: g.querySelector(".group-more")?.textContent ?? null,
          notHeld: g.querySelector(".group-not-held")?.textContent ?? null,
          fewer: g.querySelector(".group-fewer") !== null,
        },
      ]),
    ),
  );

const keys = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el?.dataset.focusKey ?? el?.tagName ?? "nowhere";
  });
const keysTo = (page: Page, want: string) => eventually(async () => (await keys(page)) === want, 5_000, `the keys on ${want}`).catch(async () => assert.fail(`the keys on ${await keys(page)}, not ${want}`));

test("past the window's limit in Past due, every group shows its tasks and its count, and Past due says how many it doesn't hold", async (t) => {
  const ids = { today: [] as number[], tomorrow: [] as number[] };
  const { page } = await launchApp(t, {
    env: { TASKS_TEST_NOW: `${DAY}T12:00:00` },
    prepare: (s) => {
      for (let i = 0; i < PAST_DUE; i++) s.addTask(CLI, { title: `Past ${i}`, due: addDays(DAY, -1 - (i % 20)) });
      for (let i = 0; i < 3; i++) ids.today.push(s.addTask(CLI, { title: `Today ${i}`, due: DAY }).id);
      for (let i = 0; i < 2; i++) ids.tomorrow.push(s.addTask(CLI, { title: `Tomorrow ${i}`, due: addDays(DAY, 1) }).id);
      for (let i = 0; i < 2; i++) s.addTask(CLI, { title: `Later ${i}`, due: addDays(DAY, 9) });
      for (let i = 0; i < 2; i++) s.addTask(CLI, { title: `Someday ${i}` });
    },
  });
  await eventually(async () => (await drawn(page)).today?.rows === 3, 10_000, "Today's three rows");
  const first = await drawn(page);
  assert.deepEqual(first, {
    past_due: { count: String(PAST_DUE), name: `Past due, ${PAST_DUE} tasks`, rows: 7, more: moreWords(PAST_DUE - 7), notHeld: null, fewer: false },
    today: { count: "3", name: "Today, 3 tasks", rows: 3, more: null, notHeld: null, fewer: false },
    tomorrow: { count: "2", name: "Tomorrow, 2 tasks", rows: 0, more: null, notHeld: null, fewer: false },
    upcoming: { count: "2", name: "Upcoming, 2 tasks", rows: 0, more: null, notHeld: null, fewer: false },
    no_date: { count: "2", name: "No date, 2 tasks", rows: 0, more: null, notHeld: null, fewer: false },
  });

  // "N more" opened: every task the window holds of Past due, then the plain line, then Show fewer.
  await page.locator('.group[data-group="past_due"] .group-more').click();
  await eventually(async () => (await drawn(page)).past_due?.rows === HELD, 10_000, "Past due's held rows");
  const opened = (await drawn(page)).past_due!;
  assert.equal(HELD, OPEN_LIMIT - 9);
  assert.deepEqual(opened, { count: String(PAST_DUE), name: `Past due, ${PAST_DUE} tasks`, rows: HELD, more: null, notHeld: notHeldWords(PAST_DUE - HELD), fewer: true });
  assert.equal(opened.notHeld, "19 more not shown here. Search finds them.");

  // From Past due's last row, Down goes to Today's first, and Up back: the plain line is no stop.
  const last = await page.evaluate(() => {
    const rows = document.querySelectorAll<HTMLElement>('.group[data-group="past_due"] .row[data-task-id]');
    const row = rows[rows.length - 1]!;
    row.focus();
    return row.dataset.focusKey!;
  });
  await keysTo(page, last);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${ids.today[2]}`);
  await page.keyboard.press("ArrowUp");
  await keysTo(page, last);

  // A closed later group opens on its own tasks.
  await page.locator('.group[data-group="tomorrow"] .group-heading').click();
  await eventually(async () => (await drawn(page)).tomorrow?.rows === 2, 5_000, "Tomorrow's two rows");
});

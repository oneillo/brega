// Batch 12, item 5: Done reads as Tasks does, by time. A group for each day:
// Today, Yesterday, then each earlier day by its date, newest first, each
// with a count. Days older than a week start closed, and an open day shows
// seven tasks and a line such as "2 more", as T13 has it for Tasks. "by you",
// "by Writer" and the dropped mark stay, Search still finds everything, and
// the keys walk it as they walk Tasks. A day is the person's own day on the Mac.
// The window runs hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { buildView } from "../src/main/views.ts";
import { DONE_OPEN_DAYS, SHOWN_IN_GROUP } from "../src/renderer/lists/index.ts";
import { dayWords, doneDay, EMPTY_DONE, groupHeading, timeWords } from "../src/renderer/lists/words.ts";
import { openStore, today as todayOf, type Actor, type Store } from "../src/store/index.ts";
import { scratchStore, ownSession, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn, group, readScreen, waitForScreen } from "./window-lists-screen.ts";

const EN = "en-US";

test("Done has a group for each day a task was done or dropped on, the person's own day, newest first, each newest first", (t) => {
  const { store, clock } = scratchStore(t);
  assert.deepEqual(buildView(store, YOU, { tab: "done" }, clock()).groups, [], "nothing done: no groups");
  const finish = (title: string, at: Date, how: "done" | "dropped" = "done", who: Actor = YOU) => {
    clock.set(at);
    const id = store.addTask(YOU, { title }).id;
    if (how === "done") store.finishTask(who, id);
    else store.dropTask(who, id);
  };
  finish("Last year's taxes", new Date(2025, 9, 30, 12, 0));
  finish("Early in November", new Date(2026, 10, 1, 9, 0), "dropped");
  finish("Just after midnight", new Date(2026, 10, 12, 0, 30));
  // Late in the evening on the Mac: on a Mac west of Greenwich, already the 13th in UTC.
  finish("Late last night", new Date(2026, 10, 12, 23, 30), "done", ownSession);
  finish("This morning", new Date(2026, 10, 13, 8, 0));
  finish("Just now", new Date(2026, 10, 13, 10, 0));
  store.addTask(YOU, { title: "Still open" });

  const view = buildView(store, YOU, { tab: "done" }, new Date(2026, 10, 13, 12, 0));
  assert.deepEqual(
    view.groups.map((g) => [g.key, g.rows.map((r) => r.title)]),
    [
      ["done:2026-11-13", ["Just now", "This morning"]],
      ["done:2026-11-12", ["Late last night", "Just after midnight"]],
      ["done:2026-11-01", ["Early in November"]],
      ["done:2025-10-30", ["Last year's taxes"]],
    ],
  );
  assert.equal(view.more, false);
});

test("a day's heading is Today, Yesterday, or its date with the year when it isn't this one; a row under it says the time", () => {
  const today = "2026-11-13";
  assert.deepEqual(
    ["done:2026-11-13", "done:2026-11-12", "done:2026-11-08", "done:2025-10-30"].map((key) => groupHeading(key as `done:${string}`, today, EN)),
    ["Today", "Yesterday", "Nov 8", "Oct 30, 2025"],
  );
  assert.equal(groupHeading("today", today, EN), "Today", "Tasks' own groups keep their names");
  assert.equal(groupHeading("found", today, EN), "Found in all tasks");
  assert.equal(doneDay("done:2026-11-08"), "2026-11-08");
  assert.equal(doneDay("today"), null);
  assert.equal(timeWords(new Date(2026, 10, 13, 9, 14).toISOString(), EN), "9:14 AM");
  assert.equal(DONE_OPEN_DAYS, 7, "a week");
  assert.equal(EMPTY_DONE, "Nothing done yet.");
});

/** This time of day, `n` days ago on the Mac's calendar. */
function daysAgo(n: number): Date {
  const then = new Date();
  then.setDate(then.getDate() - n);
  return then;
}

/** A store on the same file whose clock says `n` days ago, for `fn`. */
function on(store: Store, n: number, fn: (then: Store) => void): void {
  const then = openStore(store.file, { now: () => daysAgo(n) });
  try {
    fn(then);
  } finally {
    then.close();
  }
}

/** What has the keys: "row:3", "heading:done:2026-11-06", "more:done:2026-11-13", or the tag and class of anything else. */
const keys = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "nowhere";
    const group = el.closest<HTMLElement>(".group")?.dataset.group;
    if (el.matches(".row[data-task-id]")) return `row:${el.dataset.taskId}`;
    if (el.matches(".group-heading")) return `heading:${group}`;
    if (el.matches(".group-more")) return `more:${group}`;
    return `${el.tagName.toLowerCase()}.${el.className}`;
  });
const keysTo = (page: Page, want: string) =>
  eventually(async () => (await keys(page)) === want, 5_000, `the keys on ${want}`).catch(async () => assert.fail(`the keys on ${await keys(page)}, not ${want}`));

test("the Done tab: a group for each day with its count, the last week open, seven to a day, who did each, and the keys walk it", async (t) => {
  const ids = { today: [] as number[], yesterday: 0, dropped: 0, six: 0, seven: 0, old: 0 };
  const { page } = await launchApp(t, {
    prepare: (store) => {
      for (let i = 1; i <= 9; i++) {
        const id = store.addTask(YOU, { title: `Today ${i}` }).id;
        store.finishTask(YOU, id);
        ids.today.unshift(id); // Newest first.
      }
      on(store, 1, (then) => {
        const id = then.addTask(YOU, { title: "Draft the post" }).id;
        const { session } = then.startSession(YOU, id, "writer");
        then.finishTask({ kind: "started session", via: "connector", session }, id, "Drafted it.");
        ids.yesterday = id;
      });
      on(store, 3, (then) => void then.dropTask(YOU, (ids.dropped = then.addTask(YOU, { title: "Return the library books" }).id)));
      on(store, DONE_OPEN_DAYS - 1, (then) => void then.finishTask(YOU, (ids.six = then.addTask(YOU, { title: "Six days ago" }).id)));
      on(store, DONE_OPEN_DAYS, (then) => void then.finishTask(YOU, (ids.seven = then.addTask(YOU, { title: "A week ago" }).id)));
      on(store, 40, (then) => void then.finishTask(YOU, (ids.old = then.addTask(YOU, { title: "File the old receipts" }).id)));
      store.addTask(YOU, { title: "Still open" });
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='done']");
  const today = todayOf(new Date());
  const key = (n: number) => `done:${todayOf(daysAgo(n))}`;
  const screen = await waitForScreen(page, (s) => s.tab === "done" && s.groups.length === 6, "Done in its days");

  // Newest first, each with its heading and count; the last week open, older days closed.
  assert.deepEqual(
    screen.groups.map((g) => [g.key, g.title, g.count, g.open]),
    [
      [`done:${today}`, "Today", 9, true],
      [key(1), "Yesterday", 1, true],
      [key(3), dayWords(todayOf(daysAgo(3)), today), 1, true],
      [key(DONE_OPEN_DAYS - 1), dayWords(todayOf(daysAgo(DONE_OPEN_DAYS - 1)), today), 1, true],
      [key(DONE_OPEN_DAYS), dayWords(todayOf(daysAgo(DONE_OPEN_DAYS)), today), 1, false],
      [key(40), dayWords(todayOf(daysAgo(40)), today), 1, false],
    ],
  );
  // Seven to a day, then "2 more", as in Tasks.
  const todays = group(screen, `done:${today}`);
  assert.deepEqual(todays.rows.map((r) => r.id), ids.today.slice(0, SHOWN_IN_GROUP));
  assert.equal(todays.more, "2 more");
  // Who did each, and the dropped mark, stay.
  assert.ok(todays.rows.every((r) => r.by === "by you" && r.done));
  assert.deepEqual(group(screen, key(1)).rows.map((r) => [r.title, r.by, r.done]), [["Draft the post", "by Writer", true]]);
  assert.deepEqual(group(screen, key(3)).rows.map((r) => [r.title, r.by, r.tag]), [["Return the library books", "by you", "Dropped"]]);
  // A closed day shows no tasks.
  assert.deepEqual(group(screen, key(40)).rows, []);
  // Under its day, a row says the time it was done, not the day again; its tooltip has both.
  const said = await page.evaluate((id) => {
    const time = document.querySelector<HTMLTimeElement>(`.row[data-task-id="${id}"] .row-day`)!;
    return { words: time.textContent, title: time.title, label: document.querySelector(`.row[data-task-id="${id}"]`)!.getAttribute("aria-label") };
  }, ids.yesterday);
  assert.notEqual(said.words, "Yesterday");
  assert.match(said.words ?? "", /\d:\d\d/);
  assert.match(said.title, /\d{4}/, "the whole date and time on its tooltip");
  assert.equal(said.label, "Draft the post, done by Writer, yesterday", "VoiceOver reads the row with its day");
  // Each heading is named with its count, as Tasks' are.
  assert.equal(await page.locator(`.group[data-group="${key(40)}"] .group-heading`).getAttribute("aria-label"), `${dayWords(todayOf(daysAgo(40)), today)}, 1 task`);

  // The keys: Down from nowhere to the first row, on through Today's seven, its "2 more", each open day's row, then the closed headings.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${ids.today[0]}`);
  for (let i = 1; i < SHOWN_IN_GROUP; i++) await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${ids.today[SHOWN_IN_GROUP - 1]}`);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `more:done:${today}`);
  for (const id of [ids.yesterday, ids.dropped, ids.six]) {
    await page.keyboard.press("ArrowDown");
    await keysTo(page, `row:${id}`);
  }
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `heading:${key(DONE_OPEN_DAYS)}`);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `heading:${key(40)}`);
  // Return opens a closed day, and Down goes into it.
  await page.keyboard.press("Enter");
  await waitForScreen(page, (s) => group(s, key(40)).open && group(s, key(40)).rows.length === 1, "the old day open");
  await keysTo(page, `heading:${key(40)}`);
  await page.keyboard.press("ArrowDown");
  await keysTo(page, `row:${ids.old}`);
  // Up goes back past the heading of the day now open, as in Tasks; Return on "2 more" shows the rest of Today, the keys on the first it had hidden.
  for (const to of [`heading:${key(DONE_OPEN_DAYS)}`, `row:${ids.six}`, `row:${ids.dropped}`, `row:${ids.yesterday}`, `more:done:${today}`]) {
    await page.keyboard.press("ArrowUp");
    await keysTo(page, to);
  }
  await page.keyboard.press("Enter");
  await keysTo(page, `row:${ids.today[SHOWN_IN_GROUP]}`);
  assert.equal(group(await readScreen(page), `done:${today}`).rows.length, 9);

  // A click on a closed day opens it; a second closes it again.
  await page.click(`.group[data-group="${key(DONE_OPEN_DAYS)}"] .group-heading`);
  await waitForScreen(page, (s) => group(s, key(DONE_OPEN_DAYS)).rows.map((r) => r.id).join() === String(ids.seven), "a week ago open");
  await page.click(`.group[data-group="${key(DONE_OPEN_DAYS)}"] .group-heading`);
  await waitForScreen(page, (s) => !group(s, key(DONE_OPEN_DAYS)).open, "a week ago closed again");

  // Search, from Done, still finds every task, done ones in closed days included.
  await page.locator(".search-input").fill("receipts");
  const found = await waitForScreen(page, (s) => s.groups.some((g) => g.key === "found" && g.rows.length > 0), "the search");
  assert.deepEqual(group(found, "found").rows.map((r) => [r.id, r.title]), [[ids.old, "File the old receipts"]]);
});

test("an empty Done says so, with no groups", async (t) => {
  const { page } = await launchApp(t, { prepare: (store) => void store.addTask(YOU, { title: "Still open" }) });
  await firstDrawn(page);
  await page.click(".tab[data-tab='done']");
  const screen = await waitForScreen(page, (s) => s.tab === "done" && s.empty !== null, "Done, empty");
  assert.deepEqual([screen.groups.length, screen.empty], [0, EMPTY_DONE]);
});

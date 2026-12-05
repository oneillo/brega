// The Tasks tab as you see it: the groups by time with their counts, the
// Mine / Agents / All switch, deferred tasks hidden until asked, the later
// groups closed, seven tasks to an open group, and what each row says. The
// app runs hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, today as todayOf, type Store } from "../src/store/index.ts";
import { SHOWN_IN_GROUP } from "../src/renderer/lists/index.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn, group, readScreen, titlesOnScreen, waitForScreen } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

test("it opens on Tasks and Mine: Past due and Today open, the later groups one line each with a count, empty ones out of sight", async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(YOU, { title: "Due today", due: today });
      store.addTask(YOU, { title: "Due tomorrow", due: addDays(today, 1) });
      store.addTask(YOU, { title: "Due next month", due: addDays(today, 30) });
      store.addTask(YOU, { title: "No dates at all" });
      store.addTask(YOU, { title: "Another with no dates" });
    },
  });
  await firstDrawn(page);
  const screen = await readScreen(page);
  assert.equal(screen.tab, "tasks");
  assert.equal(screen.whose, "mine");
  assert.equal(screen.showDeferred, false);
  assert.deepEqual(
    screen.groups.map((g) => [g.key, g.title, g.count, g.open, g.hidden]),
    [
      ["past_due", "Past due", 0, true, true],
      ["today", "Today", 1, true, false],
      ["tomorrow", "Tomorrow", 1, false, false],
      ["upcoming", "Upcoming", 1, false, false],
      ["no_date", "No date", 2, false, false],
    ],
  );
  assert.deepEqual(titlesOnScreen(screen), { today: ["Due today"], tomorrow: [], upcoming: [], no_date: [] }, "a closed group shows no tasks");
  assert.equal(screen.reviewCount, null, "no count on Review when nothing is there");

  // A click opens a closed group, and another closes it.
  await page.click(".group[data-group='no_date'] .group-heading");
  let now = await waitForScreen(page, (s) => group(s, "no_date").open, "No date to open");
  assert.deepEqual(group(now, "no_date").rows.map((r) => r.title), ["Another with no dates", "No dates at all"]);
  await page.click(".group[data-group='today'] .group-heading");
  now = await waitForScreen(page, (s) => !group(s, "today").open, "Today to close");
  assert.deepEqual(group(now, "today").rows, []);
  assert.equal(group(now, "today").count, 1, "a closed group still says how many it has");
});

test("each task is in its group on the edges: yesterday is past due, a defer day that has come is today, the day after tomorrow is upcoming", async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(YOU, { title: "Due yesterday", due: addDays(today, -1) });
      store.addTask(YOU, { title: "Due today", due: today });
      store.addTask(YOU, { title: "Deferred until today", deferUntil: today });
      store.addTask(YOU, { title: "Deferred until yesterday", deferUntil: addDays(today, -1) });
      store.addTask(YOU, { title: "Due tomorrow", due: addDays(today, 1) });
      store.addTask(YOU, { title: "Due in two days", due: addDays(today, 2) });
      store.addTask(YOU, { title: "Due in a year", due: addDays(today, 365) });
      store.addTask(YOU, { title: "No dates" });
    },
  });
  await firstDrawn(page);
  for (const key of ["tomorrow", "upcoming", "no_date"]) await page.click(`.group[data-group='${key}'] .group-heading`);
  const screen = await waitForScreen(page, (s) => s.groups.every((g) => g.open), "every group to be open");
  assert.deepEqual(titlesOnScreen(screen), {
    past_due: ["Due yesterday"],
    today: ["Due today", "Deferred until yesterday", "Deferred until today"],
    tomorrow: ["Due tomorrow"],
    upcoming: ["Due in two days", "Due in a year"],
    no_date: ["No dates"],
  });
});

test("a row shows its title, its due day in words, the agent who has it and its status; a past due day stands out", async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(YOU, { title: "Late one", due: addDays(today, -1) });
      store.addTask(YOU, { title: "Mine today", due: today });
      store.addTask(YOU, { title: "No due day, deferred until today", deferUntil: today });
      const writing = store.addTask(YOU, { title: "Draft the post", due: today, who: "writer" });
      store.startSession(YOU, writing.id, "writer");
      store.addTask(YOU, { title: "Plan the block", due: addDays(today, 2), who: "trainer" });
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await page.click(".group[data-group='upcoming'] .group-heading");
  const screen = await waitForScreen(page, (s) => s.whose === "all" && group(s, "upcoming").open, "All, with Upcoming open");
  const row = (title: string) => screen.groups.flatMap((g) => g.rows).find((r) => r.title === title)!;

  assert.deepEqual([row("Late one").due, row("Late one").dueWords, row("Late one").late], [addDays(today, -1), "Yesterday", true]);
  // Under Today, no "Today": the heading says it (Batch 10, F-19).
  assert.deepEqual([row("Mine today").dueWords, row("Mine today").late, row("Mine today").who, row("Mine today").tag], [null, false, null, null], "your own open task due today shows nothing more");
  assert.equal(row("No due day, deferred until today").due, null, "no due day, no day on the row");
  // Its session is working on it now, so it says so in place of "In progress" (src/renderer/agents/).
  assert.deepEqual([row("Draft the post").who, row("Draft the post").tag], ["Writer", "Working now"]);
  assert.deepEqual([row("Plan the block").who, row("Plan the block").due, row("Plan the block").tag], ["Trainer", addDays(today, 2), null]);
  assert.ok(row("Plan the block").dueWords && row("Plan the block").dueWords !== addDays(today, 2), "the day is in words, not a raw date");
  for (const r of screen.groups.flatMap((g) => g.rows)) assert.equal(r.done, false, "an open task's box is empty");
});

test("the switch counts each side, starts on Mine, and remembers where you left it after the app is closed", async (t) => {
  const today = todayOf(new Date());
  const prepare = (store: Store) => {
    store.addTask(YOU, { title: "Mine 1", due: today });
    store.addTask(YOU, { title: "Mine 2", due: today });
    store.addTask(YOU, { title: "Mine, deferred", deferUntil: addDays(today, 3) });
    store.addTask(YOU, { title: "Writer's", due: today, who: "writer" });
  };
  const first = await launchApp(t, { prepare });
  await firstDrawn(first.page);
  let screen = await readScreen(first.page);
  assert.equal(screen.whose, "mine");
  assert.deepEqual(screen.counts, { mine: 2, agents: 1, all: 3 }, "deferred tasks aren't counted");
  assert.deepEqual(titlesOnScreen(screen).today, ["Mine 2", "Mine 1"]);

  await first.page.click(".whose-option[data-whose='agents']");
  screen = await waitForScreen(first.page, (s) => s.whose === "agents", "the switch on Agents");
  assert.deepEqual(titlesOnScreen(screen), { today: ["Writer's"] });
  await first.page.click(".whose-option[data-whose='all']");
  screen = await waitForScreen(first.page, (s) => s.whose === "all", "the switch on All");
  assert.deepEqual(titlesOnScreen(screen).today, ["Writer's", "Mine 2", "Mine 1"]);
  await first.page.click(".whose-option[data-whose='agents']");
  await waitForScreen(first.page, (s) => s.whose === "agents", "the switch back on Agents");

  // The other tabs and back keep it too.
  await first.page.click(".tab[data-tab='done']");
  await waitForScreen(first.page, (s) => s.tab === "done", "Done in front");
  await first.page.click(".tab[data-tab='tasks']");
  await waitForScreen(first.page, (s) => s.tab === "tasks" && s.whose === "agents", "Tasks back, still on Agents");
  await first.app.close();

  const again = await launchApp(t, { folder: first.folder });
  await firstDrawn(again.page);
  screen = await waitForScreen(again.page, (s) => s.whose !== null, "the switch");
  assert.equal(screen.whose, "agents", "the switch is where it was left");
  assert.deepEqual(titlesOnScreen(screen), { today: ["Writer's"] });
});

test("deferred tasks are hidden until their day; Show deferred brings them in, greyed, with the day they come back", async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(YOU, { title: "Showing", due: today });
      store.addTask(YOU, { title: "Back tomorrow", deferUntil: addDays(today, 1) });
      store.addTask(YOU, { title: "Back next week, due later", deferUntil: addDays(today, 7), due: addDays(today, 10) });
    },
  });
  await firstDrawn(page);
  let screen = await readScreen(page);
  assert.deepEqual(titlesOnScreen(screen), { today: ["Showing"] });
  assert.deepEqual([group(screen, "tomorrow").count, group(screen, "tomorrow").hidden, group(screen, "upcoming").hidden], [0, true, true], "hidden tasks aren't counted either");
  assert.deepEqual(screen.counts, { mine: 1, agents: 0, all: 1 }, "nor on the switch");

  await page.check(".show-deferred input");
  screen = await waitForScreen(page, (s) => s.showDeferred === true && group(s, "tomorrow").count === 1, "deferred tasks to show");
  // The counts take in the deferred tasks shown (Batch 13, L-12): the switch's and the groups' agree.
  assert.deepEqual(screen.counts, { mine: 3, agents: 0, all: 3 }, "the switch counts the deferred tasks shown");
  assert.equal(screen.groups.reduce((n, g) => n + (g.count ?? 0), 0), 3, "as the groups do");
  await page.click(".group[data-group='tomorrow'] .group-heading");
  await page.click(".group[data-group='upcoming'] .group-heading");
  screen = await waitForScreen(page, (s) => group(s, "tomorrow").open && group(s, "upcoming").open, "Tomorrow and Upcoming open");
  const [tomorrow] = group(screen, "tomorrow").rows;
  const [later] = group(screen, "upcoming").rows;
  assert.deepEqual([tomorrow?.title, tomorrow?.deferred, tomorrow?.back, tomorrow?.backWords], ["Back tomorrow", true, addDays(today, 1), "Comes back tomorrow"]);
  assert.deepEqual([later?.title, later?.deferred, later?.back, later?.due], ["Back next week, due later", true, addDays(today, 7), addDays(today, 10)]);
  assert.match(later?.backWords ?? "", /^Comes back /);
  const greyed = await page.evaluate(() => {
    const colour = (sel: string) => getComputedStyle(document.querySelector(sel)!).color;
    return { deferred: colour(".row.deferred .row-title"), plain: colour(".row:not(.deferred) .row-title") };
  });
  assert.notEqual(greyed.deferred, greyed.plain, "a deferred task is greyed");
  assert.equal(group(screen, "today").rows[0]?.deferred, false);

  await page.uncheck(".show-deferred input");
  screen = await waitForScreen(page, (s) => s.showDeferred === false, "deferred tasks hidden again");
  assert.deepEqual(titlesOnScreen(screen), { today: ["Showing"] });
  assert.deepEqual(screen.counts, { mine: 1, agents: 0, all: 1 }, "and out of the counts again");
});

test(`an open group shows its first ${SHOWN_IN_GROUP} tasks and an "N more" line that shows the rest`, async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      for (let i = 10; i >= 1; i--) store.addTask(YOU, { title: `Today ${i}`, due: today });
      for (let i = 1; i <= SHOWN_IN_GROUP; i++) store.addTask(YOU, { title: `Late ${i}`, due: addDays(today, -1) });
    },
  });
  await firstDrawn(page);
  let screen = await readScreen(page);
  assert.equal(SHOWN_IN_GROUP, 7, "seven, as the spec says");
  assert.deepEqual(group(screen, "today").rows.map((r) => r.title), ["Today 1", "Today 2", "Today 3", "Today 4", "Today 5", "Today 6", "Today 7"]);
  assert.equal(group(screen, "today").count, 10);
  assert.equal(group(screen, "today").more, "3 more");
  assert.equal(group(screen, "past_due").rows.length, SHOWN_IN_GROUP);
  assert.equal(group(screen, "past_due").more, null, "exactly seven: no line");

  await page.click(".group[data-group='today'] .group-more");
  screen = await waitForScreen(page, (s) => group(s, "today").rows.length === 10, "all of Today");
  assert.equal(group(screen, "today").more, null);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.querySelector(".row-title")?.textContent), "Today 8", "the keys go to the first task the line had hidden");

  // Closing the group and opening it again goes back to seven.
  await page.click(".group[data-group='today'] .group-heading");
  await page.click(".group[data-group='today'] .group-heading");
  screen = await waitForScreen(page, (s) => group(s, "today").open, "Today open again");
  assert.deepEqual([group(screen, "today").rows.length, group(screen, "today").more], [SHOWN_IN_GROUP, "3 more"]);
});

test("an empty list says so in plain words, for each side of the switch", async (t) => {
  // One task, done: with none at all, the first run says how to add one (Batch 10, F-22).
  const { page } = await launchApp(t, { prepare: (store) => void store.finishTask(YOU, store.addTask(YOU, { title: "Done already" }).id) });
  await firstDrawn(page);
  let screen = await readScreen(page);
  assert.ok(screen.groups.every((g) => g.hidden), "no empty group takes room");
  assert.equal(screen.empty, "Nothing waits on you.");
  await page.click(".whose-option[data-whose='agents']");
  screen = await waitForScreen(page, (s) => s.whose === "agents", "Agents");
  assert.equal(screen.empty, "Your agents have nothing.");
});

test("the arrows move between tasks, Return or a click opens one, and Escape closes it", async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(YOU, { title: "Third", due: today });
      store.addTask(YOU, { title: "Second", due: today });
      store.addTask(YOU, { title: "First", due: addDays(today, -2) });
    },
  });
  await firstDrawn(page);
  const keysOn = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.querySelector(".row-title")?.textContent ?? null);
  const open = () => page.evaluate(() => (document.getElementById("detail")!.hidden ? null : document.querySelector(".row[aria-selected='true'] .row-title")?.textContent ?? "?"));

  // With nothing holding the keys, the down arrow starts at the top of the list.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowDown");
  assert.equal(await keysOn(), "First");
  await page.keyboard.press("ArrowDown");
  assert.equal(await keysOn(), "Second", "across from Past due into Today");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await keysOn(), "Third", "it stops at the last");
  await page.keyboard.press("ArrowUp");
  assert.equal(await keysOn(), "Second");
  assert.equal(await open(), null, "moving opens nothing");

  await page.keyboard.press("Enter");
  await waitForScreen(page, (s) => s.groups.some((g) => g.rows.some((r) => r.selected && r.title === "Second")), "Second to open");
  assert.equal(await open(), "Second");
  assert.equal(await page.textContent("#detail-facts dd[data-fact='id']"), "T-2");

  // With the detail open, it follows the keys.
  await page.keyboard.press("ArrowDown");
  await waitForScreen(page, (s) => s.groups.some((g) => g.rows.some((r) => r.selected && r.title === "Third")), "the detail to follow");
  assert.equal(await page.textContent("#detail-facts dd[data-fact='id']"), "T-1");

  await page.keyboard.press("Escape");
  await waitForScreen(page, (s) => s.groups.every((g) => g.rows.every((r) => !r.selected)), "the detail to close");
  assert.equal(await open(), null);
  assert.equal(await keysOn(), "Third", "the keys stay in the list");

  await page.click(".row[data-task-id='3'] .row-title");
  await waitForScreen(page, (s) => s.groups.some((g) => g.rows.some((r) => r.selected && r.title === "First")), "a click to open First");
  assert.equal(await page.textContent("#detail-facts dd[data-fact='id']"), "T-3");
});

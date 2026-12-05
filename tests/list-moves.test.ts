// What the list does as tasks come and go (Batch 10, builder L): a ticked
// task shows its tick for a moment before it leaves, and nothing moves under
// the pointer until then (F-14); the open task that leaves the list takes no
// other row's ring, and Down goes on from where it was (F-4); a task the person adds
// into a closed group lights that group's heading for a moment, and the group
// stays closed (F-3); the first run says how to add a task, the pane says
// nothing, and the keys start in Add a task (F-22). One hidden app per test,
// on a throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Store } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, openTask, rowOf, rowShown, storeHas, taskIn, TODAY, TOMORROW } from "./window-edit-helpers.ts";

const FIRST_RUN = "No tasks yet. Type one in Add a task, or press Control-Option-Space from any app.";

/** Three tasks due today: T-1, T-2 and T-3, drawn newest first (T-3 on top). */
const threeToday = (store: Store) => {
  for (const title of ["Call the bank", "Write the weekly update", "Order coffee beans"]) store.addTask(CLI, { title, due: TODAY });
};

const top = (page: Page, id: number) => rowOf(page, id).evaluate((el) => el.getBoundingClientRect().top);
const keysOn = (page: Page) =>
  page.evaluate(() => {
    const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".row[data-task-id]");
    return row ? Number(row.dataset.taskId) : null;
  });
const openId = (page: Page) =>
  page.evaluate(() => {
    if (document.getElementById("detail")!.hidden) return null;
    return (document.querySelector<HTMLInputElement>("#detail .edit-title")?.value ?? "") || "?";
  });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a ticked task shows its tick for a moment, with no row moving, then leaves; a second tick in that moment takes it back", async (t) => {
  const { page, store } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);
  const below = await top(page, 1);

  const ticked = Date.now();
  await rowOf(page, 2).locator(".row-done").click();
  assert.equal(await rowOf(page, 2).locator(".row-done").isChecked(), true, "the tick shows at once");
  await pause(250);
  // Marked done at once, so closing the window in the moment loses nothing (Batch 10 review, R-1).
  assert.equal(taskIn(store, 2).status, "done", "done at once");
  assert.equal(await rowOf(page, 2).count(), 1, "its row is still there");
  assert.equal(await top(page, 1), below, "the row under it hasn't moved");
  assert.equal(await rowOf(page, 2).locator(".row-done").isChecked(), true, "still ticked");
  await eventually(async () => (await rowOf(page, 2).count()) === 0, 5_000, "its row to leave");
  const after = Date.now() - ticked;
  assert.ok(after >= 450 && after < 1_500, `it leaves after a moment: ${after} ms`);

  // Ticked twice in the moment: the finish is taken back, and it is open as before.
  await rowOf(page, 3).locator(".row-done").click();
  await pause(150);
  await rowOf(page, 3).locator(".row-done").click();
  await pause(900);
  assert.equal(taskIn(store, 3).status, "open", "T-3 still open");
  assert.equal(await rowOf(page, 3).locator(".row-done").isChecked(), false, "and its box empty");
  assert.equal(await rowOf(page, 3).count(), 1);
});

test("an open task that leaves the list takes no other row's ring; T acts on it still, and Down and Up go on from where it was", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);
  await openTask(page, 2);
  await rowOf(page, 2).focus();
  await page.keyboard.press("t");
  await storeHas(store, 2, (x) => x.deferUntil === TOMORROW, "T: T-2 until tomorrow");
  await eventually(async () => (await rowOf(page, 2).count()) === 0, 5_000, "its row to leave");
  assert.equal(await openId(page), "Write the weekly update", "the pane keeps it");
  assert.equal(await keysOn(page), null, "no row has the keys");
  const ringed = await page.evaluate(() => [...document.querySelectorAll(".row")].filter((r) => r.matches(":focus, :focus-within, [aria-selected='true']")).length);
  assert.equal(ringed, 0, "no row is ringed or marked open");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "view", "the keys wait in the list");

  // Undo (Command-Z, from the menu) puts it back, and the keys go back to it.
  await chooseMenu(app, "undo");
  await storeHas(store, 2, (x) => x.deferUntil === null, "undone");
  await eventually(async () => (await keysOn(page)) === 2, 5_000, "the keys back on T-2");

  // Again, then Down: the row now in its place opens, none is skipped.
  await page.keyboard.press("t");
  await storeHas(store, 2, (x) => x.deferUntil === TOMORROW);
  await eventually(async () => (await keysOn(page)) === null && (await rowOf(page, 2).count()) === 0, 5_000, "the keys on no row");
  await page.keyboard.press("ArrowDown");
  await eventually(async () => (await openId(page)) === "Call the bank", 5_000, "Down to open T-1");
  assert.equal(await keysOn(page), 1);

  // And Up from a gap: the row above.
  await page.keyboard.press("t");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW);
  await eventually(async () => (await keysOn(page)) === null && (await rowOf(page, 1).count()) === 0, 5_000, "the keys on no row");
  await page.keyboard.press("ArrowUp");
  await eventually(async () => (await openId(page)) === "Order coffee beans", 5_000, "Up to open T-3");
  assert.equal(await keysOn(page), 3);
});

test("a task the person adds into a closed group lights its heading for a moment, and the group stays closed; one they can see lights nothing", async (t) => {
  const { page, store } = await launchApp(t, { prepare: threeToday });
  await rowShown(page, 1);
  const box = page.locator(".quick-add-input");
  await box.fill("Call the plumber tomorrow");
  await box.press("Enter");
  await storeHas(store, 4, (x) => x.due === TOMORROW, "the task added");
  const tomorrow = page.locator("section.group[data-group='tomorrow']");
  await eventually(() => tomorrow.evaluate((s) => s.classList.contains("lit")), 2_000, "Tomorrow lit");
  const heading = tomorrow.locator(".group-heading");
  const lit = await heading.evaluate((h) => {
    const style = getComputedStyle(h);
    return { name: style.animationName, duration: style.animationDuration, colour: style.backgroundColor, expanded: h.getAttribute("aria-expanded") };
  });
  assert.equal(lit.name, "group-lit");
  assert.equal(lit.duration, "2s", "for two seconds");
  assert.notEqual(lit.colour, "rgba(0, 0, 0, 0)", "lit now");
  assert.equal(lit.expanded, "false", "the group stays closed");
  assert.equal(await tomorrow.locator(".row").count(), 0, "its rows stay hidden");
  await pause(2_300);
  assert.equal(await heading.evaluate((h) => getComputedStyle(h).backgroundColor), "rgba(0, 0, 0, 0)", "and then not");

  await box.fill("Pay the rent today");
  await box.press("Enter");
  await storeHas(store, 5, (x) => x.due === TODAY);
  await rowShown(page, 5);
  await pause(200);
  assert.equal(await page.locator("section.group.lit").count(), 0, "in sight: nothing lit");
});

test("the first run says how to add a task, the pane says nothing, and the keys start in Add a task", async (t) => {
  const { page, store } = await launchApp(t);
  const empty = page.locator("#view .view-empty");
  await eventually(async () => (await empty.textContent()) === FIRST_RUN, 5_000, "the first run's words");
  const pane = await page.evaluate(() => {
    const words = document.querySelector<HTMLElement>("#detail-none .detail-none-words")!;
    return { visibility: getComputedStyle(words).visibility, keys: document.activeElement?.className ?? "" };
  });
  assert.equal(pane.visibility, "hidden", "the pane says nothing");
  assert.match(pane.keys, /quick-add-input/, "the keys are in Add a task");

  // An agent's task: not a first run any more, and Mine has nothing for the person.
  store.addTask(CLI, { title: "Draft the newsletter", who: "writer", due: TODAY });
  await eventually(async () => (await empty.textContent()) === "Nothing waits on you.", 5_000, "Mine's own words");
  assert.equal(await page.locator("#detail-none .detail-none-words").evaluate((w) => getComputedStyle(w).visibility), "visible");
});

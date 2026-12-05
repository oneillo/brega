// Dragging on the Tasks tab: up and down within a day, among another day's
// tasks, and onto another group, each undone by Command-Z. The drag is
// played with the page's own drag events, as the window gets them from a mouse.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { daySaid, nextWeek } from "../src/renderer/edit/days.ts";
import { addDays, compareInGroup } from "../src/store/index.ts";
import type { Store } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, rowShown, storeHas, taskIn, TODAY, TOMORROW } from "./window-edit-helpers.ts";

type Target = { row: number; where: "before" | "after" } | { group: string };

/** Drag a task's row and drop it on another row or a group. False when the window wouldn't take it there. */
async function drag(page: Page, id: number, target: Target): Promise<boolean> {
  return page.evaluate(
    ({ id, target }) => {
      const source = document.querySelector(`.row[data-task-id="${id}"]`);
      const to = "row" in target ? document.querySelector(`.row[data-task-id="${target.row}"]`) : document.querySelector(`.group[data-group="${target.group}"]`);
      if (!source || !to) throw new Error("Nothing to drag or nowhere to drop.");
      const data = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data }));
      const box = to.getBoundingClientRect();
      const y = "row" in target && target.where === "after" ? box.bottom - 1 : box.top + 1;
      const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 10, clientY: y };
      const over = new DragEvent("dragover", at);
      to.dispatchEvent(over);
      // As in a real drag, a drop comes only where the window said it could go.
      if (over.defaultPrevented) to.dispatchEvent(new DragEvent("drop", at));
      source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
      return over.defaultPrevented;
    },
    { id, target },
  );
}

/** The order the window shows a group in. */
const shownOrder = (page: Page, group: string) =>
  page.evaluate((key) => [...document.querySelectorAll<HTMLElement>(`.group[data-group="${key}"] .row`)].map((r) => Number(r.dataset.taskId)), group);

/** The order the store keeps a day's tasks in. */
const keptOrder = (store: Store, due: string) =>
  store
    .listTasks(CLI)
    .filter((x) => x.due === due)
    .sort(compareInGroup)
    .map((x) => x.id);

/** Open a group that starts closed (Tomorrow, Upcoming, No date). */
async function openGroup(page: Page, group: string): Promise<void> {
  await page.click(`.group[data-group="${group}"] .group-heading`);
  await page.locator(`.group[data-group="${group}"] .row`).first().waitFor({ state: "attached", timeout: 5_000 });
}

async function shows(page: Page, group: string, order: number[]): Promise<void> {
  await eventually(async () => (await shownOrder(page, group)).join() === order.join(), 5_000, `${group} to show ${order.join()}`);
}

test("dragging up and down puts a task in its place within its day, and undo puts it back", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      for (const title of ["Pack the car", "Water the garden", "Lock the shed"]) s.addTask(CLI, { title, due: TODAY });
    },
  });
  // A new task goes to the top of its day.
  await shows(page, "today", [3, 2, 1]);
  const trail = store.trail(CLI, 1).length;

  assert.equal(await drag(page, 1, { row: 3, where: "before" }), true);
  await shows(page, "today", [1, 3, 2]);
  assert.deepEqual(keptOrder(store, TODAY), [1, 3, 2]);
  assert.equal(store.trail(CLI, 1).length, trail, "the order says nothing about the task, so no trail line");

  await chooseMenu(app, "undo");
  await shows(page, "today", [3, 2, 1]);
  await noticeSays(page, 'Undid moving "Pack the car".');

  assert.equal(await drag(page, 3, { row: 1, where: "after" }), true);
  await shows(page, "today", [2, 1, 3]);
  assert.deepEqual(keptOrder(store, TODAY), [2, 1, 3]);

  // Dropped where it already is, nothing happens.
  assert.equal(await drag(page, 3, { row: 1, where: "after" }), false);
});

test("dropped on another group a task takes its day: Tomorrow, Upcoming a week out, No date clears its dates; Past due takes nothing", async (t) => {
  const yesterday = addDays(TODAY, -1);
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Pick up the suit", due: TODAY, deferUntil: yesterday });
      s.addTask(CLI, { title: "Late already", due: addDays(TODAY, -3) });
    },
  });
  await rowShown(page, 1);
  const undo = async () => {
    await chooseMenu(app, "undo");
    await storeHas(store, 1, (x) => x.due === TODAY && x.deferUntil === yesterday, "the drop undone");
    await rowShown(page, 1);
  };

  assert.equal(await drag(page, 1, { group: "tomorrow" }), true);
  await storeHas(store, 1, (x) => x.due === TOMORROW, "due tomorrow");
  await noticeSays(page, '"Pick up the suit" is now due tomorrow.');
  await undo();

  assert.equal(await drag(page, 1, { group: "upcoming" }), true);
  await storeHas(store, 1, (x) => x.due === nextWeek(TODAY), "due in a week");
  await undo();

  assert.equal(await drag(page, 1, { group: "no_date" }), true);
  const undated = await storeHas(store, 1, (x) => x.due === null, "no due day");
  assert.equal(undated.deferUntil, null, "and no defer day, so it is in No date");
  await noticeSays(page, '"Pick up the suit" no longer has a due day.');
  await undo();

  const before = JSON.stringify(taskIn(store, 1));
  assert.equal(await drag(page, 1, { group: "past_due" }), false);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(JSON.stringify(taskIn(store, 1)), before);
});

test("dropped among another day's tasks, a task takes that day and goes where it was dropped; undo puts both back", async (t) => {
  const [soon, later] = [addDays(TODAY, 3), addDays(TODAY, 5)];
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Send the forms", due: soon });
      s.addTask(CLI, { title: "Call the vet", due: later });
      s.addTask(CLI, { title: "Pay the water bill", due: later });
    },
  });
  await openGroup(page, "upcoming");
  await shows(page, "upcoming", [1, 3, 2]);

  assert.equal(await drag(page, 1, { row: 3, where: "after" }), true);
  await storeHas(store, 1, (x) => x.due === later, "the day it was dropped among");
  await shows(page, "upcoming", [3, 1, 2]);
  await noticeSays(page, `"Send the forms" is now due ${daySaid(later, TODAY)}.`);

  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.due === soon, "its own day again");
  await shows(page, "upcoming", [1, 3, 2]);
  assert.deepEqual(keptOrder(store, later), [3, 2]);
});

test("in Past due a task moves only among those due the same day: a drop among another day's tasks is refused, and says why", async (t) => {
  const [early, late] = [addDays(TODAY, -3), addDays(TODAY, -1)];
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Send the forms", due: early });
      s.addTask(CLI, { title: "Call the vet", due: late });
      s.addTask(CLI, { title: "Pay the water bill", due: late });
    },
  });
  await shows(page, "past_due", [1, 3, 2]);

  // Put first, before the day ahead of its own: its deadline stays.
  assert.equal(await drag(page, 2, { row: 1, where: "before" }), false);
  await noticeSays(page, 'In Past due, "Call the vet" moves only among tasks due the same day. To give it another day, change its due day.');
  assert.equal(taskIn(store, 2).due, late);
  assert.equal(await drag(page, 1, { row: 3, where: "after" }), false);
  assert.equal(taskIn(store, 1).due, early);

  // Within its own day it moves.
  assert.equal(await drag(page, 2, { row: 3, where: "before" }), true);
  await shows(page, "past_due", [1, 2, 3]);
  assert.deepEqual([taskIn(store, 2).due, taskIn(store, 3).due], [late, late]);
});

test("in Today a task with no due day stays below those due today, and says why; among its own kind it moves", async (t) => {
  const yesterday = addDays(TODAY, -1);
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Pack the car", due: TODAY });
      s.addTask(CLI, { title: "Water the garden", due: TODAY });
      s.addTask(CLI, { title: "Back from yesterday", deferUntil: yesterday });
      s.addTask(CLI, { title: "Also back", deferUntil: yesterday });
    },
  });
  await shows(page, "today", [2, 1, 4, 3]);

  assert.equal(await drag(page, 3, { row: 2, where: "before" }), false);
  await noticeSays(page, '"Back from yesterday" has no due day, so it stays below the tasks due today. To put it among them, give it a due day.');
  assert.equal(taskIn(store, 3).due, null, "still no due day, so it won't be past due tomorrow");

  assert.equal(await drag(page, 3, { row: 4, where: "before" }), true);
  await shows(page, "today", [2, 1, 3, 4]);
  assert.equal(taskIn(store, 3).due, null);
});

test("a drag that clears a defer day says the task is no longer deferred", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Renew the parking permit", due: addDays(TODAY, 10), deferUntil: addDays(TODAY, 8) });
      s.addTask(CLI, { title: "Book the dentist", due: addDays(TODAY, 3) });
    },
  });
  await page.check(".show-deferred input");
  await openGroup(page, "upcoming");
  await shows(page, "upcoming", [2, 1]);

  assert.equal(await drag(page, 1, { row: 2, where: "before" }), true);
  const moved = await storeHas(store, 1, (x) => x.due === addDays(TODAY, 3), "due with the task it was dropped by");
  assert.equal(moved.deferUntil, null);
  await noticeSays(page, `"Renew the parking permit" is now due ${daySaid(addDays(TODAY, 3), TODAY)} and is no longer deferred.`);
});

test("outside the Tasks tab a drag lands nowhere, and is never cancelled, so the lists see it end", async (t) => {
  const { page } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Fold the laundry", due: TODAY }) });
  await page.locator(".search-input").fill("laundry");
  const found = '.group[data-group="found"] .row[data-task-id="1"]';
  await page.locator(found).waitFor({ state: "attached", timeout: 5_000 });
  const result = await page.evaluate((selector) => {
    const source = document.querySelector(selector)!;
    const data = new DataTransfer();
    const start = new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data });
    source.dispatchEvent(start);
    const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data });
    source.closest(".group")!.dispatchEvent(over);
    source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
    return { cancelled: start.defaultPrevented, accepted: over.defaultPrevented };
  }, found);
  assert.deepEqual(result, { cancelled: false, accepted: false });
});

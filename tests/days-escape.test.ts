// Batch 12, item 2, which changes how the person works: Escape in a box that reads a
// day keeps what they typed, as clicking away does, the way Batch 10 made it
// for the title and the notes (F-1). Due, Defer until (by Tab or a click),
// the D key's box, and Add a task, whose day is the last words of its one
// box. A saved day is taken back by Command-Z; a day it can't read stays in
// its box, marked, and nothing is saved; Add a task adds nothing, and what
// was typed is there when the person comes back. The keys go back where they were
// (Batch 11, G-4). The window stays hidden, on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, command, noticeSays, openTask, rowShown, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

const row = (id: number) => `#view .row[data-task-id="${id}"]`;
const keysOn = (page: Page, selector: string) => page.evaluate((s) => document.activeElement !== null && document.activeElement === document.querySelector(s), selector);
const keysTo = (page: Page, selector: string, what: string) => eventually(() => keysOn(page, selector), 5_000, `the keys on ${what}`);
const openId = (page: Page) => page.evaluate(() => (document.getElementById("detail")!.hidden ? null : Number(document.querySelector<HTMLElement>("#detail-fields .edit")?.dataset.taskId ?? -1)));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("Escape in Due, in Defer until and in the D key's box keeps the day typed, gives the keys back to the task's row, and Command-Z takes it back", async (t) => {
  let id = 0;
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Call the bank", due: TODAY });
      id = s.addTask(CLI, { title: "Renew passports", due: TODAY }).id;
    },
  });
  await openTask(page, id);
  const pane = page.locator("#detail-fields");
  const yesterday = addDays(TODAY, -1);

  // Due, by a click: past due now, a group that stays open, so the row is still there for the keys.
  const due = pane.getByLabel("Due", { exact: true });
  await due.click();
  await due.fill("yesterday");
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.due === yesterday, "Due kept as typed");
  await keysTo(page, row(id), "the task's row, after Escape in Due");
  assert.equal(await openId(page), id, "the task stays open");
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid the change to "Renew passports".');
  await storeHas(store, id, (x) => x.due === TODAY, "Due back as it was");

  // Defer until, by a click.
  const defer = pane.getByLabel("Defer until", { exact: true });
  await defer.click();
  await defer.fill("today");
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.deferUntil === TODAY, "Defer until kept as typed");
  await keysTo(page, row(id), "the task's row, after Escape in Defer until");
  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.deferUntil === null, "Defer until back as it was");

  // The D key's box: from the row, D, a day, Escape. A day still to come: the task leaves the list, and the pane keeps it.
  const friday = addDays(TODAY, 3);
  await page.locator(row(id)).focus();
  await page.keyboard.press("d");
  await keysTo(page, "#detail-fields .edit-field-defer .edit-day", "Defer until, by D");
  await page.keyboard.type(friday);
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.deferUntil === friday, "the D key's day kept as typed");
  assert.equal(await openId(page), id, "the task stays open");
  assert.equal(await defer.evaluate((el) => el === document.activeElement), false, "Escape left the box");
  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.deferUntil === null, "the defer taken back");
});

test("Escape on a day it can't read leaves it in its box, marked, and saves nothing", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, { prepare: (s) => void (id = s.addTask(CLI, { title: "Renew passports", due: TODAY }).id) });
  await openTask(page, id);
  const before = JSON.stringify({ task: taskIn(store, id), trail: store.trail(CLI, id) });
  const due = page.locator("#detail-fields").getByLabel("Due", { exact: true });
  await due.click();
  await due.fill("someday");
  await page.keyboard.press("Escape");
  await keysTo(page, row(id), "the task's row, after Escape");
  const box = (await eventually(
    () =>
      page.evaluate(() => {
        const field = document.querySelector<HTMLInputElement>('#detail-fields .edit-day[aria-label="Due"]')!;
        const line = field.closest(".edit-field")!.querySelector<HTMLElement>(".edit-day-bad")!;
        return line.hidden ? null : { value: field.value, invalid: field.getAttribute("aria-invalid"), line: line.textContent };
      }),
    5_000,
    "the line under Due",
  ))!;
  assert.equal(box.value, "someday", "what the person typed stays");
  assert.equal(box.invalid, "true", "marked");
  assert.match(box.line ?? "", /^Not a day\./);
  await pause(300);
  assert.equal(JSON.stringify({ task: taskIn(store, id), trail: store.trail(CLI, id) }), before, "nothing saved");
});

test("Escape in Add a task keeps what was typed, adds nothing, and gives the keys back; it is there to add when the person comes back", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the bank", due: TODAY }) });
  await rowShown(page, 1);
  await page.locator(row(1)).focus();
  await command(app, "quick-add");
  await keysTo(page, ".quick-add-input", "Add a task");
  await page.keyboard.type("Call the plumber fri");
  await page.keyboard.press("Escape");
  await keysTo(page, row(1), "the row the keys came from");
  const input = page.locator(".quick-add-input");
  assert.equal(await input.inputValue(), "Call the plumber fri", "kept in the box");
  await pause(300);
  assert.equal(store.listTasks(CLI, {}).length, 1, "nothing added");

  // Back with Command-N: what the person typed is there, and Return adds it, its day read.
  await command(app, "quick-add");
  await keysTo(page, ".quick-add-input", "Add a task, again");
  await page.keyboard.press("Enter");
  const added = await storeHas(store, 2, (x) => x.title === "Call the plumber", "the task added");
  assert.notEqual(added.due, null, "its day read from the words");
  assert.equal(await input.inputValue(), "", "the box empties once it is added");
});

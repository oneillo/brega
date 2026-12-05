// The detail pane's size (first feedback, 2026-11-12): a divider
// between the list and the details that you can drag, remembered, and notes
// shown whole in a box that grows with its text, never a small box that
// scrolls. The app runs hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { today as todayOf } from "../src/store/index.ts";
import { DEFAULT_LIST, MIN_DETAIL, MIN_LIST, STEP } from "../src/renderer/shell/divider.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { ownSession as AGENT } from "./helpers/store-setup.ts";

const NINE_LINES = Array.from({ length: 9 }, (_, i) => `Step ${i + 1}: something an agent wrote down for later.`).join("\n");

async function open(page: Page, id: number) {
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await waitForScreen(page, (s) => s.groups.some((g) => g.rows.some((r) => r.id === id && r.selected)), `T-${id} to open`);
  await page.waitForSelector("#detail-fields .edit-notes");
}

const sizes = (page: Page) =>
  page.evaluate(() => {
    const box = (id: string) => document.getElementById(id)!.getBoundingClientRect();
    const notes = document.querySelector<HTMLTextAreaElement>("#detail-fields .edit-notes");
    const divider = document.getElementById("divider")!;
    return {
      detail: Math.round(box("detail").width),
      view: Math.round(box("view").width),
      body: Math.round(box("body").width),
      divider: { x: box("divider").x, y: box("divider").y + box("divider").height / 2, shown: getComputedStyle(divider).display !== "none" },
      notes: notes && { scroll: notes.scrollHeight, client: notes.clientHeight, lineHeight: parseFloat(getComputedStyle(notes).lineHeight) },
    };
  });

test("a long note shows whole: its box grows with the text and never scrolls inside", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => void (id = store.addTask(AGENT, { title: "Plan the trip", due: todayOf(new Date()), notes: NINE_LINES }).id),
  });
  await firstDrawn(page);
  await open(page, id);
  const s = await sizes(page);
  assert.ok(s.notes!.scroll <= s.notes!.client + 1, `the notes box scrolls: ${s.notes!.scroll} of ${s.notes!.client}`);
  assert.ok(s.notes!.client >= 9 * s.notes!.lineHeight, `the box is ${s.notes!.client}px for nine lines of ${s.notes!.lineHeight}px`);

  // Typing more makes it grow again.
  await page.focus("#detail-fields .edit-notes");
  await page.keyboard.press("End");
  await page.evaluate(() => document.querySelector<HTMLTextAreaElement>("#detail-fields .edit-notes")!.setSelectionRange(1e6, 1e6));
  await page.keyboard.type("\nOne more line.\nAnd another.");
  const grown = await sizes(page);
  assert.ok(grown.notes!.client > s.notes!.client, "it grew with the text");
  assert.ok(grown.notes!.scroll <= grown.notes!.client + 1, "and still doesn't scroll");
});

test("the divider: there whenever the pane is, dragged to set the list's width, kept inside the window, remembered, and put back with a double click", async (t) => {
  let id = 0;
  const first = await launchApp(t, {
    prepare: (store) => void (id = store.addTask(AGENT, { title: "Plan the trip", due: todayOf(new Date()), notes: "Short." }).id),
  });
  const { page } = first;
  await firstDrawn(page);
  // The window's first size (900) has room for the list and the pane, so both show with nothing open.
  let s = await sizes(page);
  assert.equal(s.divider.shown, true, "the divider shows with the pane, a task open or not");
  assert.equal(s.view, DEFAULT_LIST);
  await open(page, id);
  s = await sizes(page);
  assert.equal(s.view, DEFAULT_LIST, "opening a task doesn't move the list");
  assert.equal(s.detail, s.body - DEFAULT_LIST - 1, "the details take the rest");
  assert.ok(s.detail >= 439, `the details are as wide as before Batch 9 (440): ${s.detail}`);

  // Drag it 120 pixels to the left: the list narrows by as much, and the details grow.
  await page.mouse.move(s.divider.x, s.divider.y);
  await page.mouse.down();
  await page.mouse.move(s.divider.x - 60, s.divider.y);
  await page.mouse.move(s.divider.x - 120, s.divider.y);
  await page.mouse.up();
  s = await sizes(page);
  assert.ok(Math.abs(s.view - (DEFAULT_LIST - 120)) <= 2, `dragged to ${s.view}`);

  // As far as it goes either way, each side keeps its room.
  for (const [to, check] of [
    [0, () => assert.equal(s.view, MIN_LIST, `the list kept ${s.view}`)],
    [s.body, () => assert.equal(s.detail, MIN_DETAIL)],
  ] as const) {
    const at = await sizes(page);
    await page.mouse.move(at.divider.x, at.divider.y);
    await page.mouse.down();
    await page.mouse.move(to, at.divider.y, { steps: 4 });
    await page.mouse.up();
    s = await sizes(page);
    check();
  }

  // The keys move the divider the arrow's way: left makes the list narrower and the details wider.
  await page.focus("#divider");
  await page.keyboard.press("ArrowLeft");
  assert.equal((await sizes(page)).detail, MIN_DETAIL + STEP);
  await page.keyboard.press("ArrowLeft");
  assert.equal((await sizes(page)).detail, MIN_DETAIL + 2 * STEP);
  await page.keyboard.press("ArrowRight");
  const kept = (await sizes(page)).view;
  assert.equal(kept, s.body - 1 - MIN_DETAIL - STEP);

  // Closed and opened again, it is as the person left it.
  await first.app.close();
  const again = await launchApp(t, { folder: first.folder });
  await firstDrawn(again.page);
  await open(again.page, id);
  s = await sizes(again.page);
  assert.equal(s.view, kept, "remembered");

  // A double click puts it back.
  await again.page.dblclick("#divider");
  assert.equal((await sizes(again.page)).view, DEFAULT_LIST);
});

test("the details' width the person chose before Batch 9 is kept: the list starts as wide as leaves them that width", async (t) => {
  const first = await launchApp(t);
  await firstDrawn(first.page);
  await first.page.evaluate(() => {
    localStorage.removeItem("brega.listWidth");
    localStorage.setItem("brega.detailWidth", "500");
  });
  await first.app.close();
  const again = await launchApp(t, { folder: first.folder });
  await firstDrawn(again.page);
  const s = await sizes(again.page);
  assert.equal(s.view, s.body - 1 - 500, "the list leaves the details 500 wide");
  const kept = await again.page.evaluate(() => [localStorage.getItem("brega.detailWidth"), localStorage.getItem("brega.listWidth")]);
  assert.deepEqual(kept, [null, String(s.body - 1 - 500)], "the old width is read once and kept under the new name");
});

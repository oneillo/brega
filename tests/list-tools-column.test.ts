// A change to how the person works (Batch 10, F-21, Batch 9's idea): when the pane
// shows, Add a task and Search span the details column, starting where it
// starts and ending where it ends (at most its width), so the top bar's two
// halves match what is under them. Below 757 pixels with no pane, they stay
// right after the tabs. Moving the divider keeps them over the column. One
// hidden app, on a throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { CLI, openTask, rowShown, TODAY } from "./window-edit-helpers.ts";

async function size(app: ElectronApplication, page: Page, width: number) {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 700), width);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function dividerTo(page: Page, x: number) {
  const line = (await page.locator("#divider").boundingBox())!;
  await page.mouse.move(line.x + line.width / 2, line.y + 300);
  await page.mouse.down();
  await page.mouse.move(x, line.y + 300, { steps: 3 });
  await page.mouse.up();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Where the tools are, and the details column under them: the open task's fields, else the pane's room for them. */
const where = (page: Page) =>
  page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect();
    const detail = document.getElementById("detail")!;
    const pane = document.getElementById("body")!.dataset.pane ?? null;
    let column: { left: number; right: number } | null = null;
    if (!detail.hidden) column = { left: box(document.getElementById("detail-fields")!).left, right: box(document.getElementById("detail-fields")!).right };
    else if (pane) {
      // The column's room, and the column in its middle, at most 640 wide (Batch 25, F-4).
      const room = box(document.getElementById("divider")!).right + 16;
      const end = document.body.clientWidth - 16;
      const width = Math.min(640, end - room);
      column = { left: room + (end - room - width) / 2, right: room + (end - room - width) / 2 + width };
    }
    return {
      pane,
      column,
      tools: { left: box(document.querySelector(".quick-add-input")!).left, right: box(document.querySelector(".search-input")!).right },
      tabs: box(document.getElementById("tabs")!).right,
      bar: box(document.getElementById("top")!).right,
    };
  });

const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;

test("with the pane, Add a task and Search span the details column, at every width and wherever the divider is; without it, they follow the tabs", async (t) => {
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(CLI, { title: "Call the bank", due: TODAY, notes: "Ask about the new card." });
      store.addTask(CLI, { title: "Plan the trip", due: addDays(TODAY, 1) });
    },
  });
  await rowShown(page, 1);
  const check = async (what: string) => {
    const w = await where(page);
    assert.ok(w.column, `${what}: the pane shows`);
    assert.ok(near(w.tools.left, w.column.left), `${what}: Add a task starts where the column does (${w.tools.left}, ${w.column.left})`);
    assert.ok(near(w.tools.right, w.column.right), `${what}: Search ends where the column does (${w.tools.right}, ${w.column.right})`);
    assert.ok(w.tools.right - w.tools.left <= 640.5, `${what}: at most the column's width`);
    assert.ok(w.tools.left > w.tabs, `${what}: clear of the tabs`);
  };

  for (const width of [761, 900, 1600, 2400]) {
    await size(app, page, width);
    await check(`${width}, none open`);
  }
  await openTask(page, 1);
  for (const width of [560, 900, 1600]) {
    await size(app, page, width);
    await check(`${width}, a task open`);
  }
  await dividerTo(page, 0);
  await check("1600, the divider far left");
  await dividerTo(page, 1599);
  await check("1600, the divider far right");
  await page.locator("#divider").dblclick();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await check("1600, the divider put back");

  // No pane: right after the tabs, as before.
  await size(app, page, 700);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  await page.locator("#detail").waitFor({ state: "hidden" });
  const alone = await where(page);
  assert.equal(alone.pane, null, "700, none open: the list alone");
  assert.ok(near(alone.tools.left, alone.tabs + 16), `700: Add a task right after the tabs (${alone.tools.left})`);
  assert.ok(near(alone.tools.right, alone.bar - 16), "700: Search at the bar's end");
});

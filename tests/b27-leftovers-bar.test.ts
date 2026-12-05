// Batch 27, Part C (B-20): the Tasks tab's bar and the rows that scroll under
// it. Before, the bar had no edge of its own, so a row scrolled all but under
// it left its focus ring as a stray line under Mine, Agents and All; and the
// arrow keys could land on a row hidden under the bar: Up from the row below
// it put the keys there and left the list where it was. Now the keys never
// land under the bar (the list keeps the bar's height clear at its top when it
// moves to a row, one line or two), and once rows are under the bar it has a
// thin line at its bottom edge, as Corillo's panels do, so a row going under
// it reads as going under. Review and Done have no bar and nothing changes
// there. The window stays hidden, on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, type Store } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { YOU } from "./security-window-helpers.ts";
import { openTask, TODAY } from "./window-edit-helpers.ts";

/** Thirty tasks over four groups, so the list runs well past a small window. Gives the first one's ID. */
function fill(store: Store): number {
  let first = 0;
  for (let i = 0; i < 30; i++) {
    const id = store.addTask(YOU, { title: `Errand number ${i + 1}`, due: addDays(TODAY, [0, 1, 3, 9, -1][i % 5]!) }).id;
    if (i === 0) first = id;
  }
  return first;
}

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
  await page.waitForTimeout(150);
}

/** The bar's box, and the box of the row the keys are on. */
const where = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector("#view > .view-bar")!.getBoundingClientRect();
    const on = (document.activeElement as HTMLElement).getBoundingClientRect();
    return { barBottom: bar.bottom, barHeight: bar.height, top: on.top, bottom: on.bottom, row: (document.activeElement as HTMLElement).matches(".row[data-task-id]") };
  });

/**
 * The keys on the sixth row, then the list scrolled until the row above it
 * shows only its last 3 pixels under the bar, as a trackpad can leave it.
 */
async function rowAboveUnderBar(page: Page) {
  await page.keyboard.press("Tab");
  await page.locator("#view .row[data-task-id]").nth(5).evaluate((el: HTMLElement) => el.focus());
  await page.evaluate(() => {
    const view = document.getElementById("view")!;
    const rows = [...view.querySelectorAll<HTMLElement>(".row[data-task-id]")];
    const above = rows[rows.indexOf(document.activeElement as HTMLElement) - 1]!;
    const bar = view.querySelector(".view-bar")!.getBoundingClientRect();
    view.scrollTop += above.getBoundingClientRect().bottom - bar.bottom - 3;
  });
  await page.waitForTimeout(100);
  const above = await page.evaluate(() => {
    const view = document.getElementById("view")!;
    const rows = [...view.querySelectorAll<HTMLElement>(".row[data-task-id]")];
    const box = rows[rows.indexOf(document.activeElement as HTMLElement) - 1]!.getBoundingClientRect();
    return { bottom: box.bottom, barBottom: view.querySelector(".view-bar")!.getBoundingClientRect().bottom };
  });
  assert.ok(Math.abs(above.bottom - above.barBottom - 3) < 1, `set up: the row above shows 3 pixels under the bar (${JSON.stringify(above)})`);
}

test("Up to a row all but under the bar brings it into sight below the bar, with the bar on one line and on two", async (t) => {
  let first = 0;
  const { app, page } = await launchApp(t, { prepare: (store) => void (first = fill(store)) });
  await page.waitForSelector("#view .row[data-task-id]");
  // A wide list, the bar on one line, no task open.
  await size(app, page, 900, 420);
  await rowAboveUnderBar(page);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(150);
  let at = await where(page);
  assert.ok(at.row, "the keys on a row");
  assert.ok(at.barHeight < 70, `the bar on one line (${at.barHeight})`);
  assert.ok(at.top >= at.barBottom - 0.5, `the row the keys are on is below the bar, not under it (row ${at.top}, bar ${at.barBottom})`);

  // The smallest window with a task open: the narrowest list, the bar on two lines.
  await size(app, page, 560, 400);
  await openTask(page, first);
  await page.waitForTimeout(150);
  await rowAboveUnderBar(page);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(150);
  at = await where(page);
  assert.ok(at.row, "the keys on a row");
  assert.ok(at.barHeight > 70, `the bar on two lines (${at.barHeight})`);
  assert.ok(at.top >= at.barBottom - 0.5, `the row the keys are on is below the bar, not under it (row ${at.top}, bar ${at.barBottom})`);
});

/** The bar's shadow, and --chrome-line as the page draws it. */
const edge = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.color = "var(--chrome-line)";
    document.body.append(probe);
    const line = getComputedStyle(probe).color;
    probe.remove();
    return { shadow: getComputedStyle(document.querySelector("#view > .view-bar")!).boxShadow, line };
  });

test("the bar has a thin line at its bottom edge only while rows are under it, in light and dark", async (t) => {
  const { app, page } = await launchApp(t, { prepare: (store) => void fill(store) });
  await page.waitForSelector("#view .row[data-task-id]");
  await size(app, page, 900, 420);
  for (const dark of [false, true]) {
    await app.evaluate(({ nativeTheme }, d) => void (nativeTheme.themeSource = d ? "dark" : "light"), dark);
    await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    const scheme = dark ? "dark" : "light";
    await page.evaluate(() => (document.getElementById("view")!.scrollTop = 0));
    await page.waitForTimeout(100);
    let e = await edge(page);
    assert.ok(e.shadow === "none" || !e.shadow.includes(e.line), `${scheme}: at the top, no line under the bar (${e.shadow})`);
    await page.evaluate(() => (document.getElementById("view")!.scrollTop = 3));
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#view > .view-bar")!).boxShadow !== "none", undefined, { timeout: 2_000 }).catch(() => {});
    e = await edge(page);
    assert.ok(e.shadow.includes(e.line) && /0px 1px 0px/.test(e.shadow), `${scheme}: scrolled, a 1-pixel line in the window's line colour under the bar (${e.shadow}, ${e.line})`);
    await page.evaluate(() => (document.getElementById("view")!.scrollTop = 0));
    await page.waitForTimeout(100);
    e = await edge(page);
    assert.ok(e.shadow === "none" || !e.shadow.includes(e.line), `${scheme}: back at the top, the line goes (${e.shadow})`);
  }
});

test("Review and Done have no bar, and keep no room for one at their top", async (t) => {
  const { page } = await launchApp(t, { prepare: (store) => void fill(store) });
  await page.waitForSelector("#view .row[data-task-id]");
  const room = () => page.evaluate(() => getComputedStyle(document.getElementById("view")!).scrollPaddingTop);
  for (const tab of ["review", "done"]) {
    await page.click(`.tab[data-tab='${tab}']`);
    await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, tab);
    await page.waitForTimeout(150);
    assert.equal(await page.locator("#view > .view-bar").count(), 0, `${tab}: no bar`);
    assert.ok(["auto", "0px"].includes(await room()), `${tab}: no room kept (${await room()})`);
  }
  await page.click(".tab[data-tab='tasks']");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "tasks");
  await page.waitForFunction(() => getComputedStyle(document.getElementById("view")!).scrollPaddingTop !== "auto" && getComputedStyle(document.getElementById("view")!).scrollPaddingTop !== "0px", undefined, { timeout: 2_000 }).catch(() => {});
  const bar = await page.evaluate(() => Math.round(document.querySelector("#view > .view-bar")!.getBoundingClientRect().height));
  assert.equal(await room(), `${bar}px`, "back on Tasks, the bar's height kept clear");
});

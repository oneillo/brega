// Batch 25, the list's builder: what the fresh eyes found in the list, the
// tabs, the divider and the notices.
// - F-10: a notice that worked goes once it stops being true where it
//   shows: another task opens, or another tab or a search shows. While the
//   same task stays open, it stays. One with Undo keeps its Undo as before
//   (the reviewer's R-5): only one without goes.
// - F-14: Review's rows have one shape: who and the day at the right, on
//   shared edges, and the row's buttons under the title, Dismiss as Looks
//   good and Reopen, in a narrow list and a wide one.
// - F-15: Review with nothing in it says what arrives there, on the rows' grid.
// - F-17: search results say where they come from.
// - F-19: the divider is no Tab stop where it can't move, says its width in
//   words, and Home and End take it to its two ends.
// - F-24: a deferred row's due day is named, beside when it comes back.
// The window stays hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { dayWords, EMPTY_REVIEW, GROUP_HEADINGS, REVIEW_HOLDS } from "../src/renderer/lists/words.ts";
import { addDays, type Store } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { OWN, unwatchedRun, YOU } from "./security-window-helpers.ts";
import { chooseMenu, CLI, notice, noticeSays, openTask, rowShown, storeHas, TODAY } from "./window-edit-helpers.ts";

async function size(app: ElectronApplication, page: Page, width: number, height = 640): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

const noticeGone = (page: Page, what: string) => eventually(async () => (await notice(page)) === "", 3_000, what);
const tabShown = (page: Page) => page.evaluate(() => (document.querySelector("#tabs [aria-selected='true']") as HTMLElement | null)?.dataset.tab ?? null);

test("a notice goes once another task opens or another list shows; Review empty says what arrives; results say where from; a deferred row names its due day; the divider", async (t) => {
  const BACK = addDays(TODAY, 5);
  // Due before it comes back: in Past due, which is open.
  const DUE = addDays(TODAY, -3);
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Call the bank", due: addDays(TODAY, -2) });
      s.addTask(CLI, { title: "Pay the rent", due: addDays(TODAY, -1) });
      s.addTask(CLI, { title: "Fix the gate", due: DUE, deferUntil: BACK });
    },
  });
  await rowShown(page, 1);

  // F-10, as the reviewer's R-5 narrowed it: a notice with Undo keeps its Undo as before the batch ("Undo on the
  // notice" is not reopened): T on the open task, then Down to the next, at the usual size, and it stays.
  await openTask(page, 1);
  await page.keyboard.press("t");
  await storeHas(store, 1, (x) => x.deferUntil === addDays(TODAY, 1), "T-1 deferred");
  const deferred = await noticeSays(page, 'Deferred "Call the bank" until tomorrow.');
  await page.keyboard.press("ArrowDown");
  await eventually(async () => (await page.locator("#detail-fields .edit").getAttribute("data-task-id")) === "2", 5_000, "T-2 open");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await notice(page), deferred, "the notice stays once another task opens");
  assert.equal(await page.locator("#notice .notice-undo").count(), 1, "with its Undo");
  // A notice said without Undo ("Undid ..."): once another task opens, it is no longer about what is open, and goes.
  await chooseMenu(app, "undo");
  await noticeSays(page, /^Undid /);
  await storeHas(store, 1, (x) => x.deferUntil === null, "T-1 back");
  assert.equal(await page.locator("#notice .notice-undo").count(), 0, "said without Undo");
  await page.locator('.row[data-task-id="2"]').focus();
  await page.keyboard.press("ArrowUp");
  await eventually(async () => (await page.locator("#detail-fields .edit").getAttribute("data-task-id")) === "1", 5_000, "T-1 open");
  await noticeGone(page, "the notice without Undo to go once another task is open");
  await page.keyboard.press("ArrowDown");
  await eventually(async () => (await page.locator("#detail-fields .edit").getAttribute("data-task-id")) === "2", 5_000, "T-2 open again");

  // Another tab: one with Undo stays, with its Undo.
  await page.keyboard.press("Meta+Backspace");
  await noticeSays(page, 'Dropped "Pay the rent".');
  await page.keyboard.press("Meta+Digit2");
  await eventually(async () => (await tabShown(page)) === "review", 5_000, "Review");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.match(await notice(page), /^Dropped "Pay the rent"/, "the notice stays on another tab");
  assert.equal(await page.locator("#notice .notice-undo").count(), 1, "with its Undo");

  // F-15. Review with nothing in it: a finished state on the rows' grid, and what arrives here.
  const empty = await page.evaluate(() => {
    const view = document.getElementById("view")!.getBoundingClientRect();
    const box = (s: string) => {
      const el = document.querySelector<HTMLElement>(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left - view.left, top: r.top - view.top, bottom: r.bottom - view.top, right: r.right - view.left, words: el.textContent, cut: el.scrollWidth > el.clientWidth };
    };
    return { mark: box(".review-empty-mark"), title: box(".review-empty .view-empty"), what: box(".view-empty-what"), width: view.width };
  });
  assert.equal(empty.title?.words, EMPTY_REVIEW);
  assert.equal(empty.what?.words, REVIEW_HOLDS);
  assert.equal(empty.mark?.left, 16, "the mark in the tick boxes' column");
  assert.equal(empty.title?.left, 40, "the words where the titles start");
  assert.equal(empty.what?.left, 40, "what arrives here under them, on the same edge");
  assert.ok(empty.what!.top >= empty.title!.bottom, "under them");
  assert.ok(empty.what!.right <= empty.width - 16 && !empty.what!.cut, "within the list, nothing cut");

  // F-17. Back on Tasks, a notice, then a search: the notice goes; the results say where they come from.
  await page.keyboard.press("Meta+Digit1");
  await eventually(async () => (await tabShown(page)) === "tasks", 5_000, "Tasks");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Meta+Enter");
  await noticeSays(page, "Open a task first.");
  await page.locator(".search-input").fill("gate");
  await page.locator('.group[data-group="found"] .row[data-task-id="3"]').waitFor({ state: "attached", timeout: 5_000 });
  await noticeGone(page, "the notice to go when a search shows");
  assert.equal(GROUP_HEADINGS.found, "Found in all tasks");
  assert.equal(await page.locator('.group[data-group="found"] .group-title').textContent(), "Found in all tasks");
  assert.equal(await tabShown(page), "tasks", "the tab the search started from stays in front (Batch 10, F-35)");

  // F-24. The deferred row in the results: when it comes back, and its due day, named.
  const meta = (id: number) => page.evaluate((i) => [...document.querySelectorAll(`.row[data-task-id="${i}"] .row-meta > *`)].map((el) => el.textContent), id);
  assert.deepEqual(await meta(3), [`Comes back ${dayWords(BACK, TODAY)}`, `Due ${dayWords(DUE, TODAY)}`]);
  await page.locator(".search-input").press("Escape");
  await page.keyboard.press("Alt+Meta+Digit4");
  await rowShown(page, 3);
  assert.deepEqual(await meta(3), [`Comes back ${dayWords(BACK, TODAY)}`, `Due ${dayWords(DUE, TODAY)}`], "with Show deferred, on Tasks");

  // F-19. The divider: its width in words; Home and End to its two ends.
  const divider = () =>
    page.evaluate(() => {
      const d = document.getElementById("divider")!;
      return { now: Number(d.getAttribute("aria-valuenow")), min: Number(d.getAttribute("aria-valuemin")), max: Number(d.getAttribute("aria-valuemax")), text: d.getAttribute("aria-valuetext"), tab: d.tabIndex };
    });
  let d = await divider();
  assert.equal(d.tab, 0, "a Tab stop where it can move");
  assert.equal(d.text, `${d.now} pixels`);
  await page.focus("#divider");
  await page.keyboard.press("End");
  d = await divider();
  assert.equal(d.now, d.max, "End: the widest list");
  assert.equal(d.text, `${d.max} pixels`);
  await page.keyboard.press("Home");
  d = await divider();
  assert.equal(d.now, d.min, "Home: the narrowest list");
  await page.keyboard.press("End");
  // The smallest window: it can't move, so it is no Tab stop.
  await size(app, page, 560, 400);
  d = await divider();
  assert.ok(d.min === d.max, "no room to move");
  assert.equal(d.tab, -1, "no Tab stop where it can't move");
  await size(app, page, 900);
  assert.equal((await divider()).tab, 0, "a Tab stop again with room");
});

/** Review with two waiting for the OK (one with a due day, one without) and three finished by agents. */
function review(store: Store): void {
  const run = unwatchedRun(store).run;
  store.addTask(run, { title: "Renew both passports", due: addDays(TODAY, 3) });
  store.addTask(run, { title: "Move the cash fund to the money market" });
  for (const [title, said] of [
    ["List gift ideas for Ana", "Eight ideas under $60, in the notes."],
    ["Check the warranty on the dishwasher", "Still under warranty until March."],
  ] as const) {
    const id = store.addTask(YOU, { title }).id;
    store.finishTask(OWN, id, said);
  }
  const id = store.addTask(YOU, { title: "Plan next week's training block" }).id;
  const { session } = store.startSession(YOU, id, "writer");
  store.finishTask({ kind: "started session", via: "connector", session }, id, "Three sessions planned.");
}

test("Review's rows have one shape: who and the day at the right on shared edges, the buttons under the title, narrow and wide", async (t) => {
  const { app, page } = await launchApp(t, { prepare: review });
  await page.locator("#view section.group").first().waitFor({ state: "attached" });
  await page.click(".tab[data-tab='review']");
  await page.locator('.group[data-group="finished"] .row').nth(2).waitFor({ state: "attached" });

  const shape = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('.group:is([data-group="waiting"], [data-group="finished"]) .row[data-task-id]')];
      const r = (el: Element | null) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
      };
      return rows.map((row) => ({
        group: row.closest<HTMLElement>(".group")!.dataset.group,
        title: r(row.querySelector(".row-title")),
        who: r(row.querySelector(".row-who")),
        day: r(row.querySelector(".row-meta > :is(.row-day, .row-due, .row-day-none)")),
        actions: r(row.querySelector(":scope > .row-actions")),
        buttons: [...row.querySelectorAll(":scope > .row-actions > button")].map((b) => b.textContent),
        cut: [...row.querySelectorAll<HTMLElement>(".row-who, .row-day, .row-due, button")].some((el) => el.scrollWidth > el.clientWidth),
      }));
    });
  const same = (values: number[], what: string) => assert.ok(Math.max(...values) - Math.min(...values) <= 0.5, `${what}: ${values.join(", ")}`);

  for (const [width, wide] of [[900, false], [1600, true]] as const) {
    await size(app, page, width);
    if (wide) {
      await page.focus("#divider");
      await page.keyboard.press("End");
    }
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const rows = await shape();
    const where = `at ${width}${wide ? ", the list at its widest" : ""}`;
    assert.equal(rows.length, 5, where);
    assert.deepEqual(rows.map((row) => row.buttons), [["Dismiss"], ["Dismiss"], ["Looks good", "Reopen"], ["Looks good", "Reopen"], ["Looks good", "Reopen"]], `${where}: each row's buttons in its row of buttons`);
    for (const row of rows) {
      assert.ok(row.actions!.top >= row.title!.bottom, `${where}: a ${row.group} row's buttons under its title`);
      assert.ok(row.day!.left >= row.who!.right, `${where}: the day after who`);
      assert.equal(row.cut, false, `${where}: nothing cut`);
    }
    same(rows.map((row) => row.actions!.left), `${where}: the buttons start on one edge`);
    same(rows.map((row) => row.actions!.left - row.title!.left), `${where}: where the titles start`);
    same(rows.map((row) => row.day!.right), `${where}: the days end on one edge`);
    same(rows.map((row) => row.day!.left), `${where}: and start on one`);
    same(rows.map((row) => row.who!.right), `${where}: who ends on one edge`);
  }
});

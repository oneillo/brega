// Batch 26, A-7 (B-12): one row shape at the narrowest list. Where the list
// is narrower than 360 pixels (the smallest window with a task open, or the
// divider far to the left), a row's quiet words (its day, who has it, its
// marks) always go under its title, starting where the title starts: no row
// with a day takes one line while the one beside it takes two, and the days
// sit in one column. The title has the whole line. Review keeps its own shape
// (who and the day at the right). In a wider list nothing changes: a title
// and its day that fit share a line (Batch 13, L-11). The window stays
// hidden, on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, type Actor, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { YOU } from "./security-window-helpers.ts";
import { openTask, TODAY } from "./window-edit-helpers.ts";

interface Ids {
  open: number;
}

function fill(store: Store): Ids {
  const add = (title: string, due: string | null, more: { who?: string; repeat?: { every: "day"; interval: number; weekdays: null } } = {}) => store.addTask(YOU, { title, due, ...more }).id;
  // Past due: a short title and its day, a title just under 160 pixels, a long one, a repeating one, and one handed back.
  add("Pay rent", addDays(TODAY, -1));
  add("Renew the car registration", addDays(TODAY, -2));
  add("Reply to Dana about the offsite dates and the budget", addDays(TODAY, -3));
  add("Water the plants on the porch", addDays(TODAY, -1), { repeat: { every: "day", interval: 1, weekdays: null } });
  const back = add("Rebalance the IRA", addDays(TODAY, -1));
  const { session } = store.startSession(YOU, back, "writer");
  const writer: Actor = { kind: "started session", via: "connector", session };
  store.handBack(writer, back, "Sell, or move new money only?");
  store.endSession(YOU, session.id);
  // Today: no quiet words, and one with Trainer under Who.
  const open = add("Call the bank about the new card", TODAY);
  add("Order more coffee beans", TODAY);
  add("Plan next week's training block", TODAY, { who: "trainer" });
  return { open };
}

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Each Tasks row drawn: its title's box and words, its quiet words' box and first part's left edge, and its height. */
const rows = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view .group .row[data-task-id]")].map((row) => {
      const [title, meta, main] = [".row-title", ".row-meta", ".row-main"].map((c) => row.querySelector<HTMLElement>(c)!) as [HTMLElement, HTMLElement, HTMLElement];
      const parts = [...meta.children].filter((el) => el.getClientRects().length > 0);
      const t = title.getBoundingClientRect();
      const m = meta.getBoundingClientRect();
      return {
        title: title.textContent,
        hasMeta: parts.length > 0,
        under: parts.length > 0 && m.top >= t.bottom - 0.5,
        titleLeft: t.left,
        metaLeft: parts.length > 0 ? parts[0]!.getBoundingClientRect().left : null,
        titleWidth: title.clientWidth,
        line: main.clientWidth,
        height: row.getBoundingClientRect().height,
        list: document.getElementById("view")!.clientWidth,
      };
    }),
  );

test("at the narrowest list every row's quiet words go under its title, the days in one column; a wider list keeps a short title and its day on one line", async (t) => {
  let ids: Ids | undefined;
  const { app, page } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (ids = fill(s)) });
  await page.waitForSelector("#view .row");
  await page.click("#view [data-whose='all']");
  await page.waitForSelector("#view .row-who");

  const narrowShape = async (where: string) => {
    const drawn = await rows(page);
    assert.ok(drawn.length >= 8, `${where}: the rows are drawn`);
    assert.ok(drawn[0]!.list < 360, `${where}: the list is narrow (${drawn[0]!.list} pixels)`);
    const dated = drawn.filter((r) => r.hasMeta);
    const plain = drawn.filter((r) => !r.hasMeta);
    assert.ok(dated.length >= 6 && plain.length >= 2, `${where}: rows with quiet words and rows without`);
    for (const r of dated) {
      assert.equal(r.under, true, `${where}: "${r.title}" has its quiet words under its title`);
      assert.ok(Math.abs(r.metaLeft! - r.titleLeft) <= 0.5, `${where}: "${r.title}" has its quiet words starting where its title starts`);
      assert.equal(r.titleWidth, r.line, `${where}: "${r.title}" has the whole line`);
    }
    const heights = (list: typeof drawn) => [...new Set(list.map((r) => Math.round(r.height)))];
    assert.deepEqual(heights(dated).length, 1, `${where}: every row with quiet words is one height (${heights(dated).join(", ")})`);
    assert.deepEqual(heights(plain), [36], `${where}: every row without is one line`);
  };

  // The smallest window, with a task open: the list at its narrowest.
  await size(app, page, 560, 400);
  await openTask(page, ids!.open);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await narrowShape("the smallest window");

  // The usual window, the divider as far left as it goes.
  await size(app, page, 900, 640);
  await page.focus("#divider");
  await page.keyboard.press("Home");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await narrowShape("the divider at its left end");

  // Where the divider starts: a short title and its day share a line, as before (L-11).
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const wide = await rows(page);
  assert.ok(wide[0]!.list >= 400, `the list is wider (${wide[0]!.list} pixels)`);
  assert.equal(wide.find((r) => r.title === "Pay rent")!.under, false, "a short title and its day share a line in a wider list");
});

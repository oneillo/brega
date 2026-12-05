// Batch 13, item 3 (Batch 11's last look, L-2), a change to how the person works: in
// a small window, where the list beside an open task is too narrow for a
// notice to sit in two lines (under NOTICE_LIST, 336 pixels, divider.ts:
// windows 560 to 632 wide with the divider where it starts; review of Batch
// 13, R-2), a notice sits in the details pane's bottom corner instead of
// filling the narrow list. It covers no part of the list, so never the row
// it is about, nor the row of actions at the top of the details, and the
// details keep room at their end to scroll clear of it. At every other size
// Batch 10's call 5 holds: the list's corner, never over the details. The
// notice here is the longest one that stays: a tick given up on while
// another program holds the file (tests/words-busy.test.ts). Then a tick's
// notice, naming a task by a whole 40-character title, shows where the line
// is drawn: two lines in the list at 640 wide, over the details at 630.
// Hidden window, throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { ElectronApplication, Page } from "playwright-core";
import { NOTICE_LIST } from "../src/renderer/shell/divider.ts";
import { FILE_STAYED_BUSY } from "../src/window/words.ts";
import { launchApp } from "./helpers/window.ts";
import { CLI, noticeSays, openTask, rowOf, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** Where the notice, the list, the divider, the details and their row of actions are, and the window's size. */
const layout = (page: Page, ticked: number) =>
  page.evaluate((id) => {
    const rect = (el: Element | null): Rect | null => {
      if (!el || el.getClientRects().length === 0) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    return {
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight,
      notice: rect(document.getElementById("notice"))!,
      list: rect(document.getElementById("view"))!,
      divider: rect(document.getElementById("divider")),
      detail: rect(document.getElementById("detail")),
      actions: rect(document.querySelector("#detail .task-actions")),
      row: rect(document.querySelector(`#view .row[data-task-id="${id}"]`)),
    };
  }, ticked);

const overlap = (a: Rect, b: Rect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0;

async function size(app: ElectronApplication, page: Page, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => document.documentElement.clientWidth === w && document.documentElement.clientHeight === h, [width, height]);
  await page.waitForTimeout(100);
}

test("L-2: in a small window a notice sits in the details' corner, clear of the list and the row of actions; at the usual size and every other, in the list's corner as before", async (t) => {
  let open = 0;
  let ticked = 0;
  let dentist = 0;
  const { app, page, store } = await launchApp(t, {
    env: { TASKS_TEST_GIVE_UP_MS: "300" },
    prepare: (s) => {
      for (const title of ["Call the bank about the mortgage rate", "Book the flights to Lisbon", "Water the plants", "Pay the rent", "Reply to Dana about the offsite dates"]) s.addTask(CLI, { title, due: TODAY });
      open = s.addTask(CLI, { title: "Comment on the new lease spec", due: TODAY, notes: "Read it before Friday.\n\nThe second part is the one to check.\n\nAsk about the timeline." }).id;
      for (let i = 0; i < 6; i++) s.updateTask(CLI, open, { notes: `Read it before Friday, round ${i + 1}.\n\nThe second part is the one to check.` });
      ticked = 1;
      dentist = s.addTask(CLI, { title: "Book the dentist for the kids in October", due: TODAY }).id;
    },
  });
  await firstDrawn(page);
  await size(app, page, 560, 400);
  await openTask(page, open);

  // The file held by another program: the tick is given up on, and its failure stays until closed.
  const other = new DatabaseSync(store.file);
  t.after(() => other.isOpen && other.close());
  other.exec("BEGIN IMMEDIATE");
  await rowOf(page, ticked).locator(".row-done").click();
  await noticeSays(page, FILE_STAYED_BUSY);
  other.exec("ROLLBACK");
  other.close();

  // The smallest window, a task open: the list is narrower than its least width.
  let at = await layout(page, ticked);
  assert.ok(at.list.width < 280, `the list is squeezed (${at.list.width})`);
  assert.ok(at.notice.width > at.list.width - 32, `wider than the list could hold it (${at.notice.width} against ${at.list.width - 32})`);
  /** Over the details' bottom corner, clear of the list, the row it is about, and the row of actions. */
  const overDetails = (where: string) => {
    assert.ok(at.list.width < NOTICE_LIST, `${where}, the list is too narrow for a notice in two lines (${at.list.width})`);
    assert.ok(at.detail && at.divider && at.actions && at.row, `${where}, the details, the divider, the row of actions and the ticked row show`);
    assert.ok(at.notice.left >= at.divider!.right, `${where}, the notice is over the details only (its left ${at.notice.left}, the divider ${at.divider!.right})`);
    assert.ok(!overlap(at.notice, at.list), `${where}, it covers no part of the list`);
    assert.ok(!overlap(at.notice, at.row!), `${where}, nor the row it is about`);
    assert.ok(!overlap(at.notice, at.actions!), `${where}, nor the row of actions`);
    assert.ok(Math.abs(at.width - 16 - at.notice.right) <= 1 && Math.abs(at.height - 16 - at.notice.bottom) <= 1, `${where}, in the details' bottom corner (${at.notice.right}, ${at.notice.bottom})`);
    assert.ok(at.notice.width <= at.detail!.width - 32 + 1, `${where}, inside the details, with room on both sides`);
  };
  overDetails("at 560 by 400");
  // The details keep room at their end: scrolled to the end, their last line is clear of the notice.
  const clear = await page.evaluate(() => {
    const detail = document.getElementById("detail")!;
    detail.scrollTop = detail.scrollHeight;
    const last = [...detail.querySelectorAll("#detail-trail *, #detail-facts *")].filter((el) => el.getClientRects().length > 0).at(-1)!;
    return { last: last.getBoundingClientRect().bottom, notice: document.getElementById("notice")!.getBoundingClientRect().top, scrolls: detail.scrollHeight > detail.clientHeight };
  });
  assert.ok(clear.scrolls, "the details are taller than the pane here");
  assert.ok(clear.last <= clear.notice, `scrolled to the end, the details' last line (${clear.last}) is clear of the notice (${clear.notice})`);
  await page.evaluate(() => (document.getElementById("detail")!.scrollTop = 0));

  // A little wider, with the list past its least width but still too narrow for two lines (R-2): the details' corner too.
  for (const w of [600, 630]) {
    await size(app, page, w, 400);
    at = await layout(page, ticked);
    overDetails(`at ${w} by 400`);
  }

  // Every other size: the list's corner, over the list only, as Batch 10 has it.
  for (const [w, h] of [[640, 400], [900, 640], [1400, 900]] as const) {
    await size(app, page, w, h);
    at = await layout(page, ticked);
    const where = `at ${w} by ${h}`;
    assert.ok(at.list.width >= NOTICE_LIST, `${where}, the list has room for a notice in two lines (${at.list.width})`);
    assert.ok(Math.abs(at.list.right - 16 - at.notice.right) <= 1, `${where}, the notice ends 16 from the list's right (${at.notice.right}, the list ${at.list.right})`);
    assert.ok(at.notice.left >= at.list.left && at.notice.right <= at.divider!.left, `${where}, over the list only`);
    assert.ok(!overlap(at.notice, at.detail!), `${where}, never over the details`);
  }

  // Where the line is drawn: a tick's notice, naming a task by a whole 40-character
  // title, with its Undo, sits in two lines in the list at 640 wide, and over the
  // details at 630, where the list would wrap it to three.
  await page.locator("#notice .notice-close").click();
  await page.waitForFunction(() => !document.getElementById("notice")!.hasChildNodes());
  await page.clock.install(); // The notice stays while it is measured.
  await rowOf(page, dentist).locator(".row-done").click();
  await noticeSays(page, 'Marked "Book the dentist for the kids in October" done.');
  await size(app, page, 640, 400);
  at = await layout(page, dentist);
  assert.ok(at.notice.left >= at.list.left && at.notice.right <= at.divider!.left, "at 640 by 400, over the list");
  const lines = () => page.evaluate(() => Math.round(document.querySelector("#notice .notice-words")!.getBoundingClientRect().height / 16));
  assert.equal(await lines(), 2, "at 640 by 400, in two lines");
  await size(app, page, 630, 400);
  at = await layout(page, dentist);
  assert.ok(at.notice.left >= at.divider!.right && !overlap(at.notice, at.list), "at 630 by 400, over the details");

  // The smallest window with no task open: the list is the window, and so is its corner.
  await size(app, page, 560, 400);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getElementById("detail")!.hidden);
  at = await layout(page, ticked);
  assert.equal(at.divider, null, "no pane beside the list");
  assert.ok(Math.abs(at.width - 16 - at.notice.right) <= 1, `in the window's corner (${at.notice.right})`);
  assert.ok(at.notice.width > 300, `with the window's room (${at.notice.width})`);
});
